package service

import (
	"context"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCPAY06_ExpiryWatchdog_PassesFlagAndDefersOnUnavailable(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	h := newTestHarness()
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	h.svc.nowFn = func() time.Time { return now }

	// Seed an online ZALOPAY order that expires in 15 minutes.
	checkoutResp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "uc-pay06-wd-1",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY,
	})
	if err != nil || len(checkoutResp.GetOrders()) != 1 {
		t.Fatalf("CreateCheckout(ZALOPAY): resp=%+v err=%v", checkoutResp, err)
	}
	ordID := checkoutResp.GetOrders()[0].GetId()
	payID := checkoutResp.GetPaymentId()

	// Advance clock past payment expiry deadline.
	now = now.Add(20 * time.Minute)

	// 1. Payment returns Unavailable (ZaloPay query unreachable and below retry ceiling):
	//    watchdog must send ExpiryWatchdog=true, keep order PENDING, and NOT release stock/promotions.
	h.payment.mu.Lock()
	h.payment.cancelErr = status.Error(codes.Unavailable, "zalopay query temporarily unavailable")
	h.payment.cancelCalls = nil
	h.payment.mu.Unlock()

	handled, err := h.svc.ScanExpiredPendingOrders(context.Background())
	if err != nil {
		t.Fatalf("ScanExpiredPendingOrders(Unavailable): unexpected err=%v", err)
	}
	if handled != 0 {
		t.Fatalf("want handled=0 when payment defers expiry with Unavailable, got %d", handled)
	}

	h.payment.mu.Lock()
	cancelCalls1 := append([]*paymentv1.CancelPaymentRequest(nil), h.payment.cancelCalls...)
	h.payment.mu.Unlock()
	if len(cancelCalls1) != 1 {
		t.Fatalf("want 1 CancelPayment call, got %d", len(cancelCalls1))
	}
	if !cancelCalls1[0].GetExpiryWatchdog() {
		t.Fatalf("expected CancelPaymentRequest.ExpiryWatchdog=true, got false: %+v", cancelCalls1[0])
	}
	if cancelCalls1[0].GetPaymentId() != payID || cancelCalls1[0].GetReason() != "Payment expired" {
		t.Fatalf("unexpected CancelPaymentRequest: %+v", cancelCalls1[0])
	}

	aggPending, err := h.store.GetOrderWithDetails(context.Background(), ordID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	if aggPending.Order.Status != "PENDING" || aggPending.Order.PaymentStatus != "PENDING" {
		t.Fatalf("order must stay PENDING when CancelPayment returns Unavailable, got status=%q pay=%q",
			aggPending.Order.Status, aggPending.Order.PaymentStatus)
	}

	h.product.mu.Lock()
	releaseCallsAfterDefer := len(h.product.releaseCalls)
	h.product.mu.Unlock()
	if releaseCallsAfterDefer != 0 {
		t.Fatalf("stock must NOT be released when CancelPayment returns Unavailable, got %d release calls", releaseCallsAfterDefer)
	}

	h.promo.mu.Lock()
	promoReleasesAfterDefer := len(h.promo.releaseCalls)
	h.promo.mu.Unlock()
	if promoReleasesAfterDefer != 0 {
		t.Fatalf("promotions must NOT be released when CancelPayment returns Unavailable, got %d release calls", promoReleasesAfterDefer)
	}

	// 2. Payment recovers and CancelPayment returns OK on the next sweep:
	//    order cancels to CANCELLED/EXPIRED and stock + promotions are released.
	h.payment.mu.Lock()
	h.payment.cancelErr = nil
	h.payment.cancelCalls = nil
	h.payment.mu.Unlock()

	handled, err = h.svc.ScanExpiredPendingOrders(context.Background())
	if err != nil {
		t.Fatalf("ScanExpiredPendingOrders(OK): %v", err)
	}
	if handled != 1 {
		t.Fatalf("want handled=1 after payment recovers, got %d", handled)
	}

	h.payment.mu.Lock()
	cancelCalls2 := append([]*paymentv1.CancelPaymentRequest(nil), h.payment.cancelCalls...)
	h.payment.mu.Unlock()
	if len(cancelCalls2) != 1 || !cancelCalls2[0].GetExpiryWatchdog() {
		t.Fatalf("expected retry CancelPayment with ExpiryWatchdog=true, got %+v", cancelCalls2)
	}

	aggCancelled, err := h.store.GetOrderWithDetails(context.Background(), ordID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails after cancel: %v", err)
	}
	if aggCancelled.Order.Status != "CANCELLED" || aggCancelled.Order.PaymentStatus != "EXPIRED" {
		t.Fatalf("want CANCELLED/EXPIRED after recovery, got status=%q pay=%q",
			aggCancelled.Order.Status, aggCancelled.Order.PaymentStatus)
	}

	h.product.mu.Lock()
	releaseCallsAfterCancel := len(h.product.releaseCalls)
	h.product.mu.Unlock()
	if releaseCallsAfterCancel == 0 {
		t.Fatal("expected ReleaseStock after order expired and cancelled")
	}
}
