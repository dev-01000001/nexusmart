package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/httpserver"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/quota"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/redis/go-redis/v9"
)

func reserveClosedAddr(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen temp addr: %v", err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	return addr
}

func TestInitQuotaAndRevocationAndReadyCheck(t *testing.T) {
	origAttempts := redisWaitAttempts
	origInterval := redisWaitInterval
	redisWaitAttempts = 1
	redisWaitInterval = time.Millisecond
	t.Cleanup(func() {
		redisWaitAttempts = origAttempts
		redisWaitInterval = origInterval
	})

	discardLog := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("REDIS_ADDR set while Redis is down keeps RedisManager, fails readyz, and self-heals", func(t *testing.T) {
		addr := reserveClosedAddr(t)
		quotaMgr, rdb, revoker := initQuotaAndRevocation(context.Background(), addr, "", quota.Config{}, discardLog)
		if rdb == nil {
			t.Fatalf("expected non-nil redis client when REDIS_ADDR is configured")
		}
		defer func() { _ = rdb.Close() }()
		if revoker == nil {
			t.Fatalf("expected non-nil revocation checker when REDIS_ADDR is configured")
		}
		if _, ok := quotaMgr.(*quota.RedisManager); !ok {
			t.Fatalf("expected *quota.RedisManager when REDIS_ADDR is configured, got %T", quotaMgr)
		}

		readyFn := buildReadyCheck(store.NewMemoryStore(), quotaMgr, rdb)
		srv := httptest.NewServer(httpserver.New(httpserver.Config{
			ServiceName: "assistant",
			ReadyCheck:  readyFn,
			Logger:      discardLog,
		}))
		defer srv.Close()

		// While Redis is unreachable, /readyz MUST report 503.
		resp, err := http.Get(srv.URL + "/readyz")
		if err != nil {
			t.Fatalf("GET /readyz while redis down: %v", err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusServiceUnavailable {
			t.Fatalf("expected /readyz 503 while Redis is down, got %d", resp.StatusCode)
		}

		// Bring Redis up on the same address: /readyz and RedisManager self-heal without restart.
		mr := miniredis.NewMiniRedis()
		if err := mr.StartAddr(addr); err != nil {
			t.Fatalf("start miniredis on %s: %v", addr, err)
		}
		defer mr.Close()

		resp2, err := http.Get(srv.URL + "/readyz")
		if err != nil {
			t.Fatalf("GET /readyz after redis recovery: %v", err)
		}
		_ = resp2.Body.Close()
		if resp2.StatusCode != http.StatusOK {
			t.Fatalf("expected /readyz 200 after Redis recovers, got %d", resp2.StatusCode)
		}

		if err := quotaMgr.SetCache(context.Background(), "self-heal", []byte("ok"), time.Minute); err != nil {
			t.Fatalf("SetCache after Redis recovery failed: %v", err)
		}
		if !mr.Exists("assistant:cache:self-heal") {
			t.Fatalf("expected quota manager to persist into recovered Redis")
		}
	})

	t.Run("buildReadyCheck pings rdb directly even if quotaMgr is MemoryManager", func(t *testing.T) {
		deadAddr := reserveClosedAddr(t)
		rdb := redis.NewClient(&redis.Options{Addr: deadAddr})
		defer func() { _ = rdb.Close() }()

		readyFn := buildReadyCheck(store.NewMemoryStore(), quota.NewMemoryManager(quota.Config{}), rdb)
		if err := readyFn(context.Background()); err == nil {
			t.Fatalf("expected readyFn to fail when rdb is unreachable")
		}
	})

	t.Run("empty REDIS_ADDR keeps MemoryManager and readyz returns 200", func(t *testing.T) {
		quotaMgr, rdb, revoker := initQuotaAndRevocation(context.Background(), "", "", quota.Config{}, discardLog)
		if rdb != nil {
			t.Fatalf("expected nil redis client when REDIS_ADDR is empty")
		}
		if revoker != nil {
			t.Fatalf("expected nil revocation checker when REDIS_ADDR is empty")
		}
		if _, ok := quotaMgr.(*quota.MemoryManager); !ok {
			t.Fatalf("expected *quota.MemoryManager when REDIS_ADDR is empty, got %T", quotaMgr)
		}

		readyFn := buildReadyCheck(store.NewMemoryStore(), quotaMgr, rdb)
		if err := readyFn(context.Background()); err != nil {
			t.Fatalf("expected readyFn to succeed without REDIS_ADDR, got %v", err)
		}
	})
}

func TestBuildLLMProviders_FallbackPricingAndEffortValidation(t *testing.T) {
	var capturedPayloads []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		capturedPayloads = append(capturedPayloads, m)

		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":1000000}}}\n\n")
		_, _ = io.WriteString(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\n")
		_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":0}}\n\n")
		_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
	}))
	defer srv.Close()

	// 1. Primary claude-sonnet-4-6 + fallback claude-haiku-4-5 with LLM_EFFORT=low:
	//    primary sends temperature + effort=low + sonnet-4-6 price ($3*26000 = 78000);
	//    fallback sends temperature + NO effort + haiku-4-5 table price ($1*26000 = 26000, NOT /5 of 380!).
	cfg := config.Load()
	cfg.LLMMode = "anthropic"
	cfg.AnthropicAPIKey = "test-key"
	cfg.AnthropicBaseURL = srv.URL
	cfg.LLMModel = "claude-sonnet-4-6"
	cfg.LLMFallbackModel = "claude-haiku-4-5"
	cfg.LLMEffort = "low"
	cfg.LLMUSDVNDRate = 26000
	cfg.InputCostVNDPer1K = 380
	cfg.OutputCostVNDPer1K = 1900

	var logBuf bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	primary, fallback, err := buildLLMProviders(cfg, log)
	if err != nil {
		t.Fatalf("buildLLMProviders: %v", err)
	}
	if fallback == nil {
		t.Fatalf("expected non-nil fallback provider")
	}

	u1, err := primary.StreamChat(context.Background(), llm.ChatRequest{
		Model:       cfg.LLMModel,
		Messages:    []llm.Message{{Role: llm.RoleUser, Content: "hi"}},
		Temperature: 0.2,
	}, func(llm.StreamEvent) error { return nil })
	if err != nil {
		t.Fatalf("primary StreamChat: %v", err)
	}
	if u1.CostVND != 78000 {
		t.Errorf("primary claude-sonnet-4-6 CostVND = %d, want 78000", u1.CostVND)
	}

	u2, err := fallback.StreamChat(context.Background(), llm.ChatRequest{
		Model:       cfg.LLMFallbackModel,
		Messages:    []llm.Message{{Role: llm.RoleUser, Content: "hi"}},
		Temperature: 0.2,
	}, func(llm.StreamEvent) error { return nil })
	if err != nil {
		t.Fatalf("fallback StreamChat: %v", err)
	}
	if u2.CostVND != 26000 {
		t.Errorf("fallback claude-haiku-4-5 CostVND = %d, want 26000 (from model pricing table, not /5)", u2.CostVND)
	}

	if len(capturedPayloads) != 2 {
		t.Fatalf("expected 2 payloads, got %d", len(capturedPayloads))
	}
	if _, hasTemp := capturedPayloads[0]["temperature"]; !hasTemp {
		t.Errorf("primary claude-sonnet-4-6 should send temperature")
	}
	if oc, _ := capturedPayloads[0]["output_config"].(map[string]any); oc == nil || oc["effort"] != "low" {
		t.Errorf("primary claude-sonnet-4-6 should send output_config.effort=low, got %v", capturedPayloads[0]["output_config"])
	}
	if _, hasTemp := capturedPayloads[1]["temperature"]; !hasTemp {
		t.Errorf("fallback claude-haiku-4-5 should send temperature")
	}
	if _, hasOC := capturedPayloads[1]["output_config"]; hasOC {
		t.Errorf("fallback claude-haiku-4-5 MUST NOT send output_config.effort, got %v", capturedPayloads[1]["output_config"])
	}

	// 2. Invalid LLM_EFFORT logs a warning at startup and omits effort.
	cfg.LLMEffort = "turbo_invalid"
	logBuf.Reset()
	primary2, _, err := buildLLMProviders(cfg, log)
	if err != nil {
		t.Fatalf("buildLLMProviders invalid effort: %v", err)
	}
	if !strings.Contains(logBuf.String(), "invalid LLM_EFFORT") {
		t.Errorf("expected startup warning for invalid LLM_EFFORT, got log=%s", logBuf.String())
	}
	_, err = primary2.StreamChat(context.Background(), llm.ChatRequest{
		Model:    "claude-sonnet-5-5",
		Messages: []llm.Message{{Role: llm.RoleUser, Content: "hi"}},
	}, func(llm.StreamEvent) error { return nil })
	if err != nil {
		t.Fatalf("primary2 StreamChat: %v", err)
	}
	lastPayload := capturedPayloads[len(capturedPayloads)-1]
	if _, hasOC := lastPayload["output_config"]; hasOC {
		t.Errorf("invalid LLM_EFFORT must be ignored (no output_config), got %v", lastPayload["output_config"])
	}
}

func TestInitBannedKeywordModeration_FailsClosedOnMissingOrInvalidConfig(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate ed25519 key: %v", err)
	}
	seedB64 := base64.RawURLEncoding.EncodeToString(priv.Seed())
	pubB64 := base64.RawURLEncoding.EncodeToString(pub)
	validJWKS := fmt.Sprintf(`{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"assistant-service","x":%q}]}`, pubB64)

	t.Run("missing PRODUCT_GRPC_ADDR returns error and logs ERROR", func(t *testing.T) {
		var buf bytes.Buffer
		log := slog.New(slog.NewJSONHandler(&buf, nil))
		cfg := config.Config{
			ServiceName:          "assistant",
			ProductGRPCAddr:      "",
			ServiceJWTPrivateKey: seedB64,
			ServicePublicJWKS:    validJWKS,
		}
		if _, _, err := initBannedKeywordModeration(cfg, log); err == nil {
			t.Fatalf("expected error when PRODUCT_GRPC_ADDR is missing")
		}
		if !strings.Contains(buf.String(), `"level":"ERROR"`) {
			t.Fatalf("expected ERROR log, got %s", buf.String())
		}
	})

	t.Run("missing SERVICE_JWT_PRIVATE_KEY returns error and logs ERROR", func(t *testing.T) {
		var buf bytes.Buffer
		log := slog.New(slog.NewJSONHandler(&buf, nil))
		cfg := config.Config{
			ServiceName:          "assistant",
			ProductGRPCAddr:      "127.0.0.1:50052",
			ServiceJWTPrivateKey: "",
			ServicePublicJWKS:    validJWKS,
		}
		if _, _, err := initBannedKeywordModeration(cfg, log); err == nil {
			t.Fatalf("expected error when SERVICE_JWT_PRIVATE_KEY is missing")
		}
		if !strings.Contains(buf.String(), `"level":"ERROR"`) {
			t.Fatalf("expected ERROR log, got %s", buf.String())
		}
	})

	t.Run("invalid SERVICE_JWT_PRIVATE_KEY returns error and logs ERROR", func(t *testing.T) {
		var buf bytes.Buffer
		log := slog.New(slog.NewJSONHandler(&buf, nil))
		cfg := config.Config{
			ServiceName:          "assistant",
			ProductGRPCAddr:      "127.0.0.1:50052",
			ServiceJWTPrivateKey: "not-a-valid-seed",
			ServicePublicJWKS:    validJWKS,
		}
		if _, _, err := initBannedKeywordModeration(cfg, log); err == nil {
			t.Fatalf("expected error when SERVICE_JWT_PRIVATE_KEY is invalid")
		}
		if !strings.Contains(buf.String(), `"level":"ERROR"`) {
			t.Fatalf("expected ERROR log, got %s", buf.String())
		}
	})

	t.Run("valid key and PRODUCT_GRPC_ADDR initializes signer and client", func(t *testing.T) {
		var buf bytes.Buffer
		log := slog.New(slog.NewJSONHandler(&buf, nil))
		cfg := config.Config{
			ServiceName:          "assistant",
			ProductGRPCAddr:      "127.0.0.1:50052",
			ServiceJWTPrivateKey: seedB64,
			ServicePublicJWKS:    validJWKS,
		}
		svcMgr, bkClient, err := initBannedKeywordModeration(cfg, log)
		if err != nil {
			t.Fatalf("initBannedKeywordModeration valid: %v", err)
		}
		defer func() { _ = bkClient.Close() }()
		if svcMgr == nil || bkClient == nil {
			t.Fatalf("expected non-nil svcMgr and bkClient")
		}
	})
}
