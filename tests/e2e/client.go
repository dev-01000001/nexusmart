package e2e

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

// Client is a typed HTTP client for NexusMart Gateway REST endpoints and webhooks.
type Client struct {
	cfg  Config
	http *http.Client
}

// RawResponse captures raw HTTP status, headers, and body for precise error reporting.
type RawResponse struct {
	StatusCode int
	Headers    http.Header
	Body       []byte
}

// NewClient creates a new Gateway HTTP client.
func NewClient(cfg Config) *Client {
	return &Client{
		cfg: cfg,
		http: &http.Client{
			Timeout: cfg.HTTPTimeout,
		},
	}
}

func signEdDSAJWT(seedB64, kid string, claims map[string]any) string {
	trimmed := strings.TrimSpace(seedB64)
	if trimmed == "" {
		panic(fmt.Sprintf("e2e: missing Ed25519 private key seed for kid %q (export keys from .env / dev-keys.env)", kid))
	}
	seed, err := base64.RawURLEncoding.DecodeString(trimmed)
	if err != nil || len(seed) != ed25519.SeedSize {
		panic(fmt.Sprintf("e2e: invalid Ed25519 private key seed for kid %q: len=%d err=%v", kid, len(seed), err))
	}
	priv := ed25519.NewKeyFromSeed(seed)
	hdrBytes, _ := json.Marshal(map[string]string{
		"alg": "EdDSA",
		"typ": "JWT",
		"kid": kid,
	})
	claimsBytes, _ := json.Marshal(claims)
	unsigned := base64.RawURLEncoding.EncodeToString(hdrBytes) + "." + base64.RawURLEncoding.EncodeToString(claimsBytes)
	sig := ed25519.Sign(priv, []byte(unsigned))
	return unsigned + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func serviceKeyEnvVar(serviceName string) string {
	return strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(serviceName), "-", "_")) + "_JWT_PRIVATE_KEY"
}

// MintAccessToken signs a short-lived EdDSA user access token (same shape as pkg/common/auth).
func MintAccessToken(userPrivateKeySeed, userID, role string) string {
	kid := envOr("USER_JWT_KID", "user-dev-1")
	now := time.Now().Unix()
	return signEdDSAJWT(userPrivateKeySeed, kid, map[string]any{
		"sub": userID, "role": role, "iss": "nexusmart", "jti": uuid.NewString(), "iat": now, "exp": now + 300,
	})
}

// MintRolelessAccessToken signs an EdDSA user JWT with sub=userID and empty role.
func MintRolelessAccessToken(userPrivateKeySeed, userID string) string {
	kid := envOr("USER_JWT_KID", "user-dev-1")
	now := time.Now().Unix()
	return signEdDSAJWT(userPrivateKeySeed, kid, map[string]any{
		"sub": userID, "role": "", "iss": "nexusmart", "jti": uuid.NewString(), "iat": now, "exp": now + 120,
	})
}

// MintServiceToken signs a short-lived EdDSA internal service token using the service's own
// per-service Ed25519 private key from environment (e.g. ORDER_SERVICE_JWT_PRIVATE_KEY).
func MintServiceToken(serviceName string) string {
	envVar := serviceKeyEnvVar(serviceName)
	seedB64 := strings.TrimSpace(os.Getenv(envVar))
	if seedB64 == "" {
		panic(fmt.Sprintf("e2e: %s is required to sign EdDSA service token for %q", envVar, serviceName))
	}
	now := time.Now().Unix()
	return signEdDSAJWT(seedB64, serviceName, map[string]any{
		"sub":     serviceName,
		"role":    "admin",
		"service": serviceName,
		"iss":     "nexusmart",
		"jti":     uuid.NewString(),
		"iat":     now,
		"exp":     now + 300,
	})
}

// MintForgedServiceToken signs claims pretending to be claimedService using signerService's key
// (kid=signerService != service=claimedService) for negative security verification.
func MintForgedServiceToken(signerService, claimedService string) string {
	envVar := serviceKeyEnvVar(signerService)
	seedB64 := strings.TrimSpace(os.Getenv(envVar))
	if seedB64 == "" {
		panic(fmt.Sprintf("e2e: %s is required to sign forged service token test vector", envVar))
	}
	now := time.Now().Unix()
	return signEdDSAJWT(seedB64, signerService, map[string]any{
		"sub":     claimedService,
		"role":    "admin",
		"service": claimedService,
		"iss":     "nexusmart",
		"jti":     uuid.NewString(),
		"iat":     now,
		"exp":     now + 300,
	})
}

// MintForgedHS256Token signs an HS256 JWT exclusively for negative security tests asserting
// that HS256 / algorithm-confusion tokens are rejected by all services.
func MintForgedHS256Token(secret string, claims map[string]any) string {
	enc := base64.RawURLEncoding
	claimsBytes, _ := json.Marshal(claims)
	unsigned := enc.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + enc.EncodeToString(claimsBytes)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(unsigned))
	return unsigned + "." + enc.EncodeToString(mac.Sum(nil))
}

// MintWrongKeyEdDSAToken signs an EdDSA JWT using a fresh random Ed25519 key unknown to JWKS,
// exclusively for negative security tests asserting wrong-key rejection.
func MintWrongKeyEdDSAToken(kid string, claims map[string]any) string {
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		panic(fmt.Sprintf("e2e: generate random ed25519 key: %v", err))
	}
	return signEdDSAJWT(base64.RawURLEncoding.EncodeToString(priv.Seed()), kid, claims)
}

// MintAlgNoneToken creates an unsigned alg=none JWT for negative security tests.
func MintAlgNoneToken(claims map[string]any) string {
	enc := base64.RawURLEncoding
	claimsBytes, _ := json.Marshal(claims)
	return enc.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`)) + "." + enc.EncodeToString(claimsBytes) + "."
}

// ComputeHMACSHA256 computes lowercase hex HMAC-SHA256(secret, payload).
func ComputeHMACSHA256(secret string, payload []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(payload)
	return hex.EncodeToString(mac.Sum(nil))
}

// DoJSON sends a JSON HTTP request to Gateway and returns the raw response.
func (c *Client) DoJSON(
	ctx context.Context,
	method string,
	path string,
	token string,
	extraHeaders map[string]string,
	reqBody any,
) (*RawResponse, error) {
	return c.DoAbsolute(ctx, method, c.cfg.GatewayURL+path, token, extraHeaders, reqBody)
}

// DoJSONNoRetry sends a JSON HTTP request to Gateway without retrying on HTTP 429.
// Use in rate-limit tests that explicitly assert HTTP 429 responses.
func (c *Client) DoJSONNoRetry(
	ctx context.Context,
	method string,
	path string,
	token string,
	extraHeaders map[string]string,
	reqBody any,
) (*RawResponse, error) {
	return c.doAbsolute(ctx, method, c.cfg.GatewayURL+path, token, extraHeaders, reqBody, false)
}

const (
	rateLimitDefaultRetryAfter = 5 * time.Second
	rateLimitMaxWait           = 150 * time.Second
)

func parseRetryAfter(headerVal string) time.Duration {
	v := strings.TrimSpace(headerVal)
	if v == "" {
		return rateLimitDefaultRetryAfter
	}
	if sec, err := strconv.Atoi(v); err == nil {
		if sec > 0 {
			return time.Duration(sec) * time.Second
		}
		return rateLimitDefaultRetryAfter
	}
	if t, err := http.ParseTime(v); err == nil {
		if d := time.Until(t); d > 0 {
			return d
		}
	}
	return rateLimitDefaultRetryAfter
}

// DoAbsolute sends an HTTP request to any full URL and returns the raw response.
// On HTTP 429 with a Retry-After header (gateway rate limiter), it waits per Retry-After
// and retries up to 150s total wait. HTTP 429 without Retry-After (business RESOURCE_EXHAUSTED
// such as sold-out flash sales) is returned immediately without sleeping.
func (c *Client) DoAbsolute(
	ctx context.Context,
	method string,
	fullURL string,
	token string,
	extraHeaders map[string]string,
	reqBody any,
) (*RawResponse, error) {
	return c.doAbsolute(ctx, method, fullURL, token, extraHeaders, reqBody, true)
}

// DoAbsoluteNoRetry sends an HTTP request to any full URL without retrying on HTTP 429.
func (c *Client) DoAbsoluteNoRetry(
	ctx context.Context,
	method string,
	fullURL string,
	token string,
	extraHeaders map[string]string,
	reqBody any,
) (*RawResponse, error) {
	return c.doAbsolute(ctx, method, fullURL, token, extraHeaders, reqBody, false)
}

func (c *Client) doAbsolute(
	ctx context.Context,
	method string,
	fullURL string,
	token string,
	extraHeaders map[string]string,
	reqBody any,
	retryOn429 bool,
) (*RawResponse, error) {
	var bodyBytes []byte
	hasBody := reqBody != nil
	if hasBody {
		switch v := reqBody.(type) {
		case []byte:
			bodyBytes = v
		case string:
			bodyBytes = []byte(v)
		default:
			encoded, err := json.Marshal(reqBody)
			if err != nil {
				return nil, fmt.Errorf("marshal request body: %w", err)
			}
			bodyBytes = encoded
		}
	}

	var totalWaited time.Duration
	for {
		var bodyReader io.Reader
		if hasBody {
			bodyReader = bytes.NewReader(bodyBytes)
		}

		req, err := http.NewRequestWithContext(ctx, method, fullURL, bodyReader)
		if err != nil {
			return nil, fmt.Errorf("create request %s %s: %w", method, fullURL, err)
		}
		if hasBody {
			req.Header.Set("Content-Type", "application/json")
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		for k, v := range extraHeaders {
			req.Header.Set(k, v)
		}

		resp, err := c.http.Do(req)
		if err != nil {
			return nil, fmt.Errorf("execute %s %s: %w", method, fullURL, err)
		}

		rawBytes, readErr := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if readErr != nil {
			return nil, fmt.Errorf("read response %s %s: %w", method, fullURL, readErr)
		}

		rawResp := &RawResponse{
			StatusCode: resp.StatusCode,
			Headers:    resp.Header.Clone(),
			Body:       rawBytes,
		}
		if !retryOn429 || resp.StatusCode != http.StatusTooManyRequests {
			return rawResp, nil
		}
		retryAfterHeader := strings.TrimSpace(resp.Header.Get("Retry-After"))
		if retryAfterHeader == "" {
			return rawResp, nil
		}

		wait := parseRetryAfter(retryAfterHeader) + 250*time.Millisecond
		if totalWaited+wait > rateLimitMaxWait {
			return rawResp, nil
		}
		totalWaited += wait
		log.Printf("[429] %s %s rate limited; waiting %s before retry (total %s/%s)",
			method, req.URL.Path, wait.Round(time.Millisecond), totalWaited.Round(time.Millisecond), rateLimitMaxWait)

		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, fmt.Errorf("wait retry-after %s %s: %w", method, req.URL.Path, ctx.Err())
		case <-timer.C:
		}
	}
}

// DecodeJSON unmarshals a RawResponse body into dst with rich error context.
func DecodeJSON(resp *RawResponse, dst any) error {
	if dst == nil {
		return nil
	}
	if err := json.Unmarshal(resp.Body, dst); err != nil {
		return fmt.Errorf("decode JSON (HTTP %d): %w; body=%s", resp.StatusCode, err, string(resp.Body))
	}
	return nil
}

// PostSignedWebhook sends a raw JSON webhook with X-Signature (timestamp-bound HMAC-SHA256 over "{ts}.{rawBody}") and X-Timestamp headers.
func (c *Client) PostSignedWebhook(
	ctx context.Context,
	path string,
	payload any,
	secret string,
	timestamp time.Time,
	overrideSig string,
) (*RawResponse, error) {
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal webhook payload: %w", err)
	}

	tsStr := ""
	if !timestamp.IsZero() {
		tsStr = strconv.FormatInt(timestamp.Unix(), 10)
	}

	sig := overrideSig
	if sig == "" && secret != "" {
		if tsStr != "" {
			signedPayload := make([]byte, 0, len(tsStr)+1+len(rawBody))
			signedPayload = append(signedPayload, tsStr...)
			signedPayload = append(signedPayload, '.')
			signedPayload = append(signedPayload, rawBody...)
			sig = ComputeHMACSHA256(secret, signedPayload)
		} else {
			sig = ComputeHMACSHA256(secret, rawBody)
		}
	}

	headers := map[string]string{}
	if sig != "" {
		headers["X-Signature"] = sig
	}
	if tsStr != "" {
		headers["X-Timestamp"] = tsStr
	}

	return c.DoJSON(ctx, http.MethodPost, path, "", headers, rawBody)
}
