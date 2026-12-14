package indexer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sort"
	"sync"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/meili"
	"google.golang.org/grpc"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type memReindexRow struct {
	productID           string
	shopID              string
	categoryID          string
	categoryAncestorIDs []string
	name                string
	nameFolded          string
	slug                string
	description         string
	thumbnailURL        string
	minPriceVND         int64
	maxPriceVND         int64
	effectivePriceVND   int64
	originalPriceVND    int64
	status              string
	ratingAvgX100       int32
	reviewCount         int32
	inStock             bool
	skuCount            int32
	skuCodes            []string
	skuAttributesText   string
	skuIDs              []string
	defaultSKUID        string
	colors              []string
	colorsFolded        []string
	colorCodes          []string
	sizes               []string
	sizesFolded         []string
	deleted             bool
	textHash            string
	hasEmbedding        bool
	sourceUpdatedAt     time.Time
}

type memReindexBatchRepo struct {
	mu           sync.Mutex
	products     map[string]memReindexRow
	beforeTxHook func(products map[string]memReindexRow)
	lockCalls    int
}

func newMemReindexBatchRepo() *memReindexBatchRepo {
	return &memReindexBatchRepo{
		products: make(map[string]memReindexRow),
	}
}

func (r *memReindexBatchRepo) GetProductEmbeddingStatesBatch(_ context.Context, productIDs []string) ([]db.GetProductEmbeddingStatesBatchRow, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	rows := make([]db.GetProductEmbeddingStatesBatchRow, 0, len(productIDs))
	for _, id := range productIDs {
		if p, ok := r.products[id]; ok {
			rows = append(rows, db.GetProductEmbeddingStatesBatchRow{
				ProductID:       p.productID,
				TextHash:        p.textHash,
				Deleted:         p.deleted,
				SourceUpdatedAt: p.sourceUpdatedAt,
				HasEmbedding:    p.hasEmbedding,
			})
		}
	}
	return rows, nil
}

func (r *memReindexBatchRepo) WithTx(_ context.Context, fn func(tx reindexBatchTx) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.beforeTxHook != nil {
		r.beforeTxHook(r.products)
		r.beforeTxHook = nil
	}
	draft := make(map[string]memReindexRow, len(r.products))
	for k, v := range r.products {
		draft[k] = v
	}
	tx := &memReindexBatchTx{
		products:  draft,
		lockCalls: &r.lockCalls,
	}
	if err := fn(tx); err != nil {
		return err
	}
	r.products = draft
	return nil
}

type memReindexBatchTx struct {
	products  map[string]memReindexRow
	lockCalls *int
}

func (tx *memReindexBatchTx) UpsertShopMetadata(context.Context, db.UpsertShopMetadataParams) error {
	return nil
}

func (tx *memReindexBatchTx) UpsertSuspendedShop(context.Context, string) error {
	return nil
}

func (tx *memReindexBatchTx) UpsertProductFromReindex(_ context.Context, arg db.UpsertProductFromReindexParams) (int64, error) {
	hasEmb := arg.Embedding != nil && len(arg.Embedding.Slice()) > 0
	if existing, ok := tx.products[arg.ProductID]; ok {
		canUpdate := (!existing.deleted && !arg.SourceUpdatedAt.Before(existing.sourceUpdatedAt)) ||
			(existing.deleted && arg.SourceUpdatedAt.After(existing.sourceUpdatedAt))
		if !canUpdate {
			return 0, nil
		}
		textHash := existing.textHash
		finalHasEmb := existing.hasEmbedding
		if hasEmb {
			textHash = arg.Column26
			finalHasEmb = true
		}
		tx.products[arg.ProductID] = memReindexRow{
			productID:           arg.ProductID,
			shopID:              arg.ShopID,
			categoryID:          arg.CategoryID,
			categoryAncestorIDs: arg.CategoryAncestorIDs,
			name:                arg.Name,
			nameFolded:          arg.NameFolded,
			slug:                arg.Slug,
			description:         arg.Description,
			thumbnailURL:        arg.ThumbnailURL,
			minPriceVND:         arg.MinPriceVND,
			maxPriceVND:         arg.MaxPriceVND,
			effectivePriceVND:   existing.effectivePriceVND,
			originalPriceVND:    existing.originalPriceVND,
			status:              arg.Status,
			ratingAvgX100:       arg.RatingAvgX100,
			reviewCount:         arg.ReviewCount,
			inStock:             arg.InStock,
			skuCount:            arg.SKUCount,
			skuCodes:            arg.SKUCodes,
			skuAttributesText:   arg.SKUAttributesText,
			skuIDs:              arg.SKUIDs,
			defaultSKUID:        arg.DefaultSKUID,
			colors:              arg.Colors,
			colorsFolded:        arg.ColorsFolded,
			colorCodes:          arg.ColorCodes,
			sizes:               arg.Sizes,
			sizesFolded:         arg.SizesFolded,
			deleted:             false,
			textHash:            textHash,
			hasEmbedding:        finalHasEmb,
			sourceUpdatedAt:     arg.SourceUpdatedAt,
		}
		return 1, nil
	}

	textHash := ""
	if hasEmb {
		textHash = arg.Column26
	}
	tx.products[arg.ProductID] = memReindexRow{
		productID:           arg.ProductID,
		shopID:              arg.ShopID,
		categoryID:          arg.CategoryID,
		categoryAncestorIDs: arg.CategoryAncestorIDs,
		name:                arg.Name,
		nameFolded:          arg.NameFolded,
		slug:                arg.Slug,
		description:         arg.Description,
		thumbnailURL:        arg.ThumbnailURL,
		minPriceVND:         arg.MinPriceVND,
		maxPriceVND:         arg.MaxPriceVND,
		status:              arg.Status,
		ratingAvgX100:       arg.RatingAvgX100,
		reviewCount:         arg.ReviewCount,
		inStock:             arg.InStock,
		skuCount:            arg.SKUCount,
		skuCodes:            arg.SKUCodes,
		skuAttributesText:   arg.SKUAttributesText,
		skuIDs:              arg.SKUIDs,
		defaultSKUID:        arg.DefaultSKUID,
		colors:              arg.Colors,
		colorsFolded:        arg.ColorsFolded,
		colorCodes:          arg.ColorCodes,
		sizes:               arg.Sizes,
		sizesFolded:         arg.SizesFolded,
		deleted:             false,
		textHash:            textHash,
		hasEmbedding:        hasEmb,
		sourceUpdatedAt:     arg.SourceUpdatedAt,
	}
	return 1, nil
}

func (tx *memReindexBatchTx) LockLiveProductsForMeiliRefresh(_ context.Context, productIDs []string) ([]db.LockLiveProductsForMeiliRefreshRow, error) {
	if tx.lockCalls != nil {
		*tx.lockCalls++
	}
	seen := make(map[string]struct{}, len(productIDs))
	rows := make([]db.LockLiveProductsForMeiliRefreshRow, 0, len(productIDs))
	for _, productID := range productIDs {
		if _, dup := seen[productID]; dup {
			continue
		}
		seen[productID] = struct{}{}
		p, ok := tx.products[productID]
		if !ok || p.deleted || (p.status != "APPROVED" && p.status != "OUT_OF_STOCK") {
			continue
		}
		rows = append(rows, db.LockLiveProductsForMeiliRefreshRow{
			ProductID:           p.productID,
			ShopID:              p.shopID,
			CategoryID:          p.categoryID,
			CategoryAncestorIDs: p.categoryAncestorIDs,
			Name:                p.name,
			NameFolded:          p.nameFolded,
			Slug:                p.slug,
			Description:         p.description,
			ThumbnailURL:        p.thumbnailURL,
			MinPriceVND:         p.minPriceVND,
			MaxPriceVND:         p.maxPriceVND,
			EffectivePriceVnd:   p.effectivePriceVND,
			OriginalPriceVnd:    p.originalPriceVND,
			Status:              p.status,
			RatingAvgX100:       p.ratingAvgX100,
			ReviewCount:         p.reviewCount,
			InStock:             p.inStock,
			SKUCount:            p.skuCount,
			SKUCodes:            p.skuCodes,
			SKUAttributesText:   p.skuAttributesText,
			SKUIDs:              p.skuIDs,
			DefaultSKUID:        p.defaultSKUID,
			Colors:              p.colors,
			ColorsFolded:        p.colorsFolded,
			ColorCodes:          p.colorCodes,
			Sizes:               p.sizes,
			SizesFolded:         p.sizesFolded,
			Deleted:             p.deleted,
			TextHash:            p.textHash,
			SourceUpdatedAt:     p.sourceUpdatedAt,
			UpdatedAt:           p.sourceUpdatedAt,
		})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ProductID < rows[j].ProductID })
	return rows, nil
}

func (tx *memReindexBatchTx) GetProductDiscountPricesBatch(_ context.Context, productIDs []string) ([]db.GetProductDiscountPricesBatchRow, error) {
	out := make([]db.GetProductDiscountPricesBatchRow, 0, len(productIDs))
	for _, id := range productIDs {
		p, ok := tx.products[id]
		if !ok || p.deleted {
			continue
		}
		out = append(out, db.GetProductDiscountPricesBatchRow{
			ProductID:         p.productID,
			EffectivePriceVnd: p.effectivePriceVND,
			OriginalPriceVnd:  p.originalPriceVND,
		})
	}
	return out, nil
}

func TestProcessReindexBatch_RefreshesLegacyMeiliDocWhenSourceUpdatedAtNewerThanSnapshot(t *testing.T) {
	ctx := context.Background()
	tProduct := time.Date(2026, 12, 2, 0, 59, 23, 0, time.UTC)
	tReview := time.Date(2026, 12, 2, 1, 4, 40, 0, time.UTC)

	repo := newMemReindexBatchRepo()
	// Live product reviewed after products.updated_at (CreateReview bumps source_updated_at without mutating products.updated_at).
	const reviewedID = "eec9e611-5862-45af-b5f3-7c1fa55feed6"
	repo.products[reviewedID] = memReindexRow{
		productID:           reviewedID,
		shopID:              "shop-1",
		categoryID:          "cat-1",
		categoryAncestorIDs: []string{"cat-1"},
		name:                "Áo thun Cotton Compact 220gsm Trắng",
		nameFolded:          "ao thun cotton compact 220gsm trang",
		slug:                "ao-thun-cotton-compact-220gsm-trang",
		minPriceVND:         179000,
		maxPriceVND:         179000,
		status:              "APPROVED",
		ratingAvgX100:       500,
		reviewCount:         3,
		inStock:             true,
		skuCount:            2,
		skuCodes:            []string{"SKU-1"},
		skuIDs:              []string{"sku-1"},
		defaultSKUID:        "sku-1",
		deleted:             false,
		textHash:            "hash-existing",
		hasEmbedding:        true,
		sourceUpdatedAt:     tReview,
	}
	// Live reviewed product with active shop discount in product_embeddings.
	const discountedID = "prod-discounted-reviewed"
	repo.products[discountedID] = memReindexRow{
		productID:           discountedID,
		shopID:              "shop-1",
		categoryID:          "cat-1",
		categoryAncestorIDs: []string{"cat-1"},
		name:                "Áo polo khuyến mãi",
		nameFolded:          "ao polo khuyen mai",
		slug:                "ao-polo-khuyen-mai",
		minPriceVND:         200000,
		maxPriceVND:         200000,
		effectivePriceVND:   149000,
		originalPriceVND:    200000,
		status:              "APPROVED",
		ratingAvgX100:       480,
		reviewCount:         5,
		inStock:             true,
		deleted:             false,
		sourceUpdatedAt:     tReview,
	}
	// Normal product whose source_updated_at == snapshot UpdatedAt.
	const normalID = "prod-normal"
	repo.products[normalID] = memReindexRow{
		productID:       normalID,
		shopID:          "shop-1",
		categoryID:      "cat-1",
		name:            "Áo thun 189k",
		nameFolded:      "ao thun 189k",
		slug:            "ao-thun-189k",
		minPriceVND:     189000,
		maxPriceVND:     189000,
		status:          "APPROVED",
		inStock:         true,
		deleted:         false,
		sourceUpdatedAt: tProduct,
	}
	// S4 tombstones (newer and equal timestamps) must NEVER be resurrected.
	repo.products["prod-tomb-newer"] = memReindexRow{
		productID:       "prod-tomb-newer",
		shopID:          "shop-1",
		deleted:         true,
		sourceUpdatedAt: tReview,
	}
	repo.products["prod-tomb-equal"] = memReindexRow{
		productID:       "prod-tomb-equal",
		shopID:          "shop-1",
		deleted:         true,
		sourceUpdatedAt: tProduct,
	}

	meiliStub := newStubBatchMeili()
	// Pre-populate legacy Meilisearch documents missing sort_price_vnd (0 before UC-S18).
	meiliStub.docs[reviewedID] = meili.ProductDoc{
		ID:           reviewedID,
		ShopID:       "shop-1",
		Name:         "Áo thun Cotton Compact 220gsm Trắng",
		MinPriceVND:  179000,
		MaxPriceVND:  179000,
		SortPriceVND: 0,
		Status:       "APPROVED",
		InStock:      true,
	}
	meiliStub.docs[discountedID] = meili.ProductDoc{
		ID:           discountedID,
		ShopID:       "shop-1",
		Name:         "Áo polo khuyến mãi",
		MinPriceVND:  200000,
		MaxPriceVND:  200000,
		SortPriceVND: 0,
		Status:       "APPROVED",
		InStock:      true,
	}

	idx := New(ctx, nil, meiliStub, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer idx.Stop()
	idx.reindexRepo = repo

	catMap := map[string]db.SearchCategory{
		"cat-1": {CategoryID: "cat-1", Name: "Áo nam", Slug: "ao-nam"},
	}
	shopMap := map[string]db.SearchShop{
		"shop-1": {ShopID: "shop-1", Name: "Coolmate Store", Slug: "coolmate-store", Status: "ACTIVE"},
	}

	items := []*productv1.IndexableProduct{
		{
			Id: reviewedID, ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Tên Snapshot Cũ Hơn", Slug: "ao-thun-cotton-compact-220gsm-trang",
			MinPriceVnd: 179000, MaxPriceVnd: 179000,
			Status:        productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			RatingAvgX100: 400, ReviewCount: 1, TotalStock: 10,
			UpdatedAt: timestamppb.New(tProduct),
		},
		{
			Id: discountedID, ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Áo polo khuyến mãi", Slug: "ao-polo-khuyen-mai",
			MinPriceVnd: 200000, MaxPriceVnd: 200000,
			Status:        productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			RatingAvgX100: 480, ReviewCount: 5, TotalStock: 8,
			UpdatedAt: timestamppb.New(tProduct),
		},
		{
			Id: normalID, ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Áo thun 189k", Slug: "ao-thun-189k",
			MinPriceVnd: 189000, MaxPriceVnd: 189000,
			Status:     productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			TotalStock: 5,
			UpdatedAt:  timestamppb.New(tProduct),
		},
		{
			Id: "prod-tomb-newer", ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Deleted Newer", Slug: "deleted-newer",
			MinPriceVnd: 100000, MaxPriceVnd: 100000,
			Status:     productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			TotalStock: 5,
			UpdatedAt:  timestamppb.New(tProduct),
		},
		{
			Id: "prod-tomb-equal", ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Deleted Equal", Slug: "deleted-equal",
			MinPriceVnd: 100000, MaxPriceVnd: 100000,
			Status:     productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			TotalStock: 5,
			UpdatedAt:  timestamppb.New(tProduct),
		},
	}

	indexed, embedded, err := idx.processReindexBatch(ctx, items, ReindexOptions{
		ReindexProducts:   true,
		ReindexEmbeddings: false,
	}, catMap, shopMap)
	if err != nil {
		t.Fatalf("processReindexBatch: %v", err)
	}
	if indexed != 3 || embedded != 0 {
		t.Fatalf("processReindexBatch counts = (indexed=%d, embedded=%d), want (3, 0)", indexed, embedded)
	}

	// 1. Legacy reviewed product must be refreshed in Meilisearch with sort_price_vnd=179000
	//    while preserving newer live fields from product_embeddings (never clobbered by older snapshot).
	docReviewed, ok := meiliStub.docs[reviewedID]
	if !ok {
		t.Fatalf("expected %s in Meilisearch", reviewedID)
	}
	if docReviewed.SortPriceVND != 179000 || docReviewed.MinPriceVND != 179000 || docReviewed.EffectivePriceVND != 0 || docReviewed.OriginalPriceVND != 0 {
		t.Fatalf("reviewed doc prices = (min=%d eff=%d orig=%d sort=%d), want (179000, 0, 0, 179000)",
			docReviewed.MinPriceVND, docReviewed.EffectivePriceVND, docReviewed.OriginalPriceVND, docReviewed.SortPriceVND)
	}
	if docReviewed.Name != "Áo thun Cotton Compact 220gsm Trắng" || docReviewed.RatingAvgX100 != 500 || docReviewed.ReviewCount != 3 {
		t.Fatalf("reviewed doc live fields clobbered: name=%q rating=%d reviews=%d",
			docReviewed.Name, docReviewed.RatingAvgX100, docReviewed.ReviewCount)
	}
	if docReviewed.ShopName != "Coolmate Store" || docReviewed.CategoryName != "Áo nam" {
		t.Fatalf("reviewed doc metadata not refreshed: shop=%q cat=%q", docReviewed.ShopName, docReviewed.CategoryName)
	}
	if pgRow := repo.products[reviewedID]; !pgRow.sourceUpdatedAt.Equal(tReview) || pgRow.reviewCount != 3 {
		t.Fatalf("PG row was clobbered by older snapshot: source_updated_at=%v reviews=%d", pgRow.sourceUpdatedAt, pgRow.reviewCount)
	}

	// 2. Discounted reviewed product must expose derived sort_price_vnd=149000 + effective/original prices.
	docDisc, ok := meiliStub.docs[discountedID]
	if !ok {
		t.Fatalf("expected %s in Meilisearch", discountedID)
	}
	if docDisc.SortPriceVND != 149000 || docDisc.EffectivePriceVND != 149000 || docDisc.OriginalPriceVND != 200000 {
		t.Fatalf("discounted doc prices = (min=%d eff=%d orig=%d sort=%d), want (200000, 149000, 200000, 149000)",
			docDisc.MinPriceVND, docDisc.EffectivePriceVND, docDisc.OriginalPriceVND, docDisc.SortPriceVND)
	}

	// 3. Normal product indexed as usual.
	if docNorm := meiliStub.docs[normalID]; docNorm.SortPriceVND != 189000 {
		t.Fatalf("normal doc sort_price_vnd = %d, want 189000", docNorm.SortPriceVND)
	}

	// 4. S4 tombstones must remain deleted and absent from Meilisearch.
	for _, tombID := range []string{"prod-tomb-newer", "prod-tomb-equal"} {
		if !repo.products[tombID].deleted {
			t.Fatalf("S4 violation: tombstone %s was resurrected in PG", tombID)
		}
		if _, exists := meiliStub.docs[tombID]; exists {
			t.Fatalf("S4 violation: tombstone %s was pushed to Meilisearch", tombID)
		}
	}
}

func TestProcessReindexBatch_ConcurrentLiveEventAndDeleteRace(t *testing.T) {
	ctx := context.Background()
	t1 := time.Date(2026, 12, 2, 0, 59, 23, 0, time.UTC)
	t2 := t1.Add(30 * time.Second)

	repo := newMemReindexBatchRepo()
	repo.products["prod-race-live"] = memReindexRow{
		productID:       "prod-race-live",
		shopID:          "shop-1",
		categoryID:      "cat-1",
		name:            "Tên cũ",
		nameFolded:      "ten cu",
		slug:            "prod-race-live",
		minPriceVND:     199000,
		maxPriceVND:     199000,
		status:          "APPROVED",
		inStock:         true,
		sourceUpdatedAt: t1,
	}
	repo.products["prod-race-deleted"] = memReindexRow{
		productID:       "prod-race-deleted",
		shopID:          "shop-1",
		categoryID:      "cat-1",
		name:            "Sắp bị xoá",
		nameFolded:      "sap bi xoa",
		slug:            "prod-race-deleted",
		minPriceVND:     120000,
		maxPriceVND:     120000,
		status:          "APPROVED",
		inStock:         true,
		sourceUpdatedAt: t1,
	}
	// Simulate concurrent live events arriving AFTER GetProductEmbeddingStatesBatch and BEFORE WithTx.
	repo.beforeTxHook = func(products map[string]memReindexRow) {
		live := products["prod-race-live"]
		live.name = "Tên mới từ live event"
		live.nameFolded = "ten moi tu live event"
		live.minPriceVND = 159000
		live.maxPriceVND = 159000
		live.sourceUpdatedAt = t2
		products["prod-race-live"] = live

		del := products["prod-race-deleted"]
		del.deleted = true
		del.sourceUpdatedAt = t2
		products["prod-race-deleted"] = del
	}

	meiliStub := newStubBatchMeili()
	meiliStub.docs["prod-race-live"] = meili.ProductDoc{
		ID:           "prod-race-live",
		ShopID:       "shop-1",
		Name:         "Legacy doc",
		MinPriceVND:  199000,
		SortPriceVND: 0,
		Status:       "APPROVED",
		InStock:      true,
	}

	idx := New(ctx, nil, meiliStub, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer idx.Stop()
	idx.reindexRepo = repo

	items := []*productv1.IndexableProduct{
		{
			Id: "prod-race-live", ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Snapshot t1", Slug: "prod-race-live",
			MinPriceVnd: 199000, MaxPriceVnd: 199000,
			Status:     productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			TotalStock: 5,
			UpdatedAt:  timestamppb.New(t1),
		},
		{
			Id: "prod-race-deleted", ShopId: "shop-1", CategoryId: "cat-1",
			Name: "Snapshot t1", Slug: "prod-race-deleted",
			MinPriceVnd: 120000, MaxPriceVnd: 120000,
			Status:     productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			TotalStock: 5,
			UpdatedAt:  timestamppb.New(t1),
		},
	}

	indexed, _, err := idx.processReindexBatch(ctx, items, ReindexOptions{ReindexProducts: true}, nil, nil)
	if err != nil {
		t.Fatalf("processReindexBatch race: %v", err)
	}
	if indexed != 1 {
		t.Fatalf("expected indexed=1 (only prod-race-live), got %d", indexed)
	}

	// prod-race-live: Meili refreshed from authoritative live PG row (NOT overwritten by stale t1 snapshot).
	docLive := meiliStub.docs["prod-race-live"]
	if docLive.Name != "Tên mới từ live event" || docLive.SortPriceVND != 159000 || docLive.MinPriceVND != 159000 {
		t.Fatalf("prod-race-live unexpected Meili doc: %+v", docLive)
	}
	if repo.products["prod-race-live"].name != "Tên mới từ live event" {
		t.Fatalf("prod-race-live PG row clobbered: %+v", repo.products["prod-race-live"])
	}

	// prod-race-deleted: tombstoned mid-batch -> NEVER resurrected in PG or Meili.
	if !repo.products["prod-race-deleted"].deleted {
		t.Fatalf("S4 race violation: prod-race-deleted resurrected in PG")
	}
	if _, exists := meiliStub.docs["prod-race-deleted"]; exists {
		t.Fatalf("S4 race violation: prod-race-deleted pushed to Meilisearch")
	}
}

type stubReindexProductClient struct {
	items []*productv1.IndexableProduct
}

func (c *stubReindexProductClient) ListCategories(context.Context, *productv1.ListCategoriesRequest, ...grpc.CallOption) (*productv1.ListCategoriesResponse, error) {
	return &productv1.ListCategoriesResponse{}, nil
}

func (c *stubReindexProductClient) ListProductsForIndex(_ context.Context, in *productv1.ListProductsForIndexRequest, _ ...grpc.CallOption) (*productv1.ListProductsForIndexResponse, error) {
	afterID := in.GetAfterId()
	pageSize := int(in.GetPageSize())
	if pageSize <= 0 {
		pageSize = defaultReindexBatchSize
	}

	page := make([]*productv1.IndexableProduct, 0, pageSize)
	for _, it := range c.items {
		if afterID != "" && it.GetId() <= afterID {
			continue
		}
		page = append(page, it)
		if len(page) == pageSize {
			break
		}
	}

	var nextCursor string
	hasMore := false
	if len(page) > 0 {
		nextCursor = page[len(page)-1].GetId()
		for _, it := range c.items {
			if it.GetId() > nextCursor {
				hasMore = true
				break
			}
		}
	}
	return &productv1.ListProductsForIndexResponse{
		Items:      page,
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

type countingReindexMeili struct {
	*stubBatchMeili
	upsertCalls int
	upsertSizes []int
	failUpsert  error
}

func newCountingReindexMeili() *countingReindexMeili {
	return &countingReindexMeili{stubBatchMeili: newStubBatchMeili()}
}

func (m *countingReindexMeili) UpsertProducts(ctx context.Context, docs []meili.ProductDoc, wait bool) error {
	m.mu.Lock()
	m.upsertCalls++
	m.upsertSizes = append(m.upsertSizes, len(docs))
	err := m.failUpsert
	m.mu.Unlock()
	if err != nil {
		return err
	}
	return m.stubBatchMeili.UpsertProducts(ctx, docs, wait)
}

func TestProcessReindexBatch_2000ProductsBatchLockAndBatchSize(t *testing.T) {
	ctx := context.Background()
	const totalProducts = 2000

	tProduct := time.Date(2026, 12, 10, 1, 0, 0, 0, time.UTC)
	tReview := tProduct.Add(5 * time.Minute)

	repo := newMemReindexBatchRepo()
	meiliStub := newCountingReindexMeili()
	allItems := make([]*productv1.IndexableProduct, 0, totalProducts)

	for i := 1; i <= totalProducts; i++ {
		id := fmt.Sprintf("prod-%04d", i)
		price := int64(150000 + (i%50)*1000)
		effPrice := int64(0)
		origPrice := int64(0)
		if i%10 == 0 {
			effPrice = price - 20000
			origPrice = price
		}

		repo.products[id] = memReindexRow{
			productID:           id,
			shopID:              "shop-1",
			categoryID:          "cat-1",
			categoryAncestorIDs: []string{"cat-1"},
			name:                fmt.Sprintf("Áo thun live %04d", i),
			nameFolded:          fmt.Sprintf("ao thun live %04d", i),
			slug:                fmt.Sprintf("ao-thun-%04d", i),
			minPriceVND:         price,
			maxPriceVND:         price,
			effectivePriceVND:   effPrice,
			originalPriceVND:    origPrice,
			status:              "APPROVED",
			ratingAvgX100:       490,
			reviewCount:         4,
			inStock:             true,
			skuCount:            1,
			skuCodes:            []string{fmt.Sprintf("SKU-%04d", i)},
			skuIDs:              []string{fmt.Sprintf("sku-%04d", i)},
			defaultSKUID:        fmt.Sprintf("sku-%04d", i),
			deleted:             false,
			textHash:            "hash-live",
			hasEmbedding:        true,
			sourceUpdatedAt:     tReview,
		}
		// Pre-populate legacy Meilisearch doc missing sort_price_vnd.
		meiliStub.docs[id] = meili.ProductDoc{
			ID:           id,
			ShopID:       "shop-1",
			Name:         fmt.Sprintf("Áo thun live %04d", i),
			MinPriceVND:  price,
			MaxPriceVND:  price,
			SortPriceVND: 0,
			Status:       "APPROVED",
			InStock:      true,
		}
		allItems = append(allItems, &productv1.IndexableProduct{
			Id: id, ShopId: "shop-1", CategoryId: "cat-1",
			Name: fmt.Sprintf("Snapshot cũ %04d", i), Slug: fmt.Sprintf("ao-thun-%04d", i),
			MinPriceVnd: price, MaxPriceVnd: price,
			Status:        productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			RatingAvgX100: 400, ReviewCount: 1, TotalStock: 10,
			UpdatedAt: timestamppb.New(tProduct),
		})
	}

	prodClient := &stubReindexProductClient{items: allItems}
	idx := New(ctx, nil, meiliStub, nil, prodClient, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer idx.Stop()
	idx.reindexRepo = repo

	catMap := map[string]db.SearchCategory{
		"cat-1": {CategoryID: "cat-1", Name: "Áo nam", Slug: "ao-nam"},
	}
	shopMap := map[string]db.SearchShop{
		"shop-1": {ShopID: "shop-1", Name: "Nexus Store", Slug: "nexus-store", Status: "ACTIVE"},
	}

	var totalIndexed int64
	afterID := ""
	for {
		resp, err := prodClient.ListProductsForIndex(ctx, &productv1.ListProductsForIndexRequest{
			AfterId:  afterID,
			PageSize: defaultReindexBatchSize,
		})
		if err != nil {
			t.Fatalf("ListProductsForIndex: %v", err)
		}
		indexed, _, err := idx.processReindexBatch(ctx, resp.GetItems(), ReindexOptions{
			ReindexProducts:   true,
			ReindexEmbeddings: false,
			BatchSize:         defaultReindexBatchSize,
		}, catMap, shopMap)
		if err != nil {
			t.Fatalf("processReindexBatch: %v", err)
		}
		totalIndexed += indexed
		if !resp.GetHasMore() {
			break
		}
		afterID = resp.GetNextCursor()
	}

	if totalIndexed != totalProducts {
		t.Fatalf("totalIndexed = %d, want %d", totalIndexed, totalProducts)
	}
	if defaultReindexBatchSize != 500 || defaultReindexBatchSize > maxReindexBatchSize {
		t.Errorf("defaultReindexBatchSize = %d (max=%d), want 500", defaultReindexBatchSize, maxReindexBatchSize)
	}
	if repo.lockCalls != 4 {
		t.Errorf("PG lock calls = %d, want 4 (1 batch lock per 500-product batch)", repo.lockCalls)
	}
	if meiliStub.upsertCalls != 4 {
		t.Errorf("Meilisearch UpsertProducts calls = %d, want 4 (batch sizes=%v)", meiliStub.upsertCalls, meiliStub.upsertSizes)
	}
	t.Logf("2000 products reindexed: batch_size=%d pg_lock_calls=%d meili_upsert_calls=%d batch_sizes=%v",
		defaultReindexBatchSize, repo.lockCalls, meiliStub.upsertCalls, meiliStub.upsertSizes)

	// Verify refreshed Meilisearch documents preserved newer live PG fields and discount sort_price_vnd.
	if len(meiliStub.docs) != totalProducts {
		t.Fatalf("meili doc count = %d, want %d", len(meiliStub.docs), totalProducts)
	}
	doc1 := meiliStub.docs["prod-0001"]
	if doc1.Name != "Áo thun live 0001" || doc1.ReviewCount != 4 || doc1.SortPriceVND != 151000 {
		t.Fatalf("prod-0001 unexpected refreshed doc: %+v", doc1)
	}
	doc10 := meiliStub.docs["prod-0010"]
	if doc10.EffectivePriceVND != 140000 || doc10.OriginalPriceVND != 160000 || doc10.SortPriceVND != 140000 {
		t.Fatalf("prod-0010 unexpected discounted doc: %+v", doc10)
	}
}

func TestProcessReindexBatch_MixedBatchAndS1S4Invariants(t *testing.T) {
	ctx := context.Background()
	t1 := time.Date(2026, 12, 10, 1, 0, 0, 0, time.UTC)
	t2 := t1.Add(10 * time.Minute)

	repo := newMemReindexBatchRepo()
	// Interleaved by product_id:
	// - p-01: refreshFromPGOnly (live, reviewed at t2 > t1)
	// - p-02: normal upsert (source_updated_at == t1)
	// - p-03: refreshFromPGOnly that gets tombstoned concurrently before WithTx (S4: must NOT resurrect!)
	// - p-04: pre-existing S4 tombstone at t2 (filtered before WithTx, must NOT resurrect!)
	// - p-05: normal upsert (brand new row)
	// - p-06: refreshFromPGOnly with active shop discount
	repo.products["p-01"] = memReindexRow{
		productID: "p-01", shopID: "shop-1", categoryID: "cat-1",
		name: "Live Reviewed 01", nameFolded: "live reviewed 01", slug: "p-01",
		minPriceVND: 180000, maxPriceVND: 180000, status: "APPROVED",
		ratingAvgX100: 500, reviewCount: 7, inStock: true, sourceUpdatedAt: t2,
	}
	repo.products["p-02"] = memReindexRow{
		productID: "p-02", shopID: "shop-1", categoryID: "cat-1",
		name: "Old Name 02", nameFolded: "old name 02", slug: "p-02",
		minPriceVND: 190000, maxPriceVND: 190000, status: "APPROVED",
		inStock: true, sourceUpdatedAt: t1,
	}
	repo.products["p-03"] = memReindexRow{
		productID: "p-03", shopID: "shop-1", categoryID: "cat-1",
		name: "About To Be Tombstoned 03", nameFolded: "about to be tombstoned 03", slug: "p-03",
		minPriceVND: 150000, maxPriceVND: 150000, status: "APPROVED",
		inStock: true, sourceUpdatedAt: t2,
	}
	repo.products["p-04"] = memReindexRow{
		productID: "p-04", shopID: "shop-1", deleted: true, sourceUpdatedAt: t2,
	}
	repo.products["p-06"] = memReindexRow{
		productID: "p-06", shopID: "shop-1", categoryID: "cat-1",
		name: "Discounted Live 06", nameFolded: "discounted live 06", slug: "p-06",
		minPriceVND: 250000, maxPriceVND: 250000, effectivePriceVND: 199000, originalPriceVND: 250000,
		status: "APPROVED", inStock: true, sourceUpdatedAt: t2,
	}

	items := []*productv1.IndexableProduct{
		{Id: "p-01", ShopId: "shop-1", CategoryId: "cat-1", Name: "Stale 01", Slug: "p-01", MinPriceVnd: 180000, MaxPriceVnd: 180000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
		{Id: "p-02", ShopId: "shop-1", CategoryId: "cat-1", Name: "Updated 02", Slug: "p-02", MinPriceVnd: 195000, MaxPriceVnd: 195000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
		{Id: "p-03", ShopId: "shop-1", CategoryId: "cat-1", Name: "Stale 03", Slug: "p-03", MinPriceVnd: 150000, MaxPriceVnd: 150000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
		{Id: "p-04", ShopId: "shop-1", CategoryId: "cat-1", Name: "Stale Tomb 04", Slug: "p-04", MinPriceVnd: 120000, MaxPriceVnd: 120000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
		{Id: "p-05", ShopId: "shop-1", CategoryId: "cat-1", Name: "Brand New 05", Slug: "p-05", MinPriceVnd: 210000, MaxPriceVnd: 210000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
		{Id: "p-06", ShopId: "shop-1", CategoryId: "cat-1", Name: "Stale 06", Slug: "p-06", MinPriceVnd: 250000, MaxPriceVnd: 250000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
	}

	// S1: Meilisearch failure inside WithTx MUST roll back PG mutations cleanly.
	meiliStub := newCountingReindexMeili()
	meiliStub.failUpsert = errors.New("meili temporarily unavailable")
	idx := New(ctx, nil, meiliStub, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer idx.Stop()
	idx.reindexRepo = repo

	if _, _, err := idx.processReindexBatch(ctx, items, ReindexOptions{ReindexProducts: true}, nil, nil); err == nil {
		t.Fatalf("S1: expected error when Meilisearch batch upsert fails")
	}
	if _, inserted := repo.products["p-05"]; inserted {
		t.Fatalf("S1 violation: brand-new p-05 persisted in PG despite Meilisearch failure")
	}
	if repo.products["p-02"].name != "Old Name 02" {
		t.Fatalf("S1 violation: p-02 mutated in PG despite Meilisearch failure: %+v", repo.products["p-02"])
	}

	// Retry after Meilisearch recovers, with p-03 concurrently tombstoned between state load and WithTx:
	// 3 contiguous refresh-run lock calls ([p-01], [p-03], [p-06]) interleaved in ascending product_id order
	// with upserts (p-02, p-05), 4 live docs pushed, both pre-existing (p-04) and mid-batch (p-03) tombstones preserved.
	repo.lockCalls = 0
	repo.beforeTxHook = func(products map[string]memReindexRow) {
		p3 := products["p-03"]
		p3.deleted = true
		p3.sourceUpdatedAt = t2.Add(time.Minute)
		products["p-03"] = p3
	}
	meiliStub.failUpsert = nil
	meiliStub.upsertCalls = 0

	indexed, _, err := idx.processReindexBatch(ctx, items, ReindexOptions{ReindexProducts: true}, nil, nil)
	if err != nil {
		t.Fatalf("processReindexBatch retry failed: %v", err)
	}
	if indexed != 4 {
		t.Fatalf("indexed = %d, want 4 (p-01, p-02, p-05, p-06)", indexed)
	}
	if repo.lockCalls != 3 {
		t.Errorf("mixed batch PG lock calls = %d, want 3 (one per contiguous refresh run in ascending order)", repo.lockCalls)
	}
	if meiliStub.upsertCalls != 1 {
		t.Errorf("mixed batch Meilisearch upsert calls = %d, want 1", meiliStub.upsertCalls)
	}
	if meiliStub.docs["p-01"].Name != "Live Reviewed 01" || meiliStub.docs["p-01"].ReviewCount != 7 {
		t.Fatalf("p-01 not refreshed from live PG: %+v", meiliStub.docs["p-01"])
	}
	if meiliStub.docs["p-02"].Name != "Updated 02" || repo.products["p-02"].name != "Updated 02" {
		t.Fatalf("p-02 not upserted: meili=%+v pg=%+v", meiliStub.docs["p-02"], repo.products["p-02"])
	}
	if meiliStub.docs["p-05"].Name != "Brand New 05" || repo.products["p-05"].name != "Brand New 05" {
		t.Fatalf("p-05 not inserted: meili=%+v pg=%+v", meiliStub.docs["p-05"], repo.products["p-05"])
	}
	if meiliStub.docs["p-06"].SortPriceVND != 199000 || meiliStub.docs["p-06"].EffectivePriceVND != 199000 {
		t.Fatalf("p-06 discount price not preserved: %+v", meiliStub.docs["p-06"])
	}
	for _, tombID := range []string{"p-03", "p-04"} {
		if !repo.products[tombID].deleted {
			t.Fatalf("S4 violation: tombstone %s resurrected in PG", tombID)
		}
		if _, exists := meiliStub.docs[tombID]; exists {
			t.Fatalf("S4 violation: tombstone %s pushed to Meilisearch", tombID)
		}
	}
}
