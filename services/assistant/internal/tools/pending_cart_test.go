package tools_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type failingPendingCartStore struct {
	saveErr    error
	consumeErr error
}

func (f *failingPendingCartStore) SavePendingCart(_ context.Context, _, _ string, _ tools.PendingCartAction, _ time.Duration) error {
	return f.saveErr
}

func (f *failingPendingCartStore) ConsumePendingCart(_ context.Context, _, _ string, _ tools.PendingCartAction) (bool, error) {
	return false, f.consumeErr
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

	t.Run("confirmed=true on first turn without pending action does NOT write cart", func(t *testing.T) {
		reg, gw := newPendingCartTestRegistry(clock)
		res := reg.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{
			"sku_id":   "sku-a-1",
			"quantity": 1,
		})
		if !res.OK || !res.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("first turn confirmed=true without pending must return RequiresConfirmation without writing cart: res=%+v calls=%d", res, gw.addCartCalls)
		}
	})

	t.Run("matching pending executes once and second call does NOT write cart", func(t *testing.T) {
		reg, gw := newPendingCartTestRegistry(clock)

		// Turn 1: unconfirmed -> saves pending (sku-a-1, qty=2).
		r1 := reg.Execute(ctx, buyerA, tools.ToolAddToCart, map[string]any{
			"sku_id":   "LINEN-M", // resolved to canonical sku-a-1
			"quantity": 2,
		})
		if !r1.OK || !r1.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("turn 1: want RequiresConfirmation, calls=0; got res=%+v calls=%d", r1, gw.addCartCalls)
		}

		// Turn 2: confirmed with matching (sku-a-1, qty=2) -> writes cart ONCE and consumes pending.
		r2 := reg.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{
			"sku_id":   "sku-a-1",
			"quantity": 2,
		})
		if !r2.OK || r2.RequiresConfirmation || gw.addCartCalls != 1 {
			t.Fatalf("turn 2: want executed once, got res=%+v calls=%d", r2, gw.addCartCalls)
		}

		// Replay / 2nd call with confirmed=true -> pending already consumed -> does NOT write cart.
		r3 := reg.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{
			"sku_id":   "sku-a-1",
			"quantity": 2,
		})
		if !r3.OK || !r3.RequiresConfirmation || gw.addCartCalls != 1 {
			t.Fatalf("2nd call after consumption must NOT write cart: res=%+v calls=%d", r3, gw.addCartCalls)
		}
	})

	t.Run("mismatched sku_id or quantity does NOT write cart", func(t *testing.T) {
		// Mismatched SKU
		reg, gw := newPendingCartTestRegistry(clock)
		_ = reg.Execute(ctx, buyerA, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 1})
		rDiffSKU := reg.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-2", "quantity": 1})
		if !rDiffSKU.OK || !rDiffSKU.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("mismatched sku_id must require confirmation without writing cart: res=%+v calls=%d", rDiffSKU, gw.addCartCalls)
		}

		// Mismatched quantity
		reg2, gw2 := newPendingCartTestRegistry(clock)
		_ = reg2.Execute(ctx, buyerA, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 1})
		rDiffQty := reg2.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 5})
		if !rDiffQty.OK || !rDiffQty.RequiresConfirmation || gw2.addCartCalls != 0 {
			t.Fatalf("mismatched quantity must require confirmation without writing cart: res=%+v calls=%d", rDiffQty, gw2.addCartCalls)
		}
	})

	t.Run("scoped strictly by user_id and shop_id and expires after TTL", func(t *testing.T) {
		curNow := now
		reg, gw := newPendingCartTestRegistry(func() time.Time { return curNow })

		// Save pending for (buyer-a, shop-a).
		_ = reg.Execute(ctx, buyerA, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 1})

		// Different user cannot consume buyer-a's pending action.
		buyerBConfirmed := buyerAConfirmed
		buyerBConfirmed.UserID = "buyer-b"
		rOtherUser := reg.Execute(ctx, buyerBConfirmed, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 1})
		if !rOtherUser.OK || !rOtherUser.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("buyer-b must not consume buyer-a pending action: res=%+v calls=%d", rOtherUser, gw.addCartCalls)
		}

		// Advance clock past 10m TTL -> expired pending cannot execute.
		curNow = curNow.Add(11 * time.Minute)
		rExpired := reg.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{"sku_id": "sku-a-1", "quantity": 1})
		if !rExpired.OK || !rExpired.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("expired pending action must not write cart: res=%+v calls=%d", rExpired, gw.addCartCalls)
		}
	})

	t.Run("store error fails closed without writing cart", func(t *testing.T) {
		reg, gw := newPendingCartTestRegistry(clock, tools.WithPendingCartStore(&failingPendingCartStore{
			saveErr:    errors.New("redis down"),
			consumeErr: errors.New("redis down"),
		}))
		res := reg.Execute(ctx, buyerAConfirmed, tools.ToolAddToCart, map[string]any{
			"sku_id":   "sku-a-1",
			"quantity": 1,
		})
		if !res.OK || !res.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("pending store outage must fail closed without writing cart: res=%+v calls=%d", res, gw.addCartCalls)
		}
	})
}
