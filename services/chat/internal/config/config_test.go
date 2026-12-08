package config

import (
	"strings"
	"testing"
	"time"
)

func TestLoadAndValidate_ProductionAndBannedKeywordEnv(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("SERVICE_JWT_PRIVATE_KEY", "test-seed")
	t.Setenv("PRODUCT_GRPC_ADDR", "product:50052")
	t.Setenv("CHAT_BANNED_KEYWORDS_CACHE_TTL", "3m")
	t.Setenv("ALLOW_DEV_KEYS", "false")

	cfg := Load()
	if cfg.AppEnv != "production" || cfg.ServiceJWTPrivateKey != "test-seed" ||
		cfg.ProductGRPCAddr != "product:50052" || cfg.BannedKeywordsCacheTTL != 3*time.Minute {
		t.Fatalf("unexpected loaded config: %+v", cfg)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("valid production config failed Validate(): %v", err)
	}

	cfgDevKeys := cfg
	cfgDevKeys.AllowDevKeys = true
	if err := cfgDevKeys.Validate(); err == nil || !strings.Contains(err.Error(), "ALLOW_DEV_KEYS") {
		t.Fatalf("expected ALLOW_DEV_KEYS error in production, got %v", err)
	}

	cfgNoKey := cfg
	cfgNoKey.ServiceJWTPrivateKey = ""
	if err := cfgNoKey.Validate(); err == nil || !strings.Contains(err.Error(), "SERVICE_JWT_PRIVATE_KEY") {
		t.Fatalf("expected SERVICE_JWT_PRIVATE_KEY error in production, got %v", err)
	}

	cfgNoAddr := cfg
	cfgNoAddr.ProductGRPCAddr = ""
	if err := cfgNoAddr.Validate(); err == nil || !strings.Contains(err.Error(), "PRODUCT_GRPC_ADDR") {
		t.Fatalf("expected PRODUCT_GRPC_ADDR error in production, got %v", err)
	}

	// Non-production allows missing key/addr (feature disabled with Warn log).
	cfgDev := cfgNoKey
	cfgDev.AppEnv = "development"
	cfgDev.ProductGRPCAddr = ""
	if err := cfgDev.Validate(); err != nil {
		t.Fatalf("development config should not fail Validate(): %v", err)
	}
}
