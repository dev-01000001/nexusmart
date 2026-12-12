package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/security"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestT7_HandoffSecurity_GlobalRevocationRejectsRedeem(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	t.Run("ResetPasswordAfterCreateRejectsRedeem", func(t *testing.T) {
		t.Parallel()
		srv, st, _, pub, authMgr := newTestHarness(t)
		email := "t7-reset-handoff@example.com"
		userID := registerActiveUser(t, srv, pub, email, "0907771001")

		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:    email,
			Password: "Password123!",
		})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}

		cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, loginResp.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff: %v", err)
		}

		// Trigger global revocation via ForgotPassword + ResetPassword.
		if _, err := srv.ForgotPassword(ctx, &userv1.ForgotPasswordRequest{Email: email}); err != nil {
			t.Fatalf("ForgotPassword: %v", err)
		}
		resetTok := pub.passwordResetRequested[len(pub.passwordResetRequested)-1].ResetToken
		if _, err := srv.ResetPassword(ctx, &userv1.ResetPasswordRequest{
			Token:       resetTok,
			NewPassword: "NewStrongPass#2026!",
		}); err != nil {
			t.Fatalf("ResetPassword: %v", err)
		}

		// Redeeming the pre-revocation handoff code must be rejected with HANDOFF_INVALID.
		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after ResetPassword: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}

		// No active refresh token may have been minted for the user.
		active, err := st.ListActiveUserSessions(ctx, userID)
		if err != nil {
			t.Fatalf("ListActiveUserSessions: %v", err)
		}
		if len(active) != 0 {
			t.Fatalf("expected 0 active sessions after rejected redeem, got %d", len(active))
		}
	})

	t.Run("ChangePasswordKeepCurrentStillRejectsPreChangeHandoffViaRevokedBefore", func(t *testing.T) {
		t.Parallel()
		srv, _, _, pub, authMgr := newTestHarness(t)
		email := "t7-chpw-keep-handoff@example.com"
		registerActiveUser(t, srv, pub, email, "0907771002")

		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:    email,
			Password: "Password123!",
		})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		tokCtx := ctxWithToken(t, authMgr, loginResp.GetAccessToken())

		cr, err := srv.CreateLoginHandoff(tokCtx, &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff: %v", err)
		}

		// ChangePassword keeping current session keeps the refresh family alive,
		// but sets revoked_before >= source access token iat.
		if _, err := srv.ChangePassword(tokCtx, &userv1.ChangePasswordRequest{
			CurrentPassword:     "Password123!",
			NewPassword:         "ChangedStrongPass#2026!",
			CurrentRefreshToken: loginResp.GetRefreshToken(),
		}); err != nil {
			t.Fatalf("ChangePassword: %v", err)
		}

		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after ChangePassword(keep_current): want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}
	})

	t.Run("RevokedBeforeAtOrAfterSourceIATRejectsRedeemDirectly", func(t *testing.T) {
		t.Parallel()
		srv, _, sec, pub, authMgr := newTestHarness(t)
		email := "t7-revbefore-handoff@example.com"
		userID := registerActiveUser(t, srv, pub, email, "0907771003")

		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:    email,
			Password: "Password123!",
		})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		claims, err := authMgr.VerifyAccessToken(loginResp.GetAccessToken())
		if err != nil {
			t.Fatalf("VerifyAccessToken: %v", err)
		}

		cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, loginResp.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff: %v", err)
		}

		// Even with DB session untouched, setting revoked_before == source iat must reject redeem
		// instead of waiting past revoked_before.
		if err := sec.SetRevokedBefore(ctx, userID, claims.IssuedAt.Time.Unix(), 16*time.Minute); err != nil {
			t.Fatalf("SetRevokedBefore: %v", err)
		}

		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff with revoked_before == source_iat: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}
	})

	t.Run("AdminRoleChangeAfterCreateRejectsRedeem", func(t *testing.T) {
		t.Parallel()
		srv, st, _, pub, authMgr := newTestHarness(t)
		adminID := registerActiveUser(t, srv, pub, "t7-super@example.com", "0907771004")
		st.mu.Lock()
		adm := st.users[adminID]
		adm.Role = RoleSuperAdmin
		st.users[adminID] = adm
		st.mu.Unlock()

		email := "t7-role-handoff@example.com"
		userID := registerActiveUser(t, srv, pub, email, "0907771005")
		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:    email,
			Password: "Password123!",
		})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, loginResp.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff: %v", err)
		}

		if _, err := srv.AdminUpdateUserRole(ctxWithUser(adminID, RoleSuperAdmin, ""), &userv1.AdminUpdateUserRoleRequest{
			TargetUserId: userID,
			Role:         userv1.UserRole_USER_ROLE_OPS,
			Reason:       "T7 role change revocation check",
		}); err != nil {
			t.Fatalf("AdminUpdateUserRole: %v", err)
		}

		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after AdminUpdateUserRole: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}
	})
}

func TestT7_HandoffSecurity_RevokedOrExpiredSourceSessionRejected(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	t.Run("RevokeSessionBeforeCreateRejectsCreateEvenWithAnotherActiveDevice", func(t *testing.T) {
		t.Parallel()
		srv, _, _, pub, authMgr := newTestHarness(t)
		email := "t7-rev-before-create@example.com"
		registerActiveUser(t, srv, pub, email, "0907772001")

		devA, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!", UserAgent: "Device-A"})
		if err != nil {
			t.Fatalf("Login A: %v", err)
		}
		devB, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!", UserAgent: "Device-B"})
		if err != nil {
			t.Fatalf("Login B: %v", err)
		}

		// Device B revokes all other sessions (killing Device A's DB refresh family while Device B stays active).
		if _, err := srv.RevokeSession(ctxWithToken(t, authMgr, devB.GetAccessToken()), &userv1.RevokeSessionRequest{
			RevokeOthers:        true,
			CurrentRefreshToken: devB.GetRefreshToken(),
		}); err != nil {
			t.Fatalf("RevokeSession(revoke_others): %v", err)
		}

		// Device A's still-unexpired access token must NOT be allowed to spawn a new handoff code.
		if cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, devA.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("CreateLoginHandoff from revoked session: want Unauthenticated, got resp=%+v err=%v", cr, err)
		}
	})

	t.Run("RevokeSessionAfterCreateRejectsRedeemEvenWithAnotherActiveDevice", func(t *testing.T) {
		t.Parallel()
		srv, _, _, pub, authMgr := newTestHarness(t)
		email := "t7-rev-after-create@example.com"
		registerActiveUser(t, srv, pub, email, "0907772002")

		devA, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!", UserAgent: "Device-A"})
		if err != nil {
			t.Fatalf("Login A: %v", err)
		}
		devB, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!", UserAgent: "Device-B"})
		if err != nil {
			t.Fatalf("Login B: %v", err)
		}

		cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, devA.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff: %v", err)
		}

		// Device B revokes Device A's session before Device A's handoff code is redeemed.
		if _, err := srv.RevokeSession(ctxWithToken(t, authMgr, devB.GetAccessToken()), &userv1.RevokeSessionRequest{
			RevokeOthers:        true,
			CurrentRefreshToken: devB.GetRefreshToken(),
		}); err != nil {
			t.Fatalf("RevokeSession(revoke_others): %v", err)
		}

		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after source session revoked: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}
	})

	t.Run("LogoutAfterCreateRejectsRedeem", func(t *testing.T) {
		t.Parallel()
		srv, _, _, pub, authMgr := newTestHarness(t)
		email := "t7-logout-after-create@example.com"
		registerActiveUser(t, srv, pub, email, "0907772003")

		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		tokCtx := ctxWithToken(t, authMgr, loginResp.GetAccessToken())

		// Case 1: Logout with JTI only (no refresh_token passed) still revokes source_jti.
		cr1, err := srv.CreateLoginHandoff(tokCtx, &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff #1: %v", err)
		}
		if _, err := srv.Logout(tokCtx, &userv1.LogoutRequest{}); err != nil {
			t.Fatalf("Logout(jti-only): %v", err)
		}
		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr1.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after JTI-only Logout: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}

		// Case 2: Full Logout with refresh_token revokes both JTI and DB session family.
		login2, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
		if err != nil {
			t.Fatalf("Login #2: %v", err)
		}
		tok2Ctx := ctxWithToken(t, authMgr, login2.GetAccessToken())
		cr2, err := srv.CreateLoginHandoff(tok2Ctx, &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff #2: %v", err)
		}
		if _, err := srv.Logout(tok2Ctx, &userv1.LogoutRequest{RefreshToken: login2.GetRefreshToken()}); err != nil {
			t.Fatalf("Logout(full): %v", err)
		}
		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr2.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after full Logout: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}
	})

	t.Run("RefreshTokenReuseRevokesFamilyAndBlocksHandoff", func(t *testing.T) {
		t.Parallel()
		srv, _, _, pub, authMgr := newTestHarness(t)
		email := "t7-reuse-handoff@example.com"
		registerActiveUser(t, srv, pub, email, "0907772004")

		login1, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		ref2, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: login1.GetRefreshToken()})
		if err != nil {
			t.Fatalf("RefreshToken: %v", err)
		}

		// Mint handoff using the rotated access token before reuse happens.
		crBefore, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, ref2.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff before reuse: %v", err)
		}

		// Replay old refresh token -> triggers family revocation.
		if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: login1.GetRefreshToken()}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("expected Unauthenticated on refresh token reuse, got %v", err)
		}

		// Both pre-reuse handoff redeem AND new CreateLoginHandoff with ref2's access token must fail.
		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: crBefore.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after reuse revocation: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}
		if crAfter, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, ref2.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("CreateLoginHandoff after reuse revocation: want Unauthenticated, got resp=%+v err=%v", crAfter, err)
		}
	})

	t.Run("UnboundAccessTokenWithoutDBSessionRejected", func(t *testing.T) {
		t.Parallel()
		srv, _, _, pub, authMgr := newTestHarness(t)
		email := "t7-orphan-at@example.com"
		userID := registerActiveUser(t, srv, pub, email, "0907772005")

		// Mint a raw access token without any active DB session.
		rawTok, _, _, err := authMgr.SignAccessToken(userID, RoleBuyer, "")
		if err != nil {
			t.Fatalf("SignAccessToken: %v", err)
		}
		if cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, rawTok), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("CreateLoginHandoff with orphan access token: want Unauthenticated, got resp=%+v err=%v", cr, err)
		}
	})

	t.Run("ExpiredSourceSessionBeforeRedeemRejected", func(t *testing.T) {
		t.Parallel()
		srv, st, sec, pub, authMgr := newTestHarness(t)
		now := time.Now().UTC().Truncate(time.Second)
		srv.opts.Now = func() time.Time { return now }
		sec.nowFn = func() time.Time { return now }

		email := "t7-expired-src@example.com"
		registerActiveUser(t, srv, pub, email, "0907772006")
		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}

		// Shorten the source refresh token so it expires in 20 seconds (shorter than the 60s handoff TTL).
		rtHash := hashToken(loginResp.GetRefreshToken())
		st.mu.Lock()
		for id, rt := range st.refreshTokens {
			if rt.TokenHash == rtHash {
				rt.ExpiresAt = now.Add(20 * time.Second)
				st.refreshTokens[id] = rt
			}
		}
		st.mu.Unlock()

		cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, loginResp.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff: %v", err)
		}

		// Advance 25 seconds: handoff code itself is still within 60s TTL, but source session is expired!
		now = now.Add(25 * time.Second)
		if red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: "nexusmart.localhost",
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("RedeemLoginHandoff after source session expired: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", red, err)
		}
	})
}

func TestT7_HandoffSecurity_RedeemedSessionCappedToSourceRemainingTTL(t *testing.T) {
	t.Parallel()
	srv, st, sec, pub, authMgr := newTestHarness(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	srv.opts.Now = func() time.Time { return now }
	sec.nowFn = func() time.Time { return now }

	email := "t7-ttl-cap@example.com"
	registerActiveUser(t, srv, pub, email, "0907773001")
	loginResp, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}

	// Simulate an existing session that only has 2 hours remaining (instead of 7 days).
	sourceExpiry := now.Add(2 * time.Hour)
	rtHash := hashToken(loginResp.GetRefreshToken())
	st.mu.Lock()
	for id, rt := range st.refreshTokens {
		if rt.TokenHash == rtHash {
			rt.ExpiresAt = sourceExpiry
			st.refreshTokens[id] = rt
		}
	}
	st.mu.Unlock()

	cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, loginResp.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
		TargetHost: "nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("CreateLoginHandoff: %v", err)
	}

	red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code:      cr.GetCode(),
		Host:      "nexusmart.localhost",
		UserAgent: "Chrome/130",
	})
	if err != nil {
		t.Fatalf("RedeemLoginHandoff: %v", err)
	}

	redeemedRT, err := st.GetRefreshTokenByHash(ctx, hashToken(red.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(redeemed): %v", err)
	}
	if redeemedRT.ExpiresAt.After(sourceExpiry) {
		t.Fatalf("SECURITY: redeemed session expires_at=%s exceeds source session expires_at=%s",
			redeemedRT.ExpiresAt.Format(time.RFC3339), sourceExpiry.Format(time.RFC3339))
	}
	if !redeemedRT.ExpiresAt.Equal(sourceExpiry) {
		t.Fatalf("expected redeemed session expires_at=%s, got %s",
			sourceExpiry.Format(time.RFC3339), redeemedRT.ExpiresAt.Format(time.RFC3339))
	}

	// Chained handoff from the redeemed access token must also stay capped at sourceExpiry.
	cr2, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, red.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
		TargetHost: "nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("chained CreateLoginHandoff: %v", err)
	}
	red2, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code: cr2.GetCode(),
		Host: "nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("chained RedeemLoginHandoff: %v", err)
	}
	redeemedRT2, err := st.GetRefreshTokenByHash(ctx, hashToken(red2.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(chained): %v", err)
	}
	if redeemedRT2.ExpiresAt.After(sourceExpiry) {
		t.Fatalf("SECURITY: chained handoff expires_at=%s exceeds source session expires_at=%s",
			redeemedRT2.ExpiresAt.Format(time.RFC3339), sourceExpiry.Format(time.RFC3339))
	}

	// Legacy/incomplete Redis handoff record without SourceIAT/SourceSessionID/SourceJTI must fail closed.
	legacyCode := "legacy-code-without-session-binding"
	if err := sec.SaveLoginHandoff(ctx, hashToken(legacyCode), security.LoginHandoffRecord{
		UserID:     red.GetUser().GetId(),
		TargetHost: "nexusmart.localhost",
	}, time.Minute); err != nil {
		t.Fatalf("SaveLoginHandoff(legacy): %v", err)
	}
	if redLegacy, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code: legacyCode,
		Host: "nexusmart.localhost",
	}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
		t.Fatalf("legacy handoff without session binding: want InvalidArgument HANDOFF_INVALID, got resp=%+v err=%v", redLegacy, err)
	}
}

func TestT7_HandoffSecurity_NormalGoogleAndPostRevocationFlowsWork(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	t.Run("GoogleOAuthCrossHostHandoffFlow", func(t *testing.T) {
		t.Parallel()
		srv, st, _, _, authMgr := newTestHarness(t)
		now := time.Now().UTC().Truncate(time.Second)
		seedPublishedShopSiteForTest(t, st, uuid.NewString(), "t7-shop", "", ShopStatusActive, SiteStatusPublished, "", now)

		fakeGoogle := newFakeGoogleOIDCServer(t, "t7-client-id", "t7-client-secret")
		srv.googleOAuth = NewGoogleOAuthClient(GoogleOAuthConfig{
			ClientID:     "t7-client-id",
			ClientSecret: "t7-client-secret",
			TokenURL:     fakeGoogle.srv.URL + "/token",
			JWKSURL:      fakeGoogle.srv.URL + "/jwks",
			Issuer:       fakeGoogle.srv.URL,
		})
		fakeGoogle.mu.Lock()
		fakeGoogle.nextClaims = map[string]any{
			"iss":            fakeGoogle.srv.URL,
			"aud":            "t7-client-id",
			"sub":            "google-t7-sub-1",
			"email":          "t7-google@example.com",
			"email_verified": true,
			"name":           "T7 Google User",
			"nonce":          "t7-nonce-1",
			"exp":            time.Now().UTC().Add(10 * time.Minute).Unix(),
		}
		fakeGoogle.mu.Unlock()

		gResp, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
			Code:         "google-auth-code",
			CodeVerifier: "google-pkce-verifier",
			RedirectUri:  "https://nexusmart.localhost/api/auth/google/callback",
			Nonce:        "t7-nonce-1",
		})
		if err != nil {
			t.Fatalf("LoginWithGoogle: %v", err)
		}

		cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, gResp.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "t7-shop.nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff: %v", err)
		}

		red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code:      cr.GetCode(),
			Host:      "t7-shop.nexusmart.localhost",
			UserAgent: "Safari/18",
		})
		if err != nil {
			t.Fatalf("RedeemLoginHandoff: %v", err)
		}
		if red.GetUser().GetId() != gResp.GetUser().GetId() || red.GetAccessToken() == "" || red.GetRefreshToken() == "" {
			t.Fatalf("unexpected RedeemLoginHandoff response: %+v", red)
		}
		if _, err := srv.GetProfile(ctxWithToken(t, authMgr, red.GetAccessToken()), &userv1.GetProfileRequest{}); err != nil {
			t.Fatalf("GetProfile with redeemed token: %v", err)
		}
		if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: red.GetRefreshToken()}); err != nil {
			t.Fatalf("RefreshToken with redeemed refresh token: %v", err)
		}
	})

	t.Run("FreshLoginAfterResetPasswordCanStillHandoff", func(t *testing.T) {
		t.Parallel()
		srv, _, _, pub, authMgr := newTestHarness(t)
		email := "t7-post-reset-ok@example.com"
		registerActiveUser(t, srv, pub, email, "0907774001")

		// Reset password (sets revoked_before).
		if _, err := srv.ForgotPassword(ctx, &userv1.ForgotPasswordRequest{Email: email}); err != nil {
			t.Fatalf("ForgotPassword: %v", err)
		}
		resetTok := pub.passwordResetRequested[len(pub.passwordResetRequested)-1].ResetToken
		newPass := "FreshStrongPass#2026!"
		if _, err := srv.ResetPassword(ctx, &userv1.ResetPasswordRequest{
			Token:       resetTok,
			NewPassword: newPass,
		}); err != nil {
			t.Fatalf("ResetPassword: %v", err)
		}

		// Fresh login after reset waits past revoked_before and issues a new valid session.
		freshLogin, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:    email,
			Password: newPass,
		})
		if err != nil {
			t.Fatalf("fresh Login after ResetPassword: %v", err)
		}

		cr, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, freshLogin.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
			TargetHost: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("CreateLoginHandoff after fresh login: %v", err)
		}

		red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: "nexusmart.localhost",
		})
		if err != nil {
			t.Fatalf("RedeemLoginHandoff after fresh login: %v", err)
		}
		if _, err := srv.GetProfile(ctxWithToken(t, authMgr, red.GetAccessToken()), &userv1.GetProfileRequest{}); err != nil {
			t.Fatalf("GetProfile with post-reset redeemed token: %v", err)
		}
	})
}
