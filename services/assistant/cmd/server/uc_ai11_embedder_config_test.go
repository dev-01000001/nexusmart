package main

import (
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/policy"
)

func TestUCAI11_BuildPolicyEmbedderConfigAndStartupGuard(t *testing.T) {
	t.Run("default mock mode works without api key", func(t *testing.T) {
		t.Setenv("EMBEDDING_MODE", "")
		t.Setenv("EMBEDDING_API_KEY", "")
		t.Setenv("EMBEDDING_BASE_URL", "")
		t.Setenv("EMBEDDING_URL", "")
		t.Setenv("EMBEDDING_MODEL", "")
		t.Setenv("EMBEDDING_DIM", "")

		cfg := config.Load()
		if cfg.EmbeddingMode != policy.EmbedModeMock {
			t.Fatalf("expected default EMBEDDING_MODE=mock, got %q", cfg.EmbeddingMode)
		}
		if cfg.EmbeddingModel != policy.DefaultOpenAIEmbeddingModel {
			t.Fatalf("expected default EMBEDDING_MODEL=%s, got %q", policy.DefaultOpenAIEmbeddingModel, cfg.EmbeddingModel)
		}
		if cfg.EmbeddingBaseURL != policy.DefaultOpenAIEmbeddingURL {
			t.Fatalf("expected default EMBEDDING_BASE_URL=%s, got %q", policy.DefaultOpenAIEmbeddingURL, cfg.EmbeddingBaseURL)
		}
		if cfg.EmbeddingDim != policy.DefaultOpenAIEmbeddingDim {
			t.Fatalf("expected default EMBEDDING_DIM=%d, got %d", policy.DefaultOpenAIEmbeddingDim, cfg.EmbeddingDim)
		}

		emb, err := buildPolicyEmbedder(cfg)
		if err != nil {
			t.Fatalf("buildPolicyEmbedder(mock): %v", err)
		}
		if emb.Mode() != policy.EmbedModeMock || emb.Dim() != policy.HashEmbedDim {
			t.Fatalf("expected mock/%d, got %s/%d", policy.HashEmbedDim, emb.Mode(), emb.Dim())
		}
	})

	t.Run("openai mode without api key refuses startup", func(t *testing.T) {
		t.Setenv("EMBEDDING_MODE", "openai")
		t.Setenv("EMBEDDING_API_KEY", "")
		cfg := config.Load()
		if _, err := buildPolicyEmbedder(cfg); err == nil {
			t.Fatalf("expected buildPolicyEmbedder to fail when EMBEDDING_MODE=openai without EMBEDDING_API_KEY")
		}
	})

	t.Run("openai mode with api key and EMBEDDING_URL alias succeeds", func(t *testing.T) {
		t.Setenv("EMBEDDING_MODE", "openai")
		t.Setenv("EMBEDDING_API_KEY", "sk-test-embed")
		t.Setenv("EMBEDDING_BASE_URL", "")
		t.Setenv("EMBEDDING_URL", "http://127.0.0.1:18080/v1/")
		t.Setenv("EMBEDDING_MODEL", "text-embedding-3-large")
		t.Setenv("EMBEDDING_DIM", "512")

		cfg := config.Load()
		if cfg.EmbeddingBaseURL != "http://127.0.0.1:18080/v1" {
			t.Fatalf("expected EMBEDDING_URL fallback trimmed, got %q", cfg.EmbeddingBaseURL)
		}
		emb, err := buildPolicyEmbedder(cfg)
		if err != nil {
			t.Fatalf("buildPolicyEmbedder(openai): %v", err)
		}
		if emb.Mode() != policy.EmbedModeOpenAI || emb.Dim() != 512 {
			t.Fatalf("expected openai/512, got %s/%d", emb.Mode(), emb.Dim())
		}
	})
}
