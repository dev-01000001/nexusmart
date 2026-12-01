package service

import (
	"context"
	"encoding/json"
	"io"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCS04_SellerConfirmOrder_EmitsOrderPreparingOutboxOnce(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	checkoutResp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey:   "uc-s04-confirm-outbox",
		AddressId:        "addr-buyer-1",
		Items:            []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		SalesChannel:     SalesChannelStorefront,
		StorefrontShopId: "shop-1",
	})
	if err != nil || len(checkoutResp.GetOrders()) != 1 {
		t.Fatalf("CreateCheckout: resp=%+v err=%v", checkoutResp, err)
	}
	ord := checkoutResp.GetOrders()[0]

	// Drain outbox wakeup signal from CreateCheckout before testing SellerConfirmOrder.
	select {
	case <-h.svc.OutboxTrigger():
	default:
	}

	confResp, err := h.svc.SellerConfirmOrder(sellerCtx, &orderv1.SellerConfirmOrderRequest{
		OrderId: ord.GetId(),
		ShopId:  "shop-1",
	})
	if err != nil {
		t.Fatalf("SellerConfirmOrder: %v", err)
	}
	if confResp.GetOrder().GetStatus() != orderv1.OrderStatus_ORDER_STATUS_PREPARING {
		t.Fatalf("status = %v, want PREPARING", confResp.GetOrder().GetStatus())
	}
	select {
	case <-h.svc.OutboxTrigger():
	default:
		t.Fatalf("expected SellerConfirmOrder to notify OutboxTrigger after commit")
	}

	var preparingCount int
	var gotPayload events.OrderPreparingPayload
	for _, ev := range h.store.OutboxEvents() {
		if ev.EventType == events.SubjectOrderPreparing {
			preparingCount++
			if err := json.Unmarshal(ev.PayloadJSON, &gotPayload); err != nil {
				t.Fatalf("unmarshal order.preparing payload: %v", err)
			}
		}
	}
	if preparingCount != 1 {
		t.Fatalf("order.preparing outbox count = %d, want 1", preparingCount)
	}
	if gotPayload.OrderID != ord.GetId() ||
		gotPayload.OrderCode != ord.GetOrderCode() ||
		gotPayload.BuyerID != "buyer-1" ||
		gotPayload.ShopID != "shop-1" ||
		gotPayload.StorefrontShopID != "shop-1" ||
		gotPayload.PaymentMethod != "COD" ||
		gotPayload.TotalPayableVND != ord.GetTotalPayableVnd() {
		t.Fatalf("unexpected order.preparing payload: %+v", gotPayload)
	}

	// Repeat confirm on already PREPARING order must not emit another event.
	if _, err := h.svc.SellerConfirmOrder(sellerCtx, &orderv1.SellerConfirmOrderRequest{
		OrderId: ord.GetId(),
		ShopId:  "shop-1",
	}); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("repeat SellerConfirmOrder = %v, want FailedPrecondition", err)
	}

	preparingCount = 0
	for _, ev := range h.store.OutboxEvents() {
		if ev.EventType == events.SubjectOrderPreparing {
			preparingCount++
		}
	}
	if preparingCount != 1 {
		t.Fatalf("order.preparing outbox count after repeat = %d, want 1", preparingCount)
	}
}

func TestUCS04_SellerConfirmOrder_PostgresOutboxAtomic(t *testing.T) {
	pgStore, pool := openTempPostgresStoreForService(t)
	h := newTestHarness()
	svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-ucs04", logger.WithWriter(io.Discard)))

	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	checkoutResp, err := svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey:   "uc-s04-pg-confirm-outbox",
		AddressId:        "addr-buyer-1",
		Items:            []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		SalesChannel:     SalesChannelStorefront,
		StorefrontShopId: "shop-1",
	})
	if err != nil || len(checkoutResp.GetOrders()) != 1 {
		t.Fatalf("CreateCheckout: resp=%+v err=%v", checkoutResp, err)
	}
	ord := checkoutResp.GetOrders()[0]

	if _, err := svc.SellerConfirmOrder(sellerCtx, &orderv1.SellerConfirmOrderRequest{
		OrderId: ord.GetId(),
		ShopId:  "shop-1",
	}); err != nil {
		t.Fatalf("SellerConfirmOrder: %v", err)
	}

	var count int
	var payloadRaw []byte
	if err := pool.QueryRow(context.Background(), `
		SELECT COUNT(*), COALESCE((array_agg(payload_json))[1], '{}'::jsonb)
		FROM outbox_events
		WHERE event_type = 'order.preparing' AND payload_json->>'order_id' = $1
	`, ord.GetId()).Scan(&count, &payloadRaw); err != nil {
		t.Fatalf("query outbox_events: %v", err)
	}
	if count != 1 {
		t.Fatalf("postgres order.preparing count = %d, want 1", count)
	}
	var got events.OrderPreparingPayload
	if err := json.Unmarshal(payloadRaw, &got); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if got.OrderID != ord.GetId() || got.OrderCode != ord.GetOrderCode() || got.BuyerID != "buyer-1" || got.ShopID != "shop-1" || got.StorefrontShopID != "shop-1" {
		t.Fatalf("unexpected postgres order.preparing payload: %+v", got)
	}

	// Repeat confirm must fail and NOT add a second outbox row.
	if _, err := svc.SellerConfirmOrder(sellerCtx, &orderv1.SellerConfirmOrderRequest{
		OrderId: ord.GetId(),
		ShopId:  "shop-1",
	}); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("repeat SellerConfirmOrder = %v, want FailedPrecondition", err)
	}
	if err := pool.QueryRow(context.Background(), `
		SELECT COUNT(*) FROM outbox_events WHERE event_type = 'order.preparing' AND payload_json->>'order_id' = $1
	`, ord.GetId()).Scan(&count); err != nil {
		t.Fatalf("re-count outbox_events: %v", err)
	}
	if count != 1 {
		t.Fatalf("postgres order.preparing count after repeat = %d, want 1", count)
	}
}
