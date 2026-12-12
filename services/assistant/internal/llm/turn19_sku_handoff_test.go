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
		if !strings.Contains(text1, "Lọ cắm hoa gốm men rạn xanh ngọc") || !strings.Contains(text1, "390.000₫") {
			t.Errorf("expected available shop suggestions with product name and price, got:\n%s", text1)
		}
		if strings.Contains(text1, "641e6ea6-25f9-4e3d-a445-589413332388") || strings.Contains(text1, "GML-LH01-X") || strings.Contains(text1, "tồn:") {
			t.Errorf("suggestions must not leak raw SKU UUID, SKU code, or stock count:\n%s", text1)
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

func TestReviewRun10_Item4And5_QuestionGuardAndSKUCodeRecovery(t *testing.T) {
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

	assistantListedGML := "Sản phẩm **Bộ ấm trà** có nhiều phân loại:\n- Bộ 4 chén (Mã SKU: `GML-AT02-B4`) — 420.000₫ (còn 5)"
	assistantListedCombo := "Sản phẩm **Combo gốm** có phân loại:\n- Combo 2 món (Mã SKU: `combo-2`) — 350.000₫ (còn 3)"

	t.Run("must_call_add_to_cart_for_valid_skus_and_non_question_gia_words", func(t *testing.T) {
		cases := []struct {
			name    string
			msgs    []Message
			wantSKU string
			wantQty int
		}{
			// Item 4: words folding to "gia" must not falsely block SKU commands
			{"explicit SKU with gia dinh", []Message{{Role: RoleUser, Content: "Thêm mã SKU GML-AT02-B4 cho gia đình vào giỏ"}}, "GML-AT02-B4", 1},
			{"explicit SKU with gia do", []Message{{Role: RoleUser, Content: "Thêm mã SKU BD-GD01-M giá đỡ điện thoại vào giỏ"}}, "BD-GD01-M", 1},
			{"explicit sku- with gia dinh", []Message{{Role: RoleUser, Content: "Thêm sku-12345 cho gia đình vào giỏ"}}, "sku-12345", 1},
			{"ma SKU with do gia dung", []Message{{Role: RoleUser, Content: "Thêm mã GML-AT02-B4 đồ gia dụng vào giỏ"}}, "GML-AT02-B4", 1},
			{"ma SKU with gia vi", []Message{{Role: RoleUser, Content: "Thêm mã GML-001 hũ gia vị vào giỏ"}}, "GML-001", 1},
			// Item 5: valid 2-part, numeric-suffix, lowercase SKUs
			{"2-part PREFIX-NUM via ma", []Message{{Role: RoleUser, Content: "Thêm mã GML-001 vào giỏ"}}, "GML-001", 1},
			{"standalone ma 2-part PREFIX-NUM", []Message{{Role: RoleUser, Content: "mã GML-001"}}, "GML-001", 1},
			{"3-part numeric suffix via ma", []Message{{Role: RoleUser, Content: "Thêm mã AO-DEN-42 vào giỏ"}}, "AO-DEN-42", 1},
			{"standalone ma 3-part numeric suffix", []Message{{Role: RoleUser, Content: "mã AO-DEN-42"}}, "AO-DEN-42", 1},
			{"standalone ma GML-AT02-B4", []Message{{Role: RoleUser, Content: "mã GML-AT02-B4"}}, "GML-AT02-B4", 1},
			{"standalone ma lowercase bd-01-m", []Message{{Role: RoleUser, Content: "mã bd-01-m"}}, "bd-01-m", 1},
			{"lowercase standalone 3-part SKU", []Message{{Role: RoleUser, Content: "bd-01-m"}}, "bd-01-m", 1},
			// Item 5: grounded selection verbs with (a) / (c)
			{"mua ma SKU via (a)", []Message{{Role: RoleUser, Content: "Mua mã GML-AT02-B4"}}, "GML-AT02-B4", 1},
			{"mua SKU after assistant listed (c)", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "Mua GML-AT02-B4"},
			}, "GML-AT02-B4", 1},
			{"mua ma SKU after assistant listed (c)", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "Mua mã GML-AT02-B4"},
			}, "GML-AT02-B4", 1},
			{"chon san pham SKU after assistant listed (c)", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "Chọn sản phẩm GML-AT02-B4"},
			}, "GML-AT02-B4", 1},
			{"chon sp SKU after assistant listed (c)", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "Chọn sp GML-AT02-B4"},
			}, "GML-AT02-B4", 1},
			{"lay SKU after assistant listed (c)", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "Lấy GML-AT02-B4"},
			}, "GML-AT02-B4", 1},
			{"lay 2 cai SKU after assistant listed (c)", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "Lấy 2 cái GML-AT02-B4"},
			}, "GML-AT02-B4", 2},
			{"mua combo-2 allowed ONLY when assistant explicitly listed combo-2", []Message{
				{Role: RoleAssistant, Content: assistantListedCombo},
				{Role: RoleUser, Content: "mua combo-2"},
			}, "combo-2", 1},
		}

		for _, tcCase := range cases {
			tc, text := runStep(tcCase.msgs)
			if tc == nil || tc.Name != "add_to_cart" {
				t.Errorf("%s: expected add_to_cart, got tc=%+v text=%q", tcCase.name, tc, text)
				continue
			}
			if tc.Arguments["sku_id"] != tcCase.wantSKU || tc.Arguments["quantity"] != tcCase.wantQty {
				t.Errorf("%s: got sku_id=%v qty=%v, want sku_id=%q qty=%d",
					tcCase.name, tc.Arguments["sku_id"], tc.Arguments["quantity"], tcCase.wantSKU, tcCase.wantQty)
			}
		}
	})

	t.Run("preserves_run9_guards_and_real_price_questions", func(t *testing.T) {
		cases := []struct {
			name string
			msgs []Message
		}{
			{"product name SPF-50", []Message{{Role: RoleUser, Content: "Thêm kem chống nắng SPF-50 vào giỏ"}}},
			{"bare Air-Max-90", []Message{{Role: RoleUser, Content: "Air-Max-90"}}},
			{"bare size-42", []Message{{Role: RoleUser, Content: "size-42"}}},
			{"qty question with ?", []Message{{Role: RoleUser, Content: "Số lượng GML-AT02-B4?"}}},
			{"bare SKU with ?", []Message{{Role: RoleUser, Content: "GML-AT02-B4?"}}},
			{"bare SKU with ? after assistant listed", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "GML-AT02-B4?"},
			}},
			{"explicit SKU with ?", []Message{{Role: RoleUser, Content: "Thêm mã SKU GML-AT02-B4 vào giỏ?"}}},
			{"voucher lay ma SALE-50", []Message{{Role: RoleUser, Content: "lấy mã SALE-50"}}},
			{"product Omega-3", []Message{{Role: RoleUser, Content: "Omega-3"}}},
			{"product iPhone-15", []Message{{Role: RoleUser, Content: "iPhone-15"}}},
			{"mua combo-2 without assistant listing", []Message{{Role: RoleUser, Content: "mua combo-2"}}},
			{"price question gia bao nhieu", []Message{{Role: RoleUser, Content: "GML-AT02-B4 giá bao nhiêu"}}},
			{"price question gia sao", []Message{{Role: RoleUser, Content: "GML-AT02-B4 giá sao"}}},
			{"price question bao nhieu tien", []Message{{Role: RoleUser, Content: "GML-AT02-B4 bao nhiêu tiền"}}},
			{"price question gia the nao", []Message{{Role: RoleUser, Content: "GML-AT02-B4 giá thế nào"}}},
			{"price question explicit SKU without ?", []Message{{Role: RoleUser, Content: "Giá mã SKU GML-AT02-B4 bao nhiêu"}}},
			{"reserved prefix after ma (order)", []Message{{Role: RoleUser, Content: "mã NM-2026-1001"}}},
			{"reserved prefix after ma (product)", []Message{{Role: RoleUser, Content: "mã prod-1234"}}},
			{"reserved prefix after ma (ticket)", []Message{{Role: RoleUser, Content: "mã HT-23CA3676"}}},
			// review-run11 #2: non-? questions containing "thêm (mã) SKU ..." must NOT call add_to_cart
			{"run11 #2 question without ? price with them ma SKU", []Message{{Role: RoleUser, Content: "Thêm mã SKU GML-AT02-B4 vào giỏ giá bao nhiêu"}}},
			{"run11 #2 question without ? duoc khong with them SKU", []Message{{Role: RoleUser, Content: "Thêm SKU GML-AT02-B4 được không"}}},
			{"run11 #2 question without ? con hang khong with them sku-", []Message{{Role: RoleUser, Content: "Thêm sku-12345 vào giỏ còn hàng không"}}},
			{"run11 #2 question without ? after assistant listed SKU", []Message{
				{Role: RoleAssistant, Content: assistantListedGML},
				{Role: RoleUser, Content: "Thêm vào giỏ được không"},
			}},
			// review-run11 #3: voucher codes without separator and carrier tracking codes after "mã" must NOT call add_to_cart
			{"run11 #3 voucher ma SALE50", []Message{{Role: RoleUser, Content: "mã SALE50"}}},
			{"run11 #3 voucher ma TET2026", []Message{{Role: RoleUser, Content: "mã TET2026"}}},
			{"run11 #3 voucher ma GIAM50K", []Message{{Role: RoleUser, Content: "mã GIAM50K"}}},
			{"run11 #3 voucher ma WELCOME10", []Message{{Role: RoleUser, Content: "mã WELCOME10"}}},
			{"run11 #3 tracking ma MOCK-123456", []Message{{Role: RoleUser, Content: "mã MOCK-123456"}}},
			{"run11 #3 tracking ma GHTK-998877", []Message{{Role: RoleUser, Content: "mã GHTK-998877"}}},
			{"run11 #3 tracking ma GHN-554433", []Message{{Role: RoleUser, Content: "mã GHN-554433"}}},
			// review-run12 #10: non-? Vietnamese question phrases must NOT trigger add_to_cart
			{"run12 #10 lam sao", []Message{{Role: RoleUser, Content: "Làm sao thêm SKU GML-AT02-B4 vào giỏ"}}},
			{"run12 #10 cho hoi", []Message{{Role: RoleUser, Content: "Cho hỏi thêm SKU GML-AT02-B4 vào giỏ"}}},
			{"run12 #10 cach nao", []Message{{Role: RoleUser, Content: "Cách nào thêm mã SKU GML-AT02-B4 vào giỏ"}}},
			{"run12 #10 tai sao", []Message{{Role: RoleUser, Content: "Tại sao thêm SKU GML-AT02-B4 vào giỏ bị lỗi"}}},
			{"run12 #10 vi sao", []Message{{Role: RoleUser, Content: "Vì sao thêm SKU GML-AT02-B4 vào giỏ bị lỗi"}}},
		}

		for _, tcCase := range cases {
			tc, text := runStep(tcCase.msgs)
			if tc != nil && tc.Name == "add_to_cart" {
				t.Errorf("%s: must NOT call add_to_cart directly, got tc=%+v text=%q", tcCase.name, tc, text)
			}
		}
	})
}
