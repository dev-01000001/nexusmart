package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type stubMultiOrderGateway struct {
	stubCartGateway
	orders []map[string]any
}

func (g *stubMultiOrderGateway) ListBuyerOrders(_ context.Context, _, _, _ string) ([]map[string]any, error) {
	return g.orders, nil
}

func (g *stubMultiOrderGateway) GetOrder(_ context.Context, _, orderID string) (map[string]any, error) {
	for _, o := range g.orders {
		if o["order_code"] == orderID || o["id"] == orderID {
			return o, nil
		}
	}
	return nil, nil
}

func TestUCAI03_StreamChatMultipleOrdersAsksBuyerToChooseThenReturnsDetails(t *testing.T) {
	gw := &stubMultiOrderGateway{
		orders: []map[string]any{
			{
				"id":                 "uuid-ord-1",
				"order_code":         "NM-20261208-1111AAAA",
				"status":             "SHIPPING",
				"total_payable_vnd":  int64(358000),
				"tracking_code":      "GHN998877",
				"shop_id":            "shop-bach-dang",
				"storefront_shop_id": "shop-bach-dang",
				"sales_channel":      "STOREFRONT",
			},
			{
				"id":                 "uuid-ord-2",
				"order_code":         "NM-20261207-2222BBBB",
				"status":             "COMPLETED",
				"total_payable_vnd":  int64(229000),
				"tracking_code":      "GHTK112233",
				"shop_id":            "shop-bach-dang",
				"storefront_shop_id": "shop-bach-dang",
				"sales_channel":      "STOREFRONT",
			},
		},
	}

	g := guardrail.New()
	reg := tools.NewRegistry(nil, nil, gw, g, nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(0, 0),
		Guardrail: g,
		Tools:     reg,
	})
	cc := tools.CallContext{
		UserID:    "buyer-1",
		UserRole:  "buyer",
		ShopID:    "shop-bach-dang",
		RawBearer: "jwt-buyer",
	}

	// Turn 1: Buyer asks generally without specifying which order.
	var turn1 strings.Builder
	var sawNeedsSelection bool
	err := svc.StreamChat(context.Background(), cc, ChatRequest{
		ShopID:   "shop-bach-dang",
		Messages: []ChatMessage{{Role: "user", Content: "Đơn hàng của tôi đến đâu rồi?"}},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "token":
			turn1.WriteString(ev.Data.(TokenEventData).Text)
		case "tool_result":
			tr := ev.Data.(ToolResultEventData)
			if tr.Name == tools.ToolGetOrderStatus {
				if v, _ := tr.Data["needs_selection"].(bool); v {
					sawNeedsSelection = true
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Turn 1 StreamChat error: %v", err)
	}
	if !sawNeedsSelection {
		t.Fatalf("expected tool_result Data[needs_selection]=true")
	}
	t1 := turn1.String()
	if !strings.Contains(t1, "NM-20261208-1111AAAA") || !strings.Contains(t1, "NM-20261207-2222BBBB") {
		t.Fatalf("expected short choice list containing both NM- order codes, got:\n%s", t1)
	}
	if !strings.Contains(strings.ToLower(t1), "chọn") || !strings.Contains(t1, "?") {
		t.Fatalf("expected assistant to ask buyer to choose an order, got:\n%s", t1)
	}

	// Turn 2: Buyer picks a specific order code -> gets detailed status including tracking code.
	var turn2 strings.Builder
	err = svc.StreamChat(context.Background(), cc, ChatRequest{
		ShopID: "shop-bach-dang",
		Messages: []ChatMessage{
			{Role: "user", Content: "Đơn hàng của tôi đến đâu rồi?"},
			{Role: "assistant", Content: t1},
			{Role: "user", Content: "NM-20261208-1111AAAA"},
		},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			turn2.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Turn 2 StreamChat error: %v", err)
	}
	t2 := turn2.String()
	if !strings.Contains(t2, "NM-20261208-1111AAAA") || !strings.Contains(t2, "GHN998877") {
		t.Fatalf("expected detailed status with tracking code for selected order, got:\n%s", t2)
	}
}
