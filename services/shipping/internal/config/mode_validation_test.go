package config

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"
)

func TestConfigValidate_CarrierModeAllowlist(t *testing.T) {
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

	prodRejectCases := []struct {
		name     string
		mutate   func(c *Config)
		wantPart string
	}{
		{
			name:     "GHNMode live rejected in production",
			mutate:   func(c *Config) { c.GHNMode = "live" },
			wantPart: "GHN_MODE",
		},
		{
			name:     "GHNMode production rejected in production",
			mutate:   func(c *Config) { c.GHNMode = "production" },
			wantPart: "GHN_MODE",
		},
		{
			name:     "GHNMode empty rejected in production",
			mutate:   func(c *Config) { c.GHNMode = "" },
			wantPart: "GHN_MODE",
		},
		{
			name:     "GHTKMode live rejected in production",
			mutate:   func(c *Config) { c.GHTKMode = "live" },
			wantPart: "GHTK_MODE",
		},
		{
			name:     "GHTKMode production rejected in production",
			mutate:   func(c *Config) { c.GHTKMode = "production" },
			wantPart: "GHTK_MODE",
		},
		{
			name:     "GHTKMode empty rejected in production",
			mutate:   func(c *Config) { c.GHTKMode = "" },
			wantPart: "GHTK_MODE",
		},
	}

	for _, tc := range prodRejectCases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := validProd()
			tc.mutate(&cfg)
			err := cfg.Validate()
			if err == nil {
				t.Fatalf("expected error containing %q, got nil", tc.wantPart)
			}
			if !strings.Contains(err.Error(), tc.wantPart) {
				t.Fatalf("error = %q, want substring %q", err.Error(), tc.wantPart)
			}
		})
	}

	t.Run("development allows empty or mock or sandbox and rejects unknown mode", func(t *testing.T) {
		for _, mode := range []string{"", "mock", "sandbox", "SANDBOX"} {
			cfg := Config{AppEnv: "development", GHNMode: mode, GHTKMode: mode}
			if err := cfg.Validate(); err != nil {
				t.Fatalf("development Validate() with mode=%q failed: %v", mode, err)
			}
		}

		badGHN := Config{AppEnv: "development", GHNMode: "live", GHTKMode: "mock"}
		if err := badGHN.Validate(); err == nil || !strings.Contains(err.Error(), "GHN_MODE") {
			t.Fatalf("expected GHN_MODE error in development for live mode, got %v", err)
		}

		badGHTK := Config{AppEnv: "development", GHNMode: "mock", GHTKMode: "prod"}
		if err := badGHTK.Validate(); err == nil || !strings.Contains(err.Error(), "GHTK_MODE") {
			t.Fatalf("expected GHTK_MODE error in development for prod mode, got %v", err)
		}
	})
}
