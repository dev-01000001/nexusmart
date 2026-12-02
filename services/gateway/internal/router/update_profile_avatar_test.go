package router

import (
	"context"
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
)

type updateProfileUserClient struct {
	userv1.UserServiceClient
	calls   int
	lastReq *userv1.UpdateProfileRequest
}

func (c *updateProfileUserClient) UpdateProfile(_ context.Context, in *userv1.UpdateProfileRequest, _ ...grpc.CallOption) (*userv1.UpdateProfileResponse, error) {
	c.calls++
	c.lastReq = in
	avatar := in.GetAvatarUrl()
	if in.GetClearAvatarUrl() {
		avatar = ""
	}
	return &userv1.UpdateProfileResponse{
		User: &userv1.User{
			Id:        in.GetUserId(),
			FullName:  in.GetFullName(),
			Phone:     in.GetPhone(),
			AvatarUrl: avatar,
		},
	}, nil
}

func TestGatewayPatchUsersMe_ClearAvatarURL(t *testing.T) {
	authMgr, err := authtest.NewManager("avatar-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-avatar-1", "buyer", "")

	uc := &updateProfileUserClient{}
	h := New(Dependencies{
		ServiceName:         "gateway-avatar-test",
		AuthManager:         authMgr,
		Clients:             &clients.Clients{User: uc, Timeout: 5 * time.Second},
		RateLimiter:         newW2ARateLimiter(),
		RateLimitIPPerMin:   100,
		RateLimitUserPerMin: 100,
		Logger:              logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	doPatch := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/users/me", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+buyerTok)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("omitted avatar_url keeps ClearAvatarUrl=false", func(t *testing.T) {
		rec := doPatch(`{"full_name":"Nguyen Van A"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if uc.lastReq.GetClearAvatarUrl() || uc.lastReq.GetAvatarUrl() != "" {
			t.Fatalf("omitted avatar_url: got avatar=%q clear=%v, want (\"\", false)",
				uc.lastReq.GetAvatarUrl(), uc.lastReq.GetClearAvatarUrl())
		}
	})

	t.Run("empty string avatar_url sets ClearAvatarUrl=true", func(t *testing.T) {
		rec := doPatch(`{"full_name":"Nguyen Van A","avatar_url":""}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if !uc.lastReq.GetClearAvatarUrl() || uc.lastReq.GetAvatarUrl() != "" {
			t.Fatalf("empty avatar_url: got avatar=%q clear=%v, want (\"\", true)",
				uc.lastReq.GetAvatarUrl(), uc.lastReq.GetClearAvatarUrl())
		}
	})

	t.Run("whitespace-only avatar_url sets ClearAvatarUrl=true", func(t *testing.T) {
		rec := doPatch(`{"avatar_url":"   "}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if !uc.lastReq.GetClearAvatarUrl() || uc.lastReq.GetAvatarUrl() != "" {
			t.Fatalf("whitespace avatar_url: got avatar=%q clear=%v, want (\"\", true)",
				uc.lastReq.GetAvatarUrl(), uc.lastReq.GetClearAvatarUrl())
		}
	})

	t.Run("null avatar_url sets ClearAvatarUrl=true", func(t *testing.T) {
		rec := doPatch(`{"avatar_url":null}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if !uc.lastReq.GetClearAvatarUrl() || uc.lastReq.GetAvatarUrl() != "" {
			t.Fatalf("null avatar_url: got avatar=%q clear=%v, want (\"\", true)",
				uc.lastReq.GetAvatarUrl(), uc.lastReq.GetClearAvatarUrl())
		}
	})

	t.Run("non-empty avatar_url passes URL with ClearAvatarUrl=false", func(t *testing.T) {
		const url = "https://cdn.example.com/avatars/new.jpg"
		rec := doPatch(`{"avatar_url":"` + url + `"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if uc.lastReq.GetClearAvatarUrl() || uc.lastReq.GetAvatarUrl() != url {
			t.Fatalf("non-empty avatar_url: got avatar=%q clear=%v, want (%q, false)",
				uc.lastReq.GetAvatarUrl(), uc.lastReq.GetClearAvatarUrl(), url)
		}
	})

	t.Run("non-string avatar_url returns 400", func(t *testing.T) {
		beforeCalls := uc.calls
		rec := doPatch(`{"avatar_url":123}`)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("non-string avatar_url: want 400, got %d body=%s", rec.Code, rec.Body.String())
		}
		if uc.calls != beforeCalls {
			t.Fatalf("invalid avatar_url must not call gRPC")
		}
	})
}
