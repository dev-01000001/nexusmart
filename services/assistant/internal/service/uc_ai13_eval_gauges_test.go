package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/prometheus/client_golang/prometheus"
)

func gatherGaugeValue(t *testing.T, reg *prometheus.Registry, metricName string, wantLabels map[string]string) (float64, bool) {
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
			if matched && m.GetGauge() != nil {
				return m.GetGauge().GetValue(), true
			}
		}
	}
	return 0, false
}

func TestUCAI13_EvalRateGaugesStartupAndReload(t *testing.T) {
	histPath := filepath.Join(t.TempDir(), "history.jsonl")
	initial := "" +
		`{"timestamp":"2026-01-01T10:00:00Z","prompt_version":"prompt_v1","model":"mock","metrics":{"pass_rate":0.82,"grounded_rate":0.80}}` + "\n" +
		`{"timestamp":"2026-12-08T17:56:53Z","prompt_version":"prompt_v1","model":"mock","metrics":{"pass_rate":0.96,"grounded_rate":0.94}}` + "\n" +
		`{"timestamp":"2026-12-09T08:00:00Z","prompt_version":"prompt_v2","model":"claude-opus-5-5","metrics":{"pass_rate":0.99,"grounded_rate":0.97}}` + "\n"
	if err := os.WriteFile(histPath, []byte(initial), 0o600); err != nil {
		t.Fatalf("write initial history.jsonl: %v", err)
	}

	reg := prometheus.NewRegistry()
	m := NewMetrics(reg)
	cfg := config.Load()
	cfg.EvalHistoryPath = histPath

	svc := New(Deps{
		Config:  cfg,
		LLM:     llm.NewMockProvider(100, 200),
		Store:   store.NewMemoryStore(),
		Metrics: m,
		Now:     func() time.Time { return time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC) },
	})

	// 1. Gauges are populated immediately at startup from the latest record per (prompt_version, model).
	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_pass_rate", map[string]string{
		"prompt_version": "prompt_v1", "model": "mock",
	}); !ok || got != 0.96 {
		t.Fatalf("startup assistant_eval_pass_rate(prompt_v1,mock) = (%v, %v), want (0.96, true)", got, ok)
	}
	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_grounded_rate", map[string]string{
		"prompt_version": "prompt_v1", "model": "mock",
	}); !ok || got != 0.94 {
		t.Fatalf("startup assistant_eval_grounded_rate(prompt_v1,mock) = (%v, %v), want (0.94, true)", got, ok)
	}
	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_pass_rate", map[string]string{
		"prompt_version": "prompt_v2", "model": "claude-opus-5-5",
	}); !ok || got != 0.99 {
		t.Fatalf("startup assistant_eval_pass_rate(prompt_v2,claude-opus-5-5) = (%v, %v), want (0.99, true)", got, ok)
	}
	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_grounded_rate", map[string]string{
		"prompt_version": "prompt_v2", "model": "claude-opus-5-5",
	}); !ok || got != 0.97 {
		t.Fatalf("startup assistant_eval_grounded_rate(prompt_v2,claude-opus-5-5) = (%v, %v), want (0.97, true)", got, ok)
	}

	// 2. Appending a newer eval run and calling AdminGetQualityStats updates both gauges.
	updated := initial + `{"timestamp":"2026-12-11T11:30:00Z","prompt_version":"prompt_v1","model":"mock","metrics":{"pass_rate":1.0,"grounded_rate":0.98}}` + "\n"
	if err := os.WriteFile(histPath, []byte(updated), 0o600); err != nil {
		t.Fatalf("append history.jsonl: %v", err)
	}

	stats, err := svc.AdminGetQualityStats(context.Background(), nil, nil)
	if err != nil {
		t.Fatalf("AdminGetQualityStats: %v", err)
	}
	if len(stats.Buckets) != 2 {
		t.Fatalf("expected 2 quality buckets, got %d", len(stats.Buckets))
	}

	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_pass_rate", map[string]string{
		"prompt_version": "prompt_v1", "model": "mock",
	}); !ok || got != 1.0 {
		t.Fatalf("reloaded assistant_eval_pass_rate(prompt_v1,mock) = (%v, %v), want (1.0, true)", got, ok)
	}
	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_grounded_rate", map[string]string{
		"prompt_version": "prompt_v1", "model": "mock",
	}); !ok || got != 0.98 {
		t.Fatalf("reloaded assistant_eval_grounded_rate(prompt_v1,mock) = (%v, %v), want (0.98, true)", got, ok)
	}
}

func TestUCAI13_EvalRateGaugesFallbackToDefaultBundledPath(t *testing.T) {
	bundled := filepath.Join(t.TempDir(), "history.jsonl")
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "evals", "assistant", "history.jsonl"))
	if err != nil {
		t.Fatalf("read repo evals/assistant/history.jsonl: %v", err)
	}
	if err := os.WriteFile(bundled, raw, 0o600); err != nil {
		t.Fatalf("copy bundled history.jsonl: %v", err)
	}

	origDefault := defaultEvalHistoryPath
	defaultEvalHistoryPath = bundled
	t.Cleanup(func() { defaultEvalHistoryPath = origDefault })

	reg := prometheus.NewRegistry()
	m := NewMetrics(reg)
	cfg := config.Load()
	cfg.EvalHistoryPath = ""

	_ = New(Deps{
		Config:  cfg,
		LLM:     llm.NewMockProvider(100, 200),
		Store:   store.NewMemoryStore(),
		Metrics: m,
	})

	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_pass_rate", map[string]string{
		"prompt_version": "prompt_v1", "model": "mock",
	}); !ok || got != 1.0 {
		t.Fatalf("default bundled assistant_eval_pass_rate = (%v, %v), want (1.0, true)", got, ok)
	}
	if got, ok := gatherGaugeValue(t, reg, "assistant_eval_grounded_rate", map[string]string{
		"prompt_version": "prompt_v1", "model": "mock",
	}); !ok || got != 1.0 {
		t.Fatalf("default bundled assistant_eval_grounded_rate = (%v, %v), want (1.0, true)", got, ok)
	}
}
