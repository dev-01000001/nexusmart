package config

import (
	"testing"
	"time"
)

func TestLoad_TronBo0912GRPCAddrsAndStatsCacheTTL(t *testing.T) {
	t.Setenv("PROMOTION_GRPC_ADDR", "promotion:50054")
	t.Setenv("ORDER_GRPC_ADDR", "order:50055")
	t.Setenv("ASSISTANT_GRPC_ADDR", "assistant:50061")
	t.Setenv("CHAT_RESPONSE_STATS_CACHE_TTL", "10m")

	cfg := Load()
	if cfg.PromotionGRPCAddr != "promotion:50054" ||
		cfg.OrderGRPCAddr != "order:50055" ||
		cfg.AssistantGRPCAddr != "assistant:50061" {
		t.Fatalf("unexpected gRPC addrs: %+v", cfg)
	}
	if cfg.ResponseStatsCacheTTL != 5*time.Minute {
		t.Fatalf("ResponseStatsCacheTTL = %v, want capped 5m", cfg.ResponseStatsCacheTTL)
	}

	t.Setenv("CHAT_RESPONSE_STATS_CACHE_TTL", "90s")
	cfg2 := Load()
	if cfg2.ResponseStatsCacheTTL != 90*time.Second {
		t.Fatalf("ResponseStatsCacheTTL = %v, want 90s", cfg2.ResponseStatsCacheTTL)
	}
}
