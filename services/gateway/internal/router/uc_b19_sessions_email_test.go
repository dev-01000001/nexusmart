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
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type ucB19SessionsEmailUserClient struct {
	userv1.UserServiceClient
	lastLoginReq        *userv1.LoginRequest
	lastRefreshReq      *userv1.RefreshTokenRequest
	lastListSessionsReq *userv1.ListSessionsRequest
	lastRevokeReq       *userv1.RevokeSessionRequest
	lastEmailOTPReq     *userv1.RequestEmailOTPRequest
	lastVerifyEmailReq  *userv1.VerifyEmailOTPRequest
}

func (c *ucB19SessionsEmailUserClient) Login(_ context.Context, in *userv1.LoginRequest, _ ...grpc.CallOption) (*userv1.LoginResponse, error) {
	c.lastLoginReq = in
	return &userv1.LoginResponse{
		AccessToken:      "acc-tok",
		RefreshToken:     "ref-tok",
		ExpiresInSeconds: 900,
		User:             &userv1.User{Id: "u-1", Email: in.GetEmail()},
	}, nil
}

func (c *ucB19SessionsEmailUserClient) RefreshToken(_ context.Context, in *userv1.RefreshTokenRequest, _ ...grpc.CallOption) (*userv1.RefreshTokenResponse, error) {
	c.lastRefreshReq = in
	return &userv1.RefreshTokenResponse{
		AccessToken:      "acc-tok-2",
		RefreshToken:     "ref-tok-2",
		ExpiresInSeconds: 900,
	}, nil
}

func (c *ucB19SessionsEmailUserClient) ListSessions(_ context.Context, in *userv1.ListSessionsRequest, _ ...grpc.CallOption) (*userv1.ListSessionsResponse, error) {
	c.lastListSessionsReq = in
	now := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	return &userv1.ListSessionsResponse{
		Sessions: []*userv1.UserSession{
			{
				SessionId:  "11111111-1111-4111-8111-111111111111",
				UserAgent:  "Chrome/131.0",
				IpAddress:  "203.0.113.10",
				CreatedAt:  timestamppb.New(now),
				LastUsedAt: timestamppb.New(now),
				ExpiresAt:  timestamppb.New(now.Add(7 * 24 * time.Hour)),
				IsCurrent:  true,
			},
		},
	}, nil
}

func (c *ucB19SessionsEmailUserClient) RevokeSession(_ context.Context, in *userv1.RevokeSessionRequest, _ ...grpc.CallOption) (*userv1.RevokeSessionResponse, error) {
	c.lastRevokeReq = in
	return &userv1.RevokeSessionResponse{Ok: true, RevokedCount: 1}, nil
}

func (c *ucB19SessionsEmailUserClient) RequestEmailOTP(_ context.Context, in *userv1.RequestEmailOTPRequest, _ ...grpc.CallOption) (*userv1.RequestEmailOTPResponse, error) {
	c.lastEmailOTPReq = in
	return &userv1.RequestEmailOTPResponse{
		Sent:              true,
		ExpiresInSeconds:  300,
		RetryAfterSeconds: 60,
		EmailMasked:       "ne***l@nexusmart.vn",
	}, nil
}

func (c *ucB19SessionsEmailUserClient) VerifyEmailOTP(_ context.Context, in *userv1.VerifyEmailOTPRequest, _ ...grpc.CallOption) (*userv1.VerifyEmailOTPResponse, error) {
	c.lastVerifyEmailReq = in
	return &userv1.VerifyEmailOTPResponse{
		Verified: true,
		User: &userv1.User{
			Id:    "11111111-1111-4111-8111-111111111111",
			Email: in.GetNewEmail(),
			Role:  userv1.UserRole_USER_ROLE_BUYER,
		},
	}, nil
}

func TestUCB19GatewaySessionsAndEmailOTPRoutes(t *testing.T) {
	authMgr, err := authtest.NewManager("uc-b19-gw-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("11111111-1111-4111-8111-111111111111", auth.RoleBuyer, "")
	uc := &ucB19SessionsEmailUserClient{}

	h := New(Dependencies{
		ServiceName: "gateway-b19-test",
		Clients: &clients.Clients{
			User:    uc,
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		Logger:      logger.New("gateway-b19-test", logger.WithWriter(io.Discard)),
	})

	// 1. Login forwards User-Agent.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"email":"a@b.vn","password":"secret"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0 Chrome/131")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || uc.lastLoginReq.GetUserAgent() != "Mozilla/5.0 Chrome/131" {
		t.Fatalf("login UA forward: code=%d ua=%q", rec.Code, uc.lastLoginReq.GetUserAgent())
	}

	// 2. Refresh forwards User-Agent.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/auth/refresh", strings.NewReader(`{"refresh_token":"ref-1"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0 Safari/18")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || uc.lastRefreshReq.GetUserAgent() != "Mozilla/5.0 Safari/18" {
		t.Fatalf("refresh UA forward: code=%d ua=%q", rec.Code, uc.lastRefreshReq.GetUserAgent())
	}

	// 3. Unauthenticated GET /users/me/sessions -> 401.
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/users/me/sessions", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated sessions: want 401, got %d", rec.Code)
	}

	// 4. Authenticated GET /users/me/sessions forwards X-Refresh-Token header.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/v1/users/me/sessions", nil)
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	req.Header.Set("X-Refresh-Token", "cur-ref-tok")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || uc.lastListSessionsReq.GetCurrentRefreshToken() != "cur-ref-tok" {
		t.Fatalf("GET sessions: code=%d req=%+v body=%s", rec.Code, uc.lastListSessionsReq, rec.Body.String())
	}

	// 5. DELETE /users/me/sessions/{id} validates UUID and calls RevokeSession.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/v1/users/me/sessions/bad-id", nil)
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid session UUID DELETE: want 400, got %d", rec.Code)
	}

	const sessID = "22222222-2222-4222-8222-222222222222"
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/v1/users/me/sessions/"+sessID, nil)
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	req.Header.Set("X-Refresh-Token", "cur-ref-tok")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || uc.lastRevokeReq.GetSessionId() != sessID || uc.lastRevokeReq.GetRevokeOthers() {
		t.Fatalf("DELETE session: code=%d req=%+v", rec.Code, uc.lastRevokeReq)
	}

	// 6. POST /users/me/sessions/revoke-others.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/users/me/sessions/revoke-others", nil)
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	req.Header.Set("X-Refresh-Token", "cur-ref-tok")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !uc.lastRevokeReq.GetRevokeOthers() || uc.lastRevokeReq.GetCurrentRefreshToken() != "cur-ref-tok" {
		t.Fatalf("POST revoke-others: code=%d req=%+v", rec.Code, uc.lastRevokeReq)
	}

	// 7. POST /users/me/email/otp & /users/me/email/verify.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/users/me/email/otp", strings.NewReader(`{"new_email":"new@nexusmart.vn"}`))
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("POST email/otp without current_password: want 400, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/users/me/email/otp", strings.NewReader(`{"new_email":"new@nexusmart.vn","current_password":"StrongPass123!"}`))
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || uc.lastEmailOTPReq.GetNewEmail() != "new@nexusmart.vn" || uc.lastEmailOTPReq.GetCurrentPassword() != "StrongPass123!" {
		t.Fatalf("POST email/otp: code=%d req=%+v", rec.Code, uc.lastEmailOTPReq)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/users/me/email/verify", strings.NewReader(`{"new_email":"new@nexusmart.vn","otp":"123456"}`))
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || uc.lastVerifyEmailReq.GetOtp() != "123456" {
		t.Fatalf("POST email/verify: code=%d req=%+v", rec.Code, uc.lastVerifyEmailReq)
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out["verified"] != true {
		t.Fatalf("email/verify json: out=%+v err=%v", out, err)
	}
}
