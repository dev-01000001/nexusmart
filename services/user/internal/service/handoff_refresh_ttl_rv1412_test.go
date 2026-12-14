package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestRV1412_HandoffRefreshTokenRespectsSourceSessionTTLCap(t *testing.T) {
	t.Parallel()
	srv, st, sec, pub, authMgr := newTestHarness(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	srv.opts.Now = func() time.Time { return now }
	sec.nowFn = func() time.Time { return now }

	email := "rv1412-handoff-refresh@example.com"
	registerActiveUser(t, srv, pub, email, "0907779001")
	loginResp, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}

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
		Code: cr.GetCode(),
		Host: "nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("RedeemLoginHandoff: %v", err)
	}
	redeemedRT, err := st.GetRefreshTokenByHash(ctx, hashToken(red.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(redeemed): %v", err)
	}
	if !redeemedRT.ExpiresAt.Equal(sourceExpiry) {
		t.Fatalf("redeemed expires_at = %s, want %s", redeemedRT.ExpiresAt.Format(time.RFC3339), sourceExpiry.Format(time.RFC3339))
	}
	if redeemedRT.ExpiresCapAt == nil || !redeemedRT.ExpiresCapAt.Equal(sourceExpiry) {
		t.Fatalf("redeemed expires_cap_at = %v, want %s", redeemedRT.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}

	// First rotation 1 second later must keep expiry <= sourceExpiry.
	now = now.Add(time.Second)
	ref1, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: red.GetRefreshToken()})
	if err != nil {
		t.Fatalf("RefreshToken #1: %v", err)
	}
	rotatedRT1, err := st.GetRefreshTokenByHash(ctx, hashToken(ref1.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(rotated #1): %v", err)
	}
	if rotatedRT1.ExpiresAt.After(sourceExpiry) {
		t.Fatalf("rotated #1 expires_at = %s exceeds sourceExpiry = %s (by %s)",
			rotatedRT1.ExpiresAt.Format(time.RFC3339),
			sourceExpiry.Format(time.RFC3339),
			rotatedRT1.ExpiresAt.Sub(sourceExpiry),
		)
	}
	if !rotatedRT1.ExpiresAt.Equal(sourceExpiry) {
		t.Fatalf("rotated #1 expires_at = %s, want %s",
			rotatedRT1.ExpiresAt.Format(time.RFC3339),
			sourceExpiry.Format(time.RFC3339),
		)
	}
	if rotatedRT1.ExpiresCapAt == nil || !rotatedRT1.ExpiresCapAt.Equal(sourceExpiry) {
		t.Fatalf("rotated #1 expires_cap_at = %v, want %s", rotatedRT1.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}

	// Second rotation 30 minutes later must still preserve the same cap.
	now = now.Add(30 * time.Minute)
	ref2, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: ref1.GetRefreshToken()})
	if err != nil {
		t.Fatalf("RefreshToken #2: %v", err)
	}
	rotatedRT2, err := st.GetRefreshTokenByHash(ctx, hashToken(ref2.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(rotated #2): %v", err)
	}
	if rotatedRT2.ExpiresAt.After(sourceExpiry) {
		t.Fatalf("rotated #2 expires_at = %s exceeds sourceExpiry = %s",
			rotatedRT2.ExpiresAt.Format(time.RFC3339),
			sourceExpiry.Format(time.RFC3339),
		)
	}
	if rotatedRT2.ExpiresCapAt == nil || !rotatedRT2.ExpiresCapAt.Equal(sourceExpiry) {
		t.Fatalf("rotated #2 expires_cap_at = %v, want %s", rotatedRT2.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}

	// Chained handoff from rotated access token must also stay capped at sourceExpiry.
	cr2, err := srv.CreateLoginHandoff(ctxWithToken(t, authMgr, ref2.GetAccessToken()), &userv1.CreateLoginHandoffRequest{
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
	chainedRT, err := st.GetRefreshTokenByHash(ctx, hashToken(red2.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(chained): %v", err)
	}
	if chainedRT.ExpiresAt.After(sourceExpiry) {
		t.Fatalf("chained handoff expires_at = %s exceeds sourceExpiry = %s",
			chainedRT.ExpiresAt.Format(time.RFC3339),
			sourceExpiry.Format(time.RFC3339),
		)
	}
	if chainedRT.ExpiresCapAt == nil || !chainedRT.ExpiresCapAt.Equal(sourceExpiry) {
		t.Fatalf("chained handoff expires_cap_at = %v, want %s", chainedRT.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}

	// Once sourceExpiry passes, refreshing the handoff session must fail.
	now = sourceExpiry.Add(time.Second)
	if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: ref2.GetRefreshToken()}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("RefreshToken past sourceExpiry: want Unauthenticated, got %v", err)
	}
}

func TestRV1412_HandoffChangePasswordKeepSessionRespectsSourceSessionTTLCap(t *testing.T) {
	t.Parallel()
	srv, st, sec, pub, authMgr := newTestHarness(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second).Add(-time.Minute)
	srv.opts.Now = func() time.Time { return now }
	sec.nowFn = func() time.Time { return now }

	email := "rv1412-handoff-chpw@example.com"
	registerActiveUser(t, srv, pub, email, "0907779002")
	loginResp, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}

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
		Code: cr.GetCode(),
		Host: "nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("RedeemLoginHandoff: %v", err)
	}

	now = now.Add(time.Minute)
	chpwResp, err := srv.ChangePassword(ctxWithToken(t, authMgr, red.GetAccessToken()), &userv1.ChangePasswordRequest{
		CurrentPassword:     "Password123!",
		NewPassword:         "StrongNewPass#2026!",
		CurrentRefreshToken: red.GetRefreshToken(),
	})
	if err != nil {
		t.Fatalf("ChangePassword(keep session): %v", err)
	}
	if !chpwResp.GetOk() || chpwResp.GetReauthRequired() || chpwResp.GetRefreshToken() == "" {
		t.Fatalf("expected kept session with new refresh token, got %+v", chpwResp)
	}

	keptRT, err := st.GetRefreshTokenByHash(ctx, hashToken(chpwResp.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(kept): %v", err)
	}
	if keptRT.ExpiresAt.After(sourceExpiry) {
		t.Fatalf("ChangePassword kept token expires_at = %s exceeds sourceExpiry = %s (by %s)",
			keptRT.ExpiresAt.Format(time.RFC3339),
			sourceExpiry.Format(time.RFC3339),
			keptRT.ExpiresAt.Sub(sourceExpiry),
		)
	}
	if !keptRT.ExpiresAt.Equal(sourceExpiry) {
		t.Fatalf("ChangePassword kept token expires_at = %s, want %s",
			keptRT.ExpiresAt.Format(time.RFC3339),
			sourceExpiry.Format(time.RFC3339),
		)
	}
	if keptRT.ExpiresCapAt == nil || !keptRT.ExpiresCapAt.Equal(sourceExpiry) {
		t.Fatalf("ChangePassword kept token expires_cap_at = %v, want %s", keptRT.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}

	// Subsequent RefreshToken on the kept session must remain capped too.
	now = now.Add(10 * time.Minute)
	refAfterChpw, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: chpwResp.GetRefreshToken()})
	if err != nil {
		t.Fatalf("RefreshToken after ChangePassword: %v", err)
	}
	rotatedAfterChpw, err := st.GetRefreshTokenByHash(ctx, hashToken(refAfterChpw.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(after chpw refresh): %v", err)
	}
	if rotatedAfterChpw.ExpiresAt.After(sourceExpiry) {
		t.Fatalf("RefreshToken after ChangePassword expires_at = %s exceeds sourceExpiry = %s",
			rotatedAfterChpw.ExpiresAt.Format(time.RFC3339),
			sourceExpiry.Format(time.RFC3339),
		)
	}
	if rotatedAfterChpw.ExpiresCapAt == nil || !rotatedAfterChpw.ExpiresCapAt.Equal(sourceExpiry) {
		t.Fatalf("RefreshToken after ChangePassword expires_cap_at = %v, want %s", rotatedAfterChpw.ExpiresCapAt, sourceExpiry.Format(time.RFC3339))
	}
}

func TestRV1412_NormalLoginRefreshAndChangePasswordKeepSliding7DayTTL(t *testing.T) {
	t.Parallel()
	srv, st, sec, pub, authMgr := newTestHarness(t)
	ctx := context.Background()
	t0 := time.Now().UTC().Truncate(time.Second).Add(-3 * 24 * time.Hour)
	now := t0
	srv.opts.Now = func() time.Time { return now }
	sec.nowFn = func() time.Time { return now }

	email := "rv1412-normal-sliding@example.com"
	registerActiveUser(t, srv, pub, email, "0907779003")
	loginResp, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: "Password123!"})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	initialRT, err := st.GetRefreshTokenByHash(ctx, hashToken(loginResp.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(initial): %v", err)
	}
	wantInitial := t0.Add(7 * 24 * time.Hour)
	if !initialRT.ExpiresAt.Equal(wantInitial) {
		t.Fatalf("initial expires_at = %s, want %s", initialRT.ExpiresAt.Format(time.RFC3339), wantInitial.Format(time.RFC3339))
	}
	if initialRT.ExpiresCapAt != nil {
		t.Fatalf("normal login must have nil expires_cap_at, got %v", initialRT.ExpiresCapAt)
	}

	// Advance 2 days and rotate: normal session must slide to now + 7 days.
	now = t0.Add(2 * 24 * time.Hour)
	ref, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: loginResp.GetRefreshToken()})
	if err != nil {
		t.Fatalf("RefreshToken: %v", err)
	}
	rotatedRT, err := st.GetRefreshTokenByHash(ctx, hashToken(ref.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(rotated): %v", err)
	}
	wantRotated := now.Add(7 * 24 * time.Hour)
	if !rotatedRT.ExpiresAt.Equal(wantRotated) {
		t.Fatalf("normal rotated expires_at = %s, want sliding %s",
			rotatedRT.ExpiresAt.Format(time.RFC3339),
			wantRotated.Format(time.RFC3339),
		)
	}
	if rotatedRT.ExpiresCapAt != nil {
		t.Fatalf("normal rotated session must keep nil expires_cap_at, got %v", rotatedRT.ExpiresCapAt)
	}

	// Advance 1 more day (now == wall clock) and ChangePassword keeping session: must also slide to now + 7 days.
	now = t0.Add(3 * 24 * time.Hour)
	chpwResp, err := srv.ChangePassword(ctxWithToken(t, authMgr, ref.GetAccessToken()), &userv1.ChangePasswordRequest{
		CurrentPassword:     "Password123!",
		NewPassword:         "StrongSlidePass#2026!",
		CurrentRefreshToken: ref.GetRefreshToken(),
	})
	if err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	if !chpwResp.GetOk() || chpwResp.GetReauthRequired() || chpwResp.GetRefreshToken() == "" {
		t.Fatalf("expected kept normal session, got %+v", chpwResp)
	}
	keptRT, err := st.GetRefreshTokenByHash(ctx, hashToken(chpwResp.GetRefreshToken()))
	if err != nil {
		t.Fatalf("GetRefreshTokenByHash(kept): %v", err)
	}
	wantKept := now.Add(7 * 24 * time.Hour)
	if !keptRT.ExpiresAt.Equal(wantKept) {
		t.Fatalf("normal ChangePassword kept expires_at = %s, want sliding %s",
			keptRT.ExpiresAt.Format(time.RFC3339),
			wantKept.Format(time.RFC3339),
		)
	}
	if keptRT.ExpiresCapAt != nil {
		t.Fatalf("normal ChangePassword kept session must keep nil expires_cap_at, got %v", keptRT.ExpiresCapAt)
	}
}

func TestRV1412_CappedRefreshExpiry(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	ttl := 7 * 24 * time.Hour

	t.Run("nil cap uses sliding ttl", func(t *testing.T) {
		exp, nextCap := cappedRefreshExpiry(now, ttl, nil)
		if !exp.Equal(now.Add(ttl)) || nextCap != nil {
			t.Fatalf("got (%s, %v), want (%s, nil)", exp, nextCap, now.Add(ttl))
		}
	})

	t.Run("cap earlier than now+ttl clamps expiry and copies cap", func(t *testing.T) {
		capAt := now.Add(2 * time.Hour)
		exp, nextCap := cappedRefreshExpiry(now, ttl, &capAt)
		if !exp.Equal(capAt) {
			t.Fatalf("expiry = %s, want %s", exp, capAt)
		}
		if nextCap == nil || !nextCap.Equal(capAt) || nextCap == &capAt {
			t.Fatalf("nextCap = %v (samePtr=%v), want distinct copy of %s", nextCap, nextCap == &capAt, capAt)
		}
	})

	t.Run("cap later than now+ttl uses now+ttl while preserving cap", func(t *testing.T) {
		shortTTL := 24 * time.Hour
		capAt := now.Add(72 * time.Hour)
		exp, nextCap := cappedRefreshExpiry(now, shortTTL, &capAt)
		if !exp.Equal(now.Add(shortTTL)) {
			t.Fatalf("expiry = %s, want %s", exp, now.Add(shortTTL))
		}
		if nextCap == nil || !nextCap.Equal(capAt) {
			t.Fatalf("nextCap = %v, want %s", nextCap, capAt)
		}
	})
}

func TestRV1412_PublishSiteExistingNonCNAMERecordReturnsSubdomainTaken(t *testing.T) {
	t.Parallel()
	const (
		rootDomain  = "nexusmart.vn"
		originHost  = "origin.nexusmart.vn"
		cnameTarget = "shops.nexusmart.vn"
	)

	srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
	fakeCF.seedRecord(fakeCFDNSRecord{
		ID:      "cf-rec-a-vpn",
		Type:    "A",
		Name:    "vpn." + rootDomain,
		Content: "203.0.113.10",
		Proxied: false,
		TTL:     300,
	})

	ownerID := uuid.NewString()
	shop := seedActiveShop(t, store.memStore, ownerID, "VPN Conflict Shop", ShopStatusActive)
	ctx := ctxWithUser(ownerID, RoleSeller, shop.ID)

	if _, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
		Subdomain:  "vpn",
		ConfigJson: sampleSiteConfigJSON(t, "VPN Conflict Shop", "Hero"),
	}); err != nil {
		t.Fatalf("SaveSiteDraft('vpn'): %v", err)
	}
	fakeCF.resetCalls()

	_, err := srv.PublishSite(ctx, &userv1.PublishSiteRequest{Note: "publish over existing A record"})
	if status.Code(err) != codes.AlreadyExists || !strings.Contains(err.Error(), "SUBDOMAIN_TAKEN") {
		t.Fatalf("PublishSite('vpn') want AlreadyExists(SUBDOMAIN_TAKEN), got %v", err)
	}

	_, posts, deletes := fakeCF.callCounts()
	if posts != 0 || deletes != 0 {
		t.Fatalf("existing A record conflict must not POST or DELETE, got posts=%d deletes=%d", posts, deletes)
	}
}
