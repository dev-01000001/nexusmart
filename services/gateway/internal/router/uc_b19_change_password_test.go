package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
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

func TestUCB19_GatewayPostChangePassword(t *testing.T) {
	authMgr, err := authtest.NewManager("ucb19-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")

	uc := &changePasswordUserClient{}
	h := New(Dependencies{
		ServiceName:         "gateway-ucb19-test",
		AuthManager:         authMgr,
		Clients:             &clients.Clients{User: uc, Timeout: 5 * time.Second},
		RateLimiter:         newW2ARateLimiter(),
		RateLimitIPPerMin:   100,
		RateLimitUserPerMin: 100,
		RateLimitAuthPerMin: 2,
		Logger:              logger.New("gateway-test", logger.WithWriter(io.Discard)),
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
		for i, body := range []string{``, `{bad`, `{}`, `{"current_password":"","new_password":"NewSecret#2026!"}`, `{"current_password":"Old#1","new_password":""}`} {
			rec := doPost(buyerTok, body, "198.51.100.2"+string(rune('0'+i)))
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

	t.Run("enforces RateLimitAuth (429 on 3rd attempt within limit=2)", func(t *testing.T) {
		uc.err = nil
		const rlIP = "198.51.100.99"
		for attempt := 1; attempt <= 2; attempt++ {
			rec := doPost(buyerTok, `{"current_password":"Old#2026!","new_password":"New#2026!"}`, rlIP)
			if rec.Code != http.StatusOK {
				t.Fatalf("attempt %d: want 200, got %d body=%s", attempt, rec.Code, rec.Body.String())
			}
		}
		rec3 := doPost(buyerTok, `{"current_password":"Old#2026!","new_password":"New#2026!"}`, rlIP)
		if rec3.Code != http.StatusTooManyRequests {
			t.Fatalf("attempt 3: want 429 from RateLimitAuth, got %d body=%s", rec3.Code, rec3.Body.String())
		}
	})
}
