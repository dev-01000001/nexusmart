package config

import "testing"

func TestLoadGoogleOAuthConfigDefaultsAndOverrides(t *testing.T) {
	t.Setenv("GOOGLE_OAUTH_CLIENT_ID", "")
	t.Setenv("GOOGLE_OAUTH_CLIENT_SECRET", "")
	t.Setenv("GOOGLE_OAUTH_TOKEN_URL", "")
	t.Setenv("GOOGLE_OAUTH_JWKS_URL", "")
	t.Setenv("GOOGLE_OAUTH_ISSUER", "")

	cfg := Load()
	if cfg.GoogleOAuthClientID != "" || cfg.GoogleOAuthClientSecret != "" {
		t.Fatalf("expected empty OAuth credentials by default, got id=%q secretLen=%d", cfg.GoogleOAuthClientID, len(cfg.GoogleOAuthClientSecret))
	}
	if cfg.GoogleOAuthTokenURL != "https://oauth2.googleapis.com/token" {
		t.Fatalf("default GoogleOAuthTokenURL = %q", cfg.GoogleOAuthTokenURL)
	}
	if cfg.GoogleOAuthJWKSURL != "https://www.googleapis.com/oauth2/v3/certs" {
		t.Fatalf("default GoogleOAuthJWKSURL = %q", cfg.GoogleOAuthJWKSURL)
	}
	if cfg.GoogleOAuthIssuer != "https://accounts.google.com" {
		t.Fatalf("default GoogleOAuthIssuer = %q", cfg.GoogleOAuthIssuer)
	}

	t.Setenv("GOOGLE_OAUTH_CLIENT_ID", "test-client-id")
	t.Setenv("GOOGLE_OAUTH_CLIENT_SECRET", "test-client-secret")
	t.Setenv("GOOGLE_OAUTH_TOKEN_URL", "http://127.0.0.1:9999/token")
	t.Setenv("GOOGLE_OAUTH_JWKS_URL", "http://127.0.0.1:9999/jwks")
	t.Setenv("GOOGLE_OAUTH_ISSUER", "http://127.0.0.1:9999")

	cfg2 := Load()
	if cfg2.GoogleOAuthClientID != "test-client-id" ||
		cfg2.GoogleOAuthClientSecret != "test-client-secret" ||
		cfg2.GoogleOAuthTokenURL != "http://127.0.0.1:9999/token" ||
		cfg2.GoogleOAuthJWKSURL != "http://127.0.0.1:9999/jwks" ||
		cfg2.GoogleOAuthIssuer != "http://127.0.0.1:9999" {
		t.Fatalf("unexpected overridden Google OAuth config: %+v", cfg2)
	}
}
