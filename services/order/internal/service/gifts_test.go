package service

import (
	"context"
	"slices"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/invoicepdf"
	"github.com/nexusmart/core/services/order/internal/store"
)

// newGiftHarness sells sku-1 in shop-1 with "buy 2 get 1" of the same SKU and a mouse pad on top.
func newGiftHarness() *testHarness {
	h := newTestHarness()
	h.product.skus["sku-pad"] = &productv1.SKU{
		Id: "sku-pad", ProductId: "prod-pad", ShopId: "shop-1", ProductName: "Lót chuột", Name: "Đen",
		PriceVnd: 90000, Stock: 5, AvailableStock: 5, CommissionRateBps: 500, IsActive: true,
	}
	h.promo.gifts = []*promotionv1.GiftItem{
		{GiftProgramId: "gp-same", ShopId: "shop-1", SkuId: "sku-1", Quantity: 1, EntitledQuantity: 1},
		{GiftProgramId: "gp-pad", ShopId: "shop-1", SkuId: "sku-pad", Quantity: 2, EntitledQuantity: 2},
	}
	return h
}

func giftCheckout(h *testHarness, idemKey string, expected ...*orderv1.ExpectedGift) (*orderv1.CreateCheckoutResponse, error) {
	h.cart.cart.ShopGroups = h.cart.cart.ShopGroups[:1]
	h.cart.cart.ShopGroups[0].Items[0].Quantity = 2
	return h.svc.CreateCheckout(ctxWithUser("buyer-1", "buyer", ""), &orderv1.CreateCheckoutRequest{
		IdempotencyKey: idemKey, BuyerId: "buyer-1", AddressId: "addr-buyer-1", FromCart: true,
		PaymentMethod: orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD, ExpectedGifts: expected,
	})
}

func TestCheckoutGifts_AreFreeRowsHeldInStock(t *testing.T) {
	h := newGiftHarness()
	var held []*productv1.StockReservationItem
	h.product.onReserve = func(_ context.Context, req *productv1.ReserveStockRequest) { held = req.GetItems() }

	resp, err := giftCheckout(h, "idem-gift",
		&orderv1.ExpectedGift{GiftProgramId: "gp-same", SkuId: "sku-1", Quantity: 1},
		&orderv1.ExpectedGift{GiftProgramId: "gp-pad", SkuId: "sku-pad", Quantity: 1}) // One more than promised is fine.
	if err != nil {
		t.Fatalf("CreateCheckout: %v", err)
	}

	units := map[string]int32{}
	for _, it := range held {
		units[it.GetSkuId()] += it.GetQuantity()
	}
	if units["sku-1"] != 3 || units["sku-pad"] != 2 {
		t.Fatalf("held stock = %v, want 3 sku-1 and 2 sku-pad", units)
	}
	resolved, reserved := h.promo.resolveGiftsReqs[0], h.promo.reserveReqs[0]
	if len(reserved.GetGiftItems()) != 2 || !proto.Equal(resolved.GetShopItems()[0].GetItems()[0], reserved.GetShopItems()[0].GetItems()[0]) {
		t.Fatalf("reserved gifts %v from lines %v, resolved from %v", reserved.GetGiftItems(), reserved.GetShopItems(), resolved.GetShopItems())
	}

	ord := resp.GetOrders()[0]
	if ord.GetSubtotalVnd() != 2000000 || ord.GetTotalPayableVnd() != 2000000+ord.GetShippingFeeVnd() {
		t.Fatalf("gifts changed the amounts: subtotal %d, total %d", ord.GetSubtotalVnd(), ord.GetTotalPayableVnd())
	}
	agg, err := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	if agg.Order.CommissionVND != 100000 {
		t.Fatalf("commission = %d, want 5%% of the paid goods", agg.Order.CommissionVND)
	}
	if len(ord.GetItems()) != 3 {
		t.Fatalf("order rows = %v", ord.GetItems())
	}
	for i, want := range []struct {
		sku, program string
		qty          int32
		unit, total  int64
	}{{"sku-1", "", 2, 1000000, 2000000}, {"sku-1", "gp-same", 1, 1000000, 0}, {"sku-pad", "gp-pad", 2, 90000, 0}} {
		it := ord.GetItems()[i]
		if it.GetSkuId() != want.sku || it.GetGiftProgramId() != want.program || it.GetQuantity() != want.qty ||
			it.GetUnitPriceVnd() != want.unit || it.GetLineTotalVnd() != want.total || it.GetEffectiveUnitPriceVnd()*int64(want.qty) != want.total {
			t.Fatalf("row %d = %v, want %+v", i, it, want)
		}
	}

	// The buyer pays shipping for what they bought, now and when they change the address later.
	atCheckout := h.shipping.calculateFeeReqs[0].GetWeightGrams()
	explicit, fallbackQty, err := summarizeOrderFeeWeight(agg.Items)
	if err != nil || atCheckout != 1600 || explicit != atCheckout || fallbackQty != 0 {
		t.Fatalf("fee weight at checkout %d, on address change %d+%d units (%v), want 1600 both times", atCheckout, explicit, fallbackQty, err)
	}
	// The parcel itself weighs what is in it; the pad has no weight, so the shop default counts.
	parcel, summary, err := summarizeOrderParcel(agg.Items)
	if err != nil || parcel != 3*800+2*500 || strings.Count(summary, "(quà tặng)") != 2 {
		t.Fatalf("parcel = %d %q (%v)", parcel, summary, err)
	}

	// Only what was bought leaves the cart: the pad may be in it for a later order.
	if got := h.cart.clearCalls; len(got) != 1 || !slices.Equal(got[0], []string{"sku-1"}) {
		t.Fatalf("cleared from cart = %v", got)
	}
	if public := aggregateToPublicOrderSummary(*agg, nil).GetItems(); public[0].GetIsGift() || !public[1].GetIsGift() {
		t.Fatalf("public order items = %v", public)
	}
	if _, err := invoicepdf.Render(invoicepdf.Invoice{Order: ord, ShopName: "Shop"}); err != nil {
		t.Fatalf("invoice with gifts: %v", err)
	}
}

func TestCheckoutGifts_StopsWhenGiftsChange(t *testing.T) {
	promised := &orderv1.ExpectedGift{GiftProgramId: "gp-pad", SkuId: "sku-pad", Quantity: 2}
	outOfStock := status.Error(codes.FailedPrecondition, "INSUFFICIENT_STOCK: not enough available stock")
	for name, tc := range map[string]struct {
		setup    func(*testHarness)
		expected *orderv1.ExpectedGift
		want     string
		reserved bool
	}{
		"fewer gifts than promised": {func(h *testHarness) { h.promo.gifts[1].Quantity = 1 }, promised, "GIFT_CHANGED", false},
		"program gone":              {func(h *testHarness) { h.promo.gifts = nil }, promised, "GIFT_CHANGED", false},
		"gift no longer sold":       {func(h *testHarness) { h.product.skus["sku-pad"].IsActive = false }, promised, "GIFT_CHANGED", false},
		"gift ran out meanwhile":    {func(h *testHarness) { h.product.reserveErr = outOfStock }, nil, "GIFT_CHANGED", true},
		"goods ran out meanwhile": {func(h *testHarness) {
			h.product.reserveErr = outOfStock
			h.product.onReserve = func(context.Context, *productv1.ReserveStockRequest) {
				sku := proto.Clone(h.product.skus["sku-1"]).(*productv1.SKU)
				sku.AvailableStock = 1
				h.product.skus["sku-1"] = sku
			}
		}, nil, "INSUFFICIENT_STOCK", true},
		"promotion refuses": {func(h *testHarness) {
			h.promo.reserveErr = status.Error(codes.FailedPrecondition, "GIFT_CHANGED: program ended")
		}, nil, "GIFT_CHANGED", true},
		"lookup down": {func(h *testHarness) { h.promo.resolveGiftsErr = status.Error(codes.Unavailable, "down") }, nil, "load gift programs", false},
	} {
		t.Run(name, func(t *testing.T) {
			h := newGiftHarness()
			tc.setup(h)
			var expected []*orderv1.ExpectedGift
			if tc.expected != nil {
				expected = append(expected, tc.expected)
			}
			_, err := giftCheckout(h, "idem-changed", expected...)
			if !strings.HasPrefix(status.Convert(err).Message(), tc.want) {
				t.Fatalf("err = %v, want %s", err, tc.want)
			}
			if got := len(h.product.reserveCalls) > 0; got != tc.reserved {
				t.Fatalf("stock reservation attempted = %v, want %v", got, tc.reserved)
			}
			if h.product.reserveErr == nil && len(h.product.reserveCalls) != len(h.product.releaseCalls) {
				t.Fatalf("held stock %v, gave back %v", h.product.reserveCalls, h.product.releaseCalls)
			}
			if len(h.payment.createCalls) != 0 {
				t.Fatal("a rejected checkout created a payment")
			}
		})
	}

	t.Run("gift no longer sold and nobody was promised it", func(t *testing.T) {
		h := newGiftHarness()
		h.product.skus["sku-pad"].IsActive = false
		resp, err := giftCheckout(h, "idem-inactive")
		if err != nil {
			t.Fatalf("CreateCheckout: %v", err)
		}
		if items := resp.GetOrders()[0].GetItems(); len(items) != 2 {
			t.Fatalf("order rows = %v", items)
		}
	})
}

func TestExchange_ReplacesGiftsOfTheSameProductOnly(t *testing.T) {
	h := newGiftHarness()
	blue := proto.Clone(h.product.skus["sku-1"]).(*productv1.SKU)
	blue.Id = "sku-1-blue"
	h.product.skus["sku-1-blue"] = blue
	white := proto.Clone(h.product.skus["sku-pad"]).(*productv1.SKU)
	white.Id = "sku-pad-white"
	h.product.skus["sku-pad-white"] = white
	agg := &store.OrderAggregate{Order: db.Order{ShopID: "shop-1"}, Items: []db.OrderItem{
		{SKUID: "sku-1", ProductID: "prod-1", Quantity: 2, UnitPriceVND: 1000000},
		{SKUID: "sku-1", ProductID: "prod-1", Quantity: 1, UnitPriceVND: 1000000, GiftProgramID: "gp-same"},
		{SKUID: "sku-pad", ProductID: "prod-pad", Quantity: 2, UnitPriceVND: 90000, GiftProgramID: "gp-pad"},
	}}
	if _, qty, err := h.svc.validateExchangeSKU(context.Background(), agg, "sku-1-blue", true); err != nil || qty != 3 {
		t.Fatalf("exchange = %d units (%v), want the 2 bought and the free one", qty, err)
	}
	if _, _, err := h.svc.validateExchangeSKU(context.Background(), agg, "sku-pad-white", true); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("exchanging a gift on its own: %v", err)
	}
}
