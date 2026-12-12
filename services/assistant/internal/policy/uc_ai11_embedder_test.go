package policy_test

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
)

func TestUCAI11_NewEmbedderValidationAndMockMode(t *testing.T) {
	t.Parallel()

	// Default / mock mode returns HashEmbedder with 256-dim deterministic vectors.
	emb, err := policy.NewEmbedder(policy.EmbedderConfig{Mode: ""})
	if err != nil {
		t.Fatalf("NewEmbedder(default): %v", err)
	}
	if emb.Mode() != policy.EmbedModeMock || emb.Dim() != policy.HashEmbedDim {
		t.Fatalf("expected mock/%d, got %s/%d", policy.HashEmbedDim, emb.Mode(), emb.Dim())
	}
	got, err := emb.Embed(context.Background(), "chính sách đổi trả 7 ngày")
	if err != nil {
		t.Fatalf("mock Embed: %v", err)
	}
	want := policy.HashEmbed256("chính sách đổi trả 7 ngày")
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("mock embedder diverged from HashEmbed256 at %d: %v vs %v", i, got[i], want[i])
		}
	}

	// openai mode without API key must refuse startup (never silently mock).
	if _, err := policy.NewEmbedder(policy.EmbedderConfig{Mode: policy.EmbedModeOpenAI}); err == nil {
		t.Fatalf("expected error when EMBEDDING_MODE=openai without API key")
	}
	if _, err := policy.NewRAG("", policy.EmbedModeOpenAI); err == nil {
		t.Fatalf("expected NewRAG(openai) without API key to fail")
	}

	// Unsupported mode must fail.
	if _, err := policy.NewEmbedder(policy.EmbedderConfig{Mode: "voyage"}); err == nil {
		t.Fatalf("expected error for unsupported mode voyage")
	}
}

func TestUCAI11_OpenAIEmbedder_SuccessAndRAGIntegration(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	var gotAuth, gotModel string
	var gotDims int

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/embeddings" {
			http.NotFound(w, r)
			return
		}
		calls.Add(1)
		gotAuth = r.Header.Get("Authorization")

		var req struct {
			Model      string   `json:"model"`
			Input      []string `json:"input"`
			Dimensions int      `json:"dimensions"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		gotModel = req.Model
		gotDims = req.Dimensions

		// Return out-of-order indices to verify index sorting & L2 normalization.
		type item struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		}
		data := make([]item, len(req.Input))
		for i, text := range req.Input {
			norm := policy.NormalizeVietnamese(text)
			vec := []float32{0.1, 0.1, 0.1, 0.1}
			if strings.Contains(norm, "bao hanh") || strings.Contains(norm, "sua chua") {
				vec = []float32{3, 4, 0, 0} // normalizes to [0.6, 0.8, 0, 0]
			} else if strings.Contains(norm, "giao hang") {
				vec = []float32{0, 0, 3, 4} // normalizes to [0, 0, 0.6, 0.8]
			}
			// Reverse insertion order to verify sorting by index.
			data[len(req.Input)-1-i] = item{Index: i, Embedding: vec}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	defer srv.Close()

	emb, err := policy.NewOpenAIEmbedder(policy.EmbedderConfig{
		Mode:          policy.EmbedModeOpenAI,
		APIKey:        "sk-embed-test-key",
		Model:         "text-embedding-3-small",
		BaseURL:       srv.URL,
		Dim:           4,
		Timeout:       2 * time.Second,
		RetryAttempts: 2,
		RetryBackoff:  5 * time.Millisecond,
		HTTPClient:    srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewOpenAIEmbedder: %v", err)
	}
	if emb.Mode() != policy.EmbedModeOpenAI || emb.Dim() != 4 {
		t.Fatalf("unexpected Mode/Dim: %s/%d", emb.Mode(), emb.Dim())
	}

	// Direct Embed call checks auth header, model, dimensions, and L2 normalization.
	vec, err := emb.Embed(context.Background(), "bảo hành chính hãng")
	if err != nil {
		t.Fatalf("Embed: %v", err)
	}
	if gotAuth != "Bearer sk-embed-test-key" || gotModel != "text-embedding-3-small" || gotDims != 4 {
		t.Fatalf("unexpected request metadata: auth=%q model=%q dims=%d", gotAuth, gotModel, gotDims)
	}
	if math.Abs(float64(vec[0])-0.6) > 1e-4 || math.Abs(float64(vec[1])-0.8) > 1e-4 {
		t.Fatalf("expected L2-normalized [0.6 0.8 0 0], got %v", vec)
	}

	// Full RAG reload + search using the OpenAI embedder (semantic vector match even with zero lexical overlap).
	dir := t.TempDir()
	doc := "# Chính sách dịch vụ\n\n## Bảo hành điện tử\nÁp dụng bảo hành chính hãng 12 tháng.\n\n## Giao hàng hỏa tốc\nGiao trong 2 giờ nội thành.\n"
	if err := os.WriteFile(filepath.Join(dir, "service.md"), []byte(doc), 0o600); err != nil {
		t.Fatalf("write policy doc: %v", err)
	}

	rag, err := policy.NewRAGWithEmbedder(dir, emb)
	if err != nil {
		t.Fatalf("NewRAGWithEmbedder: %v", err)
	}
	if rag.EmbedderMode() != policy.EmbedModeOpenAI {
		t.Fatalf("expected EmbedderMode=openai, got %q", rag.EmbedderMode())
	}

	// Query "sua chua" has no lexical overlap with "Bảo hành điện tử", but our fake OpenAI server maps it to the same vector.
	chunks, err := rag.Search(context.Background(), "sua chua", 2)
	if err != nil {
		t.Fatalf("rag.Search: %v", err)
	}
	if len(chunks) == 0 || !strings.Contains(chunks[0].Section, "Bảo hành") {
		t.Fatalf("expected semantic vector match on Bảo hành section, got %+v", chunks)
	}
	if calls.Load() < 3 {
		t.Fatalf("expected HTTP calls to /embeddings for direct embed, reload, and search, got %d", calls.Load())
	}
}

func TestUCAI11_OpenAIEmbedder_5xxRetriesAndCircuitBreaker(t *testing.T) {
	t.Parallel()

	t.Run("transient 503 retries and recovers", func(t *testing.T) {
		var attempts atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if attempts.Add(1) < 3 {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"error":"overloaded"}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":[{"index":0,"embedding":[1,0]}]}`))
		}))
		defer srv.Close()

		emb, err := policy.NewOpenAIEmbedder(policy.EmbedderConfig{
			APIKey:        "sk-retry",
			BaseURL:       srv.URL,
			Dim:           2,
			Timeout:       time.Second,
			RetryAttempts: 3,
			RetryBackoff:  5 * time.Millisecond,
			HTTPClient:    srv.Client(),
		})
		if err != nil {
			t.Fatalf("NewOpenAIEmbedder: %v", err)
		}
		vec, err := emb.Embed(context.Background(), "retry test")
		if err != nil {
			t.Fatalf("expected recovery on attempt 3, got %v", err)
		}
		if len(vec) != 2 || attempts.Load() != 3 {
			t.Fatalf("expected 3 attempts and 2-dim vec, got attempts=%d vec=%v", attempts.Load(), vec)
		}
	})

	t.Run("persistent 500 fails and opens circuit breaker", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"error":"internal"}`))
		}))
		defer srv.Close()

		cb := resilience.NewCircuitBreaker(2, time.Minute)
		emb, err := policy.NewOpenAIEmbedder(policy.EmbedderConfig{
			APIKey:        "sk-500",
			BaseURL:       srv.URL,
			Dim:           2,
			Timeout:       time.Second,
			RetryAttempts: 2,
			RetryBackoff:  5 * time.Millisecond,
			Breaker:       cb,
			HTTPClient:    srv.Client(),
		})
		if err != nil {
			t.Fatalf("NewOpenAIEmbedder: %v", err)
		}

		// First call tries twice -> 2 consecutive failures -> breaker opens.
		if _, err := emb.Embed(context.Background(), "fail 500"); err == nil {
			t.Fatalf("expected 500 error")
		}
		callsAfterFirst := calls.Load()
		if callsAfterFirst != 2 {
			t.Fatalf("expected 2 retry attempts on 500, got %d", callsAfterFirst)
		}

		// Next call is rejected immediately by open circuit breaker (0 extra HTTP calls).
		if _, err := emb.Embed(context.Background(), "after open"); !errors.Is(err, resilience.ErrCircuitOpen) {
			t.Fatalf("expected ErrCircuitOpen, got %v", err)
		}
		if calls.Load() != callsAfterFirst {
			t.Fatalf("open breaker must not send HTTP requests: before=%d after=%d", callsAfterFirst, calls.Load())
		}
	})

	t.Run("401 unauthorized fails fast without retry", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"invalid api key"}`))
		}))
		defer srv.Close()

		emb, err := policy.NewOpenAIEmbedder(policy.EmbedderConfig{
			APIKey:        "sk-bad",
			BaseURL:       srv.URL,
			Dim:           2,
			Timeout:       time.Second,
			RetryAttempts: 3,
			RetryBackoff:  5 * time.Millisecond,
			HTTPClient:    srv.Client(),
		})
		if err != nil {
			t.Fatalf("NewOpenAIEmbedder: %v", err)
		}
		if _, err := emb.Embed(context.Background(), "auth fail"); err == nil {
			t.Fatalf("expected error on 401")
		}
		if calls.Load() != 1 {
			t.Fatalf("401 must not retry, got %d calls", calls.Load())
		}
	})
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return fn(req)
}

func TestUCAI11_OpenAIEmbedder_Timeout(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	var missingDeadline atomic.Int32
	client := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			calls.Add(1)
			if _, ok := r.Context().Deadline(); !ok {
				missingDeadline.Add(1)
				return nil, errors.New("request context missing timeout deadline")
			}
			<-r.Context().Done()
			return nil, r.Context().Err()
		}),
	}

	emb, err := policy.NewOpenAIEmbedder(policy.EmbedderConfig{
		APIKey:        "sk-timeout",
		BaseURL:       "http://embed-timeout.test",
		Dim:           2,
		Timeout:       40 * time.Millisecond,
		RetryAttempts: 2,
		RetryBackoff:  5 * time.Millisecond,
		HTTPClient:    client,
	})
	if err != nil {
		t.Fatalf("NewOpenAIEmbedder: %v", err)
	}

	_, err = emb.Embed(context.Background(), "slow request")
	if err == nil {
		t.Fatalf("expected timeout error")
	}
	if missingDeadline.Load() != 0 {
		t.Fatalf("expected every attempt request context to carry a deadline, missing=%d", missingDeadline.Load())
	}
	if !errors.Is(err, context.DeadlineExceeded) && !strings.Contains(strings.ToLower(err.Error()), "deadline") && !strings.Contains(strings.ToLower(err.Error()), "timeout") {
		t.Fatalf("expected deadline/timeout error, got %v", err)
	}
	if calls.Load() != 2 {
		t.Fatalf("expected 2 timeout attempts, got %d", calls.Load())
	}
}
