package policy_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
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

func TestUCAI11_RAGDegradesToBM25WhenEmbedderFailsAndRecoversOnReload(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	t.Run("startup with 503 embeddings still boots and answers via BM25", func(t *testing.T) {
		var failAll atomic.Bool
		failAll.Store(true)
		var calls atomic.Int32

		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			if failAll.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"error":"upstream down"}`))
				return
			}
			var req struct {
				Input []string `json:"input"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			type item struct {
				Index     int       `json:"index"`
				Embedding []float32 `json:"embedding"`
			}
			data := make([]item, len(req.Input))
			for i, txt := range req.Input {
				norm := policy.NormalizeVietnamese(txt)
				vec := []float32{0.1, 0.1, 0.1, 0.1}
				if strings.Contains(norm, "bao hanh") || strings.Contains(norm, "sua chua") {
					vec = []float32{1, 0, 0, 0}
				} else if strings.Contains(norm, "doi tra") {
					vec = []float32{0, 1, 0, 0}
				}
				data[i] = item{Index: i, Embedding: vec}
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
		}))
		defer srv.Close()

		emb, err := policy.NewOpenAIEmbedder(policy.EmbedderConfig{
			Mode:          policy.EmbedModeOpenAI,
			APIKey:        "sk-resilience-test",
			BaseURL:       srv.URL,
			Dim:           4,
			Timeout:       time.Second,
			RetryAttempts: 1,
			RetryBackoff:  5 * time.Millisecond,
			Breaker:       resilience.NewCircuitBreaker(10, time.Minute),
			HTTPClient:    srv.Client(),
		})
		if err != nil {
			t.Fatalf("NewOpenAIEmbedder: %v", err)
		}

		// (a) Booting while /embeddings returns 503 must NOT fail startup.
		rag, err := policy.NewRAGWithEmbedder("", emb)
		if err != nil {
			t.Fatalf("NewRAGWithEmbedder must degrade to BM25 on 503 instead of failing startup: %v", err)
		}
		if rag.ChunkCount() == 0 {
			t.Fatalf("expected non-empty BM25 chunks after degraded startup")
		}
		if rag.HasVectors() {
			t.Fatalf("expected HasVectors()=false after 503 embed failure")
		}

		var logBuf bytes.Buffer
		rag.SetLogger(slog.New(slog.NewTextHandler(&logBuf, nil)))
		if err := rag.Reload(ctx); err != nil {
			t.Fatalf("degraded Reload must not error: %v", err)
		}
		if strings.Contains(logBuf.String(), "sk-resilience-test") {
			t.Fatalf("degraded Reload log leaked API key: %s", logBuf.String())
		}

		callsAfterBoot := calls.Load()
		chunks, err := rag.Search(ctx, "đổi trả", 4)
		if err != nil {
			t.Fatalf("Search(\"đổi trả\") must succeed via BM25 when embeddings unavailable, got %v", err)
		}
		if len(chunks) == 0 || chunks[0].DocSlug != "returns" {
			t.Fatalf("expected returns policy chunk from BM25 fallback, got %+v", chunks)
		}
		if calls.Load() != callsAfterBoot {
			t.Fatalf("Search on vectorless index should skip query embed call: before=%d after=%d", callsAfterBoot, calls.Load())
		}

		// (c) After embedding server recovers, Reload / ReloadIfChanged restores vectors and cosine similarity is active again.
		dir := t.TempDir()
		doc := "# Chính sách dịch vụ\n\n## Bảo hành điện tử\nÁp dụng bảo hành chính hãng 12 tháng.\n\n## Chính sách đổi trả\nĐổi trả miễn phí trong 7 ngày.\n"
		if err := os.WriteFile(filepath.Join(dir, "service.md"), []byte(doc), 0o600); err != nil {
			t.Fatalf("write policy doc: %v", err)
		}

		ragDir, err := policy.NewRAGWithEmbedder(dir, emb)
		if err != nil {
			t.Fatalf("NewRAGWithEmbedder(dir) on 503: %v", err)
		}
		if ragDir.HasVectors() {
			t.Fatalf("expected ragDir.HasVectors()=false while embedder returns 503")
		}
		// Before recovery, semantic-only query "sua chua" has zero lexical overlap with "Bảo hành điện tử".
		if beforeChunks, err := ragDir.Search(ctx, "sua chua", 2); err != nil || len(beforeChunks) != 0 {
			t.Fatalf("expected 0 lexical matches for semantic-only query before recovery, got chunks=%+v err=%v", beforeChunks, err)
		}

		// Recover server: ReloadIfChanged retries embedding even though markdown fingerprint is unchanged.
		failAll.Store(false)
		reloaded, err := ragDir.ReloadIfChanged(ctx)
		if err != nil || !reloaded {
			t.Fatalf("ReloadIfChanged after recovery: want reloaded=true err=nil, got reloaded=%v err=%v", reloaded, err)
		}
		if !ragDir.HasVectors() {
			t.Fatalf("expected ragDir.HasVectors()=true after recovery reload")
		}
		afterChunks, err := ragDir.Search(ctx, "sua chua", 2)
		if err != nil {
			t.Fatalf("Search after recovery: %v", err)
		}
		if len(afterChunks) == 0 || !strings.Contains(afterChunks[0].Section, "Bảo hành") {
			t.Fatalf("expected cosine match on Bảo hành after Reload recovery, got %+v", afterChunks)
		}
	})

	t.Run("query embed 503 after successful index falls back to BM25 without error", func(t *testing.T) {
		var failQueries atomic.Bool
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if failQueries.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"error":"query embed unavailable"}`))
				return
			}
			var req struct {
				Input []string `json:"input"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			type item struct {
				Index     int       `json:"index"`
				Embedding []float32 `json:"embedding"`
			}
			data := make([]item, len(req.Input))
			for i := range req.Input {
				data[i] = item{Index: i, Embedding: []float32{1, 0, 0, 0}}
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
		}))
		defer srv.Close()

		emb, err := policy.NewOpenAIEmbedder(policy.EmbedderConfig{
			Mode:          policy.EmbedModeOpenAI,
			APIKey:        "sk-query-fallback",
			BaseURL:       srv.URL,
			Dim:           4,
			Timeout:       time.Second,
			RetryAttempts: 1,
			RetryBackoff:  5 * time.Millisecond,
			Breaker:       resilience.NewCircuitBreaker(2, time.Minute),
			HTTPClient:    srv.Client(),
		})
		if err != nil {
			t.Fatalf("NewOpenAIEmbedder: %v", err)
		}

		// Initial indexing succeeds with vectors.
		rag, err := policy.NewRAGWithEmbedder("", emb)
		if err != nil {
			t.Fatalf("NewRAGWithEmbedder: %v", err)
		}
		rag.SetLogger(slog.New(slog.NewTextHandler(io.Discard, nil)))

		// Now /embeddings fails with 503 during queries (including after breaker opens).
		failQueries.Store(true)
		for i := 0; i < 3; i++ {
			chunks, err := rag.Search(ctx, "đổi trả", 4)
			if err != nil {
				t.Fatalf("query #%d: Search must fall back to BM25 on 503/open breaker, got %v", i+1, err)
			}
			if len(chunks) == 0 || chunks[0].DocSlug != "returns" {
				t.Fatalf("query #%d: expected returns chunk from BM25 fallback, got %+v", i+1, chunks)
			}
		}
	})

	t.Run("mismatched query vector dimension never panics or corrupts BM25 results", func(t *testing.T) {
		emb := &mismatchedDimEmbedder{firstDim: 1536, queryDim: 256}
		rag, err := policy.NewRAGWithEmbedder("", emb)
		if err != nil {
			t.Fatalf("NewRAGWithEmbedder: %v", err)
		}
		chunks, err := rag.Search(ctx, "đổi trả", 4)
		if err != nil {
			t.Fatalf("Search with mismatched dims: %v", err)
		}
		if len(chunks) == 0 || chunks[0].DocSlug != "returns" {
			t.Fatalf("expected returns chunk via BM25 with mismatched dims, got %+v", chunks)
		}
	})
}

type mismatchedDimEmbedder struct {
	firstDim int
	queryDim int
	indexed  atomic.Bool
}

func (m *mismatchedDimEmbedder) Dim() int     { return m.firstDim }
func (m *mismatchedDimEmbedder) Mode() string { return "custom" }

func (m *mismatchedDimEmbedder) Embed(_ context.Context, _ string) ([]float32, error) {
	if !m.indexed.Load() {
		vec := make([]float32, m.firstDim)
		vec[0] = 1
		return vec, nil
	}
	vec := make([]float32, m.queryDim)
	vec[0] = 1
	return vec, nil
}

func (m *mismatchedDimEmbedder) EmbedBatch(_ context.Context, texts []string) ([][]float32, error) {
	out := make([][]float32, len(texts))
	for i := range texts {
		vec := make([]float32, m.firstDim)
		vec[0] = 1
		out[i] = vec
	}
	m.indexed.Store(true)
	return out, nil
}
