package service

import (
	"context"
	"strings"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/order/internal/clients"
)

// TestT17_V14_OrderCallsCreatePaymentWithOrderServiceToken verifies that all 4 OrderService
// CreatePayment call paths use order-service's internal service token (not buyer JWT),
// preserve M6 client-disconnect detachment on checkout & retry, and emit Option A key shapes.
func TestT17_V14_OrderCallsCreatePaymentWithOrderServiceToken(t *testing.T) {
	assertOrderServiceAuth := func(t *testing.T, label string, got authCallSnapshot) {
		t.Helper()
		if got.service != clients.InternalServiceName || got.role != auth.ServiceRole || got.rawToken != "" {
			t.Fatalf("%s: CreatePayment must use order-service internal token with empty rawToken, got %+v", label, got)
		}
	}

	t.Run("CreateCheckout_DetachedOrderServiceTokenAndCheckoutKey", func(t *testing.T) {
		h := newTestHarness()
		baseCtx := auth.WithRawToken(ctxWithUser("buyer-1", "buyer", ""), "Bearer buyer-jwt-t17-checkout")
		reqCtx, cancelClient := context.WithCancel(baseCtx)
		defer cancelClient()
		h.product.onReserve = func(_ context.Context, _ *productv1.ReserveStockRequest) {
			cancelClient()
		}

		resp, err := h.svc.CreateCheckout(reqCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t17-v14-checkout-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		if len(h.payment.createCalls) != 1 || len(h.payment.createAuth) != 1 {
			t.Fatalf("expected 1 CreatePayment call, got calls=%d auth=%d", len(h.payment.createCalls), len(h.payment.createAuth))
		}
		assertOrderServiceAuth(t, "CreateCheckout", h.payment.createAuth[0])
		if len(h.payment.createCtxErrs) != 1 || h.payment.createCtxErrs[0] != nil {
			t.Fatalf("CreateCheckout CreatePayment must remain detached from client cancel (M6), got ctxErr=%v", h.payment.createCtxErrs)
		}
		req := h.payment.createCalls[0]
		wantKey := "checkout:" + resp.GetCheckoutGroupId()
		if req.GetIdempotencyKey() != wantKey || req.GetOrderGroupId() != resp.GetCheckoutGroupId() || req.GetSupersedePrevious() {
			t.Fatalf("CreateCheckout CreatePayment Option A shape mismatch: key=%q want=%q group=%q supersede=%v",
				req.GetIdempotencyKey(), wantKey, req.GetOrderGroupId(), req.GetSupersedePrevious())
		}
	})

	t.Run("RetryPayment_DetachedOrderServiceTokenAndRetryKey", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := auth.WithRawToken(ctxWithUser("buyer-1", "buyer", ""), "Bearer buyer-jwt-t17-retry")
		ck, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t17-v14-retry-init",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}

		retryCtx, cancelClient := context.WithCancel(buyerCtx)
		defer cancelClient()
		h.payment.onCreatePayCtx = func(ctx context.Context, _ *paymentv1.CreatePaymentRequest) {
			cancelClient()
			if ctx.Err() != nil {
				t.Errorf("RetryPayment CreatePayment received canceled context: %v", ctx.Err())
			}
		}

		_, err = h.svc.RetryPayment(retryCtx, &orderv1.RetryPaymentRequest{
			PaymentId:      ck.GetPaymentId(),
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY,
			IdempotencyKey: "retry-k1",
		})
		if err != nil {
			t.Fatalf("RetryPayment: %v", err)
		}
		idx := len(h.payment.createCalls) - 1
		assertOrderServiceAuth(t, "RetryPayment", h.payment.createAuth[idx])
		req := h.payment.createCalls[idx]
		wantKey := "retry:" + ck.GetCheckoutGroupId() + ":retry-k1"
		if req.GetIdempotencyKey() != wantKey || req.GetOrderGroupId() != ck.GetCheckoutGroupId() || !req.GetSupersedePrevious() {
			t.Fatalf("RetryPayment CreatePayment Option A shape mismatch: key=%q want=%q group=%q supersede=%v",
				req.GetIdempotencyKey(), wantKey, req.GetOrderGroupId(), req.GetSupersedePrevious())
		}
	})

	t.Run("UpdateOrderAddress_PendingOnlineSupersede_OrderServiceToken", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := auth.WithRawToken(ctxWithUser("buyer-1", "buyer", ""), "Bearer buyer-jwt-t17-addr-pend")
		addrHigherFee := registerBuyerAddr(h, "addr-t17-pend-far", "buyer-1", "Tran Thi Binh", "0912345678", "01", "Ha Noi", "00001", "Phuong Hoan Kiem", "88 Hang Bong")

		ck, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t17-v14-addr-pend",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		ord := ck.GetOrders()[0]
		h.shipping.quotes = []*shippingv1.CarrierQuote{
			{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: ord.GetShippingFeeVnd() + 20000, CodSupported: true},
		}

		if _, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:                   ord.GetId(),
			AddressId:                 addrHigherFee,
			AcceptFeeIncrease:         true,
			ExpectedNewShippingFeeVnd: ord.GetShippingFeeVnd() + 20000,
			IdempotencyKey:            "idem-t17-pend-sup",
		}); err != nil {
			t.Fatalf("UpdateOrderAddress pending supersede: %v", err)
		}
		idx := len(h.payment.createCalls) - 1
		assertOrderServiceAuth(t, "UpdateOrderAddress(pending-supersede)", h.payment.createAuth[idx])
		req := h.payment.createCalls[idx]
		suffix, ok := strings.CutPrefix(req.GetIdempotencyKey(), "address-pending-supersede:")
		if !ok || strings.TrimSpace(suffix) == "" || !req.GetSupersedePrevious() {
			t.Fatalf("pending supersede CreatePayment Option A shape mismatch: key=%q supersede=%v",
				req.GetIdempotencyKey(), req.GetSupersedePrevious())
		}
	})

	t.Run("UpdateOrderAddress_PrepaidSurcharge_OrderServiceToken", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := auth.WithRawToken(ctxWithUser("buyer-1", "buyer", ""), "Bearer buyer-jwt-t17-addr-sur")
		ord := createTestPaidVietQROrder(t, h, "buyer-1", "t17-v14-addr-sur-init")
		addrFar := registerBuyerAddr(h, "addr-t17-sur-far", "buyer-1", "Tran Thi Binh", "0912345678", "01", "Ha Noi", "00001", "Hoan Kiem", "50 Trang Tien")
		h.shipping.quotes = []*shippingv1.CarrierQuote{
			{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: ord.GetShippingFeeVnd() + 25000, CodSupported: true},
		}

		if _, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:                   ord.GetId(),
			AddressId:                 addrFar,
			AcceptFeeIncrease:         true,
			ExpectedNewShippingFeeVnd: ord.GetShippingFeeVnd() + 25000,
			IdempotencyKey:            "idem-t17-sur",
		}); err != nil {
			t.Fatalf("UpdateOrderAddress prepaid surcharge: %v", err)
		}
		idx := len(h.payment.createCalls) - 1
		assertOrderServiceAuth(t, "UpdateOrderAddress(prepaid-surcharge)", h.payment.createAuth[idx])
		req := h.payment.createCalls[idx]
		suffix, ok := strings.CutPrefix(req.GetIdempotencyKey(), "address-surcharge:")
		if !ok || strings.TrimSpace(suffix) == "" || req.GetOrderGroupId() != req.GetIdempotencyKey() || req.GetSupersedePrevious() {
			t.Fatalf("prepaid surcharge CreatePayment Option A shape mismatch: key=%q group=%q supersede=%v",
				req.GetIdempotencyKey(), req.GetOrderGroupId(), req.GetSupersedePrevious())
		}
	})
}
