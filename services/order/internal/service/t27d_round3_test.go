package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// P1-1 (T27c): Return with F11 approval (P1=990k, P2=20k, total=1,010k >= 1M threshold).
// While leg 0 (P1) is PENDING_APPROVAL and leg 1 (P2) has NEVER been created in payment_db,
// a manual refund lands on P2 (5k partial or 20k full). Once checker approves leg 0,
// CreateRefund(P2, 20k) fails with RefundExceedsPaid -> order MUST re-read ListRefunds,
// shrink (or drop if 0) ONLY the uncreated leg P2, update rr.RefundAmountVND, log timeline,
// and complete cleanly without getting stuck.
func TestT27d_P1_1_ReturnF11_ManualRefundOnSurchargeDuringApproval_AdjustsUncreatedLegAndCompletes(t *testing.T) {
	t.Run("PartialManualRefund5k_ShrinksUncreatedP2To15k", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		const ordID, grpID, p1ID, p2ID, chID = "ord-p11-f11-5k", "grp-p11-f11-5k", "pay-p1-p11a", "pay-p2-p11a", "ch-p11a"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 990000, 20000, 1010000)

		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P11A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large F11 return", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1010000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 990000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		resp, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve F11 split return",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("status after F11 gate = %v, want REFUNDING", resp.GetReturnRequest().GetStatus())
		}
		r1Key := "order-return-refund:" + ordID
		r1 := pm.byIdemKey[r1Key]
		if r1 == nil || r1.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("R1 = %+v, want PENDING_APPROVAL", r1)
		}

		// Manual 5k refund lands on P2 while R1 awaits checker approval.
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 5000, Reason: "CSKH manual 5k", IdempotencyKey: "manual-p11a-5k",
		})
		if err != nil {
			t.Fatalf("manual 5k refund on P2: %v", err)
		}
		pm.settle("manual-p11a-5k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p11a-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 5000, IdempotencyKey: "manual-p11a-5k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 5k: %v", err)
		}

		// Checker approves R1 (now PENDING bank transfer) -> unlocks leg 1 (P2).
		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p11a-r1-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000,
			IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded R1 approved: %v", err)
		}

		r2Key := r1Key + ":" + p2ID
		r2 := pm.byIdemKey[r2Key]
		if r2 == nil || r2.GetAmountVnd() != 15000 {
			t.Fatalf("P1-1: R2 after manual 5k refund = %+v, want created with 15000 VND", r2)
		}
		if r1.GetAmountVnd() != 990000 {
			t.Fatalf("P1-1: created leg R1 amount mutated to %d, want 990000", r1.GetAmountVnd())
		}

		midRR, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest mid: %v", err)
		}
		if midRR.Request.RefundAmountVND != 1005000 {
			t.Fatalf("P1-1: rr.RefundAmountVND = %d, want 1005000 (990k + 15k)", midRR.Request.RefundAmountVND)
		}
		ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if eff := store.ComputeEffectiveReturnRefunded(ordMid.Order, ordMid.Timeline, midRR.Request); eff != 1010000 {
			t.Fatalf("P1-1: ComputeEffectiveReturnRefunded mid = %d, want 1010000", eff)
		}
		foundAdjNote := false
		for _, ev := range ordMid.Timeline {
			if strings.Contains(ev.Note, "15000") || strings.Contains(ev.Note, "20000") {
				foundAdjNote = true
				break
			}
		}
		if !foundAdjNote {
			t.Fatalf("P1-1: expected order timeline event noting leg reduction (20000 -> 15000), got %+v", ordMid.Timeline)
		}

		// Settle both R1 and R2 -> return completes cleanly as REFUNDED, order RefundedVND == 1,010,000.
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p11a-r1-done", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}
		pm.settle(r2Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p11a-r2-done", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 15000, IdempotencyKey: r2Key,
		}); err != nil {
			t.Fatalf("settle R2: %v", err)
		}

		finalRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if finalRR.Request.Status != "REFUNDED" {
			t.Fatalf("final return status = %s, want REFUNDED", finalRR.Request.Status)
		}
		finalOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if finalOrd.Order.RefundedVND != 1010000 || finalOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("final order = (refunded=%d, pay_status=%s), want (1010000, REFUNDED)", finalOrd.Order.RefundedVND, finalOrd.Order.PaymentStatus)
		}
	})

	t.Run("FullManualRefund20k_DropsUncreatedP2AndCompletesWhenR1Settles", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		const ordID, grpID, p1ID, p2ID, chID = "ord-p11-f11-20k", "grp-p11-f11-20k", "pay-p1-p11b", "pay-p2-p11b", "ch-p11b"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 990000, 20000, 1010000)

		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P11B", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large F11 return", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1010000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 990000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve F11 split return",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		r1Key := "order-return-refund:" + ordID
		r1 := pm.byIdemKey[r1Key]

		// Full 20k manual refund consumes P2 completely before checker approves R1.
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 20000, Reason: "CSKH manual 20k", IdempotencyKey: "manual-p11b-20k",
		})
		if err != nil {
			t.Fatalf("manual 20k refund on P2: %v", err)
		}
		pm.settle("manual-p11b-20k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p11b-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: "manual-p11b-20k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 20k: %v", err)
		}

		// Checker approves and R1 settles immediately -> P2 leg drops to 0 -> return becomes REFUNDED.
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p11b-r1-done", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}

		finalRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if finalRR.Request.Status != "REFUNDED" {
			t.Fatalf("P1-1 full-drop: final return status = %s, want REFUNDED", finalRR.Request.Status)
		}
		if finalRR.Request.RefundAmountVND != 990000 {
			t.Fatalf("P1-1 full-drop: rr.RefundAmountVND = %d, want 990000", finalRR.Request.RefundAmountVND)
		}
		finalOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if finalOrd.Order.RefundedVND != 1010000 {
			t.Fatalf("P1-1 full-drop: ord.RefundedVND = %d, want 1010000", finalOrd.Order.RefundedVND)
		}
	})
}

// P1-1 (T27c) compensation branch: Cancel order freezes [{P1: 200k}, {P2: 20k}], P1 succeeds,
// P2 times out transiently -> manual 5k refund lands on P2 -> watchdog ScanPendingCancelCompensations
// hits RefundExceedsPaid -> adjusts ONLY uncreated leg P2 to 15k, writes timeline, refunds 15k,
// and clears pending_cancel_compensation = false.
func TestT27d_P1_1_Compensation_ManualRefundOnSurchargeAfterTransientError_AdjustsUncreatedLeg(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	ord, p1ID, p1Amt, p2ID, surRef, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "p11-comp", 20000)

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	pm.addPayment(p1ID, ord.GetCheckoutGroupId(), map[string]int64{ord.GetId(): p1Amt})
	pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
	failP2Once := true
	pm.beforeCreate = func(req *paymentv1.CreateRefundRequest) error {
		if req.GetPaymentId() == p2ID && failP2Once && strings.HasPrefix(req.GetIdempotencyKey(), "order-cancel-refund:") {
			return status.Error(codes.Unavailable, "transient network timeout on P2")
		}
		return nil
	}
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{
		OrderId: ord.GetId(), Reason: "buyer cancel",
	}); err != nil {
		t.Fatalf("CancelOrder: %v", err)
	}
	ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if !ordMid.Order.PendingCancelCompensation {
		t.Fatalf("expected pending_cancel_compensation=true after transient P2 error")
	}

	// Admin manually refunds 5,000 VND on P2 before watchdog retries.
	failP2Once = false
	if _, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
		PaymentId: p2ID, OrderId: surRef, AmountVnd: 5000, Reason: "manual 5k on P2", IdempotencyKey: "manual-comp-5k",
	}); err != nil {
		t.Fatalf("manual 5k on P2: %v", err)
	}

	if _, err := h.svc.ScanPendingCancelCompensations(context.Background()); err != nil {
		t.Fatalf("ScanPendingCancelCompensations: %v", err)
	}

	r2Key := "order-cancel-refund:" + ord.GetId() + ":" + p2ID
	r2 := pm.byIdemKey[r2Key]
	if r2 == nil || r2.GetAmountVnd() != 15000 {
		t.Fatalf("P1-1 comp: R2 = %+v, want 15000 VND", r2)
	}
	if pm.committedOn(p1ID, ord.GetId()) != p1Amt || pm.committedOn(p2ID, surRef) != 20000 {
		t.Fatalf("P1-1 comp: committed P1=%d (want %d), P2=%d (want 20000)",
			pm.committedOn(p1ID, ord.GetId()), p1Amt, pm.committedOn(p2ID, surRef))
	}
	ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if ordDone.Order.PendingCancelCompensation {
		t.Fatalf("P1-1 comp: pending_cancel_compensation still true after retry")
	}
	foundAdjNote := false
	for _, ev := range ordDone.Timeline {
		if strings.Contains(ev.Note, "15000") || strings.Contains(ev.Note, "20000") {
			foundAdjNote = true
			break
		}
	}
	if !foundAdjNote {
		t.Fatalf("P1-1 comp: expected order timeline note for reduced P2 leg, got %+v", ordDone.Timeline)
	}
}

// P1-2 (T27c): Return already in REFUNDING across 0027 -> 0028 upgrade window on an order with
// P1 + applied paid surcharge P2. Tests Case A (rr.RefundID=="" with R1 already in payment_db,
// both full 220k and partial 210k) and Case B (rr.RefundID=R1 saved pre-upgrade, both R1 PENDING
// and R1 settling before watchdog).
func TestT27d_P1_2_UpgradeWindowRefundingReturn_PreservesR1AndPlansMissingP2(t *testing.T) {
	t.Run("CaseA_FullReturn_R1InPayment_RefundIDEmpty_DoesNotDropR1OrFinishEarly", func(t *testing.T) {
		h := newTestHarness()
		const ordID, grpID, p1ID, p2ID, chID = "ord-p12-a-full", "grp-p12-a-full", "pay-p1-p12a", "pay-p2-p12a", "ch-p12a"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 20000, 220000)

		// Pre-0028 REFUNDING row: refund_legs_json empty, refund_id empty (crash/upgrade before save).
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Full return", ItemsJSON: []byte(`[]`), Status: "REFUNDING", GoodsReceived: true, RestockDone: true,
			RefundAmountVND: 220000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		r1Key := "order-return-refund:" + ordID
		r1Resp, _ := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "pre-upgrade R1", IdempotencyKey: r1Key,
		})
		r1 := r1Resp.GetRefund()
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		r2Key := r1Key + ":" + p2ID
		r2 := pm.byIdemKey[r2Key]
		if r2 == nil || r2.GetAmountVnd() != 20000 {
			t.Fatalf("P1-2 CaseA full: R2 = %+v, want 20000", r2)
		}
		midRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if midRR.Request.RefundAmountVND != 220000 {
			t.Fatalf("P1-2 CaseA full: rr.RefundAmountVND overwritten to %d, want 220000", midRR.Request.RefundAmountVND)
		}
		if len(store.ParseRefundLegs(midRR.Request.RefundLegsJSON)) != 2 {
			t.Fatalf("P1-2 CaseA full: expected 2 persisted legs (R1+R2), got %s", string(midRR.Request.RefundLegsJSON))
		}

		// Settle R2 FIRST while R1 (200k) is still PENDING -> MUST stay REFUNDING!
		pm.settle(r2Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12a-r2", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: r2Key,
		}); err != nil {
			t.Fatalf("settle R2: %v", err)
		}
		afterR2, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if afterR2.Request.Status != "REFUNDING" {
			t.Fatalf("P1-2 CaseA full: finalized early as %s while R1 (200k) still PENDING, want REFUNDING", afterR2.Request.Status)
		}

		// Now settle R1 -> MUST become REFUNDED with RefundedVND == 220000.
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12a-r1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}
		doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if doneRR.Request.Status != "REFUNDED" {
			t.Fatalf("final status = %s, want REFUNDED", doneRR.Request.Status)
		}
		doneOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if doneOrd.Order.RefundedVND != 220000 {
			t.Fatalf("final ord.RefundedVND = %d, want 220000", doneOrd.Order.RefundedVND)
		}
	})

	t.Run("CaseA_PartialReturn210k_R1InPayment_RefundsExact10kOnP2AndRewardsOnKept10k", func(t *testing.T) {
		h := newTestHarness()
		const ordID, grpID, p1ID, p2ID, chID = "ord-p12-a-part", "grp-p12-a-part", "pay-p1-p12p", "pay-p2-p12p", "ch-p12p"
		surRef := store.AddressSurchargeRefPrefix + chID
		now := time.Now().UTC()
		// Order has 2 items (200k total merch + 20k surcharge = 220k total payable), MARKETPLACE so coins_reward > 0.
		h.store.SeedLegacyOrder(db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED",
			PaymentID: p1ID, TotalPayableVND: 200000, CreatedAt: now, UpdatedAt: now,
		}, db.Order{
			ID: ordID, OrderCode: "NM-P12P", CheckoutGroupID: grpID,
			BuyerID: "buyer-1", ShopID: "shop-1", Status: "CONFIRMED",
			SalesChannel: "MARKETPLACE", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", PaymentID: p1ID,
			SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000,
			ShippingAddressJSON: []byte(`{"full_name":"A"}`), CreatedAt: now, UpdatedAt: now,
		}, []db.OrderItem{
			{ID: "oi-p12p-1", OrderID: ordID, ProductID: "prod-1", SKUID: "sku-1", Quantity: 1, UnitPriceVND: 190000, EffectiveUnitPriceVND: 190000, LineTotalVND: 190000},
			{ID: "oi-p12p-2", OrderID: ordID, ProductID: "prod-2", SKUID: "sku-2", Quantity: 1, UnitPriceVND: 10000, EffectiveUnitPriceVND: 10000, LineTotalVND: 10000},
		})
		seedExtraAddressSurchargeOnOrder(t, h, ordID, chID, p2ID, 0, 200000, 20000, false)
		for _, st := range []orderv1.OrderStatus{
			orderv1.OrderStatus_ORDER_STATUS_PREPARING,
			orderv1.OrderStatus_ORDER_STATUS_SHIPPING,
			orderv1.OrderStatus_ORDER_STATUS_DELIVERED,
			orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED,
		} {
			if _, err := h.store.TransitionOrderStatus(context.Background(), store.SingleOrderTransitionParams{
				OrderID: ordID, TargetStatus: st, ActorID: "test", ActorRole: "system", Note: "advance", Now: now,
			}); err != nil {
				t.Fatalf("advance order to %v: %v", st, err)
			}
		}
		// Partial return returning only oi-p12p-1 with net RefundAmountVND = 210k (leaving 10k kept).
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12P", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"oi-p12p-1","sku_id":"sku-1","quantity":1}]`),
			Status: "REFUNDING", GoodsReceived: true, RestockDone: true,
			RefundAmountVND: 210000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		r1Key := "order-return-refund:" + ordID
		r1Resp, _ := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "pre-upgrade R1", IdempotencyKey: r1Key,
		})
		r1 := r1Resp.GetRefund()
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		r2Key := r1Key + ":" + p2ID
		r2 := pm.byIdemKey[r2Key]
		if r2 == nil || r2.GetAmountVnd() != 10000 {
			t.Fatalf("P1-2 CaseA partial: R2 = %+v, want exact 10000 VND (210k - 200k)", r2)
		}
		midRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if midRR.Request.RefundAmountVND != 210000 {
			t.Fatalf("P1-2 CaseA partial: rr.RefundAmountVND = %d, want 210000", midRR.Request.RefundAmountVND)
		}

		// Settle R2 (10k) first -> MUST stay REFUNDING!
		pm.settle(r2Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12p-r2", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 10000, IdempotencyKey: r2Key,
		}); err != nil {
			t.Fatalf("settle R2: %v", err)
		}
		afterR2, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if afterR2.Request.Status != "REFUNDING" {
			t.Fatalf("P1-2 CaseA partial: finalized early as %s while R1 still PENDING", afterR2.Request.Status)
		}

		// Settle R1 (200k) -> return becomes REFUNDED, order COMPLETED, coins_reward based on kept 10k!
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12p-r1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}
		doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if doneRR.Request.Status != "REFUNDED" {
			t.Fatalf("final status = %s, want REFUNDED", doneRR.Request.Status)
		}
		doneOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if doneOrd.Order.Status != "COMPLETED" || doneOrd.Order.RefundedVND != 210000 {
			t.Fatalf("final order = (status=%s, refunded=%d), want (COMPLETED, 210000)", doneOrd.Order.Status, doneOrd.Order.RefundedVND)
		}
		var coinsReward int64 = -1
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				var p struct {
					CoinsReward int64 `json:"coins_reward"`
				}
				_ = json.Unmarshal(ev.PayloadJSON, &p)
				coinsReward = p.CoinsReward
			}
		}
		// Kept amount is 10,000 VND (1% = 100 coins), NOT 210,000 VND (2,100 coins)!
		if coinsReward != 100 {
			t.Fatalf("P1-2 CaseA partial: order.completed coins_reward = %d, want 100 (based on kept 10k, not 210k)", coinsReward)
		}
	})

	t.Run("CaseB_OldOrderSavedRefundIDR1_WatchdogAndEarlyR1SettleStillRefundP2", func(t *testing.T) {
		for _, r1SettlesBeforeWatchdog := range []bool{false, true} {
			name := "WatchdogFirst"
			if r1SettlesBeforeWatchdog {
				name = "R1SettlesBeforeWatchdog"
			}
			t.Run(name, func(t *testing.T) {
				h := newTestHarness()
				ordID := "ord-p12-b-" + name
				grpID := "grp-p12-b-" + name
				p1ID := "pay-p1-p12b-" + name
				p2ID := "pay-p2-p12b-" + name
				chID := "ch-p12b-" + name
				surRef := store.AddressSurchargeRefPrefix + chID
				seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 20000, 220000)

				pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
				pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
				pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
				r1Key := "order-return-refund:" + ordID
				r1Resp, _ := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
					PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "pre-upgrade R1", IdempotencyKey: r1Key,
				})
				r1 := r1Resp.GetRefund()

				// Pre-0028 REFUNDING row where old order ALREADY saved rr.RefundID = r1.RefundId, refund_legs_json = []!
				h.store.SeedReturnRequestForTest(db.ReturnRequest{
					ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12B", BuyerID: "buyer-1", ShopID: "shop-1",
					Reason: "Upgrade return", ItemsJSON: []byte(`[]`), Status: "REFUNDING", GoodsReceived: true, RestockDone: true,
					RefundID: r1.GetRefundId(), RefundAmountVND: 220000, ReturnFeeBearer: "SELLER",
					CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
				})
				h.payment.onGetPayment = pm.handleGetPayment
				h.payment.onCreateRefund = pm.handleCreateRefund
				h.payment.onListRefunds = pm.handleListRefunds

				r2Key := r1Key + ":" + p2ID
				if r1SettlesBeforeWatchdog {
					// R1 settles BEFORE watchdog runs -> MUST NOT close as REFUNDED without P2!
					pm.settle(r1Key)
					if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12b-r1-"+name, events.PaymentRefundedPayload{
						RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: r1Key,
					}); err != nil {
						t.Fatalf("settle R1 early: %v", err)
					}
					if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
						t.Fatalf("ScanRefundingReturns after R1 settle: %v", err)
					}
					r2 := pm.byIdemKey[r2Key]
					if r2 == nil || r2.GetAmountVnd() != 20000 {
						t.Fatalf("P1-2 CaseB(%s): R2 = %+v, want 20000 created", name, r2)
					}
					midRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
					if midRR.Request.Status != "REFUNDING" {
						t.Fatalf("P1-2 CaseB(%s): status while R2 PENDING = %s, want REFUNDING", name, midRR.Request.Status)
					}
					pm.settle(r2Key)
					if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12b-r2-"+name, events.PaymentRefundedPayload{
						RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: r2Key,
					}); err != nil {
						t.Fatalf("settle R2: %v", err)
					}
				} else {
					if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
						t.Fatalf("ScanRefundingReturns: %v", err)
					}
					r2 := pm.byIdemKey[r2Key]
					if r2 == nil || r2.GetAmountVnd() != 20000 {
						t.Fatalf("P1-2 CaseB(%s): watchdog did not create R2 (20k), got %+v", name, r2)
					}
					// Settle R1 first -> MUST still stay REFUNDING until R2 settles.
					pm.settle(r1Key)
					if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12b-r1-"+name, events.PaymentRefundedPayload{
						RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: r1Key,
					}); err != nil {
						t.Fatalf("settle R1: %v", err)
					}
					midRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
					if midRR.Request.Status != "REFUNDING" {
						t.Fatalf("P1-2 CaseB(%s): finalized early as %s while R2 still PENDING", name, midRR.Request.Status)
					}
					pm.settle(r2Key)
					if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12b-r2-"+name, events.PaymentRefundedPayload{
						RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: r2Key,
					}); err != nil {
						t.Fatalf("settle R2: %v", err)
					}
				}

				doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
				if doneRR.Request.Status != "REFUNDED" {
					t.Fatalf("P1-2 CaseB(%s): final status = %s, want REFUNDED", name, doneRR.Request.Status)
				}
				if doneRR.Request.RefundAmountVND != 220000 {
					t.Fatalf("P1-2 CaseB(%s): final RefundAmountVND = %d, want 220000", name, doneRR.Request.RefundAmountVND)
				}
				doneOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
				if doneOrd.Order.RefundedVND != 220000 {
					t.Fatalf("P1-2 CaseB(%s): final ord.RefundedVND = %d, want 220000", name, doneOrd.Order.RefundedVND)
				}
			})
		}
	})
}

// P2-1 (T27c): When payment.succeeded arrives for "address-surcharge:<ch_id>" while
// order_address_changes.surcharge_payment_id == "" (crash between CreatePayment and
// SaveAddressChangeSurchargePayment), order MUST persist in.PaymentID into surcharge_payment_id
// and refund exactly once — both when already ABORTED and when AWAITING_SURCHARGE_PAYMENT -> ABORTED,
// including durable watchdog recovery if inline refund fails transiently.
func TestT27d_P2_1_AbortedSurchargeWithEmptyPaymentID_LatePaymentSavesIDAndRefundsOnce(t *testing.T) {
	t.Run("AlreadyAborted_EmptyPaymentID_InlineFailsThenWatchdogRefundsOnce", func(t *testing.T) {
		h := newTestHarness()
		ord := createTestPaidVietQROrder(t, h, "buyer-1", "p21-abt")
		now := time.Now().UTC()
		const chID, latePayID = "ch-p21-abt-empty", "pay-p21-late-id"
		surRef := store.AddressSurchargeRefPrefix + chID

		opened, err := h.store.OpenOrderAddressChange(context.Background(), store.OpenAddressChangeParams{
			ID: chID, OrderID: ord.GetId(), BuyerID: "buyer-1", IdempotencyKey: "addr-" + chID, RequestHash: "h",
			NewAddressJSON: []byte(`{}`), CarrierCode: "ghn", ServiceCode: "standard",
			ExpectedOldShippingFeeVND: ord.GetShippingFeeVnd(), ExpectedOldTotalPayable: ord.GetTotalPayableVnd(),
			NewShippingFeeVND: ord.GetShippingFeeVnd() + 15000, AppliedShippingFeeVND: ord.GetShippingFeeVnd() + 15000,
			NewTotalPayableVND: ord.GetTotalPayableVnd() + 15000, FeeAdjusted: true,
			InitialState: store.AddressChangeStateAwaitingSurcharge, NeedsSurchargePayment: true,
			SurchargeAmountVND: 15000, SurchargePaymentMethod: "VIETQR",
			ClaimToken: "tok-p21-abt", LeaseDuration: time.Minute, Now: now,
		})
		if err != nil {
			t.Fatalf("OpenOrderAddressChange: %v", err)
		}
		// Abort while surcharge_payment_id is STILL empty (simulates crash before SaveAddressChangeSurchargePayment).
		if _, err := h.store.AdvanceAddressChangeState(context.Background(), store.AddressChangeProgressUpdate{
			ID: opened.Change.ID, ExpectedClaimToken: "tok-p21-abt",
			State: store.AddressChangeStateAborted, AbortCode: "SURCHARGE_INIT_CRASH",
			LastError: "simulated crash before save payment id", ClaimToken: "", Now: now,
		}); err != nil {
			t.Fatalf("abort change: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.addPayment(latePayID, surRef, map[string]int64{surRef: 15000})
		failInline := true
		pm.beforeCreate = func(req *paymentv1.CreateRefundRequest) error {
			if failInline {
				return status.Error(codes.Unavailable, "payment temporarily unavailable")
			}
			return nil
		}
		h.payment.onCreateRefund = pm.handleCreateRefund

		// Late payment.succeeded arrives -> saves surcharge_payment_id = latePayID + surcharge_paid = true,
		// inline refund fails transiently -> event NOT marked processed AND watchdog can also pick it up!
		err = h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
			EventID:         "ev-p21-late-1",
			EventType:       events.SubjectPaymentSucceeded,
			CheckoutGroupID: surRef,
			PaymentID:       latePayID,
			Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
		})
		if err == nil {
			t.Fatalf("P2-1: expected inline error when payment unavailable (not silent nil skip on empty surcharge_payment_id)")
		}

		chMid, err := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if err != nil {
			t.Fatalf("GetOrderAddressChangeByID: %v", err)
		}
		if chMid.SurchargePaymentID != latePayID || !chMid.SurchargePaid || chMid.SurchargeRefundDone {
			t.Fatalf("P2-1: after late paid inline fail: payment_id=%q paid=%v done=%v, want (%q, true, false)",
				chMid.SurchargePaymentID, chMid.SurchargePaid, chMid.SurchargeRefundDone, latePayID)
		}

		// Watchdog picks up aborted-paid change after backoff and refunds exactly once.
		failInline = false
		h.svc.nowFn = func() time.Time { return time.Now().UTC().Add(2 * time.Minute) }
		if _, err := h.svc.ScanPendingAddressChanges(context.Background()); err != nil {
			t.Fatalf("ScanPendingAddressChanges: %v", err)
		}
		if got := pm.committedOn(latePayID, surRef); got != 15000 {
			t.Fatalf("P2-1: watchdog refunded %d VND to %s, want 15000", got, latePayID)
		}
		chDone, _ := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if !chDone.SurchargeRefundDone {
			t.Fatalf("P2-1: expected surcharge_refund_done=true after watchdog refund")
		}

		// Second watchdog tick must NOT issue another refund.
		callsBefore := len(h.payment.refundCalls)
		h.svc.nowFn = func() time.Time { return time.Now().UTC().Add(5 * time.Minute) }
		if _, err := h.svc.ScanPendingAddressChanges(context.Background()); err != nil {
			t.Fatalf("ScanPendingAddressChanges tick 2: %v", err)
		}
		if len(h.payment.refundCalls) != callsBefore {
			t.Fatalf("P2-1: expected 0 extra refund calls on tick 2, got %d", len(h.payment.refundCalls)-callsBefore)
		}
	})

	t.Run("AwaitingSurcharge_EmptyPaymentID_PaymentSucceededThenAbort_RefundsOnce", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		ord := createTestPaidVietQROrder(t, h, "buyer-1", "p21-await")
		now := time.Now().UTC().Add(-2 * time.Minute)
		const chID, payID = "ch-p21-await-empty", "pay-p21-await-id"
		surRef := store.AddressSurchargeRefPrefix + chID
		if _, err := h.store.OpenOrderAddressChange(context.Background(), store.OpenAddressChangeParams{
			ID: chID, OrderID: ord.GetId(), BuyerID: "buyer-1", IdempotencyKey: "addr-" + chID, RequestHash: "h",
			NewAddressJSON: []byte(`{}`), CarrierCode: "ghn", ServiceCode: "standard",
			ExpectedOldShippingFeeVND: ord.GetShippingFeeVnd(), ExpectedOldTotalPayable: ord.GetTotalPayableVnd(),
			NewShippingFeeVND: ord.GetShippingFeeVnd() + 15000, AppliedShippingFeeVND: ord.GetShippingFeeVnd() + 15000,
			NewTotalPayableVND: ord.GetTotalPayableVnd() + 15000, FeeAdjusted: true,
			InitialState: store.AddressChangeStateAwaitingSurcharge, NeedsSurchargePayment: true,
			SurchargeAmountVND: 15000, SurchargePaymentMethod: "VIETQR",
			ClaimToken: "tok-init-await", LeaseDuration: time.Second, Now: now,
		}); err != nil {
			t.Fatalf("OpenOrderAddressChange: %v", err)
		}
		// Advance order to SHIPPING so driveAddressChange aborts after payment.succeeded arrives.
		for _, st := range []orderv1.OrderStatus{
			orderv1.OrderStatus_ORDER_STATUS_PREPARING,
			orderv1.OrderStatus_ORDER_STATUS_SHIPPING,
		} {
			if _, e2 := h.store.TransitionOrderStatus(context.Background(), store.SingleOrderTransitionParams{
				OrderID: ord.GetId(), TargetStatus: st, ActorID: "test", ActorRole: "system", Note: "advance", Now: now,
			}); e2 != nil {
				t.Fatalf("advance %v: %v", st, e2)
			}
		}
		_ = buyerCtx

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.addPayment(payID, surRef, map[string]int64{surRef: 15000})
		h.payment.onCreateRefund = pm.handleCreateRefund

		if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
			EventID:         "ev-p21-await-1",
			EventType:       events.SubjectPaymentSucceeded,
			CheckoutGroupID: surRef,
			PaymentID:       payID,
			Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
		}); err != nil {
			t.Fatalf("HandlePaymentResult: %v", err)
		}

		chDone, err := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if err != nil {
			t.Fatalf("GetOrderAddressChangeByID: %v", err)
		}
		if chDone.State != store.AddressChangeStateAborted || chDone.SurchargePaymentID != payID || !chDone.SurchargeRefundDone {
			t.Fatalf("P2-1 awaiting->abort: state=%s payment_id=%q done=%v, want (ABORTED, %q, true)",
				chDone.State, chDone.SurchargePaymentID, chDone.SurchargeRefundDone, payID)
		}
		if got := pm.committedOn(payID, surRef); got != 15000 {
			t.Fatalf("P2-1 awaiting->abort: refunded %d VND to %s, want 15000", got, payID)
		}
	})
}
