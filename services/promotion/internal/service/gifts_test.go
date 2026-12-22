package service_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/promotion/internal/service"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

type giftEnv struct {
	svc      *service.PromotionService
	mem      *store.MemoryStore
	products *fakeProductClient
	now      time.Time
}

// newGiftEnv has shop-1 selling a tee and a cap, with a mug to give away, and shop-2 selling a bag.
func newGiftEnv(t *testing.T) *giftEnv {
	t.Helper()
	svc, mem, _ := setupService(t)
	e := &giftEnv{svc: svc, mem: mem, products: newFakeProductClient(), now: time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)}
	svc.SetProductClient(e.products)
	svc.SetClock(func() time.Time { return e.now })
	e.setStock("tee", "shop-1", 100000, 10)
	e.setStock("cap", "shop-1", 50000, 10)
	e.setStock("mug", "shop-1", 30000, 3)
	e.setStock("bag", "shop-2", 200000, 10)
	return e
}

func (e *giftEnv) setStock(id, shopID string, priceVND int64, stock int32) {
	e.products.setSKU(&productv1.SKU{Id: id, ShopId: shopID, ProductId: "prod-" + id, ProductName: "Tên " + id, PriceVnd: priceVND, AvailableStock: stock, IsActive: true})
}

func (e *giftEnv) input(edit func(*promotionv1.GiftProgramInput), skuIDs ...string) *promotionv1.GiftProgramInput {
	in := &promotionv1.GiftProgramInput{
		Name:     "Mua 1 tặng 1",
		StartsAt: timestamppb.New(e.now.Add(-time.Hour)), EndsAt: timestamppb.New(e.now.Add(24 * time.Hour)),
		SkuIds: skuIDs, BuyQuantity: 1, GiftQuantity: 1,
	}
	if edit != nil {
		edit(in)
	}
	return in
}

func (e *giftEnv) create(t *testing.T, edit func(*promotionv1.GiftProgramInput), skuIDs ...string) *promotionv1.GiftProgram {
	t.Helper()
	resp, err := e.svc.CreateGiftProgram(ctxWithRole("seller-1", "seller", "shop-1"), &promotionv1.CreateGiftProgramRequest{Program: e.input(edit, skuIDs...)})
	if err != nil {
		t.Fatalf("CreateGiftProgram: %v", err)
	}
	return resp.GetProgram()
}

func (e *giftEnv) giftedCount(t *testing.T, programID string) int32 {
	t.Helper()
	resp, err := e.svc.ListGiftPrograms(ctxWithRole("seller-1", "seller", "shop-1"), &promotionv1.ListGiftProgramsRequest{})
	if err != nil {
		t.Fatalf("ListGiftPrograms: %v", err)
	}
	for _, p := range resp.GetPrograms() {
		if p.GetId() == programID {
			return p.GetGiftedCount()
		}
	}
	t.Fatalf("program %s not listed", programID)
	return 0
}

func (e *giftEnv) resolve(t *testing.T, userID string, items ...*promotionv1.ShopDiscountInput) []*promotionv1.GiftItem {
	t.Helper()
	resp, err := e.svc.ResolveGifts(ctxWithService("order-service"), &promotionv1.ResolveGiftsRequest{UserId: userID, ShopItems: items})
	if err != nil {
		t.Fatalf("ResolveGifts: %v", err)
	}
	return resp.GetGifts()
}

func (e *giftEnv) reserve(orderID, userID string, gifts []*promotionv1.GiftItem, items ...*promotionv1.ShopDiscountInput) (*promotionv1.ReservePromotionResponse, error) {
	return e.svc.ReservePromotion(ctxWithService("order-service"), &promotionv1.ReservePromotionRequest{
		OrderId: orderID, UserId: userID, ShopItems: items, GiftItems: gifts,
	})
}

func shopCart(shopID, skuID string, quantity int32, unitPriceVND int64) *promotionv1.ShopDiscountInput {
	return &promotionv1.ShopDiscountInput{
		ShopId:      shopID,
		SubtotalVnd: unitPriceVND * int64(quantity),
		Items:       []*promotionv1.DiscountLineItem{{SkuId: skuID, Quantity: quantity, UnitPriceVnd: unitPriceVND}},
	}
}

func assertStatus(t *testing.T, step string, err error, code codes.Code, prefix string) {
	t.Helper()
	st, _ := status.FromError(err)
	if st.Code() != code || !strings.HasPrefix(st.Message(), prefix) {
		t.Fatalf("%s: got %v, want %s %q", step, err, code, prefix)
	}
}

func TestGiftProgram_SellerRules(t *testing.T) {
	e := newGiftEnv(t)
	seller := ctxWithRole("seller-1", "seller", "shop-1")
	p := e.create(t, func(in *promotionv1.GiftProgramInput) { in.TotalLimit = 5 }, "tee")
	if p.GetStatus() != promotionv1.ShopDiscountProgramStatus_SHOP_DISCOUNT_PROGRAM_STATUS_ACTIVE || p.GetSkus()[0].GetProductId() != "prod-tee" {
		t.Fatalf("created program = %v", p)
	}

	for name, tc := range map[string]struct {
		ctx    context.Context
		edit   func(*promotionv1.GiftProgramInput)
		skus   []string
		code   codes.Code
		prefix string
	}{
		"buyer":                  {ctxWithRole("buyer-1", "buyer", ""), nil, []string{"cap"}, codes.PermissionDenied, ""},
		"admin":                  {ctxWithRole("admin-1", "admin", ""), nil, []string{"cap"}, codes.PermissionDenied, ""},
		"anonymous":              {context.Background(), nil, []string{"cap"}, codes.Unauthenticated, ""},
		"no sku":                 {seller, nil, nil, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"another shop's sku":     {seller, nil, []string{"bag"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"another shop's gift":    {seller, func(in *promotionv1.GiftProgramInput) { in.GiftSkuId = "bag" }, []string{"cap"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"unknown gift":           {seller, func(in *promotionv1.GiftProgramInput) { in.GiftSkuId = "nope" }, []string{"cap"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"blank name":             {seller, func(in *promotionv1.GiftProgramInput) { in.Name = "  " }, []string{"cap"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"buys nothing":           {seller, func(in *promotionv1.GiftProgramInput) { in.BuyQuantity = 0 }, []string{"cap"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"window in the past":     {seller, func(in *promotionv1.GiftProgramInput) { in.EndsAt = timestamppb.New(e.now) }, []string{"cap"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"missing window":         {seller, func(in *promotionv1.GiftProgramInput) { in.StartsAt = nil }, []string{"cap"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"limit under one gift":   {seller, func(in *promotionv1.GiftProgramInput) { in.GiftQuantity, in.PerUserLimit = 2, 1 }, []string{"cap"}, codes.InvalidArgument, "INVALID_GIFT_PROGRAM"},
		"sku in another program": {seller, nil, []string{"cap", "tee"}, codes.AlreadyExists, "GIFT_PROGRAM_OVERLAP"},
	} {
		_, err := e.svc.CreateGiftProgram(tc.ctx, &promotionv1.CreateGiftProgramRequest{Program: e.input(tc.edit, tc.skus...)})
		assertStatus(t, name, err, tc.code, tc.prefix)
	}

	// Two gifts out, so the total cannot go below that; other shops cannot see the program at all.
	if _, err := e.reserve("order-1", "buyer-1", e.resolve(t, "buyer-1", shopCart("shop-1", "tee", 2, 100000)), shopCart("shop-1", "tee", 2, 100000)); err != nil {
		t.Fatalf("ReservePromotion: %v", err)
	}
	update := func(ctx context.Context, edit func(*promotionv1.GiftProgramInput)) (*promotionv1.UpdateGiftProgramResponse, error) {
		return e.svc.UpdateGiftProgram(ctx, &promotionv1.UpdateGiftProgramRequest{ProgramId: p.GetId(), Program: e.input(edit, "tee")})
	}
	_, err := update(seller, func(in *promotionv1.GiftProgramInput) { in.TotalLimit = 1 })
	assertStatus(t, "total below gifted", err, codes.InvalidArgument, "INVALID_GIFT_PROGRAM")
	seller2 := ctxWithRole("seller-2", "seller", "shop-2")
	_, err = e.svc.UpdateGiftProgram(seller2, &promotionv1.UpdateGiftProgramRequest{ProgramId: p.GetId(), Program: e.input(nil, "bag")})
	assertStatus(t, "update by another shop", err, codes.NotFound, "")
	_, err = e.svc.EndGiftProgram(seller2, &promotionv1.EndGiftProgramRequest{ProgramId: p.GetId()})
	assertStatus(t, "end by another shop", err, codes.NotFound, "")
	_, err = e.svc.ListGiftPrograms(seller2, &promotionv1.ListGiftProgramsRequest{ShopId: "shop-1"})
	assertStatus(t, "list another shop", err, codes.PermissionDenied, "")

	// A running program keeps its start time.
	updated, err := update(seller, func(in *promotionv1.GiftProgramInput) {
		in.StartsAt, in.GiftSkuId, in.TotalLimit = timestamppb.New(e.now.Add(time.Hour)), "mug", 2
	})
	if err != nil {
		t.Fatalf("UpdateGiftProgram: %v", err)
	}
	if got := updated.GetProgram(); !got.GetStartsAt().AsTime().Equal(p.GetStartsAt().AsTime()) || got.GetGift().GetProductName() != "Tên mug" || got.GetGiftedCount() != 2 {
		t.Fatalf("updated program = %v", got)
	}

	// The public list hides a program with nothing left to give.
	active := func() int {
		resp, err := e.svc.ListActiveGiftPrograms(context.Background(), &promotionv1.ListActiveGiftProgramsRequest{SkuIds: []string{"tee"}})
		if err != nil {
			t.Fatalf("ListActiveGiftPrograms: %v", err)
		}
		return len(resp.GetPrograms())
	}
	if active() != 0 {
		t.Fatal("a program out of gifts is still announced")
	}
	if _, err := update(seller, func(in *promotionv1.GiftProgramInput) { in.GiftSkuId = "mug" }); err != nil {
		t.Fatalf("lift the total limit: %v", err)
	}
	if active() != 1 {
		t.Fatal("a program with gifts is not announced")
	}
	e.setStock("mug", "shop-1", 30000, 0)
	if active() != 0 {
		t.Fatal("a program whose gift is out of stock is still announced")
	}

	for range 2 { // Ending twice is fine.
		ended, err := e.svc.EndGiftProgram(seller, &promotionv1.EndGiftProgramRequest{ProgramId: p.GetId()})
		if err != nil || ended.GetProgram().GetStatus() != promotionv1.ShopDiscountProgramStatus_SHOP_DISCOUNT_PROGRAM_STATUS_ENDED {
			t.Fatalf("EndGiftProgram = %v, %v", ended, err)
		}
	}
	_, err = update(seller, nil)
	assertStatus(t, "update after the end", err, codes.FailedPrecondition, "GIFT_PROGRAM_ENDED")
}

func TestGiftProgram_CheckoutReservesAndRestores(t *testing.T) {
	e := newGiftEnv(t)
	p := e.create(t, func(in *promotionv1.GiftProgramInput) { in.PerUserLimit = 3 }, "tee")
	cart := shopCart("shop-1", "tee", 2, 100000)
	bag := shopCart("shop-2", "bag", 1, 200000)

	preview := func(userID string) *promotionv1.DiscountBreakdown {
		t.Helper()
		resp, err := e.svc.PreviewDiscounts(ctxWithRole(userID, "buyer", ""), &promotionv1.PreviewDiscountsRequest{ShopItems: []*promotionv1.ShopDiscountInput{cart}})
		if err != nil {
			t.Fatalf("PreviewDiscounts: %v", err)
		}
		return resp.GetBreakdown()
	}
	shown := preview("buyer-1")
	if got := shown.GetShops()[0].GetGifts(); len(got) != 1 || got[0].GetQuantity() != 2 || got[0].GetProductName() != "Tên tee" || got[0].GetUnitPriceVnd() != 100000 {
		t.Fatalf("previewed gifts = %v", got)
	}
	if shown.GetFinalPayableVnd() != 200000 {
		t.Fatalf("gifts changed the total: %d", shown.GetFinalPayableVnd())
	}

	// Only order-service resolves gifts: a buyer could otherwise read another buyer's usage.
	_, err := e.svc.ResolveGifts(ctxWithRole("buyer-1", "buyer", ""), &promotionv1.ResolveGiftsRequest{UserId: "buyer-2", ShopItems: []*promotionv1.ShopDiscountInput{cart}})
	assertStatus(t, "resolve as a buyer", err, codes.PermissionDenied, "")
	_, err = e.svc.ResolveGifts(ctxWithService("cart-service"), &promotionv1.ResolveGiftsRequest{UserId: "buyer-1", ShopItems: []*promotionv1.ShopDiscountInput{cart}})
	assertStatus(t, "resolve as another service", err, codes.PermissionDenied, "")

	gifts := e.resolve(t, "buyer-1", cart, bag)
	if len(gifts) != 1 || gifts[0].GetQuantity() != 2 {
		t.Fatalf("resolved gifts = %v", gifts)
	}
	for range 2 { // A replayed checkout reserves once.
		resp, err := e.reserve("order-1", "buyer-1", gifts, cart, bag)
		if err != nil {
			t.Fatalf("ReservePromotion: %v", err)
		}
		if got := resp.GetBreakdown().GetShops()[0].GetGifts(); len(got) != 1 || got[0].GetQuantity() != 2 {
			t.Fatalf("reserved gifts = %v", got)
		}
		if n := e.giftedCount(t, p.GetId()); n != 2 {
			t.Fatalf("gifted = %d, want 2", n)
		}
	}

	// The third unit is this buyer's last one; the fourth is not promised.
	if got := preview("buyer-1").GetShops()[0].GetGifts()[0]; got.GetQuantity() != 1 || got.GetEntitledQuantity() != 2 || got.GetShortageReason() != "USER_LIMIT" {
		t.Fatalf("gifts near the buyer limit = %v", got)
	}
	if got := preview("buyer-2").GetShops()[0].GetGifts()[0]; got.GetQuantity() != 2 {
		t.Fatalf("another buyer's gifts = %v", got)
	}

	release := func(shopID string) {
		t.Helper()
		if _, err := e.svc.ReleasePromotionShop(ctxWithService("order-service"), &promotionv1.ReleasePromotionShopRequest{OrderId: "order-1", ShopId: shopID}); err != nil {
			t.Fatalf("ReleasePromotionShop(%s): %v", shopID, err)
		}
	}
	release("shop-2")
	if n := e.giftedCount(t, p.GetId()); n != 2 {
		t.Fatalf("cancelling the other shop's order returned gifts: gifted = %d", n)
	}
	release("shop-1")
	release("shop-1")
	if n := e.giftedCount(t, p.GetId()); n != 0 {
		t.Fatalf("gifted after cancelling = %d, want 0", n)
	}
	if got := preview("buyer-1").GetShops()[0].GetGifts()[0]; got.GetQuantity() != 2 {
		t.Fatalf("gifts after cancelling = %v", got)
	}

	if _, err := e.reserve("order-2", "buyer-1", e.resolve(t, "buyer-1", cart), cart); err != nil {
		t.Fatalf("ReservePromotion after cancelling: %v", err)
	}
	if _, err := e.svc.ReleasePromotion(ctxWithService("order-service"), &promotionv1.ReleasePromotionRequest{OrderId: "order-2"}); err != nil {
		t.Fatalf("ReleasePromotion: %v", err)
	}
	if n := e.giftedCount(t, p.GetId()); n != 0 {
		t.Fatalf("gifted after a full release = %d, want 0", n)
	}
}

func TestGiftProgram_ReserveRejectsWhatIsNoLongerEarned(t *testing.T) {
	cart := shopCart("shop-1", "tee", 2, 100000)
	seller := ctxWithRole("seller-1", "seller", "shop-1")
	for name, between := range map[string]func(*testing.T, *giftEnv, *promotionv1.GiftProgram, []*promotionv1.GiftItem){
		"program ended": func(t *testing.T, e *giftEnv, p *promotionv1.GiftProgram, _ []*promotionv1.GiftItem) {
			if _, err := e.svc.EndGiftProgram(seller, &promotionv1.EndGiftProgramRequest{ProgramId: p.GetId()}); err != nil {
				t.Fatal(err)
			}
		},
		"program expired": func(_ *testing.T, e *giftEnv, _ *promotionv1.GiftProgram, _ []*promotionv1.GiftItem) {
			e.now = e.now.Add(25 * time.Hour)
		},
		"program made stricter": func(t *testing.T, e *giftEnv, p *promotionv1.GiftProgram, _ []*promotionv1.GiftItem) {
			stricter := e.input(func(in *promotionv1.GiftProgramInput) { in.BuyQuantity = 2 }, "tee")
			if _, err := e.svc.UpdateGiftProgram(seller, &promotionv1.UpdateGiftProgramRequest{ProgramId: p.GetId(), Program: stricter}); err != nil {
				t.Fatal(err)
			}
		},
		"shop suspended": func(t *testing.T, e *giftEnv, _ *promotionv1.GiftProgram, _ []*promotionv1.GiftItem) {
			if _, _, err := e.mem.ProcessShopStatusChangedEvent(context.Background(), "ev-1", "shop.status_changed", "shop-1", true, 1); err != nil {
				t.Fatal(err)
			}
		},
		"more than earned": func(_ *testing.T, _ *giftEnv, _ *promotionv1.GiftProgram, gifts []*promotionv1.GiftItem) {
			gifts[0].Quantity = 3
		},
		"another gift": func(_ *testing.T, _ *giftEnv, _ *promotionv1.GiftProgram, gifts []*promotionv1.GiftItem) {
			gifts[0].SkuId = "mug"
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := newGiftEnv(t)
			p := e.create(t, nil, "tee")
			gifts := e.resolve(t, "buyer-1", cart)
			between(t, e, p, gifts)
			_, err := e.reserve("order-1", "buyer-1", gifts, cart)
			assertStatus(t, "reserve", err, codes.FailedPrecondition, "")
			if name != "shop suspended" { // That one has its own, earlier error.
				assertStatus(t, "reserve", err, codes.FailedPrecondition, "GIFT_CHANGED")
			}
			if n := e.giftedCount(t, p.GetId()); n != 0 {
				t.Fatalf("a rejected order took %d gifts", n)
			}
		})
	}
}

// The reservation runs after the stock is held, so it must repeat the split made when stock was short.
func TestGiftProgram_ReservesTheGiftThatWasStillInStock(t *testing.T) {
	e := newGiftEnv(t)
	p := e.create(t, func(in *promotionv1.GiftProgramInput) { in.BuyQuantity, in.MaxGiftsPerOrder = 2, 1 }, "tee", "cap")
	e.setStock("cap", "shop-1", 50000, 2) // both units are bought, so no cap is left to give
	cart := &promotionv1.ShopDiscountInput{ShopId: "shop-1", Items: []*promotionv1.DiscountLineItem{
		{SkuId: "tee", Quantity: 2}, {SkuId: "cap", Quantity: 2},
	}}
	gifts := e.resolve(t, "buyer-1", cart)
	if len(gifts) != 1 || gifts[0].GetSkuId() != "tee" || gifts[0].GetQuantity() != 1 {
		t.Fatalf("resolved gifts = %v, want 1 tee", gifts)
	}
	if _, err := e.reserve("order-1", "buyer-1", gifts, cart); err != nil {
		t.Fatalf("ReservePromotion: %v", err)
	}
	if n := e.giftedCount(t, p.GetId()); n != 1 {
		t.Fatalf("gifted = %d, want 1", n)
	}
}

func TestGiftProgram_GiftStock(t *testing.T) {
	e := newGiftEnv(t)
	e.create(t, func(in *promotionv1.GiftProgramInput) { in.GiftSkuId = "mug" }, "tee", "cap")
	cart := &promotionv1.ShopDiscountInput{ShopId: "shop-1", SubtotalVnd: 400000, Items: []*promotionv1.DiscountLineItem{
		{SkuId: "tee", Quantity: 3, UnitPriceVnd: 100000},
		{SkuId: "cap", Quantity: 2, UnitPriceVnd: 50000},
	}}
	previewGift := func() *promotionv1.GiftItem {
		t.Helper()
		resp, err := e.svc.PreviewDiscounts(ctxWithRole("buyer-1", "buyer", ""), &promotionv1.PreviewDiscountsRequest{ShopItems: []*promotionv1.ShopDiscountInput{cart}})
		if err != nil {
			t.Fatalf("PreviewDiscounts: %v", err)
		}
		return resp.GetBreakdown().GetShops()[0].GetGifts()[0]
	}

	// Five paid units earn five mugs, but only three are in stock.
	if g := previewGift(); g.GetSkuId() != "mug" || g.GetQuantity() != 3 || g.GetEntitledQuantity() != 5 || g.GetShortageReason() != "OUT_OF_GIFTS" {
		t.Fatalf("gift with 3 in stock = %v", g)
	}
	if gifts := e.resolve(t, "buyer-1", cart); len(gifts) != 1 || gifts[0].GetQuantity() != 3 {
		t.Fatalf("resolved gifts = %v", gifts)
	}

	// A gift the shop stopped selling is not promised, and does not block the order.
	mug := proto.Clone(e.products.skus["mug"]).(*productv1.SKU)
	mug.IsActive = false
	e.products.setSKU(mug)
	if g := previewGift(); g.GetQuantity() != 0 || g.GetShortageReason() != "OUT_OF_GIFTS" {
		t.Fatalf("gift no longer sold = %v", g)
	}
	if gifts := e.resolve(t, "buyer-1", cart); len(gifts) != 0 {
		t.Fatalf("resolved gifts = %v", gifts)
	}
}
