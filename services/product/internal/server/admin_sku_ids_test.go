package server

import (
	"context"
	"io"
	"log/slog"
	"testing"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/product/internal/events"
	"github.com/nexusmart/core/services/product/internal/store"
)

func TestL07_ListProductsBySKUIDs_AdminCapProductsReadIncludesNonPublicInactiveAndSuspended(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	statusHandler := events.NewShopStatusHandler(st, slog.New(slog.NewTextHandler(io.Discard, nil)))

	adminCtx := ctxWithRole("admin-l07", "admin", "")
	buyerCtx := ctxWithRole("buyer-l07", "buyer", "")
	sellerCtx := ctxWithRole("seller-l07", "seller", "shop-bd")
	otherShopSellerCtx := ctxWithRole("seller-susp", "seller", "shop-susp")

	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name:              "Ao Thun L07",
		Slug:              "ao-thun-l07",
		CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	createProd := func(ctx context.Context, name, slug, skuCode string) (*productv1.Product, string) {
		t.Helper()
		resp, cErr := srv.CreateProduct(ctx, &productv1.CreateProductRequest{
			CategoryId:  catID,
			Name:        name,
			Slug:        slug,
			Description: "mo ta " + name,
			Skus: []*productv1.SKUInput{
				{SkuCode: skuCode, Name: "Size L", PriceVnd: 199000, Stock: 20},
			},
		})
		if cErr != nil {
			t.Fatalf("CreateProduct(%s): %v", name, cErr)
		}
		return resp.GetProduct(), resp.GetProduct().GetSkus()[0].GetId()
	}

	// 1. PENDING product
	pPending, skuPending := createProd(sellerCtx, "Ao Pending Bach Dang", "ao-pending-bd", "BD-PEND-1")

	// 2. REJECTED product
	pRejected, skuRejected := createProd(sellerCtx, "Ao Rejected Bach Dang", "ao-rejected-bd", "BD-REJ-1")
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pRejected.GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_REJECT,
		Reason:    "khong dat",
	}); err != nil {
		t.Fatalf("reject product: %v", err)
	}

	// 3. HIDDEN product
	pHidden, skuHidden := createProd(sellerCtx, "Ao Hidden Bach Dang", "ao-hidden-bd", "BD-HID-1")
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pHidden.GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("approve hidden candidate: %v", err)
	}
	if _, err := srv.UpdateProduct(sellerCtx, &productv1.UpdateProductRequest{
		Id:     pHidden.GetId(),
		Status: productv1.ProductStatus_PRODUCT_STATUS_HIDDEN,
	}); err != nil {
		t.Fatalf("hide product: %v", err)
	}

	// 4. APPROVED product with an INACTIVE SKU
	pWithInactive, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId:  catID,
		Name:        "Ao Co SKU Ngung Ban",
		Slug:        "ao-co-sku-ngung-ban",
		Description: "mo ta",
		Skus: []*productv1.SKUInput{
			{SkuCode: "BD-ACT-1", Name: "Den / M", PriceVnd: 180000, Stock: 10},
			{SkuCode: "BD-OFF-1", Name: "Xam / L", PriceVnd: 180000, Stock: 10},
		},
	})
	if err != nil {
		t.Fatalf("create product with 2 skus: %v", err)
	}
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pWithInactive.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("approve pWithInactive: %v", err)
	}
	skuInactive := pWithInactive.GetProduct().GetSkus()[1].GetId()
	if err := st.DeactivateSKU(context.Background(), skuInactive); err != nil {
		t.Fatalf("DeactivateSKU: %v", err)
	}

	// 5. APPROVED product of a SUSPENDED shop
	pSuspended, skuSuspended := createProd(otherShopSellerCtx, "Ao Shop Tam Khoa", "ao-shop-tam-khoa", "SUSP-1")
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pSuspended.GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("approve suspended shop product: %v", err)
	}
	if err := statusHandler.HandleShopStatusChanged(context.Background(), "evt-l07-susp", events.ShopStatusChangedPayload{
		ShopID:     "shop-susp",
		FromStatus: "ACTIVE",
		ToStatus:   "SUSPENDED",
		Version:    1,
	}); err != nil {
		t.Fatalf("HandleShopStatusChanged: %v", err)
	}

	targetSKUs := []string{skuPending, skuRejected, skuHidden, skuInactive, skuSuspended}

	// Admin with products.read sees all 5 products AND the requested INACTIVE SKU metadata.
	adminResp, err := srv.ListProducts(adminCtx, &productv1.ListProductsRequest{
		SkuIds:   targetSKUs,
		Page:     1,
		PageSize: 50,
	})
	if err != nil {
		t.Fatalf("admin ListProducts(sku_ids): %v", err)
	}
	if adminResp.GetTotal() != 5 || len(adminResp.GetProducts()) != 5 {
		t.Fatalf("admin ListProducts(sku_ids): want 5 products, got total=%d len=%d", adminResp.GetTotal(), len(adminResp.GetProducts()))
	}
	foundSKU := make(map[string]string)
	for _, prod := range adminResp.GetProducts() {
		for _, sk := range prod.GetSkus() {
			foundSKU[sk.GetId()] = prod.GetName()
		}
	}
	for _, want := range []struct {
		skuID    string
		prodName string
	}{
		{skuPending, pPending.GetName()},
		{skuRejected, pRejected.GetName()},
		{skuHidden, pHidden.GetName()},
		{skuInactive, pWithInactive.GetProduct().GetName()},
		{skuSuspended, pSuspended.GetName()},
	} {
		if got := foundSKU[want.skuID]; got != want.prodName {
			t.Fatalf("admin ListProducts(sku_ids): sku %s want product %q, got %q", want.skuID, want.prodName, got)
		}
	}

	// Anonymous guest, buyer, and owning/suspended sellers MUST remain public-only when querying by sku_ids.
	for label, caller := range map[string]context.Context{
		"guest":       context.Background(),
		"buyer":       buyerCtx,
		"own_seller":  sellerCtx,
		"susp_seller": otherShopSellerCtx,
	} {
		resp, lErr := srv.ListProducts(caller, &productv1.ListProductsRequest{
			ShopId:   "shop-bd",
			SkuIds:   targetSKUs,
			Page:     1,
			PageSize: 50,
		})
		if lErr != nil {
			t.Fatalf("%s ListProducts(sku_ids): %v", label, lErr)
		}
		if resp.GetTotal() != 0 || len(resp.GetProducts()) != 0 {
			t.Fatalf("%s ListProducts(sku_ids): must hide non-public/inactive/suspended SKUs, got total=%d products=%+v", label, resp.GetTotal(), resp.GetProducts())
		}
	}
}
