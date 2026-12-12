package service

import (
	"strconv"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// Metrics holds custom Prometheus collectors for the AI assistant service.
type Metrics struct {
	TTFTSeconds                  *prometheus.HistogramVec
	TokensTotal                  *prometheus.CounterVec
	CostVNDTotal                 *prometheus.CounterVec
	CacheTotal                   *prometheus.CounterVec
	GuardrailBlocksTotal         *prometheus.CounterVec
	ToolCallsTotal               *prometheus.CounterVec
	PolicyReloadsTotal           *prometheus.CounterVec
	ReplySuggestionOutcomesTotal *prometheus.CounterVec
	FeedbackTotal                *prometheus.CounterVec
	QualityResponsesTotal        *prometheus.CounterVec
	EvalPassRate                 *prometheus.GaugeVec
	EvalGroundedRate             *prometheus.GaugeVec
}

// NewMetrics builds assistant-specific Prometheus metrics and registers them on reg when non-nil.
func NewMetrics(reg prometheus.Registerer) *Metrics {
	m := &Metrics{
		TTFTSeconds: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name:    "assistant_ttft_seconds",
			Help:    "Time to first emitted SSE token in seconds.",
			Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 1.5, 2.0, 3.0, 5.0, 10.0},
		}, []string{"endpoint", "cache_hit", "model"}),
		TokensTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_tokens_total",
			Help: "Total LLM tokens consumed by direction (input/output).",
		}, []string{"endpoint", "direction", "model"}),
		CostVNDTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_cost_vnd_total",
			Help: "Total estimated LLM cost in integer VND.",
		}, []string{"endpoint", "model"}),
		CacheTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_cache_requests_total",
			Help: "Total assistant cache lookups by outcome (hit/miss).",
		}, []string{"endpoint", "result"}),
		GuardrailBlocksTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_guardrail_blocks_total",
			Help: "Total guardrail interventions by category and pipeline stage.",
		}, []string{"category", "stage"}),
		ToolCallsTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_tool_calls_total",
			Help: "Total assistant tool executions by tool name and outcome.",
		}, []string{"tool", "status"}),
		PolicyReloadsTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_policy_reloads_total",
			Help: "Total policy RAG reload attempts by outcome (ok/error).",
		}, []string{"status"}),
		ReplySuggestionOutcomesTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_reply_suggestion_outcomes_total",
			Help: "Total seller reply suggestion feedback events by outcome (accepted/edited/dismissed).",
		}, []string{"outcome"}),
		FeedbackTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_feedback_total",
			Help: "Total user helpfulness feedback submissions segmented by helpfulness, prompt version, and model.",
		}, []string{"helpful", "prompt_version", "model"}),
		QualityResponsesTotal: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "assistant_quality_responses_total",
			Help: "Total completed non-blocked assistant responses segmented by endpoint, prompt version, and model.",
		}, []string{"endpoint", "prompt_version", "model"}),
		EvalPassRate: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "assistant_eval_pass_rate",
			Help: "Latest offline evaluation pass rate (0..1) by prompt_version and model.",
		}, []string{"prompt_version", "model"}),
		EvalGroundedRate: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "assistant_eval_grounded_rate",
			Help: "Latest offline evaluation grounded rate (0..1) by prompt_version and model.",
		}, []string{"prompt_version", "model"}),
	}

	if reg != nil {
		reg.MustRegister(
			m.TTFTSeconds,
			m.TokensTotal,
			m.CostVNDTotal,
			m.CacheTotal,
			m.GuardrailBlocksTotal,
			m.ToolCallsTotal,
			m.PolicyReloadsTotal,
			m.ReplySuggestionOutcomesTotal,
			m.FeedbackTotal,
			m.QualityResponsesTotal,
			m.EvalPassRate,
			m.EvalGroundedRate,
		)
	}
	return m
}

// ObserveTTFT records SSE time-to-first-token latency.
func (m *Metrics) ObserveTTFT(endpoint string, cacheHit bool, model string, d time.Duration) {
	if m == nil || m.TTFTSeconds == nil {
		return
	}
	if model == "" {
		model = "unknown"
	}
	m.TTFTSeconds.WithLabelValues(endpoint, strconv.FormatBool(cacheHit), model).Observe(d.Seconds())
}

// AddTokens increments input and output token counters.
func (m *Metrics) AddTokens(endpoint, model string, input, output int) {
	if m == nil || m.TokensTotal == nil {
		return
	}
	if model == "" {
		model = "unknown"
	}
	if input > 0 {
		m.TokensTotal.WithLabelValues(endpoint, "input", model).Add(float64(input))
	}
	if output > 0 {
		m.TokensTotal.WithLabelValues(endpoint, "output", model).Add(float64(output))
	}
}

// AddCacheTokens increments prompt cache creation and cache read token counters.
func (m *Metrics) AddCacheTokens(endpoint, model string, cacheCreation, cacheRead int) {
	if m == nil || m.TokensTotal == nil {
		return
	}
	if model == "" {
		model = "unknown"
	}
	if cacheCreation > 0 {
		m.TokensTotal.WithLabelValues(endpoint, "cache_creation", model).Add(float64(cacheCreation))
	}
	if cacheRead > 0 {
		m.TokensTotal.WithLabelValues(endpoint, "cache_read", model).Add(float64(cacheRead))
	}
}

// AddCostVND increments the integer VND LLM cost counter.
func (m *Metrics) AddCostVND(endpoint, model string, cost int64) {
	if m == nil || m.CostVNDTotal == nil || cost <= 0 {
		return
	}
	if model == "" {
		model = "unknown"
	}
	m.CostVNDTotal.WithLabelValues(endpoint, model).Add(float64(cost))
}

// IncCache records a cache hit or miss.
func (m *Metrics) IncCache(endpoint string, hit bool) {
	if m == nil || m.CacheTotal == nil {
		return
	}
	res := "miss"
	if hit {
		res = "hit"
	}
	m.CacheTotal.WithLabelValues(endpoint, res).Inc()
}

// IncGuardrailBlock records a guardrail block or sanitization event.
func (m *Metrics) IncGuardrailBlock(category, stage string) {
	if m == nil || m.GuardrailBlocksTotal == nil {
		return
	}
	if category == "" {
		category = "unknown"
	}
	m.GuardrailBlocksTotal.WithLabelValues(category, stage).Inc()
}

// IncToolCall records a tool call outcome.
func (m *Metrics) IncToolCall(tool, status string) {
	if m == nil || m.ToolCallsTotal == nil {
		return
	}
	m.ToolCallsTotal.WithLabelValues(tool, status).Inc()
}

// IncPolicyReload records a policy RAG hot-reload outcome (ok/error).
func (m *Metrics) IncPolicyReload(status string) {
	if m == nil || m.PolicyReloadsTotal == nil {
		return
	}
	if status == "" {
		status = "unknown"
	}
	m.PolicyReloadsTotal.WithLabelValues(status).Inc()
}

// IncReplySuggestionOutcome records a seller outcome on a reply suggestion (accepted/edited/dismissed).
func (m *Metrics) IncReplySuggestionOutcome(outcome string) {
	if m == nil || m.ReplySuggestionOutcomesTotal == nil {
		return
	}
	switch outcome {
	case "accepted", "edited", "dismissed":
		m.ReplySuggestionOutcomesTotal.WithLabelValues(outcome).Inc()
	}
}

// IncFeedback records user helpfulness feedback labeled by prompt_version and model (UC-AI13).
func (m *Metrics) IncFeedback(helpful bool, promptVersion, model string) {
	if m == nil || m.FeedbackTotal == nil {
		return
	}
	if promptVersion == "" {
		promptVersion = "unknown"
	}
	if model == "" {
		model = "unknown"
	}
	m.FeedbackTotal.WithLabelValues(strconv.FormatBool(helpful), promptVersion, model).Inc()
}

// IncQualityResponse records a completed assistant response labeled by endpoint, prompt_version, and model (UC-AI13).
func (m *Metrics) IncQualityResponse(endpoint, promptVersion, model string) {
	if m == nil || m.QualityResponsesTotal == nil {
		return
	}
	if endpoint == "" {
		endpoint = "unknown"
	}
	if promptVersion == "" {
		promptVersion = "unknown"
	}
	if model == "" {
		model = "unknown"
	}
	m.QualityResponsesTotal.WithLabelValues(endpoint, promptVersion, model).Inc()
}

// SetEvalRates records the latest offline eval pass and grounded rates for (prompt_version, model) (UC-AI13).
func (m *Metrics) SetEvalRates(promptVersion, model string, passRate, groundedRate float64) {
	if m == nil {
		return
	}
	if promptVersion == "" {
		promptVersion = "unknown"
	}
	if model == "" {
		model = "unknown"
	}
	if m.EvalPassRate != nil {
		m.EvalPassRate.WithLabelValues(promptVersion, model).Set(passRate)
	}
	if m.EvalGroundedRate != nil {
		m.EvalGroundedRate.WithLabelValues(promptVersion, model).Set(groundedRate)
	}
}
