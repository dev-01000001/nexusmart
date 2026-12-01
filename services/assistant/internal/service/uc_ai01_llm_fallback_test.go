package service

import (
	"context"
	"errors"
	"strings"
	"testing"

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
		if !strings.Contains(out, "Xin lỗi") || !strings.Contains(out, "/search") {
			t.Fatalf("expected apology + /search suggestion, got %q", out)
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
