package config

import (
	"errors"
	"log/slog"
	"strings"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
)

// Config holds runtime configuration for the notification service.
type Config struct {
	ServiceName            string
	GRPCPort               string
	HTTPPort               string
	DatabaseURL            string
	NATSURL                string
	NATSStream             string
	NATSDLQStream          string
	ConsumerMaxTries       uint64
	SMTPHost               string
	SMTPPort               int
	SMTPFrom               string
	SMTPUsername           string
	SMTPPassword           string
	UserGRPCAddr           string
	WebBaseURL             string
	SiteRootDomain         string // root domain for platform site links (<subdomain>.<SITE_ROOT_DOMAIN>)
	SiteURLScheme          string // scheme of absolute order links to shop sites (https; dev http)
	SiteURLPort            string // optional port appended to site hosts (dev only, e.g. 3300)
	UserJWTPublicJWKS      string
	ServiceJWTPrivateKey   string
	ServicePublicJWKS      string
	AllowDevKeys           bool
	WebPushVAPIDPublicKey  string
	WebPushVAPIDPrivateKey string
	WebPushSubject         string
	SMSMode                string
	SMSHTTPURL             string
	SMSHTTPMethod          string
	SMSHTTPAuthHeader      string
	SMSHTTPAuthValue       string
	SMSHTTPContentType     string
	SMSHTTPBodyTemplate    string
	SMSBrandname           string
	SMSHTTPTimeoutSeconds  int
	OTLPEndpoint           string
	OTLPInsecure           bool
	LogLevel               slog.Level
}

// Load parses environment variables with sandbox/dev defaults.
func Load() Config {
	maxTries := env.EnvInt("NATS_MAX_DELIVER", 5)
	if maxTries < 1 {
		maxTries = 5
	}
	rootDomain := strings.Trim(strings.ToLower(strings.TrimSpace(env.EnvString("SITE_ROOT_DOMAIN", "nexusmart.localhost"))), ".")
	if rootDomain == "" {
		rootDomain = "nexusmart.localhost"
	}
	return Config{
		ServiceName:            env.EnvString("SERVICE_NAME", "notification"),
		GRPCPort:               env.EnvString("GRPC_PORT", "50058"),
		HTTPPort:               env.EnvString("HTTP_PORT", "8088"),
		DatabaseURL:            env.EnvString("DATABASE_URL", "postgres://nexusmart:nexusmart_dev_password@localhost:5432/notification_db?sslmode=disable"),
		NATSURL:                env.EnvString("NATS_URL", "nats://localhost:4222"),
		NATSStream:             env.EnvString("NATS_STREAM", "NEXUSMART"),
		NATSDLQStream:          env.EnvString("NATS_DLQ_STREAM", "NEXUSMART_DLQ"),
		ConsumerMaxTries:       uint64(maxTries),
		SMTPHost:               env.EnvString("SMTP_HOST", "mailpit"),
		SMTPPort:               env.EnvInt("SMTP_PORT", 1025),
		SMTPFrom:               env.EnvString("SMTP_FROM", "no-reply@nexusmart.local"),
		SMTPUsername:           env.EnvString("SMTP_USERNAME", ""),
		SMTPPassword:           env.EnvString("SMTP_PASSWORD", ""),
		UserGRPCAddr:           env.EnvString("USER_GRPC_ADDR", "user:50051"),
		WebBaseURL:             strings.TrimRight(strings.TrimSpace(env.EnvString("WEB_BASE_URL", "http://localhost:3000")), "/"),
		SiteRootDomain:         rootDomain,
		SiteURLScheme:          env.EnvString("SITE_URL_SCHEME", "https"),
		SiteURLPort:            env.EnvString("SITE_URL_PORT", ""),
		UserJWTPublicJWKS:      env.EnvString("USER_JWT_PUBLIC_JWKS", ""),
		ServiceJWTPrivateKey:   env.EnvString("SERVICE_JWT_PRIVATE_KEY", ""),
		ServicePublicJWKS:      env.EnvString("SERVICE_PUBLIC_JWKS", ""),
		AllowDevKeys:           auth.ParseAllowDevKeys(env.EnvString("ALLOW_DEV_KEYS", "")),
		WebPushVAPIDPublicKey:  env.EnvString("WEB_PUSH_VAPID_PUBLIC_KEY", ""),
		WebPushVAPIDPrivateKey: env.EnvString("WEB_PUSH_VAPID_PRIVATE_KEY", ""),
		WebPushSubject:         env.EnvString("WEB_PUSH_SUBJECT", ""),
		SMSMode:                env.EnvString("SMS_MODE", "mock"),
		SMSHTTPURL:             env.EnvString("SMS_HTTP_URL", ""),
		SMSHTTPMethod:          env.EnvString("SMS_HTTP_METHOD", "POST"),
		SMSHTTPAuthHeader:      env.EnvString("SMS_HTTP_AUTH_HEADER", "Authorization"),
		SMSHTTPAuthValue:       env.EnvString("SMS_HTTP_AUTH_VALUE", ""),
		SMSHTTPContentType:     env.EnvString("SMS_HTTP_CONTENT_TYPE", "application/json"),
		SMSHTTPBodyTemplate:    env.EnvString("SMS_HTTP_BODY_TEMPLATE", ""),
		SMSBrandname:           env.EnvString("SMS_BRANDNAME", "NexusMart"),
		SMSHTTPTimeoutSeconds:  env.EnvInt("SMS_HTTP_TIMEOUT_SECONDS", 5),
		OTLPEndpoint:           env.EnvString("OTEL_EXPORTER_OTLP_ENDPOINT", ""),
		OTLPInsecure:           env.EnvBool("OTEL_EXPORTER_OTLP_INSECURE", true),
		LogLevel:               parseLogLevel(env.EnvString("LOG_LEVEL", "info")),
	}
}

// Validate checks startup configuration invariants without exposing secret values.
func (c Config) Validate() error {
	if (strings.TrimSpace(c.SMTPUsername) == "") != (strings.TrimSpace(c.SMTPPassword) == "") {
		return errors.New("SMTP_USERNAME and SMTP_PASSWORD must both be set or both be empty")
	}
	pubSet := strings.TrimSpace(c.WebPushVAPIDPublicKey) != ""
	privSet := strings.TrimSpace(c.WebPushVAPIDPrivateKey) != ""
	subSet := strings.TrimSpace(c.WebPushSubject) != ""
	if (pubSet || privSet || subSet) && !(pubSet && privSet && subSet) {
		return errors.New("WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY, and WEB_PUSH_SUBJECT must all be set or all be empty")
	}
	smsMode := strings.ToLower(strings.TrimSpace(c.SMSMode))
	switch smsMode {
	case "", "mock":
	case "http":
		if strings.TrimSpace(c.SMSHTTPURL) == "" {
			return errors.New("SMS_HTTP_URL is required when SMS_MODE=http")
		}
	default:
		return errors.New("SMS_MODE must be mock or http")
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
