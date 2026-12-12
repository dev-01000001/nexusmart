package llm_test

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/llm"
)

func TestMockProviderRenderSearchProducts_FlashSaleAndRegularSKUs(t *testing.T) {
	t.Parallel()

	p := llm.NewMockProvider(380, 1900)
	req := llm.ChatRequest{
		ShopID:   "shop-bach-dang",
		UserRole: "buyer",
		Messages: []llm.Message{
			{Role: llm.RoleUser, Content: "Áo thun Cotton Compact giá bao nhiêu?"},
			{
				Role:       llm.RoleTool,
				ToolCallID: "tc-1",
				ToolName:   "search_products",
				Content: `{"ok":true,"data":{"products":[` +
					`{"id":"prod-1","name":"Áo thun Cotton Compact","min_price_vnd":199000,"max_price_vnd":229000,"flash_sale_ends_at":"2026-12-12T16:59:59Z","in_stock":true,` +
					`"skus":[` +
					`{"id":"sku-sale","name":"Đen / M","price_vnd":199000,"flash_price_vnd":149000,"original_price_vnd":199000,"available_stock":10},` +
					`{"id":"sku-reg","name":"Trắng / L","price_vnd":229000,"available_stock":8}` +
					`]},` +
					`{"id":"prod-2","name":"Áo Polo Pique","min_price_vnd":299000,"in_stock":true,` +
					`"skus":[{"id":"sku-polo","name":"Xanh / M","price_vnd":299000,"available_stock":5}]}` +
					`]}}`,
			},
		},
	}

	var out strings.Builder
	_, err := p.StreamChat(context.Background(), req, func(ev llm.StreamEvent) error {
		if ev.Type == llm.EventToken {
			out.WriteString(ev.Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat: %v", err)
	}

	got := out.String()
	flashIdx := strings.Index(got, "Giá Flash Sale: 149.000₫")
	origIdx := strings.Index(got, "giá gốc 199.000₫")
	if flashIdx < 0 || origIdx < 0 || flashIdx >= origIdx {
		t.Fatalf("expected Flash Sale price before original price, got: %s", got)
	}
	if !strings.Contains(got, "Đen / M [sku-sale, tồn: 10] (Flash Sale: 149.000₫, giá gốc: 199.000₫)") {
		t.Errorf("expected sale SKU bracket preserved with Flash Sale pricing, got: %s", got)
	}
	if !strings.Contains(got, "Trắng / L [sku-reg, tồn: 8] (229.000₫)") {
		t.Errorf("expected non-sale sibling SKU to display regular price, got: %s", got)
	}
	if !strings.Contains(got, "**Áo Polo Pique** (Mã: `prod-2`) — Giá: 299.000₫ (Còn hàng) | Phân loại: Xanh / M [sku-polo, tồn: 5]") {
		t.Errorf("expected non-sale product formatting unchanged, got: %s", got)
	}
}
