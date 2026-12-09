package config

import (
	"errors"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
	"github.com/nexusmart/core/pkg/common/jetstream"
)

const defaultMaxImageBytes = 5 * 1024 * 1024 // 5 MiB

// Config holds runtime configuration for the chat service.
type Config struct {
	AppEnv                 string
	ServiceName            string
	InstanceID             string
	GRPCPort               string
	HTTPPort               string
	DatabaseURL            string
	RedisAddr              string
	RedisPassword          string
	NATSURL                string
	NATSStream             string
	OutboxPollInterval     time.Duration
	UserJWTPublicJWKS      string
	ServiceJWTPrivateKey   string
	ServicePublicJWKS      string
	ChatWSTicketSecret     string
	AllowDevKeys           bool
	UserGRPCAddr           string
	ProductGRPCAddr        string
	PromotionGRPCAddr      string
	OrderGRPCAddr          string
	AssistantGRPCAddr      string
	BannedKeywordsCacheTTL time.Duration
	ResponseStatsCacheTTL  time.Duration
	SiteRootDomain         string
	WSTicketTTL            time.Duration
	WSAllowedOrigins       []string
	ImageMaxBytes          int64
	ImageValidateMode      string
	ImageAllowedHosts      []string
	OTLPEndpoint           string
	OTLPInsecure           bool
	LogLevel               slog.Level
}

// Load parses environment variables with dev/sandbox defaults.
func Load() Config {
	instanceID := env.EnvString("CHAT_INSTANCE_ID", "")
	if instanceID == "" {
		host, _ := os.Hostname()
		if host == "" {
			host = "chat"
		}
		instanceID = host + "-" + uuid.NewString()[:8]
	}

	maxBytes := int64(env.EnvInt("CHAT_IMAGE_MAX_BYTES", defaultMaxImageBytes))
	if maxBytes <= 0 {
		maxBytes = defaultMaxImageBytes
	}

	ticketTTL := env.EnvDuration("CHAT_WS_TICKET_TTL", 60*time.Second)
	if ticketTTL <= 0 {
		ticketTTL = 60 * time.Second
	}

	bannedCacheTTL := env.EnvDuration("CHAT_BANNED_KEYWORDS_CACHE_TTL", 5*time.Minute)
	if bannedCacheTTL <= 0 {
		bannedCacheTTL = 5 * time.Minute
	}

	statsCacheTTL := env.EnvDuration("CHAT_RESPONSE_STATS_CACHE_TTL", 2*time.Minute)
	if statsCacheTTL < 0 {
		statsCacheTTL = 0
	} else if statsCacheTTL > 5*time.Minute {
		statsCacheTTL = 5 * time.Minute
	}

	return Config{
		AppEnv:                 strings.ToLower(strings.TrimSpace(env.EnvString("APP_ENV", "development"))),
		ServiceName:            env.EnvString("SERVICE_NAME", "chat"),
		InstanceID:             instanceID,
		GRPCPort:               env.EnvString("GRPC_PORT", "50060"),
		HTTPPort:               env.EnvString("HTTP_PORT", "8090"),
		DatabaseURL:            env.EnvString("DATABASE_URL", "postgres://nexusmart:nexusmart_dev_password@localhost:5432/chat_db?sslmode=disable"),
		RedisAddr:              env.EnvString("REDIS_ADDR", "localhost:6379"),
		RedisPassword:          env.EnvString("REDIS_PASSWORD", ""),
		NATSURL:                env.EnvString("NATS_URL", ""),
		NATSStream:             env.EnvString("NATS_STREAM", jetstream.DefaultPrimaryStream),
		OutboxPollInterval:     env.EnvDuration("OUTBOX_POLL_INTERVAL", jetstream.DefaultOutboxPollInterval),
		UserJWTPublicJWKS:      env.EnvString("USER_JWT_PUBLIC_JWKS", ""),
		ServiceJWTPrivateKey:   env.EnvString("SERVICE_JWT_PRIVATE_KEY", ""),
		ServicePublicJWKS:      env.EnvString("SERVICE_PUBLIC_JWKS", ""),
		ChatWSTicketSecret:     env.EnvString("CHAT_WS_TICKET_SECRET", ""),
		AllowDevKeys:           auth.ParseAllowDevKeys(env.EnvString("ALLOW_DEV_KEYS", "")),
		UserGRPCAddr:           env.EnvString("USER_GRPC_ADDR", ""),
		ProductGRPCAddr:        env.EnvString("PRODUCT_GRPC_ADDR", ""),
		PromotionGRPCAddr:      env.EnvString("PROMOTION_GRPC_ADDR", ""),
		OrderGRPCAddr:          env.EnvString("ORDER_GRPC_ADDR", ""),
		AssistantGRPCAddr:      env.EnvString("ASSISTANT_GRPC_ADDR", ""),
		BannedKeywordsCacheTTL: bannedCacheTTL,
		ResponseStatsCacheTTL:  statsCacheTTL,
		SiteRootDomain:         env.EnvString("SITE_ROOT_DOMAIN", "nexusmart.localhost"),
		WSTicketTTL:            ticketTTL,
		WSAllowedOrigins:       splitCSV(env.EnvString("CHAT_WS_ALLOWED_ORIGINS", "")),
		ImageMaxBytes:          maxBytes,
		ImageValidateMode:      strings.ToLower(env.EnvString("CHAT_IMAGE_VALIDATE_MODE", "hybrid")),
		ImageAllowedHosts:      splitCSV(env.EnvString("CHAT_IMAGE_ALLOWED_HOSTS", "")),
		OTLPEndpoint:           env.EnvString("OTEL_EXPORTER_OTLP_ENDPOINT", ""),
		OTLPInsecure:           env.EnvBool("OTEL_EXPORTER_OTLP_INSECURE", true),
		LogLevel:               parseLogLevel(env.EnvString("LOG_LEVEL", "info")),
	}
}

// Validate enforces fail-fast production security & moderation configuration invariants.
func (c Config) Validate() error {
	if !strings.EqualFold(strings.TrimSpace(c.AppEnv), "production") {
		return nil
	}
	if c.AllowDevKeys {
		return errors.New("ALLOW_DEV_KEYS=true is forbidden when APP_ENV=production")
	}
	if strings.TrimSpace(c.ServiceJWTPrivateKey) == "" {
		return errors.New("SERVICE_JWT_PRIVATE_KEY is required when APP_ENV=production")
	}
	if strings.TrimSpace(c.ProductGRPCAddr) == "" {
		return errors.New("PRODUCT_GRPC_ADDR is required when APP_ENV=production")
	}
	return nil
}

func splitCSV(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if v := strings.TrimSpace(p); v != "" {
			out = append(out, v)
		}
	}
	return out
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
