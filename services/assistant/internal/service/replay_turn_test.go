package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

// sseTurn renders content blocks as an Anthropic SSE stream, one start/delta/stop per block.
func sseTurn(stopReason string, blocks ...map[string]any) string {
	var b strings.Builder
	event := func(name string, data map[string]any) {
		data["type"] = name
		raw, _ := json.Marshal(data)
		fmt.Fprintf(&b, "event: %s\ndata: %s\n\n", name, raw)
	}
	event("message_start", map[string]any{"message": map[string]any{"usage": map[string]any{"input_tokens": 2}}})
	for i, blk := range blocks {
		start, delta := map[string]any{"type": blk["type"]}, map[string]any{}
		switch blk["type"] {
		case "thinking":
			start["thinking"], start["signature"] = "", ""
			delta = map[string]any{"type": "signature_delta", "signature": blk["signature"]}
		case "text":
			start["text"] = ""
			delta = map[string]any{"type": "text_delta", "text": blk["text"]}
		case "tool_use":
			start["id"], start["name"], start["input"] = blk["id"], blk["name"], map[string]any{}
			args, _ := json.Marshal(blk["input"])
			delta = map[string]any{"type": "input_json_delta", "partial_json": string(args)}
		}
		event("content_block_start", map[string]any{"index": i, "content_block": start})
		event("content_block_delta", map[string]any{"index": i, "delta": delta})
		event("content_block_stop", map[string]any{"index": i})
	}
	event("message_delta", map[string]any{"delta": map[string]any{"stop_reason": stopReason}, "usage": map[string]any{"output_tokens": 9}})
	event("message_stop", map[string]any{})
	return b.String()
}

// Claude checks a returned thinking block against everything that came before it in the turn, and
// the 5.6 models answer 400 when that changed. The turn must go back in the order it arrived.
func TestStreamChatReplaysToolTurnInTheOrderItArrived(t *testing.T) {
	t.Parallel()

	turn := []map[string]any{
		{"type": "thinking", "thinking": "", "signature": "sig-1"},
		{"type": "tool_use", "id": "toolu_1", "name": tools.ToolSearchPolicies, "input": map[string]any{"query": "đổi trả"}},
		{"type": "text", "text": "Đã có chính sách đổi trả."},
		{"type": "thinking", "thinking": "", "signature": "sig-2"},
		{"type": "text", "text": "Xem tiếp phí vận chuyển."},
		{"type": "tool_use", "id": "toolu_2", "name": tools.ToolSearchPolicies, "input": map[string]any{"query": "phí vận chuyển"}},
	}

	var round2 []byte
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		calls++
		if calls == 1 {
			_, _ = io.WriteString(w, sseTurn("tool_use", turn...))
			return
		}
		round2 = body
		_, _ = io.WriteString(w, sseTurn("end_turn", map[string]any{"type": "text", "text": "Khách hàng được đổi trả trong 7 ngày."}))
	}))
	defer srv.Close()

	provider, err := llm.NewAnthropicProvider(llm.AnthropicConfig{
		BaseURL: srv.URL, APIKey: "test-key", Model: "claude-sonnet-5-6", Effort: "low", Timeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatalf("NewAnthropicProvider: %v", err)
	}
	cfg := config.Load()
	cfg.LLMMode, cfg.LLMModel = "anthropic", "claude-sonnet-5-6"
	svc := New(Deps{
		Config:    cfg,
		LLM:       provider,
		Guardrail: guardrail.New(),
		Tools: &fakeTools{execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{Name: name, OK: true, Data: map[string]any{"results": []any{}}}
		}},
	})
	if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-nha-co-be"}, ChatRequest{
		ShopID:   "shop-nha-co-be",
		Messages: []ChatMessage{{Role: "user", Content: "Đổi trả và phí vận chuyển thế nào?"}},
	}, func(SSEEvent) error { return nil }); err != nil {
		t.Fatalf("StreamChat: %v", err)
	}

	var req struct {
		Messages []struct {
			Role    string          `json:"role"`
			Content json.RawMessage `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal(round2, &req); err != nil {
		t.Fatalf("round 2 request: %v (%s)", err, round2)
	}
	if len(req.Messages) != 3 {
		t.Fatalf("round 2 has %d messages, want user, assistant, tool results", len(req.Messages))
	}
	want, _ := json.Marshal(turn)
	var got, wantBlocks []map[string]any
	if err := json.Unmarshal(req.Messages[1].Content, &got); err != nil {
		t.Fatalf("assistant turn: %v", err)
	}
	_ = json.Unmarshal(want, &wantBlocks)
	gotJSON, _ := json.Marshal(got)
	wantJSON, _ := json.Marshal(wantBlocks)
	if string(gotJSON) != string(wantJSON) {
		t.Fatalf("assistant turn was changed before it went back\n got: %s\nwant: %s", gotJSON, wantJSON)
	}
}
