package store

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
)

func int64Ptr(v int64) *int64 { return &v }

func TestT26_L30_ComputeEffectiveReturnRefundedAndWithheld(t *testing.T) {
	// L-30 scenario: 200k order (item A 15k returned, item B 185k kept), fee 30k BUYER,
	// net refund 0, persisted buyer_fee_withheld_vnd = 15k.
	ord := db.Order{ID: "ord-1", TotalPayableVND: 200000, RefundedVND: 0}
	rr := db.ReturnRequest{
		ID:                  "rr-1",
		OrderID:             "ord-1",
		RefundAmountVND:     0,
		ReturnFeeVND:        30000,
		ReturnFeeBearer:     "BUYER",
		BuyerFeeWithheldVND: int64Ptr(15000),
	}
	if got := ComputeEffectiveReturnRefunded(ord, nil, rr); got != 15000 {
		t.Fatalf("ComputeEffectiveReturnRefunded(withheld=15k) = %d, want 15000", got)
	}

	// Small order (40k = 15k returned + 25k kept), fee 45k BUYER -> effective refunded must stay 15k (< 40k).
	ordSmall := db.Order{ID: "ord-2", TotalPayableVND: 40000, RefundedVND: 0}
	if got := ComputeEffectiveReturnRefunded(ordSmall, nil, rr); got != 15000 {
		t.Fatalf("ComputeEffectiveReturnRefunded(small order) = %d, want 15000", got)
	}

	// Legacy pre-0027 row (BuyerFeeWithheldVND == nil) preserves fallback behaviour.
	rrLegacy := db.ReturnRequest{
		ID:              "rr-legacy",
		OrderID:         "ord-1",
		RefundAmountVND: 75000,
		ReturnFeeVND:    25000,
		ReturnFeeBearer: "BUYER",
	}
	if got := ComputeEffectiveReturnRefunded(ord, nil, rrLegacy); got != 100000 {
		t.Fatalf("ComputeEffectiveReturnRefunded(legacy nil) = %d, want 100000", got)
	}

	// ResolveBuyerReturnFeeWithheldVND prefers persisted BuyerFeeWithheldVND, and falls back
	// cleanly for legacy nil rows (net > 0 -> full fee; net == 0 partial -> item sum capped by rem & fee;
	// net == 0 full -> min(rem, fee)).
	items := []db.OrderItem{
		{ID: "it-a", OrderID: "ord-1", SKUID: "SKU-A", Quantity: 1, UnitPriceVND: 15000, EffectiveUnitPriceVND: 15000, LineTotalVND: 15000},
		{ID: "it-b", OrderID: "ord-1", SKUID: "SKU-B", Quantity: 1, UnitPriceVND: 185000, EffectiveUnitPriceVND: 185000, LineTotalVND: 185000},
	}
	if got := ResolveBuyerReturnFeeWithheldVND(ord, items, rr); got != 15000 {
		t.Fatalf("ResolveBuyerReturnFeeWithheldVND(persisted) = %d, want 15000", got)
	}
	if got := ResolveBuyerReturnFeeWithheldVND(ord, items, rrLegacy); got != 25000 {
		t.Fatalf("ResolveBuyerReturnFeeWithheldVND(legacy net>0) = %d, want 25000", got)
	}
	rrLegacyPartialZero := db.ReturnRequest{
		ID:              "rr-legacy-part-0",
		OrderID:         "ord-1",
		ItemsJSON:       []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
		RefundAmountVND: 0,
		ReturnFeeVND:    30000,
		ReturnFeeBearer: "BUYER",
	}
	if got := ResolveBuyerReturnFeeWithheldVND(ord, items, rrLegacyPartialZero); got != 15000 {
		t.Fatalf("ResolveBuyerReturnFeeWithheldVND(legacy partial net=0) = %d, want 15000", got)
	}
	rrLegacyFullZero := db.ReturnRequest{
		ID:              "rr-legacy-full-0",
		OrderID:         "ord-small",
		RefundAmountVND: 0,
		ReturnFeeVND:    25000,
		ReturnFeeBearer: "BUYER",
	}
	if got := ResolveBuyerReturnFeeWithheldVND(db.Order{TotalPayableVND: 20000}, nil, rrLegacyFullZero); got != 20000 {
		t.Fatalf("ResolveBuyerReturnFeeWithheldVND(legacy full net=0) = %d, want 20000", got)
	}
	rrSeller := rr
	rrSeller.ReturnFeeBearer = "SELLER"
	if got := ResolveBuyerReturnFeeWithheldVND(ord, items, rrSeller); got != 0 {
		t.Fatalf("ResolveBuyerReturnFeeWithheldVND(SELLER) = %d, want 0", got)
	}
}

// TestPostgresT26_L30_BuyerFeeWithheldPersistedAndEffectiveRefunded verifies migration 0027
// persists buyer_fee_withheld_vnd atomically on RECEIVED->REFUNDING and feeds 15,000 (not 30,000)
// into order.completed on REFUNDING->REFUNDED. Auto-skips when TEST_ORDER_DB_URL is unset.
func TestPostgresT26_L30_BuyerFeeWithheldPersistedAndEffectiveRefunded(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 13, 1, 0, 0, 0, time.UTC)

	addrBytes, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Nguyen Van A",
		RecipientPhone: "0912345678",
		ProvinceCode:   "79",
		ProvinceName:   "TP. Ho Chi Minh",
		WardCode:       "26734",
		WardName:       "Ben Nghe",
		StreetAddress:  "1 Le Loi",
	})

	grpID := uuid.NewString()
	ordID := uuid.NewString()
	retID := uuid.NewString()
	itemAID := uuid.NewString()
	itemBID := uuid.NewString()

	if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID:               grpID,
		BuyerID:          "buyer-t26",
		IdempotencyKey:   "idem-t26-" + grpID,
		RequestHash:      "hash-t26-" + grpID,
		Status:           "IN_PROGRESS",
		PaymentMethod:    "VIETQR",
		TotalPayableVND:  200000,
		SalesChannel:     "STOREFRONT",
		StorefrontShopID: "shop-t26",
	}); err != nil {
		t.Fatalf("CreateCheckoutGroup: %v", err)
	}
	if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
		CheckoutGroupID: grpID,
		Now:             now,
		Orders: []NewOrderRecord{{
			Order: db.InsertOrderParams{
				ID:                  ordID,
				OrderCode:           "NM-T26-PG01",
				CheckoutGroupID:     grpID,
				BuyerID:             "buyer-t26",
				ShopID:              "shop-t26",
				Status:              "DELIVERED",
				PaymentMethod:       "VIETQR",
				PaymentID:           "pay-t26-pg",
				PaymentStatus:       "SUCCEEDED",
				SubtotalVND:         200000,
				ShippingFeeVND:      0,
				CommissionVND:       0,
				TotalPayableVND:     200000,
				CarrierCode:         "ghn",
				ServiceCode:         "standard",
				ShippingAddressJSON: addrBytes,
				SalesChannel:        "STOREFRONT",
				StorefrontShopID:    "shop-t26",
			},
			Items: []db.InsertOrderItemParams{
				{
					ID: itemAID, OrderID: ordID, SKUID: "sku-t26-a", ProductID: "prod-a", ProductName: "Item A",
					UnitPriceVND: 15000, EffectiveUnitPriceVND: 15000, Quantity: 1, LineTotalVND: 15000, WeightGrams: 100,
				},
				{
					ID: itemBID, OrderID: ordID, SKUID: "sku-t26-b", ProductID: "prod-b", ProductName: "Item B",
					UnitPriceVND: 185000, EffectiveUnitPriceVND: 185000, Quantity: 1, LineTotalVND: 185000, WeightGrams: 500,
				},
			},
		}},
	}); err != nil {
		t.Fatalf("PersistCheckoutBatch: %v", err)
	}
	if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
		OrderID:          ordID,
		BuyerID:          "buyer-t26",
		ShopID:           "shop-t26",
		ReturnRequestID:  retID,
		ReturnType:       "REFUND",
		Reason:           "Trả món A",
		EvidenceURLsJSON: []byte("[]"),
		EvidenceKeysJSON: []byte("[]"),
		RefundAmountVND:  15000,
		ActorID:          "buyer-t26",
		ActorRole:        "buyer",
	}); err != nil {
		t.Fatalf("TransitionOrderReturnRequested: %v", err)
	}
	itemsJSON, _ := json.Marshal([]map[string]any{{"order_item_id": itemAID, "sku_id": "sku-t26-a", "quantity": 1}})
	if _, err := pool.Exec(ctx, `
		UPDATE return_requests
		SET status = 'RECEIVED', goods_received = true, items_json = $2::jsonb,
		    return_fee_vnd = 30000, return_fee_bearer = 'BUYER', refund_amount_vnd = 15000
		WHERE id = $1
	`, retID, itemsJSON); err != nil {
		t.Fatalf("seed partial RECEIVED return: %v", err)
	}

	resRefunding, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: retID,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		ActorID:         "seller-t26",
		ActorRole:       "seller",
		Note:            "Confirm received",
		Now:             now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest(REFUNDING): %v", err)
	}
	if resRefunding.Return.Request.RefundAmountVND != 0 {
		t.Fatalf("REFUNDING refund_amount_vnd = %d, want 0", resRefunding.Return.Request.RefundAmountVND)
	}
	if resRefunding.Return.Request.BuyerFeeWithheldVND == nil || *resRefunding.Return.Request.BuyerFeeWithheldVND != 15000 {
		t.Fatalf("REFUNDING buyer_fee_withheld_vnd = %v, want 15000", resRefunding.Return.Request.BuyerFeeWithheldVND)
	}

	var completedEffective int64
	resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: retID,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		ActorID:         "order-service",
		ActorRole:       "system",
		Note:            "Partial return completed",
		Now:             now,
		BuildPartialCompletedOutboxFn: func(o db.Order, effectiveRefundedVND int64) (db.InsertOutboxEventParams, error) {
			completedEffective = effectiveRefundedVND
			payload, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, OrderCode: o.OrderCode})
			return db.InsertOutboxEventParams{
				ID:          uuid.NewString(),
				EventType:   events.SubjectOrderCompleted,
				PayloadJSON: payload,
			}, nil
		},
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest(REFUNDED): %v", err)
	}
	if resDone.Order.Order.Status != "COMPLETED" {
		t.Fatalf("order status = %q, want COMPLETED", resDone.Order.Order.Status)
	}
	if completedEffective != 15000 {
		t.Fatalf("effectiveRefundedVND passed to order.completed = %d, want 15000 (not 30000)", completedEffective)
	}
}
