package service

import (
	"strings"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
)

func TestCreateShipment_PopulatesOrderCode(t *testing.T) {
	t.Run("SellerShipOrder_and_UpdateOrderAddress", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")

		ord := createTestCODOrder(t, h, "buyer-1", "idem-ship-order-code-1")
		wantCode := ord.GetOrderCode()
		if !strings.HasPrefix(wantCode, "NM-") {
			t.Fatalf("expected NM- order code, got %q", wantCode)
		}

		// 1. SellerShipOrder (lifecycle.go)
		if _, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
			OrderId: ord.GetId(),
			ShopId:  "shop-1",
		}); err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
		if len(h.shipping.createShipCalls) != 1 {
			t.Fatalf("expected 1 CreateShipment call after SellerShipOrder, got %d", len(h.shipping.createShipCalls))
		}
		if got := h.shipping.createShipCalls[0].GetOrderCode(); got != wantCode {
			t.Fatalf("SellerShipOrder CreateShipment.OrderCode = %q, want %q", got, wantCode)
		}

		// 2. UpdateOrderAddress shipment recreation (address_update.go)
		addrNew := registerBuyerAddr(
			h, "addr-upd-code", "buyer-1", "Nguyen Van A", "0901234567",
			"79", "TP. Ho Chi Minh", "26735", "Phuong Tan Dinh", "99 Hai Ba Trung",
		)
		if _, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:        ord.GetId(),
			AddressId:      addrNew,
			IdempotencyKey: "idem-upd-addr-order-code-1",
		}); err != nil {
			t.Fatalf("UpdateOrderAddress: %v", err)
		}
		if len(h.shipping.createShipCalls) != 2 {
			t.Fatalf("expected 2 CreateShipment calls after UpdateOrderAddress, got %d", len(h.shipping.createShipCalls))
		}
		if got := h.shipping.createShipCalls[1].GetOrderCode(); got != wantCode {
			t.Fatalf("UpdateOrderAddress CreateShipment.OrderCode = %q, want %q", got, wantCode)
		}
	})

	t.Run("BatchShipOrders", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		ord := createTestCODOrder(t, h, "buyer-1", "idem-batch-order-code-1")
		wantCode := ord.GetOrderCode()
		if !strings.HasPrefix(wantCode, "NM-") {
			t.Fatalf("expected NM- order code, got %q", wantCode)
		}

		h.shipping.onCreateShipment = func(req *shippingv1.CreateShipmentRequest) (*shippingv1.CreateShipmentResponse, error) {
			return &shippingv1.CreateShipmentResponse{
				Queued: true,
				JobId:  "job-" + req.GetOrderId(),
			}, nil
		}

		resp, err := h.svc.BatchShipOrders(sellerCtx, &orderv1.BatchShipOrdersRequest{
			OrderIds: []string{ord.GetId()},
		})
		if err != nil {
			t.Fatalf("BatchShipOrders: %v", err)
		}
		if resp.GetQueuedCount() != 1 {
			t.Fatalf("expected queued_count=1, got %+v", resp)
		}
		if len(h.shipping.createShipCalls) != 1 {
			t.Fatalf("expected 1 CreateShipment call from BatchShipOrders, got %d", len(h.shipping.createShipCalls))
		}
		req := h.shipping.createShipCalls[0]
		if !req.GetEnqueueOnly() {
			t.Fatalf("BatchShipOrders CreateShipment.EnqueueOnly = false, want true")
		}
		if got := req.GetOrderCode(); got != wantCode {
			t.Fatalf("BatchShipOrders CreateShipment.OrderCode = %q, want %q", got, wantCode)
		}
	})
}
