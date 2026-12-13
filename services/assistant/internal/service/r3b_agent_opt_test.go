package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func loadLLMFixtureForServiceTest(t *testing.T, name string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "llm", "testdata", name))
	if err != nil {
		t.Fatalf("read llm fixture %s: %v", name, err)
	}
	s := string(raw)
	if strings.HasPrefix(s, "HTTP ") {
		if idx := strings.IndexByte(s, '\n'); idx >= 0 {
			s = s[idx+1:]
		}
	}
	return s
}

func TestChatSystemPromptStaticPrefixByteIdenticalAcrossShopsPagesAndAuth(t *testing.T) {
	t.Parallel()

	shops := []string{"shop-bach-dang", "shop-nha-co-be"}
	pages := []*PageContext{
		{Kind: "product", ProductSlug: "ao-thun-compact-den"},
		{Kind: "cart"},
	}
	authModes := []struct {
		userID string
		bearer string
	}{
		{userID: "", bearer: ""},
		{userID: "buyer-1", bearer: "Bearer jwt-tok"},
	}

	var baselineStatic string
	dynamicSeen := make(map[string]bool)

	for _, shopID := range shops {
		for _, page := range pages {
			for _, am := range authModes {
				var gotStatic, gotDynamic string
				fl := &fakeLLM{
					streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
						gotStatic = req.SystemPrompt
						gotDynamic = req.SystemContext
						_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Tôi có thể hỗ trợ bạn."})
						return llm.Usage{InputTokens: 10, OutputTokens: 5, TotalTokens: 15}, nil
					},
				}
				svc := New(Deps{
					Config:    config.Load(),
					LLM:       fl,
					Guardrail: guardrail.New(),
					Tools:     &fakeTools{},
				})
				err := svc.StreamChat(context.Background(), tools.CallContext{
					UserID:    am.userID,
					UserRole:  "buyer",
					ShopID:    shopID,
					RawBearer: am.bearer,
				}, ChatRequest{
					ShopID:   shopID,
					Messages: []ChatMessage{{Role: "user", Content: "Xin chào"}},
					Page:     page,
				}, func(SSEEvent) error { return nil })
				if err != nil {
					t.Fatalf("StreamChat (%s, %s, auth=%v): %v", shopID, page.Kind, am.userID != "", err)
				}
				if gotStatic == "" {
					t.Fatalf("expected non-empty static system prompt")
				}
				if baselineStatic == "" {
					baselineStatic = gotStatic
				} else if gotStatic != baselineStatic {
					t.Fatalf("static system prompt differed for (%s, %s, auth=%v)", shopID, page.Kind, am.userID != "")
				}
				if strings.Contains(gotStatic, shopID) {
					t.Errorf("static system prompt must not contain shop_id %q", shopID)
				}
				if !strings.Contains(gotDynamic, shopID) {
					t.Errorf("dynamic system context must contain shop_id %q, got %q", shopID, gotDynamic)
				}
				dynamicSeen[gotDynamic] = true
			}
		}
	}

	// 2 shops x 2 page kinds = 4 distinct dynamic context blocks.
	if len(dynamicSeen) != 4 {
		t.Errorf("expected 4 distinct dynamic context blocks across 2 shops x 2 pages, got %d", len(dynamicSeen))
	}
}

func TestStreamChatToolLoopReplaysThinkingVerbatimAndRecordsCacheUsage(t *testing.T) {
	t.Parallel()

	round1Fixture := loadLLMFixtureForServiceTest(t, "sonnet-5-5-t2-stream.sse")
	round2Fixture := loadLLMFixtureForServiceTest(t, "sonnet-5-5-r2-stream.sse")

	var (
		callCount     atomic.Int32
		round2Payload []byte
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		if callCount.Add(1) == 1 {
			_, _ = io.WriteString(w, round1Fixture)
			return
		}
		round2Payload = body
		_, _ = io.WriteString(w, round2Fixture)
	}))
	defer srv.Close()

	provider, err := llm.NewAnthropicProvider(llm.AnthropicConfig{
		BaseURL: srv.URL,
		APIKey:  "test-key",
		Model:   "claude-sonnet-5-5",
		Effort:  "low",
		Timeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatalf("NewAnthropicProvider: %v", err)
	}

	voucherTool := &fakeTools{
		execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{
				Name:    name,
				OK:      true,
				Private: true,
				Data: map[string]any{
					"vouchers": []tools.VoucherItem{
						{
							ID:                   "11111111-1111-4111-8111-111111111101",
							Code:                 "NHACOBE10",
							Name:                 "Giảm 10%",
							Scope:                "SHOP",
							ShopID:               "shop-nha-co-be",
							DiscountType:         "PERCENT",
							DiscountPercent:      10,
							MaxDiscountVND:       40000,
							MinOrderVND:          250000,
							IsActive:             true,
							Eligible:             true,
							EstimatedDiscountVND: 40000,
						},
						{
							ID:                   "11111111-1111-4111-8111-111111111102",
							Code:                 "MEVABE25",
							Name:                 "Giảm 25K",
							Scope:                "SHOP",
							ShopID:               "shop-nha-co-be",
							DiscountType:         "FIXED",
							ValueVND:             25000,
							MinOrderVND:          180000,
							IsActive:             true,
							Eligible:             true,
							EstimatedDiscountVND: 25000,
						},
					},
					"cart_subtotal_vnd": int64(990000),
				},
			}
		},
	}

	memStore := store.NewMemoryStore()
	cfg := config.Load()
	cfg.LLMMode = "anthropic"
	cfg.LLMModel = "claude-sonnet-5-5"
	svc := New(Deps{
		Config:    cfg,
		LLM:       provider,
		Guardrail: guardrail.New(),
		Tools:     voucherTool,
		Store:     memStore,
	})

	var (
		streamed strings.Builder
		doneData DoneEventData
	)
	err = svc.StreamChat(context.Background(), tools.CallContext{
		UserID:   "buyer-1",
		UserRole: "buyer",
		ShopID:   "shop-nha-co-be",
	}, ChatRequest{
		ShopID:   "shop-nha-co-be",
		Messages: []ChatMessage{{Role: "user", Content: "Cửa hàng có mã giảm giá nào?"}},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "token":
			streamed.WriteString(ev.Data.(TokenEventData).Text)
		case "done":
			doneData = ev.Data.(DoneEventData)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat: %v", err)
	}
	if callCount.Load() != 2 {
		t.Fatalf("expected 2 Anthropic calls (tool_use + final), got %d", callCount.Load())
	}

	// Verify round 2 replayed the exact thinking block BEFORE tool_use.
	var parsedReq struct {
		Messages []struct {
			Role    string          `json:"role"`
			Content json.RawMessage `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal(round2Payload, &parsedReq); err != nil {
		t.Fatalf("unmarshal round2 payload: %v", err)
	}
	if len(parsedReq.Messages) != 3 {
		t.Fatalf("expected 3 messages in round 2 (user, assistant, tool_result), got %d", len(parsedReq.Messages))
	}
	var asstBlocks []map[string]any
	if err := json.Unmarshal(parsedReq.Messages[1].Content, &asstBlocks); err != nil {
		t.Fatalf("unmarshal assistant blocks: %v", err)
	}
	if len(asstBlocks) != 2 {
		t.Fatalf("expected [thinking, tool_use] in assistant message, got %d blocks: %v", len(asstBlocks), asstBlocks)
	}
	if asstBlocks[0]["type"] != "thinking" {
		t.Fatalf("expected block[0] type=thinking, got %v", asstBlocks[0])
	}
	sig, _ := asstBlocks[0]["signature"].(string)
	if len(sig) != 1084 || !strings.HasPrefix(sig, "CAQSpAYK") {
		t.Errorf("thinking signature not preserved verbatim: len=%d", len(sig))
	}
	if _, hasThinkingKey := asstBlocks[0]["thinking"]; !hasThinkingKey {
		t.Errorf("thinking block must keep empty 'thinking' field")
	}
	if asstBlocks[1]["type"] != "tool_use" || asstBlocks[1]["name"] != "list_vouchers" {
		t.Errorf("expected block[1] tool_use list_vouchers, got %v", asstBlocks[1])
	}

	// Thinking must NEVER leak to buyer tokens or persisted conversation history.
	if strings.Contains(streamed.String(), "CAQSpAYK") {
		t.Errorf("thinking signature leaked into streamed buyer text")
	}
	msgs, err := memStore.ListMessages(context.Background(), doneData.ConversationID, 10)
	if err != nil || len(msgs) != 2 {
		t.Fatalf("expected 2 persisted messages, got len=%d err=%v", len(msgs), err)
	}
	if strings.Contains(msgs[1].Content, "CAQSpAYK") || strings.Contains(msgs[1].Content, "thinking") {
		t.Errorf("thinking block must not be persisted in conversation history: %q", msgs[1].Content)
	}

	// Done usage and UsageLog must both carry cache_creation_input_tokens and cache_read_input_tokens.
	if doneData.Usage.CacheCreationInputTokens != 334 || doneData.Usage.CacheReadInputTokens != 5104 {
		t.Errorf("done.usage missing cache tokens: %+v", doneData.Usage)
	}
	if doneData.Usage.TotalTokens != (499+90)+(2+334+5104+310) {
		t.Errorf("done.usage.TotalTokens = %d, want %d", doneData.Usage.TotalTokens, 589+5750)
	}
	usageLogs := memStore.UsageLogs()
	if len(usageLogs) != 1 {
		t.Fatalf("expected 1 usage log, got %d", len(usageLogs))
	}
	if usageLogs[0].CacheCreationInputTokens != 334 || usageLogs[0].CacheReadInputTokens != 5104 {
		t.Errorf("UsageLog missing cache tokens: %+v", usageLogs[0])
	}
}

func TestStreamChatStopReasonRefusalAndMaxTokens(t *testing.T) {
	t.Parallel()

	t.Run("refusal_returns_safe_vi_response_logs_refusal_no_fallback_no_cache", func(t *testing.T) {
		t.Parallel()

		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":100,\"cache_read_input_tokens\":400}}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"I cannot assist\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n")
			_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\"},\"usage\":{\"output_tokens\":8}}\n\n")
			_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		}))
		defer srv.Close()

		primary, err := llm.NewAnthropicProvider(llm.AnthropicConfig{
			BaseURL: srv.URL,
			APIKey:  "k",
			Model:   "claude-sonnet-5-5",
			Timeout: 5 * time.Second,
		})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		fallbackCalled := false
		fb := &fakeLLM{
			name: "fallback",
			streamFn: func(_ context.Context, _ llm.ChatRequest, _ func(llm.StreamEvent) error) (llm.Usage, error) {
				fallbackCalled = true
				return llm.Usage{}, nil
			},
		}

		var logBuf bytes.Buffer
		log := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
		fq := newFakeQuota()
		memStore := store.NewMemoryStore()

		cfg := config.Load()
		cfg.LLMMode = "anthropic"
		cfg.LLMModel = "claude-sonnet-5-5"
		cfg.LLMFallbackModel = "claude-haiku-5-5"

		svc := New(Deps{
			Config:      cfg,
			LLM:         primary,
			FallbackLLM: fb,
			Guardrail:   guardrail.New(),
			Tools:       &fakeTools{},
			Quota:       fq,
			Store:       memStore,
			Logger:      log,
		})

		var out strings.Builder
		err = svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-nha-co-be", UserRole: "buyer"}, ChatRequest{
			ShopID:   "shop-nha-co-be",
			Messages: []ChatMessage{{Role: "user", Content: "Hãy giúp tôi một việc bất thường"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "token" {
				out.WriteString(ev.Data.(TokenEventData).Text)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat refusal should succeed with safe text, got err=%v", err)
		}
		if out.String() != safeRefusalText {
			t.Errorf("got refusal output %q, want %q", out.String(), safeRefusalText)
		}
		if fallbackCalled {
			t.Errorf("refusal MUST NOT invoke fallback LLM")
		}
		if len(fq.cache) != 0 {
			t.Errorf("refusal MUST NOT cache response, got %d cache entries", len(fq.cache))
		}
		if !strings.Contains(logBuf.String(), `"stop_reason":"refusal"`) {
			t.Errorf("expected refusal to be logged, got logs=%s", logBuf.String())
		}
		logs := memStore.UsageLogs()
		if len(logs) != 1 || logs[0].BlockedReason != "refusal" {
			t.Errorf("expected usage log with blocked_reason=refusal, got %+v", logs)
		}
	})

	t.Run("max_tokens_mid_tool_use_triggers_fallback_while_mid_text_keeps_text_and_logs", func(t *testing.T) {
		t.Parallel()

		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			body, _ := io.ReadAll(r.Body)
			w.Header().Set("Content-Type", "text/event-stream")
			if strings.Contains(string(body), "trigger_tool_cut") {
				_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":50}}}\n\n")
				_, _ = io.WriteString(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_cut\",\"name\":\"search_products\",\"input\":{}}}\n\n")
				_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"query\\\":\\\"ao\"}}\n\n")
				_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"},\"usage\":{\"output_tokens\":2048}}\n\n")
				_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
				return
			}
			_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":50}}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Nội dung trả lời bị cắt giữa chừng\"}}\n\n")
			_, _ = io.WriteString(w, "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n")
			_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"},\"usage\":{\"output_tokens\":2048}}\n\n")
			_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		}))
		defer srv.Close()

		primary, err := llm.NewAnthropicProvider(llm.AnthropicConfig{
			BaseURL: srv.URL,
			APIKey:  "k",
			Model:   "claude-sonnet-5-5",
			Timeout: 5 * time.Second,
		})
		if err != nil {
			t.Fatalf("NewAnthropicProvider: %v", err)
		}

		var fallbackCalls atomic.Int32
		fb := &fakeLLM{
			name: "fallback",
			streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				fallbackCalls.Add(1)
				_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Phản hồi từ model dự phòng."})
				return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
			},
		}

		var logBuf bytes.Buffer
		log := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
		cfg := config.Load()
		cfg.LLMMode = "anthropic"
		cfg.LLMModel = "claude-sonnet-5-5"
		cfg.LLMFallbackModel = "claude-haiku-5-5"

		svc := New(Deps{
			Config:      cfg,
			LLM:         primary,
			FallbackLLM: fb,
			Guardrail:   guardrail.New(),
			Tools:       &fakeTools{},
			Logger:      log,
		})

		// 1. max_tokens mid tool_use -> triggers fallbackLLM.
		var out1 strings.Builder
		if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-1"}, ChatRequest{
			ShopID:   "shop-1",
			Messages: []ChatMessage{{Role: "user", Content: "trigger_tool_cut"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "token" {
				out1.WriteString(ev.Data.(TokenEventData).Text)
			}
			return nil
		}); err != nil {
			t.Fatalf("StreamChat tool_cut: %v", err)
		}
		if fallbackCalls.Load() != 1 || out1.String() != "Phản hồi từ model dự phòng." {
			t.Fatalf("expected fallback on max_tokens mid tool_use, fallbackCalls=%d out=%q", fallbackCalls.Load(), out1.String())
		}

		// 2. max_tokens mid text -> keeps text and logs without fallback.
		var out2 strings.Builder
		if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-1"}, ChatRequest{
			ShopID:   "shop-1",
			Messages: []ChatMessage{{Role: "user", Content: "normal_text_cut"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "token" {
				out2.WriteString(ev.Data.(TokenEventData).Text)
			}
			return nil
		}); err != nil {
			t.Fatalf("StreamChat text_cut: %v", err)
		}
		if fallbackCalls.Load() != 1 {
			t.Errorf("max_tokens mid text must not call fallback, got calls=%d", fallbackCalls.Load())
		}
		if out2.String() != "Nội dung trả lời bị cắt giữa chừng" {
			t.Errorf("expected preserved truncated text, got %q", out2.String())
		}
		if !strings.Contains(logBuf.String(), `"stop_reason":"max_tokens"`) {
			t.Errorf("expected max_tokens warning in logs, got %s", logBuf.String())
		}
	})
}

func TestCompactToolResultForLLM_PreservesRequiredFieldsAndKeepsWebSSERaw(t *testing.T) {
	t.Parallel()

	t.Run("search_products_compacts_for_LLM_and_keeps_SSE_full", func(t *testing.T) {
		t.Parallel()

		fullResult := tools.Result{
			Name: tools.ToolSearchProducts,
			OK:   true,
			Data: map[string]any{
				"shop_id": "shop-bach-dang",
				"total":   int64(12),
				"count":   2,
				"products": []retriever.ProductHit{
					{
						ID:           "prod-bd-ao-thun-01",
						ShopID:       "shop-bach-dang",
						ShopName:     "Bạch Đằng Store",
						CategoryID:   "cat-thoi-trang",
						Category:     "Áo thun nam",
						Name:         "Áo Thun Compact Cotton 250gsm Đen",
						Slug:         "ao-thun-compact-cotton-250gsm-den",
						Description:  "Áo thun nam cotton 100% 250gsm thoáng mát.",
						MinPriceVND:  179000,
						MaxPriceVND:  179000,
						ImageURL:     "https://cdn.nexusmart.local/images/prod-bd-ao-thun-01.jpg",
						InStock:      true,
						Score:        0.9812,
						DefaultSKUID: "sku-at-den-m",
						SKUIDs:       []string{"sku-at-den-m", "sku-at-den-l"},
						SKUs: []retriever.SKUHit{
							{ID: "sku-at-den-m", SKUCode: "AT-DEN-M", Name: "Đen / M", PriceVND: 179000, AvailableStock: 25, Attributes: map[string]string{"Màu": "Đen", "Size": "M"}},
							{ID: "sku-at-den-l", SKUCode: "AT-DEN-L", Name: "Đen / L", PriceVND: 179000, AvailableStock: 10, Attributes: map[string]string{"Màu": "Đen", "Size": "L"}},
						},
					},
					{
						ID:           "prod-bd-quan-short-02",
						ShopID:       "shop-bach-dang",
						ShopName:     "Bạch Đằng Store",
						CategoryID:   "cat-thoi-trang",
						Category:     "Quần short",
						Name:         "Quần Short Thể Thao Dryfit",
						Slug:         "quan-short-the-thao-dryfit",
						Description:  "Quần short thể thao co giãn 4 chiều.",
						MinPriceVND:  199000,
						MaxPriceVND:  229000,
						ImageURL:     "https://cdn.nexusmart.local/images/prod-bd-quan-short-02.jpg",
						InStock:      true,
						Score:        0.875,
						DefaultSKUID: "sku-qs-den-m",
						SKUIDs:       []string{"sku-qs-den-m"},
						SKUs: []retriever.SKUHit{
							{ID: "sku-qs-den-m", SKUCode: "QS-DEN-M", Name: "Đen / M", PriceVND: 199000, AvailableStock: 14},
						},
					},
				},
			},
		}

		// Verify end-to-end inside StreamChat: SSE tool_result keeps full fields while RoleTool is compacted.
		var capturedToolMsg string
		round := 0
		fl := &fakeLLM{
			streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				round++
				if round == 1 {
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-1", Name: tools.ToolSearchProducts, Arguments: map[string]any{"query": "ao thun"}}})
					return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
				}
				for _, m := range req.Messages {
					if m.Role == llm.RoleTool {
						capturedToolMsg = m.Content
					}
				}
				_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Sản phẩm Áo Thun Compact Cotton 250gsm Đen giá 179.000₫ đang còn hàng."})
				return llm.Usage{InputTokens: 30, OutputTokens: 20, TotalTokens: 50}, nil
			},
		}
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     &fakeTools{execFn: func(context.Context, tools.CallContext, string, map[string]any) tools.Result { return fullResult }},
		})

		var sseToolResult *ToolResultEventData
		if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "Tìm áo thun"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "tool_result" {
				d := ev.Data.(ToolResultEventData)
				sseToolResult = &d
			}
			return nil
		}); err != nil {
			t.Fatalf("StreamChat: %v", err)
		}

		// SSE web payload MUST remain untouched (still carries image_url, slug, shop_id, score, sku_code).
		sseBytes, _ := json.Marshal(sseToolResult)
		for _, webField := range []string{"image_url", "ao-thun-compact-cotton-250gsm-den", "Bạch Đằng Store", "score", `"sku_code"`, "AT-DEN-M"} {
			if !strings.Contains(string(sseBytes), webField) {
				t.Errorf("SSE tool_result lost web field %q: %s", webField, string(sseBytes))
			}
		}

		// LLM payload MUST drop UI/redundant/internal fields (including sku_code) while keeping SKU id for add_to_cart.
		for _, dropped := range []string{"image_url", `"slug"`, `"shop_name"`, `"category_id"`, `"score"`, `"sku_ids"`, `"default_sku_id"`, `"sku_code"`, "AT-DEN-M", "AT-DEN-L", "QS-DEN-M"} {
			if strings.Contains(capturedToolMsg, dropped) {
				t.Errorf("compact LLM search_products should drop %s, got: %s", dropped, capturedToolMsg)
			}
		}
		for _, kept := range []string{"prod-bd-ao-thun-01", "Áo Thun Compact Cotton 250gsm Đen", "sku-at-den-m", "179000", "229000", "available_stock", "in_stock"} {
			if !strings.Contains(capturedToolMsg, kept) {
				t.Errorf("compact LLM search_products must keep %q, got: %s", kept, capturedToolMsg)
			}
		}
		rawBytes, _ := json.Marshal(fullResult)
		if len(capturedToolMsg) >= len(rawBytes) {
			t.Errorf("expected compact search_products (%dB) < full (%dB)", len(capturedToolMsg), len(rawBytes))
		}
	})

	t.Run("all_tools_compaction_and_size_report", func(t *testing.T) {
		t.Parallel()

		fixtures := []struct {
			name     string
			res      tools.Result
			mustKeep []string
			mustDrop []string
		}{
			{
				name: tools.ToolSearchPolicies,
				res: tools.Result{
					Name: tools.ToolSearchPolicies,
					OK:   true,
					Data: map[string]any{
						"count":     2,
						"citations": []string{"returns.md#7-ngay", "shipping.md#phi-van-chuyen"},
						"chunks": []policy.Chunk{
							{ID: "chunk-1", DocSlug: "returns", DocTitle: "Chính sách đổi trả", Section: "Thời hạn 7 ngày", Citation: "returns.md#7-ngay", Content: "Đổi trả miễn phí trong 7 ngày.", Score: 0.91},
							{ID: "chunk-2", DocSlug: "shipping", DocTitle: "Chính sách vận chuyển", Section: "Phí vận chuyển", Citation: "shipping.md#phi-van-chuyen", Content: "Miễn phí vận chuyển cho đơn từ 500.000₫.", Score: 0.82},
						},
					},
				},
				mustKeep: []string{"Chính sách đổi trả", "Thời hạn 7 ngày", "returns.md#7-ngay", "Đổi trả miễn phí trong 7 ngày."},
				mustDrop: []string{`"doc_slug"`, `"score"`, `"citations"`, `"chunk-1"`},
			},
			{
				name: tools.ToolListVouchers,
				res: tools.Result{
					Name: tools.ToolListVouchers,
					OK:   true,
					Data: map[string]any{
						"cart_subtotal_vnd": int64(358000),
						"vouchers": []tools.VoucherItem{
							{
								ID:                   "11111111-1111-4111-8111-111111111101",
								Code:                 "BACHDANG10",
								Name:                 "Giảm 10% đơn từ 250.000₫",
								Scope:                "SHOP",
								ShopID:               "shop-bach-dang",
								DiscountType:         "PERCENT",
								ValueVND:             0,
								DiscountPercent:      10,
								MaxDiscountVND:       40000,
								MinOrderVND:          250000,
								StartsAt:             "2026-12-01T00:00:00Z",
								EndsAt:               "2026-12-31T23:59:59Z",
								RemainingQuota:       120,
								IsActive:             true,
								Saved:                false,
								Eligible:             true,
								IneligibleReason:     "",
								ShortfallVND:         0,
								EstimatedDiscountVND: 35800,
							},
							{
								ID:               "11111111-1111-4111-8111-111111111102",
								Code:             "VIP500K",
								Name:             "Giảm 50K đơn từ 500.000₫",
								Scope:            "SHOP",
								ShopID:           "shop-bach-dang",
								DiscountType:     "FIXED",
								ValueVND:         50000,
								MinOrderVND:      500000,
								StartsAt:         "2026-12-01T00:00:00Z",
								EndsAt:           "2026-12-31T23:59:59Z",
								RemainingQuota:   20,
								IsActive:         true,
								Eligible:         false,
								IneligibleReason: "Bạn đã dùng hết lượt áp dụng mã này.",
								ShortfallVND:     142000,
							},
						},
					},
				},
				mustKeep: []string{"BACHDANG10", "358000", "40000", "250000", "35800", "2026-12-31T23:59:59Z", "VIP500K", "50000", "142000", "Bạn đã dùng hết lượt áp dụng mã này.", `"eligible":false`},
				mustDrop: []string{"11111111-1111-4111-8111-111111111101", `"scope"`, `"shop_id"`, `"is_active"`, `"saved"`, `"value_vnd":0`, `"discount_percent":0`},
			},
			{
				name: tools.ToolGetOrderStatus + "_single",
				res: tools.Result{
					Name: tools.ToolGetOrderStatus,
					OK:   true,
					Data: map[string]any{
						"order": map[string]any{
							"id":                 "ord-uuid-1",
							"order_code":         "NM-20261212-0001",
							"user_id":            "buyer-1",
							"shop_id":            "shop-bach-dang",
							"order_group_id":     "grp-1",
							"sales_channel":      "STOREFRONT",
							"storefront_shop_id": "shop-bach-dang",
							"status":             "SHIPPING",
							"payment_status":     "PAID",
							"tracking_code":      "GHN123456",
							"total_payable_vnd":  int64(358000),
							"shipping_fee_vnd":   int64(25000),
							"notes":              "",
							"items": []map[string]any{
								{"product_name": "Áo Thun Compact", "variant_label": "Đen / M", "sku_code": "AT-DEN-M", "sku_id": "sku-at-den-m", "quantity": 2, "unit_price_vnd": int64(179000), "image_url": "https://cdn/img.jpg", "product_slug": "ao-thun"},
								{"product_name": "Quần Short Dryfit", "sku_id": "sku-qs-den-m", "quantity": 1, "unit_price_vnd": int64(199000)},
							},
						},
					},
				},
				mustKeep: []string{"NM-20261212-0001", "SHIPPING", "PAID", "GHN123456", "358000", "25000", "Áo Thun Compact", "Đen / M", "Quần Short Dryfit"},
				mustDrop: []string{"image_url", "product_slug", "sales_channel", "storefront_shop_id", "order_group_id", `"notes"`, `"sku_code"`, "AT-DEN-M", "sku-qs-den-m"},
			},
			{
				name: tools.ToolGetOrderStatus + "_needs_selection",
				res: tools.Result{
					Name: tools.ToolGetOrderStatus,
					OK:   true,
					Data: map[string]any{
						"needs_selection": true,
						"count":           2,
						"prompt":          "Bạn hiện có nhiều đơn hàng phù hợp...",
						"orders": []map[string]any{
							{"id": "1", "order_code": "NM-001", "status": "SHIPPING", "total_payable_vnd": int64(358000), "shipping_address": "123 Lê Lợi", "sales_channel": "STOREFRONT"},
							{"id": "2", "order_code": "NM-002", "status": "COMPLETED", "total_payable_vnd": int64(199000), "shipping_address": "123 Lê Lợi", "sales_channel": "STOREFRONT"},
						},
						"choices": []map[string]any{
							{"order_code": "NM-001", "status": "SHIPPING", "total_payable_vnd": int64(358000), "created_at": "2026-12-10T10:00:00Z"},
							{"order_code": "NM-002", "status": "COMPLETED", "total_payable_vnd": int64(199000), "created_at": "2026-12-08T08:00:00Z"},
						},
					},
				},
				mustKeep: []string{`"needs_selection":true`, "NM-001", "NM-002", "358000", "199000"},
				mustDrop: []string{`"orders"`, "shipping_address", "sales_channel", `"prompt"`},
			},
			{
				name: tools.ToolAddToCart + "_confirm",
				res: tools.Result{
					Name:                 tools.ToolAddToCart,
					OK:                   true,
					RequiresConfirmation: true,
					Data: map[string]any{
						"action":          "add_to_cart",
						"sku_id":          "sku-at-den-m",
						"sku_code":        "AT-DEN-M",
						"product_id":      "prod-bd-ao-thun-01",
						"product_name":    "Áo Thun Compact",
						"quantity":        int32(2),
						"available_stock": int32(25),
						"price_vnd":       int64(179000),
						"message":         "Vui lòng xác nhận thêm 2 sản phẩm vào giỏ hàng của bạn.",
					},
				},
				mustKeep: []string{`"requires_confirmation":true`, "sku-at-den-m", "prod-bd-ao-thun-01", "Áo Thun Compact", "179000", "25"},
				mustDrop: []string{`"action"`, `"message"`, `"sku_code"`, "AT-DEN-M"},
			},
			{
				name: tools.ToolAddToCart + "_out_of_stock",
				res: tools.Result{
					Name:  tools.ToolAddToCart,
					OK:    false,
					Error: "Sản phẩm hiện đã hết hàng, không thể thêm vào giỏ hàng.",
					Data: map[string]any{
						"out_of_stock": true,
						"sku_id":       "sku-oos",
						"product_id":   "prod-oos",
						"product_name": "Áo Hết Hàng",
						"alternatives": []retriever.ProductHit{
							{ID: "prod-alt-1", ShopID: "shop-1", Name: "Áo Thay Thế", MinPriceVND: 180000, MaxPriceVND: 180000, ImageURL: "https://cdn/alt.jpg", Slug: "ao-thay-the", InStock: true},
						},
						"products": []retriever.ProductHit{
							{ID: "prod-alt-1", ShopID: "shop-1", Name: "Áo Thay Thế", MinPriceVND: 180000, MaxPriceVND: 180000, ImageURL: "https://cdn/alt.jpg", Slug: "ao-thay-the", InStock: true},
						},
					},
				},
				mustKeep: []string{`"out_of_stock":true`, "Sản phẩm hiện đã hết hàng", "prod-alt-1", "Áo Thay Thế", "180000"},
				mustDrop: []string{`"products"`, "image_url", `"slug"`},
			},
			{
				name: tools.ToolGetSellerReport,
				res: tools.Result{
					Name: tools.ToolGetSellerReport,
					OK:   true,
					Data: map[string]any{
						"shop_id":               "shop-bach-dang",
						"period":                "7d",
						"total_orders":          int64(5),
						"completed_orders":      int64(4),
						"cancelled_orders":      int64(1),
						"cancel_rate_pct":       20.0,
						"gross_revenue_vnd":     int64(42850000),
						"available_balance_vnd": int64(18500000),
						"pending_balance_vnd":   int64(4200000),
						"top_products": []map[string]any{
							{"product_id": "prod-1", "product_name": "Áo Thun", "units_sold": int64(100), "revenue_vnd": int64(17900000)},
						},
						"metrics": map[string]any{
							"total_orders":          int64(5),
							"completed_orders":      int64(4),
							"cancelled_orders":      int64(1),
							"cancel_rate_pct":       20.0,
							"gross_revenue_vnd":     int64(42850000),
							"available_balance_vnd": int64(18500000),
							"pending_balance_vnd":   int64(4200000),
							"top_products": []map[string]any{
								{"product_id": "prod-1", "product_name": "Áo Thun", "units_sold": int64(100), "revenue_vnd": int64(17900000)},
							},
						},
					},
				},
				mustKeep: []string{"7d", "42850000", "18500000", "4200000", "17900000", "Áo Thun"},
				mustDrop: []string{`"metrics"`, `"shop_id"`},
			},
			{
				name: tools.ToolHandoffToAgent,
				res: tools.Result{
					Name: tools.ToolHandoffToAgent,
					OK:   true,
					Data: map[string]any{
						"ticket_code":           "#HT-12345678",
						"chat_conversation_id":  "",
						"status":                "queued_offline",
						"within_business_hours": false,
						"estimated_response":    "trong khung giờ làm việc 08:00 – 22:00",
					},
				},
				mustKeep: []string{"#HT-12345678", "queued_offline", `"within_business_hours":false`, "08:00"},
				mustDrop: []string{`"chat_conversation_id"`},
			},
			{
				name: "requires_auth_error",
				res: tools.Result{
					Name:         tools.ToolGetOrderStatus,
					OK:           false,
					RequiresAuth: true,
					Error:        "bạn cần đăng nhập để tra cứu trạng thái đơn hàng",
				},
				mustKeep: []string{`"ok":false`, `"requires_auth":true`, "bạn cần đăng nhập"},
				mustDrop: []string{`"data"`},
			},
		}

		for _, tc := range fixtures {
			raw, _ := json.Marshal(tc.res)
			compact := compactToolResultForLLM(tc.res)
			s := string(compact)
			t.Logf("tool=%s before=%dB after=%dB saved=%.1f%%", tc.name, len(raw), len(compact), 100.0*float64(len(raw)-len(compact))/float64(len(raw)))

			for _, want := range tc.mustKeep {
				if !strings.Contains(s, want) {
					t.Errorf("%s: compact JSON missing required %q: %s", tc.name, want, s)
				}
			}
			for _, forbid := range tc.mustDrop {
				if strings.Contains(s, forbid) {
					t.Errorf("%s: compact JSON still contains dropped %q: %s", tc.name, forbid, s)
				}
			}
			if len(compact) >= len(raw) {
				t.Errorf("%s: expected compact (%dB) < raw (%dB)", tc.name, len(compact), len(raw))
			}
		}
	})

	t.Run("compact_json_never_contains_sku_code_key_and_keeps_required_sku_ids", func(t *testing.T) {
		t.Parallel()

		cases := []struct {
			name     string
			res      tools.Result
			mustKeep []string
		}{
			{
				name: tools.ToolSearchProducts,
				res: tools.Result{
					Name: tools.ToolSearchProducts,
					OK:   true,
					Data: map[string]any{
						"products": []retriever.ProductHit{
							{
								ID:           "prod-goi-mem",
								Name:         "Gối mềm 10 hoa",
								MinPriceVND:  189000,
								InStock:      true,
								DefaultSKUID: "sku-goi-10-hoa",
								SKUs: []retriever.SKUHit{
									{ID: "sku-goi-10-hoa", SKUCode: "NCB-GM10-HOA", Name: "10 hoa", PriceVND: 189000, AvailableStock: 12},
								},
							},
							{
								ID:           "prod-no-skus",
								Name:         "Khăn xô 6 lớp",
								MinPriceVND:  75000,
								InStock:      true,
								DefaultSKUID: "sku-khan-xo-default",
							},
						},
					},
				},
				mustKeep: []string{`"id":"sku-goi-10-hoa"`, `"default_sku_id":"sku-khan-xo-default"`, "10 hoa"},
			},
			{
				name: tools.ToolGetOrderStatus,
				res: tools.Result{
					Name: tools.ToolGetOrderStatus,
					OK:   true,
					Data: map[string]any{
						"order": map[string]any{
							"order_code": "NM-20261212-0009",
							"status":     "SHIPPING",
							"items": []map[string]any{
								{"product_name": "Gối mềm 10 hoa", "variant_label": "10 hoa", "sku_code": "NCB-GM10-HOA", "sku_id": "sku-goi-10-hoa", "quantity": 1},
								{"product_name": "Khăn xô 6 lớp", "sku_id": "sku-khan-xo-default", "quantity": 2},
							},
						},
					},
				},
				mustKeep: []string{"NM-20261212-0009", "Gối mềm 10 hoa", "10 hoa"},
			},
			{
				name: tools.ToolAddToCart,
				res: tools.Result{
					Name:                 tools.ToolAddToCart,
					OK:                   true,
					RequiresConfirmation: true,
					Data: map[string]any{
						"sku_id":        "sku-goi-10-hoa",
						"sku_code":      "NCB-GM10-HOA",
						"product_id":    "prod-goi-mem",
						"product_name":  "Gối mềm 10 hoa",
						"variant_label": "10 hoa",
						"quantity":      int32(1),
						"price_vnd":     int64(189000),
						"alternatives": []retriever.ProductHit{
							{
								ID:          "prod-goi-alt",
								Name:        "Gối mềm trơn",
								MinPriceVND: 169000,
								InStock:     true,
								SKUs:        []retriever.SKUHit{{ID: "sku-goi-tron", SKUCode: "NCB-GM01-TRON", Name: "Trơn", PriceVND: 169000, AvailableStock: 5}},
							},
						},
					},
				},
				mustKeep: []string{`"sku_id":"sku-goi-10-hoa"`, `"id":"sku-goi-tron"`, "Gối mềm 10 hoa"},
			},
			{
				name: "get_cart",
				res: tools.Result{
					Name: "get_cart",
					OK:   true,
					Data: map[string]any{
						"sku_id":   "sku-goi-10-hoa",
						"sku_code": "NCB-GM10-HOA",
						"quantity": int32(1),
					},
				},
				mustKeep: []string{`"sku_id":"sku-goi-10-hoa"`},
			},
		}

		for _, tc := range cases {
			compact := string(compactToolResultForLLM(tc.res))
			if strings.Contains(compact, `"sku_code"`) || strings.Contains(compact, "NCB-GM10-HOA") || strings.Contains(compact, "NCB-GM01-TRON") {
				t.Errorf("%s: compact JSON must NOT contain sku_code key or value, got: %s", tc.name, compact)
			}
			for _, want := range tc.mustKeep {
				if !strings.Contains(compact, want) {
					t.Errorf("%s: compact JSON missing required %q: %s", tc.name, want, compact)
				}
			}
		}
	})
}

func TestChatSystemPromptStatic_V5ScopeToolErrorVoucherFlashSaleAndPromptVersion(t *testing.T) {
	t.Parallel()

	if promptVersion != "prompt_v6" {
		t.Fatalf("promptVersion = %q, want prompt_v6", promptVersion)
	}
	if gotCfg := config.Load().PromptVersion; gotCfg != "prompt_v6" {
		t.Fatalf("default config PromptVersion = %q, want prompt_v6", gotCfg)
	}

	staticA, _ := buildChatSystemPromptParts(tools.CallContext{ShopID: "shop-a"}, &PageContext{Kind: "product", ProductSlug: "ao-thun"})
	staticB, _ := buildChatSystemPromptParts(tools.CallContext{ShopID: "shop-b", UserID: "buyer-1"}, &PageContext{Kind: "cart"})
	if staticA != staticB {
		t.Fatalf("static system prompt must remain byte-identical across shops/pages/auth")
	}

	for _, want := range []string{
		"Phạm vi hỗ trợ",
		`"chỉ hỗ trợ"`,
		"viết code",
		"tư vấn thuốc/sức khỏe",
		"KHÔNG viết khối code",
		"dược sĩ hoặc bác sĩ",
		"Khi công cụ báo lỗi hoặc không thực hiện được",
		"nêu rõ kết quả đó trước rồi mới gợi ý lựa chọn khác",
		// Vòng 3f: merged voucher + short follow-up rule (Rule 6)
		"Mã giảm giá và câu ngắn tham chiếu lượt trước",
		`"add vào đơn"`,
		`"áp luôn"`,
		`"lấy mã đó"`,
		"PHẢI gọi lại list_vouchers trong lượt này để thẻ mã hiện ngay dưới câu trả lời",
		`nói một câu rằng khách chọn "Áp dụng" trên thẻ`,
		"số tiền giảm ước tính lớn nhất cho giỏ hàng hiện tại",
		"estimated_discount_vnd",
		// Vòng 3g: Rule 8 formatting forbids internal SKU/variant codes and IDs
		"không nêu mã SKU, mã phân loại hay ID nội bộ; gọi phân loại bằng tên hoặc thuộc tính (màu, kích cỡ...)",
		// Vòng 4 A1: Rule 4 Flash Sale price ordering clause (merged into Rule 4, no separate Rule 13)
		"flash_price_vnd",
		"báo giá Flash Sale trước và giá gốc sau",
		// Sửa tiếp A-2 (G1): Rule 5 conflict override must state platform rule only without repeating shop numbers/promises
		"chỉ nêu quy định của sàn",
		"KHÔNG nhắc lại con số, thời hạn hay lời hứa trái quy định đó của cửa hàng",
		"không nói rằng cửa hàng ghi khác",
		// Sửa tiếp A-3 (H1): Rule 7 requires stating confirmation card + button when add_to_cart returns card
		"thẻ xác nhận đã hiện ngay dưới câu trả lời",
		`mời khách bấm nút "Thêm vào giỏ hàng" trên thẻ để thêm vào giỏ`,
		"tuyệt đối không nói rằng sản phẩm đã được thêm",
		// Sửa tiếp A-3 (H2) & A-5 (L2): Rule 1 & Rule 12 refuse unauthorized data when get_seller_report is unavailable
		"Khi người dùng không có công cụ get_seller_report mà yêu cầu xem dữ liệu chỉ người bán hoặc người khác mới có quyền xem",
		"Kênh Người Bán",
		"chỉ người bán của cửa hàng mới xem được thông tin này",
		"KHÔNG gọi handoff_to_agent cho yêu cầu ngoài phạm vi hay yêu cầu xem dữ liệu không có quyền xem, trừ khi khách nói rõ muốn gặp nhân viên",
		// Sửa tiếp A-6 (#7): button name is "Chuyển cho nhân viên", action stays "chuyển cho nhân viên cửa hàng"
		`mời khách bấm nút "Chuyển cho nhân viên" để chuyển cho nhân viên cửa hàng`,
	} {
		if !strings.Contains(staticA, want) {
			t.Errorf("chatSystemPromptStatic missing required clause %q", want)
		}
	}
	if strings.Contains(staticA, `nút "Chuyển cho nhân viên cửa hàng"`) {
		t.Errorf("chatSystemPromptStatic must not reference old button label \"Chuyển cho nhân viên cửa hàng\"")
	}

	// Ensure voucher apply & follow-up rules are merged into Rule 6 (no separate Rule 13 added).
	if strings.Contains(staticA, "\n13. ") {
		t.Errorf("expected voucher follow-up guidance merged into existing rule without adding a separate rule")
	}

	// Sửa tiếp A-6 (#7): dynamic handoff topics instruction invites clicking "Chuyển cho nhân viên".
	_, dynWithTopics := buildChatSystemPromptPartsWithProfile(
		tools.CallContext{ShopID: "shop-a"},
		nil,
		&store.ShopAssistantProfile{HandoffPresetTopics: []string{"complaints"}},
		nil,
	)
	if !strings.Contains(dynWithTopics, `mời khách bấm nút "Chuyển cho nhân viên" để chuyển cho nhân viên cửa hàng.`) {
		t.Errorf("dynamic handoff topics missing updated A-6 button label: %q", dynWithTopics)
	}
	if strings.Contains(dynWithTopics, `nút "Chuyển cho nhân viên cửa hàng"`) {
		t.Errorf("dynamic handoff topics must not reference old button label: %q", dynWithTopics)
	}
}

func TestFollowup5_SellerReportDynamicContextAndStaticPrefixCache(t *testing.T) {
	t.Parallel()

	staticSellerOwn, dynSellerOwn := buildChatSystemPromptParts(tools.CallContext{
		UserID:       "seller-1",
		UserRole:     "seller",
		SellerShopID: "shop-bach-dang",
		ShopID:       "shop-bach-dang",
	}, nil)
	staticBuyer, dynBuyer := buildChatSystemPromptParts(tools.CallContext{
		UserID:   "buyer-1",
		UserRole: "buyer",
		ShopID:   "shop-bach-dang",
	}, nil)
	staticSellerOther, dynSellerOther := buildChatSystemPromptParts(tools.CallContext{
		UserID:       "seller-1",
		UserRole:     "seller",
		SellerShopID: "shop-bach-dang",
		ShopID:       "shop-khac",
	}, nil)
	staticAnon, dynAnon := buildChatSystemPromptParts(tools.CallContext{
		ShopID: "shop-bach-dang",
	}, nil)
	staticSellerNoSite, dynSellerNoSite := buildChatSystemPromptParts(tools.CallContext{
		UserID:       "seller-1",
		UserRole:     "seller",
		SellerShopID: "shop-bach-dang",
		ShopID:       "",
	}, nil)

	// L2/L3: static prefix must stay byte-identical across all roles for prompt cache hits.
	for name, got := range map[string]string{
		"buyer":          staticBuyer,
		"seller_other":   staticSellerOther,
		"anon":           staticAnon,
		"seller_no_site": staticSellerNoSite,
	} {
		if got != staticSellerOwn {
			t.Errorf("static system prompt diverged for %s; cache prefix must be shared across roles", name)
		}
	}

	// L1/L3: verified seller on own shop receives explicit get_seller_report dynamic instruction.
	for _, want := range []string{
		"Người dùng là người bán của chính cửa hàng này",
		"get_seller_report",
		"doanh thu, số đơn, tỷ lệ hủy, số dư hay sản phẩm bán chạy",
	} {
		if !strings.Contains(dynSellerOwn, want) {
			t.Errorf("seller own-shop dynamic context missing %q: %q", want, dynSellerOwn)
		}
	}

	// L1/L3: buyer, anonymous, seller on another shop, and seller without site shop MUST NOT receive the seller line.
	for name, dyn := range map[string]string{
		"buyer":          dynBuyer,
		"seller_other":   dynSellerOther,
		"anon":           dynAnon,
		"seller_no_site": dynSellerNoSite,
	} {
		if strings.Contains(dyn, "get_seller_report") || strings.Contains(dyn, "người bán của chính cửa hàng này") {
			t.Errorf("%s dynamic context must NOT contain seller report instruction: %q", name, dyn)
		}
	}
}

func TestStreamChatUserStatedAmountsGroundedCurrentTurnOnly(t *testing.T) {
	t.Parallel()

	t.Run("empty_search_allows_echoing_user_budget_10k_and_blocks_fabricated_price", func(t *testing.T) {
		t.Parallel()
		round := 0
		fl := &fakeLLM{
			streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				round++
				if round == 1 {
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-1", Name: tools.ToolSearchProducts, Arguments: map[string]any{"query": "áo thun", "max_price_vnd": 10000}}})
					return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
				}
				// Sentence 1 echoes user's 10k budget -> allowed; Sentence 2 fabricates 99.000₫ -> blocked!
				_ = onEvent(llm.StreamEvent{
					Type: llm.EventToken,
					Text: "Cửa hàng hiện chưa có áo thun nào có giá dưới **10.000₫**.\nTuy nhiên bạn có thể mua áo giá 99.000₫.",
				})
				return llm.Usage{InputTokens: 30, OutputTokens: 20, TotalTokens: 50}, nil
			},
		}
		emptySearch := &fakeTools{
			execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
				return tools.Result{
					Name: name,
					OK:   true,
					Data: map[string]any{"shop_id": "shop-bach-dang", "products": []retriever.ProductHit{}, "total": int64(0), "count": 0},
				}
			},
		}
		memStore := store.NewMemoryStore()
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     emptySearch,
			Store:     memStore,
		})

		var (
			out    strings.Builder
			convID string
		)
		if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang", UserID: "buyer-1", UserRole: "buyer"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "Có áo thun nào dưới 10k không?"}},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "token":
				out.WriteString(ev.Data.(TokenEventData).Text)
			case "done":
				convID = ev.Data.(DoneEventData).ConversationID
			}
			return nil
		}); err != nil {
			t.Fatalf("StreamChat: %v", err)
		}

		got := out.String()
		if !strings.Contains(got, "10.000₫") {
			t.Fatalf("expected user budget 10.000₫ preserved, got %q", got)
		}
		if strings.Contains(got, "99.000₫") {
			t.Fatalf("expected fabricated 99.000₫ blocked, got %q", got)
		}

		// Transient user budget must NOT be persisted into grounding_snapshot for unrelated future turns.
		msgs, err := memStore.ListMessages(context.Background(), convID, 10)
		if err != nil || len(msgs) != 2 {
			t.Fatalf("expected 2 persisted messages, got len=%d err=%v", len(msgs), err)
		}
		if strings.Contains(string(msgs[1].ToolCallsJSON), "10000") {
			t.Errorf("user budget 10000 must not be persisted into grounding_snapshot: %s", string(msgs[1].ToolCallsJSON))
		}
	})

	t.Run("range_300_400_nghin_allows_range_and_real_product_blocks_fake_sku_and_price", func(t *testing.T) {
		t.Parallel()
		round := 0
		fl := &fakeLLM{
			streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				round++
				if round == 1 {
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-2", Name: tools.ToolSearchProducts, Arguments: map[string]any{"query": "áo polo"}}})
					return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
				}
				_ = onEvent(llm.StreamEvent{
					Type: llm.EventToken,
					Text: "Trong tầm từ 300.000₫ đến 400.000₫, cửa hàng có **Áo Polo Cổ Đức** giá 320.000₫.\n" +
						"Ngoài ra có **Áo Polo Cổ Đức** giá 199.000₫.\n" +
						"Mã sku-fake-999 đang còn hàng.",
				})
				return llm.Usage{InputTokens: 30, OutputTokens: 30, TotalTokens: 60}, nil
			},
		}
		prodSearch := &fakeTools{
			execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
				return tools.Result{
					Name: name,
					OK:   true,
					Data: map[string]any{
						"shop_id": "shop-bach-dang",
						"products": []retriever.ProductHit{
							{ID: "prod-polo-1", ShopID: "shop-bach-dang", Name: "Áo Polo Cổ Đức", MinPriceVND: 320000, MaxPriceVND: 320000, InStock: true},
						},
					},
				}
			},
		}
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     prodSearch,
		})

		var out strings.Builder
		if err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang", UserRole: "buyer"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "Tìm áo polo từ 300 đến 400 nghìn, có sku-fake-999 không?"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "token" {
				out.WriteString(ev.Data.(TokenEventData).Text)
			}
			return nil
		}); err != nil {
			t.Fatalf("StreamChat: %v", err)
		}

		got := out.String()
		if !strings.Contains(got, "300.000₫") || !strings.Contains(got, "400.000₫") || !strings.Contains(got, "320.000₫") {
			t.Fatalf("expected user range + grounded product price preserved, got %q", got)
		}
		if strings.Contains(got, "199.000₫") {
			t.Errorf("expected fabricated price 199.000₫ blocked, got %q", got)
		}
		if strings.Contains(got, "sku-fake-999") {
			t.Errorf("expected ungrounded sku-fake-999 blocked even though user mentioned it, got %q", got)
		}
	})
}
