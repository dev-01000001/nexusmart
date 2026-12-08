package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"testing"
)

func genTestJWKS(t *testing.T, kid string) (seedB64, jwksJSON string) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	seedB64 = base64.RawURLEncoding.EncodeToString(priv.Seed())
	raw, err := json.Marshal(map[string]any{
		"keys": []map[string]any{{
			"kty": "OKP",
			"crv": "Ed25519",
			"alg": "EdDSA",
			"use": "sig",
			"kid": kid,
			"x":   base64.RawURLEncoding.EncodeToString(pub),
		}},
	})
	if err != nil {
		t.Fatalf("marshal jwks: %v", err)
	}
	return seedB64, string(raw)
}

func TestRunRequiresServiceJWTPrivateKey(t *testing.T) {
	_, userJWKS := genTestJWKS(t, "user-main-test")
	svcSeed, svcJWKS := genTestJWKS(t, "product-service")
	discardLog := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("missing SERVICE_JWT_PRIVATE_KEY fails closed before postgres", func(t *testing.T) {
		t.Setenv("DATABASE_URL", "://invalid-dsn-stops-immediately")
		t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "")
		t.Setenv("USER_JWT_PUBLIC_JWKS", userJWKS)
		t.Setenv("SERVICE_PUBLIC_JWKS", svcJWKS)
		t.Setenv("SERVICE_JWT_PRIVATE_KEY", "")
		t.Setenv("ALLOW_DEV_KEYS", "false")

		err := run("product", discardLog)
		if err == nil || !strings.Contains(err.Error(), "init service JWT manager") {
			t.Fatalf("expected startup failure in init service JWT manager when SERVICE_JWT_PRIVATE_KEY is missing, got %v", err)
		}
	})

	t.Run("valid SERVICE_JWT_PRIVATE_KEY passes auth init and reaches postgres", func(t *testing.T) {
		t.Setenv("DATABASE_URL", "://invalid-dsn-stops-immediately")
		t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "")
		t.Setenv("USER_JWT_PUBLIC_JWKS", userJWKS)
		t.Setenv("SERVICE_PUBLIC_JWKS", svcJWKS)
		t.Setenv("SERVICE_JWT_PRIVATE_KEY", svcSeed)
		t.Setenv("ALLOW_DEV_KEYS", "false")

		err := run("product", discardLog)
		if err == nil || !strings.Contains(err.Error(), "connect postgres") {
			t.Fatalf("expected auth init to succeed and reach connect postgres, got %v", err)
		}
	})
}
