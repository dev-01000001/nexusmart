package llm

import (
	"context"
	"strings"
	"testing"
)

func TestQABuyer11_RenderOrderStatusGatewayFieldsEmptyAndMaxFive(t *testing.T) {
	mock := NewMockProvider(380, 1900)
	ctx := context.Background()

	runTurn1 := func(payload string) string {
		t.Helper()
		var out strings.Builder
		_, err := mock.StreamChat(ctx, ChatRequest{
			ShopID:   "shop-gom-men-lam",
			UserRole: "buyer",
			Messages: []Message{
				{Role: RoleUser, Content: "Kiểm tra đơn hàng gần nhất của tôi"},
				{Role: RoleTool, ToolCallID: "c1", ToolName: "get_order_status", Content: payload},
			},
		}, func(ev StreamEvent) error {
			if ev.Type == EventToken {
				out.WriteString(ev.Text)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat error: %v", err)
		}
		return out.String()
	}

	t.Run("real gateway order_code and total_payable_vnd", func(t *testing.T) {
		payload := `{"ok":true,"data":{"orders":[{"id":"e243dd48-5554-42e5-919f-9250cf5d9d9f","order_code":"NM-20261201-E7B7899A","status":"COMPLETED","total_payable_vnd":428000,"tracking_code":"GHN-0DD1793E8FBD"}]}}`
		out := runTurn1(payload)
		for _, want := range []string{"#NM-20261201-E7B7899A", "**Hoàn tất**", "428.000₫", "GHN-0DD1793E8FBD"} {
			if !strings.Contains(out, want) {
				t.Errorf("expected %q in output:\n%s", want, out)
			}
		}
		if strings.Contains(out, "e243dd48-5554-42e5-919f-9250cf5d9d9f") {
			t.Errorf("must prefer order_code over raw UUID:\n%s", out)
		}
		if strings.Contains(out, "Đơn hàng #:") {
			t.Errorf("must not render empty order code '#:':\n%s", out)
		}
	})

	t.Run("empty order identifier omits empty hash prefix", func(t *testing.T) {
		payload := `{"ok":true,"data":{"orders":[{"status":"SHIPPING","total_payable_vnd":199000}]}}`
		out := runTurn1(payload)
		if strings.Contains(out, "Đơn hàng #:") || strings.Contains(out, "#:") {
			t.Errorf("must not render broken '#:' when code is empty:\n%s", out)
		}
		if !strings.Contains(out, "- Đơn hàng: trạng thái **Đang giao**, tổng tiền 199.000₫") {
			t.Errorf("unexpected empty-id formatting:\n%s", out)
		}
	})

	t.Run("multiple orders capped at 5 with code status and total", func(t *testing.T) {
		payload := `{"ok":true,"data":{"orders":[
			{"id":"u1","order_code":"NM-20261201-00000001","status":"PENDING","total_payable_vnd":100000},
			{"id":"u2","order_code":"NM-20261201-00000002","status":"CONFIRMED","total_payable_vnd":200000},
			{"id":"u3","order_code":"NM-20261201-00000003","status":"PREPARING","total_payable_vnd":300000},
			{"id":"u4","order_code":"NM-20261201-00000004","status":"SHIPPING","total_payable_vnd":400000},
			{"id":"u5","order_code":"NM-20261201-00000005","status":"COMPLETED","total_payable_vnd":500000},
			{"id":"u6","order_code":"NM-20261201-00000006","status":"CANCELLED","total_payable_vnd":600000},
			{"id":"u7","order_code":"NM-20261201-00000007","status":"DELIVERED","total_payable_vnd":700000}
		]}}`
		out := runTurn1(payload)
		for _, want := range []string{
			"#NM-20261201-00000001", "100.000₫",
			"#NM-20261201-00000002", "200.000₫",
			"#NM-20261201-00000003", "300.000₫",
			"#NM-20261201-00000004", "400.000₫",
			"#NM-20261201-00000005", "500.000₫",
		} {
			if !strings.Contains(out, want) {
				t.Errorf("expected %q in top-5 output:\n%s", want, out)
			}
		}
		for _, forbidden := range []string{"NM-20261201-00000006", "NM-20261201-00000007"} {
			if strings.Contains(out, forbidden) {
				t.Errorf("expected at most 5 orders, got %q in:\n%s", forbidden, out)
			}
		}
	})
}

func TestQABuyer11_OrderIDRegexMatchesOrderCodeAndUUID(t *testing.T) {
	mock := NewMockProvider(380, 1900)
	ctx := context.Background()
	toolDefs := []ToolDefinition{
		{Name: "search_products"},
		{Name: "get_order_status"},
		{Name: "add_to_cart"},
	}

	callTurn0 := func(prompt string) *ToolCall {
		t.Helper()
		var got *ToolCall
		_, err := mock.StreamChat(ctx, ChatRequest{
			ShopID:   "shop-gom-men-lam",
			UserRole: "buyer",
			Tools:    toolDefs,
			Messages: []Message{{Role: RoleUser, Content: prompt}},
		}, func(ev StreamEvent) error {
			if ev.Type == EventToolCall {
				got = ev.ToolCall
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat error: %v", err)
		}
		return got
	}

	t.Run("extracts NM-YYYYMMDD-XXXXXXXX order code", func(t *testing.T) {
		tc := callTurn0("Kiểm tra đơn NM-20261201-E7B7899A giúp tôi")
		if tc == nil || tc.Name != "get_order_status" || tc.Arguments["order_id"] != "NM-20261201-E7B7899A" {
			t.Fatalf("expected get_order_status with NM-20261201-E7B7899A, got %+v", tc)
		}
	})

	t.Run("extracts UUID in order lookup prompt", func(t *testing.T) {
		const ordUUID = "e243dd48-5554-42e5-919f-9250cf5d9d9f"
		tc := callTurn0("Kiểm tra đơn hàng " + ordUUID)
		if tc == nil || tc.Name != "get_order_status" || tc.Arguments["order_id"] != ordUUID {
			t.Fatalf("expected get_order_status with UUID %s, got %+v", ordUUID, tc)
		}
	})

	t.Run("order prompt with only 'đơn hàng <UUID>' still routes to get_order_status", func(t *testing.T) {
		const ordUUID = "e243dd48-5554-42e5-919f-9250cf5d9d9f"
		tc := callTurn0("Đơn hàng " + ordUUID + " tới đâu rồi?")
		if tc == nil || tc.Name != "get_order_status" || tc.Arguments["order_id"] != ordUUID {
			t.Fatalf("expected get_order_status with UUID %s, got %+v", ordUUID, tc)
		}
	})

	t.Run("SKU UUID in add-to-cart prompt is NOT hijacked as order lookup", func(t *testing.T) {
		const skuUUID = "641e6ea6-25f9-4e3d-a445-589413332388"
		tc := callTurn0("Thêm mã SKU " + skuUUID + " số lượng 1 vào giỏ hàng")
		if tc == nil || tc.Name == "get_order_status" {
			t.Fatalf("SKU UUID add-to-cart prompt must not route to get_order_status, got %+v", tc)
		}
	})
}
