package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// fakeFacebookGraph serves /oauth/access_token and /me like the Graph API.
type fakeFacebookGraph struct {
	mu     sync.Mutex
	me     map[string]any // next /me payload
	srv    *httptest.Server
	secret string
}

func newFakeFacebookGraph(t *testing.T, appID, appSecret, redirectURI string) *fakeFacebookGraph {
	t.Helper()
	f := &fakeFacebookGraph{secret: appSecret}
	mux := http.NewServeMux()
	mux.HandleFunc("/oauth/access_token", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("client_id") != appID || q.Get("client_secret") != appSecret || q.Get("redirect_uri") != redirectURI {
			http.Error(w, `{"error":{"message":"bad client"}}`, http.StatusBadRequest)
			return
		}
		if q.Get("code") == "bad-code" {
			http.Error(w, `{"error":{"message":"code expired"}}`, http.StatusBadRequest)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "fb-token-" + q.Get("code"), "token_type": "bearer"})
	})
	mux.HandleFunc("/me", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		f.mu.Lock()
		defer f.mu.Unlock()
		mac := hmac.New(sha256.New, []byte(f.secret))
		mac.Write([]byte(q.Get("access_token")))
		if q.Get("appsecret_proof") != hex.EncodeToString(mac.Sum(nil)) {
			http.Error(w, `{"error":{"message":"bad proof"}}`, http.StatusBadRequest)
			return
		}
		_ = json.NewEncoder(w).Encode(f.me)
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeFacebookGraph) setMe(me map[string]any) {
	f.mu.Lock()
	f.me = me
	f.mu.Unlock()
}

func TestLoginWithFacebook(t *testing.T) {
	ctx := context.Background()
	const (
		appID       = "fb-app-1"
		appSecret   = "fb-secret-xyz"
		redirectURI = "https://nexusmart.localhost:3300/api/auth/facebook/callback"
	)

	t.Run("disabled without credentials", func(t *testing.T) {
		srv, _, _, _, _ := newTestHarness(t)
		srv.facebookOAuth = NewFacebookOAuthClient(FacebookOAuthConfig{})
		_, err := srv.LoginWithFacebook(ctx, &userv1.LoginWithFacebookRequest{Code: "c", RedirectUri: redirectURI})
		if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "OAUTH_DISABLED") {
			t.Fatalf("want FailedPrecondition OAUTH_DISABLED, got %v", err)
		}
	})

	graph := newFakeFacebookGraph(t, appID, appSecret, redirectURI)
	srv, st, _, pub, authMgr := newTestHarness(t)
	srv.facebookOAuth = NewFacebookOAuthClient(FacebookOAuthConfig{
		AppID:          appID,
		AppSecret:      appSecret,
		GraphURL:       graph.srv.URL,
		AttemptTimeout: 2 * time.Second,
		BaseBackoff:    time.Millisecond,
	})
	login := func(code string) (*userv1.LoginWithFacebookResponse, error) {
		return srv.LoginWithFacebook(ctx, &userv1.LoginWithFacebookRequest{Code: code, RedirectUri: redirectURI, UserAgent: "Chrome/131"})
	}

	// New user: passwordless ACTIVE buyer, usable access token.
	graph.setMe(map[string]any{"id": "fb-1", "name": "Tran Facebook", "email": "FB.User@Example.com"})
	r1, err := login("code-1")
	if err != nil {
		t.Fatalf("new facebook user: %v", err)
	}
	if !r1.GetIsNewUser() || r1.GetUser().GetEmail() != "fb.user@example.com" || r1.GetRefreshToken() == "" ||
		r1.GetUser().GetStatus() != userv1.UserStatus_USER_STATUS_ACTIVE {
		t.Fatalf("unexpected new user response: %+v", r1)
	}
	if _, err := srv.GetProfile(ctxWithToken(t, authMgr, r1.GetAccessToken()), &userv1.GetProfileRequest{}); err != nil {
		t.Fatalf("GetProfile with facebook JWT: %v", err)
	}
	// Session bound to the access token, so the storefront handoff works.
	if _, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, r1.GetAccessToken()), &userv1.CreateLoginHandoffRequest{TargetHost: "nexusmart.localhost"}); err != nil {
		t.Fatalf("CreateLoginHandoff after facebook login: %v", err)
	}

	// Repeat login by the same Facebook id, even with the email removed on Facebook.
	graph.setMe(map[string]any{"id": "fb-1", "name": "Tran Facebook"})
	r2, err := login("code-2")
	if err != nil || r2.GetIsNewUser() || r2.GetUser().GetId() != r1.GetUser().GetId() {
		t.Fatalf("repeat login: resp=%+v err=%v", r2, err)
	}

	// Email already used by another account: never auto-linked.
	registerActiveUser(t, srv, pub, "taken@example.com", "0907779911")
	graph.setMe(map[string]any{"id": "fb-2", "name": "Squatter", "email": "taken@example.com"})
	if _, err := login("code-3"); status.Code(err) != codes.AlreadyExists || !strings.Contains(err.Error(), "OAUTH_EMAIL_TAKEN") {
		t.Fatalf("email taken: want AlreadyExists OAUTH_EMAIL_TAKEN, got %v", err)
	}

	// No email on a first-time Facebook account.
	graph.setMe(map[string]any{"id": "fb-3", "name": "No Mail"})
	if _, err := login("code-4"); status.Code(err) != codes.PermissionDenied || !strings.Contains(err.Error(), "OAUTH_EMAIL_REQUIRED") {
		t.Fatalf("no email: want PermissionDenied OAUTH_EMAIL_REQUIRED, got %v", err)
	}

	// Locked linked account.
	st.mu.Lock()
	u := st.users[r1.GetUser().GetId()]
	u.Status = StatusLocked
	st.users[u.ID] = u
	st.mu.Unlock()
	graph.setMe(map[string]any{"id": "fb-1", "name": "Tran Facebook", "email": "fb.user@example.com"})
	if _, err := login("code-5"); status.Code(err) != codes.PermissionDenied || !strings.Contains(err.Error(), "ACCOUNT_LOCKED") {
		t.Fatalf("locked: want PermissionDenied ACCOUNT_LOCKED, got %v", err)
	}

	// Rejected code and wrong app secret (bad appsecret_proof) both fail as InvalidArgument.
	if _, err := login("bad-code"); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("bad code: want InvalidArgument, got %v", err)
	}
	graph.mu.Lock()
	graph.secret = "other-secret"
	graph.mu.Unlock()
	if _, err := login("code-6"); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("bad appsecret_proof: want InvalidArgument, got %v", err)
	}

	// Input validation.
	if _, err := srv.LoginWithFacebook(ctx, &userv1.LoginWithFacebookRequest{Code: "", RedirectUri: redirectURI}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("empty code: want InvalidArgument, got %v", err)
	}
	if _, err := srv.LoginWithFacebook(ctx, &userv1.LoginWithFacebookRequest{Code: "c", RedirectUri: "javascript:alert(1)"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("bad redirect: want InvalidArgument, got %v", err)
	}
}
