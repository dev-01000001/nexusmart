package service

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"os"
	"sort"
	"strings"
	"time"
)

const (
	defaultQualityStatsWindow = 30 * 24 * time.Hour
	maxQualityStatsWindow     = 366 * 24 * time.Hour

	// DefaultEvalHistoryPath is the bundled offline eval history path inside the assistant container image.
	DefaultEvalHistoryPath = "/app/evals/history.jsonl"
)

var defaultEvalHistoryPath = DefaultEvalHistoryPath

// QualityStatsBucket combines user helpfulness feedback and latest offline eval metrics
// for a single (prompt_version, model) cohort (UC-AI13).
type QualityStatsBucket struct {
	PromptVersion               string
	Model                       string
	TotalFeedback               int64
	HelpfulCount                int64
	UnhelpfulCount              int64
	HelpfulRatePct              float64
	HasEval                     bool
	LatestEvalPassRate          float64
	LatestEvalGroundedRate      float64
	LatestEvalRecallAtK         float64
	LatestEvalMRR               float64
	LatestEvalHallucinationRate float64
	LatestEvalAt                time.Time
}

// AdminGetQualityStatsResult summarizes assistant quality over a UTC time window (UC-AI13).
type AdminGetQualityStatsResult struct {
	FromTime              time.Time
	ToTime                time.Time
	TotalFeedback         int64
	HelpfulCount          int64
	OverallHelpfulRatePct float64
	Buckets               []QualityStatsBucket
	PromptVersion         string
	Model                 string
	Effort                string
	FallbackModel         string
}

type evalHistoryRecord struct {
	Timestamp     string `json:"timestamp"`
	PromptVersion string `json:"prompt_version"`
	Model         string `json:"model"`
	Metrics       struct {
		PassRate                 float64 `json:"pass_rate"`
		GroundedRate             float64 `json:"grounded_rate"`
		ProductHallucinationRate float64 `json:"product_hallucination_rate"`
		RetrievalRecallAtK       float64 `json:"retrieval_recall_at_k"`
		RetrievalMRR             float64 `json:"retrieval_mrr"`
	} `json:"metrics"`
}

// AdminGetQualityStats aggregates assistant_feedback by (prompt_version, model) in [from, to]
// and enriches matching cohorts with the latest offline eval record from ASSISTANT_EVAL_HISTORY_PATH
// when configured (UC-AI13).
func (s *Service) AdminGetQualityStats(ctx context.Context, fromTime, toTime *time.Time) (*AdminGetQualityStatsResult, error) {
	now := s.now().UTC()
	var from, to time.Time
	if toTime != nil && !toTime.IsZero() {
		to = toTime.UTC()
	} else {
		to = now
	}
	if fromTime != nil && !fromTime.IsZero() {
		from = fromTime.UTC()
	} else {
		from = to.Add(-defaultQualityStatsWindow)
	}

	if from.After(to) || to.Sub(from) > maxQualityStatsWindow {
		return nil, newDomainErr(
			ErrInvalidArgument,
			"INVALID_DATE_RANGE",
			"Khoảng thời gian thống kê không hợp lệ.",
			0,
		)
	}

	type bucketKey struct {
		promptVersion string
		model         string
	}
	byKey := make(map[bucketKey]*QualityStatsBucket)

	var totalFeedback, helpfulCount int64
	if s.store != nil {
		rows, err := s.store.GetFeedbackQualityStats(ctx, from, to)
		if err != nil {
			return nil, fmt.Errorf("get feedback quality stats: %w", err)
		}
		for _, r := range rows {
			pv := strings.TrimSpace(r.PromptVersion)
			if pv == "" {
				pv = "unknown"
			}
			md := strings.TrimSpace(r.Model)
			if md == "" {
				md = "unknown"
			}
			k := bucketKey{promptVersion: pv, model: md}
			b := &QualityStatsBucket{
				PromptVersion:  pv,
				Model:          md,
				TotalFeedback:  r.TotalFeedback,
				HelpfulCount:   r.HelpfulCount,
				UnhelpfulCount: r.UnhelpfulCount,
				HelpfulRatePct: computePercent(r.HelpfulCount, r.TotalFeedback),
			}
			byKey[k] = b
			totalFeedback += r.TotalFeedback
			helpfulCount += r.HelpfulCount
		}
	}

	if evalPath := s.resolveEvalHistoryPath(); evalPath != "" {
		evals := s.loadLatestEvalRecords(ctx, evalPath, from, to)
		for _, rec := range evals {
			k := bucketKey{promptVersion: rec.PromptVersion, model: rec.Model}
			b, ok := byKey[k]
			if !ok {
				b = &QualityStatsBucket{
					PromptVersion: rec.PromptVersion,
					Model:         rec.Model,
				}
				byKey[k] = b
			}
			b.HasEval = true
			b.LatestEvalPassRate = rec.LatestEvalPassRate
			b.LatestEvalGroundedRate = rec.LatestEvalGroundedRate
			b.LatestEvalRecallAtK = rec.LatestEvalRecallAtK
			b.LatestEvalMRR = rec.LatestEvalMRR
			b.LatestEvalHallucinationRate = rec.LatestEvalHallucinationRate
			b.LatestEvalAt = rec.LatestEvalAt
		}
		s.refreshEvalMetricsFromPath(ctx, evalPath)
	}

	buckets := make([]QualityStatsBucket, 0, len(byKey))
	for _, b := range byKey {
		buckets = append(buckets, *b)
	}
	sort.Slice(buckets, func(i, j int) bool {
		if buckets[i].TotalFeedback != buckets[j].TotalFeedback {
			return buckets[i].TotalFeedback > buckets[j].TotalFeedback
		}
		if !buckets[i].LatestEvalAt.Equal(buckets[j].LatestEvalAt) {
			return buckets[i].LatestEvalAt.After(buckets[j].LatestEvalAt)
		}
		if buckets[i].PromptVersion != buckets[j].PromptVersion {
			return buckets[i].PromptVersion < buckets[j].PromptVersion
		}
		return buckets[i].Model < buckets[j].Model
	})

	return &AdminGetQualityStatsResult{
		FromTime:              from,
		ToTime:                to,
		TotalFeedback:         totalFeedback,
		HelpfulCount:          helpfulCount,
		OverallHelpfulRatePct: computePercent(helpfulCount, totalFeedback),
		Buckets:               buckets,
		PromptVersion:         s.activePromptVersion(),
		Model:                 s.activeModelName(),
		Effort:                strings.TrimSpace(s.cfg.LLMEffort),
		FallbackModel:         strings.TrimSpace(s.cfg.LLMFallbackModel),
	}, nil
}

// RefreshEvalMetrics loads the latest offline eval records per (prompt_version, model)
// from ASSISTANT_EVAL_HISTORY_PATH (or DefaultEvalHistoryPath when env is unset and the file exists)
// and updates the assistant_eval_pass_rate and assistant_eval_grounded_rate Prometheus gauges (UC-AI13).
func (s *Service) RefreshEvalMetrics(ctx context.Context) {
	if s == nil || s.metrics == nil {
		return
	}
	evalPath := s.resolveEvalHistoryPath()
	if evalPath == "" {
		return
	}
	s.refreshEvalMetricsFromPath(ctx, evalPath)
}

func (s *Service) refreshEvalMetricsFromPath(ctx context.Context, evalPath string) {
	if s == nil || s.metrics == nil || evalPath == "" {
		return
	}
	records := s.loadLatestEvalRecords(ctx, evalPath, time.Time{}, time.Time{})
	for _, rec := range records {
		s.metrics.SetEvalRates(rec.PromptVersion, rec.Model, rec.LatestEvalPassRate, rec.LatestEvalGroundedRate)
	}
}

func (s *Service) resolveEvalHistoryPath() string {
	if s != nil {
		if p := strings.TrimSpace(s.cfg.EvalHistoryPath); p != "" {
			return p
		}
	}
	if p := strings.TrimSpace(defaultEvalHistoryPath); p != "" {
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			return p
		}
	}
	return ""
}

func (s *Service) loadLatestEvalRecords(ctx context.Context, path string, from, to time.Time) []QualityStatsBucket {
	f, err := os.Open(path)
	if err != nil {
		if !os.IsNotExist(err) {
			s.logger.WarnContext(ctx, "failed to open assistant eval history file",
				slog.String("path", path),
				slog.String("error", err.Error()),
			)
		}
		return nil
	}
	defer func() { _ = f.Close() }()

	type key struct {
		promptVersion string
		model         string
	}
	latest := make(map[key]QualityStatsBucket)

	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var rec evalHistoryRecord
		if unmarshalErr := json.Unmarshal([]byte(line), &rec); unmarshalErr != nil {
			continue
		}
		ts, parseErr := time.Parse(time.RFC3339, strings.TrimSpace(rec.Timestamp))
		if parseErr != nil {
			continue
		}
		ts = ts.UTC()
		if !from.IsZero() && ts.Before(from) {
			continue
		}
		if !to.IsZero() && ts.After(to) {
			continue
		}
		pv := strings.TrimSpace(rec.PromptVersion)
		if pv == "" {
			pv = "unknown"
		}
		md := strings.TrimSpace(rec.Model)
		if md == "" {
			md = "unknown"
		}
		k := key{promptVersion: pv, model: md}
		if prev, ok := latest[k]; !ok || !ts.Before(prev.LatestEvalAt) {
			latest[k] = QualityStatsBucket{
				PromptVersion:               pv,
				Model:                       md,
				HasEval:                     true,
				LatestEvalPassRate:          rec.Metrics.PassRate,
				LatestEvalGroundedRate:      rec.Metrics.GroundedRate,
				LatestEvalRecallAtK:         rec.Metrics.RetrievalRecallAtK,
				LatestEvalMRR:               rec.Metrics.RetrievalMRR,
				LatestEvalHallucinationRate: rec.Metrics.ProductHallucinationRate,
				LatestEvalAt:                ts,
			}
		}
	}
	if scanErr := scanner.Err(); scanErr != nil {
		s.logger.WarnContext(ctx, "error scanning assistant eval history file",
			slog.String("path", path),
			slog.String("error", scanErr.Error()),
		)
	}

	out := make([]QualityStatsBucket, 0, len(latest))
	for _, b := range latest {
		out = append(out, b)
	}
	return out
}

func computePercent(part, total int64) float64 {
	if total <= 0 {
		return 0
	}
	return math.Round(float64(part)*10000/float64(total)) / 100
}
