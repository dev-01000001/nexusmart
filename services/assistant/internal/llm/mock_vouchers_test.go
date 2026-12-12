package llm

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestMockProvider_ListVouchersRoutingAndRendering(t *testing.T) {
	t.Parallel()

	provider := NewMockProvider(380, 1900)
	allTools := []ToolDefinition{
		{Name: "search_products"},
		{Name: "search_policies"},
		{Name: "list_vouchers"},
		{Name: "get_order_status"},
		{Name: "add_to_cart"},
		{Name: "handoff_to_agent"},
	}

	runFirstRound := func(msgs []Message) (*ToolCall, string) {
		var tc *ToolCall
		var text strings.Builder
		_, err := provider.StreamChat(context.Background(), ChatRequest{
			ShopID:   "shop-nha-co-be",
			UserRole: "buyer",
			Tools:    allTools,
			Messages: msgs,
		}, func(ev StreamEvent) error {
			switch ev.Type {
			case EventToolCall:
				tc = ev.ToolCall
			case EventToken:
				text.WriteString(ev.Text)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		return tc, text.String()
	}

	t.Run("voucher list and apply queries call list_vouchers", func(t *testing.T) {
		prompts := []string{
			"Cửa hàng mình đang có mã giảm giá nào vậy?",
			"có mã nào",
			"mã giảm giá đang có",
			"voucher",
			"áp mã",
			"áp mã cho tôi",
			"add mã vào đơn",
		}
		for _, p := range prompts {
			tc, text := runFirstRound([]Message{{Role: RoleUser, Content: p}})
			if tc == nil || tc.Name != "list_vouchers" {
				t.Errorf("prompt %q: expected tool list_vouchers, got tc=%+v text=%q", p, tc, text)
			}
		}
	})

	t.Run("short follow-up after voucher turn routes to list_vouchers, not add_to_cart", func(t *testing.T) {
		prior := []Message{
			{Role: RoleUser, Content: "Cửa hàng mình đang có mã giảm giá nào vậy?"},
			{Role: RoleAssistant, Content: "Cửa hàng hiện có các mã giảm giá sau:\n- **NHACOBE10**: giảm 10%, tối đa 40.000₫ cho đơn từ 250.000₫\nBạn bấm \"Áp dụng\" trên thẻ mã bên dưới để dùng cho đơn hàng."},
		}
		for _, follow := range []string{"add cho tao vào đơn luôn đê", "áp luôn", "lấy mã đó", "lấy cái đó", "áp mã cho tôi"} {
			msgs := append(append([]Message(nil), prior...), Message{Role: RoleUser, Content: follow})
			tc, text := runFirstRound(msgs)
			if tc == nil || tc.Name != "list_vouchers" {
				t.Errorf("follow-up %q: expected list_vouchers, got tc=%+v text=%q", follow, tc, text)
			}
		}
	})

	t.Run("general voucher policy questions stay on search_policies", func(t *testing.T) {
		policyPrompts := []string{
			"Quy định voucher cho dùng tối đa mấy mã mỗi đơn và hủy đơn có hoàn lại voucher không?",
			"Thứ tự áp dụng voucher gian hàng, voucher sàn và xu thưởng theo chính sách khuyến mãi là gì?",
			"Có được kết hợp nhiều mã giảm giá trong một đơn không?",
		}
		for _, p := range policyPrompts {
			tc, text := runFirstRound([]Message{{Role: RoleUser, Content: p}})
			if tc == nil || tc.Name != "search_policies" {
				t.Errorf("policy prompt %q: expected search_policies, got tc=%+v text=%q", p, tc, text)
			}
		}
	})

	t.Run("renderListVouchers outputs concise list with Apply reminder and no UUIDs", func(t *testing.T) {
		voucherUUID1 := "11111111-1111-4111-8111-111111111101"
		voucherUUID2 := "22222222-2222-4222-8222-222222222202"
		toolPayload, _ := json.Marshal(map[string]any{
			"name": "list_vouchers",
			"ok":   true,
			"data": map[string]any{
				"cart_subtotal_vnd": 990000,
				"vouchers": []map[string]any{
					{
						"id":                     voucherUUID1,
						"code":                   "NHACOBE10",
						"discount_type":          "PERCENT",
						"discount_percent":       10,
						"max_discount_vnd":       40000,
						"min_order_vnd":          250000,
						"eligible":               true,
						"estimated_discount_vnd": 40000,
					},
					{
						"id":                     voucherUUID2,
						"code":                   "MEVABE25",
						"discount_type":          "FIXED",
						"value_vnd":              25000,
						"min_order_vnd":          200000,
						"eligible":               true,
						"estimated_discount_vnd": 25000,
					},
				},
			},
		})
		var text strings.Builder
		_, err := provider.StreamChat(context.Background(), ChatRequest{
			ShopID: "shop-nha-co-be",
			Tools:  allTools,
			Messages: []Message{
				{Role: RoleUser, Content: "Cửa hàng đang có mã giảm giá nào?"},
				{Role: RoleTool, ToolName: "list_vouchers", Content: string(toolPayload)},
			},
		}, func(ev StreamEvent) error {
			if ev.Type == EventToken {
				text.WriteString(ev.Text)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat tool render: %v", err)
		}
		got := text.String()
		for _, want := range []string{"NHACOBE10", "10%", "40.000₫", "250.000₫", "MEVABE25", "25.000₫", "200.000₫", "Áp dụng"} {
			if !strings.Contains(got, want) {
				t.Errorf("expected %q in rendered voucher list, got:\n%s", want, got)
			}
		}
		if strings.Contains(got, voucherUUID1) || strings.Contains(got, voucherUUID2) {
			t.Fatalf("rendered voucher list leaked UUID:\n%s", got)
		}
	})

	t.Run("renderListVouchers on apply follow-up highlights Áp dụng and highest estimated_discount_vnd", func(t *testing.T) {
		toolPayload, _ := json.Marshal(map[string]any{
			"name": "list_vouchers",
			"ok":   true,
			"data": map[string]any{
				"cart_subtotal_vnd": 990000,
				"vouchers": []map[string]any{
					{
						"id":                     "22222222-2222-4222-8222-222222222202",
						"code":                   "MEVABE25",
						"discount_type":          "FIXED",
						"value_vnd":              25000,
						"min_order_vnd":          200000,
						"eligible":               true,
						"estimated_discount_vnd": 25000,
					},
					{
						"id":                     "11111111-1111-4111-8111-111111111101",
						"code":                   "NHACOBE10",
						"discount_type":          "PERCENT",
						"discount_percent":       10,
						"max_discount_vnd":       40000,
						"min_order_vnd":          250000,
						"eligible":               true,
						"estimated_discount_vnd": 40000,
					},
				},
			},
		})
		for _, userMsg := range []string{"add cho tao vào đơn luôn đê", "áp luôn", "lấy mã đó"} {
			var text strings.Builder
			_, err := provider.StreamChat(context.Background(), ChatRequest{
				ShopID: "shop-nha-co-be",
				Tools:  allTools,
				Messages: []Message{
					{Role: RoleUser, Content: "Shop có mã giảm giá nào không?"},
					{Role: RoleAssistant, Content: "Cửa hàng hiện có mã giảm giá NHACOBE10 và MEVABE25."},
					{Role: RoleUser, Content: userMsg},
					{Role: RoleTool, ToolName: "list_vouchers", Content: string(toolPayload)},
				},
			}, func(ev StreamEvent) error {
				if ev.Type == EventToken {
					text.WriteString(ev.Text)
				}
				return nil
			})
			if err != nil {
				t.Fatalf("StreamChat(%q): %v", userMsg, err)
			}
			got := text.String()
			for _, want := range []string{`"Áp dụng"`, "NHACOBE10", "40.000₫", "ước tính lớn nhất"} {
				if !strings.Contains(got, want) {
					t.Errorf("apply reply for %q missing %q:\n%s", userMsg, want, got)
				}
			}
		}
	})
}
