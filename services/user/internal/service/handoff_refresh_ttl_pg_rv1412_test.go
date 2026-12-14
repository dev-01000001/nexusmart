package service

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
)

func TestRV1412_PG_RefreshTokenExpiresCapAt(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_USER_DB_URL")) == "" {
		t.Skip("set TEST_USER_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations (1st): %v", err)
	}
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations (2nd idempotent): %v", err)
	}

	// Verify migration 0021 added nullable expires_cap_at column on refresh_tokens.
	var isNullable string
	if err := pool.QueryRow(ctx, `
		SELECT is_nullable
		FROM information_schema.columns
		WHERE table_name = 'refresh_tokens' AND column_name = 'expires_cap_at'
	`).Scan(&isNullable); err != nil {
		t.Fatalf("query information_schema for refresh_tokens.expires_cap_at: %v", err)
	}
	if isNullable != "YES" {
		t.Fatalf("refresh_tokens.expires_cap_at is_nullable = %q, want YES", isNullable)
	}

	now := time.Now().UTC().Truncate(time.Second).Add(-2 * time.Minute)
	srv, pgStore, pub := newPGTestServer(t, pool, Options{
		Now:            func() time.Time { return now },
		SiteRootDomain: "nexusmart.localhost",
	})

	// 1. Direct SQL round-trip for CreateRefreshToken / GetRefreshTokenByHash / ListActiveUserSessions
	// with both NULL (normal session) and non-NULL (handoff session) expires_cap_at.
	sqlUserID := uuid.NewString()
	if _, err := pool.Exec(ctx, `
		INSERT INTO users (id, full_name, email, phone, password_hash, role, status)
		VALUES ($1, 'PG Cap SQL User', $2, '', 'hash', 'buyer', 'ACTIVE')
	`, sqlUserID, "pg-rv1412-sql-"+sqlUserID[:8]+"@example.com"); err != nil {
		t.Fatalf("insert sql test user: %v", err)
	}

	normalExp := now.Add(7 * 24 * time.Hour)
	normalHash := hashToken("pg-rv1412-normal-tok-" + uuid.NewString())
	createdNormal, err := pgStore.CreateRefreshToken(ctx, db.CreateRefreshTokenParams{
		ID:         uuid.NewString(),
		UserID:     sqlUserID,
		FamilyID:   uuid.NewString(),
		TokenHash:  normalHash,
		ExpiresAt:  normalExp,
		UserAgent:  "NormalBrowser/1.0",
		IPAddress:  "127.0.0.1",
		LastUsedAt: now,
	})
	if err != nil {
		t.Fatalf("CreateRefreshToken(normal): %v", err)
	}
	if createdNormal.ExpiresCapAt != nil {
		t.Fatalf("created normal token expires_cap_at = %v, want nil", createdNormal.ExpiresCapAt)
	}

	capAt := now.Add(2 * time.Hour)
	handoffHash := hashToken("pg-rv1412-handoff-tok-" + uuid.NewString())
	createdHandoff, err := pgStore.CreateRefreshToken(ctx, db.CreateRefreshTokenParams{
		ID:           uuid.NewString(),
		UserID:       sqlUserID,
		FamilyID:     uuid.NewString(),
		TokenHash:    handoffHash,
		ExpiresAt:    capAt,
		ExpiresCapAt: &capAt,
		UserAgent:    "HandoffBrowser/1.0",
		IPAddress:    "127.0.0.1",
		LastUsedAt:   now,
	})
	if err != nil {
		t.Fatalf("CreateRefreshToken(handoff): %v", err)
	}
	if createdHandoff.ExpiresCapAt == nil || !createdHandoff.ExpiresCapAt.UTC().Equal(capAt) {
		t.Fatalf("created handoff token expires_cap_at = %v, want %s", createdHandoff.ExpiresCapAt, capAt.Format(time.RFC3339))
	}

	gotNormal, err := pgStore.GetRefreshTokenByHash(ctx, normalHash)
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(normal): %v", err)
	}
	if gotNormal.ExpiresCapAt != nil {
		t.Fatalf("fetched normal token expires_cap_at = %v, want nil", gotNormal.ExpiresCapAt)
	}

	gotHandoff, err := pgStore.GetRefreshTokenByHash(ctx, handoffHash)
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(handoff): %v", err)
	}
	if gotHandoff.ExpiresCapAt == nil || !gotHandoff.ExpiresCapAt.UTC().Equal(capAt) {
		t.Fatalf("fetched handoff token expires_cap_at = %v, want %s", gotHandoff.ExpiresCapAt, capAt.Format(time.RFC3339))
	}

	activeSessions, err := pgStore.ListActiveUserSessions(ctx, sqlUserID)
	if err != nil {
		t.Fatalf("ListActiveUserSessions: %v", err)
	}
	if len(activeSessions) != 2 {
		t.Fatalf("ListActiveUserSessions count = %d, want 2", len(activeSessions))
	}
	var seenNormal, seenHandoff bool
	for _, s := range activeSessions {
		switch s.ID {
		case createdNormal.ID:
			seenNormal = true
			if s.ExpiresCapAt != nil {
				t.Fatalf("ListActiveUserSessions normal expires_cap_at = %v, want nil", s.ExpiresCapAt)
			}
		case createdHandoff.ID:
			seenHandoff = true
			if s.ExpiresCapAt == nil || !s.ExpiresCapAt.UTC().Equal(capAt) {
				t.Fatalf("ListActiveUserSessions handoff expires_cap_at = %v, want %s", s.ExpiresCapAt, capAt.Format(time.RFC3339))
			}
		}
	}
	if !seenNormal || !seenHandoff {
		t.Fatalf("ListActiveUserSessions missing expected rows: seenNormal=%v seenHandoff=%v", seenNormal, seenHandoff)
	}

	// 2. End-to-end handoff + RefreshToken + ChangePassword on real Postgres preserves expires_cap_at,
	// while normal Login + RefreshToken keeps sliding 7-day expiry with NULL expires_cap_at.
	email := "pg-rv1412-e2e-" + uuid.NewString()[:8] + "@example.com"
	registerActiveUser(t, srv, pub, email, "0907779101")

	loginResp, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	sourceExpiry := now.Add(2 * time.Hour)
	if _, err := pool.Exec(ctx, `UPDATE refresh_tokens SET expires_at = $1 WHERE token_hash = $2`,
		sourceExpiry, hashToken(loginResp.GetRefreshToken())); err != nil {
		t.Fatalf("shorten source refresh token expiry: %v", err)
	}

	cr, err := srv.CreateLoginHandoff(ctxWithToken(t, srv.authMgr, loginResp.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
		TargetHost: "nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("CreateLoginHandoff: %v", err)
	}
	red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code: cr.GetCode(),
		Host: "nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("RedeemLoginHandoff: %v", err)
	}

	now = now.Add(time.Second)
	ref, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: red.GetRefreshToken()})
	if err != nil {
		t.Fatalf("RefreshToken(handoff): %v", err)
	}
	rotatedHandoff, err := pgStore.GetRefreshTokenByHash(ctx, hashToken(ref.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(rotated handoff): %v", err)
	}
	if rotatedHandoff.ExpiresAt.UTC().After(sourceExpiry) || !rotatedHandoff.ExpiresAt.UTC().Equal(sourceExpiry) {
		t.Fatalf("PG rotated handoff expires_at = %s, want %s", rotatedHandoff.ExpiresAt.UTC().Format(time.RFC3339), sourceExpiry.Format(time.RFC3339))
	}
	if rotatedHandoff.ExpiresCapAt == nil || !rotatedHandoff.ExpiresCapAt.UTC().Equal(sourceExpiry) {
		t.Fatalf("PG rotated handoff expires_cap_at = %v, want %s", rotatedHandoff.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}

	chpwResp, err := srv.ChangePassword(ctxWithToken(t, srv.authMgr, ref.GetAccessToken()), &userv1.ChangePasswordRequest{
		CurrentPassword:     "Password123!",
		NewPassword:         "StrongPGPass#2026!",
		CurrentRefreshToken: ref.GetRefreshToken(),
	})
	if err != nil {
		t.Fatalf("ChangePassword(handoff keep session): %v", err)
	}
	if !chpwResp.GetOk() || chpwResp.GetReauthRequired() || chpwResp.GetRefreshToken() == "" {
		t.Fatalf("expected kept handoff session on PG ChangePassword, got %+v", chpwResp)
	}
	keptHandoff, err := pgStore.GetRefreshTokenByHash(ctx, hashToken(chpwResp.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(kept handoff): %v", err)
	}
	if keptHandoff.ExpiresAt.UTC().After(sourceExpiry) || !keptHandoff.ExpiresAt.UTC().Equal(sourceExpiry) {
		t.Fatalf("PG kept handoff expires_at = %s, want %s", keptHandoff.ExpiresAt.UTC().Format(time.RFC3339), sourceExpiry.Format(time.RFC3339))
	}
	if keptHandoff.ExpiresCapAt == nil || !keptHandoff.ExpiresCapAt.UTC().Equal(sourceExpiry) {
		t.Fatalf("PG kept handoff expires_cap_at = %v, want %s", keptHandoff.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}

	// Normal login after password change must still slide 7 days with NULL expires_cap_at.
	normalLogin, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "StrongPGPass#2026!"})
	if err != nil {
		t.Fatalf("normal Login: %v", err)
	}
	initialNormal, err := pgStore.GetRefreshTokenByHash(ctx, hashToken(normalLogin.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(initial normal): %v", err)
	}
	if initialNormal.ExpiresCapAt != nil {
		t.Fatalf("PG initial normal expires_cap_at = %v, want nil", initialNormal.ExpiresCapAt)
	}
	now = now.Add(time.Minute)
	normalRef, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: normalLogin.GetRefreshToken()})
	if err != nil {
		t.Fatalf("normal RefreshToken: %v", err)
	}
	rotatedNormal, err := pgStore.GetRefreshTokenByHash(ctx, hashToken(normalRef.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(rotated normal): %v", err)
	}
	wantNormalExp := now.Add(7 * 24 * time.Hour)
	if !rotatedNormal.ExpiresAt.UTC().Equal(wantNormalExp) || !rotatedNormal.ExpiresAt.After(initialNormal.ExpiresAt) {
		t.Fatalf("PG rotated normal expires_at = %s (initial %s), want sliding %s",
			rotatedNormal.ExpiresAt.UTC().Format(time.RFC3339),
			initialNormal.ExpiresAt.UTC().Format(time.RFC3339),
			wantNormalExp.Format(time.RFC3339),
		)
	}
	if rotatedNormal.ExpiresCapAt != nil {
		t.Fatalf("PG rotated normal expires_cap_at = %v, want nil", rotatedNormal.ExpiresCapAt)
	}
}
