package llm

import (
	"context"
	"regexp"
	"strings"
	"testing"
)

func TestL11_MockIntentsToneAndShopPolicies(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	mock := NewMockProvider(0, 0)
	allTools := []ToolDefinition{
		{Name: "search_products"},
		{Name: "search_policies"},
		{Name: "list_vouchers"},
		{Name: "get_order_status"},
		{Name: "add_to_cart"},
		{Name: "handoff_to_agent"},
	}

	run := func(req ChatRequest) (*ToolCall, string) {
		t.Helper()
		var tc *ToolCall
		var sb strings.Builder
		_, err := mock.StreamChat(ctx, req, func(ev StreamEvent) error {
			switch ev.Type {
			case EventToolCall:
				tc = ev.ToolCall
			case EventToken:
				sb.WriteString(ev.Text)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		return tc, sb.String()
	}

	t.Run("handoff phrases trigger handoff_to_agent", func(t *testing.T) {
		for _, q := range []string{
			"Cho tôi nói chuyện với nhân viên cửa hàng",
			"Tôi muốn gặp người thật",
			"Chuyển cho nhân viên giúp tôi",
		} {
			tc, _ := run(ChatRequest{
				ShopID:   "shop-1",
				Tools:    allTools,
				Messages: []Message{{Role: RoleUser, Content: q}},
			})
			if tc == nil || tc.Name != "handoff_to_agent" {
				t.Errorf("query=%q: want handoff_to_agent, got %+v", q, tc)
			}
		}
	})

	t.Run("latest order phrases call get_order_status with latest=true", func(t *testing.T) {
		for _, q := range []string{
			"Đơn hàng gần nhất của tôi đến đâu rồi?",
			"Kiểm tra đơn gần nhất",
			"Xem đơn mới nhất của tôi",
		} {
			tc, _ := run(ChatRequest{
				ShopID:   "shop-1",
				UserRole: "buyer",
				Tools:    allTools,
				Messages: []Message{{Role: RoleUser, Content: q}},
			})
			if tc == nil || tc.Name != "get_order_status" {
				t.Errorf("query=%q: want get_order_status, got %+v", q, tc)
				continue
			}
			if latest, _ := tc.Arguments["latest"].(bool); !latest {
				t.Errorf("query=%q: want latest=true, got args=%+v", q, tc.Arguments)
			}
		}
	})

	t.Run("shop policy and FAQ queries trigger search_policies and render /policies citation", func(t *testing.T) {
		for _, q := range []string{
			"Cửa hàng có đổi size tận nhà không?",
			"Cửa hàng có giao hỏa tốc nội thành không?",
		} {
			tc, _ := run(ChatRequest{
				ShopID:   "shop-1",
				Tools:    allTools,
				Messages: []Message{{Role: RoleUser, Content: q}},
			})
			if tc == nil || tc.Name != "search_policies" {
				t.Errorf("query=%q: want search_policies, got %+v", q, tc)
			}
		}

		// Render shop FAQ + platform chunk: shop FAQ included with /policies citation.
		_, out := run(ChatRequest{
			ShopID: "shop-1",
			Messages: []Message{
				{Role: RoleUser, Content: "Cửa hàng có giao hỏa tốc nội thành không?"},
				{
					Role:     RoleTool,
					ToolName: "search_policies",
					Content:  `{"ok":true,"data":{"chunks":[{"doc_title":"Vận chuyển","section":"Phí vận chuyển","citation":"/policies/shipping","source":"platform","content":"Giao hàng tiêu chuẩn 2-4 ngày."},{"doc_title":"Câu hỏi thường gặp của cửa hàng","section":"Giao hỏa tốc nội thành","citation":"/policies","source":"shop_faq","content":"Giao hỏa tốc nội thành trong 2 giờ, phí 25.000₫."}]}}`,
				},
			},
		})
		if !strings.Contains(out, "2 giờ") || !strings.Contains(out, "/policies") {
			t.Fatalf("expected shop_faq answer + /policies citation, got %q", out)
		}

		// Conflicting shop return policy (60 ngày) loses to platform 7-day rule.
		_, conflictOut := run(ChatRequest{
			ShopID: "shop-1",
			Messages: []Message{
				{Role: RoleUser, Content: "Đổi trả trong bao nhiêu ngày?"},
				{
					Role:     RoleTool,
					ToolName: "search_policies",
					Content:  `{"ok":true,"data":{"chunks":[{"doc_title":"Chính sách đổi trả","section":"Đổi trả 7 ngày","citation":"/policies/returns#7-ngay","source":"platform","content":"Khách hàng có 7 ngày để yêu cầu đổi trả."},{"doc_title":"Câu hỏi thường gặp của cửa hàng","section":"Đổi trả 60 ngày","citation":"/policies","source":"shop_faq","content":"Cửa hàng cho đổi trả 60 ngày."}]}}`,
				},
			},
		})
		if !strings.Contains(conflictOut, "7 ngày") || strings.Contains(conflictOut, "60 ngày") {
			t.Fatalf("platform 7-day return rule must override conflicting 60-day FAQ: %q", conflictOut)
		}
	})

	t.Run("formal vs friendly tone enforces particle rule", func(t *testing.T) {
		particleRe := regexp.MustCompile(`(?i)(?:^|\s)(?:ạ|nhé)(?:[.,!?:;\s]|$)`)
		toolReply := `{"ok":true,"data":{"ticket_code":"#HT-12345678","status":"connected"}}`

		_, formalOut := run(ChatRequest{
			ShopID:        "shop-1",
			SystemContext: "Tên trợ lý: Trợ lý AI\nGiọng điệu: Trang trọng",
			Messages: []Message{
				{Role: RoleUser, Content: "Gặp nhân viên"},
				{Role: RoleTool, ToolName: "handoff_to_agent", Content: toolReply},
			},
		})
		if n := len(particleRe.FindAllString(formalOut, -1)); n != 0 {
			t.Fatalf("formal tone must have 0 ạ/nhé, got %d in %q", n, formalOut)
		}

		_, friendlyOut := run(ChatRequest{
			ShopID:        "shop-1",
			SystemContext: "Tên trợ lý: Trợ lý AI\nGiọng điệu: Thân thiện",
			Messages: []Message{
				{Role: RoleUser, Content: "Gặp nhân viên"},
				{Role: RoleTool, ToolName: "handoff_to_agent", Content: toolReply},
			},
		})
		if n := len(particleRe.FindAllString(friendlyOut, -1)); n != 1 {
			t.Fatalf("friendly tone must have exactly 1 ạ/nhé, got %d in %q", n, friendlyOut)
		}
	})
}
