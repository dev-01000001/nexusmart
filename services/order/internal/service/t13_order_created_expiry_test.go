package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func findOrderCreatedOutbox(t *testing.T, outbox []db.OutboxEvent, orderID string) (db.OutboxEvent, map[string]any) {
	t.Helper()
	for _, ev := range outbox {
		if ev.EventType != events.SubjectOrderCreated {
			continue
		}
		var raw map[string]any
		if err := json.Unmarshal(ev.PayloadJSON, &raw); err != nil {
			t.Fatalf("unmarshal order.created payload: %v", err)
		}
		if raw["order_id"] == orderID {
			return ev, raw
		}
	}
	t.Fatalf("order.created outbox event not found for order_id=%s", orderID)
	return db.OutboxEvent{}, nil
}

func TestT13_OrderCreatedPayload_PaymentExpiresAt(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	t.Run("VietQR_MatchesWatchdogDeadline", func(t *testing.T) {
		h := newTestHarness()
		// Non-default 23-minute expiry proves order.created uses the authoritative
		// payment expiry persisted for the watchdog rather than a hardcoded constant.
		h.methodConfigs.SetConfig(PaymentMethodConfig{
			Method:        "VIETQR",
			Enabled:       true,
			ExpiryMinutes: 23,
			MinOrderVND:   1000,
			MaxOrderVND:   100_000_000,
		})
		now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t13-vietqr-1",
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil || len(resp.GetOrders()) != 1 {
			t.Fatalf("CreateCheckout(VIETQR): resp=%+v err=%v", resp, err)
		}
		ordID := resp.GetOrders()[0].GetId()
		agg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if agg.Order.PaymentExpiresAt == nil {
			t.Fatal("expected persisted orders.payment_expires_at for VietQR order")
		}
		wantExp := now.Add(23 * time.Minute).UTC()
		if !agg.Order.PaymentExpiresAt.Equal(wantExp) {
			t.Fatalf("orders.payment_expires_at = %v, want %v", agg.Order.PaymentExpiresAt, wantExp)
		}

		_, raw := findOrderCreatedOutbox(t, h.store.OutboxEvents(), ordID)
		if raw["payment_method"] != "VIETQR" || raw["buyer_id"] != "buyer-1" || raw["shop_id"] != "shop-1" {
			t.Fatalf("unexpected existing order.created fields: %v", raw)
		}
		gotExpRaw, exists := raw["payment_expires_at"]
		if !exists {
			t.Fatalf("VietQR order.created payload must contain payment_expires_at, got raw=%v", raw)
		}
		gotExpStr, ok := gotExpRaw.(string)
		if !ok || !strings.HasSuffix(gotExpStr, "Z") {
			t.Fatalf("payment_expires_at must be RFC3339 UTC string, got %#v", gotExpRaw)
		}
		parsed, err := time.Parse(time.RFC3339, gotExpStr)
		if err != nil {
			t.Fatalf("time.Parse(RFC3339, %q): %v", gotExpStr, err)
		}
		if gotExpStr != agg.Order.PaymentExpiresAt.UTC().Format(time.RFC3339) || !parsed.Equal(agg.Order.PaymentExpiresAt.UTC()) {
			t.Fatalf("order.created payment_expires_at = %q, want watchdog deadline %q",
				gotExpStr, agg.Order.PaymentExpiresAt.UTC().Format(time.RFC3339))
		}
	})

	t.Run("VietQR_WatchdogUsesExactSameDeadline", func(t *testing.T) {
		h := newTestHarness()
		h.methodConfigs.SetConfig(PaymentMethodConfig{
			Method:        "VIETQR",
			Enabled:       true,
			ExpiryMinutes: 15,
			MinOrderVND:   1000,
			MaxOrderVND:   100_000_000,
		})
		// Place checkout 20 minutes in the past so orders.payment_expires_at = now + 15m is already expired.
		checkoutNow := time.Now().UTC().Truncate(time.Second).Add(-20 * time.Minute)
		h.svc.nowFn = func() time.Time { return checkoutNow }

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t13-vietqr-wd-1",
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil || len(resp.GetOrders()) != 1 {
			t.Fatalf("CreateCheckout(VIETQR): resp=%+v err=%v", resp, err)
		}
		ordID := resp.GetOrders()[0].GetId()
		agg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		_, raw := findOrderCreatedOutbox(t, h.store.OutboxEvents(), ordID)
		if raw["payment_expires_at"] != agg.Order.PaymentExpiresAt.UTC().Format(time.RFC3339) {
			t.Fatalf("order.created payment_expires_at = %v, want %q",
				raw["payment_expires_at"], agg.Order.PaymentExpiresAt.UTC().Format(time.RFC3339))
		}

		// Watchdog scans orders.payment_expires_at <= NOW() and picks up this exact group.
		cands, err := h.store.FindExpiredPendingGroups(context.Background(), 10)
		if err != nil {
			t.Fatalf("FindExpiredPendingGroups: %v", err)
		}
		if len(cands) != 1 || cands[0].CheckoutGroupID != resp.GetCheckoutGroupId() {
			t.Fatalf("expected watchdog to pick up expired checkout_group_id=%s, got %+v", resp.GetCheckoutGroupId(), cands)
		}
	})

	t.Run("ZaloPay_MatchesWatchdogDeadline", func(t *testing.T) {
		h := newTestHarness()
		h.methodConfigs.SetConfig(PaymentMethodConfig{
			Method:        "ZALOPAY",
			Enabled:       true,
			ExpiryMinutes: 18,
			MinOrderVND:   1000,
			MaxOrderVND:   100_000_000,
		})
		now := time.Date(2026, 12, 12, 11, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t13-zalopay-1",
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY,
		})
		if err != nil || len(resp.GetOrders()) != 1 {
			t.Fatalf("CreateCheckout(ZALOPAY): resp=%+v err=%v", resp, err)
		}
		ordID := resp.GetOrders()[0].GetId()
		agg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		_, raw := findOrderCreatedOutbox(t, h.store.OutboxEvents(), ordID)
		want := agg.Order.PaymentExpiresAt.UTC().Format(time.RFC3339)
		if raw["payment_expires_at"] != want {
			t.Fatalf("ZaloPay order.created payment_expires_at = %v, want %q", raw["payment_expires_at"], want)
		}
	})

	t.Run("VietQR_FlashSaleCappedDeadline", func(t *testing.T) {
		h := newTestHarness()
		h.methodConfigs.SetConfig(PaymentMethodConfig{
			Method:        "VIETQR",
			Enabled:       true,
			ExpiryMinutes: 30,
			MinOrderVND:   1000,
			MaxOrderVND:   100_000_000,
		})
		now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }
		flashEnds := now.Add(3 * time.Minute)
		h.promo.flashSales = []*promotionv1.FlashSale{
			{
				Id:       "fs-t13",
				StartsAt: timestamppb.New(now.Add(-10 * time.Minute)),
				EndsAt:   timestamppb.New(flashEnds),
				Items: []*promotionv1.FlashSaleItem{
					{
						Id:            "fsi-t13",
						SkuId:         "sku-1",
						ShopId:        "shop-1",
						FlashPriceVnd: 700000,
						Status:        promotionv1.FlashSaleItemStatus_FLASH_SALE_ITEM_STATUS_APPROVED,
					},
				},
			},
		}
		h.promo.breakdown = &promotionv1.DiscountBreakdown{
			Shops: []*promotionv1.ShopDiscountBreakdown{
				{
					ShopId:               "shop-1",
					FlashSaleDiscountVnd: 300000,
				},
			},
		}

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t13-vietqr-flash-1",
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1, FlashSaleItemId: "fsi-t13"}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil || len(resp.GetOrders()) != 1 {
			t.Fatalf("CreateCheckout(VIETQR+Flash): resp=%+v err=%v", resp, err)
		}
		ordID := resp.GetOrders()[0].GetId()
		agg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if agg.Order.PaymentExpiresAt == nil || !agg.Order.PaymentExpiresAt.Equal(flashEnds) {
			t.Fatalf("expected flash-capped orders.payment_expires_at=%v, got %v", flashEnds, agg.Order.PaymentExpiresAt)
		}
		_, raw := findOrderCreatedOutbox(t, h.store.OutboxEvents(), ordID)
		want := flashEnds.UTC().Format(time.RFC3339)
		if raw["payment_expires_at"] != want {
			t.Fatalf("Flash VietQR order.created payment_expires_at = %v, want %q", raw["payment_expires_at"], want)
		}
	})

	t.Run("COD_OmitsPaymentExpiresAtKey", func(t *testing.T) {
		h := newTestHarness()
		now := time.Date(2026, 12, 12, 13, 0, 0, 0, time.UTC)
		h.svc.nowFn = func() time.Time { return now }

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "t13-cod-1",
			BuyerId:        "buyer-1",
			AddressId:      "addr-buyer-1",
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		})
		if err != nil || len(resp.GetOrders()) != 1 {
			t.Fatalf("CreateCheckout(COD): resp=%+v err=%v", resp, err)
		}
		ordID := resp.GetOrders()[0].GetId()
		agg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if agg.Order.PaymentExpiresAt != nil {
			t.Fatalf("expected nil orders.payment_expires_at for COD order, got %v", agg.Order.PaymentExpiresAt)
		}
		_, raw := findOrderCreatedOutbox(t, h.store.OutboxEvents(), ordID)
		if raw["payment_method"] != "COD" {
			t.Fatalf("unexpected payment_method for COD order: %v", raw)
		}
		if val, exists := raw["payment_expires_at"]; exists {
			t.Fatalf("COD order.created JSON must omit payment_expires_at key, got %v raw=%v", val, raw)
		}
	})
}
