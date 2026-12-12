package tools_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type multiOrderGateway struct {
	orders []map[string]any
}

func (g *multiOrderGateway) ListBuyerOrders(_ context.Context, _, _, _ string) ([]map[string]any, error) {
	return g.orders, nil
}
func (g *multiOrderGateway) GetOrder(_ context.Context, _, orderID string) (map[string]any, error) {
	for _, o := range g.orders {
		if o["order_code"] == orderID || o["id"] == orderID {
			return o, nil
		}
	}
	return nil, nil
}
func (g *multiOrderGateway) AddCartItem(context.Context, string, string, int32) (map[string]any, error) {
	return nil, nil
}
func (g *multiOrderGateway) GetCart(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *multiOrderGateway) ListShopVouchers(context.Context, string, string, int64) ([]map[string]any, error) {
	return nil, nil
}
func (g *multiOrderGateway) ListSellerOrders(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *multiOrderGateway) GetSellerBalance(context.Context, string) (map[string]any, error) {
	return nil, nil
}
func (g *multiOrderGateway) ListSellerProducts(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *multiOrderGateway) CreateChatConversation(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}

func TestUCAI03_GetOrderStatusMultipleOrdersReturnsSelectionChoices(t *testing.T) {
	t.Parallel()

	gw := &multiOrderGateway{
		orders: []map[string]any{
			{"id": "uuid-1", "order_code": "NM-20261208-AAA11111", "status": "SHIPPING", "total_payable_vnd": int64(358000), "shop_id": "shop-1", "storefront_shop_id": "shop-1", "sales_channel": "STOREFRONT"},
			{"id": "uuid-2", "order_code": "NM-20261207-BBB22222", "status": "COMPLETED", "total_payable_vnd": int64(229000), "shop_id": "shop-1", "storefront_shop_id": "shop-1", "sales_channel": "STOREFRONT"},
			{"id": "uuid-3", "order_code": "NM-20261206-CCC33333", "status": "CONFIRMED", "total_payable_vnd": int64(189000), "shop_id": "shop-1", "storefront_shop_id": "shop-1", "sales_channel": "STOREFRONT"},
		},
	}

	reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
	cc := tools.CallContext{UserID: "buyer-1", UserRole: "buyer", ShopID: "shop-1", RawBearer: "jwt-buyer"}

	// 1. Ambiguous query (no order_id) with > 1 matching orders => needs_selection=true + concise NM- choices.
	res := reg.Execute(context.Background(), cc, tools.ToolGetOrderStatus, map[string]any{})
	if !res.OK {
		t.Fatalf("expected OK result, got %+v", res)
	}
	needsSel, _ := res.Data["needs_selection"].(bool)
	if !needsSel {
		t.Fatalf("expected Data[needs_selection]=true when >1 matching orders, got Data=%+v", res.Data)
	}
	rawChoices, ok := res.Data["choices"]
	if !ok || rawChoices == nil {
		t.Fatalf("expected Data[choices] with short NM- options, got Data=%+v", res.Data)
	}
	b, _ := json.Marshal(rawChoices)
	var choices []map[string]any
	if err := json.Unmarshal(b, &choices); err != nil {
		t.Fatalf("unmarshal choices: %v", err)
	}
	if len(choices) != 3 {
		t.Fatalf("expected 3 choices, got %d: %+v", len(choices), choices)
	}
	if choices[0]["order_code"] != "NM-20261208-AAA11111" {
		t.Fatalf("expected first choice order_code NM-20261208-AAA11111, got %+v", choices[0])
	}
	if prompt, _ := res.Data["prompt"].(string); prompt == "" {
		t.Fatalf("expected non-empty selection prompt in Data[prompt]")
	}

	// 2. Single matching order => NO disambiguation needed.
	gwSingle := &multiOrderGateway{orders: gw.orders[:1]}
	regSingle := tools.NewRegistry(nil, nil, gwSingle, testGuardrail{}, nil)
	resSingle := regSingle.Execute(context.Background(), cc, tools.ToolGetOrderStatus, map[string]any{})
	if !resSingle.OK {
		t.Fatalf("expected single order OK, got %+v", resSingle)
	}
	if ns, _ := resSingle.Data["needs_selection"].(bool); ns {
		t.Fatalf("single order must not set needs_selection=true, got Data=%+v", resSingle.Data)
	}

	// 3. Explicit order_id => direct order detail, NO disambiguation needed.
	resExplicit := reg.Execute(context.Background(), cc, tools.ToolGetOrderStatus, map[string]any{
		"order_id": "NM-20261208-AAA11111",
	})
	if !resExplicit.OK {
		t.Fatalf("expected explicit order_id lookup OK, got %+v", resExplicit)
	}
	if ns, _ := resExplicit.Data["needs_selection"].(bool); ns {
		t.Fatalf("explicit order_id lookup must not set needs_selection=true")
	}
}
