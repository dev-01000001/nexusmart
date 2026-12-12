package store

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/order/internal/db"
)

// TestPostgres_T27_AppliedSurchargesAndRefundAttribution verifies in real PostgreSQL:
//  1. ListAppliedPaidAddressSurchargesByOrderID returns ONLY applied paid surcharges (APPLIED/COMPLETED
//     with surcharge_paid=TRUE and surcharge_amount_vnd > 0), ordered by created_at ASC, excluding
//     ABORTED / unpaid intents.
//  2. RecordPaymentRefunded accepts applied surcharge payment IDs for both new surcharges
//     (order_id = ord.ID) and legacy surcharges (order_id = "address-surcharge:<ch_id>"),
//     bringing refunded_vnd to P1 + P2 + P3 and flipping payment_status to REFUNDED.
//  3. RecordPaymentRefunded ignores refunds for ABORTED/unapplied surcharge payments (late-payment
//     refund after expiry) so orders.refunded_vnd is never corrupted.
func TestPostgres_T27_AppliedSurchargesAndRefundAttribution(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	ordID := uuid.NewString()
	grpID := "grp-" + ordID
	payP1 := "pay-p1-" + ordID
	payP2New := "pay-p2-new-" + ordID
	payP3Legacy := "pay-p3-leg-" + ordID
	payAborted := "pay-aborted-" + ordID

	seedPGCheckoutGroupWithOrder(t, st, grpID, "buyer-t27-pg", "shop-1", "idem-"+ordID, db.InsertOrderParams{
		ID:              ordID,
		OrderCode:       "NM-T27PG-1",
		Status:          "CANCELLED",
		PaymentMethod:   "VIETQR",
		PaymentID:       payP1,
		PaymentStatus:   "SUCCEEDED",
		SubtotalVND:     180000,
		ShippingFeeVND:  45000, // 20k + 15k + 10k
		TotalPayableVND: 225000,
	}, now)

	chNew := "ch-new-" + ordID[:8]
	chLegacy := "ch-leg-" + ordID[:8]
	chAborted := "ch-abt-" + ordID[:8]
	chUnpaid := "ch-unp-" + ordID[:8]

	insertChange := func(id, state, payID string, amt int64, paid bool, createdAt time.Time) {
		t.Helper()
		_, err := pool.Exec(ctx, `
			INSERT INTO order_address_changes (
				id, order_id, buyer_id, idempotency_key, request_hash, new_address_json,
				state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id,
				surcharge_payment_method, surcharge_paid, created_at, updated_at
			)
			VALUES ($1, $2, 'buyer-t27-pg', $1, $1, '{}'::jsonb, $3, TRUE, $4, $5, 'VIETQR', $6, $7, $7)
		`, id, ordID, state, amt, payID, paid, createdAt)
		if err != nil {
			t.Fatalf("insert order_address_changes %s: %v", id, err)
		}
	}

	insertChange(chNew, "COMPLETED", payP2New, 15000, true, now.Add(time.Second))
	insertChange(chLegacy, "APPLIED", payP3Legacy, 10000, true, now.Add(2*time.Second))
	insertChange(chAborted, "ABORTED", payAborted, 12000, true, now.Add(3*time.Second))
	insertChange(chUnpaid, "AWAITING_SURCHARGE_PAYMENT", "pay-unpaid", 8000, false, now.Add(4*time.Second))

	applied, err := st.ListAppliedPaidAddressSurchargesByOrderID(ctx, ordID)
	if err != nil {
		t.Fatalf("ListAppliedPaidAddressSurchargesByOrderID: %v", err)
	}
	if len(applied) != 2 {
		t.Fatalf("len(applied) = %d, want 2 (%+v)", len(applied), applied)
	}
	if applied[0].ID != chNew || applied[0].SurchargePaymentID != payP2New || applied[0].SurchargeAmountVND != 15000 {
		t.Fatalf("applied[0] = %+v, want chNew", applied[0])
	}
	if applied[1].ID != chLegacy || applied[1].SurchargePaymentID != payP3Legacy || applied[1].SurchargeAmountVND != 10000 {
		t.Fatalf("applied[1] = %+v, want chLegacy", applied[1])
	}

	// 1. Primary P1 refund (200k) -> partial refunded (200k / 225k), payment_status stays SUCCEEDED.
	updated1, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p1-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP1,
		OrderID:   ordID,
		RefundID:  "ref-p1-" + ordID,
		AmountVND: 200000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || !updated1 {
		t.Fatalf("RecordPaymentRefunded P1 = (%v, %v), want (true, nil)", updated1, err)
	}
	agg1, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || agg1.Order.RefundedVND != 200000 || agg1.Order.PaymentStatus != "SUCCEEDED" {
		t.Fatalf("after P1 = (%+v, %v), want refunded=200000 status=SUCCEEDED", agg1, err)
	}

	// 2. Aborted surcharge refund MUST be ignored (late-payment refund must not inflate refunded_vnd).
	if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-abt-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payAborted,
		OrderID:   AddressSurchargeRefPrefix + chAborted,
		RefundID:  "ref-abt-" + ordID,
		AmountVND: 12000,
		Reason:    "late_payment_refund",
	}); err != nil {
		t.Fatalf("RecordPaymentRefunded aborted surcharge: %v", err)
	}
	aggAbt, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || aggAbt.Order.RefundedVND != 200000 || aggAbt.Order.PaymentStatus != "SUCCEEDED" {
		t.Fatalf("aborted surcharge refund mutated order: (%+v, %v), want refunded=200000 status=SUCCEEDED", aggAbt, err)
	}

	// 3. New applied surcharge refund carrying real order_id = ordID -> 215k / 225k.
	updated2, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p2-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP2New,
		OrderID:   ordID,
		RefundID:  "ref-p2-" + ordID,
		AmountVND: 15000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || !updated2 {
		t.Fatalf("RecordPaymentRefunded P2 = (%v, %v), want (true, nil)", updated2, err)
	}
	agg2, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || agg2.Order.RefundedVND != 215000 || agg2.Order.PaymentStatus != "SUCCEEDED" {
		t.Fatalf("after P2 = (%+v, %v), want refunded=215000 status=SUCCEEDED", agg2, err)
	}

	// 4. Legacy applied surcharge refund carrying synthetic order_id = "address-surcharge:<chLegacy>" -> 225k / 225k -> REFUNDED!
	updated3, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p3-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP3Legacy,
		OrderID:   AddressSurchargeRefPrefix + chLegacy,
		RefundID:  "ref-p3-" + ordID,
		AmountVND: 10000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || !updated3 {
		t.Fatalf("RecordPaymentRefunded P3 legacy = (%v, %v), want (true, nil)", updated3, err)
	}
	agg3, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || agg3.Order.RefundedVND != 225000 || agg3.Order.PaymentStatus != "REFUNDED" {
		t.Fatalf("after P3 legacy = (%+v, %v), want refunded=225000 status=REFUNDED", agg3, err)
	}
}
