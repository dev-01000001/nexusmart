package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type shipDeadlineFixture struct {
	h       *testHarness
	now     time.Time
	orderID string
}

// newPreparingOrder returns a PREPARING order confirmed at fx.now, with a 96h ship deadline.
func newPreparingOrder(t *testing.T, method orderv1.OrderPaymentMethod) *shipDeadlineFixture {
	t.Helper()
	fx := &shipDeadlineFixture{h: newTestHarness(), now: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)}
	fx.h.svc.nowFn = func() time.Time { return fx.now }
	fx.h.svc.cfg.SellerShipHours = 96
	co, err := fx.h.svc.CreateCheckout(ctxWithUser("buyer-1", "buyer", ""), &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "ship-deadline",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  method,
	})
	if err != nil {
		t.Fatalf("CreateCheckout: %v", err)
	}
	ord := co.GetOrders()[0]
	fx.orderID = ord.GetId()
	if method != orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD {
		if err := fx.h.svc.HandlePaymentSucceeded(context.Background(), "evt-ship-deadline", events.PaymentSucceededPayload{
			PaymentID: co.GetPaymentId(), OrderGroupID: co.GetCheckoutGroupId(), AmountVND: ord.GetTotalPayableVnd(),
		}); err != nil {
			t.Fatalf("HandlePaymentSucceeded: %v", err)
		}
	}
	if _, err := fx.h.svc.SellerConfirmOrder(ctxWithUser("seller-1", "seller", "shop-1"), &orderv1.SellerConfirmOrderRequest{OrderId: fx.orderID}); err != nil {
		t.Fatalf("SellerConfirmOrder: %v", err)
	}
	return fx
}

func (fx *shipDeadlineFixture) order(t *testing.T) *store.OrderAggregate {
	t.Helper()
	agg, err := fx.h.store.GetOrderWithDetails(context.Background(), fx.orderID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	return agg
}

func (fx *shipDeadlineFixture) sweep(t *testing.T) int {
	t.Helper()
	n, err := fx.h.svc.ScanAutoCancelUnshippedOrders(context.Background())
	if err != nil {
		t.Fatalf("ScanAutoCancelUnshippedOrders: %v", err)
	}
	return n
}

func (fx *shipDeadlineFixture) ship() error {
	_, err := fx.h.svc.SellerShipOrder(ctxWithUser("seller-1", "seller", "shop-1"), &orderv1.SellerShipOrderRequest{OrderId: fx.orderID})
	return err
}

func TestShipDeadline_AutoCancelsPaidOrderAndRefunds(t *testing.T) {
	fx := newPreparingOrder(t, orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR)
	confirmedAt := store.OrderConfirmedAt(fx.order(t).Order)

	fx.now = confirmedAt.Add(96*time.Hour - time.Second)
	if n := fx.sweep(t); n != 0 {
		t.Fatalf("cancelled %d orders before the deadline", n)
	}
	fx.now = confirmedAt.Add(96 * time.Hour)
	if n := fx.sweep(t); n != 1 {
		t.Fatalf("handled = %d at the deadline, want 1", n)
	}
	if ord := fx.order(t).Order; ord.Status != "CANCELLED" || ord.CancelReason != "seller_ship_timeout" {
		t.Fatalf("status=%q reason=%q", ord.Status, ord.CancelReason)
	}
	if len(fx.h.payment.refundCalls) != 1 {
		t.Fatalf("refund calls = %d, want 1 for a paid order", len(fx.h.payment.refundCalls))
	}
	if len(fx.h.shipping.cancelShipCalls) != 0 {
		t.Fatal("the sweep must not call CancelShipment")
	}
	v := fx.h.user.shopViolationState()
	v.mu.Lock()
	defer v.mu.Unlock()
	if len(v.calls) != 1 || v.calls[0].GetKind() != "ORDER_SHIP_TIMEOUT" || v.calls[0].GetRefId() != fx.orderID {
		t.Fatalf("violations = %+v", v.calls)
	}
}

func TestShipDeadline_KeepsOrders(t *testing.T) {
	cases := map[string]func(t *testing.T, fx *shipDeadlineFixture){
		"with a tracking code": func(t *testing.T, fx *shipDeadlineFixture) {
			if err := fx.ship(); err != nil {
				t.Fatalf("SellerShipOrder: %v", err)
			}
		},
		"with a queued shipment": func(t *testing.T, fx *shipDeadlineFixture) {
			if _, err := fx.h.store.MarkOrderShipmentQueued(context.Background(), store.QueueShipmentParams{OrderID: fx.orderID, Now: fx.now}); err != nil {
				t.Fatalf("MarkOrderShipmentQueued: %v", err)
			}
		},
		"with a shipment being created": func(t *testing.T, fx *shipDeadlineFixture) {
			if _, err := fx.h.store.MarkOrderShipmentCreating(context.Background(), fx.orderID, fx.now); err != nil {
				t.Fatalf("MarkOrderShipmentCreating: %v", err)
			}
		},
		"when the deadline is off": func(_ *testing.T, fx *shipDeadlineFixture) { fx.h.svc.cfg.SellerShipHours = 0 },
		"when the seller ships during the sweep": func(t *testing.T, fx *shipDeadlineFixture) {
			raced := false
			fx.h.svc.store = &raceBeforeCancelStore{Store: fx.h.store, beforeTransition: func(_ context.Context, p store.SingleOrderTransitionParams) {
				if !raced && p.TargetStatus == orderv1.OrderStatus_ORDER_STATUS_CANCELLED {
					raced = true
					if err := fx.ship(); err != nil {
						t.Errorf("concurrent SellerShipOrder: %v", err)
					}
				}
			}}
			t.Cleanup(func() {
				if !raced {
					t.Error("the race hook never ran")
				}
			})
		},
	}
	for name, setup := range cases {
		t.Run(name, func(t *testing.T) {
			fx := newPreparingOrder(t, orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD)
			fx.now = store.OrderConfirmedAt(fx.order(t).Order).Add(97 * time.Hour)
			setup(t, fx)
			if n := fx.sweep(t); n != 0 {
				t.Fatalf("handled = %d, want 0", n)
			}
			if st := fx.order(t).Order.Status; st != "PREPARING" {
				t.Fatalf("status = %q, want PREPARING", st)
			}
			if len(fx.h.shipping.cancelShipCalls) != 0 {
				t.Fatal("the sweep cancelled the seller's shipment")
			}
			v := fx.h.user.shopViolationState()
			v.mu.Lock()
			defer v.mu.Unlock()
			if len(v.calls) != 0 {
				t.Fatalf("violations = %+v, want none", v.calls)
			}
		})
	}
}

func TestActionDeadlineAt_AudienceAndDueBefore(t *testing.T) {
	fx := newPreparingOrder(t, orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD)
	seller := ctxWithUser("seller-1", "seller", "shop-1")
	want := store.OrderConfirmedAt(fx.order(t).Order).Add(96 * time.Hour)

	get := func(ctx context.Context) *orderv1.Order {
		t.Helper()
		res, err := fx.h.svc.GetOrder(ctx, &orderv1.GetOrderRequest{OrderId: fx.orderID})
		if err != nil {
			t.Fatalf("GetOrder: %v", err)
		}
		return res.GetOrder()
	}
	if got := get(seller).GetActionDeadlineAt(); got == nil || !got.AsTime().Equal(want) {
		t.Fatalf("seller deadline = %v, want %v", got, want)
	}
	if got := get(ctxWithUser("admin-1", "admin", "")).GetActionDeadlineAt(); got == nil {
		t.Fatal("admins must see the deadline")
	}
	if got := get(ctxWithUser("buyer-1", "buyer", "")).GetActionDeadlineAt(); got != nil {
		t.Fatalf("buyer sees the deadline: %v", got)
	}

	dueCount := func(at time.Time) int64 {
		t.Helper()
		res, err := fx.h.svc.ListOrders(seller, &orderv1.ListOrdersRequest{RoleScope: "seller", DueBefore: timestamppb.New(at)})
		if err != nil {
			t.Fatalf("ListOrders: %v", err)
		}
		return res.GetTotal()
	}
	if n := dueCount(want.Add(-time.Second)); n != 0 {
		t.Fatalf("due before the deadline = %d, want 0", n)
	}
	if n := dueCount(want); n != 1 {
		t.Fatalf("due at the deadline = %d, want 1", n)
	}

	if err := fx.ship(); err != nil {
		t.Fatalf("SellerShipOrder: %v", err)
	}
	if got := get(seller).GetActionDeadlineAt(); got != nil {
		t.Fatalf("deadline after shipping = %v, want none", got)
	}
	if n := dueCount(want.Add(time.Hour)); n != 0 {
		t.Fatalf("shipped order still listed as due (%d)", n)
	}
}

// The carrier drops the waybill after the first deadline has passed: the sweep must not cancel the order, and the
// seller can create another waybill.
func TestCarrierCancelFreesTheOrderForANewWaybill(t *testing.T) {
	fx := newPreparingOrder(t, orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD)
	fx.h.shipping.onCreateShipment = func(req *shippingv1.CreateShipmentRequest) (*shippingv1.CreateShipmentResponse, error) {
		code := fmt.Sprintf("GHN%d", len(fx.h.shipping.createShipCalls))
		return &shippingv1.CreateShipmentResponse{Shipment: &shippingv1.Shipment{
			OrderId: req.GetOrderId(), CarrierCode: "ghn", TrackingCode: code, LabelUrl: "/labels/" + code,
		}}, nil
	}
	ship := func(shift string) {
		t.Helper()
		if _, err := fx.h.svc.SellerShipOrder(ctxWithUser("seller-1", "seller", "shop-1"), &orderv1.SellerShipOrderRequest{
			OrderId: fx.orderID, PickupShift: shift,
		}); err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
	}
	const note = "Đơn vị vận chuyển đã hủy vận đơn: Không liên hệ được cửa hàng"
	carrierCancels := func(eventID string) {
		t.Helper()
		if err := fx.h.svc.HandleShipmentUpdated(context.Background(), eventID, events.ShipmentUpdatedPayload{
			OrderID: fx.orderID, CarrierCode: "ghn", TrackingCode: "GHN1", Status: "cancelled", Description: note,
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated: %v", err)
		}
	}

	ship("Ca lấy 05-12-2026 (7h00 - 12h00)")
	if got := fx.h.shipping.createShipCalls[0].GetPickupShift(); got != "Ca lấy 05-12-2026 (7h00 - 12h00)" {
		t.Errorf("pickup shift = %q", got)
	}
	fx.now = fx.now.Add(100 * time.Hour)
	carrierCancels("evt-1")
	agg := fx.order(t)
	if ord := agg.Order; ord.Status != "PREPARING" || ord.TrackingCode != "" || ord.LabelURL != "" {
		t.Fatalf("status=%q tracking=%q label=%q", ord.Status, ord.TrackingCode, ord.LabelURL)
	}
	if last := agg.Timeline[len(agg.Timeline)-1]; last.Note != "[cancelled] "+note {
		t.Errorf("timeline note = %q", last.Note)
	}
	if n := fx.sweep(t); n != 0 {
		t.Fatal("the sweep cancelled the order before the seller could ship it again")
	}

	ship("")
	carrierCancels("evt-2") // about the old waybill
	if got := fx.order(t).Order.TrackingCode; got != "GHN2" {
		t.Errorf("tracking code = %q, want the new waybill", got)
	}
	fx.now = fx.now.Add(96 * time.Hour)
	if n := fx.sweep(t); n != 0 {
		t.Error("the sweep cancelled a shipped order")
	}
}
