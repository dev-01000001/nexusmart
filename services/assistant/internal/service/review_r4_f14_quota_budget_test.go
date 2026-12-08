package service

import (
	"context"
	"errors"
	"testing"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/quota"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type failingCompleteLLM struct {
	name string
	err  error
}

func (f *failingCompleteLLM) Name() string { return f.name }
func (f *failingCompleteLLM) StreamChat(context.Context, llm.ChatRequest, func(llm.StreamEvent) error) (llm.Usage, error) {
	return llm.Usage{}, f.err
}
func (f *failingCompleteLLM) Complete(context.Context, llm.CompleteRequest) (llm.CompleteResponse, error) {
	return llm.CompleteResponse{}, f.err
}

func TestReviewR4_F14_NoTokenLeakOnBudgetOrLLMErrorAndHardBudgetCap(t *testing.T) {
	ctx := context.Background()

	// 1. DescribeProduct repeated ErrBudgetExceeded must NOT leak daily user token quota.
	t.Run("describe_product_budget_exceeded_does_not_leak_tokens", func(t *testing.T) {
		qm := quota.NewMemoryManager(quota.Config{
			DailyUserTokenLimit: 1000,
			DailyCostLimitVND:   1000,
		})
		if _, err := qm.RecordCostVND(ctx, 1000); err != nil {
			t.Fatalf("RecordCostVND: %v", err)
		}

		svc := New(Deps{
			Config:    config.Load(),
			LLM:       &fakeLLM{name: "primary"},
			Guardrail: guardrail.New(),
			Quota:     qm,
		})
		cc := tools.CallContext{
			UserID:       "seller-leak-1",
			UserRole:     "seller",
			SellerShopID: "shop-1",
			RawBearer:    "tok",
		}
		for i := 0; i < 5; i++ {
			_, err := svc.DescribeProduct(ctx, cc, DescribeProductRequest{
				Name:     "Áo thun Cotton",
				Category: "Áo thun",
				PriceVND: 250000,
			})
			if !errors.Is(err, ErrBudgetExceeded) {
				t.Fatalf("call %d: expected ErrBudgetExceeded, got %v", i+1, err)
			}
		}

		// User must still have full 1000 daily token quota available (0 leaked).
		dec, err := qm.CheckAndReserveTokens(ctx, "user:seller-leak-1", 1000)
		if err != nil {
			t.Fatalf("CheckAndReserveTokens: %v", err)
		}
		if !dec.Allowed {
			t.Fatalf("DescribeProduct leaked user daily tokens on ErrBudgetExceeded: used=%d limit=%d", dec.UsedTokens, dec.LimitTokens)
		}
	})

	// 2. DescribeProduct LLM error must refund reserved tokens.
	t.Run("describe_product_llm_error_refunds_tokens", func(t *testing.T) {
		qm := quota.NewMemoryManager(quota.Config{
			DailyUserTokenLimit: 1000,
			DailyCostLimitVND:   500000,
		})
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       &failingCompleteLLM{name: "primary", err: errors.New("upstream 503")},
			Guardrail: guardrail.New(),
			Quota:     qm,
		})
		cc := tools.CallContext{
			UserID:       "seller-leak-2",
			UserRole:     "seller",
			SellerShopID: "shop-1",
			RawBearer:    "tok",
		}
		for i := 0; i < 4; i++ {
			_, err := svc.DescribeProduct(ctx, cc, DescribeProductRequest{
				Name:     "Áo khoác gió",
				Category: "Áo khoác",
				PriceVND: 420000,
			})
			if err == nil {
				t.Fatalf("call %d: expected LLM error, got nil", i+1)
			}
		}

		dec, err := qm.CheckAndReserveTokens(ctx, "user:seller-leak-2", 1000)
		if err != nil {
			t.Fatalf("CheckAndReserveTokens: %v", err)
		}
		if !dec.Allowed {
			t.Fatalf("DescribeProduct leaked user daily tokens on LLM error: used=%d limit=%d", dec.UsedTokens, dec.LimitTokens)
		}
	})

	// 3. StreamChat ErrBudgetExceeded (no fallbackLLM) must refund reserved tokens.
	t.Run("stream_chat_budget_exceeded_refunds_tokens", func(t *testing.T) {
		qm := quota.NewMemoryManager(quota.Config{
			DailyUserTokenLimit: 1000,
			DailyCostLimitVND:   1000,
		})
		_, _ = qm.RecordCostVND(ctx, 1000)

		svc := New(Deps{
			Config:    config.Load(),
			LLM:       &fakeLLM{name: "primary"},
			Guardrail: guardrail.New(),
			Tools:     &fakeTools{},
			Quota:     qm,
		})
		cc := tools.CallContext{UserID: "buyer-leak-3", UserRole: "buyer", ShopID: "shop-1"}
		for i := 0; i < 4; i++ {
			err := svc.StreamChat(ctx, cc, ChatRequest{
				ShopID:   "shop-1",
				Messages: []ChatMessage{{Role: "user", Content: "Xin chào cửa hàng"}},
			}, func(SSEEvent) error { return nil })
			if !errors.Is(err, ErrBudgetExceeded) {
				t.Fatalf("call %d: expected ErrBudgetExceeded, got %v", i+1, err)
			}
		}

		dec, err := qm.CheckAndReserveTokens(ctx, "user:buyer-leak-3", 1000)
		if err != nil {
			t.Fatalf("CheckAndReserveTokens: %v", err)
		}
		if !dec.Allowed {
			t.Fatalf("StreamChat leaked user daily tokens on ErrBudgetExceeded: used=%d limit=%d", dec.UsedTokens, dec.LimitTokens)
		}
	})

	// 4. Hard secondary cost cap stops fallbackLLM too and refunds user tokens.
	t.Run("fallback_llm_stops_at_hard_daily_cost_cap_and_refunds_tokens", func(t *testing.T) {
		qm := quota.NewMemoryManager(quota.Config{
			DailyUserTokenLimit: 2000,
			DailyCostLimitVND:   1000,
		})
		reg := prometheus.NewRegistry()
		metrics := NewMetrics(reg)
		primary := &fakeLLM{name: "anthropic"}
		fallback := &fakeLLM{name: "anthropic-fallback"}

		cfg := config.Load()
		cfg.DailyCostLimitVND = 1000
		cfg.LLMFallbackModel = "claude-haiku-5-5"

		svc := New(Deps{
			Config:      cfg,
			LLM:         primary,
			FallbackLLM: fallback,
			Guardrail:   guardrail.New(),
			Tools:       &fakeTools{},
			Quota:       qm,
			Metrics:     metrics,
		})
		cc := tools.CallContext{UserID: "buyer-hardcap", UserRole: "buyer", ShopID: "shop-1"}

		// Spend = soft limit (1000 VND) < default hard cap (1500 VND): fallbackLLM still runs.
		_, _ = qm.RecordCostVND(ctx, 1000)
		err := svc.StreamChat(ctx, cc, ChatRequest{
			ShopID:   "shop-1",
			Messages: []ChatMessage{{Role: "user", Content: "Xin chào"}},
		}, func(SSEEvent) error { return nil })
		if err != nil {
			t.Fatalf("expected fallbackLLM to serve between soft and hard cap, got err=%v", err)
		}
		if fallback.streamCalls != 1 {
			t.Fatalf("expected fallbackLLM streamCalls=1, got %d", fallback.streamCalls)
		}

		// Spend reaches hard cap (1500 VND): even fallbackLLM MUST stop with ErrBudgetExceeded.
		_, _ = qm.RecordCostVND(ctx, 500)
		for i := 0; i < 5; i++ {
			err = svc.StreamChat(ctx, cc, ChatRequest{
				ShopID:   "shop-1",
				Messages: []ChatMessage{{Role: "user", Content: "Hỏi tiếp lần nữa"}},
			}, func(SSEEvent) error { return nil })
			if !errors.Is(err, ErrBudgetExceeded) {
				t.Fatalf("hard cap call %d: expected ErrBudgetExceeded, got %v", i+1, err)
			}
		}
		if fallback.streamCalls != 1 {
			t.Fatalf("fallbackLLM must not be invoked past hard cap, got %d calls", fallback.streamCalls)
		}
		if cnt := counterMetricValue(t, reg, "assistant_guardrail_blocks_total", map[string]string{
			"category": "budget_hard_cap",
			"stage":    "quota",
		}); cnt != 5 {
			t.Fatalf("expected budget_hard_cap metric=5, got %v", cnt)
		}

		// Verify user quota was not drained by the 5 hard-capped rejections (only turn 1 used tokens).
		dec, err := qm.CheckAndReserveTokens(ctx, "user:buyer-hardcap", 1800)
		if err != nil {
			t.Fatalf("CheckAndReserveTokens: %v", err)
		}
		if !dec.Allowed {
			t.Fatalf("hard-capped StreamChat calls leaked user daily tokens: used=%d limit=%d", dec.UsedTokens, dec.LimitTokens)
		}
	})
}
