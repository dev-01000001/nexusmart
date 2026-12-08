package server

import (
	"fmt"
	"math"
	"sync"
	"testing"

	cartv1 "github.com/nexusmart/core/gen/go/nexusmart/cart/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestCartAtomicAddItemConcurrencyAndCapM12(t *testing.T) {
	skus := make(map[string]*productv1.SKU, maxCartDistinctSKUs+2)
	for i := 0; i <= maxCartDistinctSKUs; i++ {
		id := fmt.Sprintf("sku-%03d", i)
		skus[id] = &productv1.SKU{
			Id: id, ProductId: "p-" + id, ShopId: "shop-a",
			ProductName: "Prod " + id, Name: "Std", PriceVnd: 10000,
			AvailableStock: 50, WeightGrams: 100, IsActive: true,
		}
	}
	prod := &fakeProductClient{skus: skus}
	srv, _ := newTestCartServer(t, prod, nil)
	ctx := buyerCtx("buyer-atomic")

	// 1. 10 concurrent AddItem(+1) calls on the same SKU must not lose updates (atomic Lua).
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: "sku-000", Quantity: 1}); err != nil {
				t.Errorf("concurrent AddItem failed: %v", err)
			}
		}()
	}
	wg.Wait()
	got, err := srv.GetCart(ctx, &cartv1.GetCartRequest{})
	if err != nil {
		t.Fatalf("GetCart: %v", err)
	}
	if got.Cart.TotalItems != 10 {
		t.Fatalf("expected 10 items after 10 concurrent AddItem(+1), got %d", got.Cart.TotalItems)
	}

	// 2. Filling up to maxCartDistinctSKUs succeeds, and adding one more distinct SKU fails with CART_LIMIT_EXCEEDED.
	for i := 1; i < maxCartDistinctSKUs; i++ {
		id := fmt.Sprintf("sku-%03d", i)
		if _, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: id, Quantity: 1}); err != nil {
			t.Fatalf("AddItem %s failed: %v", id, err)
		}
	}
	_, err = srv.AddItem(ctx, &cartv1.AddItemRequest{
		SkuId:    fmt.Sprintf("sku-%03d", maxCartDistinctSKUs),
		Quantity: 1,
	})
	if status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("expected FailedPrecondition when exceeding maxCartDistinctSKUs, got %v", err)
	}
}

func TestCartExcludesOutOfStockFromTotalsAndGuardsWeightOverflowM12H14(t *testing.T) {
	prod := &fakeProductClient{
		skus: map[string]*productv1.SKU{
			"sku-heavy": {
				Id: "sku-heavy", ProductId: "p-1", ShopId: "shop-a",
				ProductName: "Heavy", Name: "XL", PriceVnd: 50000,
				AvailableStock: 100000, WeightGrams: 50000, IsActive: true,
			},
			"sku-becomes-oos": {
				Id: "sku-becomes-oos", ProductId: "p-2", ShopId: "shop-a",
				ProductName: "Flash", Name: "M", PriceVnd: 120000,
				AvailableStock: 5, WeightGrams: 200, IsActive: true,
			},
		},
	}
	srv, _ := newTestCartServer(t, prod, nil)
	ctx := buyerCtx("buyer-totals")

	if _, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: "sku-heavy", Quantity: 50000}); err != nil {
		t.Fatalf("AddItem heavy: %v", err)
	}
	if _, err := srv.AddItem(ctx, &cartv1.AddItemRequest{SkuId: "sku-becomes-oos", Quantity: 2}); err != nil {
		t.Fatalf("AddItem oos: %v", err)
	}

	// Now sku-becomes-oos sells out (AvailableStock -> 0).
	prod.skus["sku-becomes-oos"].AvailableStock = 0

	got, err := srv.GetCart(ctx, &cartv1.GetCartRequest{})
	if err != nil {
		t.Fatalf("GetCart: %v", err)
	}
	grp := got.Cart.ShopGroups[0]
	// Weight 50000 * 50000 = 2,500,000,000 > MaxInt32 -> clamped to MaxInt32 instead of wrapping negative!
	if grp.TotalWeightGrams != math.MaxInt32 {
		t.Fatalf("expected clamped MaxInt32 weight, got %d", grp.TotalWeightGrams)
	}
	// Out-of-stock SKU must be marked unavailable and excluded from subtotal & selected totals.
	expectedSub := int64(50000) * int64(50000)
	if grp.SubtotalVnd != expectedSub || got.Cart.SelectedSubtotalVnd != expectedSub {
		t.Fatalf("OOS SKU leaked into subtotal: grp=%d selected=%d want=%d", grp.SubtotalVnd, got.Cart.SelectedSubtotalVnd, expectedSub)
	}
	if got.Cart.TotalItems != 50000 || got.Cart.SelectedTotalItems != 50000 {
		t.Fatalf("OOS SKU leaked into item counts: total=%d selected=%d", got.Cart.TotalItems, got.Cart.SelectedTotalItems)
	}
}
