package service

import (
	"context"
	"strings"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestReview_RetryPayment_ProbeMethodMismatchAndOnlineSucceededReplay(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	t.Run("AmbiguousProbe_SucceededDifferentMethod_UsesActualMethodAndFees", func(t *testing.T) {
		h := newTestHarness()
		h.payment.feeBPSByMethod = map[paymentv1.PaymentMethod]int32{
			paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR:  100, // 1.00%
			paymentv1.PaymentMethod_PAYMENT_METHOD_ZALOPAY: 200, // 2.00%
			paymentv1.PaymentMethod_PAYMENT_METHOD_COD:     50,  // 0.50%
		}

		co, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "rev-probe-method-co",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		origPayID := co.GetPaymentId()
		groupID := co.GetCheckoutGroupId()
		orderID := co.GetOrders()[0].GetId()
		beforeOrd, err := h.store.GetOrderWithDetails(context.Background(), orderID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails(before): %v", err)
		}

		// Buyer previously created & paid P2 via ZALOPAY (order missed the update), then calls
		// RetryPayment(P1, COD) which encounters an ambiguous DeadlineExceeded error.
		paidZlpID := "pay-zlp-already-paid"
		h.payment.createErr = status.Error(codes.DeadlineExceeded, "ambiguous create timeout")
		h.payment.onGetPayment = func(req *paymentv1.GetPaymentRequest) (*paymentv1.GetPaymentResponse, error) {
			if req.GetOrderGroupId() == groupID {
				return &paymentv1.GetPaymentResponse{
					Payment: &paymentv1.Payment{
						PaymentId:    paidZlpID,
						OrderGroupId: groupID,
						OrderId:      groupID,
						UserId:       "buyer-1",
						AmountVnd:    co.GetTotalPayableVnd(),
						Method:       paymentv1.PaymentMethod_PAYMENT_METHOD_ZALOPAY,
						Status:       paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED,
					},
				}, nil
			}
			return nil, status.Error(codes.NotFound, "not found")
		}

		res, err := h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
			PaymentId:      origPayID,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
			IdempotencyKey: "rev-probe-cod-key",
		})
		if err != nil {
			t.Fatalf("RetryPayment(COD) with ZALOPAY SUCCEEDED probe failed: %v", err)
		}
		if res.GetPaymentId() != paidZlpID {
			t.Fatalf("PaymentId = %q, want %q", res.GetPaymentId(), paidZlpID)
		}
		if res.GetPaymentMethod() != orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY {
			t.Fatalf("PaymentMethod = %v, want ZALOPAY (must reflect actual paid method, not COD)", res.GetPaymentMethod())
		}
		if res.GetSwitchedToCod() {
			t.Fatalf("SwitchedToCod = true, want false when recovered payment succeeded via ZALOPAY")
		}

		afterOrd, err := h.store.GetOrderWithDetails(context.Background(), orderID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails(after): %v", err)
		}
		if afterOrd.Order.Status != "CONFIRMED" || afterOrd.Order.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("order status=%s payment_status=%s, want CONFIRMED/SUCCEEDED", afterOrd.Order.Status, afterOrd.Order.PaymentStatus)
		}
		if afterOrd.Order.PaymentMethod != "ZALOPAY" {
			t.Fatalf("order PaymentMethod = %q, want ZALOPAY", afterOrd.Order.PaymentMethod)
		}
		wantFeeVND := ComputePaymentFeeVND(
			computeSellerRevenue(beforeOrd.Order),
			beforeOrd.Order.CommissionVND,
			beforeOrd.Order.TotalPayableVND,
			200,
		)
		if afterOrd.Order.PaymentFeeBPS != 200 || afterOrd.Order.PaymentFeeVND != wantFeeVND {
			t.Fatalf("order fee = (%d bps, %d VND), want ZALOPAY fee (200 bps, %d VND)",
				afterOrd.Order.PaymentFeeBPS, afterOrd.Order.PaymentFeeVND, wantFeeVND)
		}
		grp, err := h.store.GetCheckoutGroupByID(context.Background(), groupID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentMethod != "ZALOPAY" || grp.PaymentID != paidZlpID || grp.PendingStockConfirm {
			t.Fatalf("group = %+v, want method=ZALOPAY pay=%s pending_stock_confirm=false", grp, paidZlpID)
		}
	})

	t.Run("AmbiguousProbe_PendingDifferentMethod_DoesNotAdoptMismatchedMethod", func(t *testing.T) {
		h := newTestHarness()
		co, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "rev-probe-pending-co",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		origPayID := co.GetPaymentId()
		groupID := co.GetCheckoutGroupId()
		orderID := co.GetOrders()[0].GetId()

		h.payment.createErr = status.Error(codes.DeadlineExceeded, "ambiguous create timeout")
		h.payment.onGetPayment = func(req *paymentv1.GetPaymentRequest) (*paymentv1.GetPaymentResponse, error) {
			if req.GetOrderGroupId() == groupID {
				return &paymentv1.GetPaymentResponse{
					Payment: &paymentv1.Payment{
						PaymentId:    "pay-zlp-pending-other",
						OrderGroupId: groupID,
						Method:       paymentv1.PaymentMethod_PAYMENT_METHOD_ZALOPAY,
						Status:       paymentv1.PaymentStatus_PAYMENT_STATUS_PENDING,
						PayUrl:       "https://sb-openapi.zalopay.vn/pay/other",
					},
				}, nil
			}
			return nil, status.Error(codes.NotFound, "not found")
		}

		_, err = h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
			PaymentId:      origPayID,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
			IdempotencyKey: "rev-probe-pending-cod-key",
		})
		if status.Code(err) != codes.DeadlineExceeded {
			t.Fatalf("RetryPayment(COD) with PENDING ZALOPAY probe = %v, want DeadlineExceeded", err)
		}
		ord, err := h.store.GetOrderWithDetails(context.Background(), orderID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if ord.Order.Status != "PENDING" || ord.Order.PaymentID != origPayID || ord.Order.PaymentMethod != "VIETQR" {
			t.Fatalf("order must stay untouched on mismatched PENDING probe, got status=%s pay=%s method=%s",
				ord.Order.Status, ord.Order.PaymentID, ord.Order.PaymentMethod)
		}
	})

	t.Run("IdempotentReplay_AfterOnlineRecoveredSucceeded_ReturnsSuccess", func(t *testing.T) {
		h := newTestHarness()
		co, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "rev-replay-succ-co",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		origPayID := co.GetPaymentId()
		groupID := co.GetCheckoutGroupId()
		orderID := co.GetOrders()[0].GetId()
		recoveredPayID := "pay-vietqr-recovered-succ"

		h.payment.createErr = status.Error(codes.DeadlineExceeded, "ambiguous timeout")
		h.payment.onGetPayment = func(req *paymentv1.GetPaymentRequest) (*paymentv1.GetPaymentResponse, error) {
			if req.GetOrderGroupId() == groupID {
				return &paymentv1.GetPaymentResponse{
					Payment: &paymentv1.Payment{
						PaymentId:    recoveredPayID,
						OrderGroupId: groupID,
						OrderId:      groupID,
						UserId:       "buyer-1",
						AmountVnd:    co.GetTotalPayableVnd(),
						Method:       paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR,
						Status:       paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED,
					},
				}, nil
			}
			if req.GetPaymentId() == origPayID {
				return &paymentv1.GetPaymentResponse{
					Payment: &paymentv1.Payment{
						PaymentId:    origPayID,
						OrderGroupId: groupID,
						OrderId:      groupID,
						UserId:       "buyer-1",
						AmountVnd:    co.GetTotalPayableVnd(),
						Method:       paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR,
						Status:       paymentv1.PaymentStatus_PAYMENT_STATUS_CANCELLED,
					},
				}, nil
			}
			return nil, status.Error(codes.NotFound, "not found")
		}

		// Call 1: recovers P2 SUCCEEDED and confirms order, then suppose response drops on network.
		firstResp, err := h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
			PaymentId:      origPayID,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
			IdempotencyKey: "rev-replay-succ-key",
		})
		if err != nil {
			t.Fatalf("first RetryPayment failed: %v", err)
		}
		if firstResp.GetPaymentId() != recoveredPayID {
			t.Fatalf("first PaymentId = %q, want %q", firstResp.GetPaymentId(), recoveredPayID)
		}

		// Call 2: client replays exact (origPayID, VIETQR, same idempotency_key).
		replayResp, err := h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
			PaymentId:      origPayID,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
			IdempotencyKey: "rev-replay-succ-key",
		})
		if err != nil {
			t.Fatalf("idempotent replay after online SUCCEEDED recovery must succeed, got %v", err)
		}
		if replayResp.GetPaymentId() != recoveredPayID ||
			replayResp.GetPaymentMethod() != orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR ||
			replayResp.GetSwitchedToCod() ||
			replayResp.GetPayUrl() != "" ||
			replayResp.GetPaymentExpiresAt() != nil ||
			len(replayResp.GetOrders()) != 1 ||
			replayResp.GetOrders()[0].GetStatus() != orderv1.OrderStatus_ORDER_STATUS_CONFIRMED {
			t.Fatalf("unexpected replay response: %+v", replayResp)
		}

		// Call 3: replaying same key with a different payment method still returns IDEMPOTENCY_KEY_CONFLICT.
		_, err = h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
			PaymentId:      origPayID,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY,
			IdempotencyKey: "rev-replay-succ-key",
		})
		if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "IDEMPOTENCY_KEY_CONFLICT") {
			t.Fatalf("replay with different method = %v, want FailedPrecondition(IDEMPOTENCY_KEY_CONFLICT)", err)
		}

		// Call 4: after order is cancelled, replay must NOT succeed.
		if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{
			OrderId: orderID, Reason: "buyer cancel after confirm",
		}); err != nil {
			t.Fatalf("CancelOrder: %v", err)
		}
		_, err = h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
			PaymentId:      origPayID,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
			IdempotencyKey: "rev-replay-succ-key",
		})
		if status.Code(err) != codes.FailedPrecondition {
			t.Fatalf("replay after CancelOrder = %v, want FailedPrecondition", err)
		}
	})
}
