package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

const (
	early1 = "Cửa hàng có hỗ trợ đổi trả. "
	early2 = "Khách hàng cần giữ nguyên tem và hoá đơn. "
	early3 = "Hàng gửi về địa chỉ ghi trên đơn, kèm phiếu đổi trả của cửa hàng. "
	early4 = "Nếu cần thêm thông tin, bạn nhắn cho nhân viên cửa hàng để được hướng dẫn."
)

// A remark before a tool call is at most two sentences, so the third one proves that the buyer is
// reading the answer: from there on it must appear while Claude is still writing.
func TestStreamChatShowsTheAnswerWhileItIsBeingWritten(t *testing.T) {
	t.Parallel()

	var shown strings.Builder
	var afterTwo, afterThree string
	fl := &fakeLLM{streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
		write := func(text string) { _ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: text}) }
		write(early1)
		write(early2)
		write(strings.TrimSuffix(early3, "của cửa hàng. "))
		afterTwo = shown.String()
		write("của cửa hàng. ")
		write(early4)
		afterThree = shown.String()
		return llm.Usage{InputTokens: 4, OutputTokens: 80, TotalTokens: 84}, nil
	}}
	svc := New(Deps{Config: config.Load(), LLM: fl, Guardrail: guardrail.New()})
	if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-a"}, ChatRequest{
		ShopID:   "shop-a",
		Messages: []ChatMessage{{Role: "user", Content: "Đổi trả thế nào?"}},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			shown.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	}); err != nil {
		t.Fatalf("StreamChat: %v", err)
	}

	if afterTwo != "" {
		t.Errorf("two sentences may still be a remark before a tool call, but the buyer already saw %q", afterTwo)
	}
	if want := early1 + early2 + early3; afterThree != want {
		t.Errorf("while the fourth sentence was being written the buyer saw %q, want %q", afterThree, want)
	}
	if want := early1 + early2 + early3 + early4; shown.String() != want {
		t.Errorf("answer = %q, want %q", shown.String(), want)
	}
}

// A refusal can arrive after the buyer has started reading: the safe reply follows in its own
// paragraph and the answer is not cached.
func TestStreamChatRefusalAfterShownText(t *testing.T) {
	t.Parallel()

	fl := &fakeLLM{streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
		_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: early1 + early2 + early3 + early4})
		_ = onEvent(llm.StreamEvent{Type: llm.EventStopReason, StopReason: "refusal"})
		return llm.Usage{}, nil
	}}
	fq := newFakeQuota()
	svc := New(Deps{Config: config.Load(), LLM: fl, Guardrail: guardrail.New(), Quota: fq})
	var shown strings.Builder
	if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-a"}, ChatRequest{
		ShopID:   "shop-a",
		Messages: []ChatMessage{{Role: "user", Content: "Đổi trả thế nào?"}},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			shown.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	}); err != nil {
		t.Fatalf("StreamChat: %v", err)
	}
	if want := early1 + early2 + early3 + "\n\n" + safeRefusalText; shown.String() != want {
		t.Errorf("shown = %q, want %q", shown.String(), want)
	}
	if len(fq.cache) != 0 {
		t.Errorf("a refused answer was cached")
	}
}

// Text the buyer has already read must stay in the answer when the model then calls a tool.
func TestStreamChatKeepsShownTextWhenAToolCallFollows(t *testing.T) {
	t.Parallel()

	const answer = "Phí vận chuyển do cửa hàng chi trả."
	round := 0
	fl := &fakeLLM{streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
		round++
		if round > 1 {
			_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: answer})
			return llm.Usage{}, nil
		}
		_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: early1 + early2 + early3 + early4})
		_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-1", Name: tools.ToolSearchPolicies, Arguments: map[string]any{"query": "phí vận chuyển"}}})
		return llm.Usage{}, nil
	}}
	st := store.NewMemoryStore()
	svc := New(Deps{Config: config.Load(), LLM: fl, Guardrail: guardrail.New(), Store: st, Tools: &fakeTools{
		execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{Name: name, OK: true, Data: map[string]any{"results": []any{}}}
		},
	}})
	var shown strings.Builder
	var convID string
	if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-a", UserID: "buyer-1", UserRole: "buyer"}, ChatRequest{
		ShopID:   "shop-a",
		Messages: []ChatMessage{{Role: "user", Content: "Đổi trả thế nào, ai trả phí?"}},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "token":
			shown.WriteString(ev.Data.(TokenEventData).Text)
		case "done":
			convID = ev.Data.(DoneEventData).ConversationID
		}
		return nil
	}); err != nil {
		t.Fatalf("StreamChat: %v", err)
	}

	want := early1 + early2 + early3 + early4 + "\n\n" + answer
	if shown.String() != want {
		t.Errorf("shown = %q, want %q", shown.String(), want)
	}
	msgs, err := st.ListMessages(context.Background(), convID, 10)
	if err != nil || len(msgs) != 2 || msgs[1].Content != want {
		t.Errorf("saved messages = %+v (err %v), want the answer the buyer read", msgs, err)
	}
}
