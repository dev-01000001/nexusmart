package config

import (
	"fmt"
	"strings"
	"time"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
	"github.com/nexusmart/core/pkg/common/secretbox"
)

const devBootstrapAdminPassword = "AdminDevPassword123!"

// Config holds runtime configuration for the user service.
type Config struct {
	ServiceName             string
	AppEnv                  string
	GRPCPort                string
	HTTPPort                string
	DatabaseURL             string
	RedisAddr               string
	RedisPassword           string
	NATSURL                 string
	NATSStream              string
	UserJWTPrivateKey       string
	UserJWTKID              string
	UserJWTPublicJWKS       string
	ServicePublicJWKS       string
	ServiceJWTPrivateKey    string
	AllowDevKeys            bool
	JWTAccessTTL            time.Duration
	RefreshTokenTTL         time.Duration
	OTPTTL                  time.Duration
	OTPMaxResends           int
	LoginMaxFailedAttempts  int
	LoginLockoutDuration    time.Duration
	BankPayoutLockDuration  time.Duration
	BankAccountKey          string
	PhoneOTPTTL             time.Duration
	PhoneOTPCooldown        time.Duration
	PhoneOTPMaxPerHour      int
	AdminBootstrapEmail     string
	AdminBootstrapPassword  string
	ShippingGRPCAddr        string
	ProductGRPCAddr         string
	SiteRootDomain          string
	CFMode                  string
	CFAPIToken              string
	CFZoneID                string
	CFOriginHost            string
	CFCNAMETarget           string
	CFPollInterval          time.Duration
	GoogleOAuthClientID     string
	GoogleOAuthClientSecret string
	GoogleOAuthTokenURL     string
	GoogleOAuthJWKSURL      string
	GoogleOAuthIssuer       string
	FacebookAppID           string
	FacebookAppSecret       string
	FacebookGraphURL        string
	OTLPEndpoint            string
	OTLPInsecure            bool
	LogLevel                string
}

// Load reads configuration from environment variables with dev/sandbox defaults.
func Load() Config {
	rootDomain := strings.Trim(strings.ToLower(strings.TrimSpace(env.EnvString("SITE_ROOT_DOMAIN", "nexusmart.localhost"))), ".")
	if rootDomain == "" {
		rootDomain = "nexusmart.localhost"
	}
	cfMode := strings.ToLower(strings.TrimSpace(env.EnvString("CF_MODE", "mock")))
	if cfMode == "" {
		cfMode = "mock"
	}
	cfPollInterval := env.EnvDuration("CF_POLL_INTERVAL", 5*time.Minute)
	if cfPollInterval <= 0 {
		cfPollInterval = 5 * time.Minute
	}
	allowDevKeys := auth.ParseAllowDevKeys(env.EnvString("ALLOW_DEV_KEYS", ""))
	defaultBootstrapEmail := ""
	defaultBootstrapPassword := ""
	if allowDevKeys {
		defaultBootstrapEmail = "admin@nexusmart.local"
		defaultBootstrapPassword = devBootstrapAdminPassword
	}
	appEnv := strings.ToLower(strings.TrimSpace(env.EnvString("APP_ENV", "development")))
	if appEnv == "" {
		appEnv = "development"
	}
	return Config{
		ServiceName:             env.EnvString("SERVICE_NAME", "user"),
		AppEnv:                  appEnv,
		GRPCPort:                env.EnvString("GRPC_PORT", "50051"),
		HTTPPort:                env.EnvString("HTTP_PORT", "8081"),
		DatabaseURL:             env.EnvString("DATABASE_URL", "postgres://nexusmart:nexusmart_dev_password@localhost:5432/user_db?sslmode=disable"),
		RedisAddr:               env.EnvString("REDIS_ADDR", "localhost:6379"),
		RedisPassword:           env.EnvString("REDIS_PASSWORD", ""),
		NATSURL:                 env.EnvString("NATS_URL", "nats://localhost:4222"),
		NATSStream:              env.EnvString("NATS_STREAM", "NEXUSMART"),
		UserJWTPrivateKey:       env.EnvString("USER_JWT_PRIVATE_KEY", ""),
		UserJWTKID:              env.EnvString("USER_JWT_KID", ""),
		UserJWTPublicJWKS:       env.EnvString("USER_JWT_PUBLIC_JWKS", ""),
		ServicePublicJWKS:       env.EnvString("SERVICE_PUBLIC_JWKS", ""),
		ServiceJWTPrivateKey:    env.EnvString("SERVICE_JWT_PRIVATE_KEY", ""),
		AllowDevKeys:            allowDevKeys,
		JWTAccessTTL:            env.EnvDuration("JWT_ACCESS_TTL", 15*time.Minute),
		RefreshTokenTTL:         env.EnvDuration("REFRESH_TOKEN_TTL", 168*time.Hour),
		OTPTTL:                  env.EnvDuration("OTP_TTL", 10*time.Minute),
		OTPMaxResends:           env.EnvInt("OTP_MAX_RESENDS", 3),
		LoginMaxFailedAttempts:  env.EnvInt("LOGIN_MAX_FAILED_ATTEMPTS", 5),
		LoginLockoutDuration:    env.EnvDuration("LOGIN_LOCKOUT_DURATION", 15*time.Minute),
		BankPayoutLockDuration:  time.Duration(env.EnvInt("USER_BANK_PAYOUT_LOCK_HOURS", 24)) * time.Hour,
		BankAccountKey:          env.EnvString("BANK_ACCOUNT_KEY", ""),
		PhoneOTPTTL:             time.Duration(env.EnvInt("USER_PHONE_OTP_TTL_SECONDS", 300)) * time.Second,
		PhoneOTPCooldown:        time.Duration(env.EnvInt("USER_PHONE_OTP_COOLDOWN_SECONDS", 60)) * time.Second,
		PhoneOTPMaxPerHour:      env.EnvInt("USER_PHONE_OTP_MAX_PER_HOUR", 5),
		AdminBootstrapEmail:     env.EnvString("ADMIN_BOOTSTRAP_EMAIL", defaultBootstrapEmail),
		AdminBootstrapPassword:  env.EnvString("ADMIN_BOOTSTRAP_PASSWORD", defaultBootstrapPassword),
		ShippingGRPCAddr:        env.EnvString("SHIPPING_GRPC_ADDR", "localhost:50057"),
		ProductGRPCAddr:         env.EnvString("PRODUCT_GRPC_ADDR", "localhost:50052"),
		SiteRootDomain:          rootDomain,
		CFMode:                  cfMode,
		CFAPIToken:              env.EnvString("CF_API_TOKEN", ""),
		CFZoneID:                env.EnvString("CF_ZONE_ID", ""),
		CFOriginHost:            env.EnvString("CF_ORIGIN_HOST", "origin."+rootDomain),
		CFCNAMETarget:           env.EnvString("CF_CNAME_TARGET", "shops."+rootDomain),
		CFPollInterval:          cfPollInterval,
		GoogleOAuthClientID:     strings.TrimSpace(env.EnvString("GOOGLE_OAUTH_CLIENT_ID", "")),
		GoogleOAuthClientSecret: strings.TrimSpace(env.EnvString("GOOGLE_OAUTH_CLIENT_SECRET", "")),
		GoogleOAuthTokenURL:     strings.TrimSpace(env.EnvString("GOOGLE_OAUTH_TOKEN_URL", "https://oauth2.googleapis.com/token")),
		GoogleOAuthJWKSURL:      strings.TrimSpace(env.EnvString("GOOGLE_OAUTH_JWKS_URL", "https://www.googleapis.com/oauth2/v3/certs")),
		GoogleOAuthIssuer:       strings.TrimSpace(env.EnvString("GOOGLE_OAUTH_ISSUER", "https://accounts.google.com")),
		FacebookAppID:           strings.TrimSpace(env.EnvString("FACEBOOK_APP_ID", "")),
		FacebookAppSecret:       strings.TrimSpace(env.EnvString("FACEBOOK_APP_SECRET", "")),
		FacebookGraphURL:        strings.TrimSpace(env.EnvString("FACEBOOK_GRAPH_URL", "")),
		OTLPEndpoint:            env.EnvString("OTEL_EXPORTER_OTLP_ENDPOINT", ""),
		OTLPInsecure:            env.EnvBool("OTEL_EXPORTER_OTLP_INSECURE", true),
		LogLevel:                env.EnvString("LOG_LEVEL", "info"),
	}
}

// Validate enforces fail-closed security invariants before user-service starts.
func (c Config) Validate() error {
	isProd := strings.EqualFold(strings.TrimSpace(c.AppEnv), "production")
	if isProd && c.AllowDevKeys {
		return fmt.Errorf("ALLOW_DEV_KEYS=true is forbidden when APP_ENV=production")
	}
	if (!c.AllowDevKeys || isProd) && strings.TrimSpace(c.AdminBootstrapPassword) == devBootstrapAdminPassword {
		return fmt.Errorf("ADMIN_BOOTSTRAP_PASSWORD must not use the repository dev default when ALLOW_DEV_KEYS=false or APP_ENV=production")
	}
	if isProd || strings.TrimSpace(c.BankAccountKey) != "" {
		if err := secretbox.ValidateKeyForEnv(c.BankAccountKey, isProd); err != nil {
			return fmt.Errorf("BANK_ACCOUNT_KEY invalid: %w", err)
		}
	}
	return nil
}
