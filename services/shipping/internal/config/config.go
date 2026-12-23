package config

import (
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
	"github.com/nexusmart/core/pkg/common/secretbox"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
)

// Config holds runtime configuration for the shipping service.
type Config struct {
	AppEnv                string
	ServiceName           string
	GRPCPort              string
	HTTPPort              string
	DatabaseURL           string
	RedisAddr             string
	RedisPassword         string
	UserGRPCAddr          string
	NATSURL               string
	NATSStream            string
	NATSDLQStream         string
	UserJWTPublicJWKS     string
	ServiceJWTPrivateKey  string
	ServicePublicJWKS     string
	AllowDevKeys          bool
	WebhookSecret         string
	MaxRedelivery         int32
	ConfigKey             string
	LabelBaseURL          string
	GHNMode               string
	GHNBaseURL            string
	GHNToken              string
	GHNShopID             int
	GHNWebhookToken       string
	GHTKMode              string
	GHTKBaseURL           string
	GHTKToken             string
	QuoteCacheTTL         time.Duration
	CarrierTimeout        time.Duration
	CarrierRetries        int
	CarrierBackoff        time.Duration
	CBMaxFailures         uint32
	CBOpenTimeout         time.Duration
	OutboxInterval        time.Duration
	PollInterval          time.Duration
	ConsumerMaxTries      uint64
	CreateRetryMax        int32
	CreateRetryBase       time.Duration
	CreateRetryMaxBackoff time.Duration
	CreateWorkerInterval  time.Duration
	TestFaultInjection    bool
	TestFailCreateCount   int
	OTLPEndpoint          string
	OTLPInsecure          bool
	LogLevel              slog.Level
}

// Load reads configuration from environment variables with sandbox/dev defaults.
func Load() Config {
	quoteCacheTTL := 60 * time.Second
	if strings.TrimSpace(os.Getenv("SHIPPING_FEE_CACHE_TTL_SECONDS")) != "" {
		quoteCacheTTL = time.Duration(maxInt(env.EnvInt("SHIPPING_FEE_CACHE_TTL_SECONDS", 60), 1)) * time.Second
	} else if strings.TrimSpace(os.Getenv("QUOTE_CACHE_TTL")) != "" {
		quoteCacheTTL = env.EnvDuration("QUOTE_CACHE_TTL", 60*time.Second)
	}

	return Config{
		AppEnv:                strings.TrimSpace(env.EnvString("APP_ENV", "development")),
		ServiceName:           env.EnvString("SERVICE_NAME", "shipping"),
		GRPCPort:              env.EnvString("GRPC_PORT", "50057"),
		HTTPPort:              env.EnvString("HTTP_PORT", "8087"),
		DatabaseURL:           env.EnvString("DATABASE_URL", "postgres://nexusmart:nexusmart_dev_password@localhost:5432/shipping_db?sslmode=disable"),
		RedisAddr:             env.EnvString("REDIS_ADDR", "localhost:6379"),
		RedisPassword:         env.EnvString("REDIS_PASSWORD", ""),
		UserGRPCAddr:          env.EnvString("USER_GRPC_ADDR", "localhost:50051"),
		NATSURL:               env.EnvString("NATS_URL", "nats://localhost:4222"),
		NATSStream:            env.EnvString("NATS_STREAM", "NEXUSMART"),
		NATSDLQStream:         env.EnvString("NATS_DLQ_STREAM", "NEXUSMART_DLQ"),
		UserJWTPublicJWKS:     env.EnvString("USER_JWT_PUBLIC_JWKS", ""),
		ServiceJWTPrivateKey:  env.EnvString("SERVICE_JWT_PRIVATE_KEY", ""),
		ServicePublicJWKS:     env.EnvString("SERVICE_PUBLIC_JWKS", ""),
		AllowDevKeys:          auth.ParseAllowDevKeys(env.EnvString("ALLOW_DEV_KEYS", "")),
		WebhookSecret:         env.EnvString("SHIPPING_WEBHOOK_SECRET", "dev-only-shipping-webhook-hmac-secret"),
		MaxRedelivery:         int32(maxInt(env.EnvInt("SHIPPING_MAX_REDELIVERY", 3), 1)),
		ConfigKey:             env.EnvString("SHIPPING_CONFIG_KEY", "ZGV2LW9ubHktc2hpcHBpbmctY29uZmlnLWtleS0zMmI="),
		LabelBaseURL:          strings.TrimRight(env.EnvString("SHIPPING_LABEL_BASE_URL", "http://localhost:8080/api/v1/shipping/labels"), "/"),
		GHNMode:               strings.ToLower(env.EnvString("GHN_MODE", "mock")),
		GHNBaseURL:            env.EnvString("GHN_BASE_URL", "https://dev-online-gateway.ghn.vn/shiip/public-api"),
		GHNToken:              env.EnvString("GHN_TOKEN", "sandbox-ghn-token"),
		GHNShopID:             env.EnvInt("GHN_SHOP_ID", 0),
		GHNWebhookToken:       strings.TrimSpace(env.EnvString("GHN_WEBHOOK_TOKEN", "")),
		GHTKMode:              strings.ToLower(env.EnvString("GHTK_MODE", "mock")),
		GHTKBaseURL:           env.EnvString("GHTK_BASE_URL", "https://services-staging.ghtklab.com"),
		GHTKToken:             env.EnvString("GHTK_TOKEN", "sandbox-ghtk-token"),
		QuoteCacheTTL:         quoteCacheTTL,
		CarrierTimeout:        env.EnvDuration("CARRIER_TIMEOUT", 3*time.Second),
		CarrierRetries:        env.EnvInt("CARRIER_MAX_RETRIES", 3),
		CarrierBackoff:        env.EnvDuration("CARRIER_RETRY_BACKOFF", 100*time.Millisecond),
		CBMaxFailures:         uint32(maxInt(env.EnvInt("CARRIER_CB_MAX_FAILURES", 3), 1)),
		CBOpenTimeout:         env.EnvDuration("CARRIER_CB_OPEN_TIMEOUT", 30*time.Second),
		OutboxInterval:        env.EnvDuration("OUTBOX_POLL_INTERVAL", 250*time.Millisecond),
		PollInterval:          env.EnvDuration("SHIPMENT_POLL_INTERVAL", 60*time.Second),
		ConsumerMaxTries:      uint64(maxInt(env.EnvInt("NATS_MAX_DELIVER", 5), 1)),
		CreateRetryMax:        int32(maxInt(env.EnvInt("SHIPPING_CREATE_RETRY_MAX", 8), 1)),
		CreateRetryBase:       time.Duration(maxInt(env.EnvInt("SHIPPING_CREATE_RETRY_BASE_MS", 2000), 10)) * time.Millisecond,
		CreateRetryMaxBackoff: time.Duration(maxInt(env.EnvInt("SHIPPING_CREATE_RETRY_MAX_BACKOFF_MS", 300000), 100)) * time.Millisecond,
		CreateWorkerInterval:  time.Duration(maxInt(env.EnvInt("SHIPPING_CREATE_WORKER_INTERVAL_MS", 2000), 10)) * time.Millisecond,
		TestFaultInjection:    env.EnvBool("SHIPPING_TEST_FAULT_INJECTION", false),
		TestFailCreateCount:   maxInt(env.EnvInt("SHIPPING_TEST_FAIL_CREATE_COUNT", 0), 0),
		OTLPEndpoint:          env.EnvString("OTEL_EXPORTER_OTLP_ENDPOINT", ""),
		OTLPInsecure:          env.EnvBool("OTEL_EXPORTER_OTLP_INSECURE", true),
		LogLevel:              parseLogLevel(env.EnvString("LOG_LEVEL", "info")),
	}
}

// Validate enforces carrier mode allowlists and fail-fast security invariants when APP_ENV=production.
func (c Config) Validate() error {
	ghnMode, err := carrier.ParseMode(c.GHNMode)
	if err != nil {
		return fmt.Errorf("GHN_MODE invalid: %w", err)
	}
	ghtkMode, err := carrier.ParseMode(c.GHTKMode)
	if err != nil {
		return fmt.Errorf("GHTK_MODE invalid: %w", err)
	}

	if !strings.EqualFold(strings.TrimSpace(c.AppEnv), "production") {
		return nil
	}

	if err := validateProdWebhookSecret(c.WebhookSecret); err != nil {
		return err
	}
	// Empty is allowed: GHN's callbacks are then refused and the poller alone follows its shipments.
	if c.GHNWebhookToken != "" && len(c.GHNWebhookToken) < 32 {
		return errors.New("GHN_WEBHOOK_TOKEN must be at least 32 characters in production")
	}
	if err := secretbox.ValidateKeyForEnv(c.ConfigKey, true); err != nil {
		return fmt.Errorf("SHIPPING_CONFIG_KEY invalid for production: %w", err)
	}
	if c.AllowDevKeys {
		return errors.New("ALLOW_DEV_KEYS must be false in production")
	}
	if c.TestFaultInjection {
		return errors.New("SHIPPING_TEST_FAULT_INJECTION must be false in production")
	}

	if !carrier.IsProductionMode(ghnMode) {
		return fmt.Errorf("GHN_MODE=%q is not supported in production (allowed: %s)", c.GHNMode, carrier.ModeSandbox)
	}
	if !carrier.IsProductionMode(ghtkMode) {
		return fmt.Errorf("GHTK_MODE=%q is not supported in production (allowed: %s)", c.GHTKMode, carrier.ModeSandbox)
	}

	ghnToken := strings.TrimSpace(c.GHNToken)
	if ghnToken == "" || strings.EqualFold(ghnToken, "sandbox-ghn-token") {
		return errors.New("GHN_TOKEN must not be empty or placeholder in production")
	}
	ghtkToken := strings.TrimSpace(c.GHTKToken)
	if ghtkToken == "" || strings.EqualFold(ghtkToken, "sandbox-ghtk-token") {
		return errors.New("GHTK_TOKEN must not be empty or placeholder in production")
	}

	if err := validateHTTPSURL("GHN_BASE_URL", c.GHNBaseURL); err != nil {
		return err
	}
	if err := validateHTTPSURL("GHTK_BASE_URL", c.GHTKBaseURL); err != nil {
		return err
	}
	return nil
}

func validateProdWebhookSecret(secret string) error {
	trimmed := strings.TrimSpace(secret)
	if trimmed == "" {
		return errors.New("SHIPPING_WEBHOOK_SECRET must not be empty in production")
	}
	if len(trimmed) < 32 {
		return errors.New("SHIPPING_WEBHOOK_SECRET must be at least 32 bytes in production")
	}
	lower := strings.ToLower(trimmed)
	for _, forbidden := range []string{"dev-only-", "changeme", "test-secret"} {
		if lower == forbidden || strings.HasPrefix(lower, forbidden) {
			return errors.New("SHIPPING_WEBHOOK_SECRET must not use a dev or placeholder value in production")
		}
	}
	return nil
}

func validateHTTPSURL(envName, raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return fmt.Errorf("%s must not be empty in production", envName)
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || !strings.EqualFold(parsed.Scheme, "https") || strings.TrimSpace(parsed.Host) == "" {
		return fmt.Errorf("%s must be a valid https URL in production", envName)
	}
	return nil
}

func parseLogLevel(raw string) slog.Level {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
