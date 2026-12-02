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

	t.Run("recognizes SKU codes with 'mã' (condition a) or standalone bare SKU (condition b)", func(t *testing.T) {
		cases := []struct {
			prompt  string
			wantSKU string
			wantQty int
		}{
			{"Thêm mã GML-AT02-B4 vào giỏ", "GML-AT02-B4", 1},
			{"Thêm mã: GML-AT02-B4 vào giỏ hàng", "GML-AT02-B4", 1},
			{"GML-AT02-B4", "GML-AT02-B4", 1},
			{"GML-AT02-B4.", "GML-AT02-B4", 1},
			{"mã GML-AT02-B4", "GML-AT02-B4", 1},
			{"Thêm mã GML_AT02_B4 số lượng 3", "GML_AT02_B4", 3},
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

	t.Run("recognizes bare SKU mid-sentence when listed verbatim in latest assistant message (condition c)", func(t *testing.T) {
		assistantMsg := "Sản phẩm **Bộ ấm trà** có nhiều phân loại, vui lòng chọn phân loại hoặc nhập mã SKU để thêm vào giỏ hàng:\n- Bộ 4 chén (Mã SKU: `GML-AT02-B4`) — 420.000₫ (còn 5)"
		cases := []struct {
			prompt  string
			wantSKU string
			wantQty int
		}{
			{"Thêm GML-AT02-B4 vào giỏ", "GML-AT02-B4", 1},
			{"Cho 2 cái GML-AT02-B4 vào giỏ", "GML-AT02-B4", 2},
			{"Chọn GML-AT02-B4", "GML-AT02-B4", 1},
		}
		for _, tcCase := range cases {
			tc, text := runStep([]Message{
				{Role: RoleAssistant, Content: assistantMsg},
				{Role: RoleUser, Content: tcCase.prompt},
			})
			if tc == nil || tc.Name != "add_to_cart" {
				t.Errorf("prompt=%q: expected direct add_to_cart via condition (c), got tc=%+v text=%q", tcCase.prompt, tc, text)
				continue
			}
			if tc.Arguments["sku_id"] != tcCase.wantSKU || tc.Arguments["quantity"] != tcCase.wantQty {
				t.Errorf("prompt=%q: got sku_id=%v qty=%v, want sku_id=%q qty=%d",
					tcCase.prompt, tc.Arguments["sku_id"], tc.Arguments["quantity"], tcCase.wantSKU, tcCase.wantQty)
			}
		}
	})

	t.Run("run9 #1: product names with hyphenated model/size route to search_products, not add_to_cart", func(t *testing.T) {
		cases := []string{
			"Thêm kem chống nắng SPF-50 vào giỏ",
			"Thêm giày Air-Max-90 vào giỏ",
			"Thêm giày size-42 vào giỏ",
		}
		for _, prompt := range cases {
			tc, text := runStep([]Message{{Role: RoleUser, Content: prompt}})
			if tc == nil || tc.Name != "search_products" {
				t.Errorf("prompt=%q: expected search_products by name, got tc=%+v text=%q", prompt, tc, text)
			}
		}
	})

	t.Run("run9 #1: questions, vouchers, and product names never trigger direct add_to_cart", func(t *testing.T) {
		assistantWithSKU := "Sản phẩm **Bộ ấm trà** (Mã SKU: `GML-AT02-B4`) — 420.000₫ (còn 5)"
		cases := []struct {
			name string
			msgs []Message
		}{
			{"qty question with ?", []Message{{Role: RoleUser, Content: "Số lượng GML-AT02-B4?"}}},
			{"product question with ?", []Message{{Role: RoleUser, Content: "Sản phẩm GML-AT02-B4?"}}},
			{"bare SKU with ?", []Message{{Role: RoleUser, Content: "GML-AT02-B4?"}}},
			{"bare SKU with ? even after assistant listed it", []Message{
				{Role: RoleAssistant, Content: assistantWithSKU},
				{Role: RoleUser, Content: "GML-AT02-B4?"},
			}},
			{"voucher code with ma", []Message{{Role: RoleUser, Content: "lấy mã SALE-50"}}},
			{"product name Omega-3", []Message{{Role: RoleUser, Content: "Omega-3"}}},
			{"product name iPhone-15", []Message{{Role: RoleUser, Content: "iPhone-15"}}},
			{"combo purchase phrase", []Message{{Role: RoleUser, Content: "mua combo-2"}}},
			{"question without ? about price", []Message{{Role: RoleUser, Content: "Giá GML-AT02-B4 bao nhiêu"}}},
			{"question without ? about stock", []Message{{Role: RoleUser, Content: "Mã GML-AT02-B4 còn không"}}},
		}
		for _, tcCase := range cases {
			tc, text := runStep(tcCase.msgs)
			if tc != nil && tc.Name == "add_to_cart" {
				t.Errorf("%s: must NOT call add_to_cart directly, got tc=%+v text=%q", tcCase.name, tc, text)
			}
		}
	})

	t.Run("run9 #1: extractSKUIDFromHistory reads only explicit Mã SKU lines, never product names like SPF-50", func(t *testing.T) {
		msgs := []Message{
			{Role: RoleUser, Content: "Tìm kem chống nắng SPF-50"},
			{Role: RoleAssistant, Content: "- **Kem chống nắng SPF-50** (Mã: `prod-kcn-1`) — Giá: 250.000₫ (Còn hàng)\n- Phân loại Tuýp 50ml (Mã SKU: `GML-KCN01-A`) — 250.000₫ (còn 8)"},
			{Role: RoleUser, Content: "Thêm vào giỏ"},
		}
		if got := extractSKUIDFromHistory(msgs); got != "GML-KCN01-A" {
			t.Errorf("extractSKUIDFromHistory = %q, want %q", got, "GML-KCN01-A")
		}
		msgsNoSKUMarker := []Message{
			{Role: RoleUser, Content: "Tìm kem chống nắng SPF-50"},
			{Role: RoleAssistant, Content: "- **Kem chống nắng SPF-50** — Giá: 250.000₫ (Còn hàng)"},
			{Role: RoleUser, Content: "Thêm vào giỏ"},
		}
		if got := extractSKUIDFromHistory(msgsNoSKUMarker); got != "" {
			t.Errorf("extractSKUIDFromHistory without Mã SKU marker = %q, want empty", got)
		}
	})

	t.Run("run9 #7: generic stopword-only add_to_cart query does not blindly pick products[0]", func(t *testing.T) {
		searchRes := `{"ok":true,"data":{"products":[{"id":"prod-lo-hoa","shop_id":"shop-gom-men-lam","name":"Lọ cắm hoa gốm men rạn xanh ngọc","min_price_vnd":390000,"in_stock":true,"skus":[{"id":"641e6ea6-25f9-4e3d-a445-589413332388","sku_code":"GML-LH01-X","name":"Default","price_vnd":390000,"available_stock":5}]}]}}`
		for _, userPrompt := range []string{
			"Thêm 1 sản phẩm cỡ M vào giỏ",
			"Thêm 1 bộ vào giỏ",
		} {
			tc1, text1 := runStep([]Message{
				{Role: RoleUser, Content: userPrompt},
				{Role: RoleAssistant, ToolCalls: []ToolCall{{ID: "c0", Name: "search_products"}}},
				{Role: RoleTool, ToolCallID: "c0", ToolName: "search_products", Content: searchRes},
			})
			if tc1 != nil {
				t.Errorf("prompt=%q: must NOT auto-pick products[0] for add_to_cart, got %+v", userPrompt, tc1)
			}
			if !strings.Contains(text1, "chưa tìm thấy sản phẩm khớp") {
				t.Errorf("prompt=%q: expected suggestion clarification message, got:\n%s", userPrompt, text1)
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

	t.Run("run9 #9: deduplicates long (~200-rune) reason against matching user message before truncation", func(t *testing.T) {
		longMsg := "Tôi đặt đơn hàng bộ ấm trà gốm men lam từ tuần trước nhưng shipper giao nhầm màu xanh ngọc thay vì màu men rạn cổ và hộp bên ngoài bị móp méo khá nặng, nhờ nhân viên kiểm tra và hỗ trợ đổi hàng giúp tôi gấp nhé."
		if utf8.RuneCountInString(longMsg) <= 180 {
			t.Fatalf("test fixture must exceed 180 runes, got %d", utf8.RuneCountInString(longMsg))
		}
		got := FormatHandoffSummary(longMsg, []string{longMsg})
		if strings.Contains(got, "Trao đổi gần nhất:") {
			t.Errorf("long reason duplicated in user notes:\n%s", got)
		}
		if !strings.HasPrefix(got, "Lý do yêu cầu hỗ trợ: ") {
			t.Errorf("unexpected summary format:\n%s", got)
		}
	})
}
