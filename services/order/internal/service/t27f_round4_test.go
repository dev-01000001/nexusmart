package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
)

// T27f P1-2: When R1 already exists in payment_db with status=PENDING_APPROVAL (crash right after
// CreateRefund(R1) before order persisted refund_legs_json / refund_approval_status), hydrating
// R1 on ScanRefundingReturns MUST:
//  1. Reserve R1's slot on P1 in committedForPlan so missingNeed is allocated to P2 (never P1 -> dropped);
//  2. Exclude PENDING_APPROVAL legs from hydratedInByPayment when subtracting from totalCommitted
//     so prior external manual refunds on P1 are NOT wiped out;
//  3. Preserve rr.RefundAmountVND = sum(legs), wait for checker approval, disburse P2 after approval,
//     and produce exact refunded_vnd and partial-return coins_reward.
func TestT27f_P1_2_HydrateR1PendingApproval_PreservesSurchargeLegAndTotals(t *testing.T) {
	t.Run("FullReturn_R1PendingApproval_PreservesP2AndDisbursesAfterApprove", func(t *testing.T) {
		h := newTestHarness()
		const ordID, grpID, p1ID, p2ID, chID = "ord-p12-pa-full", "grp-p12-pa-full", "pay-p1-p12pa", "pay-p2-p12pa", "ch-p12pa"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 1000000, 20000, 1020000)

		// Pre-crash REFUNDING return: refund_legs_json empty, refund_approval_status empty,
		// R1 already exists in payment_db as PENDING_APPROVAL.
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12PA", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large return F11", ItemsJSON: []byte(`[]`), Status: "REFUNDING",
			GoodsReceived: true, RestockDone: true, RequireApprovalIfLarge: true, RefundRequestedBy: "admin-maker",
			RefundAmountVND: 1020000, ReturnFeeBearer: "SELLER",
			CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 1000000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		r1Key := "order-return-refund:" + ordID
		r1Resp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 1000000, Reason: "Order return refund",
			IdempotencyKey: r1Key, RequireApprovalIfLarge: true, RequestedBy: "admin-maker", OperationTotalVnd: 1020000,
		})
		if err != nil {
			t.Fatalf("seed R1 PENDING_APPROVAL: %v", err)
		}
		r1 := r1Resp.GetRefund()
		if r1.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("seeded R1 status = %v, want PENDING_APPROVAL", r1.GetStatus())
		}

		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}

		midRR, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest mid: %v", err)
		}
		legs := store.ParseRefundLegs(midRR.Request.RefundLegsJSON)
		if len(legs) != 2 || legs[0].PaymentID != p1ID || legs[0].AmountVND != 1000000 || legs[1].PaymentID != p2ID || legs[1].AmountVND != 20000 {
			t.Fatalf("P1-2 full PENDING_APPROVAL: persisted legs = %+v, want [P1:1000000 PENDING_APPROVAL, P2:20000 \"\"]", legs)
		}
		if midRR.Request.RefundAmountVND != 1020000 || midRR.Request.RefundApprovalStatus != "PENDING_APPROVAL" {
			t.Fatalf("P1-2 full PENDING_APPROVAL: rr = (amt=%d, approval=%q), want (1020000, PENDING_APPROVAL)",
				midRR.Request.RefundAmountVND, midRR.Request.RefundApprovalStatus)
		}
		r2Key := r1Key + ":" + p2ID
		if pm.byIdemKey[r2Key] != nil {
			t.Fatalf("P1-2 full PENDING_APPROVAL: P2 must NOT be created while R1 awaits approval")
		}

		// Checker approves R1 -> R1 enters PENDING bank transfer -> unlocks and creates P2 (20k)!
		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p12pa-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 1000000,
			IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded R1 approved: %v", err)
		}
		r2 := pm.byIdemKey[r2Key]
		if r2 == nil || r2.GetAmountVnd() != 20000 {
			t.Fatalf("P1-2 full PENDING_APPROVAL: after approve, R2 = %+v, want 20000 VND", r2)
		}

		// Settle R1 first -> MUST stay REFUNDING until R2 settles!
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pa-r1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 1000000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}
		afterR1, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if afterR1.Request.Status != "REFUNDING" {
			t.Fatalf("P1-2 full PENDING_APPROVAL: finalized early as %s while R2 still PENDING", afterR1.Request.Status)
		}

		// Settle R2 -> REFUNDED, ord.RefundedVND == 1,020,000.
		pm.settle(r2Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pa-r2", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: r2Key,
		}); err != nil {
			t.Fatalf("settle R2: %v", err)
		}
		doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if doneRR.Request.Status != "REFUNDED" || doneRR.Request.RefundAmountVND != 1020000 {
			t.Fatalf("final return = (status=%s, amt=%d), want (REFUNDED, 1020000)", doneRR.Request.Status, doneRR.Request.RefundAmountVND)
		}
		doneOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if doneOrd.Order.RefundedVND != 1020000 || doneOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("final order = (refunded=%d, pay_status=%s), want (1020000, REFUNDED)", doneOrd.Order.RefundedVND, doneOrd.Order.PaymentStatus)
		}
	})

	t.Run("FullReturn_PriorManual50kOnP1_AndR1PendingApproval950k_PreservesExact20kP2", func(t *testing.T) {
		h := newTestHarness()
		const ordID, grpID, p1ID, p2ID, chID = "ord-p12-pa-man", "grp-p12-pa-man", "pay-p1-p12pam", "pay-p2-p12pam", "ch-p12pam"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 1000000, 20000, 1020000)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 900000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 1000000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})

		// Prior 50k manual refund settled on P1.
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 50000, Reason: "manual 50k", IdempotencyKey: "manual-p12pam-50k",
		})
		if err != nil {
			t.Fatalf("seed manual 50k: %v", err)
		}
		pm.settle("manual-p12pam-50k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pam-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 50000, IdempotencyKey: "manual-p12pam-50k",
		}); err != nil {
			t.Fatalf("apply manual 50k: %v", err)
		}

		// R1 (950k) already created as PENDING_APPROVAL before crash.
		r1Key := "order-return-refund:" + ordID
		r1Resp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 950000, Reason: "Order return refund",
			IdempotencyKey: r1Key, RequireApprovalIfLarge: true, RequestedBy: "admin-maker", OperationTotalVnd: 970000,
		})
		if err != nil {
			t.Fatalf("seed R1 950k: %v", err)
		}
		r1 := r1Resp.GetRefund()

		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12PAM", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large return F11 after manual", ItemsJSON: []byte(`[]`), Status: "REFUNDING",
			GoodsReceived: true, RestockDone: true, RequireApprovalIfLarge: true, RefundRequestedBy: "admin-maker",
			RefundAmountVND: 970000, ReturnFeeBearer: "SELLER",
			CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		midRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		legs := store.ParseRefundLegs(midRR.Request.RefundLegsJSON)
		if len(legs) != 2 || legs[0].AmountVND != 950000 || legs[1].PaymentID != p2ID || legs[1].AmountVND != 20000 {
			t.Fatalf("P1-2 with manual 50k: legs = %+v, want [P1:950000 PENDING_APPROVAL, P2:20000 \"\"]", legs)
		}
		if midRR.Request.RefundAmountVND != 970000 {
			t.Fatalf("P1-2 with manual 50k: rr.RefundAmountVND = %d, want 970000", midRR.Request.RefundAmountVND)
		}

		// Approve R1, settle both -> ord.RefundedVND == 50k + 950k + 20k = 1,020k.
		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p12pam-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 950000, IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("approve R1: %v", err)
		}
		r2Key := r1Key + ":" + p2ID
		r2 := pm.byIdemKey[r2Key]
		if r2 == nil || r2.GetAmountVnd() != 20000 {
			t.Fatalf("P1-2 with manual 50k: R2 = %+v, want 20000", r2)
		}
		pm.settle(r1Key)
		_ = h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pam-r1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 950000, IdempotencyKey: r1Key,
		})
		pm.settle(r2Key)
		_ = h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pam-r2", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: r2Key,
		})
		doneOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if doneOrd.Order.RefundedVND != 1020000 || doneOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("final order = (refunded=%d, pay_status=%s), want (1020000, REFUNDED)", doneOrd.Order.RefundedVND, doneOrd.Order.PaymentStatus)
		}
	})

	// T27h P3-1: Isolate the `hydratedInByPayment` / `externalCommitted` term independently from
	// P2's cap ceiling. Here P2=100k > missingNeed=70k (P1=1,000k, prior manual=50k, R1=950k
	// PENDING_APPROVAL, buyer return fee=30k):
	//   - Correct: externalCommitted=50k -> grossCap=1,050k -> orderNetCap=1,020k -> P2=70k.
	//   - Regressed (`totalCommitted - SumRefundLegsVND(hydrated)`): externalCommitted=0 ->
	//     grossCap=1,100k -> orderNetCap=1,070k -> missingNeed=120k -> P2=100k (over-refunds 30k!).
	t.Run("FullReturn_PriorManual50kOnP1_R1PendingApproval950k_BuyerFee30k_LargeP2_IsolatesExternalCommitted", func(t *testing.T) {
		h := newTestHarness()
		const ordID, grpID, p1ID, p2ID, chID = "ord-p12-pa-ext", "grp-p12-pa-ext", "pay-p1-p12pae", "pay-p2-p12pae", "ch-p12pae"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 1000000, 100000, 1100000)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 900000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 1000000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 100000})

		// Prior 50k manual refund settled on P1.
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 50000, Reason: "manual 50k", IdempotencyKey: "manual-p12pae-50k",
		})
		if err != nil {
			t.Fatalf("seed manual 50k: %v", err)
		}
		pm.settle("manual-p12pae-50k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pae-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 50000, IdempotencyKey: "manual-p12pae-50k",
		}); err != nil {
			t.Fatalf("apply manual 50k: %v", err)
		}

		// R1 (950k) already created in payment_db as PENDING_APPROVAL before crash.
		r1Key := "order-return-refund:" + ordID
		r1Resp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 950000, Reason: "Order return refund",
			IdempotencyKey: r1Key, RequireApprovalIfLarge: true, RequestedBy: "admin-maker", OperationTotalVnd: 1020000,
		})
		if err != nil {
			t.Fatalf("seed R1 950k: %v", err)
		}
		r1 := r1Resp.GetRefund()
		if r1.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("seeded R1 status = %v, want PENDING_APPROVAL", r1.GetStatus())
		}

		buyerFee30k := int64(30000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12PAE", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large return F11 with buyer fee and large P2", ItemsJSON: []byte(`[]`), Status: "REFUNDING",
			GoodsReceived: true, RestockDone: true, RequireApprovalIfLarge: true, RefundRequestedBy: "admin-maker",
			RefundAmountVND: 1020000, ReturnFeeVND: 30000, ReturnFeeBearer: "BUYER", BuyerFeeWithheldVND: &buyerFee30k,
			CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		midRR, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest mid: %v", err)
		}
		legs := store.ParseRefundLegs(midRR.Request.RefundLegsJSON)
		if len(legs) != 2 || legs[0].PaymentID != p1ID || legs[0].AmountVND != 950000 || legs[1].PaymentID != p2ID || legs[1].AmountVND != 70000 {
			t.Fatalf("P3-1 externalCommitted isolation: legs = %+v, want [P1:950000 PENDING_APPROVAL, P2:70000 \"\"]", legs)
		}
		if midRR.Request.RefundAmountVND != 1020000 || midRR.Request.RefundApprovalStatus != "PENDING_APPROVAL" {
			t.Fatalf("P3-1 externalCommitted isolation: rr = (amt=%d, approval=%q), want (1020000, PENDING_APPROVAL)",
				midRR.Request.RefundAmountVND, midRR.Request.RefundApprovalStatus)
		}

		// Approve R1 -> unlocks P2 for exact 70k (not 100k!) -> settle both -> ord.RefundedVND == 1,070k.
		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p12pae-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 950000, IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("approve R1: %v", err)
		}
		r2Key := r1Key + ":" + p2ID
		r2 := pm.byIdemKey[r2Key]
		if r2 == nil || r2.GetAmountVnd() != 70000 {
			t.Fatalf("P3-1 externalCommitted isolation: R2 = %+v, want 70000", r2)
		}
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pae-r1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 950000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}
		pm.settle(r2Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pae-r2", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 70000, IdempotencyKey: r2Key,
		}); err != nil {
			t.Fatalf("settle R2: %v", err)
		}
		doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if doneRR.Request.Status != "REFUNDED" || doneRR.Request.RefundAmountVND != 1020000 {
			t.Fatalf("final return = (status=%s, amt=%d), want (REFUNDED, 1020000)", doneRR.Request.Status, doneRR.Request.RefundAmountVND)
		}
		doneOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if doneOrd.Order.RefundedVND != 1070000 {
			t.Fatalf("final order.RefundedVND = %d, want 1070000 (50k manual + 950k R1 + 70k R2, 30k buyer fee withheld)", doneOrd.Order.RefundedVND)
		}
	})

	t.Run("PartialReturn_1010k_R1PendingApproval_PreservesExact10kP2AndCoinsReward100", func(t *testing.T) {
		h := newTestHarness()
		const ordID, grpID, p1ID, p2ID, chID = "ord-p12-pa-part", "grp-p12-pa-part", "pay-p1-p12pap", "pay-p2-p12pap", "ch-p12pap"
		surRef := store.AddressSurchargeRefPrefix + chID
		now := time.Now().UTC()

		// MARKETPLACE order: 1,000,000 merch (P1) + 20,000 surcharge (P2) = 1,020,000 total.
		h.store.SeedLegacyOrder(db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED",
			PaymentID: p1ID, TotalPayableVND: 1000000, CreatedAt: now, UpdatedAt: now,
		}, db.Order{
			ID: ordID, OrderCode: "NM-P12PAP", CheckoutGroupID: grpID,
			BuyerID: "buyer-1", ShopID: "shop-1", Status: "CONFIRMED",
			SalesChannel: "MARKETPLACE", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", PaymentID: p1ID,
			SubtotalVND: 1000000, ShippingFeeVND: 0, TotalPayableVND: 1000000,
			ShippingAddressJSON: []byte(`{"full_name":"A"}`), CreatedAt: now, UpdatedAt: now,
		}, []db.OrderItem{
			{ID: "oi-p12pap-1", OrderID: ordID, ProductID: "prod-1", SKUID: "sku-1", Quantity: 1, UnitPriceVND: 990000, EffectiveUnitPriceVND: 990000, LineTotalVND: 990000},
			{ID: "oi-p12pap-2", OrderID: ordID, ProductID: "prod-2", SKUID: "sku-2", Quantity: 1, UnitPriceVND: 10000, EffectiveUnitPriceVND: 10000, LineTotalVND: 10000},
		})
		seedExtraAddressSurchargeOnOrder(t, h, ordID, chID, p2ID, 0, 1000000, 20000, false)
		for _, st := range []orderv1.OrderStatus{
			orderv1.OrderStatus_ORDER_STATUS_PREPARING,
			orderv1.OrderStatus_ORDER_STATUS_SHIPPING,
			orderv1.OrderStatus_ORDER_STATUS_DELIVERED,
			orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED,
		} {
			if _, err := h.store.TransitionOrderStatus(context.Background(), store.SingleOrderTransitionParams{
				OrderID: ordID, TargetStatus: st, ActorID: "test", ActorRole: "system", Note: "advance", Now: now,
			}); err != nil {
				t.Fatalf("advance %v: %v", st, err)
			}
		}

		// Partial return returning oi-p12pap-1 for 1,010,000 VND (leaving 10,000 VND kept).
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12PAP", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial large return", ItemsJSON: []byte(`[{"order_item_id":"oi-p12pap-1","sku_id":"sku-1","quantity":1}]`),
			Status: "REFUNDING", GoodsReceived: true, RestockDone: true,
			RequireApprovalIfLarge: true, RefundRequestedBy: "admin-maker",
			RefundAmountVND: 1010000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 1000000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		r1Key := "order-return-refund:" + ordID
		r1Resp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 1000000, Reason: "Order return refund",
			IdempotencyKey: r1Key, RequireApprovalIfLarge: true, RequestedBy: "admin-maker", OperationTotalVnd: 1010000,
		})
		if err != nil {
			t.Fatalf("seed R1 PENDING_APPROVAL: %v", err)
		}
		r1 := r1Resp.GetRefund()
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		midRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		legs := store.ParseRefundLegs(midRR.Request.RefundLegsJSON)
		if len(legs) != 2 || legs[0].AmountVND != 1000000 || legs[1].PaymentID != p2ID || legs[1].AmountVND != 10000 {
			t.Fatalf("P1-2 partial PENDING_APPROVAL: legs = %+v, want [P1:1000000 PENDING_APPROVAL, P2:10000 \"\"]", legs)
		}
		if midRR.Request.RefundAmountVND != 1010000 {
			t.Fatalf("P1-2 partial PENDING_APPROVAL: rr.RefundAmountVND = %d, want 1010000", midRR.Request.RefundAmountVND)
		}

		// Checker approves R1 -> P2 (10k) created -> settle both -> order COMPLETED with coins_reward == 100 (on kept 10k, NOT 20k!).
		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p12pap-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 1000000, IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("approve R1: %v", err)
		}
		r2Key := r1Key + ":" + p2ID
		r2 := pm.byIdemKey[r2Key]
		if r2 == nil || r2.GetAmountVnd() != 10000 {
			t.Fatalf("P1-2 partial PENDING_APPROVAL: R2 = %+v, want 10000", r2)
		}
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pap-r1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 1000000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}
		pm.settle(r2Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p12pap-r2", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 10000, IdempotencyKey: r2Key,
		}); err != nil {
			t.Fatalf("settle R2: %v", err)
		}

		doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if doneRR.Request.Status != "REFUNDED" {
			t.Fatalf("final return status = %s, want REFUNDED", doneRR.Request.Status)
		}
		doneOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if doneOrd.Order.Status != "COMPLETED" || doneOrd.Order.RefundedVND != 1010000 {
			t.Fatalf("final order = (status=%s, refunded=%d), want (COMPLETED, 1010000)", doneOrd.Order.Status, doneOrd.Order.RefundedVND)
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
		if coinsReward != 100 {
			t.Fatalf("P1-2 partial PENDING_APPROVAL: order.completed coins_reward = %d, want 100 (based on kept 10k, not 20k)", coinsReward)
		}
	})
}
