package middleware

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"

	"github.com/nexusmart/core/pkg/common/logger"
)

func TestRateLimitAuth_IsolatesLoginGroupFromPasswordRecovery(t *testing.T) {
	log := logger.New("gw-auth-rl-plat", logger.WithWriter(io.Discard))
	lim := newMemRateLimiter()
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	// Mirrors router.go:209-222 where both authPublic (30/min) and authTight (10/min)
	// invoke RateLimitAuth with the same RateLimiter and TrustedProxies.
	authPublic := RateLimitAuth(lim, 30, log, nil)(okHandler)
	authTight := RateLimitAuth(lim, 10, log, nil)(okHandler)

	const clientAddr = "203.0.113.10:44321"
	publicPaths := []string{
		"/api/v1/auth/login",
		"/api/v1/auth/register",
		"/api/v1/auth/verify-otp",
		"/api/v1/auth/resend-otp",
		"/api/v1/auth/refresh",
	}

	// 10+ requests across login/register/verify-otp/resend-otp/refresh must NOT exhaust forgot/reset-password.
	for i := 0; i < 12; i++ {
		path := publicPaths[i%len(publicPaths)]
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, path, nil)
		req.RemoteAddr = clientAddr
		authPublic.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("public auth call %d (%s): got %d, want 200", i+1, path, rec.Code)
		}
	}

	// forgot-password and reset-password still have their own full 10/min quota.
	for i := 0; i < 10; i++ {
		path := "/api/v1/auth/forgot-password"
		if i%2 == 1 {
			path = "/api/v1/auth/reset-password"
		}
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, path, nil)
		req.RemoteAddr = clientAddr
		authTight.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("tight auth call %d (%s) after 12 login-group calls: got %d, want 200 (counts=%v)", i+1, path, rec.Code, lim.counts)
		}
	}

	// 11th tight auth call hits 429, while login-group remains allowed.
	rec11 := httptest.NewRecorder()
	req11 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/forgot-password", nil)
	req11.RemoteAddr = clientAddr
	authTight.ServeHTTP(rec11, req11)
	if rec11.Code != http.StatusTooManyRequests {
		t.Fatalf("11th tight auth call: got %d, want 429", rec11.Code)
	}

	recLogin := httptest.NewRecorder()
	reqLogin := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	reqLogin.RemoteAddr = clientAddr
	authPublic.ServeHTTP(recLogin, reqLogin)
	if recLogin.Code != http.StatusOK {
		t.Fatalf("login call while forgot-password is exhausted: got %d, want 200 (counts=%v)", recLogin.Code, lim.counts)
	}

	// Exhausting login-group (remaining 17 -> total 30 allowed, 31st -> 429) enforces its own limit.
	for i := 13; i < 30; i++ {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
		req.RemoteAddr = clientAddr
		authPublic.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("login call %d/30: got %d, want 200", i+1, rec.Code)
		}
	}
	recLogin31 := httptest.NewRecorder()
	reqLogin31 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	reqLogin31.RemoteAddr = clientAddr
	authPublic.ServeHTTP(recLogin31, reqLogin31)
	if recLogin31.Code != http.StatusTooManyRequests {
		t.Fatalf("31st login-group call: got %d, want 429", recLogin31.Code)
	}

	// Explicit bucket name isolates arbitrary groups under rl:auth:<bucket>:ip:<ip>.
	explicitLim := newMemRateLimiter()
	bucketA := RateLimitAuth(explicitLim, 1, log, nil, "login")(okHandler)
	bucketB := RateLimitAuth(explicitLim, 1, log, nil, "recovery")(okHandler)

	for _, tc := range []struct {
		name string
		h    http.Handler
		path string
		want int
	}{
		{"a1", bucketA, "/custom", http.StatusOK},
		{"a2", bucketA, "/custom", http.StatusTooManyRequests},
		{"b1", bucketB, "/custom", http.StatusOK},
		{"b2", bucketB, "/custom", http.StatusTooManyRequests},
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, tc.path, nil)
		req.RemoteAddr = clientAddr
		tc.h.ServeHTTP(rec, req)
		if rec.Code != tc.want {
			t.Fatalf("explicit bucket %s: got %d, want %d (counts=%v)", tc.name, rec.Code, tc.want, explicitLim.counts)
		}
	}
	if explicitLim.counts["rl:auth:login:ip:203.0.113.10"] != 1 || explicitLim.counts["rl:auth:recovery:ip:203.0.113.10"] != 1 {
		t.Fatalf("unexpected explicit bucket keys: %v", explicitLim.counts)
	}
}

func TestRateLimitAuth_ClientIPBehindBFFAndCloudflareTunnel(t *testing.T) {
	log := logger.New("gw-auth-ip-plat", logger.WithWriter(io.Discard))
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	// Production topology: BFF web on 172.31.250.0/28 + cloudflared resolved by hostname.
	tp := &TrustedProxies{
		prefixes: []netip.Prefix{netip.MustParsePrefix("172.31.250.0/28")},
		hosts:    []string{"cloudflared"},
		lookupFn: func(_ context.Context, host string) ([]netip.Addr, error) {
			if host == "cloudflared" {
				return []netip.Addr{netip.MustParseAddr("10.42.0.9")}, nil
			}
			return nil, nil
		},
		nowFn:      time.Now,
		refreshTTL: defaultProxyRefreshTTL,
		retryTTL:   defaultProxyRetryTTL,
		missTTL:    defaultProxyMissTTL,
		resolved:   make(map[netip.Addr]struct{}),
	}
	tp.refresh(false)

	lim := newMemRateLimiter()
	authTight := RateLimitAuth(lim, 2, log, tp)(okHandler)

	// Visitor A behind Cloudflare -> BFF (even with spoofed leftmost hop and cloudflared inner hop)
	// gets bucketed under real IP 198.51.100.11, NOT the BFF IP 172.31.250.3.
	for i := 1; i <= 3; i++ {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/forgot-password", nil)
		req.RemoteAddr = "172.31.250.3:50001"
		req.Header.Set("X-Forwarded-For", "1.2.3.4, 198.51.100.11, 10.42.0.9")
		authTight.ServeHTTP(rec, req)
		want := http.StatusOK
		if i == 3 {
			want = http.StatusTooManyRequests
		}
		if rec.Code != want {
			t.Fatalf("visitor A via BFF+cloudflared req %d: got %d, want %d", i, rec.Code, want)
		}
	}

	// Visitor B through the SAME BFF container gets an independent bucket (198.51.100.22).
	recB := httptest.NewRecorder()
	reqB := httptest.NewRequest(http.MethodPost, "/api/v1/auth/forgot-password", nil)
	reqB.RemoteAddr = "172.31.250.3:50002"
	reqB.Header.Set("X-Forwarded-For", "198.51.100.22")
	authTight.ServeHTTP(recB, reqB)
	if recB.Code != http.StatusOK {
		t.Fatalf("visitor B via same BFF: got %d, want 200 (counts=%v)", recB.Code, lim.counts)
	}

	// Direct traffic via trusted cloudflared peer resolves real client IP 198.51.100.33.
	recCF := httptest.NewRecorder()
	reqCF := httptest.NewRequest(http.MethodPost, "/api/v1/auth/forgot-password", nil)
	reqCF.RemoteAddr = "10.42.0.9:51000"
	reqCF.Header.Set("X-Forwarded-For", "9.9.9.9, 198.51.100.33")
	authTight.ServeHTTP(recCF, reqCF)
	if recCF.Code != http.StatusOK {
		t.Fatalf("direct via cloudflared: got %d, want 200", recCF.Code)
	}

	if lim.counts["rl:auth:ip:198.51.100.11"] != 2 ||
		lim.counts["rl:auth:ip:198.51.100.22"] != 1 ||
		lim.counts["rl:auth:ip:198.51.100.33"] != 1 ||
		lim.counts["rl:auth:ip:172.31.250.3"] != 0 ||
		lim.counts["rl:auth:ip:10.42.0.9"] != 0 {
		t.Fatalf("unexpected rate-limit buckets (must isolate per visitor IP, not BFF/cloudflared): %v", lim.counts)
	}
}
