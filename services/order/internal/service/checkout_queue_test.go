package service

import (
	"context"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
)

func TestCheckoutQueue_GatesOrdinaryOrdersBeforeStock(t *testing.T) {
	order := func(h *testHarness, key string) error {
		_, err := h.svc.CreateCheckout(ctxWithUser("buyer-1", "buyer", ""), &orderv1.CreateCheckoutRequest{
			IdempotencyKey: key,
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		})
		return err
	}

	t.Run("waiting buyer reserves nothing and the same key works later", func(t *testing.T) {
		h := newTestHarness()
		admitted := false
		h.promo.onAdmitCheckout = func(ctx context.Context, req *promotionv1.AdmitCheckoutRequest) (*promotionv1.AdmitCheckoutResponse, error) {
			if c, _ := auth.ClaimsFromContext(ctx); c == nil || c.Service != "order-service" {
				t.Errorf("AdmitCheckout must carry the order-service token, got %+v", c)
			}
			if req.GetUserId() != "buyer-1" || len(req.GetSkuIds()) != 1 || req.GetSkuIds()[0] != "sku-1" {
				t.Errorf("unexpected request %+v", req)
			}
			return &promotionv1.AdmitCheckoutResponse{Admitted: admitted, Position: 3}, nil
		}
		err := order(h, "queue-1")
		if status.Code(err) != codes.FailedPrecondition || !strings.HasPrefix(status.Convert(err).Message(), "CHECKOUT_QUEUE_WAITING:") {
			t.Fatalf("want CHECKOUT_QUEUE_WAITING, got %v", err)
		}
		if n := len(h.product.reserveCalls); n != 0 {
			t.Fatalf("stock was reserved %d times for a waiting buyer", n)
		}
		admitted = true
		if err := order(h, "queue-1"); err != nil {
			t.Fatalf("order after the turn came: %v", err)
		}
	})

	t.Run("a full queue refuses the order", func(t *testing.T) {
		h := newTestHarness()
		h.promo.onAdmitCheckout = func(context.Context, *promotionv1.AdmitCheckoutRequest) (*promotionv1.AdmitCheckoutResponse, error) {
			return nil, status.Error(codes.ResourceExhausted, "CHECKOUT_QUEUE_FULL: full")
		}
		if err := order(h, "queue-2"); status.Code(err) != codes.ResourceExhausted {
			t.Fatalf("want ResourceExhausted, got %v", err)
		}
	})

	t.Run("a broken queue does not stop orders", func(t *testing.T) {
		h := newTestHarness()
		h.promo.onAdmitCheckout = func(context.Context, *promotionv1.AdmitCheckoutRequest) (*promotionv1.AdmitCheckoutResponse, error) {
			return nil, status.Error(codes.Unavailable, "redis down")
		}
		if err := order(h, "queue-3"); err != nil {
			t.Fatalf("order with the queue down: %v", err)
		}
	})
}
