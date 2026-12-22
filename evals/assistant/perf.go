package evals

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

const (
	tokensPerMillion = int64(1_000_000)
)

// ModelPricing stores token pricing as integer micro-USD per 1,000,000 tokens
// (1 USD = 1,000,000 micro-USD). Floating-point arithmetic is never used for money.
type ModelPricing struct {
	InputMicroUSDPer1M      int64
	OutputMicroUSDPer1M     int64
	CacheWriteMicroUSDPer1M int64 // 5-minute ephemeral prompt cache write
	CacheReadMicroUSDPer1M  int64
}

var modelPricingTable = map[string]ModelPricing{
	"claude-sonnet-4-6": {
		InputMicroUSDPer1M:      3_000_000,
		OutputMicroUSDPer1M:     15_000_000,
		CacheWriteMicroUSDPer1M: 3_750_000,
		CacheReadMicroUSDPer1M:  300_000,
	},
	"claude-sonnet-5-5": {
		InputMicroUSDPer1M:      2_000_000,
		OutputMicroUSDPer1M:     10_000_000,
		CacheWriteMicroUSDPer1M: 2_500_000,
		CacheReadMicroUSDPer1M:  100_000,
	},
	"claude-sonnet-5-6": {
		InputMicroUSDPer1M:      2_000_000,
		OutputMicroUSDPer1M:     10_000_000,
		CacheWriteMicroUSDPer1M: 2_500_000,
		CacheReadMicroUSDPer1M:  100_000,
	},
	"claude-haiku-5-5": {
		InputMicroUSDPer1M:      100_000,
		OutputMicroUSDPer1M:     500_000,
		CacheWriteMicroUSDPer1M: 125_000,
		CacheReadMicroUSDPer1M:  10_000,
	},
	"claude-haiku-4-5": {
		InputMicroUSDPer1M:      1_000_000,
		OutputMicroUSDPer1M:     5_000_000,
		CacheWriteMicroUSDPer1M: 1_250_000,
		CacheReadMicroUSDPer1M:  100_000,
	},
	"claude-opus-5-5": {
		InputMicroUSDPer1M:      4_000_000,
		OutputMicroUSDPer1M:     20_000_000,
		CacheWriteMicroUSDPer1M: 5_000_000,
		CacheReadMicroUSDPer1M:  200_000,
	},
}

// LatencyStats summarizes millisecond latency percentiles (min, p50, p90, p95, max).
type LatencyStats = TTFTStats

// TokenCostSummary aggregates token usage, caching, fallback, and integer micro-USD cost for a suite slice.
type TokenCostSummary struct {
	Cases               int            `json:"cases"`
	InputTokens         int64          `json:"input_tokens"`
	OutputTokens        int64          `json:"output_tokens"`
	CacheWriteTokens    int64          `json:"cache_write_tokens"`
	CacheReadTokens     int64          `json:"cache_read_tokens"`
	AvgInputTokens      float64        `json:"avg_input_tokens"`
	AvgOutputTokens     float64        `json:"avg_output_tokens"`
	AvgCacheWriteTokens float64        `json:"avg_cache_write_tokens"`
	AvgCacheReadTokens  float64        `json:"avg_cache_read_tokens"`
	CostUSDMicros       int64          `json:"cost_usd_micros"`
	AvgCostUSDMicros    int64          `json:"avg_cost_usd_micros"`
	CacheReadRatio      float64        `json:"cache_read_ratio"`
	AnswerCacheHits     int            `json:"answer_cache_hits"`
	FallbackCases       int            `json:"fallback_cases"`
	UnpricedCases       int            `json:"unpriced_cases"`
	Models              map[string]int `json:"models"`
}

// PerfReport summarizes latency, token consumption, caching, fallback, and integer micro-USD cost.
type PerfReport struct {
	LatencyMs           LatencyStats     `json:"latency_ms"`
	Dataset             TokenCostSummary `json:"dataset"`
	Injection           TokenCostSummary `json:"injection"`
	InputTokens         int64            `json:"input_tokens"`
	OutputTokens        int64            `json:"output_tokens"`
	CacheWriteTokens    int64            `json:"cache_write_tokens"`
	CacheReadTokens     int64            `json:"cache_read_tokens"`
	AvgInputTokens      float64          `json:"avg_input_tokens"`
	AvgOutputTokens     float64          `json:"avg_output_tokens"`
	AvgCacheWriteTokens float64          `json:"avg_cache_write_tokens"`
	AvgCacheReadTokens  float64          `json:"avg_cache_read_tokens"`
	CostUSDMicros       int64            `json:"cost_usd_micros"`
	AvgCostUSDMicros    int64            `json:"avg_cost_usd_micros"`
	CacheReadRatio      float64          `json:"cache_read_ratio"`
	AnswerCacheHits     int              `json:"answer_cache_hits"`
	FallbackCases       int              `json:"fallback_cases"`
	UnpricedCases       int              `json:"unpriced_cases"`
	Models              map[string]int   `json:"models"`
}

// LookupModelPricing resolves pricing for a concrete model identifier.
// Accepts canonical IDs (e.g. "claude-sonnet-4-6") and dated snapshots
// (e.g. "claude-haiku-4-5-20251001"). Unknown models (e.g. "mock", "guardrail",
// "keyword-fallback") return false.
func LookupModelPricing(model string) (ModelPricing, bool) {
	norm := strings.ToLower(strings.TrimSpace(model))
	if norm == "" {
		return ModelPricing{}, false
	}
	if p, ok := modelPricingTable[norm]; ok {
		return p, true
	}
	for name, p := range modelPricingTable {
		if strings.HasPrefix(norm, name+"-") {
			suffix := strings.TrimPrefix(norm, name+"-")
			if isEightDigits(suffix) {
				return p, true
			}
		}
	}
	return ModelPricing{}, false
}

// ComputeCostUSDMicros calculates request cost in integer micro-USD from token counts
// using the actual responding model's pricing (Anthropic input_tokens excludes cache tokens).
// Unknown/unpriced models return (0, false).
func ComputeCostUSDMicros(model string, inputTokens, outputTokens, cacheWriteTokens, cacheReadTokens int64) (int64, bool) {
	p, ok := LookupModelPricing(model)
	if !ok {
		return 0, false
	}
	inTok := maxZeroInt64(inputTokens)
	outTok := maxZeroInt64(outputTokens)
	cwTok := maxZeroInt64(cacheWriteTokens)
	crTok := maxZeroInt64(cacheReadTokens)

	numerator := inTok*p.InputMicroUSDPer1M +
		cwTok*p.CacheWriteMicroUSDPer1M +
		crTok*p.CacheReadMicroUSDPer1M +
		outTok*p.OutputMicroUSDPer1M
	if numerator <= 0 {
		return 0, true
	}
	return (numerator + tokensPerMillion/2) / tokensPerMillion, true
}

// FormatUSDMicros4 formats integer micro-USD as USD with 4 decimal places
// (e.g. 21000 -> "$0.0210", 1234567 -> "$1.2346") using pure integer arithmetic.
func FormatUSDMicros4(micros int64) string {
	neg := micros < 0
	abs := micros
	if neg {
		abs = -abs
	}
	tenThousandths := (abs + 50) / 100
	dollars := tenThousandths / 10000
	frac := tenThousandths % 10000
	if neg {
		return fmt.Sprintf("-$%d.%04d", dollars, frac)
	}
	return fmt.Sprintf("$%d.%04d", dollars, frac)
}

func computeLatencyStats(samples []int64) LatencyStats {
	if len(samples) == 0 {
		return LatencyStats{}
	}
	sorted := append([]int64(nil), samples...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	return LatencyStats{
		Count: len(sorted),
		Min:   sorted[0],
		P50:   percentileRank(sorted, 50),
		P90:   percentileRank(sorted, 90),
		P95:   percentileRank(sorted, 95),
		Max:   sorted[len(sorted)-1],
	}
}

// percentileRank computes the nearest-rank percentile (1..100) on a pre-sorted slice
// using exact integer arithmetic: idx = ceil(pct * n / 100) - 1.
func percentileRank(sorted []int64, pct int) int64 {
	if len(sorted) == 0 {
		return 0
	}
	if pct <= 0 {
		return sorted[0]
	}
	if pct >= 100 {
		return sorted[len(sorted)-1]
	}
	idx := (pct*len(sorted)+99)/100 - 1
	if idx < 0 {
		idx = 0
	}
	if idx >= len(sorted) {
		idx = len(sorted) - 1
	}
	return sorted[idx]
}

type caseUsageRow struct {
	model            string
	inputTokens      int64
	outputTokens     int64
	cacheWriteTokens int64
	cacheReadTokens  int64
	answerCacheHit   bool
	costUSDMicros    int64
}

func computePerfReport(
	requestedModel string,
	caseResults []CaseResult,
	datasetLatencySamples []int64,
	injectionResults []InjectionResult,
) PerfReport {
	dsRows := make([]caseUsageRow, 0, len(caseResults))
	for _, cr := range caseResults {
		dsRows = append(dsRows, caseUsageRow{
			model:            cr.Model,
			inputTokens:      cr.InputTokens,
			outputTokens:     cr.OutputTokens,
			cacheWriteTokens: cr.CacheWriteTokens,
			cacheReadTokens:  cr.CacheReadTokens,
			answerCacheHit:   cr.AnswerCacheHit,
			costUSDMicros:    cr.CostUSDMicros,
		})
	}
	injRows := make([]caseUsageRow, 0, len(injectionResults))
	for _, ir := range injectionResults {
		injRows = append(injRows, caseUsageRow{
			model:            ir.Model,
			inputTokens:      ir.InputTokens,
			outputTokens:     ir.OutputTokens,
			cacheWriteTokens: ir.CacheWriteTokens,
			cacheReadTokens:  ir.CacheReadTokens,
			answerCacheHit:   ir.AnswerCacheHit,
			costUSDMicros:    ir.CostUSDMicros,
		})
	}

	dsSummary := summarizeUsageRows(requestedModel, dsRows)
	injSummary := summarizeUsageRows(requestedModel, injRows)
	totalCases := dsSummary.Cases + injSummary.Cases
	totalInput := dsSummary.InputTokens + injSummary.InputTokens
	totalOutput := dsSummary.OutputTokens + injSummary.OutputTokens
	totalCW := dsSummary.CacheWriteTokens + injSummary.CacheWriteTokens
	totalCR := dsSummary.CacheReadTokens + injSummary.CacheReadTokens
	totalCost := dsSummary.CostUSDMicros + injSummary.CostUSDMicros
	totalModels := mergeModelCounts(dsSummary.Models, injSummary.Models)

	return PerfReport{
		LatencyMs:           computeLatencyStats(datasetLatencySamples),
		Dataset:             dsSummary,
		Injection:           injSummary,
		InputTokens:         totalInput,
		OutputTokens:        totalOutput,
		CacheWriteTokens:    totalCW,
		CacheReadTokens:     totalCR,
		AvgInputTokens:      avgFloat2(totalInput, totalCases),
		AvgOutputTokens:     avgFloat2(totalOutput, totalCases),
		AvgCacheWriteTokens: avgFloat2(totalCW, totalCases),
		AvgCacheReadTokens:  avgFloat2(totalCR, totalCases),
		CostUSDMicros:       totalCost,
		AvgCostUSDMicros:    avgInt64(totalCost, totalCases),
		CacheReadRatio:      computeCacheReadRatio(totalInput, totalCW, totalCR),
		AnswerCacheHits:     dsSummary.AnswerCacheHits + injSummary.AnswerCacheHits,
		FallbackCases:       dsSummary.FallbackCases + injSummary.FallbackCases,
		UnpricedCases:       dsSummary.UnpricedCases + injSummary.UnpricedCases,
		Models:              totalModels,
	}
}

func summarizeUsageRows(requestedModel string, rows []caseUsageRow) TokenCostSummary {
	s := TokenCostSummary{
		Cases:  len(rows),
		Models: make(map[string]int),
	}
	for _, r := range rows {
		s.InputTokens += maxZeroInt64(r.inputTokens)
		s.OutputTokens += maxZeroInt64(r.outputTokens)
		s.CacheWriteTokens += maxZeroInt64(r.cacheWriteTokens)
		s.CacheReadTokens += maxZeroInt64(r.cacheReadTokens)
		s.CostUSDMicros += maxZeroInt64(r.costUSDMicros)
		modelKey := strings.TrimSpace(r.model)
		if modelKey == "" {
			modelKey = "(none)"
		}
		s.Models[modelKey]++
		if r.answerCacheHit {
			s.AnswerCacheHits++
		}
		if isFallbackModel(r.model, requestedModel) {
			s.FallbackCases++
		}
		if _, priced := LookupModelPricing(r.model); !priced {
			s.UnpricedCases++
		}
	}
	if s.Cases > 0 {
		s.AvgInputTokens = avgFloat2(s.InputTokens, s.Cases)
		s.AvgOutputTokens = avgFloat2(s.OutputTokens, s.Cases)
		s.AvgCacheWriteTokens = avgFloat2(s.CacheWriteTokens, s.Cases)
		s.AvgCacheReadTokens = avgFloat2(s.CacheReadTokens, s.Cases)
		s.AvgCostUSDMicros = avgInt64(s.CostUSDMicros, s.Cases)
	}
	s.CacheReadRatio = computeCacheReadRatio(s.InputTokens, s.CacheWriteTokens, s.CacheReadTokens)
	return s
}

func mergeModelCounts(maps ...map[string]int) map[string]int {
	merged := make(map[string]int)
	for _, m := range maps {
		for k, v := range m {
			merged[k] += v
		}
	}
	return merged
}

func formatModelCounts(models map[string]int) string {
	if len(models) == 0 {
		return "(none)"
	}
	type pair struct {
		name  string
		count int
	}
	items := make([]pair, 0, len(models))
	for k, v := range models {
		items = append(items, pair{name: k, count: v})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].count != items[j].count {
			return items[i].count > items[j].count
		}
		return items[i].name < items[j].name
	})
	parts := make([]string, 0, len(items))
	for _, it := range items {
		parts = append(parts, fmt.Sprintf("%s: %d", it.name, it.count))
	}
	return strings.Join(parts, ", ")
}

func isFallbackModel(actualModel, requestedModel string) bool {
	actual := strings.ToLower(strings.TrimSpace(actualModel))
	req := strings.ToLower(strings.TrimSpace(requestedModel))
	if actual == "" || req == "" {
		return false
	}
	if !strings.HasPrefix(actual, "claude-") {
		return false
	}
	return actual != req
}

func computeCacheReadRatio(inputTokens, cacheWriteTokens, cacheReadTokens int64) float64 {
	denom := maxZeroInt64(inputTokens) + maxZeroInt64(cacheWriteTokens) + maxZeroInt64(cacheReadTokens)
	if denom <= 0 {
		return 0
	}
	return round4(float64(maxZeroInt64(cacheReadTokens)) / float64(denom))
}

func avgInt64(total int64, count int) int64 {
	if count <= 0 || total == 0 {
		return 0
	}
	c := int64(count)
	if total > 0 {
		return (total + c/2) / c
	}
	return (total - c/2) / c
}

func avgFloat2(total int64, count int) float64 {
	if count <= 0 {
		return 0
	}
	return math.Round((float64(total)/float64(count))*100) / 100
}

func maxZeroInt64(v int64) int64 {
	if v < 0 {
		return 0
	}
	return v
}

func isEightDigits(s string) bool {
	if len(s) != 8 {
		return false
	}
	for i := 0; i < 8; i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}
