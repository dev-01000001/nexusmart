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
)

func seedDeliveredVietQROrderForQA4(t *testing.T, h *testHarness, idemKey, salesChannel, storefrontShopID string) *orderv1.Order {
	t.Helper()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	co, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey:   idemKey,
		AddressId:        "addr-buyer-1",
		Items:            []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 2}},
		PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		SalesChannel:     salesChannel,
		StorefrontShopId: storefrontShopID,
	})
	if err != nil {
		t.Fatalf("CreateCheckout(%s): %v", idemKey, err)
	}
	ord := co.Orders[0]
	if err := h.svc.HandlePaymentSucceeded(context.Background(), "ev-pay-"+idemKey, events.PaymentSucceededPayload{
		PaymentID:    co.PaymentId,
		OrderGroupID: co.CheckoutGroupId,
		OrderID:      ord.Id,
		AmountVND:    ord.TotalPayableVnd,
	}); err != nil {
		t.Fatalf("HandlePaymentSucceeded: %v", err)
	}
	shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{OrderId: ord.Id, ShopId: "shop-1"})
	if err != nil {
		t.Fatalf("SellerShipOrder: %v", err)
	}
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-ship-del-"+idemKey, events.ShipmentUpdatedPayload{
		OrderID: ord.Id, Status: "delivered", TrackingCode: shipResp.GetTrackingCode(), Direction: "FORWARD",
	}); err != nil {
		t.Fatalf("HandleShipmentUpdated(delivered): %v", err)
	}
	if ord.PaymentId == "" {
		ord.PaymentId = co.PaymentId
	}
	return ord
}

func TestQAOrder4_06_PendingVietQRRefundStaysRefundingUntilSettled(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	t.Run("VietQR pending refund holds return in REFUNDING with 0 refunded_vnd until payment.refund_settled arrives", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-06-vietqr-pending", SalesChannelStorefront, "shop-1")

		const pendingRefundID = "1be3dc87-04c1-4a5b-9911-000000000001"
		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       pendingRefundID,
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		retReq, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.Id,
			Reason:  "Sản phẩm móp méo",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}

		resp, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retReq.ReturnRequestId,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_REFUND,
		})
		if err != nil {
			t.Fatalf("RespondReturn(ACCEPT_REFUND): %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("pending VietQR refund must keep return in REFUNDING (not REFUNDED), got %v", resp.GetReturnRequest().GetStatus())
		}

		ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ord.Id)
		if ordMid.Order.RefundedVND != 0 || ordMid.Order.PaymentStatus == "REFUNDED" {
			t.Fatalf("pending VietQR refund must NOT add refunded_vnd or mark payment REFUNDED: refunded=%d payStatus=%q",
				ordMid.Order.RefundedVND, ordMid.Order.PaymentStatus)
		}
		if len(h.promo.releaseShopCalls) != 0 {
			t.Fatalf("pending VietQR refund must not release promotions early, got %d calls", len(h.promo.releaseShopCalls))
		}

		// payment.refunded with status="pending" (emitted at accrual time) must NOT add refunded_vnd or advance return.
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-accrual-pending-1", events.PaymentRefundedPayload{
			RefundID:       pendingRefundID,
			PaymentID:      ord.PaymentId,
			OrderID:        ord.Id,
			AmountVND:      ord.TotalPayableVnd,
			Reason:         "Order return refund",
			Status:         "pending",
			IdempotencyKey: "order-return-refund:" + ord.Id,
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded(pending): %v", err)
		}
		ordAfterPendingEvt, _ := h.store.GetOrderWithDetails(context.Background(), ord.Id)
		if ordAfterPendingEvt.Order.RefundedVND != 0 || ordAfterPendingEvt.Order.PaymentStatus == "REFUNDED" {
			t.Fatalf("payment.refunded(status=pending) must NOT add refunded_vnd: refunded=%d payStatus=%q",
				ordAfterPendingEvt.Order.RefundedVND, ordAfterPendingEvt.Order.PaymentStatus)
		}
		rrAfterPendingEvt, _ := h.store.GetReturnRequest(context.Background(), retReq.ReturnRequestId, "")
		if rrAfterPendingEvt.Request.Status != "REFUNDING" || rrAfterPendingEvt.Request.RefundDone {
			t.Fatalf("payment.refunded(status=pending) must keep return REFUNDING/refund_done=false, got status=%s done=%v",
				rrAfterPendingEvt.Request.Status, rrAfterPendingEvt.Request.RefundDone)
		}

		// Watchdog ScanRefundingReturns must skip pending-settlement rows (refund_id != "" && refund_done == false).
		for i := 0; i < 3; i++ {
			handled, wErr := h.svc.ScanRefundingReturns(context.Background())
			if wErr != nil || handled != 0 {
				t.Fatalf("ScanRefundingReturns #%d = (%d, %v), want (0, nil) while waiting for settlement", i, handled, wErr)
			}
		}
		if len(h.payment.refundCalls) != 1 {
			t.Fatalf("watchdog must not re-call CreateRefund while awaiting settlement, calls=%d", len(h.payment.refundCalls))
		}

		// Admin settles VietQR refund -> payment.refund_settled arrives -> order adds refunded_vnd & transitions REFUNDED once!
		settlePayload := events.PaymentRefundedPayload{
			RefundID:       pendingRefundID,
			PaymentID:      ord.PaymentId,
			OrderID:        ord.Id,
			AmountVND:      ord.TotalPayableVnd,
			Reason:         "Order return refund",
			IdempotencyKey: "order-return-refund:" + ord.Id,
		}
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settled-1", settlePayload); err != nil {
			t.Fatalf("HandlePaymentRefundSettled: %v", err)
		}

		ordFinal, _ := h.store.GetOrderWithDetails(context.Background(), ord.Id)
		if ordFinal.Order.RefundedVND != ord.TotalPayableVnd || ordFinal.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("after payment.refund_settled: refunded=%d want=%d payStatus=%q want=REFUNDED",
				ordFinal.Order.RefundedVND, ord.TotalPayableVnd, ordFinal.Order.PaymentStatus)
		}
		rrFinal, _ := h.store.GetReturnRequest(context.Background(), retReq.ReturnRequestId, "")
		if rrFinal.Request.Status != "REFUNDED" || !rrFinal.Request.RefundDone {
			t.Fatalf("after payment.refund_settled: return status=%s refund_done=%v, want REFUNDED/true",
				rrFinal.Request.Status, rrFinal.Request.RefundDone)
		}
		if len(h.promo.releaseShopCalls) != 1 {
			t.Fatalf("expected exactly 1 ReleasePromotionShop after settlement, got %d", len(h.promo.releaseShopCalls))
		}

		// Duplicate delivery with same event_id must be completely idempotent.
		outboxCountBefore := len(h.store.OutboxEvents())
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settled-1", settlePayload); err != nil {
			t.Fatalf("duplicate HandlePaymentRefundSettled: %v", err)
		}
		ordDup, _ := h.store.GetOrderWithDetails(context.Background(), ord.Id)
		if ordDup.Order.RefundedVND != ord.TotalPayableVnd || len(h.promo.releaseShopCalls) != 1 || len(h.store.OutboxEvents()) != outboxCountBefore {
			t.Fatalf("duplicate payment.refund_settled mutated state: refunded=%d promoCalls=%d outbox=%d (before=%d)",
				ordDup.Order.RefundedVND, len(h.promo.releaseShopCalls), len(h.store.OutboxEvents()), outboxCountBefore)
		}
	})

	t.Run("Sync completed refund (REFUND_STATUS_DONE) transitions directly to REFUNDED", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-06-sync-done", SalesChannelStorefront, "shop-1")
		retReq, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{OrderId: ord.Id, Reason: "Lỗi sản phẩm"})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		// Default mockPaymentClient returns REFUND_STATUS_DONE (like synchronous ZaloPay refund).
		resp, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retReq.ReturnRequestId,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_REFUND,
		})
		if err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("sync REFUND_STATUS_DONE must transition straight to REFUNDED, got %v", resp.GetReturnRequest().GetStatus())
		}
	})

	t.Run("Already-skewed legacy order converges safely on payment.refund_settled without double-counting", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		const ordID = "ord-skewed-legacy"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: "grp-skewed", BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-skewed", PaymentStatus: "REFUNDED", TotalPayableVND: 489000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-20261202-EA6F8376", CheckoutGroupID: "grp-skewed",
				BuyerID: "buyer-1", ShopID: "shop-1", Status: "RETURNED", PaymentMethod: "VIETQR",
				PaymentID: "pay-skewed", PaymentStatus: "REFUNDED", SubtotalVND: 489000,
				TotalPayableVND: 489000, RefundedVND: 489000, SalesChannel: SalesChannelStorefront,
				StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			nil,
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-skewed", OrderID: ordID, OrderCode: "NM-20261202-EA6F8376",
			BuyerID: "buyer-1", ShopID: "shop-1", Status: "REFUNDED",
			RefundDone: true, RefundAmountVND: 489000, RefundID: "1be3dc87-old",
			CreatedAt: now, UpdatedAt: now,
		})

		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settle-skewed", events.PaymentRefundedPayload{
			RefundID: "1be3dc87-old", PaymentID: "pay-skewed", OrderID: ordID,
			AmountVND: 489000, Reason: "Order return refund", IdempotencyKey: "order-return-refund:" + ordID,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled on skewed order: %v", err)
		}
		agg, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if agg.Order.RefundedVND != 489000 {
			t.Fatalf("skewed order double-counted refunded_vnd: got %d want 489000", agg.Order.RefundedVND)
		}
	})

	t.Run("Late-payment refund_settled never mutates order_db refunded_vnd", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-06-late", SalesChannelStorefront, "shop-1")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-late-settle", events.PaymentRefundedPayload{
			RefundID: "ref-late-1", PaymentID: ord.PaymentId, OrderID: ord.Id,
			AmountVND: ord.TotalPayableVnd, IsLatePayment: true,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled(is_late_payment): %v", err)
		}
		agg, _ := h.store.GetOrderWithDetails(context.Background(), ord.Id)
		if agg.Order.RefundedVND != 0 {
			t.Fatalf("late payment refund_settled must not mutate refunded_vnd, got %d", agg.Order.RefundedVND)
		}
	})

	t.Run("Reconciliation refund_settled (affects_escrow=false) never mutates refunded_vnd, payment_status, or rewards", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "run11-01-recon", SalesChannelMarketplace, "")
		if _, err := h.svc.BuyerConfirmReceived(buyerCtx, &orderv1.BuyerConfirmReceivedRequest{OrderId: ord.Id}); err != nil {
			t.Fatalf("BuyerConfirmReceived: %v", err)
		}

		affectsFalse := false
		// Both group-level order_id (checkout_group_id, as reconciliation_overpayment emits) and
		// direct sub-order order_id must be ignored financially while still marking event_id processed.
		for _, tc := range []struct {
			eventID string
			orderID string
		}{
			{eventID: "ev-recon-group-1", orderID: ord.CheckoutGroupId},
			{eventID: "ev-recon-sub-1", orderID: ord.Id},
		} {
			if err := h.svc.HandlePaymentRefundSettled(context.Background(), tc.eventID, events.PaymentRefundedPayload{
				RefundID:       "ref-recon-" + tc.eventID,
				PaymentID:      ord.PaymentId,
				OrderID:        tc.orderID,
				AmountVND:      ord.TotalPayableVnd,
				Reason:         "reconciliation_overpayment",
				IsLatePayment:  false,
				AffectsEscrow:  &affectsFalse,
				IdempotencyKey: "recon-overpay:" + tc.eventID,
			}); err != nil {
				t.Fatalf("HandlePaymentRefundSettled(%s): %v", tc.eventID, err)
			}
		}

		agg, _ := h.store.GetOrderWithDetails(context.Background(), ord.Id)
		if agg.Order.RefundedVND != 0 {
			t.Fatalf("affects_escrow=false mutated refunded_vnd = %d, want 0", agg.Order.RefundedVND)
		}
		if agg.Order.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("affects_escrow=false mutated payment_status = %q, want SUCCEEDED", agg.Order.PaymentStatus)
		}
		if len(h.promo.releaseShopCalls) != 0 {
			t.Fatalf("affects_escrow=false must not claw back reward coins, got %d calls", len(h.promo.releaseShopCalls))
		}

		// Explicit affects_escrow=true (and nil legacy event) still accumulates refunded_vnd normally.
		affectsTrue := true
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-real-escrow-1", events.PaymentRefundedPayload{
			RefundID:      "ref-real-1",
			PaymentID:     ord.PaymentId,
			OrderID:       ord.Id,
			AmountVND:     ord.TotalPayableVnd,
			Reason:        "Order refund",
			AffectsEscrow: &affectsTrue,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled(affects_escrow=true): %v", err)
		}
		aggAfter, _ := h.store.GetOrderWithDetails(context.Background(), ord.Id)
		if aggAfter.Order.RefundedVND != ord.TotalPayableVnd || aggAfter.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("affects_escrow=true: refunded=%d payStatus=%q, want %d/REFUNDED",
				aggAfter.Order.RefundedVND, aggAfter.Order.PaymentStatus, ord.TotalPayableVnd)
		}
	})
}

func TestQAOrder4_07_RefundOnlyFlagAndNotes(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	t.Run("Seller ACCEPT_REFUND emits refund_only=true on order.returned and order.return_updated", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-07-seller", SalesChannelStorefront, "shop-1")
		retReq, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{OrderId: ord.Id, Reason: "Thiếu phụ kiện"})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retReq.ReturnRequestId,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_REFUND,
		}); err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}

		var sawReturned, sawRefunding, sawRefunded bool
		for _, ev := range h.store.OutboxEvents() {
			switch ev.EventType {
			case events.SubjectOrderReturned:
				var p events.OrderReturnedPayload
				_ = json.Unmarshal(ev.PayloadJSON, &p)
				if p.OrderID == ord.Id {
					sawReturned = true
					if !p.RefundOnly {
						t.Errorf("order.returned for ACCEPT_REFUND must have refund_only=true")
					}
				}
			case events.SubjectOrderReturnUpdated:
				var p events.OrderReturnUpdatedPayload
				_ = json.Unmarshal(ev.PayloadJSON, &p)
				if p.OrderID == ord.Id && p.Status == "REFUNDING" {
					sawRefunding = true
					if !p.RefundOnly {
						t.Errorf("order.return_updated(REFUNDING) for ACCEPT_REFUND must have refund_only=true")
					}
				}
				if p.OrderID == ord.Id && p.Status == "REFUNDED" {
					sawRefunded = true
					if !p.RefundOnly {
						t.Errorf("order.return_updated(REFUNDED) for ACCEPT_REFUND must have refund_only=true")
					}
				}
			}
		}
		if !sawReturned || !sawRefunding || !sawRefunded {
			t.Fatalf("missing expected outbox events: returned=%v refunding=%v refunded=%v", sawReturned, sawRefunding, sawRefunded)
		}
	})

	t.Run("Admin REFUND without return shipment uses refund-only note and refund_only=true", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-07-admin", SalesChannelStorefront, "shop-1")
		retReq, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{OrderId: ord.Id, Reason: "Hàng lỗi"})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retReq.ReturnRequestId,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
			Note:            "Shop từ chối",
		}); err != nil {
			t.Fatalf("RespondReturn(REJECT): %v", err)
		}
		if _, err := h.svc.EscalateReturn(buyerCtx, &orderv1.EscalateReturnRequest{
			ReturnRequestId: retReq.ReturnRequestId,
			Reason:          "Khiếu nại quản trị",
		}); err != nil {
			t.Fatalf("EscalateReturn: %v", err)
		}
		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retReq.ReturnRequestId,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
		}); err != nil {
			t.Fatalf("AdminResolveReturn(REFUND): %v", err)
		}

		var gotReturned *events.OrderReturnedPayload
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderReturned {
				var p events.OrderReturnedPayload
				_ = json.Unmarshal(ev.PayloadJSON, &p)
				if p.OrderID == ord.Id {
					cp := p
					gotReturned = &cp
				}
			}
		}
		if gotReturned == nil || !gotReturned.RefundOnly {
			t.Fatalf("admin REFUND without return shipment must emit order.returned with refund_only=true, got %+v", gotReturned)
		}
		if !strings.Contains(gotReturned.Reason, "without return shipment") {
			t.Errorf("admin refund-only reason = %q, want to contain 'without return shipment'", gotReturned.Reason)
		}
	})

	t.Run("Physical return (goods_received=true) emits refund_only=false", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-07-phys", SalesChannelStorefront, "shop-1")
		retReq, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{OrderId: ord.Id, Reason: "Đổi ý"})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retReq.ReturnRequestId,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		}); err != nil {
			t.Fatalf("RespondReturn(ACCEPT_RETURN): %v", err)
		}
		rrAfterAccept, _ := h.store.GetReturnRequest(context.Background(), retReq.ReturnRequestId, "")
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-ret-deliv", events.ShipmentUpdatedPayload{
			OrderID: ord.Id, TrackingCode: rrAfterAccept.Request.ReturnTrackingCode, Status: "delivered", Direction: "RETURN",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated(RETURN delivered): %v", err)
		}
		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: retReq.ReturnRequestId,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		var sawReturned bool
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderReturned {
				var p events.OrderReturnedPayload
				_ = json.Unmarshal(ev.PayloadJSON, &p)
				if p.OrderID == ord.Id {
					sawReturned = true
					if p.RefundOnly {
						t.Errorf("physical return with goods_received=true must have refund_only=false")
					}
				}
			}
		}
		if !sawReturned {
			t.Fatalf("expected order.returned outbox event for physical return %s", ord.Id)
		}
	})
}

func TestQAOrder4_05_StorefrontOrderEarnsZeroRewardCoins(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	t.Run("STOREFRONT order emits order.completed with coins_reward=0", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-05-sf", SalesChannelStorefront, "shop-1")
		if _, err := h.svc.BuyerConfirmReceived(buyerCtx, &orderv1.BuyerConfirmReceivedRequest{OrderId: ord.Id}); err != nil {
			t.Fatalf("BuyerConfirmReceived(STOREFRONT): %v", err)
		}

		var found bool
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType != events.SubjectOrderCompleted {
				continue
			}
			var p events.OrderCompletedPayload
			if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal order.completed: %v", err)
			}
			if p.OrderID == ord.Id {
				found = true
				if p.CoinsReward != 0 {
					t.Fatalf("STOREFRONT order.completed coins_reward = %d, want 0", p.CoinsReward)
				}
			}
		}
		if !found {
			t.Fatalf("expected order.completed outbox event for STOREFRONT order %s", ord.Id)
		}
	})

	t.Run("MARKETPLACE order preserves coins_reward > 0", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "qa4-05-mp", SalesChannelMarketplace, "")
		if _, err := h.svc.BuyerConfirmReceived(buyerCtx, &orderv1.BuyerConfirmReceivedRequest{OrderId: ord.Id}); err != nil {
			t.Fatalf("BuyerConfirmReceived(MARKETPLACE): %v", err)
		}

		var found bool
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType != events.SubjectOrderCompleted {
				continue
			}
			var p events.OrderCompletedPayload
			if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal order.completed: %v", err)
			}
			if p.OrderID == ord.Id {
				found = true
				if p.CoinsReward <= 0 {
					t.Fatalf("MARKETPLACE order.completed coins_reward = %d, want > 0", p.CoinsReward)
				}
			}
		}
		if !found {
			t.Fatalf("expected order.completed outbox event for MARKETPLACE order %s", ord.Id)
		}
	})

	// Direct unit check on ComputeOrderRewardCoins for both channels (including legacy empty channel).
	sfOrd := db.Order{TotalPayableVND: 625500, SubtotalVND: 625500, SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1"}
	if got := ComputeOrderRewardCoins(sfOrd, 100); got != 0 {
		t.Fatalf("ComputeOrderRewardCoins(STOREFRONT) = %d, want 0", got)
	}
	mpOrd := db.Order{TotalPayableVND: 625500, SubtotalVND: 625500, SalesChannel: SalesChannelMarketplace}
	if got := ComputeOrderRewardCoins(mpOrd, 100); got != 6255 {
		t.Fatalf("ComputeOrderRewardCoins(MARKETPLACE) = %d, want 6255", got)
	}
}

func TestManager12_CreatePaymentForwardsOrderCode(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	h := newTestHarness()

	co, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey:   "m12-checkout-oc",
		AddressId:        "addr-buyer-1",
		Items:            []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		SalesChannel:     SalesChannelStorefront,
		StorefrontShopId: "shop-1",
	})
	if err != nil {
		t.Fatalf("CreateCheckout: %v", err)
	}
	ord := co.GetOrders()[0]
	if ord.GetOrderCode() == "" {
		t.Fatalf("expected non-empty order_code on checkout order")
	}
	if len(h.payment.createCalls) != 1 || len(h.payment.createCalls[0].GetShopAllocations()) != 1 {
		t.Fatalf("expected 1 CreatePayment call with 1 allocation, got %+v", h.payment.createCalls)
	}
	if got := h.payment.createCalls[0].GetShopAllocations()[0].GetOrderCode(); got != ord.GetOrderCode() {
		t.Fatalf("CreatePayment ShopAllocation.OrderCode = %q, want %q", got, ord.GetOrderCode())
	}

	// RetryPayment superseding payment must also forward ord.OrderCode on every ShopAllocation.
	if _, err := h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
		PaymentId:      co.GetPaymentId(),
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		IdempotencyKey: "m12-retry-oc",
	}); err != nil {
		t.Fatalf("RetryPayment: %v", err)
	}
	if len(h.payment.createCalls) != 2 || len(h.payment.createCalls[1].GetShopAllocations()) != 1 {
		t.Fatalf("expected 2 CreatePayment calls after retry, got %d", len(h.payment.createCalls))
	}
	if got := h.payment.createCalls[1].GetShopAllocations()[0].GetOrderCode(); got != ord.GetOrderCode() {
		t.Fatalf("RetryPayment CreatePayment ShopAllocation.OrderCode = %q, want %q", got, ord.GetOrderCode())
	}
}
