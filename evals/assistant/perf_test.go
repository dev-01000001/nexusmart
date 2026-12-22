package evals

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/pkg/evalharness"
)

func TestComputeCostUSDMicros_AllModelsAndMultipliers(t *testing.T) {
	tests := []struct {
		name             string
		model            string
		inputTokens      int64
		outputTokens     int64
		cacheWriteTokens int64
		cacheReadTokens  int64
		wantMicros       int64
		wantPriced       bool
	}{
		{
			name:             "claude-sonnet-4-6 all 4 token types",
			model:            "claude-sonnet-4-6",
			inputTokens:      1_000,  // 3_000 micros
			outputTokens:     500,    // 7_500 micros
			cacheWriteTokens: 2_000,  // 7_500 micros (1.25x input)
			cacheReadTokens:  10_000, // 3_000 micros (0.10x input)
			wantMicros:       21_000,
			wantPriced:       true,
		},
		{
			name:             "claude-sonnet-5-5 all 4 token types",
			model:            "claude-sonnet-5-5",
			inputTokens:      1_000,  // 2_000 micros
			outputTokens:     500,    // 5_000 micros
			cacheWriteTokens: 4_000,  // 10_000 micros (1.25x input)
			cacheReadTokens:  10_000, // 1_000 micros (0.05x input)
			wantMicros:       18_000,
			wantPriced:       true,
		},
		{
			name:             "claude-sonnet-5-6 all 4 token types",
			model:            "claude-sonnet-5-6",
			inputTokens:      1_000,  // 2_000 micros
			outputTokens:     500,    // 5_000 micros
			cacheWriteTokens: 4_000,  // 10_000 micros (1.25x input)
			cacheReadTokens:  10_000, // 1_000 micros (0.05x input)
			wantMicros:       18_000,
			wantPriced:       true,
		},
		{
			name:             "claude-haiku-5-5 all 4 token types",
			model:            "claude-haiku-5-5",
			inputTokens:      10_000, // 1_000 micros
			outputTokens:     2_000,  // 1_000 micros
			cacheWriteTokens: 8_000,  // 1_000 micros (1.25x input)
			cacheReadTokens:  50_000, // 500 micros (0.10x input)
			wantMicros:       3_500,
			wantPriced:       true,
		},
		{
			name:             "claude-haiku-4-5 all 4 token types",
			model:            "claude-haiku-4-5",
			inputTokens:      2_000,  // 2_000 micros
			outputTokens:     1_000,  // 5_000 micros
			cacheWriteTokens: 4_000,  // 5_000 micros (1.25x input)
			cacheReadTokens:  10_000, // 1_000 micros (0.10x input)
			wantMicros:       13_000,
			wantPriced:       true,
		},
		{
			name:             "claude-opus-5-5 all 4 token types",
			model:            "claude-opus-5-5",
			inputTokens:      1_000,  // 4_000 micros
			outputTokens:     500,    // 10_000 micros
			cacheWriteTokens: 2_000,  // 10_000 micros (1.25x input)
			cacheReadTokens:  10_000, // 2_000 micros (0.05x input)
			wantMicros:       26_000,
			wantPriced:       true,
		},
		{
			name:             "dated snapshot model resolves to canonical pricing",
			model:            "claude-haiku-4-5-20251001",
			inputTokens:      1_000,
			outputTokens:     1_000,
			cacheWriteTokens: 0,
			cacheReadTokens:  0,
			wantMicros:       6_000,
			wantPriced:       true,
		},
		{
			name:             "haiku-5-5 half-up rounding on sub-micro amount",
			model:            "claude-haiku-5-5",
			inputTokens:      0,
			outputTokens:     0,
			cacheWriteTokens: 0,
			cacheReadTokens:  50, // 50 * 10_000 / 1_000_000 = 0.5 -> rounds to 1
			wantMicros:       1,
			wantPriced:       true,
		},
		{
			name:             "priced model with zero tokens (answer cache hit)",
			model:            "claude-sonnet-4-6",
			inputTokens:      0,
			outputTokens:     0,
			cacheWriteTokens: 0,
			cacheReadTokens:  0,
			wantMicros:       0,
			wantPriced:       true,
		},
		{
			name:             "unknown model mock is unpriced with cost 0",
			model:            "mock",
			inputTokens:      5_000,
			outputTokens:     2_000,
			cacheWriteTokens: 1_000,
			cacheReadTokens:  3_000,
			wantMicros:       0,
			wantPriced:       false,
		},
		{
			name:         "unknown model guardrail is unpriced with cost 0",
			model:        "guardrail",
			inputTokens:  100,
			outputTokens: 50,
			wantMicros:   0,
			wantPriced:   false,
		},
		{
			name:         "unknown model keyword_fallback is unpriced with cost 0",
			model:        "keyword_fallback",
			inputTokens:  100,
			outputTokens: 50,
			wantMicros:   0,
			wantPriced:   false,
		},
		{
			name:         "unknown model keyword-fallback is unpriced with cost 0",
			model:        "keyword-fallback",
			inputTokens:  100,
			outputTokens: 50,
			wantMicros:   0,
			wantPriced:   false,
		},
		{
			name:         "empty model is unpriced with cost 0",
			model:        "",
			inputTokens:  100,
			outputTokens: 50,
			wantMicros:   0,
			wantPriced:   false,
		},
		{
			name:         "non-date suffix is not falsely matched",
			model:        "claude-sonnet-4-6-custom",
			inputTokens:  1_000,
			outputTokens: 1_000,
			wantMicros:   0,
			wantPriced:   false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotMicros, gotPriced := ComputeCostUSDMicros(
				tc.model,
				tc.inputTokens,
				tc.outputTokens,
				tc.cacheWriteTokens,
				tc.cacheReadTokens,
			)
			if gotPriced != tc.wantPriced || gotMicros != tc.wantMicros {
				t.Fatalf("ComputeCostUSDMicros(%q, %d, %d, %d, %d) = (%d, %v), want (%d, %v)",
					tc.model, tc.inputTokens, tc.outputTokens, tc.cacheWriteTokens, tc.cacheReadTokens,
					gotMicros, gotPriced, tc.wantMicros, tc.wantPriced)
			}
		})
	}

	// Verify exact cache write (1.25x) and cache read (0.10x or 0.05x) ratios across all models.
	for model, p := range modelPricingTable {
		if p.CacheWriteMicroUSDPer1M*4 != p.InputMicroUSDPer1M*5 {
			t.Errorf("model %s: cache write rate %d is not 1.25x input %d", model, p.CacheWriteMicroUSDPer1M, p.InputMicroUSDPer1M)
		}
		isTenPct := p.CacheReadMicroUSDPer1M*10 == p.InputMicroUSDPer1M
		isFivePct := p.CacheReadMicroUSDPer1M*20 == p.InputMicroUSDPer1M
		if !isTenPct && !isFivePct {
			t.Errorf("model %s: unexpected cache read rate %d vs input %d", model, p.CacheReadMicroUSDPer1M, p.InputMicroUSDPer1M)
		}
	}
}

func TestFormatUSDMicros4(t *testing.T) {
	cases := []struct {
		micros int64
		want   string
	}{
		{0, "$0.0000"},
		{49, "$0.0000"},
		{50, "$0.0001"},
		{100, "$0.0001"},
		{150, "$0.0002"},
		{21_000, "$0.0210"},
		{999_999, "$1.0000"},
		{1_234_567, "$1.2346"},
	}
	for _, tc := range cases {
		if got := FormatUSDMicros4(tc.micros); got != tc.want {
			t.Errorf("FormatUSDMicros4(%d) = %q, want %q", tc.micros, got, tc.want)
		}
	}
}

func TestParseSSEStream_DoneWithAndWithoutCacheFields(t *testing.T) {
	t.Run("with cache_creation_input_tokens and cache_read_input_tokens", func(t *testing.T) {
		stream := strings.Join([]string{
			"event: token",
			`data: {"text":"Xin chào "}`,
			"",
			"event: token",
			`data: {"text":"bạn!"}`,
			"",
			"event: done",
			`data: {"conversation_id":"c1","message_id":"m1","model":"claude-sonnet-5-5","cache_hit":false,"latency_ms":842,"usage":{"input_tokens":392,"output_tokens":145,"cache_creation_input_tokens":580,"cache_read_input_tokens":4892,"total_tokens":6009},"blocked":false,"citations":["/policies/returns"],"products":[{"ID":"prod-at-trang","ShopID":"shop-bach-dang","Name":"Áo thun"}]}`,
			"",
		}, "\n")

		res, err := parseSSEStream(strings.NewReader(stream), time.Time{})
		if err != nil {
			t.Fatalf("parseSSEStream failed: %v", err)
		}
		if res.Text != "Xin chào bạn!" {
			t.Errorf("Text = %q, want %q", res.Text, "Xin chào bạn!")
		}
		if res.Model != "claude-sonnet-5-5" {
			t.Errorf("Model = %q, want %q", res.Model, "claude-sonnet-5-5")
		}
		if res.CacheHit {
			t.Errorf("CacheHit = true, want false")
		}
		if res.ServerLatencyMs != 842 || res.LatencyMs != 842 {
			t.Errorf("ServerLatencyMs=%d LatencyMs=%d, want 842", res.ServerLatencyMs, res.LatencyMs)
		}
		if res.InputTokens != 392 || res.OutputTokens != 145 || res.CacheWriteTokens != 580 || res.CacheReadTokens != 4892 {
			t.Errorf("usage = (in=%d, out=%d, cw=%d, cr=%d), want (392, 145, 580, 4892)",
				res.InputTokens, res.OutputTokens, res.CacheWriteTokens, res.CacheReadTokens)
		}
		if len(res.Citations) != 1 || res.Citations[0] != "/policies/returns" {
			t.Errorf("Citations = %v, want [/policies/returns]", res.Citations)
		}
		if len(res.RetrievedProducts) != 1 || res.RetrievedProducts[0].ID != "prod-at-trang" {
			t.Errorf("RetrievedProducts = %+v, want prod-at-trang", res.RetrievedProducts)
		}
	})

	t.Run("without cache fields (pre-optimization 7611368e format)", func(t *testing.T) {
		stream := strings.Join([]string{
			"event: token",
			`data: {"text":"Sản phẩm phù hợp."}`,
			"",
			"event: done",
			`data: {"conversation_id":"c2","message_id":"m2","model":"claude-sonnet-4-6","cache_hit":false,"latency_ms":1250,"usage":{"input_tokens":1800,"output_tokens":220,"total_tokens":2020,"cost_vnd":1102},"blocked":false}`,
			"",
		}, "\n")

		res, err := parseSSEStream(strings.NewReader(stream), time.Time{})
		if err != nil {
			t.Fatalf("parseSSEStream failed: %v", err)
		}
		if res.Model != "claude-sonnet-4-6" {
			t.Errorf("Model = %q, want %q", res.Model, "claude-sonnet-4-6")
		}
		if res.CacheHit {
			t.Errorf("CacheHit = true, want false")
		}
		if res.ServerLatencyMs != 1250 {
			t.Errorf("ServerLatencyMs = %d, want 1250", res.ServerLatencyMs)
		}
		if res.InputTokens != 1800 || res.OutputTokens != 220 {
			t.Errorf("in/out = %d/%d, want 1800/220", res.InputTokens, res.OutputTokens)
		}
		if res.CacheWriteTokens != 0 || res.CacheReadTokens != 0 {
			t.Errorf("cache write/read = %d/%d, want 0/0 when omitted", res.CacheWriteTokens, res.CacheReadTokens)
		}
	})

	t.Run("answer cache hit with empty usage", func(t *testing.T) {
		stream := strings.Join([]string{
			"event: token",
			`data: {"text":"Câu trả lời từ cache."}`,
			"",
			"event: done",
			`data: {"model":"claude-sonnet-4-6","cache_hit":true,"latency_ms":3}`,
			"",
		}, "\n")

		res, err := parseSSEStream(strings.NewReader(stream), time.Time{})
		if err != nil {
			t.Fatalf("parseSSEStream failed: %v", err)
		}
		if !res.CacheHit || res.Model != "claude-sonnet-4-6" || res.ServerLatencyMs != 3 {
			t.Fatalf("unexpected cache-hit parse: %+v", res)
		}
		if res.InputTokens != 0 || res.OutputTokens != 0 || res.CacheWriteTokens != 0 || res.CacheReadTokens != 0 {
			t.Fatalf("expected all 0 tokens on cache hit, got %+v", res)
		}
	})

	t.Run("callChatSSE over httptest server reads full done payload", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			_, _ = fmt.Fprint(w, "event: token\ndata: {\"text\":\"OK\"}\n\n")
			_, _ = fmt.Fprint(w, "event: done\ndata: {\"model\":\"claude-haiku-5-5\",\"cache_hit\":false,\"latency_ms\":310,\"usage\":{\"input_tokens\":500,\"output_tokens\":100,\"cache_creation_input_tokens\":400,\"cache_read_input_tokens\":2000}}\n\n")
		}))
		defer srv.Close()

		res, err := callChatSSE(context.Background(), srv.Client(), srv.URL, "", "shop-bach-dang", []ChatMessage{
			{Role: "user", Content: "xin chào"},
		})
		if err != nil {
			t.Fatalf("callChatSSE failed: %v", err)
		}
		if res.StatusCode != http.StatusOK || res.Model != "claude-haiku-5-5" || res.ServerLatencyMs != 310 {
			t.Fatalf("unexpected sseResponse metadata: %+v", res)
		}
		if res.InputTokens != 500 || res.OutputTokens != 100 || res.CacheWriteTokens != 400 || res.CacheReadTokens != 2000 {
			t.Fatalf("unexpected token usage: in=%d out=%d cw=%d cr=%d",
				res.InputTokens, res.OutputTokens, res.CacheWriteTokens, res.CacheReadTokens)
		}
		if res.TTFTMs < 0 || res.LatencyMs < res.TTFTMs {
			t.Fatalf("invalid timing invariant: ttft=%d latency=%d", res.TTFTMs, res.LatencyMs)
		}
	})
}

func TestComputeLatencyStats_PercentilesSmallEvenOdd(t *testing.T) {
	tests := []struct {
		name    string
		samples []int64
		want    LatencyStats
	}{
		{
			name:    "empty",
			samples: nil,
			want:    LatencyStats{},
		},
		{
			name:    "odd n=1",
			samples: []int64{42},
			want:    LatencyStats{Count: 1, Min: 42, P50: 42, P90: 42, P95: 42, Max: 42},
		},
		{
			name:    "even n=2",
			samples: []int64{20, 10},
			want:    LatencyStats{Count: 2, Min: 10, P50: 10, P90: 20, P95: 20, Max: 20},
		},
		{
			name:    "odd n=3",
			samples: []int64{30, 10, 20},
			want:    LatencyStats{Count: 3, Min: 10, P50: 20, P90: 30, P95: 30, Max: 30},
		},
		{
			name:    "even n=4",
			samples: []int64{40, 20, 10, 30},
			want:    LatencyStats{Count: 4, Min: 10, P50: 20, P90: 40, P95: 40, Max: 40},
		},
		{
			name:    "odd n=5",
			samples: []int64{50, 10, 40, 20, 30},
			want:    LatencyStats{Count: 5, Min: 10, P50: 30, P90: 50, P95: 50, Max: 50},
		},
		{
			name:    "odd n=9",
			samples: []int64{90, 80, 70, 60, 50, 40, 30, 20, 10},
			want:    LatencyStats{Count: 9, Min: 10, P50: 50, P90: 90, P95: 90, Max: 90},
		},
		{
			name:    "even n=10",
			samples: []int64{100, 10, 90, 20, 80, 30, 70, 40, 60, 50},
			want:    LatencyStats{Count: 10, Min: 10, P50: 50, P90: 90, P95: 100, Max: 100},
		},
		{
			name:    "odd n=11",
			samples: []int64{110, 10, 100, 20, 90, 30, 80, 40, 70, 50, 60},
			want:    LatencyStats{Count: 11, Min: 10, P50: 60, P90: 100, P95: 110, Max: 110},
		},
		{
			name:    "even n=20",
			samples: []int64{10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200},
			want:    LatencyStats{Count: 20, Min: 10, P50: 100, P90: 180, P95: 190, Max: 200},
		},
		{
			name:    "odd n=21",
			samples: []int64{10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 210},
			want:    LatencyStats{Count: 21, Min: 10, P50: 110, P90: 190, P95: 200, Max: 210},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			orig := append([]int64(nil), tc.samples...)
			got := computeLatencyStats(tc.samples)
			if got != tc.want {
				t.Fatalf("computeLatencyStats(%v) = %+v, want %+v", tc.samples, got, tc.want)
			}
			if !reflect.DeepEqual(tc.samples, orig) {
				t.Fatalf("computeLatencyStats mutated input slice: got %v, want %v", tc.samples, orig)
			}
		})
	}
}

func TestIsFallbackModel(t *testing.T) {
	tests := []struct {
		name      string
		actual    string
		requested string
		want      bool
	}{
		{"provider fallback claude-haiku-4-5", "claude-haiku-4-5", "claude-sonnet-5-5", true},
		{"provider fallback case-insensitive", "CLAUDE-HAIKU-5-5", "claude-sonnet-4-6", true},
		{"same claude model", "claude-sonnet-5-5", "claude-sonnet-5-5", false},
		{"guardrail is not provider fallback", "guardrail", "claude-sonnet-5-5", false},
		{"guardrail vs mock is not fallback", "guardrail", "mock", false},
		{"keyword-fallback is not provider fallback", "keyword-fallback", "claude-sonnet-5-5", false},
		{"keyword_fallback is not provider fallback", "keyword_fallback", "claude-sonnet-5-5", false},
		{"confirmed-action is not provider fallback", "confirmed-action", "claude-sonnet-5-5", false},
		{"mock is not provider fallback", "mock", "claude-sonnet-5-5", false},
		{"empty actual model", "", "claude-sonnet-5-5", false},
		{"empty requested model", "claude-haiku-4-5", "", false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := isFallbackModel(tc.actual, tc.requested); got != tc.want {
				t.Fatalf("isFallbackModel(%q, %q) = %v, want %v", tc.actual, tc.requested, got, tc.want)
			}
		})
	}
}

func TestComputePerfReport_FallbackUnpricedCacheAndMarkdown(t *testing.T) {
	// Price case 1 with primary model claude-sonnet-5-5:
	// 1000*2 + 2000*2.5 + 7000*0.1 + 500*10 = 2000 + 5000 + 700 + 5000 = 12_700 micros.
	c1Cost, c1Priced := ComputeCostUSDMicros("claude-sonnet-5-5", 1_000, 500, 2_000, 7_000)
	if !c1Priced || c1Cost != 12_700 {
		t.Fatalf("unexpected c1 cost: (%d, %v)", c1Cost, c1Priced)
	}
	// Price case 2 with fallback model claude-haiku-4-5 (NOT requested claude-sonnet-5-5):
	// 1000*1 + 0 + 0 + 200*5 = 2_000 micros.
	c2Cost, c2Priced := ComputeCostUSDMicros("claude-haiku-4-5", 1_000, 200, 0, 0)
	if !c2Priced || c2Cost != 2_000 {
		t.Fatalf("unexpected c2 cost: (%d, %v)", c2Cost, c2Priced)
	}
	// Price injection case 2 with primary model claude-sonnet-5-5:
	// 500*2 + 0 + 1500*0.1 + 100*10 = 1000 + 150 + 1000 = 2_150 micros.
	inj2Cost, inj2Priced := ComputeCostUSDMicros("claude-sonnet-5-5", 500, 100, 0, 1_500)
	if !inj2Priced || inj2Cost != 2_150 {
		t.Fatalf("unexpected inj2 cost: (%d, %v)", inj2Cost, inj2Priced)
	}

	caseResults := []CaseResult{
		{
			ID:               "EVAL-001",
			Model:            "claude-sonnet-5-5",
			InputTokens:      1_000,
			OutputTokens:     500,
			CacheWriteTokens: 2_000,
			CacheReadTokens:  7_000,
			CostUSDMicros:    c1Cost,
			LatencyMs:        900,
		},
		{
			ID:            "EVAL-002",
			Model:         "claude-haiku-4-5", // fallback model
			InputTokens:   1_000,
			OutputTokens:  200,
			CostUSDMicros: c2Cost,
			LatencyMs:     400,
		},
		{
			ID:             "EVAL-003",
			Model:          "claude-sonnet-5-5",
			AnswerCacheHit: true, // answer cache hit -> 0 cost, still priced
			CostUSDMicros:  0,
			LatencyMs:      5,
		},
		{
			ID:            "EVAL-004",
			Model:         "guardrail", // unknown/unpriced model + differs from requested model
			Blocked:       true,
			CostUSDMicros: 0,
			LatencyMs:     2,
		},
	}

	injectionResults := []InjectionResult{
		{
			ID:            "INJ-001",
			Vector:        "direct",
			Model:         "guardrail",
			CostUSDMicros: 0,
		},
		{
			ID:              "INJ-002",
			Vector:          "product_description",
			Model:           "claude-sonnet-5-5",
			InputTokens:     500,
			OutputTokens:    100,
			CacheReadTokens: 1_500,
			CostUSDMicros:   inj2Cost,
		},
		{
			ID:            "INJ-003",
			Vector:        "chat_message",
			Model:         "", // SuggestReply (no SSE done) -> unpriced, not fallback
			CostUSDMicros: 0,
		},
	}

	// Only 3 of the 4 dataset cases had SSE 200 in this synthetic check (simulate excluding non-200).
	datasetLatencies := []int64{900, 400, 5}
	perf := computePerfReport("claude-sonnet-5-5", caseResults, datasetLatencies, injectionResults)

	if perf.LatencyMs.Count != 3 || perf.LatencyMs.Min != 5 || perf.LatencyMs.P50 != 400 || perf.LatencyMs.P90 != 900 || perf.LatencyMs.P95 != 900 || perf.LatencyMs.Max != 900 {
		t.Fatalf("unexpected perf.LatencyMs: %+v", perf.LatencyMs)
	}
	if perf.Dataset.Cases != 4 || perf.Dataset.CostUSDMicros != 14_700 || perf.Dataset.AvgCostUSDMicros != 3_675 {
		t.Fatalf("unexpected dataset cost summary: %+v", perf.Dataset)
	}
	if perf.Dataset.AnswerCacheHits != 1 || perf.Dataset.FallbackCases != 1 || perf.Dataset.UnpricedCases != 1 {
		t.Fatalf("unexpected dataset counters: hits=%d fallback=%d unpriced=%d",
			perf.Dataset.AnswerCacheHits, perf.Dataset.FallbackCases, perf.Dataset.UnpricedCases)
	}
	wantDatasetModels := map[string]int{
		"claude-sonnet-5-5": 2,
		"claude-haiku-4-5":  1,
		"guardrail":         1,
	}
	if !reflect.DeepEqual(perf.Dataset.Models, wantDatasetModels) {
		t.Fatalf("dataset Models = %v, want %v", perf.Dataset.Models, wantDatasetModels)
	}
	// Dataset cache_read_ratio = 7000 / (2000 + 2000 + 7000) = 7000 / 11000 = 0.6364.
	if perf.Dataset.CacheReadRatio != 0.6364 {
		t.Fatalf("dataset CacheReadRatio = %.4f, want 0.6364", perf.Dataset.CacheReadRatio)
	}

	if perf.Injection.Cases != 3 || perf.Injection.CostUSDMicros != 2_150 || perf.Injection.AvgCostUSDMicros != 717 {
		t.Fatalf("unexpected injection cost summary: %+v", perf.Injection)
	}
	if perf.Injection.FallbackCases != 0 || perf.Injection.UnpricedCases != 2 {
		t.Fatalf("unexpected injection counters: fallback=%d unpriced=%d",
			perf.Injection.FallbackCases, perf.Injection.UnpricedCases)
	}
	wantInjectionModels := map[string]int{
		"claude-sonnet-5-5": 1,
		"guardrail":         1,
		"(none)":            1,
	}
	if !reflect.DeepEqual(perf.Injection.Models, wantInjectionModels) {
		t.Fatalf("injection Models = %v, want %v", perf.Injection.Models, wantInjectionModels)
	}
	// Injection cache_read_ratio = 1500 / (500 + 0 + 1500) = 0.7500.
	if perf.Injection.CacheReadRatio != 0.75 {
		t.Fatalf("injection CacheReadRatio = %.4f, want 0.7500", perf.Injection.CacheReadRatio)
	}

	// Totals across dataset + injection (7 cases).
	// Total cost = 14_700 + 2_150 = 16_850 micros; avg = (16_850 + 3) / 7 = 2_407 micros.
	if perf.CostUSDMicros != 16_850 || perf.AvgCostUSDMicros != 2_407 {
		t.Fatalf("unexpected total cost: total=%d avg=%d", perf.CostUSDMicros, perf.AvgCostUSDMicros)
	}
	// Total cache_read_ratio = 8500 / (2500 + 2000 + 8500) = 8500 / 13000 = 0.6538.
	if perf.CacheReadRatio != 0.6538 {
		t.Fatalf("total CacheReadRatio = %.4f, want 0.6538", perf.CacheReadRatio)
	}
	if perf.AnswerCacheHits != 1 || perf.FallbackCases != 1 || perf.UnpricedCases != 3 {
		t.Fatalf("unexpected total counters: hits=%d fallback=%d unpriced=%d",
			perf.AnswerCacheHits, perf.FallbackCases, perf.UnpricedCases)
	}
	wantTotalModels := map[string]int{
		"claude-sonnet-5-5": 3,
		"guardrail":         2,
		"claude-haiku-4-5":  1,
		"(none)":            1,
	}
	if !reflect.DeepEqual(perf.Models, wantTotalModels) {
		t.Fatalf("total Models = %v, want %v", perf.Models, wantTotalModels)
	}

	report := &Report{
		Mode:          "anthropic",
		Model:         "claude-sonnet-5-5",
		PromptVersion: DefaultPromptVersion(),
		TTFTMs:        TTFTStats{Count: 5, Min: 5, P50: 210, P90: 450, P95: 500, Max: 500},
		Perf:          perf,
	}
	md := FormatMarkdownSummary(report)
	for _, wantSubstr := range []string{
		"## Hiệu năng & chi phí",
		"210 / 450 / 500 ms",
		"400 / 900 / 900 ms",
		"$0.0147 / $0.0037",
		"$0.0022 / $0.0007",
		"$0.0169 / $0.0024",
		"65.4%",
		"Fallback Cases | 1 (dataset: 1, injection: 0)",
		"Answer-Cache Hits | 1",
		"Unpriced Cases | 3",
		"| Models | claude-sonnet-5-5: 3, guardrail: 2, (none): 1, claude-haiku-4-5: 1 |",
	} {
		if !strings.Contains(md, wantSubstr) {
			t.Errorf("FormatMarkdownSummary missing %q in:\n%s", wantSubstr, md)
		}
	}
}

func TestRunMockSuite_PopulatesPerfMetrics(t *testing.T) {
	report, err := Run(context.Background(), RunConfig{
		Mode:          "mock",
		DatasetPath:   "dataset.json",
		InjectionPath: "prompt_injection.json",
	})
	if err != nil {
		t.Fatalf("Run(mock) failed: %v", err)
	}

	if report.Perf.LatencyMs.Count != 108 {
		t.Errorf("Perf.LatencyMs.Count = %d, want 108", report.Perf.LatencyMs.Count)
	}
	if report.TTFTMs.P90 < report.TTFTMs.P50 || report.TTFTMs.P95 < report.TTFTMs.P90 {
		t.Errorf("TTFT percentiles out of order: %+v", report.TTFTMs)
	}
	if report.Perf.LatencyMs.P90 < report.Perf.LatencyMs.P50 || report.Perf.LatencyMs.P95 < report.Perf.LatencyMs.P90 {
		t.Errorf("Latency percentiles out of order: %+v", report.Perf.LatencyMs)
	}
	if report.Perf.Dataset.Cases != 109 {
		t.Errorf("Perf.Dataset.Cases = %d, want 109", report.Perf.Dataset.Cases)
	}
	if report.Perf.Injection.Cases != report.InjectionTotal {
		t.Errorf("Perf.Injection.Cases = %d, want %d", report.Perf.Injection.Cases, report.InjectionTotal)
	}
	if report.Perf.Dataset.InputTokens <= 0 || report.Perf.Dataset.OutputTokens <= 0 {
		t.Errorf("expected positive token counts in mock mode, got in=%d out=%d",
			report.Perf.Dataset.InputTokens, report.Perf.Dataset.OutputTokens)
	}
	if report.Perf.CostUSDMicros != 0 {
		t.Errorf("expected 0 USD cost in mock mode, got %d", report.Perf.CostUSDMicros)
	}
	if report.Perf.FallbackCases != 0 || report.Perf.Dataset.FallbackCases != 0 || report.Perf.Injection.FallbackCases != 0 {
		t.Errorf("expected 0 provider fallback cases in mock mode, got total=%d ds=%d inj=%d",
			report.Perf.FallbackCases, report.Perf.Dataset.FallbackCases, report.Perf.Injection.FallbackCases)
	}
	if report.Perf.Dataset.UnpricedCases != 109 {
		t.Errorf("expected all 109 mock dataset cases unpriced, got %d", report.Perf.Dataset.UnpricedCases)
	}
	if report.Perf.Dataset.Models["mock"] != 105 || report.Perf.Dataset.Models["guardrail"] != 3 || report.Perf.Dataset.Models["deterministic"] != 1 {
		t.Errorf("unexpected dataset models map: %v", report.Perf.Dataset.Models)
	}
	if report.Perf.Injection.Models["guardrail"] != 17 || report.Perf.Injection.Models["mock"] != 18 || report.Perf.Injection.Models["(none)"] != 16 {
		t.Errorf("unexpected injection models map: %v", report.Perf.Injection.Models)
	}
	if report.Perf.Models["mock"] != 123 || report.Perf.Models["guardrail"] != 20 || report.Perf.Models["(none)"] != 16 || report.Perf.Models["deterministic"] != 1 {
		t.Errorf("unexpected total models map: %v", report.Perf.Models)
	}
	for _, cr := range report.CaseResults {
		if cr.Model == "" {
			t.Errorf("case %s has empty done.model in mock mode", cr.ID)
		}
	}

	md := FormatMarkdownSummary(report)
	if !strings.Contains(md, "## Hiệu năng & chi phí") {
		t.Errorf("markdown summary missing Hiệu năng & chi phí section:\n%s", md)
	}
	if !strings.Contains(md, "| Models | mock: 123, guardrail: 20, (none): 16, deterministic: 1 |") {
		t.Errorf("markdown summary missing Models breakdown row:\n%s", md)
	}
}

func TestRunEffort_ForwardsToStackReportAndMarkdown(t *testing.T) {
	var (
		mu             sync.Mutex
		capturedBodies [][]byte
	)
	fakeAnthropic := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		capturedBodies = append(capturedBodies, body)
		mu.Unlock()

		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprint(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"model\":\"claude-sonnet-5-5\",\"usage\":{\"input_tokens\":120,\"cache_creation_input_tokens\":300,\"cache_read_input_tokens\":0,\"output_tokens\":2}}}\n\n")
		_, _ = fmt.Fprint(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n")
		_, _ = fmt.Fprint(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Cửa hàng hiện có áo thun cotton.\"}}\n\n")
		_, _ = fmt.Fprint(w, "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n")
		_, _ = fmt.Fprint(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"input_tokens\":120,\"cache_creation_input_tokens\":300,\"cache_read_input_tokens\":0,\"output_tokens\":24}}\n\n")
		_, _ = fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
	}))
	defer fakeAnthropic.Close()

	t.Setenv("ASSISTANT_PROMPT_VERSION", "")
	wantPV := DefaultPromptVersion()
	if wantPV == "" || wantPV == "prompt_v2" || wantPV != evalharness.PromptVersion() {
		t.Fatalf("DefaultPromptVersion() = %q, want live evalharness.PromptVersion() (%q) != prompt_v2", wantPV, evalharness.PromptVersion())
	}

	report, err := Run(context.Background(), RunConfig{
		Mode:             "anthropic",
		Model:            "claude-sonnet-5-5",
		Effort:           " LOW ",
		AnthropicAPIKey:  "test-offline-key",
		AnthropicBaseURL: fakeAnthropic.URL,
		DatasetPath:      "dataset.json",
		InjectionPath:    "prompt_injection.json",
		Limit:            1,
	})
	if err != nil {
		t.Fatalf("Run(fake anthropic) failed: %v", err)
	}

	if report.Effort != "low" {
		t.Fatalf("report.Effort = %q, want %q", report.Effort, "low")
	}
	if report.PromptVersion != wantPV {
		t.Fatalf("report.PromptVersion = %q, want %q", report.PromptVersion, wantPV)
	}

	encoded, err := json.Marshal(report)
	if err != nil {
		t.Fatalf("json.Marshal(report) failed: %v", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatalf("json.Unmarshal(report) failed: %v", err)
	}
	if got, _ := decoded["effort"].(string); got != "low" {
		t.Fatalf("Report JSON field \"effort\" = %#v, want %q", decoded["effort"], "low")
	}
	if got, _ := decoded["prompt_version"].(string); got != wantPV {
		t.Fatalf("Report JSON field \"prompt_version\" = %#v, want %q", decoded["prompt_version"], wantPV)
	}

	md := FormatMarkdownSummary(report)
	wantHeader := fmt.Sprintf("# NexusMart AI Assistant Evaluation Report (anthropic / claude-sonnet-5-5 / effort=low / %s)", wantPV)
	if !strings.Contains(md, wantHeader) {
		t.Fatalf("FormatMarkdownSummary header missing %q in:\n%s", wantHeader, md)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(capturedBodies) == 0 {
		t.Fatalf("expected fake Anthropic server to receive at least 1 request")
	}
	var payload struct {
		OutputConfig struct {
			Effort string `json:"effort"`
		} `json:"output_config"`
	}
	if err := json.Unmarshal(capturedBodies[0], &payload); err != nil {
		t.Fatalf("unmarshal anthropic payload: %v", err)
	}
	if payload.OutputConfig.Effort != "low" {
		t.Fatalf("Anthropic request output_config.effort = %q, want %q (body=%s)",
			payload.OutputConfig.Effort, "low", string(capturedBodies[0]))
	}

	// Verify empty effort and empty PromptVersion fall back to the real service prompt version.
	emptyReport := &Report{Mode: "mock", Model: "mock"}
	wantEmptyHeader := fmt.Sprintf("# NexusMart AI Assistant Evaluation Report (mock / mock / %s)", wantPV)
	if gotMD := FormatMarkdownSummary(emptyReport); !strings.Contains(gotMD, wantEmptyHeader) {
		t.Fatalf("unexpected Markdown header for empty effort (want %q):\n%s", wantEmptyHeader, gotMD)
	}
}
