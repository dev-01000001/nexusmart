package config

import (
	"bytes"
	"encoding/base64"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func TestLoadDefaults_UserGRPCAddrLocalhost(t *testing.T) {
	t.Setenv("USER_GRPC_ADDR", "")
	cfg := Load()
	if cfg.UserGRPCAddr != "localhost:50051" {
		t.Fatalf("default UserGRPCAddr = %q, want %q", cfg.UserGRPCAddr, "localhost:50051")
	}

	t.Setenv("USER_GRPC_ADDR", "user:50051")
	cfg = Load()
	if cfg.UserGRPCAddr != "user:50051" {
		t.Fatalf("overridden UserGRPCAddr = %q, want %q", cfg.UserGRPCAddr, "user:50051")
	}
}

func TestLoadDefaults_W2AConfig(t *testing.T) {
	t.Setenv("SHIPPING_MAX_REDELIVERY", "")
	t.Setenv("SHIPPING_CONFIG_KEY", "")
	t.Setenv("SHIPPING_LABEL_BASE_URL", "")
	cfg := Load()
	if cfg.MaxRedelivery != 3 {
		t.Fatalf("default MaxRedelivery = %d, want 3", cfg.MaxRedelivery)
	}
	if cfg.ConfigKey == "" {
		t.Fatalf("default ConfigKey must not be empty")
	}
	if cfg.LabelBaseURL != "http://localhost:8080/api/v1/shipping/labels" {
		t.Fatalf("default LabelBaseURL = %q, want default gateway labels URL", cfg.LabelBaseURL)
	}

	t.Setenv("SHIPPING_MAX_REDELIVERY", "5")
	t.Setenv("SHIPPING_LABEL_BASE_URL", "https://shop.example.com/api/v1/shipping/labels/")
	cfg = Load()
	if cfg.MaxRedelivery != 5 {
		t.Fatalf("overridden MaxRedelivery = %d, want 5", cfg.MaxRedelivery)
	}
	if cfg.LabelBaseURL != "https://shop.example.com/api/v1/shipping/labels" {
		t.Fatalf("overridden LabelBaseURL = %q, expected trimmed trailing slash", cfg.LabelBaseURL)
	}
}

func TestLoadDefaults_W3BConfig(t *testing.T) {
	t.Setenv("SHIPPING_FEE_CACHE_TTL_SECONDS", "")
	t.Setenv("QUOTE_CACHE_TTL", "")
	t.Setenv("SHIPPING_CREATE_RETRY_MAX", "")
	t.Setenv("SHIPPING_CREATE_RETRY_BASE_MS", "")
	t.Setenv("SHIPPING_CREATE_RETRY_MAX_BACKOFF_MS", "")
	t.Setenv("SHIPPING_CREATE_WORKER_INTERVAL_MS", "")
	t.Setenv("SHIPPING_TEST_FAULT_INJECTION", "")
	t.Setenv("SHIPPING_TEST_FAIL_CREATE_COUNT", "")

	cfg := Load()
	if cfg.QuoteCacheTTL.Seconds() != 60 {
		t.Fatalf("default QuoteCacheTTL = %v, want 60s (SHIPPING_FEE_CACHE_TTL_SECONDS)", cfg.QuoteCacheTTL)
	}
	if cfg.CreateRetryMax != 8 {
		t.Fatalf("default CreateRetryMax = %d, want 8", cfg.CreateRetryMax)
	}
	if cfg.CreateRetryBase.Milliseconds() != 2000 {
		t.Fatalf("default CreateRetryBase = %v, want 2000ms", cfg.CreateRetryBase)
	}
	if cfg.CreateRetryMaxBackoff.Milliseconds() != 300000 {
		t.Fatalf("default CreateRetryMaxBackoff = %v, want 300000ms", cfg.CreateRetryMaxBackoff)
	}
	if cfg.CreateWorkerInterval.Milliseconds() != 2000 {
		t.Fatalf("default CreateWorkerInterval = %v, want 2000ms", cfg.CreateWorkerInterval)
	}
	if cfg.TestFaultInjection {
		t.Fatalf("default TestFaultInjection must be false")
	}

	t.Setenv("SHIPPING_FEE_CACHE_TTL_SECONDS", "45")
	t.Setenv("SHIPPING_CREATE_RETRY_MAX", "5")
	t.Setenv("SHIPPING_CREATE_RETRY_BASE_MS", "1500")
	t.Setenv("SHIPPING_CREATE_RETRY_MAX_BACKOFF_MS", "60000")
	t.Setenv("SHIPPING_CREATE_WORKER_INTERVAL_MS", "500")
	t.Setenv("SHIPPING_TEST_FAULT_INJECTION", "true")
	t.Setenv("SHIPPING_TEST_FAIL_CREATE_COUNT", "3")
	cfg = Load()
	if cfg.QuoteCacheTTL.Seconds() != 45 || cfg.CreateRetryMax != 5 ||
		cfg.CreateRetryBase.Milliseconds() != 1500 || cfg.CreateRetryMaxBackoff.Milliseconds() != 60000 ||
		cfg.CreateWorkerInterval.Milliseconds() != 500 || !cfg.TestFaultInjection || cfg.TestFailCreateCount != 3 {
		t.Fatalf("unexpected overridden W3B config: %+v", cfg)
	}
}

func TestLoadDefaultsAndOverrides(t *testing.T) {
	t.Setenv("GHN_MODE", "")
	t.Setenv("GHTK_MODE", "")
	t.Setenv("GHTK_BASE_URL", "")
	t.Setenv("GHTK_TOKEN", "")
	t.Setenv("LOG_LEVEL", "")

	// Defaults
	cfg := Load()
	if cfg.ServiceName != "shipping" || cfg.GRPCPort != "50057" || cfg.HTTPPort != "8087" {
		t.Fatalf("unexpected default ports/name: %+v", cfg)
	}
	if cfg.GHNMode != "mock" {
		t.Fatalf("unexpected GHN default mode=%s", cfg.GHNMode)
	}
	if cfg.GHTKMode != "mock" || cfg.GHTKBaseURL != "https://services-staging.ghtklab.com" || cfg.GHTKToken != "sandbox-ghtk-token" {
		t.Fatalf("unexpected GHTK defaults: %+v", cfg)
	}
	if cfg.LogLevel != slog.LevelInfo {
		t.Fatalf("expected default Info log level, got %v", cfg.LogLevel)
	}

	// Overrides
	t.Setenv("GHTK_MODE", "SANDBOX")
	t.Setenv("GHTK_BASE_URL", "https://custom.ghtk.test")
	t.Setenv("GHTK_TOKEN", "custom-token")
	t.Setenv("CARRIER_CB_MAX_FAILURES", "0")
	t.Setenv("NATS_MAX_DELIVER", "-3")
	t.Setenv("SHIPMENT_POLL_INTERVAL", "15s")
	t.Setenv("LOG_LEVEL", "debug")

	over := Load()
	if over.GHTKMode != "sandbox" || over.GHTKBaseURL != "https://custom.ghtk.test" || over.GHTKToken != "custom-token" {
		t.Fatalf("unexpected GHTK overrides: %+v", over)
	}
	if over.CBMaxFailures != 1 || over.ConsumerMaxTries != 1 {
		t.Fatalf("expected min clamp to 1, got cb=%d tries=%d", over.CBMaxFailures, over.ConsumerMaxTries)
	}
	if over.PollInterval != 15*time.Second || over.LogLevel != slog.LevelDebug {
		t.Fatalf("unexpected interval/log level: %v / %v", over.PollInterval, over.LogLevel)
	}

	if parseLogLevel("warn") != slog.LevelWarn || parseLogLevel("warning") != slog.LevelWarn || parseLogLevel("error") != slog.LevelError {
		t.Fatalf("unexpected parseLogLevel values")
	}
}

func TestConfigValidate_DevelopmentDefaultsAllowed(t *testing.T) {
	t.Setenv("APP_ENV", "")
	cfg := Load()
	if cfg.AppEnv != "development" {
		t.Fatalf("default AppEnv = %q, want development", cfg.AppEnv)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("development defaults should pass Validate(), got %v", err)
	}
}

func TestConfigValidate_ProductionFailFast(t *testing.T) {
	validProdKey := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0x5a}, 32))
	validProd := func() Config {
		return Config{
			AppEnv:             "production",
			WebhookSecret:      "prod-webhook-hmac-secret-0123456789abcdef",
			ConfigKey:          validProdKey,
			AllowDevKeys:       false,
			TestFaultInjection: false,
			GHNMode:            "sandbox",
			GHNBaseURL:         "https://online-gateway.ghn.vn/shiip/public-api",
			GHNToken:           "real-prod-ghn-token-xyz",
			GHTKMode:           "sandbox",
			GHTKBaseURL:        "https://services.giaohangtietkiem.vn",
			GHTKToken:          "real-prod-ghtk-token-xyz",
		}
	}

	if err := validProd().Validate(); err != nil {
		t.Fatalf("valid production config failed Validate(): %v", err)
	}

	upperProd := validProd()
	upperProd.AppEnv = "PRODUCTION"
	if err := upperProd.Validate(); err != nil {
		t.Fatalf("valid uppercase PRODUCTION config failed Validate(): %v", err)
	}

	cases := []struct {
		name     string
		mutate   func(c *Config)
		wantPart string
	}{
		{
			name:     "empty webhook secret",
			mutate:   func(c *Config) { c.WebhookSecret = "" },
			wantPart: "SHIPPING_WEBHOOK_SECRET",
		},
		{
			name:     "short webhook secret < 32 bytes",
			mutate:   func(c *Config) { c.WebhookSecret = "short-secret-under-32-bytes" },
			wantPart: "SHIPPING_WEBHOOK_SECRET",
		},
		{
			name:     "dev-only webhook secret",
			mutate:   func(c *Config) { c.WebhookSecret = "dev-only-shipping-webhook-hmac-secret" },
			wantPart: "SHIPPING_WEBHOOK_SECRET",
		},
		{
			name:     "changeme webhook secret",
			mutate:   func(c *Config) { c.WebhookSecret = "changeme-012345678901234567890123456789" },
			wantPart: "SHIPPING_WEBHOOK_SECRET",
		},
		{
			name:     "test-secret webhook secret",
			mutate:   func(c *Config) { c.WebhookSecret = "test-secret-012345678901234567890123456" },
			wantPart: "SHIPPING_WEBHOOK_SECRET",
		},
		{
			name:     "known shipping dev ConfigKey",
			mutate:   func(c *Config) { c.ConfigKey = "ZGV2LW9ubHktc2hpcHBpbmctY29uZmlnLWtleS0zMmI=" },
			wantPart: "SHIPPING_CONFIG_KEY",
		},
		{
			name: "known bank dev ConfigKey",
			mutate: func(c *Config) {
				c.ConfigKey = base64.StdEncoding.EncodeToString([]byte("dev-only-bank-account-key-32byte"))
			},
			wantPart: "SHIPPING_CONFIG_KEY",
		},
		{
			name: "dev-only prefix ConfigKey",
			mutate: func(c *Config) {
				c.ConfigKey = base64.StdEncoding.EncodeToString([]byte("dev-only-any-other-key-32-bytes!"))
			},
			wantPart: "SHIPPING_CONFIG_KEY",
		},
		{
			name:     "empty ConfigKey",
			mutate:   func(c *Config) { c.ConfigKey = "" },
			wantPart: "SHIPPING_CONFIG_KEY",
		},
		{
			name:     "AllowDevKeys enabled",
			mutate:   func(c *Config) { c.AllowDevKeys = true },
			wantPart: "ALLOW_DEV_KEYS",
		},
		{
			name:     "TestFaultInjection enabled",
			mutate:   func(c *Config) { c.TestFaultInjection = true },
			wantPart: "SHIPPING_TEST_FAULT_INJECTION",
		},
		{
			name:     "GHNMode mock",
			mutate:   func(c *Config) { c.GHNMode = "mock" },
			wantPart: "GHN_MODE",
		},
		{
			name:     "GHTKMode mock",
			mutate:   func(c *Config) { c.GHTKMode = "MOCK" },
			wantPart: "GHTK_MODE",
		},
		{
			name:     "GHN placeholder token",
			mutate:   func(c *Config) { c.GHNToken = "sandbox-ghn-token" },
			wantPart: "GHN_TOKEN",
		},
		{
			name:     "GHN empty token",
			mutate:   func(c *Config) { c.GHNToken = "" },
			wantPart: "GHN_TOKEN",
		},
		{
			name:     "GHTK placeholder token",
			mutate:   func(c *Config) { c.GHTKToken = "sandbox-ghtk-token" },
			wantPart: "GHTK_TOKEN",
		},
		{
			name:     "GHTK empty token",
			mutate:   func(c *Config) { c.GHTKToken = "" },
			wantPart: "GHTK_TOKEN",
		},
		{
			name:     "GHNBaseURL non-HTTPS",
			mutate:   func(c *Config) { c.GHNBaseURL = "http://online-gateway.ghn.vn/shiip/public-api" },
			wantPart: "GHN_BASE_URL",
		},
		{
			name:     "GHTKBaseURL non-HTTPS",
			mutate:   func(c *Config) { c.GHTKBaseURL = "http://services.giaohangtietkiem.vn" },
			wantPart: "GHTK_BASE_URL",
		},
		{
			name:     "GHNBaseURL missing host",
			mutate:   func(c *Config) { c.GHNBaseURL = "https://" },
			wantPart: "GHN_BASE_URL",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := validProd()
			tc.mutate(&cfg)
			err := cfg.Validate()
			if err == nil {
				t.Fatalf("expected production validation error containing %q, got nil", tc.wantPart)
			}
			if !strings.Contains(err.Error(), tc.wantPart) {
				t.Fatalf("error = %q, want substring %q", err.Error(), tc.wantPart)
			}
			// Never leak webhook secret or encryption key in validation error messages.
			if cfg.WebhookSecret != "" && len(cfg.WebhookSecret) >= 8 && strings.Contains(err.Error(), cfg.WebhookSecret) {
				t.Fatalf("validation error leaked webhook secret: %v", err)
			}
			if cfg.ConfigKey != "" && len(cfg.ConfigKey) >= 8 && strings.Contains(err.Error(), cfg.ConfigKey) {
				t.Fatalf("validation error leaked config key: %v", err)
			}
		})
	}
}
