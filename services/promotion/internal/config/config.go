package config

import (
	"log/slog"
	"strings"
	"time"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
)

// Config holds runtime configuration for the promotion service.
type Config struct {
	ServiceName                  string
	GRPCPort                     string
	HTTPPort                     string
	DatabaseURL                  string
	RedisAddr                    string
	RedisPass                    string
	NATSURL                      string
	NATSStream                   string
	ProductGRPCAddr              string
	OrderGRPCAddr                string
	UserGRPCAddr                 string
	GRPCCallTimeout              time.Duration
	FlashSaleSweepInterval       time.Duration
	FlashSaleAdmitPerSecond      int
	FlashSaleQueueMaxSize        int
	FlashSaleAdmissionTTLSeconds int
	CheckoutQueueAdmitPerSecond  int
	ShopDiscountSweepInterval    time.Duration
	VoucherExpiryNoticeHours     int
	VoucherExpiryScanInterval    time.Duration
	RedisReconcileInterval       time.Duration
	UserJWTPublicJWKS            string
	ServiceJWTPrivateKey         string
	ServicePublicJWKS            string
	AllowDevKeys                 bool
	OTLPEndpoint                 string
	OTLPInsecure                 bool
	LogLevel                     slog.Level
}

// Load reads service configuration from environment variables with local dev defaults.
func Load() Config {
	noticeHours := env.EnvInt("PROMOTION_VOUCHER_EXPIRY_NOTICE_HOURS", 24)
	if noticeHours <= 0 {
		noticeHours = 24
	}
	scanInterval := env.EnvDuration("PROMOTION_VOUCHER_EXPIRY_SCAN_INTERVAL", time.Minute)
	if scanInterval <= 0 {
		scanInterval = time.Minute
	}
	reconcileInterval := env.EnvDuration("PROMOTION_REDIS_RECONCILE_INTERVAL", 5*time.Second)
	if reconcileInterval <= 0 {
		reconcileInterval = 5 * time.Second
	}
	admitPerSec := env.EnvInt("FLASH_SALE_ADMIT_PER_SECOND", 50)
	if admitPerSec <= 0 {
		admitPerSec = 50
	}
	queueMaxSize := env.EnvInt("FLASH_SALE_QUEUE_MAX_SIZE", 10000)
	if queueMaxSize <= 0 {
		queueMaxSize = 10000
	}
	admitTTLSec := env.EnvInt("FLASH_SALE_ADMISSION_TTL_SECONDS", 120)
	if admitTTLSec <= 0 {
		admitTTLSec = 120
	}
	if admitTTLSec > 120 {
		admitTTLSec = 120
	}
	shopDiscountSweepInterval := env.EnvDuration("SHOP_DISCOUNT_SWEEP_INTERVAL", 5*time.Second)
	if shopDiscountSweepInterval <= 0 {
		shopDiscountSweepInterval = 5 * time.Second
	}
	return Config{
		ServiceName:                  env.EnvString("SERVICE_NAME", "promotion"),
		GRPCPort:                     env.EnvString("GRPC_PORT", "50054"),
		HTTPPort:                     env.EnvString("HTTP_PORT", "8084"),
		DatabaseURL:                  env.EnvString("DATABASE_URL", "postgres://nexusmart:nexusmart_dev_password@localhost:5432/promotion_db?sslmode=disable"),
		RedisAddr:                    env.EnvString("REDIS_ADDR", "localhost:6379"),
		RedisPass:                    env.EnvString("REDIS_PASSWORD", ""),
		NATSURL:                      env.EnvString("NATS_URL", "nats://localhost:4222"),
		NATSStream:                   env.EnvString("NATS_STREAM", "NEXUSMART"),
		ProductGRPCAddr:              env.EnvString("PRODUCT_GRPC_ADDR", "localhost:50052"),
		OrderGRPCAddr:                env.EnvString("ORDER_GRPC_ADDR", "localhost:50055"),
		UserGRPCAddr:                 env.EnvString("USER_GRPC_ADDR", "localhost:50051"),
		GRPCCallTimeout:              env.EnvDuration("PROMOTION_GRPC_TIMEOUT", 5*time.Second),
		FlashSaleSweepInterval:       env.EnvDuration("FLASH_SALE_SWEEP_INTERVAL", 2*time.Second),
		FlashSaleAdmitPerSecond:      admitPerSec,
		FlashSaleQueueMaxSize:        queueMaxSize,
		FlashSaleAdmissionTTLSeconds: admitTTLSec,
		CheckoutQueueAdmitPerSecond:  env.EnvInt("CHECKOUT_QUEUE_ADMIT_PER_SECOND", 20),
		ShopDiscountSweepInterval:    shopDiscountSweepInterval,
		VoucherExpiryNoticeHours:     noticeHours,
		VoucherExpiryScanInterval:    scanInterval,
		RedisReconcileInterval:       reconcileInterval,
		UserJWTPublicJWKS:            env.EnvString("USER_JWT_PUBLIC_JWKS", ""),
		ServiceJWTPrivateKey:         env.EnvString("SERVICE_JWT_PRIVATE_KEY", ""),
		ServicePublicJWKS:            env.EnvString("SERVICE_PUBLIC_JWKS", ""),
		AllowDevKeys:                 auth.ParseAllowDevKeys(env.EnvString("ALLOW_DEV_KEYS", "")),
		OTLPEndpoint:                 env.EnvString("OTEL_EXPORTER_OTLP_ENDPOINT", ""),
		OTLPInsecure:                 env.EnvBool("OTEL_EXPORTER_OTLP_INSECURE", true),
		LogLevel:                     parseLogLevel(env.EnvString("LOG_LEVEL", "info")),
	}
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
