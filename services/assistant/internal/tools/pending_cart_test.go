package tools_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type spyPendingCartStore struct {
	inner     tools.PendingCartStore
	saveErr   error
	takeErr   error
	saveCalls int
	takeCalls int
}

func (s *spyPendingCartStore) SavePendingCart(ctx context.Context, userID, shopID string, action tools.PendingCartAction, ttl time.Duration) error {
	s.saveCalls++
	if s.saveErr != nil {
		return s.saveErr
	}
	if s.inner != nil {
		return s.inner.SavePendingCart(ctx, userID, shopID, action, ttl)
	}
	return nil
}

func (s *spyPendingCartStore) TakePendingCart(ctx context.Context, userID, shopID string) (tools.PendingCartAction, bool, error) {
	s.takeCalls++
	if s.takeErr != nil {
		return tools.PendingCartAction{}, false, s.takeErr
	}
	if s.inner != nil {
		return s.inner.TakePendingCart(ctx, userID, shopID)
	}
	return tools.PendingCartAction{}, false, nil
}

func newPendingCartTestRegistry(nowFn func() time.Time, opts ...tools.RegistryOption) (*tools.Registry, *mockGateway) {
	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{
			ID:     "prod-a",
			ShopID: "shop-a",
			Name:   "Áo sơ mi Linen",
			SKUs: []retriever.SKUHit{
				{ID: "sku-a-1", SKUCode: "LINEN-M", Name: "M", PriceVND: 320000, AvailableStock: 10},
				{ID: "sku-a-2", SKUCode: "LINEN-L", Name: "L", PriceVND: 990000, AvailableStock: 10},
			},
		},
		{
			ID:     "prod-b",
			ShopID: "shop-b",
			Name:   "Áo khoác Shop B",
			SKUs: []retriever.SKUHit{
				{ID: "sku-b-1", SKUCode: "JACKET-M", Name: "M", PriceVND: 500000, AvailableStock: 10},
			},
		},
	}, testGuardrail{})
	gw := &mockGateway{}
	allOpts := append([]tools.RegistryOption{tools.WithNow(nowFn)}, opts...)
	return tools.NewRegistry(memRet, nil, gw, testGuardrail{}, nil, allOpts...), gw
}

func TestAddToCart_PendingConfirmationBinding(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }

	buyerA := tools.CallContext{
		UserID:    "buyer-a",
		UserRole:  "buyer",
		ShopID:    "shop-a",
		RawBearer: "Bearer buyer-a-jwt",
		Confirmed: false,
	}
	buyerAConfirmed := buyerA
	buyerAConfirmed.Confirmed = true

	t.Run("Execute via LLM ALWAYS requires confirmation even when cc.Confirmed=true", func(t *testing.T) {
		reg, gw := newPendingCartTestRegistry(clock)
		// Even if pending exists, LLM calling Execute must NEVER write cart directly.
		r1 := reg.Execute(ctx, buyerA, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 2})
		if !r1.OK || !r1.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("unconfirmed Execute: res=%+v calls=%d", r1, gw.addCartCalls)
		}
		r2 := reg.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 2})
		if !r2.OK || !r2.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("Execute with Confirmed=true must still require confirmation without mutating cart: res=%+v calls=%d", r2, gw.addCartCalls)
		}
	})

	t.Run("ConfirmPendingAddToCart with no pending returns executed=false without writing cart", func(t *testing.T) {
		reg, gw := newPendingCartTestRegistry(clock)
		_, _, executed := reg.ConfirmPendingAddToCart(ctx, buyerAConfirmed)
		if executed || gw.addCartCalls != 0 {
			t.Fatalf("no pending must not execute: executed=%v calls=%d", executed, gw.addCartCalls)
		}
	})

	t.Run("pending qty=2 executes exact canonical SKU and qty=2 once; second confirm does not write cart", func(t *testing.T) {
		reg, gw := newPendingCartTestRegistry(clock)

		// Turn 1: unconfirmed by sku_code -> resolves canonical sku-a-1 and saves qty=2.
		r1 := reg.Execute(ctx, buyerA, tools.ToolAddToCart, map[string]any{
			"sku_id":   "LINEN-M",
			"quantity": 2,
		})
		if !r1.OK || !r1.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("turn 1: want RequiresConfirmation, calls=0; got res=%+v calls=%d", r1, gw.addCartCalls)
		}

		// Turn 2: server-side confirmation atomically takes and executes (sku-a-1, qty=2) ONCE.
		action, res, executed := reg.ConfirmPendingAddToCart(ctx, buyerAConfirmed)
		if !executed || !res.OK || res.RequiresConfirmation || gw.addCartCalls != 1 {
			t.Fatalf("turn 2: want executed once, got executed=%v res=%+v calls=%d", executed, res, gw.addCartCalls)
		}
		if action.SKUID != "sku-a-1" || action.Quantity != 2 || res.Data["sku_id"] != "sku-a-1" || res.Data["quantity"] != int32(2) {
			t.Fatalf("unexpected confirmed action/data: action=%+v data=%+v", action, res.Data)
		}

		// Replay / 2nd confirm -> pending already consumed -> executed=false, no 2nd cart write.
		_, _, executed2 := reg.ConfirmPendingAddToCart(ctx, buyerAConfirmed)
		if executed2 || gw.addCartCalls != 1 {
			t.Fatalf("2nd confirm after consumption must not write cart: executed2=%v calls=%d", executed2, gw.addCartCalls)
		}
	})

	t.Run("scoped strictly by user_id and shop_id and expires after TTL", func(t *testing.T) {
		curNow := now
		reg, gw := newPendingCartTestRegistry(func() time.Time { return curNow })

		// Save pending for (buyer-a, shop-a).
		_ = reg.Execute(ctx, buyerA, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 2})

		// Different user cannot consume buyer-a's pending action.
		buyerB := buyerAConfirmed
		buyerB.UserID = "buyer-b"
		if _, _, executed := reg.ConfirmPendingAddToCart(ctx, buyerB); executed || gw.addCartCalls != 0 {
			t.Fatalf("buyer-b must not consume buyer-a pending action: executed=%v calls=%d", executed, gw.addCartCalls)
		}

		// Different shop cannot consume buyer-a's pending action from shop-a.
		buyerAOtherShop := buyerAConfirmed
		buyerAOtherShop.ShopID = "shop-b"
		if _, _, executed := reg.ConfirmPendingAddToCart(ctx, buyerAOtherShop); executed || gw.addCartCalls != 0 {
			t.Fatalf("shop-b must not consume shop-a pending action: executed=%v calls=%d", executed, gw.addCartCalls)
		}

		// Advance clock past 10m TTL -> expired pending cannot execute.
		curNow = curNow.Add(11 * time.Minute)
		if _, _, executed := reg.ConfirmPendingAddToCart(ctx, buyerAConfirmed); executed || gw.addCartCalls != 0 {
			t.Fatalf("expired pending action must not write cart: executed=%v calls=%d", executed, gw.addCartCalls)
		}
	})

	t.Run("unauthenticated caller does NOT touch pending store", func(t *testing.T) {
		spy := &spyPendingCartStore{inner: tools.NewMemoryPendingCartStore(clock)}
		reg, gw := newPendingCartTestRegistry(clock, tools.WithPendingCartStore(spy))

		anonCC := tools.CallContext{ShopID: "shop-a", Confirmed: true}
		if _, _, executed := reg.ConfirmPendingAddToCart(ctx, anonCC); executed || gw.addCartCalls != 0 {
			t.Fatalf("anonymous caller must not execute: executed=%v calls=%d", executed, gw.addCartCalls)
		}
		if spy.takeCalls != 0 {
			t.Fatalf("anonymous caller must NOT touch pending store, got takeCalls=%d", spy.takeCalls)
		}
	})

	t.Run("store error fails closed without writing cart", func(t *testing.T) {
		spy := &spyPendingCartStore{
			saveErr: errors.New("redis down"),
			takeErr: errors.New("redis down"),
		}
		reg, gw := newPendingCartTestRegistry(clock, tools.WithPendingCartStore(spy))
		if _, _, executed := reg.ConfirmPendingAddToCart(ctx, buyerAConfirmed); executed || gw.addCartCalls != 0 {
			t.Fatalf("pending store outage must fail closed without writing cart: executed=%v calls=%d", executed, gw.addCartCalls)
		}
	})
}
