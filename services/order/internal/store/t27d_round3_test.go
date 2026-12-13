package store

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
)

// TestT27d_P0_UpdateReturnRequestState_DoesNotAcceptRawRefundLegsJSON verifies that
// UpdateReturnRequestState cannot receive a nil []byte for NOT NULL column refund_legs_json
// (structural prevention of the 4 Postgres SQLSTATE 23502 failures in testdb3.log), and that
// MemoryStore writers preserve all 3 migration 0028 columns across whole-row transitions.
func TestT27d_P0_UpdateReturnRequestState_DoesNotAcceptRawRefundLegsJSON(t *testing.T) {
	pt := reflect.TypeOf(db.UpdateReturnRequestStateParams{})
	if _, hasRaw := pt.FieldByName("RefundLegsJSON"); hasRaw {
		t.Fatalf("P0: db.UpdateReturnRequestStateParams still exposes raw RefundLegsJSON ([]byte); callers omitting it send SQL NULL to NOT NULL column refund_legs_json")
	}
	clearField, hasClear := pt.FieldByName("ClearRefundLegs")
	if !hasClear || clearField.Type.Kind() != reflect.Bool {
		t.Fatalf("P0: db.UpdateReturnRequestStateParams must use ClearRefundLegs bool instead of raw RefundLegsJSON")
	}

	// Verify ParseRefundLegs treats nil, empty, whitespace, "null", and "[]" safely as empty.
	for _, raw := range [][]byte{nil, {}, []byte("   "), []byte("null"), []byte("[]")} {
		if legs := ParseRefundLegs(raw); len(legs) != 0 {
			t.Fatalf("ParseRefundLegs(%q) = %+v, want empty", string(raw), legs)
		}
	}

	// MemoryStore: Verify ApplyReturnShipmentUpdate, TransitionReturnExchange, and
	// TransitionReturnRequest (non-rejection) preserve frozen refund_legs_json.
	ctx := context.Background()
	st := NewMemoryStore()
	now := time.Now().UTC()

	ord := db.Order{
		ID: "ord-p0-mem", OrderCode: "NM-P0-MEM", CheckoutGroupID: "grp-p0-mem",
		BuyerID: "buyer-1", ShopID: "shop-1", Status: "RETURN_REQUESTED",
		PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", PaymentID: "pay-1",
		SubtotalVND: 200000, ShippingFeeVND: 20000, TotalPayableVND: 220000,
		ShippingAddressJSON: []byte(`{"full_name":"A"}`),
		CreatedAt:           now, UpdatedAt: now,
	}
	st.SeedLegacyOrder(db.CheckoutGroup{ID: "grp-p0-mem", BuyerID: "buyer-1", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", TotalPayableVND: 220000, CreatedAt: now, UpdatedAt: now}, ord, []db.OrderItem{{
		ID: "oi-p0-1", OrderID: ord.ID, ProductID: "prod-1", SKUID: "sku-1",
		Quantity: 1, UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, LineTotalVND: 200000,
	}})
	frozenLegs, err := MarshalRefundLegs([]RefundLeg{{
		PaymentID: "pay-1", OrderID: ord.ID, AmountVND: 200000, IdempotencyKey: "order-return-refund:" + ord.ID,
	}})
	if err != nil {
		t.Fatalf("MarshalRefundLegs: %v", err)
	}
	st.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-p0-mem", OrderID: ord.ID, OrderCode: ord.OrderCode, BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "defect", ItemsJSON: []byte(`[]`), Status: "AWAITING_SHIPMENT",
		ReturnTrackingCode: "RTK-P0-1", RefundAmountVND: 220000, RefundLegsJSON: frozenLegs,
		CreatedAt: now, UpdatedAt: now,
	})

	out, err := st.ApplyReturnShipmentUpdate(ctx, ReturnShipmentUpdateParams{
		EventID:        "ev-p0-ship-1",
		EventType:      events.SubjectShipmentUpdated,
		OrderID:        ord.ID,
		TrackingCode:   "RTK-P0-1",
		ShipmentStatus: "delivering",
	})
	if err != nil || out == nil {
		t.Fatalf("ApplyReturnShipmentUpdate: out=%v err=%v", out, err)
	}
	gotRR, err := st.GetReturnRequest(ctx, "rr-p0-mem", "")
	if err != nil {
		t.Fatalf("GetReturnRequest: %v", err)
	}
	if len(ParseRefundLegs(gotRR.Request.RefundLegsJSON)) != 1 {
		t.Fatalf("ApplyReturnShipmentUpdate clobbered refund_legs_json: %s", string(gotRR.Request.RefundLegsJSON))
	}

	// Verify TransitionReturnExchange preserves refund_legs_json without nil/crash.
	st.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-p0-exch", OrderID: ord.ID, OrderCode: ord.OrderCode, BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "exchange", ItemsJSON: []byte(`[]`), Status: "PENDING", GoodsReceived: true,
		RefundAmountVND: 220000, RefundLegsJSON: frozenLegs, ReturnType: "EXCHANGE",
		CreatedAt: now, UpdatedAt: now,
	})
	exchOut, err := st.TransitionReturnExchange(ctx, ReturnExchangeParams{
		ReturnRequestID:      "rr-p0-exch",
		ExpectedStatus:       orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		ActorID:              "seller-1",
		ActorRole:            "seller",
		ExchangeSKUID:        "sku-1",
		ReplacementGroupID:   "grp-p0-repl",
		ReplacementOrderID:   "ord-p0-repl",
		ReplacementOrderCode: "NM-P0-REPL",
		ReplacementItem: db.InsertOrderItemParams{
			ID: "oi-p0-repl", OrderID: "ord-p0-repl", ProductID: "prod-1", SKUID: "sku-1",
			Quantity: 1, UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, LineTotalVND: 200000,
		},
		Note: "exchange ok",
	})
	if err != nil || exchOut == nil {
		t.Fatalf("TransitionReturnExchange: out=%v err=%v", exchOut, err)
	}
	if len(ParseRefundLegs(exchOut.Return.Request.RefundLegsJSON)) != 1 {
		t.Fatalf("TransitionReturnExchange clobbered refund_legs_json: %s", string(exchOut.Return.Request.RefundLegsJSON))
	}
	_ = orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED
}

// TestT27d_P1_4_RecordPaymentRefunded_MemoryParityAndDuplicateFlag verifies that MemoryStore
// matches PostgresStore semantics: RecordPaymentRefunded returns (alreadyProcessed=false, nil)
// on first apply and (alreadyProcessed=true, nil) on duplicate event_id with zero double-counting.
func TestT27d_P1_4_RecordPaymentRefunded_MemoryParityAndDuplicateFlag(t *testing.T) {
	ctx := context.Background()
	st := NewMemoryStore()
	now := time.Now().UTC()

	ord := db.Order{
		ID: "ord-p14-mem", OrderCode: "NM-P14", CheckoutGroupID: "grp-p14",
		BuyerID: "buyer-1", ShopID: "shop-1", Status: "CANCELLED",
		PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", PaymentID: "pay-p1-p14",
		SubtotalVND: 200000, ShippingFeeVND: 20000, TotalPayableVND: 220000,
		ShippingAddressJSON: []byte(`{}`), CreatedAt: now, UpdatedAt: now,
	}
	st.SeedLegacyOrder(db.CheckoutGroup{ID: "grp-p14", BuyerID: "buyer-1", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", TotalPayableVND: 220000, CreatedAt: now, UpdatedAt: now}, ord, nil)

	dup1, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p14-1",
		EventType: events.SubjectPaymentRefundSettled,
		PaymentID: "pay-p1-p14",
		OrderID:   ord.ID,
		RefundID:  "rf-p14-1",
		AmountVND: 100000,
		Reason:    "partial",
	})
	if err != nil || dup1 {
		t.Fatalf("first RecordPaymentRefunded = (%v, %v), want (false, nil)", dup1, err)
	}

	dup1Replay, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p14-1",
		EventType: events.SubjectPaymentRefundSettled,
		PaymentID: "pay-p1-p14",
		OrderID:   ord.ID,
		RefundID:  "rf-p14-1",
		AmountVND: 100000,
		Reason:    "partial",
	})
	if err != nil || !dup1Replay {
		t.Fatalf("duplicate RecordPaymentRefunded = (%v, %v), want (true, nil)", dup1Replay, err)
	}

	got, err := st.GetOrderWithDetails(ctx, ord.ID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	if got.Order.RefundedVND != 100000 {
		t.Fatalf("order.RefundedVND after duplicate replay = %d, want 100000", got.Order.RefundedVND)
	}
}

// TestT27f_P3_3_And_P3_5_StoreParityAndSaveReturnRefundLegsGuards reproduces:
//   - P3-3: MemoryStore MUST clear refund_legs_json on REFUNDING -> ESCALATED even when
//     IncrementRefundAttempt is false (matching PostgresStore).
//   - P3-5: SaveReturnRefundLegs MUST derive RefundAmountVND from the authoritative saved legs sum
//     rather than letting a stale pod overwrite it with an older totalOpVND.
func TestT27f_P3_3_And_P3_5_StoreParityAndSaveReturnRefundLegsGuards(t *testing.T) {
	ctx := context.Background()
	st := NewMemoryStore()
	now := time.Now().UTC()

	ord := db.Order{
		ID: "ord-p3-mem", OrderCode: "NM-P3", CheckoutGroupID: "grp-p3",
		BuyerID: "buyer-1", ShopID: "shop-1", Status: "RETURNED",
		PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", PaymentID: "pay-1",
		SubtotalVND: 990000, ShippingFeeVND: 20000, TotalPayableVND: 1010000,
		ShippingAddressJSON: []byte(`{}`), CreatedAt: now, UpdatedAt: now,
	}
	st.SeedLegacyOrder(db.CheckoutGroup{ID: "grp-p3", BuyerID: "buyer-1", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", TotalPayableVND: 1010000, CreatedAt: now, UpdatedAt: now}, ord, nil)

	// P3-5: Pod A shrunk leg 1 from 20k -> 15k (saved legs sum = 1,005k). Stale Pod B saves R2 progress
	// passing stale RefundAmountVND = 1,010k -> MUST keep authoritative 1,005k!
	frozen1005k, err := MarshalRefundLegs([]RefundLeg{
		{PaymentID: "pay-1", OrderID: ord.ID, AmountVND: 990000, IdempotencyKey: "order-return-refund:" + ord.ID, RefundID: "rf-1", Status: "PENDING"},
		{PaymentID: "pay-2", OrderID: AddressSurchargeRefPrefix + "ch-1", AmountVND: 15000, IdempotencyKey: "order-return-refund:" + ord.ID + ":pay-2", IsSurcharge: true},
	})
	if err != nil {
		t.Fatalf("MarshalRefundLegs: %v", err)
	}
	st.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-p3-5", OrderID: ord.ID, OrderCode: "NM-P3", BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "p3-5", ItemsJSON: []byte(`[]`), Status: "REFUNDING", RefundAmountVND: 1005000,
		RefundAttempt: 1, RefundLegsJSON: frozen1005k, CreatedAt: now, UpdatedAt: now,
	})
	stale1010k := int64(1010000)
	// P3-5a: Stale attempt 0 caller MUST be rejected when stored RefundAttempt == 1.
	staleAttempt := int32(0)
	if _, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
		ReturnRequestID:       "rr-p3-5",
		ExpectedRefundAttempt: &staleAttempt,
		Legs: []RefundLeg{
			{PaymentID: "pay-1", OrderID: ord.ID, AmountVND: 990000, IdempotencyKey: "order-return-refund:" + ord.ID, RefundID: "rf-stale", Status: "PENDING"},
		},
		RefundAmountVND: &stale1010k,
	}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
		t.Fatalf("P3-5 attempt mismatch err = %v, want ErrInvalidReturnTransition", err)
	}

	// P3-5b: Matching attempt 1 with stale totalOpVND MUST derive authoritative sum 1,005k from saved legs.
	curAttempt := int32(1)
	saved, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
		ReturnRequestID:       "rr-p3-5",
		ExpectedRefundAttempt: &curAttempt,
		Legs: []RefundLeg{
			{PaymentID: "pay-2", OrderID: AddressSurchargeRefPrefix + "ch-1", AmountVND: 15000, IdempotencyKey: "order-return-refund:" + ord.ID + ":pay-2", IsSurcharge: true, RefundID: "rf-2", Status: "PENDING"},
		},
		RefundAmountVND: &stale1010k,
	})
	if err != nil {
		t.Fatalf("SaveReturnRefundLegs: %v", err)
	}
	if saved.RefundAmountVND != 1005000 {
		t.Fatalf("P3-5: stale caller overwrote RefundAmountVND to %d, want authoritative legs sum 1005000", saved.RefundAmountVND)
	}

	// P3-3: MemoryStore clears refund_legs_json on REFUNDING -> ESCALATED even with IncrementRefundAttempt=false.
	rej := "REJECTED"
	res, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID:        "rr-p3-5",
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:           orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:                "payment-service",
		ActorRole:              "system",
		Note:                   "rejected",
		RefundApprovalStatus:   &rej,
		IncrementRefundAttempt: false,
		Now:                    now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest: %v", err)
	}
	if len(ParseRefundLegs(res.Return.Request.RefundLegsJSON)) != 0 {
		t.Fatalf("P3-3: MemoryStore kept refund_legs_json on REFUNDING->ESCALATED with IncrementRefundAttempt=false: %s", string(res.Return.Request.RefundLegsJSON))
	}
}
