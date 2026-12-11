package service

import (
	"context"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestR7_SHIP08_BuyerBearerNonRefundSendsPlatformAndPreservesStoredBearer(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	t.Run("AdminReject_BuyerBearer_GoodsReceived_SendsPlatformAndWatchdogMatches", func(t *testing.T) {
		h := newTestHarness()
		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r7-reject-buyer", SalesChannelStorefront, "shop-1")

		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Không vừa ý",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		acc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		})
		if err != nil {
			t.Fatalf("RespondReturn(ACCEPT_RETURN): %v", err)
		}
		if acc.GetReturnRequest().GetReturnFeeVnd() != 25000 {
			t.Fatalf("return_fee_vnd = %d, want 25000", acc.GetReturnRequest().GetReturnFeeVnd())
		}
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-r7-rej-deliv", events.ShipmentUpdatedPayload{
			OrderID:         ord.GetId(),
			Direction:       "RETURN",
			ReturnRequestID: retID,
			TrackingCode:    acc.GetReturnRequest().GetReturnTrackingCode(),
			Status:          "delivered",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated(delivered): %v", err)
		}
		if _, err := h.svc.DisputeReturnGoods(sellerCtx, &orderv1.DisputeReturnGoodsRequest{
			ReturnRequestId: retID,
			Reason:          "Hàng trả bị hư hại do người mua",
		}); err != nil {
			t.Fatalf("DisputeReturnGoods: %v", err)
		}

		// Inject a transient RecordReturnShippingFee failure first so we exercise BOTH the immediate
		// call AND the watchdog retry path (ScanPendingReturnShippingFees).
		h.payment.recordReturnFeeErr = status.Error(codes.Unavailable, "payment temporarily down")
		res, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REJECT,
			ReturnFeeBearer: "BUYER",
			Note:            "Bác khiếu nại; người mua chịu phí vận chuyển hoàn",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn(REJECT, BUYER): %v", err)
		}
		rr := res.GetReturnRequest()
		if rr.GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_CLOSED {
			t.Fatalf("status = %v, want CLOSED", rr.GetStatus())
		}
		if rr.GetReturnFeeBearer() != "BUYER" || rr.GetReturnFeeVnd() != 25000 {
			t.Fatalf("stored fee metadata = (%q, %d), want (BUYER, 25000)", rr.GetReturnFeeBearer(), rr.GetReturnFeeVnd())
		}
		if len(h.payment.refundCalls) != 0 {
			t.Fatalf("expected 0 CreateRefund calls on REJECT, got %d", len(h.payment.refundCalls))
		}
		if len(h.payment.recordReturnFeeCalls) == 0 {
			t.Fatalf("expected immediate RecordReturnShippingFee attempt")
		}
		for i, c := range h.payment.recordReturnFeeCalls {
			if c.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_PLATFORM {
				t.Fatalf("immediate attempt %d bearer = %v, want PLATFORM", i, c.GetBearer())
			}
		}

		// Watchdog retry after payment recovers MUST also send PLATFORM and mark recorded.
		h.payment.recordReturnFeeErr = nil
		h.payment.recordReturnFeeCalls = nil
		handled, err := h.svc.ScanPendingReturnShippingFees(context.Background())
		if err != nil || handled != 1 {
			t.Fatalf("ScanPendingReturnShippingFees = (%d, %v), want (1, nil)", handled, err)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("watchdog RecordReturnShippingFee calls = %d, want 1", len(h.payment.recordReturnFeeCalls))
		}
		call := h.payment.recordReturnFeeCalls[0]
		if call.GetReturnId() != retID || call.GetFeeVnd() != 25000 ||
			call.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_PLATFORM {
			t.Fatalf("watchdog call = %+v, want (ret=%s, fee=25000, bearer=PLATFORM)", call, retID)
		}

		// Stored return_fee_bearer on the return request MUST still be BUYER for audit.
		got, err := h.svc.GetReturnRequest(adminCtx, &orderv1.GetReturnRequestRequest{ReturnRequestId: retID})
		if err != nil {
			t.Fatalf("GetReturnRequest: %v", err)
		}
		if got.GetReturnRequest().GetReturnFeeBearer() != "BUYER" {
			t.Fatalf("stored return_fee_bearer after watchdog = %q, want BUYER", got.GetReturnRequest().GetReturnFeeBearer())
		}
	})

	t.Run("AdminExchange_BuyerBearer_AfterReturnShipment_SendsPlatform", func(t *testing.T) {
		h := newTestHarness()
		h.product.skus["sku-1-alt"] = &productv1.SKU{
			Id:             "sku-1-alt",
			ProductId:      "prod-1",
			ShopId:         "shop-1",
			ProductName:    "Mechanical Keyboard",
			Name:           "Linear Switch",
			PriceVnd:       1000000,
			AvailableStock: 10,
			IsActive:       true,
			WeightGrams:    600,
		}

		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r7-exch-buyer", SalesChannelStorefront, "shop-1")
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:       ord.GetId(),
			Reason:        "Muốn đổi sang bản khác",
			ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId: "sku-1-alt",
		})
		if err != nil {
			t.Fatalf("RequestReturn(EXCHANGE): %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		// Seller rejects -> buyer escalates -> admin picks RETURN_AND_REFUND+BUYER -> goods received -> seller disputes -> admin switches to EXCHANGE+BUYER.
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
			Note:            "Không lỗi sản phẩm",
		}); err != nil {
			t.Fatalf("RespondReturn(REJECT): %v", err)
		}
		if _, err := h.svc.EscalateReturn(buyerCtx, &orderv1.EscalateReturnRequest{
			ReturnRequestId: retID,
			Reason:          "Đề nghị hỗ trợ gửi trả đổi mẫu",
		}); err != nil {
			t.Fatalf("EscalateReturn: %v", err)
		}
		retAndRef, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_RETURN_AND_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Cho phép gửi trả, người mua chịu phí",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn(RETURN_AND_REFUND, BUYER): %v", err)
		}
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-r7-exch-deliv", events.ShipmentUpdatedPayload{
			OrderID:         ord.GetId(),
			Direction:       "RETURN",
			ReturnRequestID: retID,
			TrackingCode:    retAndRef.GetReturnRequest().GetReturnTrackingCode(),
			Status:          "delivered",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated(delivered): %v", err)
		}
		if _, err := h.svc.DisputeReturnGoods(sellerCtx, &orderv1.DisputeReturnGoodsRequest{
			ReturnRequestId: retID,
			Reason:          "Đề nghị đổi thay vì hoàn tiền",
		}); err != nil {
			t.Fatalf("DisputeReturnGoods: %v", err)
		}

		res, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_EXCHANGE,
			ExchangeSkuId:   "sku-1-alt",
			ReturnFeeBearer: "BUYER",
			Note:            "Chuyển sang đổi hàng 0 đồng",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn(EXCHANGE, BUYER): %v", err)
		}
		rr := res.GetReturnRequest()
		if rr.GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED || rr.GetReplacementOrderId() == "" {
			t.Fatalf("expected EXCHANGED with replacement order, got %+v", rr)
		}
		if rr.GetReturnFeeBearer() != "BUYER" || rr.GetReturnFeeVnd() != 25000 {
			t.Fatalf("stored fee metadata = (%q, %d), want (BUYER, 25000)", rr.GetReturnFeeBearer(), rr.GetReturnFeeVnd())
		}
		if len(h.payment.refundCalls) != 0 {
			t.Fatalf("expected 0 CreateRefund calls on EXCHANGE, got %d", len(h.payment.refundCalls))
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("expected 1 RecordReturnShippingFee call, got %d", len(h.payment.recordReturnFeeCalls))
		}
		feeCall := h.payment.recordReturnFeeCalls[0]
		if feeCall.GetReturnId() != retID || feeCall.GetFeeVnd() != 25000 ||
			feeCall.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_PLATFORM {
			t.Fatalf("EXCHANGE+BUYER RecordReturnShippingFee = %+v, want PLATFORM", feeCall)
		}
	})

	t.Run("Refunded_BuyerBearer_StillSendsBuyer_Regression", func(t *testing.T) {
		h := newTestHarness()
		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r7-refund-buyer", SalesChannelStorefront, "shop-1")
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Không vừa",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		acc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		})
		if err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-r7-ref-deliv", events.ShipmentUpdatedPayload{
			OrderID:         ord.GetId(),
			Direction:       "RETURN",
			ReturnRequestID: retID,
			TrackingCode:    acc.GetReturnRequest().GetReturnTrackingCode(),
			Status:          "delivered",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated(delivered): %v", err)
		}
		if _, err := h.svc.DisputeReturnGoods(sellerCtx, &orderv1.DisputeReturnGoodsRequest{
			ReturnRequestId: retID,
			Reason:          "Khách chọn nhầm size",
		}); err != nil {
			t.Fatalf("DisputeReturnGoods: %v", err)
		}
		res, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Hoàn tiền trừ phí vận chuyển hoàn",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn(REFUND, BUYER): %v", err)
		}
		if res.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("status = %v, want REFUNDED", res.GetReturnRequest().GetStatus())
		}
		if len(h.payment.recordReturnFeeCalls) != 1 ||
			h.payment.recordReturnFeeCalls[0].GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER {
			t.Fatalf("REFUNDED+BUYER RecordReturnShippingFee = %+v, want BUYER", h.payment.recordReturnFeeCalls)
		}
	})
}

func TestR7_SHIP08_CancelledPrePickupReturnShipmentZeroesFeeAndSkipsPayment(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	t.Run("AwaitingShipmentExpired_CancelSucceeds_ZeroesFeeAndSkipsPaymentAndWatchdog", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r7-exp-cancel", SalesChannelStorefront, "shop-1")
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Không vừa",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		acc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		})
		if err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}
		if acc.GetReturnRequest().GetReturnFeeVnd() != 25000 || acc.GetReturnRequest().GetReturnTrackingCode() == "" {
			t.Fatalf("expected non-zero fee & tracking on AWAITING_SHIPMENT, got %+v", acc.GetReturnRequest())
		}

		// Buyer misses 5-day return shipping deadline -> watchdog cancels pre-pickup shipment and closes return.
		now = now.Add(5*24*time.Hour + time.Minute)
		n, err := h.svc.ScanReturnDeadlines(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("ScanReturnDeadlines = (%d, %v), want (1, nil)", n, err)
		}

		got, err := h.svc.GetReturnRequest(buyerCtx, &orderv1.GetReturnRequestRequest{ReturnRequestId: retID})
		if err != nil {
			t.Fatalf("GetReturnRequest: %v", err)
		}
		if got.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_CLOSED {
			t.Fatalf("status = %v, want CLOSED", got.GetReturnRequest().GetStatus())
		}
		if got.GetReturnRequest().GetReturnFeeVnd() != 0 {
			t.Fatalf("return_fee_vnd after pre-pickup cancel = %d, want 0", got.GetReturnRequest().GetReturnFeeVnd())
		}
		if len(h.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("expected 0 RecordReturnShippingFee calls after pre-pickup cancel, got %+v", h.payment.recordReturnFeeCalls)
		}

		// Watchdog ScanPendingReturnShippingFees must also find nothing.
		feeHandled, err := h.svc.ScanPendingReturnShippingFees(context.Background())
		if err != nil || feeHandled != 0 || len(h.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("watchdog after pre-pickup cancel = (handled=%d, err=%v, calls=%d), want (0, nil, 0)",
				feeHandled, err, len(h.payment.recordReturnFeeCalls))
		}
	})

	t.Run("AdminReject_LiveUnpickedShipment_CancelSucceeds_ZeroesFeeAndSkipsPayment", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r7-adm-cancel", SalesChannelStorefront, "shop-1")
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Lỗi kỹ thuật",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		}); err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}
		// Move to ESCALATED while live unpicked shipment exists (not GoodsReceived, not terminal).
		if _, err := h.store.TransitionReturnRequest(context.Background(), store.ReturnTransitionParams{
			ReturnRequestID: retID,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
			ActorID:         "system",
			ActorRole:       "system",
			Note:            "escalated with live unpicked return shipment",
			Now:             now,
		}); err != nil {
			t.Fatalf("TransitionReturnRequest(ESCALATED): %v", err)
		}

		res, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REJECT,
			ReturnFeeBearer: "SELLER",
			Note:            "Bác khiếu nại và huỷ vận đơn chưa lấy",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn(REJECT): %v", err)
		}
		if res.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_CLOSED {
			t.Fatalf("status = %v, want CLOSED", res.GetReturnRequest().GetStatus())
		}
		if res.GetReturnRequest().GetReturnFeeVnd() != 0 {
			t.Fatalf("return_fee_vnd after Admin REJECT cancel = %d, want 0", res.GetReturnRequest().GetReturnFeeVnd())
		}
		if len(h.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("expected 0 RecordReturnShippingFee calls after Admin REJECT cancel, got %+v", h.payment.recordReturnFeeCalls)
		}
		feeHandled, err := h.svc.ScanPendingReturnShippingFees(context.Background())
		if err != nil || feeHandled != 0 || len(h.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("watchdog after Admin REJECT cancel = (handled=%d, err=%v, calls=%d), want (0, nil, 0)",
				feeHandled, err, len(h.payment.recordReturnFeeCalls))
		}
	})

	t.Run("AdminReject_CancelShipmentFails_PreservesFee", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r7-adm-fail", SalesChannelStorefront, "shop-1")
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Lỗi kỹ thuật",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		}); err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}
		if _, err := h.store.TransitionReturnRequest(context.Background(), store.ReturnTransitionParams{
			ReturnRequestID: retID,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
			ActorID:         "system",
			ActorRole:       "system",
			Note:            "escalated with live shipment",
			Now:             now,
		}); err != nil {
			t.Fatalf("TransitionReturnRequest(ESCALATED): %v", err)
		}

		// CancelShipment fails (carrier already picked up) -> Admin REJECT fails and preserves return_fee_vnd.
		h.shipping.cancelShipErr = status.Error(codes.FailedPrecondition, "already picked up")
		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REJECT,
			Note:            "Bác khiếu nại",
		}); status.Code(err) != codes.FailedPrecondition {
			t.Fatalf("AdminResolveReturn(REJECT) err = %v, want FailedPrecondition", err)
		}
		got, err := h.svc.GetReturnRequest(adminCtx, &orderv1.GetReturnRequestRequest{ReturnRequestId: retID})
		if err != nil {
			t.Fatalf("GetReturnRequest: %v", err)
		}
		if got.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_ESCALATED ||
			got.GetReturnRequest().GetReturnFeeVnd() != 25000 {
			t.Fatalf("failed cancel must preserve ESCALATED and return_fee_vnd=25000, got status=%v fee=%d",
				got.GetReturnRequest().GetStatus(), got.GetReturnRequest().GetReturnFeeVnd())
		}
	})

	t.Run("CarrierCancelledBeforePickup_ZeroesFeeAndAdminRejectSkipsPayment", func(t *testing.T) {
		h := newTestHarness()
		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r7-carrier-can", SalesChannelStorefront, "shop-1")
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Không vừa",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		acc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		})
		if err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}

		// Carrier cancels return shipment while still in AWAITING_SHIPMENT (before pickup).
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-r7-carrier-cancel", events.ShipmentUpdatedPayload{
			OrderID:         ord.GetId(),
			Direction:       "RETURN",
			ReturnRequestID: retID,
			TrackingCode:    acc.GetReturnRequest().GetReturnTrackingCode(),
			Status:          "cancelled",
			RawStatus:       "cancel",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated(cancelled): %v", err)
		}
		res, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REJECT,
			ReturnFeeBearer: "SELLER",
			Note:            "Đóng yêu cầu sau khi vận đơn bị huỷ trước lúc lấy",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn(REJECT): %v", err)
		}
		if res.GetReturnRequest().GetReturnFeeVnd() != 0 {
			t.Fatalf("return_fee_vnd after carrier pre-pickup cancel = %d, want 0", res.GetReturnRequest().GetReturnFeeVnd())
		}
		if len(h.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("expected 0 RecordReturnShippingFee calls after carrier pre-pickup cancel, got %+v", h.payment.recordReturnFeeCalls)
		}
	})
}
