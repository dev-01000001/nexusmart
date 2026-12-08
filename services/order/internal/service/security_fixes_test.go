package service

import (
	"context"
	"math"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	cartv1 "github.com/nexusmart/core/gen/go/nexusmart/cart/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestH13_Service_CancelBlockedDuringAddressChange_AndPermanentFailTriggersOrphanCancel(t *testing.T) {
	t.Run("cancel_blocked_without_calling_shipping_cancel", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ord := createTestCODOrder(t, h, "buyer-1", "idem-h13-block")
		if _, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{OrderId: ord.GetId(), ShopId: "shop-1"}); err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
		addrNew := registerBuyerAddr(h, "addr-h13-1", "buyer-1", "Buyer", "0912345678", "79", "HCM", "26735", "Tan Dinh", "10 New St")

		h.svc.afterAddressChangeStep = func(step int, _ string) error {
			if step == 1 {
				return status.Error(codes.Unavailable, "pause after open")
			}
			return nil
		}
		if _, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId: ord.GetId(), AddressId: addrNew, IdempotencyKey: "k-h13-block",
		}); err == nil {
			t.Fatalf("expected pause after step 1")
		}
		h.svc.afterAddressChangeStep = nil

		cancelsBefore := len(h.shipping.cancelShipCalls)
		_, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{OrderId: ord.GetId(), Reason: "buyer cancel"})
		if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "ADDRESS_UPDATE_SHIPMENT_IN_PROGRESS") {
			t.Fatalf("H-13: CancelOrder err=%v, want ADDRESS_UPDATE_SHIPMENT_IN_PROGRESS", err)
		}
		if len(h.shipping.cancelShipCalls) != cancelsBefore {
			t.Fatalf("H-13: CancelOrder called Shipping.CancelShipment (%d -> %d) despite open address change", cancelsBefore, len(h.shipping.cancelShipCalls))
		}
	})

	t.Run("step5_permanent_fail_on_cancelled_order_still_triggers_orphan_cancel", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 8, 6, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ord := createTestCODOrder(t, h, "buyer-1", "idem-h13-orphan")
		if _, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{OrderId: ord.GetId(), ShopId: "shop-1"}); err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
		addrNew := registerBuyerAddr(h, "addr-h13-2", "buyer-1", "Buyer", "0912345678", "79", "HCM", "26735", "Tan Dinh", "20 New St")

		var createCalls atomic.Int32
		h.shipping.onCreateShipment = func(req *shippingv1.CreateShipmentRequest) (*shippingv1.CreateShipmentResponse, error) {
			if createCalls.Add(1) == 1 {
				// Simulate Step 5 attempt 1 timing out AFTER carrier created the shipment.
				return nil, status.Error(codes.DeadlineExceeded, "carrier create timed out after commit")
			}
			return &shippingv1.CreateShipmentResponse{
				Shipment: &shippingv1.Shipment{TrackingCode: "TRK-UNEXPECTED"},
			}, nil
		}

		// Run UpdateOrderAddress: reaches Step 5, times out, releases retry with backoff.
		// Because Step 4 already applied the address, UpdateOrderAddress returns nil to the buyer
		// while leaving the intent open in APPLIED state for watchdog Step 5 retry.
		if _, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId: ord.GetId(), AddressId: addrNew, IdempotencyKey: "k-h13-orphan",
		}); err != nil {
			t.Fatalf("UpdateOrderAddress unexpected error: %v", err)
		}
		if createCalls.Load() != 1 {
			t.Fatalf("expected 1 CreateShipment attempt on Step 5, got %d", createCalls.Load())
		}
		if open, _ := h.store.HasOpenOrderAddressChange(context.Background(), ord.GetId()); !open {
			t.Fatalf("expected address change intent to remain open in APPLIED state for Step 5 retry")
		}

		// Force order status to CANCELLED (defense-in-depth scenario where order became CANCELLED out-of-band).
		agg, err := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		h.store.SetOrderStatusForTest(agg.Order.ID, "CANCELLED")

		cancelsBefore := len(h.shipping.cancelShipCalls)
		now = now.Add(30 * time.Second)
		handled, err := h.svc.ScanPendingAddressChanges(context.Background())
		if err != nil || handled != 1 {
			t.Fatalf("ScanPendingAddressChanges: handled=%d err=%v", handled, err)
		}
		if len(h.shipping.cancelShipCalls) != cancelsBefore+1 {
			t.Fatalf("H-13: expected compensateOrphanForwardShipment to call CancelShipment once (before=%d after=%d)",
				cancelsBefore, len(h.shipping.cancelShipCalls))
		}
		afterOrd, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
		if afterOrd.Order.PendingShipmentCancel {
			t.Fatalf("expected pending_shipment_cancel cleared after successful orphan cancel")
		}
	})
}

func TestH15_RetryPayment_AmbiguousErrorRecoveredAlreadySucceededConfirmsOrderAndStock(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	h := newTestHarness()
	resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-h15-checkout",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if err != nil {
		t.Fatalf("CreateCheckout: %v", err)
	}
	origPayID := resp.GetPaymentId()
	groupID := resp.GetCheckoutGroupId()
	orderID := resp.GetOrders()[0].GetId()

	// Simulate CreatePayment succeeding on PaymentService (creating pay-replacement-succeeded which
	// the buyer paid immediately so its status is PAYMENT_STATUS_SUCCEEDED), while returning an
	// ambiguous DeadlineExceeded error to OrderService.
	replacementID := "pay-replacement-succeeded"
	h.payment.createErr = status.Error(codes.DeadlineExceeded, "ambiguous network timeout after payment committed")
	h.payment.onGetPayment = func(req *paymentv1.GetPaymentRequest) (*paymentv1.GetPaymentResponse, error) {
		if req.GetOrderGroupId() == groupID {
			return &paymentv1.GetPaymentResponse{
				Payment: &paymentv1.Payment{
					PaymentId:    replacementID,
					OrderGroupId: groupID,
					OrderId:      groupID,
					UserId:       "buyer-1",
					AmountVnd:    resp.GetTotalPayableVnd(),
					Method:       paymentv1.PaymentMethod_PAYMENT_METHOD_ZALOPAY,
					Status:       paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED,
				},
			}, nil
		}
		return nil, status.Error(codes.NotFound, "not found")
	}

	retryResp, err := h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
		PaymentId:      origPayID,
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY,
		IdempotencyKey: "idem-h15-retry",
	})
	if err != nil {
		t.Fatalf("H-15: RetryPayment failed on recovered SUCCEEDED replacement payment: %v", err)
	}
	if retryResp.GetPaymentId() != replacementID {
		t.Fatalf("RetryPayment PaymentId = %q, want %q", retryResp.GetPaymentId(), replacementID)
	}
	if retryResp.GetPaymentMethod() != orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY {
		t.Fatalf("RetryPayment PaymentMethod = %v, want ZALOPAY", retryResp.GetPaymentMethod())
	}

	gotOrd, err := h.store.GetOrderWithDetails(context.Background(), orderID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	if gotOrd.Order.Status != "CONFIRMED" || gotOrd.Order.PaymentStatus != "SUCCEEDED" {
		t.Fatalf("H-15: order status=%s payment_status=%s, want CONFIRMED/SUCCEEDED", gotOrd.Order.Status, gotOrd.Order.PaymentStatus)
	}
	if gotOrd.Order.PaymentID != replacementID || gotOrd.Order.PaymentMethod != "ZALOPAY" {
		t.Fatalf("H-15: order payment_id=%s method=%s, want %s/ZALOPAY", gotOrd.Order.PaymentID, gotOrd.Order.PaymentMethod, replacementID)
	}

	// Verify Product.ConfirmStock was called for the checkout group and pending_stock_confirm was cleared.
	confirmCalled := false
	for _, id := range h.product.confirmCalls {
		if id == groupID {
			confirmCalled = true
			break
		}
	}
	if !confirmCalled {
		t.Fatalf("H-15: expected Product.ConfirmStock(%s) to be called; confirmCalls=%v", groupID, h.product.confirmCalls)
	}
	grp, err := h.store.GetCheckoutGroupByID(context.Background(), groupID)
	if err != nil {
		t.Fatalf("GetCheckoutGroupByID: %v", err)
	}
	if grp.PaymentID != replacementID || grp.PaymentStatus != "SUCCEEDED" || grp.PendingStockConfirm {
		t.Fatalf("H-15: group mismatch after confirm: pay=%s status=%s pending_stock_confirm=%v",
			grp.PaymentID, grp.PaymentStatus, grp.PendingStockConfirm)
	}

	// Verify order.confirmed outbox event was emitted.
	foundConfirmed := false
	for _, ev := range h.store.OutboxEvents() {
		if ev.EventType == events.SubjectOrderConfirmed {
			foundConfirmed = true
			break
		}
	}
	if !foundConfirmed {
		t.Fatalf("H-15: expected %s outbox event to be emitted", events.SubjectOrderConfirmed)
	}
}

func TestH14_L1_OrderOverflowAndPaginationGuards(t *testing.T) {
	t.Run("resolveCheckoutItems_direct_qty_overflow", func(t *testing.T) {
		h := newTestHarness()
		_, _, err := h.svc.resolveCheckoutInputs(context.Background(), "buyer-1", &orderv1.CreateCheckoutRequest{
			Items: []*orderv1.CheckoutItemInput{
				{SkuId: "sku-1", Quantity: math.MaxInt32 - 5},
				{SkuId: "sku-1", Quantity: 10},
			},
		}, SalesChannelMarketplace, "")
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected InvalidArgument on direct qty overflow, got %v", err)
		}
	})

	t.Run("resolveCheckoutItems_cart_qty_overflow", func(t *testing.T) {
		h := newTestHarness()
		h.cart.cart = &cartv1.Cart{
			ShopGroups: []*cartv1.CartShopGroup{
				{
					ShopId: "shop-1",
					Items: []*cartv1.CartItem{
						{SkuId: "sku-1", ShopId: "shop-1", Quantity: math.MaxInt32 - 2, Selected: true},
						{SkuId: "sku-1", ShopId: "shop-1", Quantity: 5, Selected: true},
					},
				},
			},
		}
		_, _, err := h.svc.resolveCheckoutInputs(context.Background(), "buyer-1", &orderv1.CreateCheckoutRequest{}, SalesChannelMarketplace, "")
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected InvalidArgument on cart qty overflow, got %v", err)
		}
	})

	t.Run("buildShopPlans_price_and_subtotal_and_weight_overflow", func(t *testing.T) {
		skuHugePrice := &productv1.SKU{
			Id: "sku-p", ShopId: "shop-1", IsActive: true,
			PriceVnd: math.MaxInt64 / 2, AvailableStock: 100, WeightGrams: 100,
		}
		if _, _, _, err := buildShopPlans(
			[]*orderv1.CheckoutItemInput{{SkuId: "sku-p", Quantity: 3}},
			map[string]*productv1.SKU{"sku-p": skuHugePrice},
		); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected InvalidArgument on PriceVnd*qty overflow, got %v", err)
		}

		skuHalfMax1 := &productv1.SKU{
			Id: "sku-s1", ShopId: "shop-1", IsActive: true,
			PriceVnd: math.MaxInt64 - 10, AvailableStock: 10, WeightGrams: 100,
		}
		skuHalfMax2 := &productv1.SKU{
			Id: "sku-s2", ShopId: "shop-1", IsActive: true,
			PriceVnd: 20, AvailableStock: 10, WeightGrams: 100,
		}
		if _, _, _, err := buildShopPlans(
			[]*orderv1.CheckoutItemInput{{SkuId: "sku-s1", Quantity: 1}, {SkuId: "sku-s2", Quantity: 1}},
			map[string]*productv1.SKU{"sku-s1": skuHalfMax1, "sku-s2": skuHalfMax2},
		); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected InvalidArgument on subtotal sum overflow, got %v", err)
		}

		skuHeavy := &productv1.SKU{
			Id: "sku-w", ShopId: "shop-1", IsActive: true,
			PriceVnd: 1000, AvailableStock: 100000, WeightGrams: 50000,
		}
		if _, _, _, err := buildShopPlans(
			[]*orderv1.CheckoutItemInput{{SkuId: "sku-w", Quantity: 50000}},
			map[string]*productv1.SKU{"sku-w": skuHeavy},
		); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected InvalidArgument on weight overflow in buildShopPlans, got %v", err)
		}
	})

	t.Run("summarizeOrderParcel_and_summarizeOrderFeeWeight_overflow", func(t *testing.T) {
		items := []db.OrderItem{
			{SKUID: "sku-1", ProductName: "Heavy", WeightGrams: 100000, Quantity: 30000},
		}
		if _, _, err := summarizeOrderParcel(items); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("summarizeOrderParcel overflow err=%v, want InvalidArgument", err)
		}
		if _, _, err := summarizeOrderFeeWeight(items); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("summarizeOrderFeeWeight overflow err=%v, want InvalidArgument", err)
		}
		fallbackOverflow := []db.OrderItem{
			{SKUID: "sku-1", Quantity: math.MaxInt32},
			{SKUID: "sku-2", Quantity: 1},
		}
		if _, _, err := summarizeOrderFeeWeight(fallbackOverflow); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("summarizeOrderFeeWeight fallbackQty overflow err=%v, want InvalidArgument", err)
		}
	})

	t.Run("pagination_offset_overflow_returns_and_reports", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		adminCtx := ctxWithUser("admin-1", "admin", "")

		if _, err := h.svc.ListReturnRequests(buyerCtx, &orderv1.ListReturnRequestsRequest{
			Page:     math.MaxInt32,
			PageSize: 100,
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("ListReturnRequests overflow err=%v, want InvalidArgument", err)
		}

		if _, err := h.svc.ListOrdersNeedingReview(adminCtx, &orderv1.ListOrdersNeedingReviewRequest{
			Page:     math.MaxInt32,
			PageSize: 100,
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("ListOrdersNeedingReview overflow err=%v, want InvalidArgument", err)
		}
	})
}
