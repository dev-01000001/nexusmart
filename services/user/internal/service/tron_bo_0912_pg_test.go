package service

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestTronBo0912_PostgresMigrationsAndQueries(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_USER_DB_URL")) == "" {
		t.Skip("set TEST_USER_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	box := newTestBankAccountBox(t)
	srv, pub, _ := newPGServerWithLog(t, pool, box, nil)
	authMgr := srv.authMgr

	now := time.Now().UTC().Truncate(time.Second)
	ownerID := insertPGUserWithRole(ctx, t, pool, "PG Owner 0912", "pg-owner-0912@example.com", RoleSeller)
	buyerID := insertPGUserWithRole(ctx, t, pool, "PG Buyer 0912", "pg-buyer-0912@example.com", RoleBuyer)
	shopID := uuid.NewString()
	siteID := uuid.NewString()
	verID := uuid.NewString()
	sub := "pg-tronbo-shop"
	host := sub + ".nexusmart.localhost"

	if _, err := pool.Exec(ctx, `
		INSERT INTO shops (id, owner_user_id, name, slug, description, status, created_at, updated_at)
		VALUES ($1, $2, 'PG TronBo Shop', $3, 'Desc', 'ACTIVE', $4, $4)
	`, shopID, ownerID, sub, now); err != nil {
		t.Fatalf("insert shop: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO sites (id, shop_id, subdomain, status, draft_config, created_at, updated_at)
		VALUES ($1, $2, $3, 'PUBLISHED', '{}'::jsonb, $4, $4)
	`, siteID, shopID, sub, now); err != nil {
		t.Fatalf("insert site: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO site_versions (id, site_id, version_number, config, published_by, note, created_at)
		VALUES ($1, $2, 1, '{}'::jsonb, $3, 'init', $4)
	`, verID, siteID, ownerID, now); err != nil {
		t.Fatalf("insert site_version: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		UPDATE sites SET published_version_id = $2, published_at = $3 WHERE id = $1
	`, siteID, verID, now); err != nil {
		t.Fatalf("update site published_version_id: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO domains (id, site_id, host, kind, is_primary, status, created_at, updated_at)
		VALUES ($1, $2, $3, 'SUBDOMAIN', TRUE, 'ACTIVE', $4, $4)
	`, uuid.NewString(), siteID, host, now); err != nil {
		t.Fatalf("insert domain: %v", err)
	}

	signUser := func(uid, role, sid string) context.Context {
		tok, _, _, err := authMgr.SignAccessToken(uid, role, sid)
		if err != nil {
			t.Fatalf("SignAccessToken: %v", err)
		}
		return ctxWithToken(t, authMgr, tok)
	}
	sellerCtx := signUser(ownerID, RoleSeller, shopID)
	buyerCtx := signUser(buyerID, RoleBuyer, "")

	// 1. B21 Follow + Vacation on real Postgres.
	if f, err := srv.FollowShop(buyerCtx, &userv1.FollowShopRequest{ShopId: shopID}); err != nil || !f.GetFollowing() || f.GetFollowerCount() != 1 {
		t.Fatalf("PG FollowShop: resp=%+v err=%v", f, err)
	}
	until := now.Add(24 * time.Hour)
	if v, err := srv.UpdateShopVacation(sellerCtx, &userv1.UpdateShopVacationRequest{
		VacationMode:    true,
		VacationMessage: "Nghỉ bảo trì PG",
		VacationUntil:   timestamppb.New(until),
	}); err != nil || !v.GetShop().GetVacationMode() || v.GetShop().GetFollowerCount() != 1 {
		t.Fatalf("PG UpdateShopVacation: resp=%+v err=%v", v, err)
	}
	byHost, err := srv.GetSiteByHost(ctx, &userv1.GetSiteByHostRequest{Host: host})
	if err != nil || byHost.GetShop().GetFollowerCount() != 1 || !byHost.GetShop().GetVacationMode() {
		t.Fatalf("PG GetSiteByHost: resp=%+v err=%v", byHost, err)
	}
	if u, err := srv.UnfollowShop(buyerCtx, &userv1.UnfollowShopRequest{ShopId: shopID}); err != nil || u.GetFollowing() || u.GetFollowerCount() != 0 {
		t.Fatalf("PG UnfollowShop: resp=%+v err=%v", u, err)
	}

	// 2. B19 date_of_birth DATE round-trip + clear on real Postgres.
	if up, err := srv.UpdateProfile(buyerCtx, &userv1.UpdateProfileRequest{DateOfBirth: "1998-07-20"}); err != nil || up.GetUser().GetDateOfBirth() != "1998-07-20" {
		t.Fatalf("PG UpdateProfile(dob): resp=%+v err=%v", up, err)
	}
	if cl, err := srv.UpdateProfile(buyerCtx, &userv1.UpdateProfileRequest{ClearDateOfBirth: true}); err != nil || cl.GetUser().GetDateOfBirth() != "" {
		t.Fatalf("PG UpdateProfile(clear dob): resp=%+v err=%v", cl, err)
	}

	// 3. B11 user_oauth_identities + Google signup/linking on real Postgres.
	fakeGoogle := newFakeGoogleOIDCServer(t, "pg-client-id", "pg-client-secret")
	srv.googleOAuth = NewGoogleOAuthClient(GoogleOAuthConfig{
		ClientID:     "pg-client-id",
		ClientSecret: "pg-client-secret",
		TokenURL:     fakeGoogle.srv.URL + "/token",
		JWKSURL:      fakeGoogle.srv.URL + "/jwks",
		Issuer:       fakeGoogle.srv.URL,
	})
	fakeGoogle.mu.Lock()
	fakeGoogle.nextClaims = map[string]any{
		"iss":            fakeGoogle.srv.URL,
		"aud":            "pg-client-id",
		"sub":            "pg-sub-1",
		"email":          "pg-google@example.com",
		"email_verified": true,
		"name":           "PG Google User",
		"nonce":          "pg-nonce-1",
		"exp":            time.Now().UTC().Add(10 * time.Minute).Unix(),
	}
	fakeGoogle.mu.Unlock()
	gResp, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code:         "pg-code-1",
		CodeVerifier: "pg-verifier-1",
		RedirectUri:  "https://nexusmart.localhost/api/auth/google/callback",
		Nonce:        "pg-nonce-1",
	})
	if err != nil || !gResp.GetIsNewUser() || gResp.GetUser().GetEmail() != "pg-google@example.com" {
		t.Fatalf("PG LoginWithGoogle: resp=%+v err=%v", gResp, err)
	}

	// 4. SHIP01 UpdateAddress legacy_* save & clear on real Postgres.
	addrResp, err := srv.CreateAddress(buyerCtx, &userv1.CreateAddressRequest{
		RecipientName:  "PG Recipient",
		RecipientPhone: "0901112233",
		ProvinceCode:   "79",
		WardCode:       "26734",
		StreetAddress:  "1 Nguyen Hue",
		LegacyProvince: "79",
		LegacyDistrict: "760",
		LegacyWard:     "26734",
	})
	if err != nil {
		t.Fatalf("PG CreateAddress: %v", err)
	}
	updCleared, err := srv.UpdateAddress(buyerCtx, &userv1.UpdateAddressRequest{
		AddressId:    addrResp.GetAddress().GetId(),
		ProvinceCode: "01",
		WardCode:     "00001",
	})
	if err != nil || updCleared.GetAddress().GetLegacyProvinceCode() != "" || updCleared.GetAddress().GetLegacyWardCode() != "" {
		t.Fatalf("PG UpdateAddress clear legacy: resp=%+v err=%v", updCleared, err)
	}
	updSet, err := srv.UpdateAddress(buyerCtx, &userv1.UpdateAddressRequest{
		AddressId:          addrResp.GetAddress().GetId(),
		ProvinceCode:       "01",
		WardCode:           "00001",
		LegacyProvinceCode: "01",
		LegacyDistrictCode: "001",
		LegacyWardCode:     "00001",
	})
	if err != nil || updSet.GetAddress().GetLegacyDistrictCode() != "001" {
		t.Fatalf("PG UpdateAddress set legacy: resp=%+v err=%v", updSet, err)
	}

	// 5. S18 PRICE_INFLATION violation & CHECK constraint on real Postgres.
	promoCtx := auth.WithClaims(ctx, &auth.Claims{
		Role:             auth.ServiceRole,
		Service:          "promotion-service",
		RegisteredClaims: jwt.RegisteredClaims{Subject: "promotion-service"},
	})
	vResp, err := srv.RecordShopViolation(promoCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindPriceInflation,
		RefType: "shop_discount_program",
		RefId:   "pg-prog-1",
		Note:    "PG inflation test",
	})
	if err != nil || vResp.GetViolation().GetKind() != ShopViolationKindPriceInflation {
		t.Fatalf("PG RecordShopViolation PRICE_INFLATION: resp=%+v err=%v", vResp, err)
	}
	// Verify DB CHECK constraint still rejects invalid kind.
	if _, execErr := pool.Exec(ctx, `
		INSERT INTO shop_violations (id, shop_id, kind, ref_type, ref_id, note, created_by_service)
		VALUES ($1, $2, 'BOGUS_KIND', 'x', 'r1', '', 'test')
	`, uuid.NewString(), shopID); execErr == nil {
		t.Fatalf("expected DB CHECK constraint to reject BOGUS_KIND")
	}

	// 6. B19 ChangePassword keeping current session on real Postgres.
	cpEmail := "pg-cp-0912@example.com"
	cpPass1 := "PgSecretOne#2026!"
	cpPass2 := "PgSecretTwo#2026!"
	if _, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "PG ChangePass",
		Email:    cpEmail,
		Phone:    "0902223344",
		Password: cpPass1,
	}); err != nil {
		t.Fatalf("PG Register: %v", err)
	}
	cpOTP := pub.userRegistered[len(pub.userRegistered)-1].OTP
	if _, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{Email: cpEmail, Otp: cpOTP}); err != nil {
		t.Fatalf("PG VerifyOTP: %v", err)
	}
	devA, err := srv.Login(ctx, &userv1.LoginRequest{Email: cpEmail, Password: cpPass1, UserAgent: "PG-A"})
	if err != nil {
		t.Fatalf("PG Login A: %v", err)
	}
	devB, err := srv.Login(ctx, &userv1.LoginRequest{Email: cpEmail, Password: cpPass1, UserAgent: "PG-B"})
	if err != nil {
		t.Fatalf("PG Login B: %v", err)
	}
	cpResp, err := srv.ChangePassword(ctxWithToken(t, authMgr, devA.GetAccessToken()), &userv1.ChangePasswordRequest{
		CurrentPassword:     cpPass1,
		NewPassword:         cpPass2,
		CurrentRefreshToken: devA.GetRefreshToken(),
	})
	if err != nil || !cpResp.GetOk() || cpResp.GetReauthRequired() || cpResp.GetAccessToken() == "" || cpResp.GetRefreshToken() == "" {
		t.Fatalf("PG ChangePassword keep current: resp=%+v err=%v", cpResp, err)
	}
	if _, err := srv.GetProfile(ctxWithToken(t, authMgr, cpResp.GetAccessToken()), &userv1.GetProfileRequest{}); err != nil {
		t.Fatalf("PG fresh access token after ChangePassword: %v", err)
	}
	if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: devB.GetRefreshToken()}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("PG Device B refresh token must be revoked: got %v", err)
	}
}
