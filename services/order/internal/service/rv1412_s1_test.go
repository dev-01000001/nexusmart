package service

import (
	"context"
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

// TestRV1412_S1_01_ExternalPendingThenFailed_NoPermanentMoneyLoss verifies S1-01 (P0):
//   - Planning a return while an external refund is PENDING / MANUAL_REVIEW / PENDING_APPROVAL
//     creates NO return legs yet; if the external refund later FAILS/REJECTS, watchdog creates the
//     full 320,000 VND leg (never permanently losing 100,000 VND).
//   - Even if a pre-existing shrunk settled leg (220,000 VND) exists when external 100,000 VND
//     FAILS, the shared refund_done invariant detects the 100,000 VND shortfall and creates a
//     top-up leg with a new idempotency key suffix (or escalates to ESCALATED if top-up cannot
//     be created) — NEVER transitioning to REFUNDED with 220,000 VND.
func TestRV1412_S1_01_ExternalPendingThenFailed_NoPermanentMoneyLoss(t *testing.T) {
	t.Run("PlanningWaitsWhileExternalPending_ThenCreatesFull320kOnFail", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-s1-01-plan-pend", "grp-s1-01-plan-pend", "pay-s1-01-plan-pend"
		retID := "rr-" + ordID

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-S1-01A", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-s1-01a", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000, Quantity: 1, LineTotalVND: 320000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-01A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		if _, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k PENDING", IdempotencyKey: "manual-s1-01a-100k",
		}); err != nil {
			t.Fatalf("seed external manual 100k: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		// MUST NOT create any shrunk 220k leg while external 100k is still PENDING.
		if leg := pm.byIdemKey["order-return-refund:"+ordID]; leg != nil {
			t.Fatalf("S1-01: must NOT create return leg while external 100k is PENDING, got %+v", leg)
		}
		rrMid, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone {
			t.Fatalf("S1-01 mid: return=(%s, done=%v), want REFUNDING/false", rrMid.Request.Status, rrMid.Request.RefundDone)
		}

		// External 100k manual refund FAILS -> watchdog creates full 320,000 VND return leg!
		pm.byIdemKey["manual-s1-01a-100k"].Status = paymentv1.RefundStatus_REFUND_STATUS_FAILED
		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns after external FAILED: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		if retRef == nil || retRef.GetAmountVnd() != 320000 {
			t.Fatalf("S1-01: after external FAILED, want full 320000 VND leg, got %+v", retRef)
		}

		pm.settle("order-return-refund:" + ordID)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-s1-01a-320k", map[string]any{
			"refund_id": retRef.GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 320000, "reason": "Order return refund", "idempotency_key": "order-return-refund:" + ordID,
			"method": "BANK_TRANSFER",
		})
		rrDone, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || ordDone.Order.RefundedVND != 320000 || ordDone.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("S1-01 done: return=%s order=(refunded=%d, pay=%s), want REFUNDED/(320000, REFUNDED)",
				rrDone.Request.Status, ordDone.Order.RefundedVND, ordDone.Order.PaymentStatus)
		}
		var refundedPayload map[string]any
		for _, ev := range collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID) {
			if ev["status"] == "REFUNDED" {
				refundedPayload = ev
			}
		}
		if refundedPayload == nil {
			t.Fatalf("missing order.return_updated(REFUNDED)")
		}
		assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 320000)
		assertJSONStringField(t, refundedPayload, "refund_method", "BANK_TRANSFER")
	})

	t.Run("PlanningWaitsWhileExternalPendingApproval_ThenCreatesFull320kOnReject", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-s1-01-plan-pa", "grp-s1-01-plan-pa", "pay-s1-01-plan-pa"
		retID := "rr-" + ordID

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-S1-01PA", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-s1-01pa", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000, Quantity: 1, LineTotalVND: 320000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-01PA", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 50000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k PENDING_APPROVAL",
			IdempotencyKey: "manual-s1-01pa-100k", RequireApprovalIfLarge: true, RequestedBy: "admin-1", OperationTotalVnd: 100000,
		})
		if err != nil || manResp.GetRefund().GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("seed external PENDING_APPROVAL: resp=%+v err=%v", manResp, err)
		}
		createCalls := 0
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			createCalls++
			return pm.handleCreateRefund(ctx, req)
		}
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if createCalls != 0 || pm.byIdemKey["order-return-refund:"+ordID] != nil {
			t.Fatalf("S1-01: must NOT call CreateRefund while external 100k is PENDING_APPROVAL, calls=%d leg=%+v",
				createCalls, pm.byIdemKey["order-return-refund:"+ordID])
		}

		// Checker rejects external manual refund -> watchdog creates full 320,000 VND return leg!
		pm.byIdemKey["manual-s1-01pa-100k"].Status = paymentv1.RefundStatus_REFUND_STATUS_REJECTED
		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns after external REJECTED: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		if retRef == nil || retRef.GetAmountVnd() != 320000 {
			t.Fatalf("S1-01: after external REJECTED, want full 320000 VND leg, got %+v", retRef)
		}
	})

	t.Run("PreExistingShrunkSettled220kLeg_External100kFails_Creates100kTopupLeg", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-s1-01-topup", "grp-s1-01-topup", "pay-s1-01-topup"
		retID := "rr-" + ordID
		fee18k := int64(18000)

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-S1-01-TOPUP", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURNED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 220000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-s1-01t", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000, Quantity: 1, LineTotalVND: 320000},
			},
		)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		// Seed pre-existing settled 220k leg and an external 100k refund that subsequently FAILED.
		leg0Resp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 220000, Reason: "Order return refund", IdempotencyKey: "order-return-refund:" + ordID,
		})
		if err != nil {
			t.Fatalf("seed 220k leg: %v", err)
		}
		pm.settle("order-return-refund:" + ordID)
		_, err = pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k", IdempotencyKey: "manual-s1-01t-100k",
		})
		if err != nil {
			t.Fatalf("seed external 100k: %v", err)
		}
		pm.byIdemKey["manual-s1-01t-100k"].Status = paymentv1.RefundStatus_REFUND_STATUS_FAILED

		legsJSON, _ := store.MarshalRefundLegs([]store.RefundLeg{{
			PaymentID:      p1ID,
			OrderID:        ordID,
			AmountVND:      220000,
			IdempotencyKey: "order-return-refund:" + ordID,
			RefundID:       leg0Resp.GetRefund().GetRefundId(),
			Status:         "DONE",
			Settled:        true,
			RefundMethod:   "BANK_TRANSFER",
		}})
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-01-TOPUP", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "REFUNDING", GoodsReceived: true,
			RestockDone: true, RefundDone: false, RefundID: leg0Resp.GetRefund().GetRefundId(),
			RefundAmountVND: 220000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER", BuyerFeeWithheldVND: &fee18k,
			RefundLegsJSON: legsJSON, CreatedAt: now, UpdatedAt: now,
		})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		// Watchdog MUST NOT mark REFUNDED with 220k; it MUST create a 100k top-up leg!
		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		rrMid, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		if rrMid.Request.Status == "REFUNDED" || rrMid.Request.RefundDone {
			t.Fatalf("S1-01 P0 BUG: finalized REFUNDED with only 220k settled (lost 100k)! rr=%+v", rrMid.Request)
		}
		legsAfter := store.ParseRefundLegs(rrMid.Request.RefundLegsJSON)
		if len(legsAfter) != 2 || legsAfter[1].AmountVND != 100000 || !strings.HasPrefix(legsAfter[1].IdempotencyKey, "order-return-refund:"+ordID+":") {
			t.Fatalf("S1-01: expected 100k top-up leg appended with new suffix, got %+v", legsAfter)
		}
		topupLeg := legsAfter[1]
		topupRef := pm.byIdemKey[topupLeg.IdempotencyKey]
		if topupRef == nil || topupRef.GetAmountVnd() != 100000 {
			t.Fatalf("S1-01: expected CreateRefund(100000) for top-up key %q, got %+v", topupLeg.IdempotencyKey, topupRef)
		}

		// Settle the 100k top-up leg -> buyer receives full 320,000 VND and return becomes REFUNDED!
		pm.settle(topupLeg.IdempotencyKey)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-s1-01t-topup-100k", map[string]any{
			"refund_id": topupRef.GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 100000, "reason": "Order return refund", "idempotency_key": topupLeg.IdempotencyKey,
			"method": "BANK_TRANSFER",
		})
		rrDone, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.RefundDone || ordDone.Order.RefundedVND != 320000 || ordDone.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("S1-01 top-up done: return=(%s, done=%v) order=(refunded=%d, pay=%s), want REFUNDED/true/(320000, REFUNDED)",
				rrDone.Request.Status, rrDone.Request.RefundDone, ordDone.Order.RefundedVND, ordDone.Order.PaymentStatus)
		}
		var refundedPayload map[string]any
		for _, ev := range collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID) {
			if ev["status"] == "REFUNDED" {
				refundedPayload = ev
			}
		}
		if refundedPayload == nil {
			t.Fatalf("missing order.return_updated(REFUNDED)")
		}
		assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 320000)
		assertJSONStringField(t, refundedPayload, "refund_method", "BANK_TRANSFER")
	})

	t.Run("PreExistingShrunkSettled220kLeg_TopupRejected_EscalatesInsteadOfRefundingShort", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-s1-01-esc", "grp-s1-01-esc", "pay-s1-01-esc"
		retID := "rr-" + ordID
		fee18k := int64(18000)

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-S1-01-ESC", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURNED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 220000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-s1-01e", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000, Quantity: 1, LineTotalVND: 320000},
			},
		)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		leg0Resp, _ := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 220000, Reason: "Order return refund", IdempotencyKey: "order-return-refund:" + ordID,
		})
		pm.settle("order-return-refund:" + ordID)

		legsJSON, _ := store.MarshalRefundLegs([]store.RefundLeg{{
			PaymentID:      p1ID,
			OrderID:        ordID,
			AmountVND:      220000,
			IdempotencyKey: "order-return-refund:" + ordID,
			RefundID:       leg0Resp.GetRefund().GetRefundId(),
			Status:         "DONE",
			Settled:        true,
		}})
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-01-ESC", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "REFUNDING", GoodsReceived: true,
			RestockDone: true, ReturnFeeRecorded: true, RefundDone: false, RefundID: leg0Resp.GetRefund().GetRefundId(),
			RefundAmountVND: 220000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER", BuyerFeeWithheldVND: &fee18k,
			RefundLegsJSON: legsJSON, CreatedAt: now, UpdatedAt: now,
		})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(_ context.Context, _ *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return nil, status.Error(codes.InvalidArgument, "payment window expired for top-up refund")
		}

		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		rrAfter, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		if rrAfter.Request.Status != "ESCALATED" || rrAfter.Request.RefundDone {
			t.Fatalf("S1-01 escalate fallback: return=(%s, done=%v), want ESCALATED/false (must NEVER refund short)",
				rrAfter.Request.Status, rrAfter.Request.RefundDone)
		}
		preservedLegs := store.ParseRefundLegs(rrAfter.Request.RefundLegsJSON)
		if len(preservedLegs) == 0 || preservedLegs[0].AmountVND != 220000 || !preservedLegs[0].Settled {
			t.Fatalf("S1-01 escalate fallback must preserve already-settled 220k leg, got %+v", preservedLegs)
		}
	})
}

// TestRV1412_S1_02_AsyncRefundSettledWhileExternalPending_DoesNotFinalizeEarly verifies S1-02 (P1):
// neither RecordPaymentRefunded (store) nor onPaymentRefundSettledForReturn may auto-flip RefundDone;
// only executeRefundingSideEffects may flip RefundDone after checking ListRefunds (covers both
// Case A async settlement with existing external PENDING and Case B partial return without buyer fee).
func TestRV1412_S1_02_AsyncRefundSettledWhileExternalPending_DoesNotFinalizeEarly(t *testing.T) {
	t.Run("CaseA_AsyncReturnLegSettlesWhileExternalPending_WaitsThenReturnsOnExternalSettle", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-s1-02-casea", "grp-s1-02-casea", "pay-s1-02-casea"
		retID := "rr-" + ordID

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-S1-02A", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		leg0Resp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 50000, Reason: "Order return refund", IdempotencyKey: "order-return-refund:" + ordID,
		})
		if err != nil {
			t.Fatalf("seed return 50k leg: %v", err)
		}
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 150000, Reason: "CSKH manual 150k PENDING", IdempotencyKey: "manual-s1-02a-150k",
		})
		if err != nil {
			t.Fatalf("seed external 150k: %v", err)
		}
		legsJSON, _ := store.MarshalRefundLegs([]store.RefundLeg{{
			PaymentID:      p1ID,
			OrderID:        ordID,
			AmountVND:      50000,
			IdempotencyKey: "order-return-refund:" + ordID,
			RefundID:       leg0Resp.GetRefund().GetRefundId(),
			Status:         "PENDING",
			Settled:        false,
		}})
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-02A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "REFUNDING", GoodsReceived: true, RestockDone: true, RefundDone: false,
			RefundID: leg0Resp.GetRefund().GetRefundId(), RefundAmountVND: 50000, ReturnFeeBearer: "SELLER",
			RefundLegsJSON: legsJSON, CreatedAt: now, UpdatedAt: now,
		})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		// Async payment.refund_settled arrives for the 50k return leg while external 150k is STILL PENDING!
		pm.settle("order-return-refund:" + ordID)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-s1-02a-ret-50k", map[string]any{
			"refund_id": leg0Resp.GetRefund().GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 50000, "reason": "Order return refund", "idempotency_key": "order-return-refund:" + ordID,
			"method": "BANK_TRANSFER",
		})

		rrMid, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone || ordMid.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("S1-02 Case A BUG: finalized early on async settle while external 150k PENDING! return=(%s, done=%v) order=%s",
				rrMid.Request.Status, rrMid.Request.RefundDone, ordMid.Order.Status)
		}
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				t.Fatalf("S1-02 Case A: must NOT emit order.completed while external 150k PENDING: %s", string(ev.PayloadJSON))
			}
		}

		// Now external 150k settles -> total 200k -> order RETURNED + ReleasePromotionShop + return REFUNDED!
		pm.settle("manual-s1-02a-150k")
		deliverPaymentRefundSettledWire(t, h.svc, "ev-s1-02a-man-150k", map[string]any{
			"refund_id": manResp.GetRefund().GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 150000, "reason": "CSKH manual 150k", "idempotency_key": "manual-s1-02a-150k",
			"method": "BANK_TRANSFER",
		})

		rrDone, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.PromoReleased || ordDone.Order.Status != "RETURNED" {
			t.Fatalf("S1-02 Case A done: return=(%s, promo=%v) order=%s, want REFUNDED/true/RETURNED",
				rrDone.Request.Status, rrDone.Request.PromoReleased, ordDone.Order.Status)
		}
		if len(h.promo.releaseShopCalls) != 1 {
			t.Fatalf("S1-02 Case A: expected 1 ReleasePromotionShop call, got %d", len(h.promo.releaseShopCalls))
		}
	})

	t.Run("CaseB_PartialReturnNoBuyerFee_Async100kLegSettlesWhileExternal100kPending", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-s1-02-caseb", "grp-s1-02-caseb", "pay-s1-02-caseb"
		retID := "rr-" + ordID

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-S1-02B", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-02B", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 100000, ReturnFeeBearer: "SELLER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		// 1. Seller confirms received (no external refund yet) -> creates 100k PENDING leg.
		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		if retRef == nil || retRef.GetAmountVnd() != 100000 {
			t.Fatalf("expected 100k return leg, got %+v", retRef)
		}

		// 2. While return 100k leg is PENDING, CSKH creates an external 100k PENDING manual refund.
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k PENDING", IdempotencyKey: "manual-s1-02b-100k",
		})
		if err != nil {
			t.Fatalf("seed external 100k: %v", err)
		}

		// 3. Return 100k leg settles asynchronously while external 100k is STILL PENDING!
		pm.settle("order-return-refund:" + ordID)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-s1-02b-ret-100k", map[string]any{
			"refund_id": retRef.GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 100000, "reason": "Order return refund", "idempotency_key": "order-return-refund:" + ordID,
			"method": "BANK_TRANSFER",
		})

		rrMid, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone || ordMid.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("S1-02 Case B BUG: finalized early while external 100k PENDING! return=(%s, done=%v) order=%s",
				rrMid.Request.Status, rrMid.Request.RefundDone, ordMid.Order.Status)
		}
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				t.Fatalf("S1-02 Case B: must NOT emit order.completed while external 100k PENDING: %s", string(ev.PayloadJSON))
			}
		}

		// 4. External 100k settles -> total 200k -> order RETURNED + ReleasePromotionShop + return REFUNDED!
		pm.settle("manual-s1-02b-100k")
		deliverPaymentRefundSettledWire(t, h.svc, "ev-s1-02b-man-100k", map[string]any{
			"refund_id": manResp.GetRefund().GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 100000, "reason": "CSKH manual 100k", "idempotency_key": "manual-s1-02b-100k",
			"method": "BANK_TRANSFER",
		})

		rrDone, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.PromoReleased || ordDone.Order.Status != "RETURNED" {
			t.Fatalf("S1-02 Case B done: return=(%s, promo=%v) order=%s, want REFUNDED/true/RETURNED",
				rrDone.Request.Status, rrDone.Request.PromoReleased, ordDone.Order.Status)
		}
		if len(h.promo.releaseShopCalls) != 1 {
			t.Fatalf("S1-02 Case B: expected 1 ReleasePromotionShop call, got %d", len(h.promo.releaseShopCalls))
		}
	})

	t.Run("CaseB_PlanningTime_NoBuyerFee_WaitsWhileExternal100kPending", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-s1-02-caseb-plan", "grp-s1-02-caseb-plan", "pay-s1-02-caseb-plan"
		retID := "rr-" + ordID

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-S1-02BP", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-02BP", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 100000, ReturnFeeBearer: "SELLER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		if _, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k PENDING", IdempotencyKey: "manual-s1-02bp-100k",
		}); err != nil {
			t.Fatalf("seed external 100k: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if leg := pm.byIdemKey["order-return-refund:"+ordID]; leg != nil {
			t.Fatalf("S1-02 Case B planning: must NOT create return leg while external 100k is PENDING, got %+v", leg)
		}
		rrMid, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone {
			t.Fatalf("S1-02 Case B planning: return=(%s, done=%v), want REFUNDING/false", rrMid.Request.Status, rrMid.Request.RefundDone)
		}
	})
}

// TestRV1412_S1_03_AbortedSurchargePendingApprovalDoesNotMarkDone verifies S1-03 (P1):
// inspectAbortedSurchargeRefunds must NOT count REFUND_STATUS_PENDING_APPROVAL as committed;
// watchdog waits without setting surcharge_refund_done=true until approved (then marks done with
// 0 duplicates) or rejected (then creates refund with :r1).
func TestRV1412_S1_03_AbortedSurchargePendingApprovalDoesNotMarkDone(t *testing.T) {
	seedAbortedSurcharge30k := func(t *testing.T, h *testHarness, ordID, grpID, chID, p2ID string, now time.Time) {
		t.Helper()
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-main-" + ordID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 1980000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-" + strings.ToUpper(ordID), CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "CONFIRMED", PaymentMethod: "VIETQR", PaymentID: "pay-main-" + ordID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 1960000, ShippingFeeVND: 20000, TotalPayableVND: 1980000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-" + ordID, OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 1960000, EffectiveUnitPriceVND: 1960000, Quantity: 1, LineTotalVND: 1960000},
			},
		)
		ctx := context.Background()
		opened, err := h.store.OpenOrderAddressChange(ctx, store.OpenAddressChangeParams{
			ID: chID, OrderID: ordID, BuyerID: "buyer-1", IdempotencyKey: "idem-" + chID, RequestHash: "h-" + chID,
			NewAddressJSON: []byte(`{"recipient_name":"B","recipient_phone":"0912345678","province_code":"01","ward_code":"00001","street_address":"1 A"}`),
			CarrierCode:    "ghn", ServiceCode: "standard",
			ExpectedOldShippingFeeVND: 20000, ExpectedOldTotalPayable: 1980000,
			NewShippingFeeVND: 50000, AppliedShippingFeeVND: 50000, NewTotalPayableVND: 2010000,
			FeeAdjusted: true, InitialState: store.AddressChangeStateAwaitingSurcharge,
			NeedsSurchargePayment: true, SurchargeAmountVND: 30000, SurchargePaymentMethod: "VIETQR",
			ClaimToken: "tok-" + chID, LeaseDuration: time.Minute, Now: now.Add(-2 * time.Minute),
		})
		if err != nil {
			t.Fatalf("OpenOrderAddressChange: %v", err)
		}
		exp := now.Add(-time.Minute)
		if _, err := h.store.SaveAddressChangeSurchargePayment(ctx, store.SaveAddressChangeSurchargeParams{
			ChangeID: opened.Change.ID, OrderID: ordID, ExpectedClaimToken: "tok-" + chID,
			SurchargePaymentID: p2ID, SurchargePaymentMethod: "VIETQR", SurchargeExpiresAt: &exp,
			ReleaseLease: false, Now: now.Add(-2 * time.Minute),
		}); err != nil {
			t.Fatalf("SaveAddressChangeSurchargePayment: %v", err)
		}
		if _, err := h.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID: opened.Change.ID, ExpectedClaimToken: "tok-" + chID, State: store.AddressChangeStateAborted,
			SurchargePaid: true, SurchargePaymentID: p2ID, AbortCode: "ORDER_CANCELLED", LastError: "aborted after paid",
			ClaimedUntil: nil, ClaimToken: "", Now: now.Add(-time.Minute),
		}); err != nil {
			t.Fatalf("AdvanceAddressChangeState ABORTED: %v", err)
		}
	}

	t.Run("PendingApprovalRejected_WatchdogRetriesWithR1AndCompletes", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 15, 3, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }
		const ordID, grpID, chID, p2ID = "ord-s1-03a", "grp-s1-03a", "ch-s1-03a", "pay-sur-s1-03a"
		surRef := store.AddressSurchargeRefPrefix + chID
		baseKey := "address-surcharge-refund:" + chID

		seedAbortedSurcharge30k(t, h, ordID, grpID, chID, p2ID, now)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_FAILED)
		pm.f11Threshold = 20000
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 30000})
		var seenKeys []string
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			seenKeys = append(seenKeys, req.GetIdempotencyKey())
			return pm.handleCreateRefund(ctx, req)
		}

		// Tick 1 (Attempts == 0): baseKey fails -> surcharge_refund_done stays false, Attempts becomes 1.
		if _, err := h.svc.ScanPendingAddressChanges(context.Background()); err != nil {
			t.Fatalf("tick 1: %v", err)
		}
		ch1, _ := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if ch1.SurchargeRefundDone {
			t.Fatalf("tick 1 must keep surcharge_refund_done=false")
		}

		// Admin creates manual 30k refund on P_sur -> enters PENDING_APPROVAL!
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 30000, Reason: "CSKH manual 30k",
			IdempotencyKey: "manual-s1-03a-30k", RequireApprovalIfLarge: true, RequestedBy: "admin-1", OperationTotalVnd: 30000,
		})
		if err != nil || manResp.GetRefund().GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("seed manual PENDING_APPROVAL: resp=%+v err=%v", manResp, err)
		}

		// Tick 2 while manual refund is PENDING_APPROVAL: MUST wait (surcharge_refund_done=false, no CreateRefund).
		pm.defaultState = paymentv1.RefundStatus_REFUND_STATUS_DONE
		h.svc.nowFn = func() time.Time { return now.Add(10 * time.Minute) }
		if _, err := h.svc.ScanPendingAddressChanges(context.Background()); err != nil {
			t.Fatalf("tick 2: %v", err)
		}
		ch2, _ := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if ch2.SurchargeRefundDone {
			t.Fatalf("S1-03 P1 BUG: marked surcharge_refund_done=true while manual refund is only PENDING_APPROVAL!")
		}
		if len(seenKeys) != 1 {
			t.Fatalf("S1-03: must NOT create duplicate refund while manual refund is PENDING_APPROVAL, calls=%v", seenKeys)
		}

		// Checker rejects manual refund -> Tick 3 creates refund with :r1 and marks surcharge_refund_done=true!
		pm.byIdemKey["manual-s1-03a-30k"].Status = paymentv1.RefundStatus_REFUND_STATUS_REJECTED
		h.svc.nowFn = func() time.Time { return now.Add(30 * time.Minute) }
		if _, err := h.svc.ScanPendingAddressChanges(context.Background()); err != nil {
			t.Fatalf("tick 3: %v", err)
		}
		ch3, _ := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if !ch3.SurchargeRefundDone {
			t.Fatalf("S1-03: expected surcharge_refund_done=true after manual rejection and :r1 refund")
		}
		if len(seenKeys) != 2 || seenKeys[0] != baseKey || seenKeys[1] != baseKey+":r1" {
			t.Fatalf("S1-03: CreateRefund keys = %v, want [%s %s]", seenKeys, baseKey, baseKey+":r1")
		}
	})

	t.Run("PendingApprovalApproved_WatchdogClosesWithoutDuplicate", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 15, 3, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }
		const ordID, grpID, chID, p2ID = "ord-s1-03b", "grp-s1-03b", "ch-s1-03b", "pay-sur-s1-03b"
		surRef := store.AddressSurchargeRefPrefix + chID

		seedAbortedSurcharge30k(t, h, ordID, grpID, chID, p2ID, now)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_FAILED)
		pm.f11Threshold = 20000
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 30000})
		createCalls := 0
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			createCalls++
			return pm.handleCreateRefund(ctx, req)
		}

		// Tick 1 fails -> Attempts=1.
		_, _ = h.svc.ScanPendingAddressChanges(context.Background())

		// Manual refund PENDING_APPROVAL -> Tick 2 waits.
		_, _ = pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 30000, Reason: "CSKH manual 30k",
			IdempotencyKey: "manual-s1-03b-30k", RequireApprovalIfLarge: true, RequestedBy: "admin-1", OperationTotalVnd: 30000,
		})
		h.svc.nowFn = func() time.Time { return now.Add(10 * time.Minute) }
		_, _ = h.svc.ScanPendingAddressChanges(context.Background())
		ch2, _ := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if ch2.SurchargeRefundDone {
			t.Fatalf("S1-03: must stay false while PENDING_APPROVAL")
		}

		// Checker approves -> PENDING -> Tick 3 marks done with 0 additional CreateRefund calls.
		pm.byIdemKey["manual-s1-03b-30k"].Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		h.svc.nowFn = func() time.Time { return now.Add(30 * time.Minute) }
		_, _ = h.svc.ScanPendingAddressChanges(context.Background())
		ch3, _ := h.store.GetOrderAddressChangeByID(context.Background(), chID)
		if !ch3.SurchargeRefundDone || createCalls != 1 {
			t.Fatalf("S1-03 approve: done=%v createCalls=%d, want true/1", ch3.SurchargeRefundDone, createCalls)
		}
	})
}

// TestRV1412_S1_04_MultiLegBuyerFee_ResetsPrefetchedCommittedBeforeLeg1 verifies S1-04 (P2):
// after leg 0 is created, prefetchedCommitted is cleared so leg i >= 1 re-reads ListRefunds
// before CreateRefund, preventing over-refund when a manual refund lands on P2 mid-loop.
func TestRV1412_S1_04_MultiLegBuyerFee_ResetsPrefetchedCommittedBeforeLeg1(t *testing.T) {
	t.Run("ConcurrentDoneManual10kOnP2_ShrinksLeg1From20kTo10k", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-s1-04a", "grp-s1-04a", "pay-p1-s1-04a", "pay-p2-s1-04a", "ch-s1-04a"
		surRef := store.AddressSurchargeRefPrefix + chID
		retID := "rr-" + ordID

		// P1 = 300k, P2 = 38k (Total = 338k), BUYER fee = 18k -> initial plan [P1: 300k, P2: 20k].
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 300000, 38000, 338000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-04A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 300000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 38000})
		injected := false
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			resp, err := pm.handleCreateRefund(ctx, req)
			// Right after leg 0 (P1: 300k) executes, CSKH settles a 10k manual refund on P2!
			if err == nil && !injected && req.GetPaymentId() == p1ID {
				injected = true
				manResp, mErr := pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
					PaymentId: p2ID, OrderId: surRef, AmountVnd: 10000, Reason: "Concurrent manual 10k", IdempotencyKey: "manual-s1-04a-10k",
				})
				if mErr != nil {
					t.Fatalf("inject manual 10k: %v", mErr)
				}
				pm.settle("manual-s1-04a-10k")
				if _, rErr := h.store.RecordPaymentRefunded(ctx, store.PaymentRefundedParams{
					EventID: "ev-s1-04a-man-10k", EventType: events.SubjectPaymentRefundSettled,
					PaymentID: p2ID, OrderID: surRef, RefundID: manResp.GetRefund().GetRefundId(),
					IdempotencyKey: "manual-s1-04a-10k", AmountVND: 10000, Reason: "Concurrent manual 10k",
				}); rErr != nil {
					t.Fatalf("record manual 10k: %v", rErr)
				}
			}
			return resp, err
		}

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		r2 := pm.byIdemKey["order-return-refund:"+ordID+":"+p2ID]
		if r2 == nil || r2.GetAmountVnd() != 10000 {
			t.Fatalf("S1-04 BUG: leg 1 on P2 = %+v, want 10000 VND (NOT 20000 VND over-refund)", r2)
		}
		totalCommitted := pm.committedOn(p1ID, ordID) + pm.committedOn(p2ID, surRef)
		if totalCommitted != 320000 {
			t.Fatalf("S1-04: total committed = %d VND, want 320000 VND (300k + 10k + 10k)", totalCommitted)
		}
	})

	t.Run("ConcurrentPendingManual10kOnP2_WaitsWithoutCreatingLeg1", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-s1-04b", "grp-s1-04b", "pay-p1-s1-04b", "pay-p2-s1-04b", "ch-s1-04b"
		surRef := store.AddressSurchargeRefPrefix + chID
		retID := "rr-" + ordID

		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 300000, 38000, 338000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-S1-04B", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 300000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 38000})
		injected := false
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			resp, err := pm.handleCreateRefund(ctx, req)
			if err == nil && !injected && req.GetPaymentId() == p1ID {
				injected = true
				_, _ = pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
					PaymentId: p2ID, OrderId: surRef, AmountVnd: 10000, Reason: "Concurrent PENDING manual 10k", IdempotencyKey: "manual-s1-04b-10k",
				})
			}
			return resp, err
		}

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if r2 := pm.byIdemKey["order-return-refund:"+ordID+":"+p2ID]; r2 != nil {
			t.Fatalf("S1-04+S1-01: leg 1 on P2 must wait while external 10k on P2 is PENDING, got %+v", r2)
		}
	})
}

// TestRV1412_S1_05_ZeroLegRefundDoneAlwaysPersistsZeroRefundAmount verifies S1-05 (P3):
// when external DONE refunds already cover the order so no legs are created for this return
// (target <= 0), marking RefundDone=true MUST save RefundAmountVND=0 so order.return_updated(REFUNDED)
// emits refund_amount_vnd=0 rather than stale pre-REFUNDING RefundAmountVND.
func TestRV1412_S1_05_ZeroLegRefundDoneAlwaysPersistsZeroRefundAmount(t *testing.T) {
	h := newTestHarness()
	now := time.Now().UTC()
	const ordID, grpID, p1ID = "ord-s1-05", "grp-s1-05", "pay-s1-05"
	retID := "rr-" + ordID

	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
			PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
			SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: ordID, OrderCode: "NM-S1-05", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
			SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
			SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
		},
		[]db.OrderItem{
			{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
		},
	)
	// Return already in REFUNDING with stale RefundAmountVND=100000 and 0 legs when external 200k settles.
	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID: retID, OrderID: ordID, OrderCode: "NM-S1-05", BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
		Status: "REFUNDING", GoodsReceived: true, RestockDone: true, RefundDone: false,
		RefundAmountVND: 100000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
	})

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
	manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
		PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "CSKH manual full 200k", IdempotencyKey: "manual-s1-05-200k",
	})
	if err != nil {
		t.Fatalf("seed manual 200k: %v", err)
	}
	pm.settle("manual-s1-05-200k")
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	deliverPaymentRefundSettledWire(t, h.svc, "ev-s1-05-man-200k", map[string]any{
		"refund_id": manResp.GetRefund().GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
		"amount_vnd": 200000, "reason": "CSKH manual full 200k", "idempotency_key": "manual-s1-05-200k",
		"method": "BANK_TRANSFER",
	})

	rrDone, _ := h.store.GetReturnRequest(context.Background(), retID, "")
	if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.RefundDone {
		t.Fatalf("S1-05: return=(%s, done=%v), want REFUNDED/true", rrDone.Request.Status, rrDone.Request.RefundDone)
	}
	if rrDone.Request.RefundAmountVND != 0 {
		t.Fatalf("S1-05 BUG: rr.RefundAmountVND = %d, want 0 when zero return legs created", rrDone.Request.RefundAmountVND)
	}
	var refundedPayload map[string]any
	for _, ev := range collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID) {
		if ev["status"] == "REFUNDED" {
			refundedPayload = ev
		}
	}
	if refundedPayload == nil {
		t.Fatalf("S1-05: missing order.return_updated(REFUNDED) event")
	}
	assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 0)
	assertJSONStringField(t, refundedPayload, "refund_method", "")
}

// TestRV1412_PRE_01_AdminReturnPassesRequestedByOnAllLegs verifies PRE-01:
// admin-decided multi-leg returns pass RequestedBy on EVERY leg (not just leg 0), while keeping
// RequireApprovalIfLarge only on leg 0, so payment's 24h F11 rolling sum includes surcharge legs.
func TestRV1412_PRE_01_AdminReturnPassesRequestedByOnAllLegs(t *testing.T) {
	t.Run("BelowF11Threshold_BothLeg0AndLeg1CarryRequestedBy", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-1", "admin", "")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-pre-01a", "grp-pre-01a", "pay-p1-pre01a", "pay-p2-pre01a", "ch-pre01a"
		surRef := store.AddressSurchargeRefPrefix + chID
		retID := "rr-" + ordID

		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 1900000, 50000, 1950000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-PRE-01A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Dispute resolved by admin", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1950000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 2000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 1900000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 50000})
		var captured []*paymentv1.CreateRefundRequest
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			captured = append(captured, req)
			return pm.handleCreateRefund(ctx, req)
		}

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve refund",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		if len(captured) != 2 {
			t.Fatalf("PRE-01: expected 2 CreateRefund calls, got %d", len(captured))
		}
		if !captured[0].GetRequireApprovalIfLarge() || captured[0].GetRequestedBy() != "admin-1" || captured[0].GetOperationTotalVnd() != 1950000 {
			t.Fatalf("PRE-01 leg 0: req=(reqApp=%v, reqBy=%q, opTotal=%d), want (true, admin-1, 1950000)",
				captured[0].GetRequireApprovalIfLarge(), captured[0].GetRequestedBy(), captured[0].GetOperationTotalVnd())
		}
		if captured[1].GetRequireApprovalIfLarge() || captured[1].GetRequestedBy() != "admin-1" || captured[1].GetOperationTotalVnd() != 0 {
			t.Fatalf("PRE-01 leg 1: req=(reqApp=%v, reqBy=%q, opTotal=%d), want (false, admin-1, 0)",
				captured[1].GetRequireApprovalIfLarge(), captured[1].GetRequestedBy(), captured[1].GetOperationTotalVnd())
		}
	})

	t.Run("AboveF11Threshold_AfterCheckerApprovesLeg0_Leg1StillCarriesRequestedBy", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-pre-01b", "grp-pre-01b", "pay-p1-pre01b", "pay-p2-pre01b", "ch-pre01b"
		surRef := store.AddressSurchargeRefPrefix + chID
		retID := "rr-" + ordID

		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 1980000, 50000, 2030000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-PRE-01B", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large dispute", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 2030000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 2000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 1980000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 50000})
		var captured []*paymentv1.CreateRefundRequest
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			captured = append(captured, req)
			return pm.handleCreateRefund(ctx, req)
		}

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve large refund",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		r1Key := "order-return-refund:" + ordID
		r1 := pm.byIdemKey[r1Key]
		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-pre01b-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 1980000,
			IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded approve: %v", err)
		}
		if len(captured) != 2 {
			t.Fatalf("PRE-01 F11: expected 2 CreateRefund calls, got %d", len(captured))
		}
		if captured[1].GetRequireApprovalIfLarge() || captured[1].GetRequestedBy() != "admin-maker" {
			t.Fatalf("PRE-01 F11 leg 1: req=(reqApp=%v, reqBy=%q), want (false, admin-maker)",
				captured[1].GetRequireApprovalIfLarge(), captured[1].GetRequestedBy())
		}
	})

	t.Run("SellerReturn_KeepsRequestedByEmptyOnAllLegs", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-pre-01c", "grp-pre-01c", "pay-p1-pre01c", "pay-p2-pre01c", "ch-pre01c"
		surRef := store.AddressSurchargeRefPrefix + chID
		retID := "rr-" + ordID

		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 15000, 215000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-PRE-01C", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Seller confirmed", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 215000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 15000})
		var captured []*paymentv1.CreateRefundRequest
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			captured = append(captured, req)
			return pm.handleCreateRefund(ctx, req)
		}

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if len(captured) != 2 {
			t.Fatalf("expected 2 CreateRefund calls, got %d", len(captured))
		}
		for i, req := range captured {
			if req.GetRequestedBy() != "" || req.GetRequireApprovalIfLarge() {
				t.Fatalf("seller return leg %d must have empty RequestedBy and RequireApprovalIfLarge=false, got (%q, %v)",
					i, req.GetRequestedBy(), req.GetRequireApprovalIfLarge())
			}
		}
	})
}
