package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type stubCartGateway struct{}

func (stubCartGateway) ListBuyerOrders(context.Context, string, string, string) ([]map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) GetOrder(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) AddCartItem(context.Context, string, string, int32) (map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) GetCart(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) ListShopVouchers(context.Context, string, string, int64) ([]map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) ListSellerOrders(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) GetSellerBalance(context.Context, string) (map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) ListSellerProducts(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (stubCartGateway) CreateChatConversation(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}

func TestUCAI04_StreamChatOutOfStockRendersGroundedAlternatives(t *testing.T) {
	const shop = "shop-sai-gon"
	g := guardrail.New()
	catalog := []retriever.ProductHit{
		{
			ID:          "prod-aokhoac-gio",
			ShopID:      shop,
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Gió Xám tro",
			MinPriceVND: 429000,
			MaxPriceVND: 429000,
			InStock:     false,
			SKUs: []retriever.SKUHit{
				{ID: "sku-aokhoac-gio-2xl", SKUCode: "SG-AK-2XL", Name: "2XL", PriceVND: 429000, AvailableStock: 0},
			},
		},
		{
			ID:          "prod-aokhoac-navy",
			ShopID:      shop,
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Gió Xanh navy",
			MinPriceVND: 399000,
			MaxPriceVND: 399000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-aokhoac-navy-l", SKUCode: "SG-AKN-L", Name: "L", PriceVND: 399000, AvailableStock: 10},
			},
		},
		{
			ID:          "prod-aokhoac-den",
			ShopID:      shop,
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Dù Đen",
			MinPriceVND: 389000,
			MaxPriceVND: 389000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-aokhoac-den-l", SKUCode: "SG-AKD-L", Name: "L", PriceVND: 389000, AvailableStock: 8},
			},
		},
	}

	memRet := retriever.NewInMemoryRetriever(catalog, g)
	reg := tools.NewRegistry(memRet, nil, stubCartGateway{}, g, nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(0, 0),
		Guardrail: g,
		Tools:     reg,
		Products:  memRet,
	})

	var out strings.Builder
	var done DoneEventData
	err := svc.StreamChat(context.Background(), tools.CallContext{
		UserID:    "buyer-1",
		UserRole:  "buyer",
		ShopID:    shop,
		RawBearer: "buyer-jwt",
	}, ChatRequest{
		ShopID: shop,
		Messages: []ChatMessage{
			{Role: "user", Content: "Thêm giúp tôi 1 chiếc sku-aokhoac-gio-2xl vào giỏ hàng."},
		},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "token":
			out.WriteString(ev.Data.(TokenEventData).Text)
		case "done":
			done = ev.Data.(DoneEventData)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat: %v", err)
	}
	text := out.String()
	if !strings.Contains(strings.ToLower(text), "hết hàng") {
		t.Fatalf("expected out-of-stock notice, got:\n%s", text)
	}
	if !strings.Contains(text, "Áo khoác Gió Xanh navy") || !strings.Contains(text, "Áo khoác Dù Đen") {
		t.Fatalf("expected in-stock alternative product suggestions in response, got:\n%s", text)
	}
	if len(done.Products) < 2 {
		t.Fatalf("expected DoneEventData.Products to include alternative product cards, got %+v", done.Products)
	}
}
