package service

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/security"
	"github.com/nexusmart/core/services/user/internal/site"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	oauthProviderGoogle = "google"

	defaultGoogleOAuthTokenURL = "https://oauth2.googleapis.com/token"
	defaultGoogleOAuthJWKSURL  = "https://www.googleapis.com/oauth2/v3/certs"
	defaultGoogleOAuthIssuer   = "https://accounts.google.com"

	defaultOAuthAttemptTimeout = 5 * time.Second
	defaultOAuthMaxRetries     = 2
	defaultOAuthBaseBackoff    = 100 * time.Millisecond
	defaultOAuthMaxBackoff     = 2 * time.Second
	defaultOAuthCBMaxFailures  = 3
	defaultOAuthCBOpenTimeout  = 30 * time.Second
	defaultOAuthJWKSMinTTL     = time.Minute
	defaultOAuthJWKSMaxTTL     = time.Hour
	defaultOAuthJWKSDefaultTTL = 15 * time.Minute
	defaultOAuthJWKSMinRefresh = 10 * time.Second
	maxOAuthResponseBytes      = 1 << 20 // 1 MiB

	loginHandoffTTL = 60 * time.Second

	errMsgOAuthDisabled        = "OAUTH_DISABLED: Đăng nhập bằng Google hiện chưa được kích hoạt. Vui lòng dùng email và mật khẩu."
	errMsgOAuthEmailUnverified = "OAUTH_EMAIL_UNVERIFIED: Email Google chưa được xác minh. Vui lòng xác minh email Google trước khi đăng nhập."
	errMsgAccountLockedB11     = "ACCOUNT_LOCKED: Tài khoản đang bị khóa. Vui lòng liên hệ bộ phận hỗ trợ."
	errMsgHandoffInvalid       = "HANDOFF_INVALID: Liên kết đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại."
)

var (
	errOAuthDisabled        = errors.New("google oauth disabled")
	errOAuthEmailUnverified = errors.New("google oauth email unverified")
	errOAuthInvalidGrant    = errors.New("google oauth invalid grant")
	errOAuthInvalidToken    = errors.New("google oauth invalid id token")
	errOAuthUpstream        = errors.New("google oauth upstream unavailable")
	errOAuthCircuitOpen     = errors.New("google oauth circuit open")
)

// GoogleOAuthConfig configures the Google OAuth 2.0 + OIDC verifier.
// When ClientID or ClientSecret is empty, Google login stays disabled (OAUTH_DISABLED).
type GoogleOAuthConfig struct {
	ClientID       string
	ClientSecret   string
	TokenURL       string
	JWKSURL        string
	Issuer         string
	AttemptTimeout time.Duration
	MaxRetries     int
	BaseBackoff    time.Duration
	CBMaxFailures  int
	CBOpenTimeout  time.Duration
	HTTPClient     *http.Client
	Now            func() time.Time
}

// GoogleIdentity contains verified OIDC claims returned after exchanging a Google auth code.
type GoogleIdentity struct {
	Sub           string
	Email         string
	EmailVerified bool
	Name          string
	Picture       string
}

type cbState int

const (
	cbClosed cbState = iota
	cbOpen
	cbHalfOpen
)

// oauthCircuitBreaker is a minimal 3-state breaker for outbound Google OAuth HTTP calls.
type oauthCircuitBreaker struct {
	mu               sync.Mutex
	state            cbState
	failures         int
	openedAt         time.Time
	halfOpenInFlight bool
	maxFailures      int
	openTimeout      time.Duration
}

func newOAuthCircuitBreaker(maxFailures int, openTimeout time.Duration) *oauthCircuitBreaker {
	if maxFailures <= 0 {
		maxFailures = defaultOAuthCBMaxFailures
	}
	if openTimeout <= 0 {
		openTimeout = defaultOAuthCBOpenTimeout
	}
	return &oauthCircuitBreaker{
		maxFailures: maxFailures,
		openTimeout: openTimeout,
	}
}

func (b *oauthCircuitBreaker) allow(now time.Time) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	switch b.state {
	case cbClosed:
		return nil
	case cbOpen:
		if now.Sub(b.openedAt) >= b.openTimeout {
			b.state = cbHalfOpen
			b.halfOpenInFlight = true
			return nil
		}
		return errOAuthCircuitOpen
	case cbHalfOpen:
		if b.halfOpenInFlight {
			return errOAuthCircuitOpen
		}
		b.halfOpenInFlight = true
		return nil
	default:
		return nil
	}
}

func (b *oauthCircuitBreaker) recordSuccess() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.state = cbClosed
	b.failures = 0
	b.halfOpenInFlight = false
}

func (b *oauthCircuitBreaker) recordFailure(now time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.state == cbHalfOpen {
		b.state = cbOpen
		b.openedAt = now
		b.halfOpenInFlight = false
		return
	}
	b.failures++
	if b.failures >= b.maxFailures {
		b.state = cbOpen
		b.openedAt = now
	}
}

// GoogleOAuthClient exchanges Google OAuth authorization codes and verifies RS256 OIDC ID tokens.
type GoogleOAuthClient struct {
	clientID       string
	clientSecret   string
	tokenURL       string
	jwksURL        string
	issuer         string
	attemptTimeout time.Duration
	maxRetries     int
	baseBackoff    time.Duration
	httpClient     *http.Client
	nowFn          func() time.Time

	tokenCB *oauthCircuitBreaker
	jwksCB  *oauthCircuitBreaker

	jwksMu        sync.RWMutex
	jwksKeys      map[string]*rsa.PublicKey
	jwksExpiresAt time.Time
	jwksFetchedAt time.Time
}

// NewGoogleOAuthClient constructs a GoogleOAuthClient from cfg.
func NewGoogleOAuthClient(cfg GoogleOAuthConfig) *GoogleOAuthClient {
	tokenURL := strings.TrimSpace(cfg.TokenURL)
	if tokenURL == "" {
		tokenURL = defaultGoogleOAuthTokenURL
	}
	jwksURL := strings.TrimSpace(cfg.JWKSURL)
	if jwksURL == "" {
		jwksURL = defaultGoogleOAuthJWKSURL
	}
	issuer := strings.TrimSpace(cfg.Issuer)
	if issuer == "" {
		issuer = defaultGoogleOAuthIssuer
	}
	attemptTimeout := cfg.AttemptTimeout
	if attemptTimeout <= 0 {
		attemptTimeout = defaultOAuthAttemptTimeout
	}
	maxRetries := cfg.MaxRetries
	switch {
	case maxRetries < 0:
		maxRetries = 0
	case maxRetries == 0:
		maxRetries = defaultOAuthMaxRetries
	}
	baseBackoff := cfg.BaseBackoff
	if baseBackoff <= 0 {
		baseBackoff = defaultOAuthBaseBackoff
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: attemptTimeout}
	}
	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = func() time.Time { return time.Now().UTC() }
	}
	return &GoogleOAuthClient{
		clientID:       strings.TrimSpace(cfg.ClientID),
		clientSecret:   strings.TrimSpace(cfg.ClientSecret),
		tokenURL:       tokenURL,
		jwksURL:        jwksURL,
		issuer:         issuer,
		attemptTimeout: attemptTimeout,
		maxRetries:     maxRetries,
		baseBackoff:    baseBackoff,
		httpClient:     httpClient,
		nowFn:          nowFn,
		tokenCB:        newOAuthCircuitBreaker(cfg.CBMaxFailures, cfg.CBOpenTimeout),
		jwksCB:         newOAuthCircuitBreaker(cfg.CBMaxFailures, cfg.CBOpenTimeout),
		jwksKeys:       make(map[string]*rsa.PublicKey),
	}
}

// Enabled reports whether both Google OAuth client ID and client secret are configured.
func (c *GoogleOAuthClient) Enabled() bool {
	return c != nil && c.clientID != "" && c.clientSecret != ""
}

func (c *GoogleOAuthClient) now() time.Time {
	if c.nowFn != nil {
		return c.nowFn().UTC()
	}
	return time.Now().UTC()
}

type googleTokenResponse struct {
	IDToken string `json:"id_token"`
}

type jwtHeader struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
}

type jwtAudience []string

func (a *jwtAudience) UnmarshalJSON(data []byte) error {
	var single string
	if err := json.Unmarshal(data, &single); err == nil {
		*a = jwtAudience{single}
		return nil
	}
	var multi []string
	if err := json.Unmarshal(data, &multi); err == nil {
		*a = jwtAudience(multi)
		return nil
	}
	return errors.New("invalid aud claim")
}

type googleIDTokenClaims struct {
	Iss           string      `json:"iss"`
	Sub           string      `json:"sub"`
	Aud           jwtAudience `json:"aud"`
	Azp           string      `json:"azp"`
	Exp           *int64      `json:"exp"`
	Nbf           *int64      `json:"nbf"`
	Nonce         string      `json:"nonce"`
	Email         string      `json:"email"`
	EmailVerified bool        `json:"email_verified"`
	Name          string      `json:"name"`
	Picture       string      `json:"picture"`
}

type jwkDocument struct {
	Keys []jwkKey `json:"keys"`
}

type jwkKey struct {
	Kty string `json:"kty"`
	Use string `json:"use"`
	Alg string `json:"alg"`
	Kid string `json:"kid"`
	N   string `json:"n"`
	E   string `json:"e"`
}

// ExchangeAndVerify exchanges the authorization code (+ PKCE verifier) at Google's token endpoint
// and cryptographically verifies the returned RS256 OIDC ID token.
func (c *GoogleOAuthClient) ExchangeAndVerify(
	ctx context.Context,
	code, codeVerifier, redirectURI, expectedNonce string,
	now time.Time,
) (GoogleIdentity, error) {
	if !c.Enabled() {
		return GoogleIdentity{}, errOAuthDisabled
	}

	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"code_verifier": {codeVerifier},
		"redirect_uri":  {redirectURI},
		"client_id":     {c.clientID},
		"client_secret": {c.clientSecret},
	}

	statusCode, body, _, err := c.doResilientHTTP(ctx, c.tokenCB, http.MethodPost, c.tokenURL, "application/x-www-form-urlencoded", []byte(form.Encode()))
	if err != nil {
		return GoogleIdentity{}, err
	}
	if statusCode >= 400 && statusCode < 500 {
		return GoogleIdentity{}, errOAuthInvalidGrant
	}
	if statusCode < 200 || statusCode >= 300 {
		return GoogleIdentity{}, errOAuthUpstream
	}

	var tokenResp googleTokenResponse
	if err := json.Unmarshal(body, &tokenResp); err != nil || strings.TrimSpace(tokenResp.IDToken) == "" {
		return GoogleIdentity{}, errOAuthInvalidToken
	}

	return c.verifyIDToken(ctx, tokenResp.IDToken, expectedNonce, now)
}

func (c *GoogleOAuthClient) verifyIDToken(ctx context.Context, rawToken, expectedNonce string, now time.Time) (GoogleIdentity, error) {
	parts := strings.Split(rawToken, ".")
	if len(parts) != 3 || parts[0] == "" || parts[1] == "" || parts[2] == "" {
		return GoogleIdentity{}, errOAuthInvalidToken
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	var hdr jwtHeader
	if err := json.Unmarshal(headerBytes, &hdr); err != nil {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	if hdr.Alg != "RS256" || strings.TrimSpace(hdr.Kid) == "" {
		return GoogleIdentity{}, errOAuthInvalidToken
	}

	pubKey, err := c.lookupJWKSKey(ctx, hdr.Kid, now)
	if err != nil {
		return GoogleIdentity{}, err
	}

	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if err := rsa.VerifyPKCS1v15(pubKey, crypto.SHA256, digest[:], sigBytes); err != nil {
		return GoogleIdentity{}, errOAuthInvalidToken
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	var claims googleIDTokenClaims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return GoogleIdentity{}, errOAuthInvalidToken
	}

	if !c.issuerMatches(claims.Iss) {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	if !c.audienceMatches(claims.Aud, claims.Azp) {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	if claims.Exp == nil || now.Unix() >= *claims.Exp {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	if claims.Nbf != nil && now.Unix() < *claims.Nbf-60 {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	if subtle.ConstantTimeCompare([]byte(claims.Nonce), []byte(expectedNonce)) != 1 {
		return GoogleIdentity{}, errOAuthInvalidToken
	}

	sub := strings.TrimSpace(claims.Sub)
	if sub == "" || len(sub) > 255 {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	email := normalizeEmail(claims.Email)
	if !isValidEmail(email) {
		return GoogleIdentity{}, errOAuthInvalidToken
	}
	if !claims.EmailVerified {
		return GoogleIdentity{}, errOAuthEmailUnverified
	}

	return GoogleIdentity{
		Sub:           sub,
		Email:         email,
		EmailVerified: true,
		Name:          sanitizeOAuthDisplayName(claims.Name, email),
		Picture:       strings.TrimSpace(claims.Picture),
	}, nil
}

func (c *GoogleOAuthClient) issuerMatches(iss string) bool {
	iss = strings.TrimSpace(iss)
	if iss == c.issuer {
		return true
	}
	if c.issuer == defaultGoogleOAuthIssuer && iss == "accounts.google.com" {
		return true
	}
	return false
}

func (c *GoogleOAuthClient) audienceMatches(aud jwtAudience, azp string) bool {
	if len(aud) == 0 {
		return false
	}
	matched := false
	for _, a := range aud {
		if a == c.clientID {
			matched = true
			break
		}
	}
	if !matched {
		return false
	}
	if len(aud) > 1 && strings.TrimSpace(azp) != c.clientID {
		return false
	}
	return true
}

func (c *GoogleOAuthClient) lookupJWKSKey(ctx context.Context, kid string, now time.Time) (*rsa.PublicKey, error) {
	c.jwksMu.RLock()
	if now.Before(c.jwksExpiresAt) {
		if key, ok := c.jwksKeys[kid]; ok {
			c.jwksMu.RUnlock()
			return key, nil
		}
		if now.Sub(c.jwksFetchedAt) < defaultOAuthJWKSMinRefresh {
			c.jwksMu.RUnlock()
			return nil, errOAuthInvalidToken
		}
	}
	c.jwksMu.RUnlock()

	if err := c.refreshJWKS(ctx, now); err != nil {
		return nil, err
	}

	c.jwksMu.RLock()
	key, ok := c.jwksKeys[kid]
	c.jwksMu.RUnlock()
	if !ok {
		return nil, errOAuthInvalidToken
	}
	return key, nil
}

func (c *GoogleOAuthClient) refreshJWKS(ctx context.Context, now time.Time) error {
	statusCode, body, cacheControl, err := c.doResilientHTTP(ctx, c.jwksCB, http.MethodGet, c.jwksURL, "", nil)
	if err != nil {
		return err
	}
	if statusCode < 200 || statusCode >= 300 {
		return errOAuthUpstream
	}

	var doc jwkDocument
	if err := json.Unmarshal(body, &doc); err != nil {
		return errOAuthUpstream
	}
	keys := make(map[string]*rsa.PublicKey, len(doc.Keys))
	for _, k := range doc.Keys {
		pub, ok := parseRSAPublicJWK(k)
		if ok {
			keys[k.Kid] = pub
		}
	}
	if len(keys) == 0 {
		return errOAuthUpstream
	}

	ttl := parseCacheControlMaxAge(cacheControl)
	c.jwksMu.Lock()
	c.jwksKeys = keys
	c.jwksFetchedAt = now
	c.jwksExpiresAt = now.Add(ttl)
	c.jwksMu.Unlock()
	return nil
}

func parseRSAPublicJWK(k jwkKey) (*rsa.PublicKey, bool) {
	if k.Kty != "RSA" || strings.TrimSpace(k.Kid) == "" {
		return nil, false
	}
	if k.Use != "" && k.Use != "sig" {
		return nil, false
	}
	if k.Alg != "" && k.Alg != "RS256" {
		return nil, false
	}
	nBytes, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(k.N, "="))
	if err != nil || len(nBytes) == 0 {
		return nil, false
	}
	eBytes, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(k.E, "="))
	if err != nil || len(eBytes) == 0 || len(eBytes) > 4 {
		return nil, false
	}
	n := new(big.Int).SetBytes(nBytes)
	if n.BitLen() < 1024 {
		return nil, false
	}
	e := 0
	for _, b := range eBytes {
		e = (e << 8) | int(b)
	}
	if e < 3 || e%2 == 0 {
		return nil, false
	}
	return &rsa.PublicKey{N: n, E: e}, true
}

func parseCacheControlMaxAge(header string) time.Duration {
	for _, part := range strings.Split(header, ",") {
		p := strings.TrimSpace(strings.ToLower(part))
		if strings.HasPrefix(p, "max-age=") {
			if secs, err := strconv.Atoi(strings.TrimSpace(strings.TrimPrefix(p, "max-age="))); err == nil && secs > 0 {
				d := time.Duration(secs) * time.Second
				if d < defaultOAuthJWKSMinTTL {
					return defaultOAuthJWKSMinTTL
				}
				if d > defaultOAuthJWKSMaxTTL {
					return defaultOAuthJWKSMaxTTL
				}
				return d
			}
		}
	}
	return defaultOAuthJWKSDefaultTTL
}

func (c *GoogleOAuthClient) doResilientHTTP(
	ctx context.Context,
	cb *oauthCircuitBreaker,
	method, targetURL, contentType string,
	reqBody []byte,
) (int, []byte, string, error) {
	for attempt := 0; attempt <= c.maxRetries; attempt++ {
		if err := ctx.Err(); err != nil {
			return 0, nil, "", errOAuthUpstream
		}
		if err := cb.allow(c.now()); err != nil {
			return 0, nil, "", err
		}

		attemptCtx, cancel := context.WithTimeout(ctx, c.attemptTimeout)
		var bodyReader io.Reader
		if reqBody != nil {
			bodyReader = bytes.NewReader(reqBody)
		}
		req, err := http.NewRequestWithContext(attemptCtx, method, targetURL, bodyReader)
		if err != nil {
			cancel()
			return 0, nil, "", errOAuthUpstream
		}
		req.Header.Set("Accept", "application/json")
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}

		resp, doErr := c.httpClient.Do(req)
		if doErr != nil {
			cancel()
			cb.recordFailure(c.now())
			if ctx.Err() != nil {
				return 0, nil, "", errOAuthUpstream
			}
			if attempt < c.maxRetries {
				if sleepErr := sleepOAuthBackoff(ctx, c.backoffWithJitter(attempt)); sleepErr != nil {
					return 0, nil, "", errOAuthUpstream
				}
				continue
			}
			return 0, nil, "", errOAuthUpstream
		}

		respBody, readErr := io.ReadAll(io.LimitReader(resp.Body, maxOAuthResponseBytes))
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		cancel()

		if readErr != nil {
			cb.recordFailure(c.now())
			if attempt < c.maxRetries {
				if sleepErr := sleepOAuthBackoff(ctx, c.backoffWithJitter(attempt)); sleepErr != nil {
					return 0, nil, "", errOAuthUpstream
				}
				continue
			}
			return 0, nil, "", errOAuthUpstream
		}

		// Retry on 429 and 5xx; count as upstream transient failure for breaker.
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= http.StatusInternalServerError {
			cb.recordFailure(c.now())
			if attempt < c.maxRetries {
				if sleepErr := sleepOAuthBackoff(ctx, c.backoffWithJitter(attempt)); sleepErr != nil {
					return 0, nil, "", errOAuthUpstream
				}
				continue
			}
			return resp.StatusCode, respBody, resp.Header.Get("Cache-Control"), errOAuthUpstream
		}

		// 2xx/3xx/4xx (non-429): upstream responded cleanly; never trip breaker on 4xx client errors.
		cb.recordSuccess()
		return resp.StatusCode, respBody, resp.Header.Get("Cache-Control"), nil
	}
	return 0, nil, "", errOAuthUpstream
}

func (c *GoogleOAuthClient) backoffWithJitter(attempt int) time.Duration {
	shift := attempt
	if shift > 6 {
		shift = 6
	}
	d := c.baseBackoff << shift
	if d <= 0 || d > defaultOAuthMaxBackoff {
		d = defaultOAuthMaxBackoff
	}
	var b [1]byte
	if _, err := rand.Read(b[:]); err == nil {
		jitter := time.Duration(int64(b[0])) * (d / 512)
		d += jitter
	}
	return d
}

func sleepOAuthBackoff(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func sanitizeOAuthDisplayName(rawName, email string) string {
	var b strings.Builder
	for _, r := range rawName {
		if r < 0x20 || r == 0x7f || unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	cleaned := strings.TrimSpace(b.String())
	if cleaned == "" {
		if at := strings.IndexByte(email, '@'); at > 0 {
			cleaned = strings.TrimSpace(email[:at])
		}
	}
	if cleaned == "" {
		cleaned = "Người dùng NexusMart"
	}
	return truncateRunes(cleaned, 120)
}

func isValidOAuthRedirectURI(raw string) bool {
	if raw == "" || len(raw) > 2048 || hasControlChar(raw) {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return false
	}
	return true
}

// LoginWithGoogle exchanges a Google authorization code (+ PKCE verifier), verifies the RS256 OIDC ID token,
// links or creates an ACTIVE user account, and issues a fresh access+refresh session (UC-B11).
func (s *Server) LoginWithGoogle(ctx context.Context, req *userv1.LoginWithGoogleRequest) (*userv1.LoginWithGoogleResponse, error) {
	if s.googleOAuth == nil || !s.googleOAuth.Enabled() {
		return nil, status.Error(codes.FailedPrecondition, errMsgOAuthDisabled)
	}

	code := strings.TrimSpace(req.GetCode())
	codeVerifier := strings.TrimSpace(req.GetCodeVerifier())
	redirectURI := strings.TrimSpace(req.GetRedirectUri())
	nonce := strings.TrimSpace(req.GetNonce())

	if code == "" || len(code) > 4096 || hasControlChar(code) {
		return nil, status.Error(codes.InvalidArgument, "code is required")
	}
	if codeVerifier == "" || len(codeVerifier) > 256 || hasControlChar(codeVerifier) {
		return nil, status.Error(codes.InvalidArgument, "code_verifier is required")
	}
	if !isValidOAuthRedirectURI(redirectURI) {
		return nil, status.Error(codes.InvalidArgument, "valid redirect_uri is required")
	}
	if nonce == "" || len(nonce) > 256 || hasControlChar(nonce) {
		return nil, status.Error(codes.InvalidArgument, "nonce is required")
	}

	identity, err := s.googleOAuth.ExchangeAndVerify(ctx, code, codeVerifier, redirectURI, nonce, s.now())
	if err != nil {
		switch {
		case errors.Is(err, errOAuthDisabled):
			return nil, status.Error(codes.FailedPrecondition, errMsgOAuthDisabled)
		case errors.Is(err, errOAuthEmailUnverified):
			return nil, status.Error(codes.PermissionDenied, errMsgOAuthEmailUnverified)
		case errors.Is(err, errOAuthInvalidGrant), errors.Is(err, errOAuthInvalidToken):
			return nil, status.Error(codes.InvalidArgument, "Xác thực tài khoản Google thất bại. Vui lòng thử lại.")
		default:
			s.log.WarnContext(ctx, "google oauth exchange failed", slog.String("error", err.Error()))
			return nil, status.Error(codes.Unavailable, "Không thể kết nối đến Google lúc này. Vui lòng thử lại sau.")
		}
	}

	rawIP := auditIPFromContext(ctx, nil, "")
	userAgent := sanitizeUserAgent(req.GetUserAgent())

	var (
		user             db.User
		refreshPlain     string
		sessionFamilyID  string
		isNewUser        bool
		reclaimedPending bool
	)

	// Retry once on concurrent unique violation during first-time OAuth signup/linking.
	for attempt := 0; attempt < 2; attempt++ {
		sessionFamilyID = ""
		isNewUser = false
		reclaimedPending = false
		err = s.store.WithTx(ctx, func(q db.Querier) error {
			now := s.now()
			var targetUser db.User

			existingLink, linkErr := q.GetUserOAuthIdentity(ctx, db.GetUserOAuthIdentityParams{
				Provider:    oauthProviderGoogle,
				ProviderSub: identity.Sub,
			})
			switch {
			case linkErr == nil:
				u, uErr := q.GetUserByIDForUpdate(ctx, existingLink.UserID)
				if uErr != nil {
					if isNotFoundErr(uErr) {
						return status.Error(codes.Internal, "linked user account missing")
					}
					return uErr
				}
				if u.Status != StatusActive {
					return status.Error(codes.PermissionDenied, errMsgAccountLockedB11)
				}
				if existingLink.Email != identity.Email {
					if _, updErr := q.UpdateUserOAuthIdentityEmail(ctx, db.UpdateUserOAuthIdentityEmailParams{
						ID:        existingLink.ID,
						Email:     identity.Email,
						UpdatedAt: now,
					}); updErr != nil {
						return updErr
					}
				}
				targetUser = u

			case isNotFoundErr(linkErr):
				byEmail, emailErr := q.GetUserByEmail(ctx, identity.Email)
				switch {
				case emailErr == nil:
					u, uErr := q.GetUserByIDForUpdate(ctx, byEmail.ID)
					if uErr != nil {
						if isNotFoundErr(uErr) {
							return status.Error(codes.Aborted, "concurrent account state change")
						}
						return uErr
					}
					switch u.Status {
					case StatusActive:
						if _, cErr := q.CreateUserOAuthIdentity(ctx, db.CreateUserOAuthIdentityParams{
							ID:          uuid.NewString(),
							UserID:      u.ID,
							Provider:    oauthProviderGoogle,
							ProviderSub: identity.Sub,
							Email:       identity.Email,
							CreatedAt:   now,
							UpdatedAt:   now,
						}); cErr != nil {
							return cErr
						}
						targetUser = u

					case StatusPendingVerification:
						// SECURITY: Never link Google to an unverified email/password signup (pre-account takeover).
						// Reclaim the unverified row and create a clean passwordless ACTIVE account instead.
						deleted, delErr := q.DeletePendingUserByID(ctx, u.ID)
						if delErr != nil {
							return delErr
						}
						if deleted == 0 {
							return status.Error(codes.Aborted, "concurrent account verification")
						}
						reclaimedPending = true
						created, cErr := q.CreateUser(ctx, db.CreateUserParams{
							ID:            uuid.NewString(),
							FullName:      identity.Name,
							Email:         identity.Email,
							Phone:         "",
							PasswordHash:  "",
							Role:          RoleBuyer,
							Status:        StatusActive,
							PhoneVerified: false,
						})
						if cErr != nil {
							return cErr
						}
						if _, lErr := q.CreateUserOAuthIdentity(ctx, db.CreateUserOAuthIdentityParams{
							ID:          uuid.NewString(),
							UserID:      created.ID,
							Provider:    oauthProviderGoogle,
							ProviderSub: identity.Sub,
							Email:       identity.Email,
							CreatedAt:   now,
							UpdatedAt:   now,
						}); lErr != nil {
							return lErr
						}
						targetUser = created
						isNewUser = true

					default:
						// LOCKED / SUSPENDED / any non-active status -> reject.
						return status.Error(codes.PermissionDenied, errMsgAccountLockedB11)
					}

				case isNotFoundErr(emailErr):
					created, cErr := q.CreateUser(ctx, db.CreateUserParams{
						ID:            uuid.NewString(),
						FullName:      identity.Name,
						Email:         identity.Email,
						Phone:         "",
						PasswordHash:  "",
						Role:          RoleBuyer,
						Status:        StatusActive,
						PhoneVerified: false,
					})
					if cErr != nil {
						return cErr
					}
					if _, lErr := q.CreateUserOAuthIdentity(ctx, db.CreateUserOAuthIdentityParams{
						ID:          uuid.NewString(),
						UserID:      created.ID,
						Provider:    oauthProviderGoogle,
						ProviderSub: identity.Sub,
						Email:       identity.Email,
						CreatedAt:   now,
						UpdatedAt:   now,
					}); lErr != nil {
						return lErr
					}
					targetUser = created
					isNewUser = true

				default:
					return emailErr
				}

			default:
				return linkErr
			}

			rPlain, rHash, genErr := generateOpaqueToken()
			if genErr != nil {
				return genErr
			}
			famID := uuid.NewString()
			if _, rtErr := q.CreateRefreshToken(ctx, db.CreateRefreshTokenParams{
				ID:         uuid.NewString(),
				UserID:     targetUser.ID,
				FamilyID:   famID,
				TokenHash:  rHash,
				ExpiresAt:  now.Add(s.opts.RefreshTTL),
				UserAgent:  userAgent,
				IPAddress:  rawIP,
				LastUsedAt: now,
			}); rtErr != nil {
				return rtErr
			}
			if actErr := s.recordActivityTx(ctx, q, targetUser.ID, ActivityEventLoginSucceeded, ActivityCategoryAuth, rawIP, map[string]any{
				"role":        targetUser.Role,
				"provider":    oauthProviderGoogle,
				"is_new_user": isNewUser,
			}); actErr != nil {
				return actErr
			}
			user = targetUser
			refreshPlain = rPlain
			sessionFamilyID = famID
			return nil
		})
		if err == nil {
			break
		}
		if attempt == 0 && isUniqueViolation(err) {
			continue
		}
		break
	}
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		s.log.ErrorContext(ctx, "login_with_google: failed to complete oauth login", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to complete google login")
	}

	if s.sec != nil {
		if reclaimedPending {
			_ = s.sec.DeleteOTP(ctx, identity.Email)
		}
		_ = s.sec.ClearLoginFailures(ctx, user.Email)
	}

	if waitErr := s.waitPastRevokedBefore(ctx, user.ID); waitErr != nil {
		return nil, waitErr
	}
	accessToken, accessJTI, _, signErr := s.authMgr.SignAccessToken(user.ID, user.Role, effectiveSellerShopID(user))
	if signErr != nil {
		s.log.ErrorContext(ctx, "login_with_google: failed to sign access token",
			slog.String("user_id", user.ID),
			slog.String("error", signErr.Error()),
		)
		return nil, status.Error(codes.Internal, "failed to sign access token")
	}
	s.bindAccessTokenSession(ctx, accessJTI, user.ID, sessionFamilyID)

	s.log.InfoContext(ctx, "user logged in with google",
		slog.String("user_id", user.ID),
		slog.String("role", user.Role),
		slog.Bool("is_new_user", isNewUser),
	)
	return &userv1.LoginWithGoogleResponse{
		AccessToken:      accessToken,
		RefreshToken:     refreshPlain,
		ExpiresInSeconds: int64(s.opts.AccessTTL.Seconds()),
		User:             toProtoUser(user),
		IsNewUser:        isNewUser,
	}, nil
}

// validateHandoffTargetHost checks that rawHost is either the platform root host
// or an ACTIVE domain (subdomain or verified custom domain) of a PUBLISHED site belonging to an ACTIVE shop.
func (s *Server) validateHandoffTargetHost(ctx context.Context, rawHost string) (string, error) {
	normalized, err := site.NormalizeHost(rawHost)
	if err != nil {
		return "", status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
	}
	if normalized == s.opts.SiteRootDomain {
		return normalized, nil
	}
	// In local dev (SITE_ROOT_DOMAIN=*.localhost), localhost also serves the platform root host.
	if normalized == "localhost" && (s.opts.SiteRootDomain == "localhost" || strings.HasSuffix(s.opts.SiteRootDomain, ".localhost")) {
		return normalized, nil
	}
	if _, siteErr := s.store.GetPublishedSiteByHost(ctx, normalized); siteErr != nil {
		if isNotFoundErr(siteErr) {
			return "", status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
		}
		return "", status.Error(codes.Internal, "failed to verify target host")
	}
	return normalized, nil
}

// bindAccessTokenSession records a short-lived JTI -> refresh session family binding in Redis
// so CreateLoginHandoff can verify and inherit the caller's live DB session.
func (s *Server) bindAccessTokenSession(ctx context.Context, jti, userID, sessionID string) {
	if s.sec == nil || strings.TrimSpace(jti) == "" || !isValidUUID(userID) || !isValidUUID(sessionID) {
		return
	}
	if err := s.sec.SaveTokenSession(ctx, jti, userID, sessionID, s.opts.AccessTTL); err != nil {
		s.log.WarnContext(ctx, "failed to bind access token to session",
			slog.String("user_id", userID),
			slog.String("error", err.Error()),
		)
	}
}

// findActiveSessionByFamily looks up an active (unrevoked and unexpired as of now) refresh token
// belonging to the given user and session family.
func findActiveSessionByFamily(ctx context.Context, q db.Querier, userID, familyID string, now time.Time) (db.RefreshToken, bool, error) {
	rows, err := q.ListActiveUserSessions(ctx, userID)
	if err != nil {
		return db.RefreshToken{}, false, err
	}
	var (
		matched db.RefreshToken
		found   bool
	)
	for _, rt := range rows {
		if rt.FamilyID != familyID || rt.RevokedAt != nil || !rt.ExpiresAt.After(now) {
			continue
		}
		if !found || rt.ExpiresAt.After(matched.ExpiresAt) {
			matched = rt
			found = true
		}
	}
	return matched, found, nil
}

// CreateLoginHandoff issues a single-use 32-byte random handoff code (stored hashed in Redis, 60s TTL)
// bound to the authenticated user's active session, access token iat/jti, and verified target_host (UC-B11).
func (s *Server) CreateLoginHandoff(ctx context.Context, req *userv1.CreateLoginHandoffRequest) (*userv1.CreateLoginHandoffResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "end-user authentication required")
	}
	userID := strings.TrimSpace(claims.UserID())
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}
	if s.sec == nil {
		return nil, status.Error(codes.Unavailable, "login handoff service unavailable")
	}

	targetHost, err := s.validateHandoffTargetHost(ctx, req.GetTargetHost())
	if err != nil {
		return nil, err
	}

	user, err := s.store.GetUserByID(ctx, userID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "user not found")
		}
		return nil, status.Error(codes.Internal, "failed to load user")
	}
	if user.Status != StatusActive {
		return nil, status.Error(codes.PermissionDenied, errMsgAccountLockedB11)
	}

	sourceJTI := strings.TrimSpace(claims.JTI())
	if sourceJTI == "" || claims.IssuedAt == nil || claims.IssuedAt.Time.Unix() <= 0 {
		return nil, status.Error(codes.Unauthenticated, "access token is not bound to an active session")
	}
	sessUserID, sourceSessionID, sessErr := s.sec.GetTokenSession(ctx, sourceJTI)
	if sessErr != nil {
		if errors.Is(sessErr, security.ErrTokenSessionNotFound) {
			return nil, status.Error(codes.Unauthenticated, "session has been revoked or expired")
		}
		s.log.ErrorContext(ctx, "create_login_handoff: failed to resolve token session",
			slog.String("user_id", user.ID),
			slog.String("error", sessErr.Error()),
		)
		return nil, status.Error(codes.Unavailable, "login handoff service unavailable")
	}
	if sessUserID != user.ID || !isValidUUID(sourceSessionID) {
		return nil, status.Error(codes.Unauthenticated, "session has been revoked or expired")
	}

	sourceSession, active, dbErr := findActiveSessionByFamily(ctx, s.store, user.ID, sourceSessionID, s.now())
	if dbErr != nil {
		s.log.ErrorContext(ctx, "create_login_handoff: failed to verify active session",
			slog.String("user_id", user.ID),
			slog.String("error", dbErr.Error()),
		)
		return nil, status.Error(codes.Internal, "failed to verify active session")
	}
	if !active {
		return nil, status.Error(codes.Unauthenticated, "session has been revoked or expired")
	}

	plainCode, codeHash, err := generateOpaqueToken()
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to generate handoff code")
	}
	sourceExpiresAt := sourceSession.ExpiresAt.UTC()
	if sourceSession.ExpiresCapAt != nil && sourceSession.ExpiresCapAt.Before(sourceExpiresAt) {
		sourceExpiresAt = sourceSession.ExpiresCapAt.UTC()
	}
	rec := security.LoginHandoffRecord{
		UserID:          user.ID,
		TargetHost:      targetHost,
		SourceJTI:       sourceJTI,
		SourceIAT:       claims.IssuedAt.Time.Unix(),
		SourceSessionID: sourceSession.FamilyID,
		SourceExpiresAt: sourceExpiresAt,
	}
	if err := s.sec.SaveLoginHandoff(ctx, codeHash, rec, loginHandoffTTL); err != nil {
		s.log.ErrorContext(ctx, "create_login_handoff: failed to store handoff in redis",
			slog.String("user_id", user.ID),
			slog.String("error", err.Error()),
		)
		return nil, status.Error(codes.Unavailable, "login handoff service unavailable")
	}

	s.log.InfoContext(ctx, "login handoff created",
		slog.String("user_id", user.ID),
		slog.String("target_host", targetHost),
	)
	return &userv1.CreateLoginHandoffResponse{
		Code:             plainCode,
		ExpiresInSeconds: int32(loginHandoffTTL / time.Second),
		TargetHost:       targetHost,
	}, nil
}

// RedeemLoginHandoff atomically consumes a single-use handoff code, verifies target host, ACTIVE user status,
// revocation watermarks against the source token's iat/jti, and source DB session liveness,
// and mints a fresh session whose refresh lifetime never exceeds the source session's remaining lifetime (UC-B11).
func (s *Server) RedeemLoginHandoff(ctx context.Context, req *userv1.RedeemLoginHandoffRequest) (*userv1.RedeemLoginHandoffResponse, error) {
	if s.sec == nil {
		return nil, status.Error(codes.Unavailable, "login handoff service unavailable")
	}
	rawCode := strings.TrimSpace(req.GetCode())
	if rawCode == "" || len(rawCode) > 256 || hasControlChar(rawCode) {
		return nil, status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
	}
	host, err := site.NormalizeHost(req.GetHost())
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
	}

	rec, err := s.sec.ConsumeLoginHandoff(ctx, hashToken(rawCode))
	if err != nil {
		if errors.Is(err, security.ErrLoginHandoffNotFound) {
			return nil, status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
		}
		s.log.ErrorContext(ctx, "redeem_login_handoff: redis error", slog.String("error", err.Error()))
		return nil, status.Error(codes.Unavailable, "login handoff service unavailable")
	}
	if host != rec.TargetHost || !isValidUUID(rec.UserID) || !isValidUUID(rec.SourceSessionID) || strings.TrimSpace(rec.SourceJTI) == "" || rec.SourceIAT <= 0 {
		return nil, status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
	}

	rawIP := auditIPFromContext(ctx, nil, "")
	userAgent := sanitizeUserAgent(req.GetUserAgent())
	sourceIssuedAt := time.Unix(rec.SourceIAT, 0).UTC()

	var (
		freshUser    db.User
		accessToken  string
		accessJTI    string
		newFamilyID  string
		refreshPlain string
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		// Lock users FOR SHARE first so concurrent Lock/ResetPassword/ChangePassword/RoleChange
		// transactions either commit before our revocation/session checks or revoke our new token after.
		u, txErr := q.GetUserByIDForShare(ctx, rec.UserID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
			}
			return txErr
		}
		if u.Status != StatusActive {
			return status.Error(codes.PermissionDenied, errMsgAccountLockedB11)
		}

		revoked, revErr := s.sec.IsTokenRevoked(ctx, u.ID, rec.SourceJTI, &sourceIssuedAt)
		if revErr != nil {
			s.log.ErrorContext(ctx, "redeem_login_handoff: failed to check token revocation",
				slog.String("user_id", u.ID),
				slog.String("error", revErr.Error()),
			)
			return status.Error(codes.Unavailable, "login handoff service unavailable")
		}
		if revoked {
			return status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
		}

		now := s.now()
		sourceSession, active, sessErr := findActiveSessionByFamily(ctx, q, u.ID, rec.SourceSessionID, now)
		if sessErr != nil {
			return sessErr
		}
		if !active {
			return status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
		}

		refreshExpiresAt := now.Add(s.opts.RefreshTTL)
		if sourceSession.ExpiresAt.Before(refreshExpiresAt) {
			refreshExpiresAt = sourceSession.ExpiresAt
		}
		if sourceSession.ExpiresCapAt != nil && sourceSession.ExpiresCapAt.Before(refreshExpiresAt) {
			refreshExpiresAt = *sourceSession.ExpiresCapAt
		}
		if !rec.SourceExpiresAt.IsZero() && rec.SourceExpiresAt.Before(refreshExpiresAt) {
			refreshExpiresAt = rec.SourceExpiresAt
		}
		if !refreshExpiresAt.After(now) {
			return status.Error(codes.InvalidArgument, errMsgHandoffInvalid)
		}
		expiresCapAt := refreshExpiresAt.UTC()

		tok, jti, _, signErr := s.authMgr.SignAccessToken(u.ID, u.Role, effectiveSellerShopID(u))
		if signErr != nil {
			return status.Error(codes.Internal, "failed to sign access token")
		}
		rPlain, rHash, genErr := generateOpaqueToken()
		if genErr != nil {
			return status.Error(codes.Internal, "failed to generate refresh token")
		}
		famID := uuid.NewString()
		if _, txErr = q.CreateRefreshToken(ctx, db.CreateRefreshTokenParams{
			ID:           uuid.NewString(),
			UserID:       u.ID,
			FamilyID:     famID,
			TokenHash:    rHash,
			ExpiresAt:    refreshExpiresAt,
			ExpiresCapAt: &expiresCapAt,
			UserAgent:    userAgent,
			IPAddress:    rawIP,
			LastUsedAt:   now,
		}); txErr != nil {
			return txErr
		}
		if txErr = s.recordActivityTx(ctx, q, u.ID, ActivityEventLoginSucceeded, ActivityCategoryAuth, rawIP, map[string]any{
			"role":        u.Role,
			"via":         "handoff",
			"target_host": rec.TargetHost,
		}); txErr != nil {
			return txErr
		}
		freshUser = u
		accessToken = tok
		accessJTI = jti
		newFamilyID = famID
		refreshPlain = rPlain
		return nil
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		s.log.ErrorContext(ctx, "redeem_login_handoff: failed to issue session",
			slog.String("user_id", rec.UserID),
			slog.String("error", err.Error()),
		)
		return nil, status.Error(codes.Internal, "failed to redeem login handoff")
	}

	s.bindAccessTokenSession(ctx, accessJTI, freshUser.ID, newFamilyID)

	s.log.InfoContext(ctx, "login handoff redeemed",
		slog.String("user_id", freshUser.ID),
		slog.String("target_host", rec.TargetHost),
	)
	return &userv1.RedeemLoginHandoffResponse{
		AccessToken:      accessToken,
		RefreshToken:     refreshPlain,
		ExpiresInSeconds: int64(s.opts.AccessTTL.Seconds()),
		User:             toProtoUser(freshUser),
	}, nil
}
