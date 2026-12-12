package llm

import (
	"context"
	"strings"
	"testing"
)

func TestQABuyer12_AddToCartIntentSKUCodeAndMultiTurnFlow(t *testing.T) {
	mock := NewMockProvider(380, 1900)
	ctx := context.Background()
	toolDefs := []ToolDefinition{
		{Name: "search_products"},
		{Name: "get_order_status"},
		{Name: "add_to_cart"},
	}

	const (
		skuUUIDS = "641e6ea6-25f9-4e3d-a445-589413332388"
		skuUUIDL = "752f7fb7-36fa-4e3d-a445-589413332399"
	)

	runStep := func(msgs []Message) (*ToolCall, string) {
		t.Helper()
		var tc *ToolCall
		var text strings.Builder
		_, err := mock.StreamChat(ctx, ChatRequest{
			ShopID:   "shop-gom-men-lam",
			UserRole: "buyer",
			Tools:    toolDefs,
			Messages: msgs,
		}, func(ev StreamEvent) error {
			if ev.Type == EventToolCall {
				tc = ev.ToolCall
			}
			if ev.Type == EventToken {
				text.WriteString(ev.Text)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat error: %v", err)
		}
		return tc, text.String()
	}

	t.Run("QA prompt 2: explicit real SKU code calls add_to_cart directly", func(t *testing.T) {
		tc, _ := runStep([]Message{
			{Role: RoleUser, Content: "Thêm mã SKU GML-AC01-S số lượng 1 vào giỏ hàng"},
		})
		if tc == nil || tc.Name != "add_to_cart" {
			t.Fatalf("expected direct add_to_cart tool call for GML-AC01-S, got %+v", tc)
		}
		if tc.Arguments["sku_id"] != "GML-AC01-S" {
			t.Errorf("expected sku_id=GML-AC01-S, got %v", tc.Arguments["sku_id"])
		}
		if tc.Arguments["quantity"] != 1 {
			t.Errorf("expected quantity=1, got %v", tc.Arguments["quantity"])
		}
	})

	t.Run("QA prompt 1: product name -> Turn 0 searches -> Turn 1 auto-calls add_to_cart for single active SKU", func(t *testing.T) {
		userPrompt := "Thêm 1 bộ ấm chén gốm mộc pha trà xanh vào giỏ hàng giúp tôi"
		tc0, _ := runStep([]Message{{Role: RoleUser, Content: userPrompt}})
		if tc0 == nil || tc0.Name != "search_products" {
			t.Fatalf("expected Turn 0 search_products, got %+v", tc0)
		}

		searchRes := `{"ok":true,"data":{"products":[{"id":"prod-1","shop_id":"shop-gom-men-lam","name":"Bộ ấm chén gốm mộc pha trà xanh","min_price_vnd":520000,"in_stock":true,"skus":[{"id":"` + skuUUIDS + `","sku_code":"GML-AC01-S","name":"Default","price_vnd":520000,"available_stock":8}]}]}}`
		tc1, text1 := runStep([]Message{
			{Role: RoleUser, Content: userPrompt},
			{Role: RoleAssistant, ToolCalls: []ToolCall{*tc0}},
			{Role: RoleTool, ToolCallID: tc0.ID, ToolName: "search_products", Content: searchRes},
		})
		if tc1 == nil || tc1.Name != "add_to_cart" {
			t.Fatalf("expected Turn 1 add_to_cart after search_products found 1 SKU, got tc=%+v text=%q", tc1, text1)
		}
		if tc1.Arguments["sku_id"] != skuUUIDS || tc1.Arguments["quantity"] != 1 {
			t.Errorf("expected sku_id=%s quantity=1, got %+v", skuUUIDS, tc1.Arguments)
		}
	})

	t.Run("multi-variant with variant mentioned in prompt picks matching SKU", func(t *testing.T) {
		userPrompt := "Cho 2 bộ ấm chén gốm mộc size L vào giỏ hàng"
		searchRes := `{"ok":true,"data":{"products":[{"id":"prod-1","shop_id":"shop-gom-men-lam","name":"Bộ ấm chén gốm mộc pha trà xanh","min_price_vnd":520000,"in_stock":true,"skus":[{"id":"` + skuUUIDS + `","sku_code":"GML-AC01-S","name":"Size S","price_vnd":520000,"available_stock":8,"attributes":{"size":"S"}},{"id":"` + skuUUIDL + `","sku_code":"GML-AC01-L","name":"Size L","price_vnd":680000,"available_stock":4,"attributes":{"size":"L"}}]}]}}`
		tc1, text1 := runStep([]Message{
			{Role: RoleUser, Content: userPrompt},
			{Role: RoleAssistant, ToolCalls: []ToolCall{{ID: "c0", Name: "search_products"}}},
			{Role: RoleTool, ToolCallID: "c0", ToolName: "search_products", Content: searchRes},
		})
		if tc1 == nil || tc1.Name != "add_to_cart" {
			t.Fatalf("expected add_to_cart for matched size L, got tc=%+v text=%q", tc1, text1)
		}
		if tc1.Arguments["sku_id"] != skuUUIDL || tc1.Arguments["quantity"] != 2 {
			t.Errorf("expected sku_id=%s quantity=2, got %+v", skuUUIDL, tc1.Arguments)
		}
	})

	t.Run("multi-variant without variant specified asks buyer to choose without leaking sku_code or UUID", func(t *testing.T) {
		userPrompt := "Thêm bộ ấm chén gốm mộc vào giỏ hàng"
		searchRes := `{"ok":true,"data":{"products":[{"id":"prod-1","shop_id":"shop-gom-men-lam","name":"Bộ ấm chén gốm mộc pha trà xanh","min_price_vnd":520000,"in_stock":true,"skus":[{"id":"` + skuUUIDS + `","sku_code":"GML-AC01-S","name":"Size S","price_vnd":520000,"available_stock":8},{"id":"` + skuUUIDL + `","sku_code":"GML-AC01-L","name":"Size L","price_vnd":680000,"available_stock":4}]}]}}`
		tc1, text1 := runStep([]Message{
			{Role: RoleUser, Content: userPrompt},
			{Role: RoleAssistant, ToolCalls: []ToolCall{{ID: "c0", Name: "search_products"}}},
			{Role: RoleTool, ToolCallID: "c0", ToolName: "search_products", Content: searchRes},
		})
		if tc1 != nil {
			t.Fatalf("expected prompt to choose variant instead of blind add_to_cart, got %+v", tc1)
		}
		for _, want := range []string{"Size S", "Size L", "520.000₫", "680.000₫"} {
			if !strings.Contains(text1, want) {
				t.Errorf("expected %q in variant picker text:\n%s", want, text1)
			}
		}
		for _, leaked := range []string{skuUUIDS, skuUUIDL, "GML-AC01-S", "GML-AC01-L", "Mã SKU"} {
			if strings.Contains(text1, leaked) {
				t.Errorf("L11: must not leak %q in variant picker:\n%s", leaked, text1)
			}
		}
	})

	t.Run("renderAddToCart shows product and variant label without leaking sku_code or raw UUID", func(t *testing.T) {
		confirmPayload := `{"ok":true,"requires_confirmation":true,"data":{"sku_id":"` + skuUUIDS + `","sku_code":"GML-AC01-S","product_name":"Bộ ấm chén gốm mộc","variant_label":"Size S","quantity":1,"price_vnd":520000}}`
		_, confirmOut := runStep([]Message{
			{Role: RoleUser, Content: "Thêm mã SKU GML-AC01-S vào giỏ hàng"},
			{Role: RoleTool, ToolCallID: "c1", ToolName: "add_to_cart", Content: confirmPayload},
		})
		if !strings.Contains(confirmOut, "Bộ ấm chén gốm mộc") || !strings.Contains(confirmOut, "Size S") || !strings.Contains(confirmOut, "xác nhận") || strings.Contains(confirmOut, skuUUIDS) || strings.Contains(confirmOut, "GML-AC01-S") {
			t.Errorf("unexpected confirmation text:\n%s", confirmOut)
		}

		oosPayload := `{"ok":false,"requires_confirmation":false,"error":"Sản phẩm hiện đã hết hàng, không thể thêm vào giỏ hàng."}`
		_, oosOut := runStep([]Message{
			{Role: RoleUser, Content: "Thêm mã SKU GML-AC01-L vào giỏ hàng"},
			{Role: RoleTool, ToolCallID: "c2", ToolName: "add_to_cart", Content: oosPayload},
		})
		if !strings.Contains(oosOut, "hết hàng") || strings.Contains(oosOut, "xác nhận") {
			t.Errorf("unexpected out-of-stock text:\n%s", oosOut)
		}
	})

	t.Run("turn 2 naming a new product without SKU searches instead of hijacking SKU from turn 1 history", func(t *testing.T) {
		history := []Message{
			{Role: RoleUser, Content: "Thêm mã SKU GML-AC01-S vào giỏ hàng"},
			{Role: RoleAssistant, Content: "Đã thêm sản phẩm (mã SKU GML-AC01-S) vào giỏ hàng."},
			{Role: RoleUser, Content: "Thêm 1 bình hoa gốm xanh vào giỏ hàng"},
		}
		tc, _ := runStep(history)
		if tc == nil || tc.Name != "search_products" {
			t.Fatalf("expected search_products for new product name in turn 2 (not old SKU from history), got %+v", tc)
		}
		q, _ := tc.Arguments["query"].(string)
		if !strings.Contains(strings.ToLower(q), "binh hoa") {
			t.Fatalf("expected search query for binh hoa gom xanh, got %q", q)
		}
	})

	t.Run("turn 2 explicit new SKU in lastUser overrides older SKU in history", func(t *testing.T) {
		history := []Message{
			{Role: RoleUser, Content: "Thêm mã SKU GML-AC01-S vào giỏ hàng"},
			{Role: RoleAssistant, Content: "Bạn muốn xác nhận thêm GML-AC01-S vào giỏ?"},
			{Role: RoleUser, Content: "Thêm mã SKU GML-AC02-L số lượng 2 vào giỏ hàng"},
		}
		tc, _ := runStep(history)
		if tc == nil || tc.Name != "add_to_cart" {
			t.Fatalf("expected add_to_cart for explicit new SKU, got %+v", tc)
		}
		if tc.Arguments["sku_id"] != "GML-AC02-L" || tc.Arguments["quantity"] != 2 {
			t.Fatalf("expected sku_id=GML-AC02-L quantity=2, got %+v", tc.Arguments)
		}
	})

	t.Run("turn 2 bare confirmation without product name falls back to SKU from history", func(t *testing.T) {
		for _, confirmMsg := range []string{
			"Đồng ý thêm vào giỏ hàng",
			"Xác nhận thêm vào giỏ",
			"Thêm vào giỏ",
			"Thêm vào giỏ nhé",
			"Dạ thêm vào giỏ ạ",
			"Cho vào giỏ hàng nha",
			"Thêm vào giỏ đi",
			"Vâng thêm vào giỏ luôn giúp nhé",
			"Okie đồng ý cho vào giỏ ạ",
			"Okay xác nhận thêm vào giỏ",
			"Oke bỏ vào giỏ nhé",
		} {
			history := []Message{
				{Role: RoleUser, Content: "Thêm mã SKU GML-AC01-S vào giỏ hàng"},
				{Role: RoleAssistant, Content: "Bạn muốn xác nhận thêm GML-AC01-S vào giỏ?"},
				{Role: RoleUser, Content: confirmMsg},
			}
			tc, _ := runStep(history)
			if tc == nil || tc.Name != "add_to_cart" || tc.Arguments["sku_id"] != "GML-AC01-S" {
				t.Fatalf("confirmMsg=%q: expected add_to_cart(GML-AC01-S) from history, got %+v", confirmMsg, tc)
			}
		}
	})

	t.Run("turn 2 product name with polite trailing particle searches clean product query", func(t *testing.T) {
		if got := stripAddToCartPhrase("Dạ thêm 1 áo da vào giỏ nhé"); got != "ao da" {
			t.Fatalf("stripAddToCartPhrase must preserve product word 'da': got %q, want %q", got, "ao da")
		}
		cases := []struct {
			prompt    string
			wantQuery string
		}{
			{"Thêm 1 bình hoa gốm xanh vào giỏ nhé", "binh hoa gom xanh"},
			{"Dạ thêm 1 áo da nam vào giỏ nhé", "ao da nam"},
		}
		for _, tcCase := range cases {
			history := []Message{
				{Role: RoleUser, Content: "Thêm mã SKU GML-AC01-S vào giỏ hàng"},
				{Role: RoleAssistant, Content: "Bạn muốn xác nhận thêm GML-AC01-S vào giỏ?"},
				{Role: RoleUser, Content: tcCase.prompt},
			}
			tc, _ := runStep(history)
			if tc == nil || tc.Name != "search_products" {
				t.Fatalf("prompt=%q: expected search_products, got %+v", tcCase.prompt, tc)
			}
			gotQuery, _ := tc.Arguments["query"].(string)
			if gotQuery != tcCase.wantQuery {
				t.Fatalf("prompt=%q: query = %q, want %q", tcCase.prompt, gotQuery, tcCase.wantQuery)
			}
		}
	})
}
