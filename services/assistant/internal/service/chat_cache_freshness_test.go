package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

// A cached answer quotes prices, stock and policy text, so it may only be replayed while the lookups
// it was built from still return what the model read.
func TestStreamChatCacheServedOnlyWhileLookupsAreUnchanged(t *testing.T) {
	price, stock, score := int64(259000), int32(12), 0.91
	policyText := "Đổi trả trong 7 ngày."
	searchDown := false

	ft := &fakeTools{execFn: func(_ context.Context, cc tools.CallContext, name string, args map[string]any) tools.Result {
		if name == tools.ToolSearchPolicies {
			var chunks []policy.Chunk
			if policyText != "" {
				chunks = []policy.Chunk{{Section: "Đổi trả", Citation: "/policies/returns#7-ngay", Content: policyText}}
			}
			return tools.Result{Name: name, OK: true, Data: map[string]any{"chunks": chunks}}
		}
		if searchDown {
			return tools.Result{Name: name, Error: "Không thể tìm kiếm sản phẩm lúc này."}
		}
		if args["query"] != "áo polo" {
			t.Errorf("lookup must be repeated with its original arguments, got %v", args)
		}
		return tools.Result{Name: name, OK: true, Data: map[string]any{"products": []retriever.ProductHit{{
			ID: "prod-polo", ShopID: cc.ShopID, Name: "Áo Polo", MinPriceVND: price, MaxPriceVND: price, InStock: stock > 0, Score: score,
			SKUs: []retriever.SKUHit{{ID: "sku-m", Name: "Size M", PriceVND: price, AvailableStock: stock}},
		}}}}
	}}
	fl := &fakeLLM{streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
		last := req.Messages[len(req.Messages)-1]
		if last.Role != llm.RoleUser {
			return llm.Usage{}, onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Theo dữ liệu: " + last.Content})
		}
		call := llm.ToolCall{ID: "tc-1", Name: tools.ToolSearchProducts, Arguments: map[string]any{"query": "áo polo"}}
		if strings.Contains(last.Content, "đổi trả") {
			call.Name = tools.ToolSearchPolicies
		}
		return llm.Usage{}, onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &call})
	}}
	svc := New(Deps{Config: config.Load(), LLM: fl, Guardrail: &fakeGuardrail{}, Tools: ft, Quota: newFakeQuota()})

	ask := func(question string) (answer string, cacheHit bool) {
		t.Helper()
		err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-1"}, ChatRequest{
			ShopID: "shop-1", Messages: []ChatMessage{{Role: "user", Content: question}},
		}, func(ev SSEEvent) error {
			switch d := ev.Data.(type) {
			case TokenEventData:
				answer += d.Text
			case DoneEventData:
				cacheHit = d.CacheHit
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat(%q): %v", question, err)
		}
		return answer, cacheHit
	}

	for _, step := range []struct {
		name, question string
		change         func()
		wantHit        bool
		wantInAnswer   string
	}{
		{"first question", "áo polo giá bao nhiêu", func() {}, false, "259000"},
		{"nothing changed", "áo polo giá bao nhiêu", func() {}, true, "259000"},
		{"only the ranking score moved", "áo polo giá bao nhiêu", func() { score = 0.87 }, true, "259000"},
		{"price changed", "áo polo giá bao nhiêu", func() { price = 270000 }, false, "270000"},
		{"new answer is cached", "áo polo giá bao nhiêu", func() {}, true, "270000"},
		{"sold out", "áo polo giá bao nhiêu", func() { stock = 0 }, false, `"in_stock":false`},
		{"first policy question", "đổi trả thế nào", func() {}, false, "7 ngày"},
		{"policy unchanged", "đổi trả thế nào", func() {}, true, "7 ngày"},
		{"policy deleted", "đổi trả thế nào", func() { policyText = "" }, false, `"chunks":[]`},
		{"search is down", "áo polo giá bao nhiêu", func() { searchDown = true }, false, "Không thể tìm kiếm"},
		{"search is back", "áo polo giá bao nhiêu", func() { searchDown = false }, false, "270000"},
	} {
		step.change()
		answer, hit := ask(step.question)
		if hit != step.wantHit || !strings.Contains(answer, step.wantInAnswer) {
			t.Errorf("%s: cache_hit=%v answer=%q, want cache_hit=%v and %q", step.name, hit, answer, step.wantHit, step.wantInAnswer)
		}
	}
}
