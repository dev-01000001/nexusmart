package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/logger"
	"google.golang.org/grpc"
)

type tbAuditUserClient struct {
	userv1.UserServiceClient
	mu   sync.Mutex
	reqs []*userv1.WriteAuditLogRequest
}

func (c *tbAuditUserClient) WriteAuditLog(_ context.Context, in *userv1.WriteAuditLogRequest, _ ...grpc.CallOption) (*userv1.WriteAuditLogResponse, error) {
	c.mu.Lock()
	c.reqs = append(c.reqs, in)
	c.mu.Unlock()
	return &userv1.WriteAuditLogResponse{AuditLog: &userv1.AuditLog{Id: "audit-tb-1"}}, nil
}

func TestAdminAudit_PaymentCredentialsRedactedAndPreviewsPreserved(t *testing.T) {
	uc := &tbAuditUserClient{}
	log := logger.New("mw-test", logger.WithWriter(io.Discard))

	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			claims := &auth.Claims{
				Role:             auth.RoleAdmin,
				RegisteredClaims: jwt.RegisteredClaims{Subject: "admin-1"},
			}
			next.ServeHTTP(w, req.WithContext(auth.WithClaims(req.Context(), claims)))
		})
	})
	r.Use(AdminAudit(AdminAuditConfig{
		UserClient:          uc,
		Logger:              log,
		MaxAttempts:         1,
		FirstAttemptTimeout: time.Second,
	}))

	r.Put("/api/v1/admin/payment-methods/{method}", func(w http.ResponseWriter, req *http.Request) {
		_, _ = io.ReadAll(req.Body)
		SetAuditBefore(req.Context(), map[string]any{
			"method":                 "ZALOPAY",
			"credentials_configured": true,
			"credential_previews":    map[string]string{"key1": "••••1111", "key2": "••••2222"},
			"credentials_updated_at": "2026-12-08T10:00:00Z",
		})
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"method":{"method":"ZALOPAY","enabled":true,"credentials_configured":true,"credential_previews":{"api_key":"••••9999","client_secret":"••••abcd"},"credentials_updated_at":"2026-12-09T04:00:00Z","version":4}}`))
	})

	reqBody := `{"enabled":true,"min_order_vnd":10000,"max_order_vnd":50000000,"expiry_minutes":15,"expected_version":3,"credentials":{"api_key":"live-secret-9999","client_secret":"very-secret-abcd"}}`
	req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/payment-methods/ZALOPAY", bytes.NewBufferString(reqBody))
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	uc.mu.Lock()
	defer uc.mu.Unlock()
	if len(uc.reqs) != 1 {
		t.Fatalf("expected 1 audit log, got %d", len(uc.reqs))
	}
	audit := uc.reqs[0]
	after := audit.GetAfterJson()
	before := audit.GetBeforeJson()

	for _, secret := range []string{"live-secret-9999", "very-secret-abcd"} {
		if strings.Contains(after, secret) || strings.Contains(before, secret) {
			t.Fatalf("audit log leaked raw credential %q: before=%s after=%s", secret, before, after)
		}
	}
	if !strings.Contains(after, `"credentials":"[REDACTED]"`) {
		t.Fatalf("expected raw credentials to be [REDACTED], got after=%s", after)
	}
	for _, want := range []string{
		`"credential_previews"`,
		`"api_key":"••••9999"`,
		`"client_secret":"••••abcd"`,
		`"credentials_updated_at":"2026-12-09T04:00:00Z"`,
	} {
		if !strings.Contains(after, want) {
			t.Fatalf("expected after_json to preserve %s, got %s", want, after)
		}
	}
	for _, want := range []string{`"key1":"••••1111"`, `"key2":"••••2222"`, `"credentials_updated_at":"2026-12-08T10:00:00Z"`} {
		if !strings.Contains(before, want) {
			t.Fatalf("expected before_json to preserve %s, got %s", want, before)
		}
	}
}

func TestAdminAudit_NewTargetTypesAndSlugID(t *testing.T) {
	if got := auditTargetType("/api/v1/admin/assistant/policies/{slug}"); got != "assistant_policy_doc" {
		t.Fatalf("want assistant_policy_doc, got %q", got)
	}
	if got := auditTargetType("/api/v1/admin/support/tickets/{id}/messages"); got != "support_ticket" {
		t.Fatalf("want support_ticket, got %q", got)
	}

	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("slug", "chinh-sach-doi-tra")
	req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/assistant/policies/chinh-sach-doi-tra", nil)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	if got := auditTargetID(req, nil, "/api/v1/admin/assistant/policies/{slug}"); got != "chinh-sach-doi-tra" {
		t.Fatalf("auditTargetID slug: want chinh-sach-doi-tra, got %q", got)
	}
}

type tbRecordingLimiter struct {
	mu     sync.Mutex
	keys   []string
	counts map[string]int
}

func (l *tbRecordingLimiter) Allow(_ context.Context, key string, limit int, _ time.Duration) (RateLimitResult, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.counts == nil {
		l.counts = make(map[string]int)
	}
	l.keys = append(l.keys, key)
	l.counts[key]++
	if l.counts[key] > limit {
		return RateLimitResult{Allowed: false, Remaining: 0, RetryAfter: 17 * time.Second}, nil
	}
	return RateLimitResult{Allowed: true, Remaining: limit - l.counts[key]}, nil
}

func TestRateLimitAuth_GoogleAndHandoffUseLoginBucket(t *testing.T) {
	lim := &tbRecordingLimiter{}
	log := logger.New("mw-test", logger.WithWriter(io.Discard))
	mw := RateLimitAuth(lim, 30, log, nil)
	h := mw(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	for _, path := range []string{"/api/v1/auth/google", "/api/v1/auth/facebook", "/api/v1/auth/handoff/redeem"} {
		req := httptest.NewRequest(http.MethodPost, path, nil)
		req.RemoteAddr = "203.0.113.10:12345"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: want 200, got %d", path, rec.Code)
		}
	}

	if len(lim.keys) != 3 {
		t.Fatalf("expected 3 rate limit keys, got %v", lim.keys)
	}
	for _, k := range lim.keys {
		if k != "rl:auth:login:ip:203.0.113.10" {
			t.Fatalf("expected login bucket rl:auth:login:ip:203.0.113.10, got %q", k)
		}
	}
}

func TestAllowFlashCheckout_EnforcesDedicatedUserBucket(t *testing.T) {
	lim := &tbRecordingLimiter{}
	log := logger.New("mw-test", logger.WithWriter(io.Discard))
	claims := &auth.Claims{
		Role:             auth.RoleBuyer,
		RegisteredClaims: jwt.RegisteredClaims{Subject: "buyer-flash-1"},
	}

	for i := 1; i <= 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/checkout", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		if ok := AllowFlashCheckout(rec, req, lim, 2, log); !ok {
			t.Fatalf("attempt %d should be allowed", i)
		}
	}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/checkout", nil)
	req = req.WithContext(auth.WithClaims(req.Context(), claims))
	rec := httptest.NewRecorder()
	if ok := AllowFlashCheckout(rec, req, lim, 2, log); ok {
		t.Fatalf("3rd attempt should be blocked")
	}
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("want 429, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Retry-After") != "17" {
		t.Fatalf("want Retry-After=17, got %q", rec.Header().Get("Retry-After"))
	}
	var body map[string]map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode 429 body: %v", err)
	}
	if body["error"]["code"] != "RATE_LIMITED" {
		t.Fatalf("want RATE_LIMITED, got %v", body["error"]["code"])
	}
	if lim.keys[0] != "rl:flash_checkout:user:buyer-flash-1" {
		t.Fatalf("unexpected flash checkout key %q", lim.keys[0])
	}
}
