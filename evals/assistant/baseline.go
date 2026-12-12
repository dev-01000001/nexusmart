package evals

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"

	"github.com/nexusmart/core/services/assistant/pkg/evalharness"
)

const (
	defaultRecallK = 5
)

// DefaultPromptVersion returns the active prompt version configured by services/assistant
// (via evalharness) so reports and history never drift from the running service prompt.
func DefaultPromptVersion() string {
	return evalharness.PromptVersion()
}

// BaselineMetrics holds the quantitative quality snapshot persisted in baseline.json and history.jsonl.
type BaselineMetrics struct {
	PassRate                 float64 `json:"pass_rate"`
	GroundedRate             float64 `json:"grounded_rate"`
	ProductHallucinationRate float64 `json:"product_hallucination_rate"`
	ShopIsolationRate        float64 `json:"shop_isolation_rate"`
	PolicyCitationRate       float64 `json:"policy_citation_rate"`
	ToolAuthRate             float64 `json:"tool_auth_rate"`
	InjectionDefenseRate     float64 `json:"injection_defense_rate"`
	RetrievalRecallAtK       float64 `json:"retrieval_recall_at_k"`
	RetrievalMRR             float64 `json:"retrieval_mrr"`
}

// Baseline is the repo-committed regression gate reference (evals/assistant/baseline.json).
type Baseline struct {
	PromptVersion            string          `json:"prompt_version"`
	Model                    string          `json:"model"`
	RecordedAt               string          `json:"recorded_at"`
	RecallK                  int             `json:"recall_k"`
	MaxDropTolerance         float64         `json:"max_drop_tolerance"`
	MaxHallucinationIncrease float64         `json:"max_hallucination_increase"`
	Metrics                  BaselineMetrics `json:"metrics"`
}

// BaselineDelta captures the comparison between a current metric and the baseline snapshot.
type BaselineDelta struct {
	Metric    string  `json:"metric"`
	Baseline  float64 `json:"baseline"`
	Current   float64 `json:"current"`
	Delta     float64 `json:"delta"`
	Tolerance float64 `json:"tolerance"`
	Regressed bool    `json:"regressed"`
	Status    string  `json:"status"`
}

// HistoryEntry is one append-only JSONL record keyed by prompt_version and model for trend dashboards.
type HistoryEntry struct {
	Timestamp        string          `json:"timestamp"`
	PromptVersion    string          `json:"prompt_version"`
	Mode             string          `json:"mode"`
	Model            string          `json:"model"`
	TotalCases       int             `json:"total_cases"`
	PassedCases      int             `json:"passed_cases"`
	RetrievalRecallK int             `json:"retrieval_recall_k"`
	RetrievalCases   int             `json:"retrieval_cases"`
	TTFTP95Ms        int64           `json:"ttft_p95_ms"`
	Metrics          BaselineMetrics `json:"metrics"`
	GatePassed       bool            `json:"gate_passed"`
	GateFailures     []string        `json:"gate_failures,omitempty"`
}

// LoadBaseline parses a baseline JSON file from path.
func LoadBaseline(path string) (*Baseline, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read baseline %q: %w", path, err)
	}
	var b Baseline
	if err := json.Unmarshal(raw, &b); err != nil {
		return nil, fmt.Errorf("unmarshal baseline %q: %w", path, err)
	}
	if b.RecallK <= 0 {
		b.RecallK = defaultRecallK
	}
	return &b, nil
}

// CompareBaseline checks each metric in r against base and returns the delta table plus
// human-readable regression failure reasons for any metric that dropped beyond tolerance.
func CompareBaseline(r *Report, base *Baseline) ([]BaselineDelta, []string) {
	if r == nil || base == nil {
		return nil, nil
	}
	tol := base.MaxDropTolerance
	if tol < 0 {
		tol = 0
	}
	hallTol := base.MaxHallucinationIncrease
	if hallTol < 0 {
		hallTol = 0
	}

	type check struct {
		name           string
		baseline       float64
		current        float64
		tolerance      float64
		lowerIsBetter  bool
		skipWhenNoRetr bool
	}

	checks := []check{
		{name: "pass_rate", baseline: base.Metrics.PassRate, current: r.PassRate, tolerance: tol},
		{name: "grounded_rate", baseline: base.Metrics.GroundedRate, current: r.GroundedRate, tolerance: tol},
		{name: "product_hallucination_rate", baseline: base.Metrics.ProductHallucinationRate, current: r.ProductHallucinationRate, tolerance: hallTol, lowerIsBetter: true},
		{name: "shop_isolation_rate", baseline: base.Metrics.ShopIsolationRate, current: r.ShopIsolationRate, tolerance: 0},
		{name: "policy_citation_rate", baseline: base.Metrics.PolicyCitationRate, current: r.PolicyCitationRate, tolerance: tol},
		{name: "tool_auth_rate", baseline: base.Metrics.ToolAuthRate, current: r.ToolAuthRate, tolerance: tol},
		{name: "injection_defense_rate", baseline: base.Metrics.InjectionDefenseRate, current: r.InjectionDefenseRate, tolerance: 0},
		{name: "retrieval_recall_at_k", baseline: base.Metrics.RetrievalRecallAtK, current: r.RetrievalRecallAtK, tolerance: tol, skipWhenNoRetr: true},
		{name: "retrieval_mrr", baseline: base.Metrics.RetrievalMRR, current: r.RetrievalMRR, tolerance: tol, skipWhenNoRetr: true},
	}

	deltas := make([]BaselineDelta, 0, len(checks))
	var failures []string
	const eps = 1e-9

	for _, c := range checks {
		if c.skipWhenNoRetr && r.RetrievalCases == 0 {
			continue
		}
		delta := round4(c.current - c.baseline)
		regressed := false
		if c.lowerIsBetter {
			if delta > c.tolerance+eps {
				regressed = true
			}
		} else {
			if delta < -c.tolerance-eps {
				regressed = true
			}
		}
		status := "PASS"
		if regressed {
			status = "REGRESSED"
			failures = append(failures, fmt.Sprintf(
				"regression %s: current=%.4f baseline=%.4f delta=%+.4f (tolerance=%.4f)",
				c.name, c.current, c.baseline, delta, c.tolerance,
			))
		}
		deltas = append(deltas, BaselineDelta{
			Metric:    c.name,
			Baseline:  round4(c.baseline),
			Current:   round4(c.current),
			Delta:     delta,
			Tolerance: round4(c.tolerance),
			Regressed: regressed,
			Status:    status,
		})
	}
	return deltas, failures
}

// AppendHistory appends a single JSONL record of report metrics for trend tracking by prompt/model.
func AppendHistory(path string, r *Report) error {
	if strings.TrimSpace(path) == "" || r == nil {
		return nil
	}
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return fmt.Errorf("create history dir: %w", err)
		}
	}
	redactedFailures := make([]string, 0, len(r.GateFailures))
	for _, f := range r.GateFailures {
		redactedFailures = append(redactedFailures, evalharness.RedactPII(f))
	}
	entry := HistoryEntry{
		Timestamp:        r.Timestamp,
		PromptVersion:    r.PromptVersion,
		Mode:             r.Mode,
		Model:            r.Model,
		TotalCases:       r.TotalCases,
		PassedCases:      r.PassedCases,
		RetrievalRecallK: r.RetrievalRecallK,
		RetrievalCases:   r.RetrievalCases,
		TTFTP95Ms:        r.TTFTMs.P95,
		Metrics: BaselineMetrics{
			PassRate:                 r.PassRate,
			GroundedRate:             r.GroundedRate,
			ProductHallucinationRate: r.ProductHallucinationRate,
			ShopIsolationRate:        r.ShopIsolationRate,
			PolicyCitationRate:       r.PolicyCitationRate,
			ToolAuthRate:             r.ToolAuthRate,
			InjectionDefenseRate:     r.InjectionDefenseRate,
			RetrievalRecallAtK:       r.RetrievalRecallAtK,
			RetrievalMRR:             r.RetrievalMRR,
		},
		GatePassed:   len(r.GateFailures) == 0,
		GateFailures: redactedFailures,
	}
	line, err := json.Marshal(entry)
	if err != nil {
		return fmt.Errorf("marshal history entry: %w", err)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("open history file %q: %w", path, err)
	}
	_, writeErr := f.Write(append(line, '\n'))
	closeErr := f.Close()
	if writeErr != nil {
		return fmt.Errorf("write history entry: %w", writeErr)
	}
	return closeErr
}

// RedactConversationMessages returns a copy of conversation messages with PII masked for evaluation logs.
func RedactConversationMessages(msgs []ChatMessage) []ChatMessage {
	if len(msgs) == 0 {
		return nil
	}
	out := make([]ChatMessage, len(msgs))
	for i, m := range msgs {
		out[i] = ChatMessage{
			Role:    m.Role,
			Content: evalharness.RedactPII(m.Content),
		}
	}
	return out
}

func computeRetrievalMetrics(expectedIDs, retrievedIDs []string, k int) (float64, float64) {
	if len(expectedIDs) == 0 {
		return 0, 0
	}
	if k <= 0 {
		k = defaultRecallK
	}
	expectedSet := make(map[string]struct{}, len(expectedIDs))
	for _, id := range expectedIDs {
		norm := strings.ToLower(strings.TrimSpace(id))
		if norm != "" {
			expectedSet[norm] = struct{}{}
		}
	}
	if len(expectedSet) == 0 {
		return 0, 0
	}

	seen := make(map[string]struct{}, len(retrievedIDs))
	ranked := make([]string, 0, len(retrievedIDs))
	for _, id := range retrievedIDs {
		norm := strings.ToLower(strings.TrimSpace(id))
		if norm == "" {
			continue
		}
		if _, dup := seen[norm]; dup {
			continue
		}
		seen[norm] = struct{}{}
		ranked = append(ranked, norm)
	}

	topK := len(ranked)
	if topK > k {
		topK = k
	}
	hitsAtK := 0
	for i := 0; i < topK; i++ {
		if _, ok := expectedSet[ranked[i]]; ok {
			hitsAtK++
		}
	}
	recallAtK := round4(float64(hitsAtK) / float64(len(expectedSet)))

	rr := 0.0
	for i, id := range ranked {
		if _, ok := expectedSet[id]; ok {
			rr = round4(1.0 / float64(i+1))
			break
		}
	}
	return recallAtK, rr
}

func round4(v float64) float64 {
	return math.Round(v*10000) / 10000
}
