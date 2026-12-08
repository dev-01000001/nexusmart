package service

import (
	"context"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type raceBeforeCancelStore struct {
	store.Store
	beforeTransition func(ctx context.Context, p store.SingleOrderTransitionParams)
}

func (r *raceBeforeCancelStore) TransitionOrderStatus(ctx context.Context, p store.SingleOrderTransitionParams) (*store.OrderTransitionResult, error) {
	if r.beforeTransition != nil {
		r.beforeTransition(ctx, p)
	}
	return r.Store.TransitionOrderStatus(ctx, p)
}

func TestReviewR3_F04_F05_OrderAutoCancelViolationOrdering(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	t.Run("CancelReturnsFailedPrecondition_DoesNotRecordViolation", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		co, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "r3-f04-race-co",
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		ordID := co.GetOrders()[0].GetId()
		now = now.Add(48*time.Hour + time.Minute)

		// Simulate TOCTOU: seller confirms order into PREPARING right before auto-cancel's TransitionOrderStatus.
		raced := false
		wrapped := &raceBeforeCancelStore{
			Store: h.store,
			beforeTransition: func(_ context.Context, p store.SingleOrderTransitionParams) {
				if !raced && p.OrderID == ordID && p.TargetStatus == orderv1.OrderStatus_ORDER_STATUS_CANCELLED {
					raced = true
					if _, sErr := h.svc.SellerConfirmOrder(sellerCtx, &orderv1.SellerConfirmOrderRequest{OrderId: ordID}); sErr != nil {
						t.Errorf("concurrent SellerConfirmOrder: %v", sErr)
					}
				}
			},
		}
		h.svc.store = wrapped

		handled, err := h.svc.ScanAutoCancelUnconfirmedOrders(context.Background())
		if err != nil {
			t.Fatalf("ScanAutoCancelUnconfirmedOrders: %v", err)
		}
		if handled != 0 {
			t.Fatalf("want handled=0 when seller already confirmed concurrently, got %d", handled)
		}
		vState := h.user.shopViolationState()
		vState.mu.Lock()
		callCount := len(vState.calls)
		vState.mu.Unlock()
		if callCount != 0 {
			t.Fatalf("F-04: RecordShopViolation must NOT be called when cancel returns FailedPrecondition, got %d calls", callCount)
		}
	})

	t.Run("PermanentViolationRPCError_StillCancelsOrder", func(t *testing.T) {
		h := newTestHarness()
		red, reg := metrics.NewIsolatedRED("order")
		h.svc.SetMetrics(red)
		now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		co, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "r3-f05-perm-co",
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		})
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		ordID := co.GetOrders()[0].GetId()
		now = now.Add(48*time.Hour + time.Minute)

		vState := h.user.shopViolationState()
		vState.mu.Lock()
		vState.err = status.Error(codes.PermissionDenied, "permanent service error")
		vState.mu.Unlock()

		handled, err := h.svc.ScanAutoCancelUnconfirmedOrders(context.Background())
		if err != nil {
			t.Fatalf("ScanAutoCancelUnconfirmedOrders: %v", err)
		}
		if handled != 1 {
			t.Fatalf("F-05: order must still be cancelled despite permanent RecordShopViolation error, got handled=%d", handled)
		}
		after, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if after.Order.Status != "CANCELLED" || after.Order.CancelReason != "seller_confirm_timeout" {
			t.Fatalf("F-05: want CANCELLED(seller_confirm_timeout), got status=%q reason=%q", after.Order.Status, after.Order.CancelReason)
		}
		families, err := reg.Gather()
		if err != nil {
			t.Fatalf("Gather metrics: %v", err)
		}
		var got float64
		for _, fam := range families {
			if fam.GetName() != "shop_violation_record_errors_total" {
				continue
			}
			for _, m := range fam.GetMetric() {
				var svcLabel, kindLabel string
				for _, lp := range m.GetLabel() {
					switch lp.GetName() {
					case "service":
						svcLabel = lp.GetValue()
					case "kind":
						kindLabel = lp.GetValue()
					}
				}
				if svcLabel == "order" && kindLabel == "ORDER_CONFIRM_TIMEOUT" {
					got = m.GetCounter().GetValue()
				}
			}
		}
		if got != 1 {
			t.Fatalf("F-05: shop_violation_record_errors_total = %v, want 1", got)
		}
	})
}
