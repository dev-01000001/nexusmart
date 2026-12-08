package main

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/chat/internal/config"
	"github.com/nexusmart/core/services/chat/internal/productclient"
)

func generateTestServiceKeyAndJWKS(t *testing.T, kid string) (seedB64, jwksJSON string) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatalf("ed25519.GenerateKey: %v", err)
	}
	seedB64 = base64.RawURLEncoding.EncodeToString(priv.Seed())
	raw, err := json.Marshal(map[string]any{
		"keys": []map[string]string{
			{
				"kty": "OKP",
				"crv": "Ed25519",
				"kid": kid,
				"x":   base64.RawURLEncoding.EncodeToString(pub),
			},
		},
	})
	if err != nil {
		t.Fatalf("marshal jwks: %v", err)
	}
	return seedB64, string(raw)
}

func TestInitServiceAuthAndBannedKeywordChecker(t *testing.T) {
	seed, jwks := generateTestServiceKeyAndJWKS(t, productclient.InternalServiceName)

	t.Run("development allows missing key and product addr with warn log", func(t *testing.T) {
		var buf bytes.Buffer
		log := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelWarn}))

		svcMgr, checker, closeFn, err := initServiceAuthAndBannedKeywordChecker(config.Config{
			AppEnv:            "development",
			ServiceName:       "chat",
			ServicePublicJWKS: jwks,
		}, nil, log)
		if err != nil {
			t.Fatalf("dev missing key/addr should not fail startup: %v", err)
		}
		if svcMgr == nil {
			t.Fatal("expected non-nil service verifier")
		}
		if checker != nil || closeFn != nil {
			t.Fatalf("expected moderation disabled when key/addr missing: checker=%v hasCloseFn=%v", checker != nil, closeFn != nil)
		}
		if !strings.Contains(buf.String(), "banned keyword moderation disabled") {
			t.Fatalf("expected warning log when moderation disabled, got %s", buf.String())
		}
	})

	t.Run("production fails fast when SERVICE_JWT_PRIVATE_KEY is missing", func(t *testing.T) {
		_, _, _, err := initServiceAuthAndBannedKeywordChecker(config.Config{
			AppEnv:            "production",
			ServiceName:       "chat",
			ServicePublicJWKS: jwks,
			ProductGRPCAddr:   "product:50052",
		}, nil, slog.Default())
		if err == nil || !strings.Contains(err.Error(), "SERVICE_JWT_PRIVATE_KEY") {
			t.Fatalf("expected SERVICE_JWT_PRIVATE_KEY startup error in production, got %v", err)
		}
	})

	t.Run("production fails fast when PRODUCT_GRPC_ADDR is missing", func(t *testing.T) {
		_, _, _, err := initServiceAuthAndBannedKeywordChecker(config.Config{
			AppEnv:               "production",
			ServiceName:          "chat",
			ServiceJWTPrivateKey: seed,
			ServicePublicJWKS:    jwks,
		}, nil, slog.Default())
		if err == nil || !strings.Contains(err.Error(), "PRODUCT_GRPC_ADDR") {
			t.Fatalf("expected PRODUCT_GRPC_ADDR startup error in production, got %v", err)
		}
	})

	t.Run("production succeeds when key and product addr are configured", func(t *testing.T) {
		svcMgr, checker, closeFn, err := initServiceAuthAndBannedKeywordChecker(config.Config{
			AppEnv:                 "production",
			ServiceName:            "chat",
			ServiceJWTPrivateKey:   seed,
			ServicePublicJWKS:      jwks,
			ProductGRPCAddr:        "127.0.0.1:50052",
			BannedKeywordsCacheTTL: 5 * time.Minute,
		}, nil, slog.Default())
		if err != nil {
			t.Fatalf("production with valid key and addr failed: %v", err)
		}
		if closeFn != nil {
			t.Cleanup(func() { _ = closeFn() })
		}
		if svcMgr == nil || checker == nil {
			t.Fatalf("expected svcMgr and bannedChecker enabled: svcMgr=%v checker=%v", svcMgr, checker)
		}
		tok, err := svcMgr.SignServiceToken(productclient.InternalServiceName)
		if err != nil || tok == "" {
			t.Fatalf("SignServiceToken failed: tok=%q err=%v", tok, err)
		}
		claims, err := svcMgr.VerifyServiceToken(tok)
		if err != nil || claims.Service != productclient.InternalServiceName {
			t.Fatalf("VerifyServiceToken failed: claims=%+v err=%v", claims, err)
		}
	})
}
