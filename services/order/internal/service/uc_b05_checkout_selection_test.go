package service

import (
	"strings"
	"testing"

	cartv1 "github.com/nexusmart/core/gen/go/nexusmart/cart/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCB05_CheckoutFromCartRejectsWhenNoItemsSelected(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	t.Run("all items unselected returns FailedPrecondition NO_SELECTED_ITEMS without creating order", func(t *testing.T) {
		h := newTestHarness()
		h.cart.cart = &cartv1.Cart{
			UserId: "buyer-1",
			ShopGroups: []*cartv1.CartShopGroup{
				{
					ShopId: "shop-1",
					Items: []*cartv1.CartItem{
						{SkuId: "sku-1", ShopId: "shop-1", Quantity: 1, PriceVnd: 200000, Selected: false},
						{SkuId: "sku-2", ShopId: "shop-1", Quantity: 1, PriceVnd: 300000, Selected: false},
					},
				},
			},
		}

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "ucb05-none-selected-1",
			AddressId:      "addr-buyer-1",
			FromCart:       true,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "NO_SELECTED_ITEMS") {
			t.Fatalf("want FailedPrecondition(NO_SELECTED_ITEMS), got resp=%+v err=%v", resp, err)
		}
		if len(h.product.reserveCalls) != 0 {
			t.Fatalf("expected 0 stock reservations when no items selected, got %d", len(h.product.reserveCalls))
		}
		if len(h.cart.clearCalls) != 0 {
			t.Fatalf("expected 0 cart items cleared when no items selected, got %v", h.cart.clearCalls)
		}
	})

	t.Run("storefront checkout rejects when storefront shop items are all unselected even if another shop has selected items", func(t *testing.T) {
		h := newTestHarness()
		h.cart.cart = &cartv1.Cart{
			UserId: "buyer-1",
			ShopGroups: []*cartv1.CartShopGroup{
				{
					ShopId: "shop-1",
					Items: []*cartv1.CartItem{
						{SkuId: "sku-1", ShopId: "shop-1", Quantity: 1, PriceVnd: 1000000, Selected: false},
					},
				},
				{
					ShopId: "shop-2",
					Items: []*cartv1.CartItem{
						{SkuId: "sku-2", ShopId: "shop-2", Quantity: 1, PriceVnd: 500000, Selected: true},
					},
				},
			},
		}

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey:   "ucb05-storefront-none-selected",
			AddressId:        "addr-buyer-1",
			FromCart:         true,
			SalesChannel:     SalesChannelStorefront,
			StorefrontShopId: "shop-1",
			PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "NO_SELECTED_ITEMS") {
			t.Fatalf("storefront none selected: want FailedPrecondition(NO_SELECTED_ITEMS), got resp=%+v err=%v", resp, err)
		}
	})

	t.Run("only selected items are checked out when cart has mixed selection", func(t *testing.T) {
		h := newTestHarness()
		h.cart.cart = &cartv1.Cart{
			UserId: "buyer-1",
			ShopGroups: []*cartv1.CartShopGroup{
				{
					ShopId: "shop-1",
					Items: []*cartv1.CartItem{
						{SkuId: "sku-1", ShopId: "shop-1", Quantity: 1, PriceVnd: 1000000, Selected: true},
					},
				},
				{
					ShopId: "shop-2",
					Items: []*cartv1.CartItem{
						{SkuId: "sku-2", ShopId: "shop-2", Quantity: 2, PriceVnd: 500000, Selected: false},
					},
				},
			},
		}

		resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "ucb05-mixed-selected",
			AddressId:      "addr-buyer-1",
			FromCart:       true,
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout mixed selection: %v", err)
		}
		if len(resp.GetOrders()) != 1 || len(resp.GetOrders()[0].GetItems()) != 1 || resp.GetOrders()[0].GetItems()[0].GetSkuId() != "sku-1" {
			t.Fatalf("expected only sku-1 checked out, got %+v", resp.GetOrders())
		}
	})
}
