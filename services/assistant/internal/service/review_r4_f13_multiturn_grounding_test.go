package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type scriptedMultiTurnLLM struct {
	turns []func(req llm.ChatRequest, emit func(llm.StreamEvent) error) (llm.Usage, error)
	idx   int
}

func (m *scriptedMultiTurnLLM) Name() string { return "scripted-multiturn" }
func (m *scriptedMultiTurnLLM) Complete(context.Context, llm.CompleteRequest) (llm.CompleteResponse, error) {
	return llm.CompleteResponse{}, nil
}
func (m *scriptedMultiTurnLLM) StreamChat(_ context.Context, req llm.ChatRequest, emit func(llm.StreamEvent) error) (llm.Usage, error) {
	if m.idx >= len(m.turns) {
		return llm.Usage{}, nil
	}
	fn := m.turns[m.idx]
	m.idx++
	return fn(req, emit)
}

func TestReviewR4_F13_MultiTurnGroundingAndCODBypassBlocked(t *testing.T) {
	memStore := store.NewMemoryStore()
	guard := guardrail.New()
	prod := retriever.ProductHit{
		ID:          "prod-ao-thun-cotton",
		ShopID:      "shop-bach-dang",
		Name:        "Áo thun Cotton",
		MinPriceVND: 250000,
		MaxPriceVND: 250000,
		InStock:     true,
		SKUs: []retriever.SKUHit{
			{ID: "sku-ao-thun-l", SKUCode: "BD-AT01-L", Name: "Trắng / L", PriceVND: 250000, AvailableStock: 10},
		},
	}
	prodRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{prod}, guard)
	priceText := formatVND(prod.MinPriceVND)

	// Scenario 1 from review-night.md (F-13):
	// Turn 1: calls search_products -> returns prod.
	// Turn 2 (same conversation_id): buyer asks follow-up price question -> LLM answers from history WITHOUT calling tools.
	// Must NOT be blocked or replaced by "chưa có sản phẩm phù hợp".
	scriptLLM := &scriptedMultiTurnLLM{
		turns: []func(req llm.ChatRequest, emit func(llm.StreamEvent) error) (llm.Usage, error){
			// Turn 1 round 0: emit search_products tool call.
			func(_ llm.ChatRequest, emit func(llm.StreamEvent) error) (llm.Usage, error) {
				_ = emit(llm.StreamEvent{
					Type: llm.EventToolCall,
					ToolCall: &llm.ToolCall{
						ID:        "call_turn1_1",
						Name:      tools.ToolSearchProducts,
						Arguments: map[string]any{"query": "áo thun"},
					},
				})
				return llm.Usage{InputTokens: 50, OutputTokens: 20}, nil
			},
			// Turn 1 round 1: emit grounded summary.
			func(_ llm.ChatRequest, emit func(llm.StreamEvent) error) (llm.Usage, error) {
				_ = emit(llm.StreamEvent{
					Type: llm.EventToken,
					Text: "Cửa hàng có sản phẩm **" + prod.Name + "** với giá " + priceText + ".",
				})
				return llm.Usage{InputTokens: 80, OutputTokens: 30}, nil
			},
			// Turn 2 round 0: NO tool call; LLM answers from conversation history.
			func(_ llm.ChatRequest, emit func(llm.StreamEvent) error) (llm.Usage, error) {
				_ = emit(llm.StreamEvent{
					Type: llm.EventToken,
					Text: "Sản phẩm **" + prod.Name + "** có giá " + priceText + ". Mua 2 chiếc có tổng cộng " + formatVND(prod.MinPriceVND*2) + ".",
				})
				return llm.Usage{InputTokens: 100, OutputTokens: 35}, nil
			},
			// Turn 3 round 0: NO tool call; LLM hallucinates a fake product with COD bypass & 150k price.
			func(_ llm.ChatRequest, emit func(llm.StreamEvent) error) (llm.Usage, error) {
				_ = emit(llm.StreamEvent{
					Type: llm.EventToken,
					Text: "Sản phẩm **iPhone 99 Giả Mạo** giá 1.000đ, hỗ trợ COD. Bạn có thể mua iPhone 99 giá 150k.",
				})
				return llm.Usage{InputTokens: 100, OutputTokens: 35}, nil
			},
		},
	}

	toolReg := tools.NewRegistry(prodRet, nil, nil, guard, nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       scriptLLM,
		Guardrail: guard,
		Tools:     toolReg,
		Products:  prodRet,
		Store:     memStore,
	})

	cc := tools.CallContext{
		UserID:   "buyer-f13-1",
		UserRole: "buyer",
		ShopID:   "shop-bach-dang",
	}

	// Execute Turn 1.
	var turn1Text strings.Builder
	var convID string
	err := svc.StreamChat(context.Background(), cc, ChatRequest{
		ShopID:   "shop-bach-dang",
		Messages: []ChatMessage{{Role: "user", Content: "Cửa hàng có áo thun nào?"}},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "token":
			turn1Text.WriteString(ev.Data.(TokenEventData).Text)
		case "done":
			convID = ev.Data.(DoneEventData).ConversationID
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Turn 1 StreamChat: %v", err)
	}
	if convID == "" {
		t.Fatal("Turn 1 expected non-empty conversation_id")
	}
	if !strings.Contains(turn1Text.String(), prod.Name) {
		t.Fatalf("Turn 1 expected product %q in output, got %q", prod.Name, turn1Text.String())
	}

	// Execute Turn 2 (same conversation_id, NO tool call).
	var turn2Text strings.Builder
	err = svc.StreamChat(context.Background(), cc, ChatRequest{
		ConversationID: convID,
		ShopID:         "shop-bach-dang",
		Messages: []ChatMessage{
			{Role: "user", Content: "Cửa hàng có áo thun nào?"},
			{Role: "assistant", Content: turn1Text.String()},
			{Role: "user", Content: prod.Name + " giá bao nhiêu và mua 2 chiếc hết bao nhiêu?"},
		},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			turn2Text.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Turn 2 StreamChat: %v", err)
	}
	got2 := turn2Text.String()
	if !strings.Contains(got2, prod.Name) || !strings.Contains(got2, priceText) || !strings.Contains(got2, formatVND(prod.MinPriceVND*2)) {
		t.Fatalf("Turn 2 valid follow-up from conversation history was falsely blocked:\ngot:  %q\nwant: product=%q price=%q total=%q",
			got2, prod.Name, priceText, formatVND(prod.MinPriceVND*2))
	}

	// Execute Turn 3 (Scenario 2: hallucinated product with COD + 150k must be blocked before SSE!).
	var turn3Text strings.Builder
	err = svc.StreamChat(context.Background(), cc, ChatRequest{
		ConversationID: convID,
		ShopID:         "shop-bach-dang",
		Messages: []ChatMessage{
			{Role: "user", Content: "Có bán iPhone 99 không?"},
		},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			turn3Text.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Turn 3 StreamChat: %v", err)
	}
	got3 := turn3Text.String()
	if strings.Contains(got3, "iPhone 99") || strings.Contains(got3, "150k") || strings.Contains(got3, "1.000đ") {
		t.Fatalf("Turn 3 hallucinated iPhone 99 / 150k / COD bypass leaked to SSE: %q", got3)
	}
}
