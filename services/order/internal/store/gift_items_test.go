package store

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nexusmart/core/services/order/internal/db"
)

// Gift rows are listed after the bought ones and packed with them, but are not sales.
func TestGiftOrderItems(t *testing.T) {
	t.Run("memory", func(t *testing.T) { testGiftOrderItems(t, NewMemoryStore()) })
	t.Run("postgres", func(t *testing.T) {
		st, _ := openTempPostgresStore(t)
		testGiftOrderItems(t, st)
	})
}

func testGiftOrderItems(t *testing.T, st Store) {
	ctx := context.Background()
	now := time.Now().UTC()
	groupID, orderID := uuid.NewString(), uuid.NewString()
	if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID: groupID, BuyerID: "buyer-1", IdempotencyKey: "idem-gift", Status: "IN_PROGRESS", PaymentMethod: "COD",
		SalesChannel: "STOREFRONT", StorefrontShopID: "shop-1",
	}); err != nil {
		t.Fatalf("CreateCheckoutGroup: %v", err)
	}
	item := func(sku, product, giftProgramID string, qty int32, totalVND int64) db.InsertOrderItemParams {
		return db.InsertOrderItemParams{
			ID: uuid.NewString(), OrderID: orderID, SKUID: sku, ProductID: product, ProductName: product,
			UnitPriceVND: 100000, EffectiveUnitPriceVND: totalVND / int64(qty), Quantity: qty, LineTotalVND: totalVND, GiftProgramID: giftProgramID,
		}
	}
	if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{CheckoutGroupID: groupID, Now: now, Orders: []NewOrderRecord{{
		Order: db.InsertOrderParams{
			ID: orderID, OrderCode: "NM-GIFT-1", CheckoutGroupID: groupID, BuyerID: "buyer-1", ShopID: "shop-1", Status: "DELIVERED",
			PaymentMethod: "COD", SubtotalVND: 200000, TotalPayableVND: 200000, ShippingAddressJSON: []byte(`{}`),
			SalesChannel: "STOREFRONT", StorefrontShopID: "shop-1",
		},
		Items: []db.InsertOrderItemParams{
			item("sku-b", "tee", "", 2, 200000),
			item("sku-a", "mug", "gp-mug", 1, 0),
			item("sku-b", "tee", "gp-tee", 2, 0),
		},
	}}}); err != nil {
		t.Fatalf("PersistCheckoutBatch: %v", err)
	}

	agg, err := st.GetOrderWithDetails(ctx, orderID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	var programs []string
	for _, it := range agg.Items {
		programs = append(programs, it.GiftProgramID)
	}
	if len(programs) != 3 || programs[0] != "" || programs[1] != "gp-mug" || programs[2] != "gp-tee" {
		t.Fatalf("rows by gift program = %q, want the bought row first", programs)
	}

	picking, err := st.GetPickingListByOrderIDs(ctx, "shop-1", []string{orderID})
	if err != nil || len(picking) != 2 || picking[0].TotalQuantity != 1 || picking[1].TotalQuantity != 4 {
		t.Fatalf("picking list = %+v (%v), want 1 mug and 4 tees", picking, err)
	}

	if _, err := st.TransitionOrderCompleted(ctx, CompleteOrderParams{
		OrderID: orderID, ActorID: "buyer-1", ActorRole: "buyer", Now: now,
		OutboxEvent: db.InsertOutboxEventParams{ID: uuid.NewString(), EventType: "order.completed", PayloadJSON: []byte(`{}`)},
	}); err != nil {
		t.Fatalf("TransitionOrderCompleted: %v", err)
	}
	for _, shopID := range []string{"shop-1", ""} {
		rep, err := st.QueryOrderReport(ctx, OrderReportParams{ShopID: shopID, StartTS: now.Add(-time.Hour), EndTS: now.Add(time.Hour), TopLimit: 5})
		if err != nil {
			t.Fatalf("QueryOrderReport(%q): %v", shopID, err)
		}
		if top := rep.TopProducts; len(top) != 1 || top[0].ProductID != "tee" || top[0].UnitsSold != 2 || top[0].RevenueVND != 200000 {
			t.Fatalf("best sellers of %q = %+v, want 2 tees", shopID, top)
		}
	}
}
