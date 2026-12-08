package main

import (
	"log/slog"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
)

func TestUCAI14_BuildLLMProvidersWiresDefaultFallbackModel(t *testing.T) {
	t.Setenv("LLM_MODE", "mock")
	t.Setenv("LLM_FALLBACK_MODEL", "")
	cfg := config.Load()
	if cfg.LLMFallbackModel != "claude-haiku-5-5" {
		t.Fatalf("expected default LLMFallbackModel=claude-haiku-5-5, got %q", cfg.LLMFallbackModel)
	}

	primary, fallback, err := buildLLMProviders(cfg, slog.Default())
	if err != nil {
		t.Fatalf("buildLLMProviders(mock) failed: %v", err)
	}
	if primary == nil || fallback == nil {
		t.Fatalf("expected non-nil primary and fallback providers in mock mode, got primary=%v fallback=%v", primary, fallback)
	}

	t.Setenv("LLM_MODE", "anthropic")
	t.Setenv("ANTHROPIC_API_KEY", "sk-ant-test-dummy-key")
	cfgAnthropic := config.Load()
	p2, f2, err := buildLLMProviders(cfgAnthropic, slog.Default())
	if err != nil {
		t.Fatalf("buildLLMProviders(anthropic) failed: %v", err)
	}
	if p2 == nil || f2 == nil {
		t.Fatalf("expected non-nil primary and fallback providers in anthropic mode, got primary=%v fallback=%v", p2, f2)
	}
}
