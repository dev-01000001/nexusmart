package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type changePasswordUserClient struct {
	userv1.UserServiceClient
	calls   int
	lastReq *userv1.ChangePasswordRequest
	resp    *userv1.ChangePasswordResponse
	err     error
}

func (c *changePasswordUserClient) ChangePassword(_ context.Context, in *userv1.ChangePasswordRequest, _ ...grpc.CallOption) (*userv1.ChangePasswordResponse, error) {
	c.calls++
	c.lastReq = in
	if c.err != nil {
		return nil, c.err
	}
	if c.resp != nil {
		return c.resp, nil
	}
	return &userv1.ChangePasswordResponse{Ok: true, ReauthRequired: true}, nil
}

func (c *changePasswordUserClient) ForgotPassword(_ context.Context, _ *userv1.ForgotPasswordRequest, _ ...grpc.CallOption) (*userv1.ForgotPasswordResponse, error) {
	return &userv1.ForgotPasswordResponse{}, nil
}

func TestUCB19_GatewayPostChangePassword(t *testing.T) {
	authMgr, err := authtest.NewManager("ucb19-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")
	buyer2Tok, _, _, _ := authMgr.SignAccessToken("buyer-2", "buyer", "")

	uc := &changePasswordUserClient{}
	h := New(Dependencies{
		ServiceName:                     "gateway-ucb19-test",
		AuthManager:                     authMgr,
		Clients:                         &clients.Clients{User: uc, Timeout: 5 * time.Second},
		RateLimiter:                     newW2ARateLimiter(),
		RateLimitIPPerMin:               100,
		RateLimitUserPerMin:             100,
		RateLimitAuthPerMin:             1,
		RateLimitPasswordChangePer15Min: 5,
		Logger:                          logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	doPost := func(token, body, remoteIP string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/users/me/password", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.RemoteAddr = remoteIP + ":12345"
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("unauthenticated returns 401", func(t *testing.T) {
		rec := doPost("", `{"current_password":"a","new_password":"NewSecret#2026!"}`, "198.51.100.10")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated: want 401, got %d body=%s", rec.Code, rec.Body.String())
		}
		if uc.calls != 0 {
			t.Fatalf("expected 0 gRPC calls, got %d", uc.calls)
		}
	})

	t.Run("invalid body returns 400 without calling gRPC", func(t *testing.T) {
		invalidTok, _, _, _ := authMgr.SignAccessToken("buyer-invalid-body", "buyer", "")
		for i, body := range []string{``, `{bad`, `{}`, `{"current_password":"","new_password":"NewSecret#2026!"}`, `{"current_password":"Old#1","new_password":""}`} {
			rec := doPost(invalidTok, body, "198.51.100.2"+string(rune('0'+i)))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%q: want 400, got %d body=%s", body, rec.Code, rec.Body.String())
			}
		}
		if uc.calls != 0 {
			t.Fatalf("expected 0 gRPC calls on invalid bodies, got %d", uc.calls)
		}
	})

	t.Run("valid request preserves exact password bytes and returns ok + reauth_required", func(t *testing.T) {
		uc.err = nil
		rec := doPost(buyerTok, `{"current_password":" Old#2026! ","new_password":" New#2026! "}`, "198.51.100.30")
		if rec.Code != http.StatusOK {
			t.Fatalf("valid change password: want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if uc.calls != 1 {
			t.Fatalf("expected 1 gRPC call, got %d", uc.calls)
		}
		if uc.lastReq.GetCurrentPassword() != " Old#2026! " || uc.lastReq.GetNewPassword() != " New#2026! " {
			t.Fatalf("passwords must not be trimmed: got cur=%q new=%q", uc.lastReq.GetCurrentPassword(), uc.lastReq.GetNewPassword())
		}
		var out struct {
			OK             bool `json:"ok"`
			ReauthRequired bool `json:"reauth_required"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if !out.OK || !out.ReauthRequired {
			t.Fatalf("want ok=true reauth_required=true, got %+v", out)
		}
	})

	t.Run("wrong current_password maps to 400 INVALID_CURRENT_PASSWORD", func(t *testing.T) {
		uc.err = status.Error(codes.InvalidArgument, "INVALID_CURRENT_PASSWORD: current password is incorrect")
		rec := doPost(buyerTok, `{"current_password":"Wrong#1","new_password":"NewSecret#2026!"}`, "198.51.100.40")
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("wrong password: want 400, got %d body=%s", rec.Code, rec.Body.String())
		}
		var errEnv struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &errEnv); err != nil {
			t.Fatalf("decode error: %v", err)
		}
		if errEnv.Error.Code != "INVALID_CURRENT_PASSWORD" {
			t.Fatalf("want error.code=INVALID_CURRENT_PASSWORD, got %q body=%s", errEnv.Error.Code, rec.Body.String())
		}
	})

	t.Run("enforces per-user RateLimitPasswordChange with Retry-After and isolates users & RateLimitAuth on shared BFF IP", func(t *testing.T) {
		uc.err = nil
		const sharedBFFIP = "172.31.250.2"

		// Exhaust IP-based RateLimitAuth (limit=1) via forgot-password on the shared BFF IP.
		for attempt := 1; attempt <= 2; attempt++ {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/forgot-password", strings.NewReader(`{"email":"someone@example.com"}`))
			req.Header.Set("Content-Type", "application/json")
			req.RemoteAddr = sharedBFFIP + ":44300"
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if attempt == 2 && rec.Code != http.StatusTooManyRequests {
				t.Fatalf("forgot-password attempt 2: want 429 from RateLimitAuth, got %d body=%s", rec.Code, rec.Body.String())
			}
		}

		// Use a fresh user so prior subtests' counts don't mix.
		buyer3Tok, _, _, _ := authMgr.SignAccessToken("buyer-3", "buyer", "")
		for attempt := 1; attempt <= 5; attempt++ {
			// Rotate IPs across attempts to confirm throttling is keyed by user_id, not IP.
			ip := sharedBFFIP
			if attempt%2 == 0 {
				ip = "198.51.100." + strconv.Itoa(80+attempt)
			}
			rec := doPost(buyer3Tok, `{"current_password":"Old#2026!","new_password":"New#2026!"}`, ip)
			if rec.Code != http.StatusOK {
				t.Fatalf("buyer-3 attempt %d: want 200, got %d body=%s", attempt, rec.Code, rec.Body.String())
			}
		}
		rec6 := doPost(buyer3Tok, `{"current_password":"Old#2026!","new_password":"New#2026!"}`, "198.51.100.199")
		if rec6.Code != http.StatusTooManyRequests {
			t.Fatalf("buyer-3 attempt 6: want 429 from RateLimitPasswordChange, got %d body=%s", rec6.Code, rec6.Body.String())
		}
		if sec, err := strconv.Atoi(rec6.Header().Get("Retry-After")); err != nil || sec < 1 {
			t.Fatalf("Retry-After header = %q, want positive integer", rec6.Header().Get("Retry-After"))
		}

		// Another user on the SAME shared BFF IP is NOT throttled by buyer-3 or forgot-password.
		recOther := doPost(buyer2Tok, `{"current_password":"Old#2026!","new_password":"New#2026!"}`, sharedBFFIP)
		if recOther.Code != http.StatusOK {
			t.Fatalf("buyer-2 on shared BFF IP: want 200, got %d body=%s", recOther.Code, recOther.Body.String())
		}
	})

	t.Run("maps user service ResourceExhausted lockout to 429 RESOURCE_EXHAUSTED", func(t *testing.T) {
		buyer4Tok, _, _, _ := authMgr.SignAccessToken("buyer-4", "buyer", "")
		uc.err = status.Error(codes.ResourceExhausted, "quá nhiều lần nhập sai mật khẩu hiện tại, vui lòng thử lại sau")
		rec := doPost(buyer4Tok, `{"current_password":"Old#2026!","new_password":"New#2026!"}`, "172.31.250.2")
		if rec.Code != http.StatusTooManyRequests {
			t.Fatalf("locked change password: want 429, got %d body=%s", rec.Code, rec.Body.String())
		}
		var errEnv struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &errEnv); err != nil {
			t.Fatalf("decode error: %v", err)
		}
		if errEnv.Error.Code != "RESOURCE_EXHAUSTED" {
			t.Fatalf("want error.code=RESOURCE_EXHAUSTED, got %q body=%s", errEnv.Error.Code, rec.Body.String())
		}
	})
}
