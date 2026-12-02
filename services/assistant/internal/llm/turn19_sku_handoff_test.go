package llm

import (
	"context"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestTurn19Item1_SKUCodeRecognitionAndNoMatchGuard(t *testing.T) {
	mock := NewMockProvider(380, 1900)
	ctx := context.Background()
	toolDefs := []ToolDefinition{
		{Name: "search_products"},
		{Name: "get_order_status"},
		{Name: "add_to_cart"},
	}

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

	t.Run("recognizes SKU codes with 'mã', standalone, or mid-sentence", func(t *testing.T) {
		cases := []struct {
			prompt  string
			wantSKU string
			wantQty int
		}{
			{"Thêm mã GML-AT02-B4 vào giỏ", "GML-AT02-B4", 1},
			{"Thêm mã: GML-AT02-B4 vào giỏ hàng", "GML-AT02-B4", 1},
			{"GML-AT02-B4", "GML-AT02-B4", 1},
			{"mã GML-AT02-B4", "GML-AT02-B4", 1},
			{"Thêm GML-AT02-B4 vào giỏ", "GML-AT02-B4", 1},
			{"Cho 2 cái GML-AT02-B4 vào giỏ", "GML-AT02-B4", 2},
			{"Thêm mã GML_AT02_B4 số lượng 3", "GML_AT02_B4", 3},
			{"Chọn GML-AT02-B4", "GML-AT02-B4", 1},
		}
		for _, tcCase := range cases {
			tc, text := runStep([]Message{{Role: RoleUser, Content: tcCase.prompt}})
			if tc == nil || tc.Name != "add_to_cart" {
				t.Errorf("prompt=%q: expected direct add_to_cart, got tc=%+v text=%q", tcCase.prompt, tc, text)
				continue
			}
			if tc.Arguments["sku_id"] != tcCase.wantSKU || tc.Arguments["quantity"] != tcCase.wantQty {
				t.Errorf("prompt=%q: got sku_id=%v qty=%v, want sku_id=%q qty=%d",
					tcCase.prompt, tc.Arguments["sku_id"], tc.Arguments["quantity"], tcCase.wantSKU, tcCase.wantQty)
			}
		}
	})

	t.Run("does not misclassify quantities, order codes, prices, or plain hyphenated words as SKU", func(t *testing.T) {
		nonSKUInputs := []string{
			"2 cái",
			"Thêm 2 cái áo thun vào giỏ",
			"Tra đơn NM-2026-1001 giúp tôi",
			"Kiểm tra đơn ord-12345",
			"Áo thun dưới 300k",
			"Áo khoảng 100-200k",
			"Áo thun dry-fit màu xanh",
			"Mã yêu cầu #HT-23CA3676",
			"Xem shop-bach-dang",
			"Sản phẩm prod-1234",
		}
		for _, in := range nonSKUInputs {
			if got := extractSKUIDFromText(in); got != "" {
				t.Errorf("extractSKUIDFromText(%q) = %q, want empty", in, got)
			}
		}
	})

	t.Run("questions mentioning a SKU code still route to search_products instead of add_to_cart", func(t *testing.T) {
		for _, q := range []string{
			"Mã GML-AT02-B4 còn hàng không?",
			"Giá GML-AT02-B4 bao nhiêu vậy?",
		} {
			tc, _ := runStep([]Message{{Role: RoleUser, Content: q}})
			if tc == nil || tc.Name != "search_products" {
				t.Errorf("question %q: expected search_products, got %+v", q, tc)
			}
		}
	})

	t.Run("unmatched product search after add_to_cart intent does not pick unrelated first product", func(t *testing.T) {
		userPrompt := "Thêm áo khoác lông cừu vào giỏ"
		searchRes := `{"ok":true,"data":{"products":[{"id":"prod-lo-hoa","shop_id":"shop-gom-men-lam","name":"Lọ cắm hoa gốm men rạn xanh ngọc","min_price_vnd":390000,"in_stock":true,"skus":[{"id":"641e6ea6-25f9-4e3d-a445-589413332388","sku_code":"GML-LH01-X","name":"Default","price_vnd":390000,"available_stock":5}]}]}}`
		tc1, text1 := runStep([]Message{
			{Role: RoleUser, Content: userPrompt},
			{Role: RoleAssistant, ToolCalls: []ToolCall{{ID: "c0", Name: "search_products"}}},
			{Role: RoleTool, ToolCallID: "c0", ToolName: "search_products", Content: searchRes},
		})
		if tc1 != nil {
			t.Fatalf("must NOT call add_to_cart on unrelated fallback product, got %+v", tc1)
		}
		if !strings.Contains(text1, "chưa tìm thấy sản phẩm khớp") {
			t.Errorf("expected not-found message, got:\n%s", text1)
		}
		if !strings.Contains(text1, "Lọ cắm hoa gốm men rạn xanh ngọc") || !strings.Contains(text1, "GML-LH01-X") {
			t.Errorf("expected available shop suggestions with SKU code, got:\n%s", text1)
		}
		if strings.Contains(text1, "641e6ea6-25f9-4e3d-a445-589413332388") {
			t.Errorf("suggestions must not leak raw SKU UUID:\n%s", text1)
		}
	})
}

func TestTurn19Item2_HandoffSummaryFiltersFillersAndDuplicateReason(t *testing.T) {
	mock := NewMockProvider(380, 1900)
	ctx := context.Background()

	t.Run("drops confirmation fillers and reason duplicate, formats with bullets instead of pipe", func(t *testing.T) {
		resp, err := mock.Complete(ctx, CompleteRequest{
			Task: "handoff_summary",
			Metadata: map[string]any{
				"reason": "Tôi cần gặp nhân viên",
				"messages": []map[string]any{
					{"role": "user", "content": "Thêm mã SKU GML-AT02-B4 vào giỏ"},
					{"role": "assistant", "content": "Vui lòng xác nhận thêm vào giỏ hàng."},
					{"role": "user", "content": "có"},
					{"role": "user", "content": "ok nhé"},
					{"role": "user", "content": "Tôi cần gặp nhân viên"},
				},
			},
		})
		if err != nil {
			t.Fatalf("handoff_summary error: %v", err)
		}
		want := "Lý do yêu cầu hỗ trợ: Tôi cần gặp nhân viên\nTrao đổi gần nhất:\n- Thêm mã SKU GML-AT02-B4 vào giỏ"
		if resp.Text != want {
			t.Errorf("handoff_summary mismatch:\ngot:\n%s\nwant:\n%s", resp.Text, want)
		}
		if strings.Contains(resp.Text, " | ") {
			t.Errorf("handoff_summary must not use pipe separator: %q", resp.Text)
		}
	})

	t.Run("when nothing remains beyond reason and fillers, returns only reason", func(t *testing.T) {
		got := FormatHandoffSummary("Tôi cần gặp nhân viên", []string{
			"Xin chào",
			"ok",
			"vâng ạ",
			"đồng ý",
			"cảm ơn nhé",
			"Tôi cần gặp nhân viên!",
		})
		want := "Lý do yêu cầu hỗ trợ: Tôi cần gặp nhân viên"
		if got != want {
			t.Errorf("FormatHandoffSummary = %q, want %q", got, want)
		}
	})

	t.Run("respects rune limits and keeps at most 3 recent distinct meaningful notes", func(t *testing.T) {
		longReason := strings.Repeat("a", 250)
		got := FormatHandoffSummary(longReason, []string{
			"Tin nhắn 1 về sản phẩm gốm",
			"Tin nhắn 2 về đổi size áo",
			"Tin nhắn 2 về đổi size áo", // duplicate
			"Tin nhắn 3 về phí vận chuyển",
			strings.Repeat("b", 150),
		})
		lines := strings.Split(got, "\n")
		if len(lines) != 5 { // reason + header + 3 bullets
			t.Fatalf("expected 5 lines (reason + header + 3 bullets), got %d:\n%s", len(lines), got)
		}
		reasonPart := strings.TrimSuffix(strings.TrimPrefix(lines[0], "Lý do yêu cầu hỗ trợ: "), "...")
		if utf8.RuneCountInString(reasonPart) > 180 {
			t.Errorf("reason body exceeded 180 runes: %d", utf8.RuneCountInString(reasonPart))
		}
		if strings.Contains(got, "Tin nhắn 1") {
			t.Errorf("expected oldest 4th note dropped, got:\n%s", got)
		}
		lastBullet := strings.TrimSuffix(strings.TrimPrefix(lines[4], "- "), "...")
		if utf8.RuneCountInString(lastBullet) > 100 {
			t.Errorf("bullet body exceeded 100 runes: %d", utf8.RuneCountInString(lastBullet))
		}
	})
}
