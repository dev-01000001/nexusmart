package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type qaBuyer12FakeGW struct {
	addCalls   int
	lastBearer string
	lastSKU    string
	lastQty    int32
}

func (g *qaBuyer12FakeGW) ListBuyerOrders(context.Context, string, string, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer12FakeGW) GetOrder(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer12FakeGW) AddCartItem(_ context.Context, rawBearer, skuID string, qty int32) (map[string]any, error) {
	g.addCalls++
	g.lastBearer = rawBearer
	g.lastSKU = skuID
	g.lastQty = qty
	return map[string]any{
		"cart": map[string]any{
			"user_id": "buyer-3",
			"shop_groups": []map[string]any{
				{
					"shop_id": "shop-gom-men-lam",
					"items": []map[string]any{
						{
							"sku_id":       skuID,
							"product_name": "Bộ ấm chén gốm mộc pha trà xanh",
							"quantity":     qty,
							"price_vnd":    int64(520000),
						},
					},
				},
			},
		},
		"clamped_to_stock": false,
	}, nil
}
func (g *qaBuyer12FakeGW) ListSellerOrders(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer12FakeGW) GetCart(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer12FakeGW) ListShopVouchers(context.Context, string, string, int64) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer12FakeGW) GetSellerBalance(context.Context, string) (map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer12FakeGW) ListSellerProducts(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer12FakeGW) CreateChatConversation(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}

func TestQABuyer12_EndToEndAddToCartViaStreamChat(t *testing.T) {
	const (
		shopID     = "shop-gom-men-lam"
		skuUUIDS   = "641e6ea6-25f9-4e3d-a445-589413332388"
		skuUUIDOOS = "752f7fb7-36fa-4e3d-a445-589413332399"
	)

	gr := guardrail.New()
	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{
			ID:          "prod-am-chen",
			ShopID:      shopID,
			Slug:        "bo-am-chen-gom-moc-pha-tra-xanh",
			Name:        "Bộ ấm chén gốm mộc pha trà xanh",
			MinPriceVND: 520000,
			MaxPriceVND: 520000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: skuUUIDS, SKUCode: "GML-AC01-S", Name: "Default", PriceVND: 520000, AvailableStock: 6},
			},
		},
		{
			ID:          "prod-binh-het-hang",
			ShopID:      shopID,
			Slug:        "binh-tra-het-hang",
			Name:        "Bình trà men ngọc cổ",
			MinPriceVND: 450000,
			MaxPriceVND: 450000,
			InStock:     false,
			SKUs: []retriever.SKUHit{
				{ID: skuUUIDOOS, SKUCode: "GML-BT02-OOS", Name: "Default", PriceVND: 450000, AvailableStock: 0},
			},
		},
	}, gr)

	gw := &qaBuyer12FakeGW{}
	reg := tools.NewRegistry(memRet, nil, gw, gr, nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: gr,
		Tools:     reg,
		Quota:     newFakeQuota(),
		Store:     store.NewMemoryStore(),
	})

	cc := tools.CallContext{
		UserID:    "buyer-3",
		UserRole:  "buyer",
		ShopID:    shopID,
		RawBearer: "Bearer buyer-own-jwt",
	}

	runChat := func(prompt string, confirmed bool) (string, []ToolResultEventData) {
		t.Helper()
		var text strings.Builder
		var results []ToolResultEventData
		err := svc.StreamChat(context.Background(), cc, ChatRequest{
			ShopID:    shopID,
			Confirmed: confirmed,
			Messages:  []ChatMessage{{Role: "user", Content: prompt}},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					text.WriteString(tok.Text)
				}
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok {
					results = append(results, tr)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat(%q, confirmed=%v): %v", prompt, confirmed, err)
		}
		return text.String(), results
	}

	t.Run("unconfirmed add by product name searches then asks confirmation without mutating cart", func(t *testing.T) {
		text, results := runChat("Thêm 1 bộ ấm chén gốm mộc pha trà xanh vào giỏ hàng giúp tôi", false)
		if gw.addCalls != 0 {
			t.Fatalf("must not call AddCartItem before confirmation, got %d calls", gw.addCalls)
		}
		var cartRes *ToolResultEventData
		for i := range results {
			if results[i].Name == tools.ToolAddToCart {
				cartRes = &results[i]
			}
		}
		if cartRes == nil || !cartRes.OK || !cartRes.RequiresConfirmation {
			t.Fatalf("expected add_to_cart requires_confirmation tool_result, got %+v", results)
		}
		if cartRes.Data["sku_id"] != skuUUIDS || cartRes.Data["sku_code"] != "GML-AC01-S" {
			t.Errorf("unexpected add_to_cart data: %+v", cartRes.Data)
		}
		if !strings.Contains(text, "xác nhận") || !strings.Contains(text, "Bộ ấm chén gốm mộc pha trà xanh") {
			t.Errorf("expected confirmation text with product name:\n%s", text)
		}
		if strings.Contains(text, "GML-AC01-S") || strings.Contains(text, skuUUIDS) {
			t.Errorf("confirmation text must not leak internal sku_code or raw UUID:\n%s", text)
		}
		if strings.Contains(text, "[Lưu ý xác thực]") {
			t.Errorf("unexpected grounding violation in answer:\n%s", text)
		}
	})

	t.Run("out of stock SKU fails without confirmation", func(t *testing.T) {
		text, results := runChat("Thêm mã SKU GML-BT02-OOS số lượng 1 vào giỏ hàng", false)
		if gw.addCalls != 0 {
			t.Fatalf("must not call AddCartItem for OOS SKU, got %d", gw.addCalls)
		}
		var cartRes *ToolResultEventData
		for i := range results {
			if results[i].Name == tools.ToolAddToCart {
				cartRes = &results[i]
			}
		}
		if cartRes == nil || cartRes.OK || cartRes.RequiresConfirmation {
			t.Fatalf("expected failed add_to_cart without confirmation for OOS SKU, got %+v", results)
		}
		if !strings.Contains(strings.ToLower(text), "hết hàng") {
			t.Errorf("expected out-of-stock message:\n%s", text)
		}
	})

	t.Run("confirmed add by SKU code calls AddCartItem with canonical UUID and buyer JWT", func(t *testing.T) {
		text, results := runChat("Thêm mã SKU GML-AC01-S số lượng 1 vào giỏ hàng", true)
		if gw.addCalls != 1 || gw.lastSKU != skuUUIDS || gw.lastQty != 1 || gw.lastBearer != "Bearer buyer-own-jwt" {
			t.Fatalf("unexpected AddCartItem call: calls=%d sku=%q qty=%d bearer=%q", gw.addCalls, gw.lastSKU, gw.lastQty, gw.lastBearer)
		}
		var cartRes *ToolResultEventData
		for i := range results {
			if results[i].Name == tools.ToolAddToCart {
				cartRes = &results[i]
			}
		}
		if cartRes == nil || !cartRes.OK || cartRes.RequiresConfirmation {
			t.Fatalf("expected confirmed add_to_cart success tool_result, got %+v", results)
		}
		if !strings.Contains(text, "/cart") || !strings.Contains(text, "Bộ ấm chén gốm mộc pha trà xanh") {
			t.Errorf("expected added-to-cart text with /cart and product name:\n%s", text)
		}
		if strings.Contains(text, "GML-AC01-S") || strings.Contains(text, skuUUIDS) {
			t.Errorf("L3: added-to-cart text must not leak SKU code or UUID:\n%s", text)
		}
		if strings.Contains(text, "[Lưu ý xác thực]") {
			t.Errorf("unexpected grounding violation in confirmed answer:\n%s", text)
		}
	})
}
