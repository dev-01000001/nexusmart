package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/prometheus/client_golang/prometheus"
)

func gatherCounterValue(t *testing.T, reg *prometheus.Registry, metricName string, wantLabels map[string]string) float64 {
	t.Helper()
	mfs, err := reg.Gather()
	if err != nil {
		t.Fatalf("reg.Gather: %v", err)
	}
	for _, mf := range mfs {
		if mf.GetName() != metricName {
			continue
		}
		for _, m := range mf.GetMetric() {
			matched := true
			for k, wantV := range wantLabels {
				found := false
				for _, lp := range m.GetLabel() {
					if lp.GetName() == k && lp.GetValue() == wantV {
						found = true
						break
					}
				}
				if !found {
					matched = false
					break
				}
			}
			if matched && m.GetCounter() != nil {
				return m.GetCounter().GetValue()
			}
		}
	}
	return 0
}

func TestUCAI13_FeedbackRecordsVersionModelMetricsAndAggregatesQualityStats(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemoryStore()

	// Write a temporary eval history.jsonl containing two eval runs (older + newer) for prompt_v1/mock
	// and an eval-only cohort prompt_v2/claude-opus-5-5.
	histPath := filepath.Join(t.TempDir(), "history.jsonl")
	histContent := "" +
		`{"timestamp":"2026-12-01T10:00:00Z","prompt_version":"prompt_v1","model":"mock","metrics":{"pass_rate":0.88,"retrieval_recall_at_k":0.85,"retrieval_mrr":0.80,"product_hallucination_rate":0.02}}` + "\n" +
		`{"timestamp":"2026-12-08T17:56:53Z","prompt_version":"prompt_v1","model":"mock","metrics":{"pass_rate":0.96,"retrieval_recall_at_k":0.93,"retrieval_mrr":0.89,"product_hallucination_rate":0.01}}` + "\n" +
		`{"timestamp":"2026-12-10T09:00:00Z","prompt_version":"prompt_v2","model":"claude-opus-5-5","metrics":{"pass_rate":0.98,"retrieval_recall_at_k":0.95,"retrieval_mrr":0.92,"product_hallucination_rate":0.0}}` + "\n" +
		`not-valid-json` + "\n"
	if err := os.WriteFile(histPath, []byte(histContent), 0o600); err != nil {
		t.Fatalf("write history.jsonl: %v", err)
	}

	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	reg := prometheus.NewRegistry()
	m := NewMetrics(reg)

	cfg := config.Load()
	cfg.PromptVersion = "prompt_v1"
	cfg.EvalHistoryPath = histPath

	svc := New(Deps{
		Config:  cfg,
		LLM:     llm.NewMockProvider(100, 200),
		Store:   st,
		Metrics: m,
		Now:     func() time.Time { return now },
	})

	if _, err := st.EnsureConversation(ctx, store.Conversation{
		ID:        "conv-1",
		UserID:    "buyer-1",
		ShopID:    "shop-1",
		CreatedAt: now,
		UpdatedAt: now,
	}); err != nil {
		t.Fatalf("EnsureConversation: %v", err)
	}

	// Submit 3 helpful + 1 unhelpful feedback entries -> recorded with prompt_v1 / mock and Prometheus counter incremented.
	for i, helpful := range []bool{true, true, true, false} {
		msgID := "msg-" + string(rune('1'+i))
		if err := st.SaveMessage(ctx, store.Message{
			ID:             msgID,
			ConversationID: "conv-1",
			Role:           llm.RoleAssistant,
			Content:        "Trả lời thử nghiệm",
			CreatedAt:      now,
		}); err != nil {
			t.Fatalf("SaveMessage(%d): %v", i, err)
		}
		if err := svc.SubmitFeedback(ctx, "buyer-1", FeedbackRequest{
			ConversationID: "conv-1",
			MessageID:      msgID,
			Helpful:        helpful,
			Comment:        "Phản hồi thử nghiệm",
		}); err != nil {
			t.Fatalf("SubmitFeedback(%d): %v", i, err)
		}
	}

	// Verify stored feedback captured prompt_version and model.
	entries := st.FeedbackEntries()
	if len(entries) != 4 {
		t.Fatalf("FeedbackEntries len = %d, want 4", len(entries))
	}
	for _, e := range entries {
		if e.PromptVersion != "prompt_v1" || e.Model != "mock" {
			t.Fatalf("feedback missing version/model metadata: %+v", e)
		}
	}

	// Verify Prometheus quality metrics have prompt_version & model labels!
	if got := gatherCounterValue(t, reg, "assistant_feedback_total", map[string]string{
		"helpful": "true", "prompt_version": "prompt_v1", "model": "mock",
	}); got != 3 {
		t.Fatalf("assistant_feedback_total{helpful=true,prompt_version=prompt_v1,model=mock} = %v, want 3", got)
	}
	if got := gatherCounterValue(t, reg, "assistant_feedback_total", map[string]string{
		"helpful": "false", "prompt_version": "prompt_v1", "model": "mock",
	}); got != 1 {
		t.Fatalf("assistant_feedback_total{helpful=false,prompt_version=prompt_v1,model=mock} = %v, want 1", got)
	}

	// Verify recordUsageLog increments assistant_quality_responses_total{endpoint,prompt_version,model} on non-blocked responses.
	svc.recordUsageLog(ctx, "buyer-1", "shop-1", "chat", "mock", llm.Usage{InputTokens: 10, OutputTokens: 20}, 50, 10, false, "")
	svc.recordUsageLog(ctx, "buyer-1", "shop-1", "chat", "mock", llm.Usage{}, 5, 5, false, "prompt_injection")
	if got := gatherCounterValue(t, reg, "assistant_quality_responses_total", map[string]string{
		"endpoint": "chat", "prompt_version": "prompt_v1", "model": "mock",
	}); got != 1 {
		t.Fatalf("assistant_quality_responses_total{endpoint=chat,prompt_version=prompt_v1,model=mock} = %v, want 1", got)
	}

	// Also insert an out-of-window feedback entry (45 days ago) which must be excluded by default 30d window.
	if err := st.SaveFeedback(ctx, store.Feedback{
		ConversationID: "conv-old",
		UserID:         "buyer-old",
		Helpful:        false,
		PromptVersion:  "prompt_v0",
		Model:          "mock",
		CreatedAt:      now.Add(-45 * 24 * time.Hour),
	}); err != nil {
		t.Fatalf("SaveFeedback old: %v", err)
	}

	// Query default 30-day window.
	stats, err := svc.AdminGetQualityStats(ctx, nil, nil)
	if err != nil {
		t.Fatalf("AdminGetQualityStats: %v", err)
	}
	if stats.TotalFeedback != 4 || stats.HelpfulCount != 3 || stats.OverallHelpfulRatePct != 75.0 {
		t.Fatalf("unexpected overall quality stats: %+v", stats)
	}
	if len(stats.Buckets) != 2 {
		t.Fatalf("expected 2 buckets (prompt_v1/mock + eval-only prompt_v2/claude-opus-5-5), got %+v", stats.Buckets)
	}

	// First bucket must be prompt_v1/mock (4 feedback, 75%, merged with latest eval 0.96).
	b0 := stats.Buckets[0]
	if b0.PromptVersion != "prompt_v1" || b0.Model != "mock" ||
		b0.TotalFeedback != 4 || b0.HelpfulCount != 3 || b0.UnhelpfulCount != 1 || b0.HelpfulRatePct != 75.0 ||
		!b0.HasEval || b0.LatestEvalPassRate != 0.96 || b0.LatestEvalRecallAtK != 0.93 || b0.LatestEvalMRR != 0.89 || b0.LatestEvalHallucinationRate != 0.01 {
		t.Fatalf("unexpected bucket[0]: %+v", b0)
	}

	// Second bucket must be eval-only prompt_v2/claude-opus-5-5.
	b1 := stats.Buckets[1]
	if b1.PromptVersion != "prompt_v2" || b1.Model != "claude-opus-5-5" ||
		b1.TotalFeedback != 0 || !b1.HasEval || b1.LatestEvalPassRate != 0.98 {
		t.Fatalf("unexpected bucket[1]: %+v", b1)
	}
}

func TestUCAI13_AdminGetQualityStatsValidatesDateRange(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	svc := New(Deps{
		Config: config.Load(),
		Store:  store.NewMemoryStore(),
		Now:    func() time.Time { return now },
	})

	// from > to -> INVALID_DATE_RANGE.
	from := now
	to := now.Add(-time.Hour)
	if _, err := svc.AdminGetQualityStats(ctx, &from, &to); !errors.Is(err, ErrInvalidArgument) || ErrorCode(err) != "INVALID_DATE_RANGE" {
		t.Fatalf("from > to: want INVALID_DATE_RANGE, got err=%v code=%s", err, ErrorCode(err))
	}

	// span > 366 days -> INVALID_DATE_RANGE.
	tooOld := now.Add(-367 * 24 * time.Hour)
	if _, err := svc.AdminGetQualityStats(ctx, &tooOld, &now); !errors.Is(err, ErrInvalidArgument) || ErrorCode(err) != "INVALID_DATE_RANGE" {
		t.Fatalf("span > 366d: want INVALID_DATE_RANGE, got err=%v code=%s", err, ErrorCode(err))
	}
}
