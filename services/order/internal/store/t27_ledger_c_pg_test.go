package store

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"net/url"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
	"github.com/nexusmart/core/services/order/migrations"
)

// TestPostgres_T27_AppliedSurchargesAndRefundAttribution verifies in real PostgreSQL:
//  1. ListAppliedPaidAddressSurchargesByOrderID returns ONLY applied paid surcharges (APPLIED/COMPLETED
//     with surcharge_paid=TRUE and surcharge_amount_vnd > 0), ordered by created_at ASC, excluding
//     ABORTED / unpaid intents — while respecting `idx_order_address_changes_one_open_per_order`.
//  2. RecordPaymentRefunded accepts applied surcharge payment IDs for both synthetic surcharge
//     order_ids (`address-surcharge:<ch_id>`) and real order_ids, bringing refunded_vnd to P1 + P2 + P3
//     and flipping payment_status to REFUNDED.
//  3. RecordPaymentRefunded ignores refunds for ABORTED/unapplied surcharge payments.
//  4. Migration 0028 columns & store methods:
//     - SaveOrderCompensationRefundLegs freezes & merges legs monotonically.
//     - SaveReturnRefundLegs + RecordPaymentRefunded mark RefundDone=TRUE ONLY when ALL legs settle
//     and FindRefundingReturnRequests includes returns with an uncreated leg even after RefundID is saved (P2-2).
//     - ClaimDueOrderAddressChanges claims ABORTED paid surcharges with surcharge_refund_done=FALSE,
//     and stops claiming them once MarkAddressChangeSurchargeRefundDone sets surcharge_refund_done=TRUE (P1-1).
func TestPostgres_T27_AppliedSurchargesAndRefundAttribution(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	ordID := uuid.NewString()
	grpID := "grp-" + ordID
	payP1 := "pay-p1-" + ordID
	payP2 := "pay-p2-" + ordID
	payP3 := "pay-p3-" + ordID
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

	ch1 := "ch-1-" + ordID[:8]
	ch2 := "ch-2-" + ordID[:8]
	chAborted := "ch-abt-" + ordID[:8]
	chUnpaid := "ch-unp-" + ordID[:8]

	insertChange := func(targetOrdID, id, state, payID string, amt int64, paid bool, createdAt time.Time) {
		t.Helper()
		_, err := pool.Exec(ctx, `
			INSERT INTO order_address_changes (
				id, order_id, buyer_id, idempotency_key, request_hash, new_address_json,
				state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id,
				surcharge_payment_method, surcharge_paid, next_attempt_at, created_at, updated_at
			)
			VALUES ($1, $2, 'buyer-t27-pg', $1, $1, '{}'::jsonb, $3, TRUE, $4, $5, 'VIETQR', $6, $7, $7, $7)
		`, id, targetOrdID, state, amt, payID, paid, createdAt)
		if err != nil {
			t.Fatalf("insert order_address_changes %s: %v", id, err)
		}
	}

	// Valid states on ordID: 2 COMPLETED + 1 ABORTED (terminal) + at most 1 non-terminal (AWAITING_SURCHARGE_PAYMENT).
	insertChange(ordID, ch1, "COMPLETED", payP2, 15000, true, now.Add(time.Second))
	insertChange(ordID, ch2, "COMPLETED", payP3, 10000, true, now.Add(2*time.Second))
	insertChange(ordID, chAborted, "ABORTED", payAborted, 12000, true, now.Add(3*time.Second))
	insertChange(ordID, chUnpaid, "AWAITING_SURCHARGE_PAYMENT", "pay-unpaid", 8000, false, now.Add(4*time.Second))

	// Also verify APPLIED state (non-terminal) is included on a second order without violating one-open-per-order.
	ordAppliedID := uuid.NewString()
	seedPGCheckoutGroupWithOrder(t, st, "grp-"+ordAppliedID, "buyer-t27-pg", "shop-1", "idem-"+ordAppliedID, db.InsertOrderParams{
		ID:              ordAppliedID,
		OrderCode:       "NM-T27PG-2",
		Status:          "CONFIRMED",
		PaymentMethod:   "VIETQR",
		PaymentID:       "pay-app-" + ordAppliedID,
		PaymentStatus:   "SUCCEEDED",
		SubtotalVND:     100000,
		ShippingFeeVND:  30000,
		TotalPayableVND: 130000,
	}, now)
	chApplied := "ch-app-" + ordAppliedID[:8]
	insertChange(ordAppliedID, chApplied, "APPLIED", "pay-sur-app-"+ordAppliedID, 10000, true, now.Add(time.Second))
	appliedOnSecond, err := st.ListAppliedPaidAddressSurchargesByOrderID(ctx, ordAppliedID)
	if err != nil || len(appliedOnSecond) != 1 || appliedOnSecond[0].ID != chApplied {
		t.Fatalf("ListAppliedPaidAddressSurchargesByOrderID(APPLIED) = (%+v, %v), want [%s]", appliedOnSecond, err, chApplied)
	}

	applied, err := st.ListAppliedPaidAddressSurchargesByOrderID(ctx, ordID)
	if err != nil {
		t.Fatalf("ListAppliedPaidAddressSurchargesByOrderID: %v", err)
	}
	if len(applied) != 2 {
		t.Fatalf("len(applied) = %d, want 2 (%+v)", len(applied), applied)
	}
	if applied[0].ID != ch1 || applied[0].SurchargePaymentID != payP2 || applied[0].SurchargeAmountVND != 15000 {
		t.Fatalf("applied[0] = %+v, want ch1", applied[0])
	}
	if applied[1].ID != ch2 || applied[1].SurchargePaymentID != payP3 || applied[1].SurchargeAmountVND != 10000 {
		t.Fatalf("applied[1] = %+v, want ch2", applied[1])
	}

	// 1. Primary P1 refund (200k) -> fresh event returns (alreadyProcessed=false, nil);
	// duplicate event_id returns (alreadyProcessed=true, nil) without double-counting (T27d P1-4).
	dup1, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p1-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP1,
		OrderID:   ordID,
		RefundID:  "ref-p1-" + ordID,
		AmountVND: 200000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || dup1 {
		t.Fatalf("RecordPaymentRefunded P1 = (%v, %v), want (false, nil)", dup1, err)
	}
	dup1Replay, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p1-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP1,
		OrderID:   ordID,
		RefundID:  "ref-p1-" + ordID,
		AmountVND: 200000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || !dup1Replay {
		t.Fatalf("RecordPaymentRefunded P1 duplicate = (%v, %v), want (true, nil)", dup1Replay, err)
	}
	agg1, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || agg1.Order.RefundedVND != 200000 || agg1.Order.PaymentStatus != "SUCCEEDED" {
		t.Fatalf("after P1 = (%+v, %v), want refunded=200000 status=SUCCEEDED", agg1, err)
	}

	// 2. Aborted surcharge refund MUST be ignored (must not inflate refunded_vnd).
	if dupAbt, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-abt-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payAborted,
		OrderID:   AddressSurchargeRefPrefix + chAborted,
		RefundID:  "ref-abt-" + ordID,
		AmountVND: 12000,
		Reason:    "late_payment_refund",
	}); err != nil || dupAbt {
		t.Fatalf("RecordPaymentRefunded aborted surcharge = (%v, %v), want (false, nil)", dupAbt, err)
	}
	aggAbt, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || aggAbt.Order.RefundedVND != 200000 || aggAbt.Order.PaymentStatus != "SUCCEEDED" {
		t.Fatalf("aborted surcharge refund mutated order: (%+v, %v), want refunded=200000 status=SUCCEEDED", aggAbt, err)
	}

	// 3. Applied surcharge refund carrying real order_id -> 215k / 225k.
	dup2, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p2-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP2,
		OrderID:   ordID,
		RefundID:  "ref-p2-" + ordID,
		AmountVND: 15000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || dup2 {
		t.Fatalf("RecordPaymentRefunded P2 = (%v, %v), want (false, nil)", dup2, err)
	}
	dup2Replay, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p2-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP2,
		OrderID:   ordID,
		RefundID:  "ref-p2-" + ordID,
		AmountVND: 15000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || !dup2Replay {
		t.Fatalf("RecordPaymentRefunded P2 duplicate = (%v, %v), want (true, nil)", dup2Replay, err)
	}
	agg2, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || agg2.Order.RefundedVND != 215000 || agg2.Order.PaymentStatus != "SUCCEEDED" {
		t.Fatalf("after P2 = (%+v, %v), want refunded=215000 status=SUCCEEDED", agg2, err)
	}

	// 4. Applied surcharge refund carrying synthetic order_id = "address-surcharge:<ch2>" -> 225k / 225k -> REFUNDED!
	dup3, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p3-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP3,
		OrderID:   AddressSurchargeRefPrefix + ch2,
		RefundID:  "ref-p3-" + ordID,
		AmountVND: 10000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || dup3 {
		t.Fatalf("RecordPaymentRefunded P3 = (%v, %v), want (false, nil)", dup3, err)
	}
	dup3Replay, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:   "ev-p3-" + ordID,
		EventType: "payment.refunded",
		PaymentID: payP3,
		OrderID:   AddressSurchargeRefPrefix + ch2,
		RefundID:  "ref-p3-" + ordID,
		AmountVND: 10000,
		Reason:    "buyer_cancelled",
	})
	if err != nil || !dup3Replay {
		t.Fatalf("RecordPaymentRefunded P3 duplicate = (%v, %v), want (true, nil)", dup3Replay, err)
	}
	agg3, err := st.GetOrderWithDetails(ctx, ordID)
	if err != nil || agg3.Order.RefundedVND != 225000 || agg3.Order.PaymentStatus != "REFUNDED" {
		t.Fatalf("after P3 = (%+v, %v), want refunded=225000 status=REFUNDED", agg3, err)
	}

	// 5. P1-1 PG check: ClaimDueOrderAddressChanges claims ABORTED paid surcharge (chAborted) and stops after MarkAddressChangeSurchargeRefundDone.
	due, err := st.ClaimDueOrderAddressChanges(ctx, now.Add(time.Minute), 30*time.Second, "tok-abt-1", 20)
	if err != nil {
		t.Fatalf("ClaimDueOrderAddressChanges: %v", err)
	}
	foundAborted := false
	for _, row := range due {
		if row.ID == chAborted {
			foundAborted = true
		}
	}
	if !foundAborted {
		t.Fatalf("P1-1 PG: ClaimDueOrderAddressChanges missed ABORTED paid surcharge %s (got %+v)", chAborted, due)
	}
	if err := st.MarkAddressChangeSurchargeRefundDone(ctx, chAborted, "tok-abt-1", now.Add(time.Minute)); err != nil {
		t.Fatalf("MarkAddressChangeSurchargeRefundDone: %v", err)
	}
	dueAfter, err := st.ClaimDueOrderAddressChanges(ctx, now.Add(5*time.Minute), 30*time.Second, "tok-abt-2", 20)
	if err != nil {
		t.Fatalf("ClaimDueOrderAddressChanges after done: %v", err)
	}
	for _, row := range dueAfter {
		if row.ID == chAborted {
			t.Fatalf("P1-1 PG: ClaimDueOrderAddressChanges re-claimed %s after surcharge_refund_done=TRUE", chAborted)
		}
	}

	// 6. Migration 0028 PG check: SaveOrderCompensationRefundLegs + SaveReturnRefundLegs + FindRefundingReturnRequests (P2-2) + multi-leg settlement gate.
	savedComp, err := st.SaveOrderCompensationRefundLegs(ctx, ordID, []RefundLeg{
		{PaymentID: payP1, OrderID: ordID, AmountVND: 200000, IdempotencyKey: "order-cancel-refund:" + ordID, Status: "PENDING", RefundID: "rf-c1"},
		{PaymentID: payP2, OrderID: AddressSurchargeRefPrefix + ch1, AmountVND: 15000, IdempotencyKey: "order-cancel-refund:" + ordID + ":" + payP2, IsSurcharge: true},
	})
	if err != nil || len(savedComp) != 2 || savedComp[0].Status != "PENDING" {
		t.Fatalf("SaveOrderCompensationRefundLegs = (%+v, %v)", savedComp, err)
	}

	// Create a REFUNDING return on ordAppliedID (refund_attempt=1, initial stale refund_amount_vnd=150000)
	// with 2 legs totaling 130000: leg 0 PENDING (saved RefundID), leg 1 uncreated -> P2-2 must include it in
	// FindRefundingReturnRequests, and P3-5 PG guards must reject mismatched ExpectedRefundAttempt with zero
	// writes while deriving RefundAmountVND authoritatively from SumRefundLegsVND(merged) = 130000.
	retID := uuid.NewString()
	_, err = pool.Exec(ctx, `
		INSERT INTO return_requests (
			id, order_id, order_code, buyer_id, shop_id, reason, status,
			refund_amount_vnd, refund_attempt, return_fee_bearer, created_at, updated_at
		) VALUES ($1, $2, 'NM-T27PG-2', 'buyer-t27-pg', 'shop-1', 'DEFECTIVE: bad', 'REFUNDING', 150000, 1, 'SELLER', $3, $3)
	`, retID, ordAppliedID, now)
	if err != nil {
		t.Fatalf("insert return_requests: %v", err)
	}
	stale150k := int64(150000)
	curAttempt := int32(1)
	leg0Key := "order-return-refund:" + ordAppliedID + ":attempt:1"
	leg1Key := leg0Key + ":pay-sur-app-" + ordAppliedID
	rrSaved, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
		ReturnRequestID:       retID,
		ExpectedRefundAttempt: &curAttempt,
		Legs: []RefundLeg{
			{PaymentID: "pay-app-" + ordAppliedID, OrderID: ordAppliedID, AmountVND: 120000, IdempotencyKey: leg0Key, RefundID: "rf-pg-r1", Status: "PENDING"},
			{PaymentID: "pay-sur-app-" + ordAppliedID, OrderID: AddressSurchargeRefPrefix + chApplied, AmountVND: 10000, IdempotencyKey: leg1Key, IsSurcharge: true},
		},
		PrimaryRefundID: "rf-pg-r1",
		RefundAmountVND: &stale150k,
	})
	if err != nil || rrSaved.RefundDone || rrSaved.RefundID != "rf-pg-r1" || rrSaved.RefundAmountVND != 130000 {
		t.Fatalf("SaveReturnRefundLegs = (%+v, %v), want RefundAmountVND=130000 (SumRefundLegsVND, ignoring stale 150000)", rrSaved, err)
	}
	reloadedInit, err := st.GetReturnRequest(ctx, retID, "")
	if err != nil || reloadedInit.Request.RefundAmountVND != 130000 {
		t.Fatalf("PG DB after initial SaveReturnRefundLegs = (%+v, %v), want RefundAmountVND=130000", reloadedInit, err)
	}

	// T27h P3-2 (1): Stale ExpectedRefundAttempt (0 != stored 1) MUST fail with ErrInvalidReturnTransition
	// and write NOTHING to Postgres (legs, RefundAmountVND, RefundApprovalStatus, RefundDone, Events untouched).
	staleAttempt := int32(0)
	wrongAmt999k := int64(999999)
	if _, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
		ReturnRequestID:       retID,
		ExpectedRefundAttempt: &staleAttempt,
		Legs: []RefundLeg{
			{PaymentID: "pay-sur-app-" + ordAppliedID, OrderID: AddressSurchargeRefPrefix + chApplied, AmountVND: 10000, IdempotencyKey: leg1Key, IsSurcharge: true, RefundID: "rf-pg-stale", Status: "PENDING"},
		},
		RefundAmountVND:      &wrongAmt999k,
		UpdateApprovalStatus: true,
		ApprovalStatus:       "PENDING_APPROVAL",
		TimelineNote:         "stale attempt must not be written",
	}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
		t.Fatalf("P3-5 PG attempt mismatch err = %v, want ErrInvalidReturnTransition", err)
	}
	afterReject, err := st.GetReturnRequest(ctx, retID, "")
	if err != nil {
		t.Fatalf("GetReturnRequest after attempt mismatch: %v", err)
	}
	afterRejectLegs := ParseRefundLegs(afterReject.Request.RefundLegsJSON)
	if afterReject.Request.RefundAmountVND != 130000 ||
		afterReject.Request.RefundApprovalStatus != "" ||
		afterReject.Request.RefundDone ||
		afterReject.Request.RefundAttempt != 1 ||
		len(afterRejectLegs) != 2 ||
		afterRejectLegs[1].Status != "" ||
		afterRejectLegs[1].RefundID != "" ||
		len(afterReject.Events) != 0 {
		t.Fatalf("P3-5 PG attempt mismatch mutated DB state: req=%+v legs=%+v events=%+v",
			afterReject.Request, afterRejectLegs, afterReject.Events)
	}

	// P2-2: FindRefundingReturnRequests MUST include retID because leg 1 still has status == ""!
	dueReturns, err := st.FindRefundingReturnRequests(ctx, 50)
	if err != nil {
		t.Fatalf("FindRefundingReturnRequests: %v", err)
	}
	foundRet := false
	for _, id := range dueReturns {
		if id == retID {
			foundRet = true
		}
	}
	if !foundRet {
		t.Fatalf("P2-2 PG: FindRefundingReturnRequests missed %s with uncreated leg 1 (got %v)", retID, dueReturns)
	}

	// Mark leg 1 PENDING with matching ExpectedRefundAttempt=1 and a stale caller RefundAmountVND=150000 ->
	// Postgres MUST persist leg 1 PENDING while keeping authoritative SumRefundLegsVND(merged)=130000!
	rrLeg1, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
		ReturnRequestID:       retID,
		ExpectedRefundAttempt: &curAttempt,
		Legs: []RefundLeg{
			{PaymentID: "pay-sur-app-" + ordAppliedID, OrderID: AddressSurchargeRefPrefix + chApplied, AmountVND: 10000, IdempotencyKey: leg1Key, IsSurcharge: true, RefundID: "rf-pg-r2", Status: "PENDING"},
		},
		RefundAmountVND: &stale150k,
	})
	if err != nil || rrLeg1.RefundAmountVND != 130000 {
		t.Fatalf("SaveReturnRefundLegs leg1 PENDING = (%+v, %v), want RefundAmountVND=130000", rrLeg1, err)
	}
	reloadedLeg1, err := st.GetReturnRequest(ctx, retID, "")
	if err != nil || reloadedLeg1.Request.RefundAmountVND != 130000 {
		t.Fatalf("P3-5 PG stale RefundAmountVND overwrote DB: (%+v, %v), want 130000", reloadedLeg1, err)
	}
	reloadedLeg1Parsed := ParseRefundLegs(reloadedLeg1.Request.RefundLegsJSON)
	if len(reloadedLeg1Parsed) != 2 || reloadedLeg1Parsed[1].Status != "PENDING" || reloadedLeg1Parsed[1].RefundID != "rf-pg-r2" {
		t.Fatalf("PG leg1 PENDING persisted legs = %+v", reloadedLeg1Parsed)
	}
	dueAfterPending, err := st.FindRefundingReturnRequests(ctx, 50)
	if err != nil {
		t.Fatalf("FindRefundingReturnRequests after both PENDING: %v", err)
	}
	for _, id := range dueAfterPending {
		if id == retID {
			t.Fatalf("FindRefundingReturnRequests should skip %s once both legs are PENDING (got %v)", retID, dueAfterPending)
		}
	}
	// Settle ONLY leg 0 -> RefundDone MUST remain FALSE!
	if dupLeg0, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:        "ev-pg-r1-settle",
		EventType:      "payment.refund_settled",
		PaymentID:      "pay-app-" + ordAppliedID,
		OrderID:        ordAppliedID,
		RefundID:       "rf-pg-r1",
		IdempotencyKey: leg0Key,
		AmountVND:      120000,
	}); err != nil || dupLeg0 {
		t.Fatalf("RecordPaymentRefunded leg0 settle = (%v, %v), want (false, nil)", dupLeg0, err)
	}
	midRR, err := st.GetReturnRequest(ctx, retID, "")
	if err != nil || midRR.Request.RefundDone {
		t.Fatalf("P0-1A PG: RefundDone became true after only leg 0 settled (%+v, %v)", midRR, err)
	}
	// S1-02: Settle leg 1 -> all legs settled while RefundDone remains FALSE until service verifies ListRefunds.
	if dupLeg1, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:        "ev-pg-r2-settle",
		EventType:      "payment.refund_settled",
		PaymentID:      "pay-sur-app-" + ordAppliedID,
		OrderID:        AddressSurchargeRefPrefix + chApplied,
		RefundID:       "rf-pg-r2",
		IdempotencyKey: leg1Key,
		AmountVND:      10000,
	}); err != nil || dupLeg1 {
		t.Fatalf("RecordPaymentRefunded leg1 settle = (%v, %v), want (false, nil)", dupLeg1, err)
	}
	doneRR, err := st.GetReturnRequest(ctx, retID, "")
	if err != nil || doneRR.Request.RefundDone || !AllRefundLegsSettled(ParseRefundLegs(doneRR.Request.RefundLegsJSON)) ||
		doneRR.Request.Status != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING.String()[len("RETURN_STATUS_"):] {
		t.Fatalf("after both legs settled (S1-02): (%+v, %v), want RefundDone=false and AllRefundLegsSettled=true", doneRR, err)
	}
	dueAfterLegs, err := st.FindRefundingReturnRequests(ctx, 50)
	if err != nil {
		t.Fatalf("FindRefundingReturnRequests after both legs settled: %v", err)
	}
	foundRetAfterLegs := false
	for _, id := range dueAfterLegs {
		if id == retID {
			foundRetAfterLegs = true
			break
		}
	}
	if !foundRetAfterLegs {
		t.Fatalf("FindRefundingReturnRequests must include all-legs-settled return %s, got %v", retID, dueAfterLegs)
	}
}

// TestPostgres_T27d_P0_WholeRowWritersPreserve0028Columns verifies on real PostgreSQL that freezing
// non-empty values in all 3 migration 0028 columns (return_requests.refund_legs_json,
// orders.compensation_refund_legs_json, order_address_changes.surcharge_refund_done) is preserved
// across every whole-row and partial writer (ApplyReturnShipmentUpdate, TransitionReturnExchange,
// TransitionReturnRequest, SaveReturnShipmentInfo, ExtendReturnDeadline, MarkReturnFeeRecorded,
// TransitionOrderStatus, MarkAbortedAddressChangeSurchargePaid, AdvanceAddressChangeState), and
// that ONLY REFUNDING -> ESCALATED clears refund_legs_json back to '[]'::jsonb (never NULL).
func TestPostgres_T27d_P0_WholeRowWritersPreserve0028Columns(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	// 1. ApplyReturnShipmentUpdate preserves non-empty refund_legs_json across delivering -> delivered -> escalated(cancelled).
	ordShip := uuid.NewString()
	seedPGCheckoutGroupWithOrder(t, st, "grp-"+ordShip, "buyer-p0", "shop-p0", "idem-"+ordShip, db.InsertOrderParams{
		ID: ordShip, OrderCode: "NM-P0-SHIP", Status: "RETURN_REQUESTED",
		PaymentMethod: "VIETQR", PaymentID: "pay-p0-1", PaymentStatus: "SUCCEEDED",
		SubtotalVND: 200000, ShippingFeeVND: 20000, TotalPayableVND: 220000,
	}, now)
	// Also freeze compensation_refund_legs_json on ordShip to verify order status updates preserve it.
	compLegs := []RefundLeg{{PaymentID: "pay-p0-1", OrderID: ordShip, AmountVND: 200000, IdempotencyKey: "order-cancel-refund:" + ordShip}}
	if _, err := st.SaveOrderCompensationRefundLegs(ctx, ordShip, compLegs); err != nil {
		t.Fatalf("SaveOrderCompensationRefundLegs: %v", err)
	}

	rrShipID := uuid.NewString()
	frozenLegsJSON := `[{"payment_id":"pay-p0-1","order_id":"` + ordShip + `","amount_vnd":200000,"idempotency_key":"order-return-refund:` + ordShip + `"}]`
	if _, err := pool.Exec(ctx, `
		INSERT INTO return_requests (
			id, order_id, order_code, buyer_id, shop_id, reason, status,
			return_tracking_code, return_fee_vnd, return_fee_bearer, refund_amount_vnd, refund_legs_json
		) VALUES ($1, $2, 'NM-P0-SHIP', 'buyer-p0', 'shop-p0', 'defect', 'AWAITING_SHIPMENT', '', 0, 'SELLER', 220000, $3::jsonb)
	`, rrShipID, ordShip, frozenLegsJSON); err != nil {
		t.Fatalf("insert rrShip: %v", err)
	}

	// SaveReturnShipmentInfo, ExtendReturnDeadline, MarkReturnFeeRecorded, ApplyReturnShipmentUpdate(delivering).
	dl := now.Add(48 * time.Hour)
	if _, _, err := st.SaveReturnShipmentInfo(ctx, SaveReturnShipmentParams{
		ReturnRequestID: rrShipID, TrackingCode: "RTK-P0-1", LabelURL: "https://label/p0", FeeVND: 15000, DeadlineAt: &dl, Now: now,
	}); err != nil {
		t.Fatalf("SaveReturnShipmentInfo: %v", err)
	}
	// T27f P3-1: Pass past-deadline now (now+49h > dl=now+48h) so ExtendReturnRequestDeadline actually executes.
	extended, err := st.ExtendReturnDeadline(ctx, rrShipID, orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT, now.Add(72*time.Hour), now.Add(49*time.Hour), 2)
	if err != nil || !extended {
		t.Fatalf("ExtendReturnDeadline = (%v, %v), want (true, nil)", extended, err)
	}
	if err := st.MarkReturnFeeRecorded(ctx, rrShipID); err != nil {
		t.Fatalf("MarkReturnFeeRecorded: %v", err)
	}
	if out, err := st.ApplyReturnShipmentUpdate(ctx, ReturnShipmentUpdateParams{
		EventID: "ev-p0-deliv-" + ordShip, EventType: events.SubjectShipmentUpdated,
		OrderID: ordShip, ReturnRequestID: rrShipID, TrackingCode: "RTK-P0-1", ShipmentStatus: "delivering",
	}); err != nil || out == nil {
		t.Fatalf("ApplyReturnShipmentUpdate(delivering): out=%v err=%v", out, err)
	}
	gotShip, err := st.GetReturnRequest(ctx, rrShipID, "")
	if err != nil || len(ParseRefundLegs(gotShip.Request.RefundLegsJSON)) != 1 {
		t.Fatalf("after ApplyReturnShipmentUpdate(delivering): legs=%s err=%v", string(gotShip.Request.RefundLegsJSON), err)
	}

	// 2. TransitionReturnExchange preserves non-empty refund_legs_json without NOT NULL error.
	ordExch := uuid.NewString()
	seedPGCheckoutGroupWithOrder(t, st, "grp-"+ordExch, "buyer-p0", "shop-p0", "idem-"+ordExch, db.InsertOrderParams{
		ID: ordExch, OrderCode: "NM-P0-EXCH", Status: "RETURN_REQUESTED",
		PaymentMethod: "VIETQR", PaymentID: "pay-p0-2", PaymentStatus: "SUCCEEDED",
		SubtotalVND: 150000, ShippingFeeVND: 15000, TotalPayableVND: 165000,
	}, now)
	rrExchID := uuid.NewString()
	exchLegsJSON := `[{"payment_id":"pay-p0-2","order_id":"` + ordExch + `","amount_vnd":165000,"idempotency_key":"order-return-refund:` + ordExch + `"}]`
	if _, err := pool.Exec(ctx, `
		INSERT INTO return_requests (
			id, order_id, order_code, buyer_id, shop_id, reason, return_type, status,
			refund_amount_vnd, refund_legs_json
		) VALUES ($1, $2, 'NM-P0-EXCH', 'buyer-p0', 'shop-p0', 'size', 'EXCHANGE', 'PENDING', 165000, $3::jsonb)
	`, rrExchID, ordExch, exchLegsJSON); err != nil {
		t.Fatalf("insert rrExch: %v", err)
	}
	replOrdID := uuid.NewString()
	exchRes, err := st.TransitionReturnExchange(ctx, ReturnExchangeParams{
		ReturnRequestID:      rrExchID,
		ExpectedStatus:       orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		ExchangeSKUID:        "sku-p0-alt",
		ReplacementGroupID:   "grp-repl-" + ordExch,
		ReplacementOrderID:   replOrdID,
		ReplacementOrderCode: "NM-P0-REPL",
		ReplacementItem: db.InsertOrderItemParams{
			ID: uuid.NewString(), OrderID: replOrdID, SKUID: "sku-p0-alt",
			ProductID: "prod-p0", ProductName: "Prod", SKUName: "M", Quantity: 1,
		},
		ActorID: "seller-p0", ActorRole: "seller", Note: "exchange ok",
		BuildCompletedOutboxFn: func(o db.Order) (db.InsertOutboxEventParams, error) {
			b, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, ShopID: o.ShopID, BuyerID: o.BuyerID})
			return db.InsertOutboxEventParams{ID: uuid.NewString(), EventType: events.SubjectOrderCompleted, PayloadJSON: b}, nil
		},
		Now: now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnExchange: %v", err)
	}
	if len(ParseRefundLegs(exchRes.Return.Request.RefundLegsJSON)) != 1 {
		t.Fatalf("TransitionReturnExchange clobbered refund_legs_json: %s", string(exchRes.Return.Request.RefundLegsJSON))
	}

	// 3. TransitionReturnRequest: REFUNDING -> ESCALATED clears refund_legs_json to '[]' (not NULL).
	ordRej := uuid.NewString()
	seedPGCheckoutGroupWithOrder(t, st, "grp-"+ordRej, "buyer-p0", "shop-p0", "idem-"+ordRej, db.InsertOrderParams{
		ID: ordRej, OrderCode: "NM-P0-REJ", Status: "RETURNED",
		PaymentMethod: "VIETQR", PaymentID: "pay-p0-3", PaymentStatus: "SUCCEEDED",
		SubtotalVND: 1200000, ShippingFeeVND: 0, TotalPayableVND: 1200000,
	}, now)
	rrRejID := uuid.NewString()
	rejLegsJSON := `[{"payment_id":"pay-p0-3","order_id":"` + ordRej + `","amount_vnd":1200000,"idempotency_key":"order-return-refund:` + ordRej + `","status":"PENDING_APPROVAL"}]`
	if _, err := pool.Exec(ctx, `
		INSERT INTO return_requests (
			id, order_id, order_code, buyer_id, shop_id, reason, status,
			require_approval_if_large, refund_requested_by, refund_approval_status, refund_amount_vnd, refund_legs_json
		) VALUES ($1, $2, 'NM-P0-REJ', 'buyer-p0', 'shop-p0', 'large', 'REFUNDING', TRUE, 'maker-1', 'PENDING_APPROVAL', 1200000, $3::jsonb)
	`, rrRejID, ordRej, rejLegsJSON); err != nil {
		t.Fatalf("insert rrRej: %v", err)
	}
	rejStatus := "REJECTED"
	rejRes, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID:        rrRejID,
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:           orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:                "payment-service",
		ActorRole:              "system",
		Note:                   "rejected",
		RefundApprovalStatus:   &rejStatus,
		IncrementRefundAttempt: true,
		Now:                    now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest(REFUNDING->ESCALATED): %v", err)
	}
	if string(rejRes.Return.Request.RefundLegsJSON) != "[]" {
		t.Fatalf("REFUNDING->ESCALATED refund_legs_json = %q, want \"[]\"", string(rejRes.Return.Request.RefundLegsJSON))
	}

	// 4. Verify orders.compensation_refund_legs_json survived intact and order_address_changes.surcharge_refund_done
	//    survives MarkAbortedAddressChangeSurchargePaid replay.
	ordCheck, err := st.GetOrderWithDetails(ctx, ordShip)
	if err != nil || len(ParseRefundLegs(ordCheck.Order.CompensationRefundLegsJSON)) != 1 {
		t.Fatalf("orders.compensation_refund_legs_json lost: %s err=%v", string(ordCheck.Order.CompensationRefundLegsJSON), err)
	}
	chID := "ch-p0-" + ordShip[:8]
	if _, err := pool.Exec(ctx, `
		INSERT INTO order_address_changes (
			id, order_id, buyer_id, idempotency_key, request_hash, new_address_json,
			state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id,
			surcharge_payment_method, surcharge_paid, surcharge_refund_done, next_attempt_at, created_at, updated_at
		) VALUES ($1, $2, 'buyer-p0', $1, $1, '{}'::jsonb, 'ABORTED', TRUE, 15000, '', 'VIETQR', FALSE, TRUE, $3, $3, $3)
	`, chID, ordShip, now); err != nil {
		t.Fatalf("insert ch: %v", err)
	}
	updCh, err := st.MarkAbortedAddressChangeSurchargePaid(ctx, chID, "pay-late-p0", now.Add(time.Second))
	if err != nil || !updCh.SurchargeRefundDone || updCh.SurchargePaymentID != "pay-late-p0" {
		t.Fatalf("MarkAbortedAddressChangeSurchargePaid = (%+v, %v), want SurchargeRefundDone=true SurchargePaymentID=pay-late-p0", updCh, err)
	}
	// Replay with a different payment_id must NOT overwrite an already-populated surcharge_payment_id (P2-1).
	updCh2, err := st.MarkAbortedAddressChangeSurchargePaid(ctx, chID, "pay-must-not-overwrite", now.Add(2*time.Second))
	if err != nil || updCh2.SurchargePaymentID != "pay-late-p0" || !updCh2.SurchargeRefundDone {
		t.Fatalf("MarkAbortedAddressChangeSurchargePaid replay overwrote payment_id: (%+v, %v)", updCh2, err)
	}
}

// TestPostgres_T27d_Upgrade0027To0028_LegacyRowsReadAndWriteCleanly verifies Upgrade Requirement (b):
// on a real PostgreSQL DB built at schema 0027 with legacy return_requests, orders, and
// order_address_changes across all pre-0028 states, applying migration 0028 sets exact defaults
// ('[]', FALSE), every new store reader/writer (including P0 functions) operates without NOT NULL
// or JSON errors, and legacy non-surcharge REFUNDING rows keep the rr.RefundID fallback.
func TestPostgres_T27d_Upgrade0027To0028_LegacyRowsReadAndWriteCleanly(t *testing.T) {
	adminDSN := strings.TrimSpace(os.Getenv("TEST_ORDER_DB_URL"))
	if adminDSN == "" {
		t.Skip("TEST_ORDER_DB_URL not set; skipping real Postgres 0027->0028 upgrade test (b)")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	parsed, err := url.Parse(adminDSN)
	if err != nil {
		t.Fatalf("parse TEST_ORDER_DB_URL: %v", err)
	}
	adminConn, err := pgx.Connect(ctx, adminDSN)
	if err != nil {
		t.Fatalf("connect admin postgres: %v", err)
	}
	tempDBName := "order_mig0028b_" + strings.ReplaceAll(uuid.NewString()[:8], "-", "")
	if _, err := adminConn.Exec(ctx, "CREATE DATABASE "+tempDBName); err != nil {
		_ = adminConn.Close(ctx)
		t.Fatalf("create temp db %s: %v", tempDBName, err)
	}
	_ = adminConn.Close(ctx)

	testURL := *parsed
	testURL.Path = "/" + tempDBName
	pool, err := pgxpool.New(ctx, testURL.String())
	if err != nil {
		dropTempDatabase(adminDSN, tempDBName)
		t.Fatalf("open temp db pool %s: %v", tempDBName, err)
	}
	t.Cleanup(func() {
		pool.Close()
		dropTempDatabase(adminDSN, tempDBName)
	})

	// 1. Apply ONLY migrations 0001..0027 (schema right before 0028).
	if _, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			filename TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)
	`); err != nil {
		t.Fatalf("create schema_migrations: %v", err)
	}
	entries, err := fs.ReadDir(migrations.Files, ".")
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	var pre0028 []string
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") || entry.Name() >= "0028_" {
			continue
		}
		pre0028 = append(pre0028, entry.Name())
	}
	sort.Strings(pre0028)
	for _, name := range pre0028 {
		sqlBytes, rErr := migrations.Files.ReadFile(name)
		if rErr != nil {
			t.Fatalf("read %s: %v", name, rErr)
		}
		if _, eErr := pool.Exec(ctx, string(sqlBytes)); eErr != nil {
			t.Fatalf("exec %s: %v", name, eErr)
		}
		if _, rErr := pool.Exec(ctx, `INSERT INTO schema_migrations (filename) VALUES ($1)`, name); rErr != nil {
			t.Fatalf("record %s: %v", name, rErr)
		}
	}

	// 2. Seed legacy pre-0028 rows across orders, return_requests, and order_address_changes.
	now := time.Now().UTC().Truncate(time.Second)
	seedLegacyOrder := func(ordID, code, ordStatus, payID string, pendingCancel, pendingReturn bool) {
		t.Helper()
		grpID := "grp-" + ordID
		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-0027', $1, 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 200000)
		`, grpID, payID); err != nil {
			t.Fatalf("insert group %s: %v", grpID, err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (
				id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method,
				payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd,
				shipping_address_json, pending_cancel_compensation, pending_return_compensation
			) VALUES ($1, $2, $3, 'buyer-0027', 'shop-0027', $4, 'VIETQR', $5, 'SUCCEEDED', 180000, 20000, 200000, '{}'::jsonb, $6, $7)
		`, ordID, code, grpID, ordStatus, payID, pendingCancel, pendingReturn); err != nil {
			t.Fatalf("insert order %s: %v", ordID, err)
		}
	}

	ordPending := uuid.NewString()
	ordAwait := uuid.NewString()
	ordRefWithID := uuid.NewString()
	ordRefNoID := uuid.NewString()
	ordRefunded := uuid.NewString()
	ordExchanged := uuid.NewString()
	ordCancelComp := uuid.NewString()
	ordRetComp := uuid.NewString()

	seedLegacyOrder(ordPending, "NM-0027-PEND", "RETURN_REQUESTED", "pay-0027-1", false, false)
	seedLegacyOrder(ordAwait, "NM-0027-AWAIT", "RETURN_REQUESTED", "pay-0027-2", false, false)
	seedLegacyOrder(ordRefWithID, "NM-0027-REF1", "RETURNED", "pay-0027-3", false, false)
	seedLegacyOrder(ordRefNoID, "NM-0027-REF2", "RETURNED", "pay-0027-4", false, false)
	seedLegacyOrder(ordRefunded, "NM-0027-DONE", "RETURNED", "pay-0027-5", false, false)
	seedLegacyOrder(ordExchanged, "NM-0027-EXCH", "COMPLETED", "pay-0027-6", false, false)
	seedLegacyOrder(ordCancelComp, "NM-0027-CCOMP", "CANCELLED", "pay-0027-7", true, false)
	seedLegacyOrder(ordRetComp, "NM-0027-RCOMP", "RETURNED", "pay-0027-8", false, true)

	insertLegacyRR := func(id, ordID, code, rrStatus, refID, trackCode, retType string, refDone bool) {
		t.Helper()
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (
				id, order_id, order_code, buyer_id, shop_id, reason, status,
				refund_id, return_tracking_code, return_type, refund_amount_vnd, refund_done
			) VALUES ($1, $2, $3, 'buyer-0027', 'shop-0027', 'legacy', $4, $5, $6, $7, 200000, $8)
		`, id, ordID, code, rrStatus, refID, trackCode, retType, refDone); err != nil {
			t.Fatalf("insert legacy rr %s: %v", id, err)
		}
	}

	rrPending := uuid.NewString()
	rrAwait := uuid.NewString()
	rrRefWithID := uuid.NewString()
	rrRefNoID := uuid.NewString()
	rrRefunded := uuid.NewString()
	rrExchanged := uuid.NewString()

	insertLegacyRR(rrPending, ordPending, "NM-0027-PEND", "PENDING", "", "", "EXCHANGE", false)
	insertLegacyRR(rrAwait, ordAwait, "NM-0027-AWAIT", "AWAITING_SHIPMENT", "", "RTK-0027-A", "REFUND", false)
	insertLegacyRR(rrRefWithID, ordRefWithID, "NM-0027-REF1", "REFUNDING", "rf-legacy-1", "", "REFUND", false)
	insertLegacyRR(rrRefNoID, ordRefNoID, "NM-0027-REF2", "REFUNDING", "", "", "REFUND", false)
	insertLegacyRR(rrRefunded, ordRefunded, "NM-0027-DONE", "REFUNDED", "rf-legacy-done", "", "REFUND", true)
	insertLegacyRR(rrExchanged, ordExchanged, "NM-0027-EXCH", "EXCHANGED", "", "", "EXCHANGE", false)

	chAbtPaid := "ch-0027-abt-paid"
	chAbtUnpaid := "ch-0027-abt-unpaid"
	if _, err := pool.Exec(ctx, `
		INSERT INTO order_address_changes (
			id, order_id, buyer_id, idempotency_key, request_hash, new_address_json,
			state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id,
			surcharge_payment_method, surcharge_paid, next_attempt_at, created_at, updated_at
		) VALUES
		($1, $3, 'buyer-0027', $1, $1, '{}'::jsonb, 'ABORTED', TRUE, 15000, 'pay-0027-abt', 'VIETQR', TRUE, $4, $4, $4),
		($2, $3, 'buyer-0027', $2, $2, '{}'::jsonb, 'ABORTED', TRUE, 15000, '', 'VIETQR', FALSE, $4, $4, $4)
	`, chAbtPaid, chAbtUnpaid, ordCancelComp, now); err != nil {
		t.Fatalf("insert legacy address changes: %v", err)
	}

	// 3. Apply migration 0028!
	if err := db.ApplyMigrations(ctx, pool); err != nil {
		t.Fatalf("ApplyMigrations(0028): %v", err)
	}
	st := NewPostgresStore(pool)

	// 4. Assert exact defaults on every migrated legacy row ('[]', FALSE).
	for _, rrID := range []string{rrPending, rrAwait, rrRefWithID, rrRefNoID, rrRefunded, rrExchanged} {
		agg, err := st.GetReturnRequest(ctx, rrID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest(%s): %v", rrID, err)
		}
		if string(agg.Request.RefundLegsJSON) != "[]" {
			t.Fatalf("legacy rr %s refund_legs_json = %q, want \"[]\"", rrID, string(agg.Request.RefundLegsJSON))
		}
	}
	for _, ordID := range []string{ordPending, ordCancelComp, ordRetComp} {
		agg, err := st.GetOrderWithDetails(ctx, ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails(%s): %v", ordID, err)
		}
		if string(agg.Order.CompensationRefundLegsJSON) != "[]" {
			t.Fatalf("legacy order %s compensation_refund_legs_json = %q, want \"[]\"", ordID, string(agg.Order.CompensationRefundLegsJSON))
		}
	}
	for _, chID := range []string{chAbtPaid, chAbtUnpaid} {
		ch, err := st.GetOrderAddressChangeByID(ctx, chID)
		if err != nil {
			t.Fatalf("GetOrderAddressChangeByID(%s): %v", chID, err)
		}
		if ch.SurchargeRefundDone {
			t.Fatalf("legacy ch %s surcharge_refund_done = true, want false", chID)
		}
	}

	// 5. Write through every new writer including P0 whole-row writers with zero NOT NULL / JSON errors.
	if out, err := st.ApplyReturnShipmentUpdate(ctx, ReturnShipmentUpdateParams{
		EventID: "ev-0027-ship", EventType: events.SubjectShipmentUpdated,
		OrderID: ordAwait, ReturnRequestID: rrAwait, TrackingCode: "RTK-0027-A", ShipmentStatus: "delivering",
	}); err != nil || out == nil {
		t.Fatalf("ApplyReturnShipmentUpdate on legacy row: out=%v err=%v", out, err)
	}
	replID := uuid.NewString()
	if _, err := st.TransitionReturnExchange(ctx, ReturnExchangeParams{
		ReturnRequestID: rrPending, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		ExchangeSKUID: "sku-0027-exch", ReplacementGroupID: "grp-0027-repl",
		ReplacementOrderID: replID, ReplacementOrderCode: "NM-0027-REPL",
		ReplacementItem: db.InsertOrderItemParams{
			ID: uuid.NewString(), OrderID: replID, SKUID: "sku-0027-exch",
			ProductID: "prod-1", ProductName: "Prod", SKUName: "M", Quantity: 1,
		},
		ActorID: "seller-0027", ActorRole: "seller", Note: "exchange legacy",
		BuildCompletedOutboxFn: func(o db.Order) (db.InsertOutboxEventParams, error) {
			b, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, ShopID: o.ShopID, BuyerID: o.BuyerID})
			return db.InsertOutboxEventParams{ID: uuid.NewString(), EventType: events.SubjectOrderCompleted, PayloadJSON: b}, nil
		},
		Now: now,
	}); err != nil {
		t.Fatalf("TransitionReturnExchange on legacy row: %v", err)
	}

	// 6. Legacy non-surcharge REFUNDING row with rr.RefundID follows fallback path:
	//    FindRefundingReturnRequests skips rrRefWithID (waiting for bank settle) while picking up rrRefNoID;
	//    RecordPaymentRefunded settles rrRefWithID via rr.RefundID fallback!
	dueRRs, err := st.FindRefundingReturnRequests(ctx, 50)
	if err != nil {
		t.Fatalf("FindRefundingReturnRequests: %v", err)
	}
	var sawWithID, sawNoID bool
	for _, id := range dueRRs {
		if id == rrRefWithID {
			sawWithID = true
		}
		if id == rrRefNoID {
			sawNoID = true
		}
	}
	if sawWithID || !sawNoID {
		t.Fatalf("legacy FindRefundingReturnRequests: sawWithID=%v (want false), sawNoID=%v (want true); got=%v", sawWithID, sawNoID, dueRRs)
	}

	if dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
		EventID:        "ev-0027-settle-legacy",
		EventType:      events.SubjectPaymentRefundSettled,
		PaymentID:      "pay-0027-3",
		OrderID:        ordRefWithID,
		RefundID:       "rf-legacy-1",
		IdempotencyKey: "order-return-refund:" + ordRefWithID,
		AmountVND:      200000,
	}); err != nil || dup {
		t.Fatalf("RecordPaymentRefunded legacy fallback = (%v, %v), want (false, nil)", dup, err)
	}
	settledLegacyRR, err := st.GetReturnRequest(ctx, rrRefWithID, "")
	if err != nil || settledLegacyRR.Request.RefundDone || !AllRefundLegsSettled(ParseRefundLegs(settledLegacyRR.Request.RefundLegsJSON)) {
		t.Fatalf("legacy rr.RefundID fallback (S1-02): want RefundDone=false + settled leg persisted, got (%+v, %v)", settledLegacyRR, err)
	}
	dueAfterLegacy, err := st.FindRefundingReturnRequests(ctx, 50)
	if err != nil {
		t.Fatalf("FindRefundingReturnRequests after legacy settle: %v", err)
	}
	foundLegacy := false
	for _, id := range dueAfterLegacy {
		if id == rrRefWithID {
			foundLegacy = true
			break
		}
	}
	if !foundLegacy {
		t.Fatalf("FindRefundingReturnRequests must include settled legacy return %s, got %v", rrRefWithID, dueAfterLegacy)
	}

	// 7. Legacy ABORTED paid surcharge is claimed by watchdog, while ABORTED unpaid is NOT.
	dueChs, err := st.ClaimDueOrderAddressChanges(ctx, now.Add(time.Minute), 30*time.Second, "tok-0027-1", 20)
	if err != nil {
		t.Fatalf("ClaimDueOrderAddressChanges: %v", err)
	}
	if len(dueChs) != 1 || dueChs[0].ID != chAbtPaid {
		t.Fatalf("ClaimDueOrderAddressChanges legacy = %+v, want only %s", dueChs, chAbtPaid)
	}
	if err := st.MarkAddressChangeSurchargeRefundDone(ctx, chAbtPaid, "tok-0027-1", now.Add(time.Minute)); err != nil {
		t.Fatalf("MarkAddressChangeSurchargeRefundDone: %v", err)
	}

	// 8. T27f P3-2: Exercise SaveOrderCompensationRefundLegs on upgraded legacy orders AND verify
	//    ParseRefundLegs treats nil, empty, whitespace, "null", and "[]" safely as empty.
	if savedComp, err := st.SaveOrderCompensationRefundLegs(ctx, ordCancelComp, []RefundLeg{
		{PaymentID: "pay-0027-7", OrderID: ordCancelComp, AmountVND: 200000, IdempotencyKey: "order-cancel-refund:" + ordCancelComp, Status: "PENDING", RefundID: "rf-0027-c1"},
	}); err != nil || len(savedComp) != 1 || savedComp[0].RefundID != "rf-0027-c1" {
		t.Fatalf("SaveOrderCompensationRefundLegs on upgraded ordCancelComp = (%+v, %v)", savedComp, err)
	}
	if savedRetComp, err := st.SaveOrderCompensationRefundLegs(ctx, ordRetComp, []RefundLeg{
		{PaymentID: "pay-0027-8", OrderID: ordRetComp, AmountVND: 200000, IdempotencyKey: "order-return-refund:" + ordRetComp, Status: "PENDING", RefundID: "rf-0027-r1"},
	}); err != nil || len(savedRetComp) != 1 || savedRetComp[0].RefundID != "rf-0027-r1" {
		t.Fatalf("SaveOrderCompensationRefundLegs on upgraded ordRetComp = (%+v, %v)", savedRetComp, err)
	}
	for _, raw := range [][]byte{nil, {}, []byte("   "), []byte("null"), []byte("[]")} {
		if legs := ParseRefundLegs(raw); len(legs) != 0 {
			t.Fatalf("ParseRefundLegs(%q) = %+v, want empty", string(raw), legs)
		}
	}
}
