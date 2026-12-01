package server

import (
	"fmt"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	cartv1 "github.com/nexusmart/core/gen/go/nexusmart/cart/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
)

func TestUCB05_SetItemsSelectedAndSelectedTotals(t *testing.T) {
	prod := &fakeProductClient{
		skus: map[string]*productv1.SKU{
			"sku-a1": {
				Id: "sku-a1", ProductId: "p-1", ShopId: "shop-a",
				ProductName: "Cà phê hạt", Name: "500g", PriceVnd: 120000,
				AvailableStock: 10, WeightGrams: 500, IsActive: true,
			},
			"sku-a2": {
				Id: "sku-a2", ProductId: "p-2", ShopId: "shop-a",
				ProductName: "Giấy lọc", Name: "100 tờ", PriceVnd: 50000,
				AvailableStock: 20, WeightGrams: 100, IsActive: true,
			},
			"sku-b1": {
				Id: "sku-b1", ProductId: "p-3", ShopId: "shop-b",
				ProductName: "Cốc gốm", Name: "Xanh", PriceVnd: 80000,
				AvailableStock: 5, WeightGrams: 350, IsActive: true,
			},
		},
	}
	srv, _ := newTestCartServer(t, prod, nil)
	ctx := buyerCtx("buyer-1")

	// Seed cart: newly added items default to selected=true.
	if _, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: "sku-a1", Quantity: 2}); err != nil {
		t.Fatalf("AddItem sku-a1: %v", err)
	}
	if _, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: "sku-a2", Quantity: 3}); err != nil {
		t.Fatalf("AddItem sku-a2: %v", err)
	}
	addResp, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: "sku-b1", Quantity: 1})
	if err != nil {
		t.Fatalf("AddItem sku-b1: %v", err)
	}
	// Total across all 3 items: qty = 2+3+1 = 6, vnd = 240k+150k+80k = 470k.
	if addResp.Cart.GetTotalItems() != 6 || addResp.Cart.GetTotalVnd() != 470000 ||
		addResp.Cart.GetSelectedTotalItems() != 6 || addResp.Cart.GetSelectedSubtotalVnd() != 470000 {
		t.Fatalf("initial totals mismatch: %+v", addResp.Cart)
	}

	// 1. Deselect single item (sku-a1) + unknown SKU ignored without error.
	res1, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		SkuIds:   []string{"sku-a1", "sku-unknown-999"},
		Selected: false,
	})
	if err != nil {
		t.Fatalf("SetItemsSelected single+unknown: %v", err)
	}
	// Legacy totals stay unchanged (all available items), selected totals drop sku-a1 (2 items, 240k).
	if res1.Cart.GetTotalItems() != 6 || res1.Cart.GetTotalVnd() != 470000 {
		t.Fatalf("legacy totals must stay unchanged: got items=%d vnd=%d", res1.Cart.GetTotalItems(), res1.Cart.GetTotalVnd())
	}
	if res1.Cart.GetSelectedTotalItems() != 4 || res1.Cart.GetSelectedSubtotalVnd() != 230000 {
		t.Fatalf("selected totals after unchecking sku-a1: want 4 / 230000, got %d / %d",
			res1.Cart.GetSelectedTotalItems(), res1.Cart.GetSelectedSubtotalVnd())
	}
	for _, g := range res1.Cart.GetShopGroups() {
		for _, it := range g.GetItems() {
			if it.GetSkuId() == "sku-unknown-999" {
				t.Fatalf("unknown SKU must never be added to cart")
			}
			if it.GetSkuId() == "sku-a1" && it.GetSelected() {
				t.Errorf("sku-a1 should be deselected")
			}
			if it.GetSkuId() == "sku-a2" && !it.GetSelected() {
				t.Errorf("sku-a2 should remain selected")
			}
		}
	}

	// 2. Deselect all items in shop-a (sku_ids empty, shop_id="shop-a"): returns shop-a scoped cart,
	// and does NOT touch shop-b.
	resShopA, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		ShopId:   "shop-a",
		Selected: false,
	})
	if err != nil {
		t.Fatalf("SetItemsSelected shop-a all false: %v", err)
	}
	if len(resShopA.Cart.GetShopGroups()) != 1 || resShopA.Cart.GetShopGroups()[0].GetShopId() != "shop-a" {
		t.Fatalf("response cart must be scoped to shop-a: %+v", resShopA.Cart.GetShopGroups())
	}
	if resShopA.Cart.GetSelectedTotalItems() != 0 || resShopA.Cart.GetSelectedSubtotalVnd() != 0 {
		t.Fatalf("shop-a selected totals want 0/0, got %d/%d",
			resShopA.Cart.GetSelectedTotalItems(), resShopA.Cart.GetSelectedSubtotalVnd())
	}
	if resShopA.Cart.GetTotalItems() != 5 || resShopA.Cart.GetTotalVnd() != 390000 {
		t.Fatalf("shop-a legacy totals want 5/390000, got %d/%d",
			resShopA.Cart.GetTotalItems(), resShopA.Cart.GetTotalVnd())
	}

	// Verify shop-b item remained selected in full cart.
	fullCart, err := srv.GetCart(ctx, &cartv1.GetCartRequest{})
	if err != nil {
		t.Fatalf("GetCart full: %v", err)
	}
	if fullCart.Cart.GetSelectedTotalItems() != 1 || fullCart.Cart.GetSelectedSubtotalVnd() != 80000 {
		t.Fatalf("only shop-b item should remain selected (1 / 80000), got %d / %d",
			fullCart.Cart.GetSelectedTotalItems(), fullCart.Cart.GetSelectedSubtotalVnd())
	}

	// 3. Cross-shop SKU inside shop-a scope must NOT modify shop-b item.
	if _, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		ShopId:   "shop-a",
		SkuIds:   []string{"sku-b1"},
		Selected: false,
	}); err != nil {
		t.Fatalf("SetItemsSelected cross-shop ignored: %v", err)
	}
	fullCart2, _ := srv.GetCart(ctx, &cartv1.GetCartRequest{})
	if fullCart2.Cart.GetSelectedTotalItems() != 1 || fullCart2.Cart.GetSelectedSubtotalVnd() != 80000 {
		t.Fatalf("shop-b item must not be modified by shop-a scoped call: got %d / %d",
			fullCart2.Cart.GetSelectedTotalItems(), fullCart2.Cart.GetSelectedSubtotalVnd())
	}

	// 4. Re-select all items across all shops (shop_id="", sku_ids=[]).
	resAll, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{Selected: true})
	if err != nil {
		t.Fatalf("SetItemsSelected all true: %v", err)
	}
	if resAll.Cart.GetSelectedTotalItems() != 6 || resAll.Cart.GetSelectedSubtotalVnd() != 470000 {
		t.Fatalf("all selected totals want 6/470000, got %d/%d",
			resAll.Cart.GetSelectedTotalItems(), resAll.Cart.GetSelectedSubtotalVnd())
	}

	// 5. >200 sku_ids rejected with InvalidArgument.
	tooMany := make([]string, 201)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("sku-%d", i)
	}
	if _, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		SkuIds:   tooMany,
		Selected: true,
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf(">200 sku_ids: want InvalidArgument, got %v", err)
	}

	// 6. Auth & object-level RBAC: cross-user rejected with PermissionDenied, service token rejected.
	if _, err := srv.SetItemsSelected(buyerCtx("buyer-2"), &cartv1.SetItemsSelectedRequest{
		UserId:   "buyer-1",
		Selected: false,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("cross-user SetItemsSelected: want PermissionDenied, got %v", err)
	}
	svcCtx := auth.WithClaims(ctx, &auth.Claims{Service: "order-service"})
	if _, err := srv.SetItemsSelected(svcCtx, &cartv1.SetItemsSelectedRequest{
		UserId:   "buyer-1",
		Selected: false,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token SetItemsSelected: want PermissionDenied, got %v", err)
	}
}

func TestUCB05_SetItemsSelectedSkipsUnavailableOnSelect(t *testing.T) {
	prod := &fakeProductClient{
		skus: map[string]*productv1.SKU{
			"sku-active": {
				Id: "sku-active", ProductId: "p-1", ShopId: "shop-a",
				ProductName: "Áo khoác", Name: "L", PriceVnd: 150000,
				AvailableStock: 10, WeightGrams: 300, IsActive: true,
			},
			"sku-inactive": {
				Id: "sku-inactive", ProductId: "p-2", ShopId: "shop-a",
				ProductName: "Áo ngừng bán", Name: "M", PriceVnd: 120000,
				AvailableStock: 10, WeightGrams: 300, IsActive: true,
			},
			"sku-zero-price": {
				Id: "sku-zero-price", ProductId: "p-3", ShopId: "shop-a",
				ProductName: "Áo lỗi giá", Name: "S", PriceVnd: 90000,
				AvailableStock: 10, WeightGrams: 300, IsActive: true,
			},
			"sku-deleted": {
				Id: "sku-deleted", ProductId: "p-4", ShopId: "shop-a",
				ProductName: "Áo đã xóa", Name: "XL", PriceVnd: 80000,
				AvailableStock: 10, WeightGrams: 300, IsActive: true,
			},
		},
	}
	srv, _ := newTestCartServer(t, prod, nil)
	ctx := buyerCtx("buyer-unavail")

	for _, id := range []string{"sku-active", "sku-inactive", "sku-zero-price", "sku-deleted"} {
		if _, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: id, Quantity: 1}); err != nil {
			t.Fatalf("AddItem %s: %v", id, err)
		}
	}

	// Seller hides/deactivates sku-inactive, zeroes price on sku-zero-price, and deletes sku-deleted.
	prod.skus["sku-inactive"].IsActive = false
	prod.skus["sku-inactive"].PriceVnd = 0
	prod.skus["sku-zero-price"].PriceVnd = 0
	delete(prod.skus, "sku-deleted")

	findItem := func(cart *cartv1.Cart, skuID string) *cartv1.CartItem {
		for _, g := range cart.GetShopGroups() {
			for _, it := range g.GetItems() {
				if it.GetSkuId() == skuID {
					return it
				}
			}
		}
		return nil
	}

	// 1. Deselect all within shop-a MUST still deselect inactive/zero-price SKUs of shop-a.
	resDeselectShop, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		ShopId:   "shop-a",
		Selected: false,
	})
	if err != nil {
		t.Fatalf("SetItemsSelected(shop-a, false): %v", err)
	}
	for _, id := range []string{"sku-active", "sku-inactive", "sku-zero-price"} {
		it := findItem(resDeselectShop.GetCart(), id)
		if it == nil || it.GetSelected() {
			t.Fatalf("expected %s deselected after shop-a deselect-all, got %+v", id, it)
		}
	}

	// 2. Deselect all globally MUST also deselect sku-deleted (SKU_NOT_FOUND).
	resDeselectAll, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		Selected: false,
	})
	if err != nil {
		t.Fatalf("SetItemsSelected(all, false): %v", err)
	}
	if it := findItem(resDeselectAll.GetCart(), "sku-deleted"); it == nil || it.GetSelected() {
		t.Fatalf("expected sku-deleted deselected after global deselect-all, got %+v", it)
	}

	// 3. Select all within shop-a MUST select ONLY sku-active (never re-enabling inactive or zero-price).
	resSelectShop, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		ShopId:   "shop-a",
		Selected: true,
	})
	if err != nil {
		t.Fatalf("SetItemsSelected(shop-a, true): %v", err)
	}
	if it := findItem(resSelectShop.GetCart(), "sku-active"); it == nil || !it.GetSelected() {
		t.Fatalf("expected sku-active selected, got %+v", it)
	}
	for _, id := range []string{"sku-inactive", "sku-zero-price"} {
		if it := findItem(resSelectShop.GetCart(), id); it == nil || it.GetSelected() {
			t.Fatalf("shop-a select-all MUST NOT select unavailable %s, got %+v", id, it)
		}
	}

	// 4. Select all globally (shop_id="") MUST also call fetchSKUsBatch and skip inactive, zero-price, and deleted SKUs.
	if _, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{Selected: false}); err != nil {
		t.Fatalf("reset deselect all: %v", err)
	}
	resSelectAll, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{Selected: true})
	if err != nil {
		t.Fatalf("SetItemsSelected(all, true): %v", err)
	}
	if it := findItem(resSelectAll.GetCart(), "sku-active"); it == nil || !it.GetSelected() {
		t.Fatalf("global select-all: expected sku-active selected, got %+v", it)
	}
	for _, id := range []string{"sku-inactive", "sku-zero-price", "sku-deleted"} {
		if it := findItem(resSelectAll.GetCart(), id); it == nil || it.GetSelected() {
			t.Fatalf("global select-all MUST NOT select unavailable %s, got %+v", id, it)
		}
	}

	// 5. Explicit sku_ids with selected=true MUST NOT re-select inactive or missing SKUs.
	resExplicit, err := srv.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		SkuIds:   []string{"sku-inactive", "sku-zero-price", "sku-deleted"},
		Selected: true,
	})
	if err != nil {
		t.Fatalf("SetItemsSelected explicit unavailable: %v", err)
	}
	for _, id := range []string{"sku-inactive", "sku-zero-price", "sku-deleted"} {
		if it := findItem(resExplicit.GetCart(), id); it == nil || it.GetSelected() {
			t.Fatalf("explicit select MUST NOT select unavailable %s, got %+v", id, it)
		}
	}
}
