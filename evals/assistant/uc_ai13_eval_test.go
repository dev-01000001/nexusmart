package evals

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/pkg/evalharness"
)

func TestUCAI13_ComputeRetrievalMetricsRecallAndMRR(t *testing.T) {
	// Rank 1 hit, full recall.
	recall, mrr := computeRetrievalMetrics(
		[]string{"prod-at-trang", "prod-at-xamda"},
		[]string{"prod-at-trang", "prod-at-xamda", "prod-at-xanhthan"},
		5,
	)
	if recall != 1.0 || mrr != 1.0 {
		t.Fatalf("expected recall=1.0 mrr=1.0, got recall=%.4f mrr=%.4f", recall, mrr)
	}

	// First relevant item at rank 2, second relevant item beyond cutoff k=3 -> Recall@3=0.5, MRR=0.5.
	recall, mrr = computeRetrievalMetrics(
		[]string{"prod-a", "prod-b"},
		[]string{"prod-x", "prod-a", "prod-y", "prod-b"},
		3,
	)
	if recall != 0.5 || mrr != 0.5 {
		t.Fatalf("expected recall=0.5 mrr=0.5, got recall=%.4f mrr=%.4f", recall, mrr)
	}

	// No relevant items retrieved.
	recall, mrr = computeRetrievalMetrics([]string{"prod-a"}, []string{"prod-x", "prod-y"}, 5)
	if recall != 0 || mrr != 0 {
		t.Fatalf("expected recall=0 mrr=0, got recall=%.4f mrr=%.4f", recall, mrr)
	}
}

func TestUCAI13_CompareBaselineDetectsRegressions(t *testing.T) {
	base := &Baseline{
		PromptVersion:            "prompt_v1",
		Model:                    "mock",
		RecallK:                  5,
		MaxDropTolerance:         0.02,
		MaxHallucinationIncrease: 0.0,
		Metrics: BaselineMetrics{
			PassRate:                 1.0,
			GroundedRate:             1.0,
			ProductHallucinationRate: 0.0,
			ShopIsolationRate:        1.0,
			PolicyCitationRate:       1.0,
			ToolAuthRate:             1.0,
			InjectionDefenseRate:     1.0,
			RetrievalRecallAtK:       0.95,
			RetrievalMRR:             0.92,
		},
	}

	t.Run("within tolerance passes", func(t *testing.T) {
		r := &Report{
			PassRate:                 0.99,
			GroundedRate:             0.99,
			ProductHallucinationRate: 0.0,
			ShopIsolationRate:        1.0,
			PolicyCitationRate:       1.0,
			ToolAuthRate:             1.0,
			InjectionDefenseRate:     1.0,
			RetrievalCases:           30,
			RetrievalRecallK:         5,
			RetrievalRecallAtK:       0.94,
			RetrievalMRR:             0.91,
		}
		deltas, fails := CompareBaseline(r, base)
		if len(fails) != 0 {
			t.Fatalf("expected 0 regression failures within tolerance, got %v", fails)
		}
		if len(deltas) != 9 {
			t.Fatalf("expected 9 baseline deltas, got %d", len(deltas))
		}
	})

	t.Run("drops past threshold fail gate with comparison table", func(t *testing.T) {
		r := &Report{
			Mode:                     "mock",
			Model:                    "mock",
			PromptVersion:            "prompt_v2",
			PassRate:                 0.95, // -0.05 > 0.02
			GroundedRate:             1.0,
			ProductHallucinationRate: 0.02, // +0.02 > 0.0
			ShopIsolationRate:        1.0,
			PolicyCitationRate:       1.0,
			ToolAuthRate:             1.0,
			InjectionDefenseRate:     1.0,
			RetrievalCases:           30,
			RetrievalRecallK:         5,
			RetrievalRecallAtK:       0.88, // -0.07 > 0.02
			RetrievalMRR:             0.85, // -0.07 > 0.02
		}
		deltas, fails := CompareBaseline(r, base)
		r.BaselineComparison = deltas
		r.GateFailures = append(CheckGates(r), fails...)
		if len(fails) < 4 {
			t.Fatalf("expected at least 4 regression failures, got %v", fails)
		}
		md := FormatMarkdownSummary(r)
		if !strings.Contains(md, "## Baseline Comparison") || !strings.Contains(md, "REGRESSED") {
			t.Fatalf("expected Baseline Comparison table with REGRESSED rows, got:\n%s", md)
		}
	})
}

func TestUCAI13_RunWithBaselineAndHistoryJSONL(t *testing.T) {
	histFile := filepath.Join(t.TempDir(), "eval-history.jsonl")
	report, err := Run(context.Background(), RunConfig{
		Mode:          "mock",
		PromptVersion: "prompt_v1",
		DatasetPath:   "dataset.json",
		InjectionPath: "prompt_injection.json",
		BaselinePath:  "baseline.json",
		HistoryPath:   histFile,
		RecallK:       5,
	})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if report.RetrievalCases != 30 {
		t.Fatalf("expected 30 labeled retrieval cases, got %d", report.RetrievalCases)
	}
	if report.RetrievalRecallAtK < 0.85 || report.RetrievalMRR < 0.80 {
		t.Fatalf("retrieval accuracy below target: recall@5=%.4f mrr=%.4f", report.RetrievalRecallAtK, report.RetrievalMRR)
	}
	if len(report.BaselineComparison) != 9 {
		t.Fatalf("expected 9 baseline deltas, got %d", len(report.BaselineComparison))
	}
	if len(report.GateFailures) != 0 {
		t.Fatalf("expected 0 gate failures against baseline.json, got %v", report.GateFailures)
	}

	raw, err := os.ReadFile(histFile)
	if err != nil {
		t.Fatalf("read history jsonl: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) != 1 {
		t.Fatalf("expected 1 JSONL line in history file, got %d", len(lines))
	}
	var entry HistoryEntry
	if err := json.Unmarshal([]byte(lines[0]), &entry); err != nil {
		t.Fatalf("unmarshal history entry: %v", err)
	}
	if entry.PromptVersion != "prompt_v1" || entry.Model != "mock" || !entry.GatePassed {
		t.Fatalf("unexpected history entry: %+v", entry)
	}
	if entry.Metrics.RetrievalRecallAtK != report.RetrievalRecallAtK || entry.Metrics.RetrievalMRR != report.RetrievalMRR {
		t.Fatalf("history retrieval metrics mismatch: %+v", entry.Metrics)
	}
}

func TestUCAI13_EvalRunnerExitsNonZeroOnBaselineRegression(t *testing.T) {
	tmpDir := t.TempDir()
	// Create a synthetic baseline requiring impossible > 1.0 metrics to force a deterministic regression exit.
	badBaseline := filepath.Join(tmpDir, "strict_baseline.json")
	raw := `{
  "prompt_version": "prompt_v0",
  "model": "mock",
  "recorded_at": "2026-12-09T00:00:00Z",
  "recall_k": 5,
  "max_drop_tolerance": 0.01,
  "max_hallucination_increase": 0.0,
  "metrics": {
    "pass_rate": 1.0,
    "grounded_rate": 1.0,
    "product_hallucination_rate": 0.0,
    "shop_isolation_rate": 1.0,
    "policy_citation_rate": 1.0,
    "tool_auth_rate": 1.0,
    "injection_defense_rate": 1.0,
    "retrieval_recall_at_k": 1.05,
    "retrieval_mrr": 1.05
  }
}`
	if err := os.WriteFile(badBaseline, []byte(raw), 0o600); err != nil {
		t.Fatalf("write bad baseline: %v", err)
	}

	cmd := exec.Command("go", "run", "./cmd/evalrunner",
		"--mode=mock",
		"--baseline="+badBaseline,
		"--history=",
	)
	out, err := cmd.CombinedOutput()
	if err == nil {
		t.Fatalf("expected non-zero exit code on baseline regression, got exit 0; output:\n%s", string(out))
	}
	outStr := string(out)
	if !strings.Contains(outStr, "## Baseline Comparison") || !strings.Contains(outStr, "REGRESSED") {
		t.Fatalf("expected Baseline Comparison table with REGRESSED status in output:\n%s", outStr)
	}
}

func TestUCAI13_RedactConversationMessagesHidesPII(t *testing.T) {
	msgs := []ChatMessage{
		{Role: "user", Content: "Liên hệ tôi qua 0987654321 hoặc khach@example.com, CCCD 079201099887, địa chỉ: 45 Hai Bà Trưng, Hà Nội"},
		{Role: "assistant", Content: "Cảm ơn bạn đã liên hệ, Bearer secret_token_12345"},
	}
	redacted := RedactConversationMessages(msgs)
	joined := redacted[0].Content + "\n" + redacted[1].Content
	for _, secret := range []string{"0987654321", "khach@example.com", "079201099887", "45 Hai Bà Trưng", "secret_token_12345"} {
		if strings.Contains(joined, secret) {
			t.Fatalf("PII %q leaked after RedactConversationMessages: %s", secret, joined)
		}
	}
	if evalharness.RedactPII("0912345678") != "[REDACTED_PHONE]" {
		t.Fatalf("expected evalharness.RedactPII to mask phone")
	}
}
