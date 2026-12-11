package service_test

import (
	"context"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	searchv1 "github.com/nexusmart/core/gen/go/nexusmart/search/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/search/internal/indexer"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestPG_ReindexAll_RefreshesLegacyMeiliDocWhenSourceUpdatedAtNewerThanSnapshot(t *testing.T) {
	h := setupIntegrationHarness(t)
	ctx := context.Background()

	tProduct := time.Now().UTC().Add(-10 * time.Minute).Truncate(time.Second)
	tReview := tProduct.Add(5 * time.Minute)

	// 1. Seed a live product whose source_updated_at was bumped by CreateReview (tReview > products.updated_at).
	const reviewedRegularID = "p-rev-legacy-179k"
	if err := h.idx.HandleProductUpserted(ctx, "ev-rev-legacy-1", indexer.ProductUpsertInput{
		ProductID: reviewedRegularID, ShopID: "shop-1", CategoryID: "cat-1",
		Name: "Áo thun Cotton Compact 220gsm Trắng", Slug: "ao-thun-cotton-compact-220gsm-trang",
		MinPriceVND: 179000, MaxPriceVND: 179000, Status: "APPROVED",
		RatingAvgX100: 500, ReviewCount: 3, TotalStock: 10, UpdatedAt: tReview,
	}); err != nil {
		t.Fatalf("seed reviewed regular: %v", err)
	}

	// 2. Seed a live reviewed product with an active shop discount (200k -> 149k).
	const reviewedSaleID = "p-rev-legacy-sale"
	if err := h.idx.HandleProductUpserted(ctx, "ev-rev-legacy-2", indexer.ProductUpsertInput{
		ProductID: reviewedSaleID, ShopID: "shop-1", CategoryID: "cat-1",
		Name: "Áo thun Cotton Compact Sale", Slug: "ao-thun-cotton-compact-sale",
		MinPriceVND: 200000, MaxPriceVND: 200000, Status: "APPROVED",
		RatingAvgX100: 490, ReviewCount: 2, TotalStock: 10, UpdatedAt: tReview,
	}); err != nil {
		t.Fatalf("seed reviewed sale: %v", err)
	}
	if err := h.idx.HandleShopDiscountChanged(ctx, "ev-rev-legacy-disc", indexer.ShopDiscountChangedInput{
		ProgramID:  "prog-legacy-1",
		ShopID:     "shop-1",
		Action:     "ACTIVATED",
		OccurredAt: tReview.Add(time.Second),
		Products: []indexer.ShopDiscountProductInput{
			{ProductID: reviewedSaleID, EffectivePriceVND: 149000, OriginalPriceVND: 200000},
		},
	}); err != nil {
		t.Fatalf("apply shop discount: %v", err)
	}

	// 3. Seed a normal 189k product with source_updated_at == products.updated_at.
	const normal189ID = "p-norm-189k"
	if err := h.idx.HandleProductUpserted(ctx, "ev-rev-legacy-3", indexer.ProductUpsertInput{
		ProductID: normal189ID, ShopID: "shop-1", CategoryID: "cat-1",
		Name: "Áo thun Cotton Compact 189k", Slug: "ao-thun-cotton-compact-189k",
		MinPriceVND: 189000, MaxPriceVND: 189000, Status: "APPROVED",
		TotalStock: 10, UpdatedAt: tProduct,
	}); err != nil {
		t.Fatalf("seed normal 189k: %v", err)
	}

	// 4. Seed a tombstone at tReview (S4 guard: older snapshot tProduct must NOT resurrect it).
	const tombID = "p-rev-legacy-tomb"
	if err := h.idx.HandleProductDeleted(ctx, "ev-rev-legacy-tomb", tombID, "shop-1", tReview); err != nil {
		t.Fatalf("seed tombstone: %v", err)
	}

	// Simulate legacy Meilisearch documents written before UC-S18 (missing sort_price_vnd / effective_price_vnd).
	h.meili.mu.Lock()
	for _, pid := range []string{reviewedRegularID, reviewedSaleID} {
		d := h.meili.docs[pid]
		d.SortPriceVND = 0
		d.EffectivePriceVND = 0
		d.OriginalPriceVND = 0
		h.meili.docs[pid] = d
	}
	h.meili.mu.Unlock()

	// ProductService ListProductsForIndex returns products.updated_at = tProduct (< tReview!).
	h.prodClient.products = []*productv1.IndexableProduct{
		{
			Id: reviewedRegularID, ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Snapshot cũ hơn review", Slug: "ao-thun-cotton-compact-220gsm-trang",
			MinPriceVnd: 179000, MaxPriceVnd: 179000,
			Status:        productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			RatingAvgX100: 400, ReviewCount: 1, TotalStock: 10,
			UpdatedAt: timestamppb.New(tProduct),
		},
		{
			Id: reviewedSaleID, ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Áo thun Cotton Compact Sale", Slug: "ao-thun-cotton-compact-sale",
			MinPriceVnd: 200000, MaxPriceVnd: 200000,
			Status:        productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			RatingAvgX100: 490, ReviewCount: 2, TotalStock: 10,
			UpdatedAt: timestamppb.New(tProduct),
		},
		{
			Id: normal189ID, ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Áo thun Cotton Compact 189k", Slug: "ao-thun-cotton-compact-189k",
			MinPriceVnd: 189000, MaxPriceVnd: 189000,
			Status:     productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			TotalStock: 10,
			UpdatedAt:  timestamppb.New(tProduct),
		},
		{
			Id: tombID, ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Deleted product", Slug: "deleted-product",
			MinPriceVnd: 99000, MaxPriceVnd: 99000,
			Status:     productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			TotalStock: 5,
			UpdatedAt:  timestamppb.New(tProduct),
		},
	}

	adminCtx := userCtx("admin-reindex-legacy", auth.RoleAdmin)
	resp, err := h.svc.ReindexAll(adminCtx, &searchv1.ReindexAllRequest{
		ReindexProducts:   true,
		ReindexEmbeddings: false,
	})
	if err != nil {
		t.Fatalf("ReindexAll: %v", err)
	}

	var finalSt *searchv1.GetReindexStatusResponse
	waitUntil(t, 5*time.Second, "reindex legacy refresh completed", func() bool {
		st, stErr := h.svc.GetReindexStatus(adminCtx, &searchv1.GetReindexStatusRequest{JobId: resp.JobId})
		if stErr == nil && (st.Status == searchv1.ReindexJobStatus_REINDEX_JOB_STATUS_COMPLETED ||
			st.Status == searchv1.ReindexJobStatus_REINDEX_JOB_STATUS_FAILED) {
			finalSt = st
			return true
		}
		return false
	})
	if finalSt.Status != searchv1.ReindexJobStatus_REINDEX_JOB_STATUS_COMPLETED {
		t.Fatalf("ReindexAll failed: status=%s err=%q", finalSt.Status, finalSt.ErrorMessage)
	}
	if finalSt.ProductsIndexed != 3 {
		t.Fatalf("products_indexed = %d, want 3 (all live products refreshed, tombstone excluded)", finalSt.ProductsIndexed)
	}

	// Verify reviewedRegularID Meili doc has sort_price_vnd=179000 and preserved newer live PG fields.
	docReg, ok := h.meili.GetDoc(reviewedRegularID)
	if !ok {
		t.Fatalf("expected %s in Meilisearch", reviewedRegularID)
	}
	if docReg.SortPriceVND != 179000 || docReg.EffectivePriceVND != 0 || docReg.OriginalPriceVND != 0 {
		t.Fatalf("%s prices = (min=%d eff=%d orig=%d sort=%d), want sort=179000",
			reviewedRegularID, docReg.MinPriceVND, docReg.EffectivePriceVND, docReg.OriginalPriceVND, docReg.SortPriceVND)
	}
	if docReg.Name != "Áo thun Cotton Compact 220gsm Trắng" || docReg.RatingAvgX100 != 500 || docReg.ReviewCount != 3 {
		t.Fatalf("%s newer live fields clobbered: name=%q rating=%d reviews=%d",
			reviewedRegularID, docReg.Name, docReg.RatingAvgX100, docReg.ReviewCount)
	}

	// Verify reviewedSaleID Meili doc has sort_price_vnd=149000 + effective=149000 + original=200000.
	docSale, ok := h.meili.GetDoc(reviewedSaleID)
	if !ok {
		t.Fatalf("expected %s in Meilisearch", reviewedSaleID)
	}
	if docSale.SortPriceVND != 149000 || docSale.EffectivePriceVND != 149000 || docSale.OriginalPriceVND != 200000 {
		t.Fatalf("%s prices = (min=%d eff=%d orig=%d sort=%d), want (200000, 149000, 200000, 149000)",
			reviewedSaleID, docSale.MinPriceVND, docSale.EffectivePriceVND, docSale.OriginalPriceVND, docSale.SortPriceVND)
	}

	// Verify tombstone stayed deleted in PG and absent from Meilisearch.
	var tombDeleted bool
	if err := h.st.Pool().QueryRow(ctx, `SELECT deleted FROM product_embeddings WHERE product_id = $1`, tombID).Scan(&tombDeleted); err != nil {
		t.Fatalf("query tombstone: %v", err)
	}
	if !tombDeleted || h.meili.HasDoc(tombID) {
		t.Fatalf("S4 violation: tombstone %s resurrected (deleted=%v inMeili=%v)", tombID, tombDeleted, h.meili.HasDoc(tombID))
	}

	// Verify SearchProducts price_asc order is monotonic across refreshed docs: 149000 <= 179000 <= 189000.
	searchResp, err := h.svc.SearchProducts(ctx, &searchv1.SearchProductsRequest{
		Q:        "Áo thun Cotton Compact",
		ShopId:   "shop-1",
		SortBy:   "price_asc",
		PageSize: 10,
	})
	if err != nil {
		t.Fatalf("SearchProducts price_asc: %v", err)
	}
	if len(searchResp.Items) != 3 {
		t.Fatalf("expected 3 hits, got %d", len(searchResp.Items))
	}
	wantPrices := []int64{149000, 179000, 189000}
	for i, want := range wantPrices {
		if got := searchResp.Items[i].EffectivePriceVnd; got != want {
			t.Fatalf("price_asc hit[%d] effective_price_vnd = %d, want %d (id=%s)", i, got, want, searchResp.Items[i].Id)
		}
	}
}
