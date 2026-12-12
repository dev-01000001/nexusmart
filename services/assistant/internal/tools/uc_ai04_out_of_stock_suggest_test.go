package tools_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type oosNoopGateway struct{}

func (oosNoopGateway) ListBuyerOrders(context.Context, string, string, string) ([]map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) GetOrder(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) AddCartItem(context.Context, string, string, int32) (map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) GetCart(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) ListShopVouchers(context.Context, string, string, int64) ([]map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) ListSellerOrders(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) GetSellerBalance(context.Context, string) (map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) ListSellerProducts(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (oosNoopGateway) CreateChatConversation(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}

func TestUCAI04_AddToCartOutOfStockSuggestsSameShopInStockAlternatives(t *testing.T) {
	t.Parallel()

	const shopA = "shop-sai-gon"
	catalog := []retriever.ProductHit{
		{
			ID:          "prod-oos",
			ShopID:      shopA,
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Gió Xám tro",
			MinPriceVND: 429000,
			MaxPriceVND: 429000,
			InStock:     false,
			SKUs: []retriever.SKUHit{
				{ID: "sku-oos-2xl", SKUCode: "SG-AK-2XL", Name: "2XL", PriceVND: 429000, AvailableStock: 0},
			},
		},
		{
			ID:          "prod-alt-1",
			ShopID:      shopA,
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Gió Xanh navy",
			MinPriceVND: 399000,
			MaxPriceVND: 399000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-alt-1-l", SKUCode: "SG-AK1-L", Name: "L", PriceVND: 399000, AvailableStock: 12},
			},
		},
		{
			ID:          "prod-alt-2",
			ShopID:      shopA,
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Dù Chống nắng Đen",
			MinPriceVND: 389000,
			MaxPriceVND: 389000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-alt-2-l", SKUCode: "SG-AK2-L", Name: "L", PriceVND: 389000, AvailableStock: 7},
			},
		},
		{
			ID:          "prod-alt-3",
			ShopID:      shopA,
			CategoryID:  "ao-thun",
			Category:    "Áo thun",
			Name:        "Áo thun Dry-Fit Xanh cổ vịt",
			MinPriceVND: 159000,
			MaxPriceVND: 159000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-alt-3-l", SKUCode: "SG-AT-L", Name: "L", PriceVND: 159000, AvailableStock: 20},
			},
		},
		{
			ID:          "prod-alt-4-extra",
			ShopID:      shopA,
			CategoryID:  "quan-short",
			Category:    "Quần short",
			Name:        "Quần Short Chạy bộ 5 inch",
			MinPriceVND: 219000,
			MaxPriceVND: 219000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-alt-4-l", SKUCode: "SG-QS-L", Name: "L", PriceVND: 219000, AvailableStock: 15},
			},
		},
		{
			ID:          "prod-alt-oos",
			ShopID:      shopA,
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Gió Hết hàng",
			MinPriceVND: 410000,
			MaxPriceVND: 410000,
			InStock:     false,
			SKUs: []retriever.SKUHit{
				{ID: "sku-alt-oos-l", SKUCode: "SG-AKOOS-L", Name: "L", PriceVND: 410000, AvailableStock: 0},
			},
		},
		{
			ID:          "prod-foreign-shop",
			ShopID:      "shop-ha-noi",
			CategoryID:  "ao-khoac",
			Category:    "Áo khoác",
			Name:        "Áo khoác Gió Hà Nội",
			MinPriceVND: 420000,
			MaxPriceVND: 420000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-hn-l", SKUCode: "HN-AK-L", Name: "L", PriceVND: 420000, AvailableStock: 10},
			},
		},
	}

	memRet := retriever.NewInMemoryRetriever(catalog, testGuardrail{})
	reg := tools.NewRegistry(memRet, nil, oosNoopGateway{}, testGuardrail{}, nil)

	res := reg.Execute(context.Background(), tools.CallContext{
		UserID:    "buyer-1",
		UserRole:  "buyer",
		ShopID:    shopA,
		RawBearer: "buyer-jwt",
	}, tools.ToolAddToCart, map[string]any{
		"sku_id":   "sku-oos-2xl",
		"quantity": 1,
	})

	if res.OK || res.RequiresConfirmation {
		t.Fatalf("expected out-of-stock add_to_cart to fail without confirmation, got %+v", res)
	}
	if !strings.Contains(strings.ToLower(res.Error), "hết hàng") {
		t.Fatalf("expected out-of-stock error, got %q", res.Error)
	}

	rawAlts, ok := res.Data["alternatives"]
	if !ok || rawAlts == nil {
		t.Fatalf("expected Data[alternatives] with 2-3 in-stock alternatives, got Data=%+v", res.Data)
	}
	b, err := json.Marshal(rawAlts)
	if err != nil {
		t.Fatalf("marshal alternatives: %v", err)
	}
	var alts []retriever.ProductHit
	if err := json.Unmarshal(b, &alts); err != nil {
		t.Fatalf("unmarshal alternatives: %v", err)
	}
	if len(alts) < 2 || len(alts) > 3 {
		t.Fatalf("expected 2-3 in-stock alternatives, got %d: %+v", len(alts), alts)
	}
	for _, alt := range alts {
		if alt.ShopID != shopA {
			t.Errorf("alternative %s leaked from another shop %q (want %q)", alt.ID, alt.ShopID, shopA)
		}
		if alt.ID == "prod-oos" || alt.ID == "prod-alt-oos" {
			t.Errorf("alternative %s must not be out-of-stock or seed product", alt.ID)
		}
		if !alt.InStock {
			t.Errorf("alternative %s must be in stock", alt.ID)
		}
	}
}
