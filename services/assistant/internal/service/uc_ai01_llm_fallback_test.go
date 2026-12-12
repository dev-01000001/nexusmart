package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func TestUCAI01_LLMErrorFallsBackToKeywordProductSearch(t *testing.T) {
	gr := guardrail.New()
	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{
			ID:          "prod-bd-ao",
			ShopID:      "shop-bach-dang",
			Slug:        "ao-thun-cotton-compact",
			Name:        "Áo thun Cotton Compact",
			MinPriceVND: 249000,
			MaxPriceVND: 249000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: "sku-bd-m", SKUCode: "BD-AT01-M", Name: "Trắng / M", PriceVND: 249000, AvailableStock: 10},
			},
		},
		{
			ID:          "prod-other-ao",
			ShopID:      "shop-other",
			Slug:        "ao-thun-doi-thu",
			Name:        "Áo thun Cotton Đối Thủ",
			MinPriceVND: 199000,
			InStock:     true,
		},
	}, gr)

	failingLLM := &fakeLLM{
		name: "anthropic",
		streamFn: func(context.Context, llm.ChatRequest, func(llm.StreamEvent) error) (llm.Usage, error) {
			return llm.Usage{}, errors.New("upstream 504 gateway timeout")
		},
	}

	t.Run("provider error falls back to keyword search with shop-scoped product cards (not 502)", func(t *testing.T) {
		fq := newFakeQuota()
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       failingLLM,
			Guardrail: gr,
			Products:  memRet,
			Quota:     fq,
			Store:     store.NewMemoryStore(),
		})

		var (
			text    strings.Builder
			results []ToolResultEventData
			doneEv  *DoneEventData
		)
		err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "áo thun cotton"}},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					text.WriteString(tok.Text)
				}
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok {
					results = append(results, tr)
				}
			case "done":
				if d, ok := ev.Data.(DoneEventData); ok {
					cp := d
					doneEv = &cp
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("expected graceful keyword fallback (nil err, no 502), got err=%v", err)
		}
		if !strings.Contains(text.String(), "Trợ lý đang bận, đây là các sản phẩm khớp từ khóa của bạn") {
			t.Fatalf("expected honest busy + keyword fallback banner, got %q", text.String())
		}
		if len(results) != 1 || results[0].Name != tools.ToolSearchProducts || !results[0].OK {
			t.Fatalf("expected 1 search_products tool_result for product cards, got %+v", results)
		}
		hits, ok := results[0].Data["products"].([]retriever.ProductHit)
		if !ok || len(hits) != 1 || hits[0].ID != "prod-bd-ao" || hits[0].ShopID != "shop-bach-dang" {
			t.Fatalf("expected only own-shop product hit prod-bd-ao, got %+v", results[0].Data["products"])
		}
		if doneEv == nil || doneEv.Model != "keyword-fallback" || len(doneEv.Products) != 1 || doneEv.Products[0].ID != "prod-bd-ao" {
			t.Fatalf("unexpected done event: %+v", doneEv)
		}
		if len(fq.cache) != 0 {
			t.Fatalf("keyword fallback response must not be cached in Redis, got %d cache entries", len(fq.cache))
		}
	})

	t.Run("provider error with no matching products returns apology and search suggestion (not 502)", func(t *testing.T) {
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       failingLLM,
			Guardrail: gr,
			Products:  memRet,
			Quota:     newFakeQuota(),
			Store:     store.NewMemoryStore(),
		})

		var (
			text    strings.Builder
			results []ToolResultEventData
			doneEv  *DoneEventData
		)
		err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "máy bay trực thăng không tồn tại"}},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					text.WriteString(tok.Text)
				}
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok {
					results = append(results, tr)
				}
			case "done":
				if d, ok := ev.Data.(DoneEventData); ok {
					cp := d
					doneEv = &cp
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("expected graceful apology fallback (nil err, no 502), got err=%v", err)
		}
		if len(results) != 0 {
			t.Fatalf("expected no product card tool_result when 0 hits, got %+v", results)
		}
		out := text.String()
		if !strings.Contains(out, "Trợ lý AI hiện đang bận") || !strings.Contains(out, "/search") || strings.Contains(out, "Xin lỗi") {
			t.Fatalf("expected clean busy message + /search suggestion without 'Xin lỗi', got %q", out)
		}
		if doneEv == nil || doneEv.Model != "keyword-fallback" || len(doneEv.Products) != 0 {
			t.Fatalf("unexpected done event: %+v", doneEv)
		}
	})

	t.Run("timeout deadline exceeded on LLM still runs keyword fallback", func(t *testing.T) {
		timeoutLLM := &fakeLLM{
			name: "anthropic",
			streamFn: func(context.Context, llm.ChatRequest, func(llm.StreamEvent) error) (llm.Usage, error) {
				return llm.Usage{}, context.DeadlineExceeded
			},
		}
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       timeoutLLM,
			Guardrail: gr,
			Products:  memRet,
			Quota:     newFakeQuota(),
			Store:     store.NewMemoryStore(),
		})

		var gotProducts int
		err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "áo thun"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "done" {
				if d, ok := ev.Data.(DoneEventData); ok {
					gotProducts = len(d.Products)
				}
			}
			return nil
		})
		if err != nil || gotProducts != 1 {
			t.Fatalf("expected timeout fallback with 1 product, got err=%v products=%d", err, gotProducts)
		}
	})

	t.Run("client context cancellation is NOT masked as fallback", func(t *testing.T) {
		canceledCtx, cancel := context.WithCancel(context.Background())
		cancel()
		svc := New(Deps{
			Config: config.Load(),
			LLM: &fakeLLM{
				name: "anthropic",
				streamFn: func(context.Context, llm.ChatRequest, func(llm.StreamEvent) error) (llm.Usage, error) {
					return llm.Usage{}, context.Canceled
				},
			},
			Guardrail: gr,
			Products:  memRet,
			Quota:     newFakeQuota(),
		})
		err := svc.StreamChat(canceledCtx, tools.CallContext{ShopID: "shop-bach-dang"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "áo thun"}},
		}, func(SSEEvent) error { return nil })
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled propagated, got %v", err)
		}
	})

	// Sanity check: keep llm import used cleanly even if fakeLLM changes.
	_ = llm.RoleUser
}

type ctxCheckingQuota struct {
	*fakeQuota
	actualCalls   int
	actualCtxErrs []error
	hadDeadlines  []bool
}

func (q *ctxCheckingQuota) RecordActualTokens(ctx context.Context, subject string, delta int64) error {
	q.actualCalls++
	q.actualCtxErrs = append(q.actualCtxErrs, ctx.Err())
	_, hasDL := ctx.Deadline()
	q.hadDeadlines = append(q.hadDeadlines, hasDL)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return q.fakeQuota.RecordActualTokens(ctx, subject, delta)
}

type ctxCheckingStore struct {
	*store.MemoryStore
	ensureCalls  int
	saveMsgCalls int
	usageCalls   int
	ctxErrs      []error
	hadDeadlines []bool
}

func (s *ctxCheckingStore) recordCtx(ctx context.Context) error {
	s.ctxErrs = append(s.ctxErrs, ctx.Err())
	_, hasDL := ctx.Deadline()
	s.hadDeadlines = append(s.hadDeadlines, hasDL)
	return ctx.Err()
}

func (s *ctxCheckingStore) EnsureConversation(ctx context.Context, c store.Conversation) (store.Conversation, error) {
	s.ensureCalls++
	if err := s.recordCtx(ctx); err != nil {
		return store.Conversation{}, err
	}
	return s.MemoryStore.EnsureConversation(ctx, c)
}

func (s *ctxCheckingStore) SaveMessage(ctx context.Context, m store.Message) error {
	s.saveMsgCalls++
	if err := s.recordCtx(ctx); err != nil {
		return err
	}
	return s.MemoryStore.SaveMessage(ctx, m)
}

func (s *ctxCheckingStore) SaveUsageLog(ctx context.Context, u store.UsageLog) error {
	s.usageCalls++
	if err := s.recordCtx(ctx); err != nil {
		return err
	}
	return s.MemoryStore.SaveUsageLog(ctx, u)
}

func TestUCAI01_KeywordFallbackRoundGuardAndDetachedCleanupCtx(t *testing.T) {
	gr := guardrail.New()
	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{
			ID:          "prod-bd-ao",
			ShopID:      "shop-bach-dang",
			Slug:        "ao-thun-cotton-compact",
			Name:        "Áo thun Cotton Compact",
			MinPriceVND: 249000,
			MaxPriceVND: 249000,
			InStock:     true,
		},
	}, gr)

	t.Run("round>0 LLM failure after tool_result MUST NOT invoke keyword fallback", func(t *testing.T) {
		reg := tools.NewRegistry(memRet, nil, nil, gr, nil)
		llmCalls := 0
		round1Err := errors.New("upstream 504 on summary round")
		roundLLM := &fakeLLM{
			name: "anthropic",
			streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				llmCalls++
				if llmCalls == 1 {
					if err := onEvent(llm.StreamEvent{
						Type: llm.EventToolCall,
						ToolCall: &llm.ToolCall{
							ID:        "tc-search-1",
							Name:      tools.ToolSearchProducts,
							Arguments: map[string]any{"query": "áo thun"},
						},
					}); err != nil {
						return llm.Usage{}, err
					}
					return llm.Usage{InputTokens: 100, OutputTokens: 20, TotalTokens: 120}, nil
				}
				return llm.Usage{}, round1Err
			},
		}

		svc := New(Deps{
			Config:    config.Load(),
			LLM:       roundLLM,
			Tools:     reg,
			Guardrail: gr,
			Products:  memRet,
			Quota:     newFakeQuota(),
			Store:     store.NewMemoryStore(),
		})

		var events []SSEEvent
		err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "áo thun"}},
		}, func(ev SSEEvent) error {
			events = append(events, ev)
			return nil
		})

		if !errors.Is(err, round1Err) {
			t.Fatalf("expected round-1 error %v propagated (no keyword fallback), got %v", round1Err, err)
		}
		for _, ev := range events {
			if ev.Type == "tool_result" {
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.ID == "fallback_search" {
					t.Fatalf("fallback_search must NOT fire after round 0 tool execution: %+v", tr)
				}
			}
			if ev.Type == "done" {
				t.Fatalf("must NOT emit keyword-fallback done event on round>0 failure: %+v", ev.Data)
			}
		}
	})

	t.Run("expired deadline ctx during LLM still completes reconcileQuota, persistChatTurn, and recordUsageLog", func(t *testing.T) {
		fq := &ctxCheckingQuota{fakeQuota: newFakeQuota()}
		st := &ctxCheckingStore{MemoryStore: store.NewMemoryStore()}

		deadlineCtx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
		defer cancel()

		slowTimeoutLLM := &fakeLLM{
			name: "anthropic",
			streamFn: func(ctx context.Context, _ llm.ChatRequest, _ func(llm.StreamEvent) error) (llm.Usage, error) {
				<-ctx.Done()
				return llm.Usage{}, ctx.Err()
			},
		}

		svc := New(Deps{
			Config:    config.Load(),
			LLM:       slowTimeoutLLM,
			Guardrail: gr,
			Products:  memRet,
			Quota:     fq,
			Store:     st,
		})

		err := svc.StreamChat(deadlineCtx, tools.CallContext{UserID: "u-1", ShopID: "shop-bach-dang"}, ChatRequest{
			ShopID:   "shop-bach-dang",
			Messages: []ChatMessage{{Role: "user", Content: "áo thun"}},
		}, func(SSEEvent) error { return nil })
		if err != nil {
			t.Fatalf("expected keyword fallback success on deadline exceeded, got %v", err)
		}

		if fq.actualCalls != 1 {
			t.Fatalf("expected RecordActualTokens called once, got %d", fq.actualCalls)
		}
		if fq.actualCtxErrs[0] != nil {
			t.Fatalf("reconcileQuota received expired ctx: %v", fq.actualCtxErrs[0])
		}
		if !fq.hadDeadlines[0] {
			t.Fatalf("reconcileQuota detached ctx must have a bounded timeout")
		}
		if st.ensureCalls != 1 || st.saveMsgCalls != 2 || st.usageCalls != 1 {
			t.Fatalf("expected ensure=1 saveMsg=2 usage=1, got ensure=%d saveMsg=%d usage=%d",
				st.ensureCalls, st.saveMsgCalls, st.usageCalls)
		}
		for i, cerr := range st.ctxErrs {
			if cerr != nil {
				t.Fatalf("store call %d received expired ctx: %v", i, cerr)
			}
			if !st.hadDeadlines[i] {
				t.Fatalf("store call %d detached ctx must have a bounded timeout", i)
			}
		}
	})
}
