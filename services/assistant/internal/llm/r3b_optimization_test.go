package llm

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func loadSSEFixture(t *testing.T, filename string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", filename))
	if err != nil {
		t.Fatalf("read fixture %s: %v", filename, err)
	}
	s := string(raw)
	if strings.HasPrefix(s, "HTTP ") {
		if idx := strings.IndexByte(s, '\n'); idx >= 0 {
			s = s[idx+1:]
		}
	}
	return s
}

func TestAnthropicProvider_ModelParamsTemperatureEffortAndCaching(t *testing.T) {
	t.Parallel()

	cases := []struct {
		model        string
		effort       string
		wantTemp     bool
		wantEffort   string
		completeMode bool
	}{
		// Temperature allowlist + effort matrix (StreamChat).
		{model: "claude-sonnet-4-6", effort: "low", wantTemp: true, wantEffort: "low"},
		{model: "claude-haiku-4-5", effort: "low", wantTemp: true, wantEffort: ""},
		{model: "claude-sonnet-4-5", effort: "low", wantTemp: true, wantEffort: ""},
		{model: "claude-opus-4-6", effort: "medium", wantTemp: true, wantEffort: "medium"},
		{model: "claude-opus-4-5", effort: "low", wantTemp: true, wantEffort: ""},
		{model: "claude-3-5-sonnet-20241022", effort: "low", wantTemp: true, wantEffort: ""},
		{model: "claude-sonnet-5-5", effort: "low", wantTemp: false, wantEffort: "low"},
		{model: "claude-haiku-5-5", effort: "low", wantTemp: false, wantEffort: "low"},
		{model: "claude-opus-5-5", effort: "high", wantTemp: false, wantEffort: "high"},
		{model: "claude-opus-4-7", effort: "max", wantTemp: false, wantEffort: "max"},
		{model: "claude-opus-4-8", effort: "low", wantTemp: false, wantEffort: "low"},
		{model: "claude-sonnet-5-5", effort: "", wantTemp: false, wantEffort: ""},
		{model: "claude-sonnet-5-5", effort: "invalid_effort", wantTemp: false, wantEffort: ""},
		{model: "custom-future-model", effort: "low", wantTemp: false, wantEffort: ""},
		// Same single model-policy function governs Complete() as well.
		{model: "claude-sonnet-4-6", effort: "low", wantTemp: true, wantEffort: "low", completeMode: true},
		{model: "claude-haiku-4-5", effort: "low", wantTemp: true, wantEffort: "", completeMode: true},
		{model: "claude-sonnet-5-5", effort: "low", wantTemp: false, wantEffort: "low", completeMode: true},
		{model: "claude-haiku-5-5", effort: "low", wantTemp: false, wantEffort: "low", completeMode: true},
	}

	for _, tc := range cases {
		mode := "stream"
		if tc.completeMode {
			mode = "complete"
		}
		t.Run(mode+"_"+tc.model+"_effort_"+tc.effort, func(t *testing.T) {
			t.Parallel()

			var captured map[string]any
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				raw, _ := io.ReadAll(r.Body)
				_ = json.Unmarshal(raw, &captured)
				if tc.completeMode {
					w.Header().Set("Content-Type", "application/json")
					_, _ = io.WriteString(w, `{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn","usage":{"input_tokens":10,"output_tokens":5}}`)
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":10}}}\n\n")
				_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\n")
				_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":5}}\n\n")
				_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
			}))
			defer srv.Close()

			p, err := NewAnthropicProvider(AnthropicConfig{
				BaseURL: srv.URL,
				APIKey:  "k",
				Model:   tc.model,
				Effort:  tc.effort,
				Timeout: 5 * time.Second,
			})
			if err != nil {
				t.Fatalf("NewAnthropicProvider: %v", err)
			}

			if tc.completeMode {
				_, err = p.Complete(context.Background(), CompleteRequest{
					Model:        tc.model,
					SystemPrompt: "static sys",
					Prompt:       "hello",
					Temperature:  0.2,
				})
			} else {
				_, err = p.StreamChat(context.Background(), ChatRequest{
					Model:         tc.model,
					SystemPrompt:  "static rules",
					SystemContext: "shop_id=shop-1",
					Messages:      []Message{{Role: RoleUser, Content: "hello"}},
					Temperature:   0.2,
				}, func(StreamEvent) error { return nil })
			}
			if err != nil {
				t.Fatalf("request failed: %v", err)
			}

			// Never send explicit thinking parameter.
			if _, hasThinking := captured["thinking"]; hasThinking {
				t.Errorf("must never send thinking parameter, got %v", captured["thinking"])
			}

			// Default max_tokens = 2048 when omitted.
			if gotMax, _ := captured["max_tokens"].(float64); int(gotMax) != 2048 {
				t.Errorf("max_tokens = %v, want 2048", captured["max_tokens"])
			}

			// Temperature check.
			_, hasTemp := captured["temperature"]
			if hasTemp != tc.wantTemp {
				t.Errorf("model=%s hasTemperature=%v, want %v (payload=%v)", tc.model, hasTemp, tc.wantTemp, captured)
			}

			// Effort check.
			rawOC, hasOC := captured["output_config"].(map[string]any)
			gotEffort := ""
			if hasOC {
				gotEffort, _ = rawOC["effort"].(string)
			}
			if gotEffort != tc.wantEffort {
				t.Errorf("model=%s effort=%q, want %q (output_config=%v)", tc.model, gotEffort, tc.wantEffort, captured["output_config"])
			}

			if tc.completeMode {
				// Complete() must NOT add prompt caching markers.
				if _, hasCC := captured["cache_control"]; hasCC {
					t.Errorf("Complete() must not set request-level cache_control")
				}
				if _, isStr := captured["system"].(string); !isStr {
					t.Errorf("Complete() system should remain plain string, got %T", captured["system"])
				}
			} else {
				// StreamChat must send 2-block system array (cache_control ONLY on block 0) + top-level cache_control.
				reqCC, _ := captured["cache_control"].(map[string]any)
				if reqCC == nil || reqCC["type"] != "ephemeral" {
					t.Errorf("expected request-level cache_control={type:ephemeral}, got %v", captured["cache_control"])
				}
				sysArr, ok := captured["system"].([]any)
				if !ok || len(sysArr) != 2 {
					t.Fatalf("expected 2-block system array, got %T %v", captured["system"], captured["system"])
				}
				blk0, _ := sysArr[0].(map[string]any)
				blk1, _ := sysArr[1].(map[string]any)
				cc0, _ := blk0["cache_control"].(map[string]any)
				if blk0["type"] != "text" || blk0["text"] != "static rules" || cc0 == nil || cc0["type"] != "ephemeral" {
					t.Errorf("system[0] invalid: %v", blk0)
				}
				if blk1["type"] != "text" || blk1["text"] != "shop_id=shop-1" {
					t.Errorf("system[1] invalid: %v", blk1)
				}
				if _, hasCC1 := blk1["cache_control"]; hasCC1 {
					t.Errorf("system[1] (dynamic) must NOT have cache_control: %v", blk1)
				}
			}
		})
	}

	t.Run("omits_dynamic_system_block_when_empty", func(t *testing.T) {
		t.Parallel()
		var captured map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &captured)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: "claude-sonnet-5-5"})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}
		_, err = p.StreamChat(context.Background(), ChatRequest{
			SystemPrompt: "only static",
			Messages:     []Message{{Role: RoleUser, Content: "hi"}},
		}, func(StreamEvent) error { return nil })
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		sysArr, ok := captured["system"].([]any)
		if !ok || len(sysArr) != 1 {
			t.Fatalf("expected 1-block system array when SystemContext is empty, got %v", captured["system"])
		}
	})
}

// The API counts thinking and answer together against max_tokens, so an answer-sized limit alone would
// cut the answer off on models that think without being asked.
func TestAnthropicProvider_CompleteLeavesRoomForThinking(t *testing.T) {
	t.Parallel()
	for model, want := range map[string]int{
		"claude-haiku-5-5":  256 + 2048,
		"claude-sonnet-5-5": 256 + 2048,
		"claude-opus-4-8":   256,
		"claude-haiku-4-5":  256,
	} {
		var sent struct {
			MaxTokens int `json:"max_tokens"`
		}
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewDecoder(r.Body).Decode(&sent)
			_, _ = io.WriteString(w, `{"content":[{"type":"thinking","thinking":""},{"type":"text","text":"ok"}],"stop_reason":"end_turn"}`)
		}))
		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: model})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}
		resp, err := p.Complete(context.Background(), CompleteRequest{Prompt: "hello", MaxTokens: 256})
		srv.Close()
		if err != nil || resp.Text != "ok" {
			t.Errorf("%s: text = %q, err = %v", model, resp.Text, err)
		}
		if sent.MaxTokens != want {
			t.Errorf("%s: max_tokens = %d, want %d", model, sent.MaxTokens, want)
		}
	}
}

func TestAnthropicProvider_StreamChatLeavesRoomForThinking(t *testing.T) {
	t.Parallel()
	for model, want := range map[string]int{
		"claude-sonnet-5-6": 1000 + 2048,
		"claude-haiku-5-5":  1000 + 2048,
		"claude-sonnet-4-6": 1000,
	} {
		p, err := NewAnthropicProvider(AnthropicConfig{APIKey: "k", Model: model})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}
		_, payload, err := p.buildChatPayload(ChatRequest{MaxTokens: 1000, Messages: []Message{{Role: RoleUser, Content: "hello"}}}, true)
		if err != nil {
			t.Fatalf("buildChatPayload: %v", err)
		}
		var sent struct {
			MaxTokens int `json:"max_tokens"`
		}
		if err := json.Unmarshal(payload, &sent); err != nil || sent.MaxTokens != want {
			t.Errorf("%s: max_tokens = %d (err %v), want %d", model, sent.MaxTokens, err, want)
		}
	}
}

func TestAnthropicProvider_ParseRealSSEFixtures(t *testing.T) {
	t.Parallel()

	t.Run("sonnet-5-5_t2-stream_thinking_and_tool_use", func(t *testing.T) {
		t.Parallel()
		fixture := loadSSEFixture(t, "sonnet-5-5-t2-stream.sse")
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, fixture)
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: "claude-sonnet-5-5"})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		var (
			tokens   strings.Builder
			thinking []ThinkingBlock
			tools    []ToolCall
			stop     string
		)
		usage, err := p.StreamChat(context.Background(), ChatRequest{
			Messages: []Message{{Role: RoleUser, Content: "Có mã giảm giá nào?"}},
		}, func(ev StreamEvent) error {
			switch ev.Type {
			case EventToken:
				tokens.WriteString(ev.Text)
			case EventThinkingBlock:
				thinking = append(thinking, *ev.ThinkingBlock)
			case EventToolCall:
				tools = append(tools, *ev.ToolCall)
			case EventStopReason:
				stop = ev.StopReason
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if tokens.Len() != 0 {
			t.Errorf("thinking block must NEVER emit EventToken, got %q", tokens.String())
		}
		if len(thinking) != 1 {
			t.Fatalf("expected 1 thinking block, got %d", len(thinking))
		}
		if thinking[0].Type != "thinking" || thinking[0].Thinking != "" || len(thinking[0].Signature) != 1084 {
			t.Errorf("unexpected thinking block: type=%q thinkingLen=%d sigLen=%d", thinking[0].Type, len(thinking[0].Thinking), len(thinking[0].Signature))
		}
		if len(tools) != 1 || tools[0].ID != "toolu_01DpNwsua6WP7ozzcsG4fXVP" || tools[0].Name != "list_vouchers" {
			t.Errorf("unexpected tool calls: %+v", tools)
		}
		if stop != "tool_use" {
			t.Errorf("stop_reason = %q, want tool_use", stop)
		}
		if usage.InputTokens != 499 || usage.OutputTokens != 90 || usage.CacheCreationInputTokens != 0 || usage.CacheReadInputTokens != 0 || usage.TotalTokens != 589 {
			t.Errorf("unexpected usage: %+v", usage)
		}
	})

	t.Run("haiku-5-5_t2-stream_thinking_and_tool_use", func(t *testing.T) {
		t.Parallel()
		fixture := loadSSEFixture(t, "haiku-5-5-t2-stream.sse")
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, fixture)
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: "claude-haiku-5-5"})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		var (
			tokens   strings.Builder
			thinking []ThinkingBlock
			tools    []ToolCall
			stop     string
		)
		usage, err := p.StreamChat(context.Background(), ChatRequest{
			Messages: []Message{{Role: RoleUser, Content: "Có mã giảm giá nào?"}},
		}, func(ev StreamEvent) error {
			switch ev.Type {
			case EventToken:
				tokens.WriteString(ev.Text)
			case EventThinkingBlock:
				thinking = append(thinking, *ev.ThinkingBlock)
			case EventToolCall:
				tools = append(tools, *ev.ToolCall)
			case EventStopReason:
				stop = ev.StopReason
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if tokens.Len() != 0 {
			t.Errorf("thinking must not emit tokens, got %q", tokens.String())
		}
		if len(thinking) != 1 || thinking[0].Type != "thinking" || len(thinking[0].Signature) < 1000 {
			t.Fatalf("unexpected haiku-5-5 thinking block: %+v", thinking)
		}
		if len(tools) != 1 || tools[0].Name != "list_vouchers" {
			t.Fatalf("unexpected haiku-5-5 tool calls: %+v", tools)
		}
		if stop != "tool_use" {
			t.Errorf("stop_reason = %q, want tool_use", stop)
		}
		if usage.InputTokens != 499 || usage.OutputTokens != 176 || usage.TotalTokens != 675 {
			t.Errorf("unexpected haiku-5-5 usage: %+v", usage)
		}
	})

	t.Run("sonnet-5-5_r2-stream_cache_usage_and_cost", func(t *testing.T) {
		t.Parallel()
		fixture := loadSSEFixture(t, "sonnet-5-5-r2-stream.sse")
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, fixture)
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: "claude-sonnet-5-5"})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		var text strings.Builder
		var stop string
		usage, err := p.StreamChat(context.Background(), ChatRequest{
			Messages: []Message{{Role: RoleUser, Content: "Có mã nào?"}},
		}, func(ev StreamEvent) error {
			switch ev.Type {
			case EventToken:
				text.WriteString(ev.Text)
			case EventStopReason:
				stop = ev.StopReason
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if !strings.Contains(text.String(), "NHACOBE10") || !strings.Contains(text.String(), "MEVABE25") {
			t.Errorf("expected streamed voucher text, got %q", text.String())
		}
		if stop != "end_turn" {
			t.Errorf("stop_reason = %q, want end_turn", stop)
		}
		if usage.InputTokens != 2 || usage.CacheCreationInputTokens != 334 || usage.CacheReadInputTokens != 5104 || usage.OutputTokens != 310 {
			t.Errorf("unexpected cache usage: %+v", usage)
		}
		if usage.TotalTokens != 2+334+5104+310 {
			t.Errorf("TotalTokens = %d, want %d", usage.TotalTokens, 2+334+5104+310)
		}
		// Exact integer VND cost: ceil((2*2000 + 334*2500 + 5104*100 + 310*10000) * 26000 / 1e9) = ceil(115.6844) = 116 VND.
		if usage.CostVND != 116 {
			t.Errorf("CostVND = %d, want 116", usage.CostVND)
		}
	})

	t.Run("sonnet-4-6_r2-stream_cache_usage", func(t *testing.T) {
		t.Parallel()
		fixture := loadSSEFixture(t, "sonnet-4-6-r2-stream.sse")
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, fixture)
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: "claude-sonnet-4-6"})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		var stop string
		usage, err := p.StreamChat(context.Background(), ChatRequest{
			Messages: []Message{{Role: RoleUser, Content: "Có mã nào?"}},
		}, func(ev StreamEvent) error {
			if ev.Type == EventStopReason {
				stop = ev.StopReason
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if stop != "end_turn" {
			t.Errorf("stop_reason = %q, want end_turn", stop)
		}
		if usage.InputTokens != 1 || usage.CacheCreationInputTokens != 580 || usage.CacheReadInputTokens != 4892 || usage.OutputTokens != 326 {
			t.Errorf("unexpected sonnet-4-6 usage: %+v", usage)
		}
		if usage.TotalTokens != 5799 {
			t.Errorf("TotalTokens = %d, want 5799", usage.TotalTokens)
		}
	})

	t.Run("redacted_thinking_and_replay_block_ordering", func(t *testing.T) {
		t.Parallel()
		var capturedRaw []byte
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			capturedRaw, _ = io.ReadAll(r.Body)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":50}}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"redacted_thinking\",\"data\":\"ENC_BLOB_123\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n")
			_, _ = io.WriteString(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"OK\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":1}\n\n")
			_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":10}}\n\n")
			_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: "claude-sonnet-5-5"})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		var gotThinking []ThinkingBlock
		var gotTokens strings.Builder
		_, err = p.StreamChat(context.Background(), ChatRequest{
			Messages: []Message{
				{Role: RoleUser, Content: "Có mã nào?"},
				{
					Role:    RoleAssistant,
					Content: "Kiểm tra mã.",
					ThinkingBlocks: []ThinkingBlock{
						{Type: "thinking", Thinking: "", Signature: "SIG_VERBATIM_1"},
						{Type: "redacted_thinking", Data: "REDACTED_BLOB_2"},
					},
					ToolCalls: []ToolCall{{ID: "toolu_1", Name: "list_vouchers", Arguments: map[string]any{}}},
				},
				{Role: RoleTool, ToolCallID: "toolu_1", ToolName: "list_vouchers", Content: `{"ok":true}`},
			},
		}, func(ev StreamEvent) error {
			switch ev.Type {
			case EventToken:
				gotTokens.WriteString(ev.Text)
			case EventThinkingBlock:
				gotThinking = append(gotThinking, *ev.ThinkingBlock)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if gotTokens.String() != "OK" {
			t.Errorf("tokens = %q, want OK", gotTokens.String())
		}
		if len(gotThinking) != 1 || gotThinking[0].Type != "redacted_thinking" || gotThinking[0].Data != "ENC_BLOB_123" {
			t.Fatalf("expected redacted_thinking block, got %+v", gotThinking)
		}

		// Verify replayed assistant message block ordering: [thinking, redacted_thinking, text, tool_use].
		var reqBody struct {
			Messages []struct {
				Role    string          `json:"role"`
				Content json.RawMessage `json:"content"`
			} `json:"messages"`
		}
		if err := json.Unmarshal(capturedRaw, &reqBody); err != nil {
			t.Fatalf("unmarshal request: %v", err)
		}
		var blocks []map[string]any
		if err := json.Unmarshal(reqBody.Messages[1].Content, &blocks); err != nil {
			t.Fatalf("unmarshal assistant blocks: %v", err)
		}
		if len(blocks) != 4 {
			t.Fatalf("expected 4 assistant blocks, got %d: %v", len(blocks), blocks)
		}
		if blocks[0]["type"] != "thinking" || blocks[0]["signature"] != "SIG_VERBATIM_1" {
			t.Errorf("block[0] mismatch: %v", blocks[0])
		}
		if _, hasThinkingField := blocks[0]["thinking"]; !hasThinkingField {
			t.Errorf("block[0] must preserve empty 'thinking' field for Anthropic API: %v", blocks[0])
		}
		if blocks[1]["type"] != "redacted_thinking" || blocks[1]["data"] != "REDACTED_BLOB_2" {
			t.Errorf("block[1] mismatch: %v", blocks[1])
		}
		if blocks[2]["type"] != "text" || blocks[2]["text"] != "Kiểm tra mã." {
			t.Errorf("block[2] mismatch: %v", blocks[2])
		}
		if blocks[3]["type"] != "tool_use" || blocks[3]["id"] != "toolu_1" {
			t.Errorf("block[3] mismatch: %v", blocks[3])
		}
	})

	t.Run("max_tokens_mid_tool_use_returns_error_while_mid_text_succeeds", func(t *testing.T) {
		t.Parallel()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			raw, _ := io.ReadAll(r.Body)
			if strings.Contains(string(raw), "tool_cut") {
				_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":10}}}\n\n")
				_, _ = io.WriteString(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_cut\",\"name\":\"search_products\",\"input\":{}}}\n\n")
				_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"query\\\":\\\"ao\"}}\n\n")
				_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"},\"usage\":{\"output_tokens\":2048}}\n\n")
				_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
				return
			}
			_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":10}}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Đoạn văn bị cắt\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n")
			_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"},\"usage\":{\"output_tokens\":2048}}\n\n")
			_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		}))
		defer srv.Close()

		p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "k", Model: "claude-sonnet-5-5"})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		_, err = p.StreamChat(context.Background(), ChatRequest{
			Messages: []Message{{Role: RoleUser, Content: "tool_cut"}},
		}, func(StreamEvent) error { return nil })
		if !errors.Is(err, ErrMaxTokensToolUse) {
			t.Fatalf("expected ErrMaxTokensToolUse for max_tokens mid tool_use, got %v", err)
		}

		var gotText strings.Builder
		var gotStop string
		_, err = p.StreamChat(context.Background(), ChatRequest{
			Messages: []Message{{Role: RoleUser, Content: "text_cut"}},
		}, func(ev StreamEvent) error {
			switch ev.Type {
			case EventToken:
				gotText.WriteString(ev.Text)
			case EventStopReason:
				gotStop = ev.StopReason
			}
			return nil
		})
		if err != nil {
			t.Fatalf("max_tokens mid text must not fail, got %v", err)
		}
		if gotText.String() != "Đoạn văn bị cắt" || gotStop != "max_tokens" {
			t.Errorf("got text=%q stop=%q", gotText.String(), gotStop)
		}
	})
}

func TestEstimateUsageCostVND_TableAndFallback(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name          string
		model         string
		usage         Usage
		usdVNDRate    int64
		fallbackIn1K  int64
		fallbackOut1K int64
		wantCostVND   int64
	}{
		{
			name:        "zero tokens costs zero",
			model:       "claude-sonnet-4-6",
			usage:       Usage{},
			usdVNDRate:  26000,
			wantCostVND: 0,
		},
		{
			name:  "claude-sonnet-4-6 all 4 token types at 26000",
			model: "claude-sonnet-4-6",
			usage: Usage{
				InputTokens:              1_000_000, // $3.00 -> 78,000
				OutputTokens:             1_000_000, // $15.00 -> 390,000
				CacheCreationInputTokens: 1_000_000, // $3.75 -> 97,500
				CacheReadInputTokens:     1_000_000, // $0.30 -> 7,800
			},
			usdVNDRate:  26000,
			wantCostVND: 78000 + 390000 + 97500 + 7800,
		},
		{
			name:  "claude-sonnet-5-5 real r2 fixture usage rounded up",
			model: "claude-sonnet-5-5",
			usage: Usage{
				InputTokens:              2,
				CacheCreationInputTokens: 334,
				CacheReadInputTokens:     5104,
				OutputTokens:             310,
			},
			usdVNDRate:  26000,
			wantCostVND: 116, // 115.6844 -> ceil 116
		},
		{
			name:  "claude-sonnet-5-6 all 4 token types",
			model: "claude-sonnet-5-6",
			usage: Usage{
				InputTokens:              1_000_000, // $2.00 -> 52,000
				OutputTokens:             1_000_000, // $10.00 -> 260,000
				CacheCreationInputTokens: 1_000_000, // $2.50 -> 65,000
				CacheReadInputTokens:     1_000_000, // $0.10 -> 2,600
			},
			usdVNDRate:  26000,
			wantCostVND: 52000 + 260000 + 65000 + 2600,
		},
		{
			name:  "claude-haiku-5-5 all 4 token types including 0.125 and 0.01",
			model: "claude-haiku-5-5",
			usage: Usage{
				InputTokens:              1_000_000, // $0.10 -> 2,600
				OutputTokens:             1_000_000, // $0.50 -> 13,000
				CacheCreationInputTokens: 1_000_000, // $0.125 -> 3,250
				CacheReadInputTokens:     1_000_000, // $0.01 -> 260
			},
			usdVNDRate:  26000,
			wantCostVND: 2600 + 13000 + 3250 + 260,
		},
		{
			name:  "claude-haiku-4-5 all 4 token types",
			model: "claude-haiku-4-5",
			usage: Usage{
				InputTokens:              1_000_000, // $1.00 -> 26,000
				OutputTokens:             1_000_000, // $5.00 -> 130,000
				CacheCreationInputTokens: 1_000_000, // $1.25 -> 32,500
				CacheReadInputTokens:     1_000_000, // $0.10 -> 2,600
			},
			usdVNDRate:  26000,
			wantCostVND: 26000 + 130000 + 32500 + 2600,
		},
		{
			name:  "claude-opus-5-5 all 4 token types",
			model: "claude-opus-5-5",
			usage: Usage{
				InputTokens:              1_000_000, // $4.00 -> 104,000
				OutputTokens:             1_000_000, // $20.00 -> 520,000
				CacheCreationInputTokens: 1_000_000, // $5.00 -> 130,000
				CacheReadInputTokens:     1_000_000, // $0.20 -> 5,200
			},
			usdVNDRate:  26000,
			wantCostVND: 104000 + 520000 + 130000 + 5200,
		},
		{
			name:  "dated snapshot matches base pricing entry and custom rate",
			model: "claude-sonnet-4-6-20260205",
			usage: Usage{
				InputTokens: 1_000_000, // $3.00 * 25000 = 75,000
			},
			usdVNDRate:  25000,
			wantCostVND: 75000,
		},
		{
			name:  "unknown model falls back to per-1K VND rates with 1.25x cache write and 0.1x cache read",
			model: "claude-unknown-experimental",
			usage: Usage{
				InputTokens:              1000, // 400
				CacheCreationInputTokens: 1000, // 400 * 1.25 = 500
				CacheReadInputTokens:     1000, // 400 * 0.1 = 40
				OutputTokens:             1000, // 2000
			},
			fallbackIn1K:  400,
			fallbackOut1K: 2000,
			wantCostVND:   400 + 500 + 40 + 2000,
		},
		{
			name:  "unknown model fractional VND rounds up",
			model: "unknown-model",
			usage: Usage{
				CacheReadInputTokens: 10, // 10 * 0.1 * 380 / 1000 = 0.38 -> ceil 1
			},
			fallbackIn1K:  380,
			fallbackOut1K: 1900,
			wantCostVND:   1,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := EstimateUsageCostVND(tc.model, tc.usage, tc.usdVNDRate, tc.fallbackIn1K, tc.fallbackOut1K)
			if got != tc.wantCostVND {
				t.Errorf("EstimateUsageCostVND(%q, %+v) = %d, want %d", tc.model, tc.usage, got, tc.wantCostVND)
			}
		})
	}
}

func TestUsageAddIncludesCacheTokens(t *testing.T) {
	t.Parallel()
	var total Usage
	total.Add(Usage{InputTokens: 10, CacheCreationInputTokens: 100, CacheReadInputTokens: 500, OutputTokens: 20, TotalTokens: 630, CostVND: 50})
	total.Add(Usage{InputTokens: 5, CacheCreationInputTokens: 40, CacheReadInputTokens: 600, OutputTokens: 30, TotalTokens: 675, CostVND: 45})
	if total.InputTokens != 15 || total.CacheCreationInputTokens != 140 || total.CacheReadInputTokens != 1100 || total.OutputTokens != 50 || total.TotalTokens != 1305 || total.CostVND != 95 {
		t.Fatalf("unexpected accumulated Usage: %+v", total)
	}
}

func TestAnthropicProvider_StreamAcceptEncodingIdentity(t *testing.T) {
	t.Parallel()

	var (
		streamAcceptEncoding   string
		streamAccept           string
		completeAcceptEncoding string
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body struct {
			Stream bool `json:"stream"`
		}
		_ = json.Unmarshal(raw, &body)
		if body.Stream {
			streamAcceptEncoding = r.Header.Get("Accept-Encoding")
			streamAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":5}}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\n")
			_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":2}}\n\n")
			_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
			return
		}
		completeAcceptEncoding = r.Header.Get("Accept-Encoding")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn","usage":{"input_tokens":5,"output_tokens":2}}`)
	}))
	defer srv.Close()

	p, err := NewAnthropicProvider(AnthropicConfig{
		BaseURL: srv.URL,
		APIKey:  "k",
		Model:   "claude-haiku-5-5",
		Timeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatalf("NewAnthropicProvider: %v", err)
	}

	// Verify header set directly before Transport runs: non-stream must not force Accept-Encoding.
	rawReq, _ := http.NewRequest(http.MethodPost, srv.URL+"/v1/messages", nil)
	p.applyHeaders(rawReq, false)
	if got := rawReq.Header.Get("Accept-Encoding"); got != "" {
		t.Fatalf("applyHeaders(stream=false) must not set Accept-Encoding, got %q", got)
	}

	if _, err := p.StreamChat(context.Background(), ChatRequest{
		Messages: []Message{{Role: RoleUser, Content: "hi"}},
	}, func(StreamEvent) error { return nil }); err != nil {
		t.Fatalf("StreamChat: %v", err)
	}
	if streamAcceptEncoding != "identity" {
		t.Errorf("StreamChat Accept-Encoding = %q, want %q", streamAcceptEncoding, "identity")
	}
	if streamAccept != "text/event-stream" {
		t.Errorf("StreamChat Accept = %q, want %q", streamAccept, "text/event-stream")
	}

	if _, err := p.Complete(context.Background(), CompleteRequest{
		Prompt: "hi",
	}); err != nil {
		t.Fatalf("Complete: %v", err)
	}
	if completeAcceptEncoding == "identity" {
		t.Errorf("Complete must not force Accept-Encoding: identity, got %q", completeAcceptEncoding)
	}
}
