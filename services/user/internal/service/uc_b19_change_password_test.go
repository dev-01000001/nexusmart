package service

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCB19_ChangePasswordRPC(t *testing.T) {
	srv, store, _, pub, authMgr := newTestHarness(t)
	var logBuf bytes.Buffer
	srv.log = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))

	const (
		email    = "ucb19-user@example.com"
		oldPass  = "OldSecret#2026!"
		newPass  = "NewSecret#2026!"
		weakPass = "weak123"
	)

	regResp, err := srv.Register(context.Background(), &userv1.RegisterRequest{
		FullName: "Nguyen Van Doi Mat Khau",
		Email:    email,
		Phone:    "0905556677",
		Password: oldPass,
	})
	if err != nil {
		t.Fatalf("Register: %v", err)
	}
	userID := regResp.GetUserId()
	otp := pub.userRegistered[len(pub.userRegistered)-1].OTP
	if _, err := srv.VerifyOTP(context.Background(), &userv1.VerifyOTPRequest{Email: email, Otp: otp}); err != nil {
		t.Fatalf("VerifyOTP: %v", err)
	}

	loginResp, err := srv.Login(context.Background(), &userv1.LoginRequest{Email: email, Password: oldPass})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	userCtx := ctxWithToken(t, authMgr, loginResp.GetAccessToken())
	oldRefresh := loginResp.GetRefreshToken()

	t.Run("unauthenticated and service token rejected", func(t *testing.T) {
		if _, err := srv.ChangePassword(context.Background(), &userv1.ChangePasswordRequest{
			CurrentPassword: oldPass,
			NewPassword:     newPass,
		}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("unauthenticated: want Unauthenticated, got %v", err)
		}
		if _, err := srv.ChangePassword(ctxWithService("order-service"), &userv1.ChangePasswordRequest{
			CurrentPassword: oldPass,
			NewPassword:     newPass,
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("service token: want PermissionDenied, got %v", err)
		}
	})

	t.Run("missing current_password or weak new_password returns InvalidArgument", func(t *testing.T) {
		if _, err := srv.ChangePassword(userCtx, &userv1.ChangePasswordRequest{
			CurrentPassword: "",
			NewPassword:     newPass,
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("empty current_password: want InvalidArgument, got %v", err)
		}
		if _, err := srv.ChangePassword(userCtx, &userv1.ChangePasswordRequest{
			CurrentPassword: oldPass,
			NewPassword:     weakPass,
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("weak new_password: want InvalidArgument, got %v", err)
		}
	})

	t.Run("wrong current_password returns InvalidArgument INVALID_CURRENT_PASSWORD without revoking session", func(t *testing.T) {
		_, err := srv.ChangePassword(userCtx, &userv1.ChangePasswordRequest{
			CurrentPassword: "WrongPassword#999!",
			NewPassword:     newPass,
		})
		if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "INVALID_CURRENT_PASSWORD") {
			t.Fatalf("wrong current_password: want InvalidArgument(INVALID_CURRENT_PASSWORD), got %v", err)
		}
		// Session remains valid after wrong-password attempt.
		if _, gErr := srv.GetProfile(userCtx, &userv1.GetProfileRequest{}); gErr != nil {
			t.Fatalf("session should remain active after failed password check: %v", gErr)
		}
	})

	t.Run("valid change updates password, revokes all tokens, returns reauth_required=true, and never logs secrets", func(t *testing.T) {
		resp, err := srv.ChangePassword(userCtx, &userv1.ChangePasswordRequest{
			CurrentPassword: oldPass,
			NewPassword:     newPass,
		})
		if err != nil {
			t.Fatalf("ChangePassword: %v", err)
		}
		if !resp.GetOk() || !resp.GetReauthRequired() {
			t.Fatalf("want ok=true reauth_required=true, got %+v", resp)
		}

		// Old access token and old refresh token are immediately revoked.
		if _, err := srv.GetProfile(userCtx, &userv1.GetProfileRequest{}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("old access token after ChangePassword: want Unauthenticated, got %v", err)
		}
		if _, err := srv.RefreshToken(context.Background(), &userv1.RefreshTokenRequest{RefreshToken: oldRefresh}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("old refresh token after ChangePassword: want Unauthenticated, got %v", err)
		}

		// Old password rejected, new password succeeds.
		if _, err := srv.Login(context.Background(), &userv1.LoginRequest{Email: email, Password: oldPass}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("login with old password: want Unauthenticated, got %v", err)
		}
		if _, err := srv.Login(context.Background(), &userv1.LoginRequest{Email: email, Password: newPass}); err != nil {
			t.Fatalf("login with new password: %v", err)
		}

		// Activity log recorded without secrets; logs contain zero password plaintext.
		store.mu.Lock()
		var foundActivity bool
		for _, a := range store.userActivityLogs {
			if a.UserID == userID && a.EventType == ActivityEventPasswordChanged {
				foundActivity = true
				if strings.Contains(a.MetadataJSON, oldPass) || strings.Contains(a.MetadataJSON, newPass) {
					t.Fatalf("password leaked in activity metadata: %s", a.MetadataJSON)
				}
			}
		}
		store.mu.Unlock()
		if !foundActivity {
			t.Fatalf("expected password_changed activity log for user %s", userID)
		}
		if logs := logBuf.String(); strings.Contains(logs, oldPass) || strings.Contains(logs, newPass) || strings.Contains(logs, "WrongPassword#999!") {
			t.Fatalf("password leaked in structured logs: %s", logs)
		}
	})
}
