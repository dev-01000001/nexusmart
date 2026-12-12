package service

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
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

func seedPublishedShopSiteForTest(t *testing.T, st *memStore, ownerID, sub, customHost, shopStatus, siteStatus, customStatus string, createdAt time.Time) (shopID, siteID string) {
	t.Helper()
	shopID = uuid.NewString()
	siteID = uuid.NewString()
	verID := uuid.NewString()
	subHost := sub + ".nexusmart.localhost"

	st.mu.Lock()
	defer st.mu.Unlock()
	st.shops[shopID] = db.Shop{
		ID:          shopID,
		OwnerUserID: ownerID,
		Name:        "Shop " + sub,
		Slug:        sub,
		Description: "Desc " + sub,
		Status:      shopStatus,
		CreatedAt:   createdAt,
		UpdatedAt:   createdAt,
	}
	st.siteVersions[verID] = db.SiteVersion{
		ID:            verID,
		SiteID:        siteID,
		VersionNumber: 1,
		Config:        []byte(`{"theme":"minimal"}`),
		CreatedAt:     createdAt,
	}
	var pubVerID *string
	var pubAt *time.Time
	if siteStatus == SiteStatusPublished {
		pubVerID = &verID
		pubAt = &createdAt
	}
	st.sites[siteID] = db.Site{
		ID:                 siteID,
		ShopID:             shopID,
		Subdomain:          sub,
		Status:             siteStatus,
		PublishedVersionID: pubVerID,
		PublishedAt:        pubAt,
		CreatedAt:          createdAt,
		UpdatedAt:          createdAt,
	}
	st.domains[uuid.NewString()] = db.Domain{
		ID:        uuid.NewString(),
		SiteID:    siteID,
		Host:      subHost,
		Kind:      DomainKindSubdomain,
		IsPrimary: customHost == "" || customStatus != DomainStatusActive,
		Status:    DomainStatusActive,
		CreatedAt: createdAt,
		UpdatedAt: createdAt,
	}
	if customHost != "" {
		st.domains[uuid.NewString()] = db.Domain{
			ID:        uuid.NewString(),
			SiteID:    siteID,
			Host:      customHost,
			Kind:      DomainKindCustom,
			IsPrimary: customStatus == DomainStatusActive,
			Status:    customStatus,
			CreatedAt: createdAt,
			UpdatedAt: createdAt,
		}
	}
	return shopID, siteID
}

func TestTronBo0912_B21_ShopFollowAndCount(t *testing.T) {
	srv, st, _, _, _ := newTestHarness(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	srv.opts.Now = func() time.Time { return now }

	ownerID := uuid.NewString()
	buyer1ID := uuid.NewString()
	buyer2ID := uuid.NewString()
	buyer3ID := uuid.NewString()

	activeShopID, _ := seedPublishedShopSiteForTest(t, st, ownerID, "follow-active", "", ShopStatusActive, SiteStatusPublished, "", now)
	suspendedShopID, _ := seedPublishedShopSiteForTest(t, st, uuid.NewString(), "follow-susp", "", ShopStatusSuspended, SiteStatusPublished, "", now)

	buyer1Ctx := ctxWithUser(buyer1ID, RoleBuyer, "")
	buyer2Ctx := ctxWithUser(buyer2ID, RoleBuyer, "")
	buyer3Ctx := ctxWithUser(buyer3ID, RoleBuyer, "")
	ownerCtx := ctxWithUser(ownerID, RoleSeller, activeShopID)

	// Anonymous & service token guards on mutating RPCs.
	if _, err := srv.FollowShop(ctx, &userv1.FollowShopRequest{ShopId: activeShopID}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anon FollowShop: want Unauthenticated, got %v", err)
	}
	if _, err := srv.FollowShop(ctxWithService("order-service"), &userv1.FollowShopRequest{ShopId: activeShopID}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service FollowShop: want PermissionDenied, got %v", err)
	}
	if _, err := srv.UnfollowShop(ctx, &userv1.UnfollowShopRequest{ShopId: activeShopID}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anon UnfollowShop: want Unauthenticated, got %v", err)
	}

	// Non-ACTIVE or missing shop -> NotFound SHOP_NOT_FOUND.
	for _, targetID := range []string{suspendedShopID, uuid.NewString(), "not-a-uuid"} {
		if _, err := srv.FollowShop(buyer1Ctx, &userv1.FollowShopRequest{ShopId: targetID}); status.Code(err) != codes.NotFound || !strings.Contains(err.Error(), "SHOP_NOT_FOUND") {
			t.Fatalf("FollowShop(%s): want NotFound SHOP_NOT_FOUND, got %v", targetID, err)
		}
		if _, err := srv.GetShopFollowState(ctx, &userv1.GetShopFollowStateRequest{ShopId: targetID}); status.Code(err) != codes.NotFound || !strings.Contains(err.Error(), "SHOP_NOT_FOUND") {
			t.Fatalf("GetShopFollowState(%s): want NotFound SHOP_NOT_FOUND, got %v", targetID, err)
		}
	}

	// Initial anonymous state: following=false, count=0.
	st0, err := srv.GetShopFollowState(ctx, &userv1.GetShopFollowStateRequest{ShopId: activeShopID})
	if err != nil || st0.GetFollowing() || st0.GetFollowerCount() != 0 {
		t.Fatalf("initial GetShopFollowState = %+v, err=%v", st0, err)
	}

	// Buyer 1 follows twice (idempotent).
	f1, err := srv.FollowShop(buyer1Ctx, &userv1.FollowShopRequest{ShopId: activeShopID})
	if err != nil || !f1.GetFollowing() || f1.GetFollowerCount() != 1 {
		t.Fatalf("1st FollowShop = %+v, err=%v", f1, err)
	}
	f1Dup, err := srv.FollowShop(buyer1Ctx, &userv1.FollowShopRequest{ShopId: activeShopID})
	if err != nil || !f1Dup.GetFollowing() || f1Dup.GetFollowerCount() != 1 {
		t.Fatalf("idempotent FollowShop = %+v, err=%v", f1Dup, err)
	}

	// Buyer 2 follows -> count=2.
	f2, err := srv.FollowShop(buyer2Ctx, &userv1.FollowShopRequest{ShopId: activeShopID})
	if err != nil || !f2.GetFollowing() || f2.GetFollowerCount() != 2 {
		t.Fatalf("buyer2 FollowShop = %+v, err=%v", f2, err)
	}

	// GetShopFollowState reflects per-caller following without exposing follower list.
	stB1, err := srv.GetShopFollowState(buyer1Ctx, &userv1.GetShopFollowStateRequest{ShopId: activeShopID})
	if err != nil || !stB1.GetFollowing() || stB1.GetFollowerCount() != 2 {
		t.Fatalf("buyer1 GetShopFollowState = %+v, err=%v", stB1, err)
	}
	stB3, err := srv.GetShopFollowState(buyer3Ctx, &userv1.GetShopFollowStateRequest{ShopId: activeShopID})
	if err != nil || stB3.GetFollowing() || stB3.GetFollowerCount() != 2 {
		t.Fatalf("buyer3 GetShopFollowState = %+v, err=%v", stB3, err)
	}
	stAnon, err := srv.GetShopFollowState(ctx, &userv1.GetShopFollowStateRequest{ShopId: activeShopID})
	if err != nil || stAnon.GetFollowing() || stAnon.GetFollowerCount() != 2 {
		t.Fatalf("anon GetShopFollowState = %+v, err=%v", stAnon, err)
	}

	// PublicShop (GetSiteByHost / GetSiteByShop) and Shop (GetShop) carry follower_count=2.
	byHost, err := srv.GetSiteByHost(ctx, &userv1.GetSiteByHostRequest{Host: "follow-active.nexusmart.localhost"})
	if err != nil || byHost.GetShop().GetFollowerCount() != 2 {
		t.Fatalf("GetSiteByHost follower_count = %d, err=%v", byHost.GetShop().GetFollowerCount(), err)
	}
	byShop, err := srv.GetSiteByShop(ctx, &userv1.GetSiteByShopRequest{ShopId: activeShopID})
	if err != nil || byShop.GetShop().GetFollowerCount() != 2 {
		t.Fatalf("GetSiteByShop follower_count = %d, err=%v", byShop.GetShop().GetFollowerCount(), err)
	}
	sellerShop, err := srv.GetShop(ownerCtx, &userv1.GetShopRequest{ShopId: activeShopID})
	if err != nil || sellerShop.GetShop().GetFollowerCount() != 2 {
		t.Fatalf("seller GetShop follower_count = %d, err=%v", sellerShop.GetShop().GetFollowerCount(), err)
	}

	// Buyer 1 unfollows twice (idempotent) -> count=1.
	u1, err := srv.UnfollowShop(buyer1Ctx, &userv1.UnfollowShopRequest{ShopId: activeShopID})
	if err != nil || u1.GetFollowing() || u1.GetFollowerCount() != 1 {
		t.Fatalf("1st UnfollowShop = %+v, err=%v", u1, err)
	}
	u1Dup, err := srv.UnfollowShop(buyer1Ctx, &userv1.UnfollowShopRequest{ShopId: activeShopID})
	if err != nil || u1Dup.GetFollowing() || u1Dup.GetFollowerCount() != 1 {
		t.Fatalf("idempotent UnfollowShop = %+v, err=%v", u1Dup, err)
	}
}

func TestTronBo0912_B21_ShopVacationMode(t *testing.T) {
	srv, st, _, _, _ := newTestHarness(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	srv.opts.Now = func() time.Time { return now }

	ownerID := uuid.NewString()
	activeShopID, _ := seedPublishedShopSiteForTest(t, st, ownerID, "vac-shop", "", ShopStatusActive, SiteStatusPublished, "", now)
	suspOwnerID := uuid.NewString()
	suspShopID, _ := seedPublishedShopSiteForTest(t, st, suspOwnerID, "vac-susp", "", ShopStatusSuspended, SiteStatusPublished, "", now)

	sellerCtx := ctxWithUser(ownerID, RoleSeller, activeShopID)
	otherSellerCtx := ctxWithUser(uuid.NewString(), RoleSeller, activeShopID)
	buyerCtx := ctxWithUser(uuid.NewString(), RoleBuyer, "")
	suspSellerCtx := ctxWithUser(suspOwnerID, RoleSeller, suspShopID)

	// RBAC & status checks.
	if _, err := srv.UpdateShopVacation(ctx, &userv1.UpdateShopVacationRequest{VacationMode: true}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anon UpdateShopVacation: want Unauthenticated, got %v", err)
	}
	if _, err := srv.UpdateShopVacation(buyerCtx, &userv1.UpdateShopVacationRequest{VacationMode: true}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("buyer UpdateShopVacation: want PermissionDenied, got %v", err)
	}
	if _, err := srv.UpdateShopVacation(otherSellerCtx, &userv1.UpdateShopVacationRequest{VacationMode: true}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("non-owner seller UpdateShopVacation: want PermissionDenied, got %v", err)
	}
	if _, err := srv.UpdateShopVacation(suspSellerCtx, &userv1.UpdateShopVacationRequest{VacationMode: true}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "SHOP_SUSPENDED") {
		t.Fatalf("suspended shop UpdateShopVacation: want FailedPrecondition SHOP_SUSPENDED, got %v", err)
	}

	// Message length > 200 runes rejected.
	if _, err := srv.UpdateShopVacation(sellerCtx, &userv1.UpdateShopVacationRequest{
		VacationMode:    true,
		VacationMessage: strings.Repeat("á", 201),
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("message > 200 runes: want InvalidArgument, got %v", err)
	}

	// Past, equal-to-now, and > 90-day vacation_until rejected with INVALID_VACATION_UNTIL.
	for label, ts := range map[string]time.Time{
		"past":       now.Add(-time.Minute),
		"now":        now,
		"over90days": now.Add(90*24*time.Hour + time.Second),
	} {
		if _, err := srv.UpdateShopVacation(sellerCtx, &userv1.UpdateShopVacationRequest{
			VacationMode:  true,
			VacationUntil: timestamppb.New(ts),
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "INVALID_VACATION_UNTIL") {
			t.Fatalf("vacation_until %s: want InvalidArgument INVALID_VACATION_UNTIL, got %v", label, err)
		}
	}

	// Valid enable: strips control characters and persists vacation_until.
	until := now.Add(48 * time.Hour)
	updResp, err := srv.UpdateShopVacation(sellerCtx, &userv1.UpdateShopVacationRequest{
		VacationMode:    true,
		VacationMessage: "  Nghỉ lễ\x00\r\n\x1b Tết dương lịch  ",
		VacationUntil:   timestamppb.New(until),
	})
	if err != nil {
		t.Fatalf("UpdateShopVacation enable: %v", err)
	}
	if !updResp.GetShop().GetVacationMode() ||
		updResp.GetShop().GetVacationMessage() != "Nghỉ lễ Tết dương lịch" ||
		!updResp.GetShop().GetVacationUntil().AsTime().Equal(until) {
		t.Fatalf("unexpected enabled vacation shop: %+v", updResp.GetShop())
	}

	// Visible on GetShopInternal (order SHOP_ON_VACATION check), GetShop, GetSiteByHost, GetSiteByShop.
	intResp, err := srv.GetShopInternal(ctxWithService("order-service"), &userv1.GetShopInternalRequest{ShopId: activeShopID})
	if err != nil || !intResp.GetShop().GetVacationMode() || intResp.GetShop().GetVacationMessage() != "Nghỉ lễ Tết dương lịch" {
		t.Fatalf("GetShopInternal during vacation: resp=%+v err=%v", intResp, err)
	}
	siteResp, err := srv.GetSiteByHost(ctx, &userv1.GetSiteByHostRequest{Host: "vac-shop.nexusmart.localhost"})
	if err != nil || !siteResp.GetShop().GetVacationMode() || siteResp.GetShop().GetVacationMessage() != "Nghỉ lễ Tết dương lịch" ||
		!siteResp.GetShop().GetVacationUntil().AsTime().Equal(until) {
		t.Fatalf("GetSiteByHost during vacation: resp=%+v err=%v", siteResp, err)
	}

	// Once now >= vacation_until, effective vacation_mode evaluates to false everywhere.
	now = until
	intAfter, err := srv.GetShopInternal(ctxWithService("order-service"), &userv1.GetShopInternalRequest{ShopId: activeShopID})
	if err != nil || intAfter.GetShop().GetVacationMode() || intAfter.GetShop().GetVacationMessage() != "" || intAfter.GetShop().GetVacationUntil() != nil {
		t.Fatalf("GetShopInternal after vacation_until expiry: want not on vacation, got %+v err=%v", intAfter.GetShop(), err)
	}
	siteAfter, err := srv.GetSiteByHost(ctx, &userv1.GetSiteByHostRequest{Host: "vac-shop.nexusmart.localhost"})
	if err != nil || siteAfter.GetShop().GetVacationMode() || siteAfter.GetShop().GetVacationMessage() != "" || siteAfter.GetShop().GetVacationUntil() != nil {
		t.Fatalf("GetSiteByHost after vacation_until expiry: want not on vacation, got %+v err=%v", siteAfter.GetShop(), err)
	}

	// Explicitly disabling clears stored fields.
	now = until.Add(-24 * time.Hour) // rewind before expiry to confirm explicit disable
	disResp, err := srv.UpdateShopVacation(sellerCtx, &userv1.UpdateShopVacationRequest{
		VacationMode:    false,
		VacationMessage: "should be ignored",
		VacationUntil:   timestamppb.New(now.Add(24 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("UpdateShopVacation disable: %v", err)
	}
	if disResp.GetShop().GetVacationMode() || disResp.GetShop().GetVacationMessage() != "" || disResp.GetShop().GetVacationUntil() != nil {
		t.Fatalf("expected cleared vacation fields on disable, got %+v", disResp.GetShop())
	}
}

func TestTronBo0912_B19_ProfileDateOfBirth(t *testing.T) {
	srv, _, _, pub, _ := newTestHarness(t)
	// 2026-12-09 02:00 VN = 2026-12-08 19:00 UTC -> tests Asia/Ho_Chi_Minh date boundary!
	fixedNow := time.Date(2026, 12, 8, 19, 0, 0, 0, time.UTC)
	srv.opts.Now = func() time.Time { return fixedNow }

	userID := registerActiveUser(t, srv, pub, "dob-buyer@example.com", "0908881122")
	userCtx := ctxWithUser(userID, RoleBuyer, "")

	// Invalid formats and out-of-range ages (relative to VN date 2026-12-09).
	invalidDOBs := []string{
		"2000/05/15",
		"2000-02-30",
		"   ",
		"2013-12-10", // 1 day under 13 in VN
		"1905-12-09", // 121 years old
		"2030-01-01", // future
	}
	for _, raw := range invalidDOBs {
		_, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{DateOfBirth: raw})
		if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "INVALID_DATE_OF_BIRTH") {
			t.Fatalf("UpdateProfile(dob=%q): want InvalidArgument INVALID_DATE_OF_BIRTH, got %v", raw, err)
		}
	}

	// Exact 13th birthday in VN time (2013-12-09 when UTC is still 2026-12-08 19:00) MUST succeed!
	resp13, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{DateOfBirth: "2013-12-09"})
	if err != nil || resp13.GetUser().GetDateOfBirth() != "2013-12-09" {
		t.Fatalf("UpdateProfile(exact 13 in VN): resp=%+v err=%v", resp13, err)
	}

	// Exact 120th birthday (1906-12-09) succeeds.
	resp120, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{DateOfBirth: "1906-12-09"})
	if err != nil || resp120.GetUser().GetDateOfBirth() != "1906-12-09" {
		t.Fatalf("UpdateProfile(exact 120 in VN): resp=%+v err=%v", resp120, err)
	}

	// Omitting date_of_birth preserves existing value when updating another field.
	respPreserve, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{FullName: "Updated Name"})
	if err != nil || respPreserve.GetUser().GetDateOfBirth() != "1906-12-09" {
		t.Fatalf("UpdateProfile(preserve dob): got %q err=%v", respPreserve.GetUser().GetDateOfBirth(), err)
	}

	// Clearing date_of_birth sets it back to empty.
	respClear, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{ClearDateOfBirth: true})
	if err != nil || respClear.GetUser().GetDateOfBirth() != "" {
		t.Fatalf("UpdateProfile(clear dob): got %q err=%v", respClear.GetUser().GetDateOfBirth(), err)
	}
	prof, err := srv.GetProfile(userCtx, &userv1.GetProfileRequest{})
	if err != nil || prof.GetUser().GetDateOfBirth() != "" {
		t.Fatalf("GetProfile after clear: got %q err=%v", prof.GetUser().GetDateOfBirth(), err)
	}
}

func TestTronBo0912_B19_ChangePasswordSessions(t *testing.T) {
	srv, _, _, pub, authMgr := newTestHarness(t)
	ctx := context.Background()

	const (
		email = "b19-keep-session@example.com"
		pass1 = "SecretOne#2026!"
		pass2 = "SecretTwo#2026!"
		pass3 = "SecretThree#2026!"
	)

	reg, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Session Keeper",
		Email:    email,
		Phone:    "0908882233",
		Password: pass1,
	})
	if err != nil {
		t.Fatalf("Register: %v", err)
	}
	otp := pub.userRegistered[len(pub.userRegistered)-1].OTP
	if _, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{Email: email, Otp: otp}); err != nil {
		t.Fatalf("VerifyOTP: %v", err)
	}
	_ = reg

	// Login from Device A and Device B.
	devA, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: pass1, UserAgent: "DeviceA/1.0"})
	if err != nil {
		t.Fatalf("Login Device A: %v", err)
	}
	devB, err := srv.Login(ctx, &userv1.LoginRequest{Email: email, Password: pass1, UserAgent: "DeviceB/1.0"})
	if err != nil {
		t.Fatalf("Login Device B: %v", err)
	}

	devACtx := ctxWithToken(t, authMgr, devA.GetAccessToken())
	devBCtx := ctxWithToken(t, authMgr, devB.GetAccessToken())

	// Branch 1: ChangePassword with current_refresh_token keeps Device A active (rotated) and revokes Device B.
	cpResp, err := srv.ChangePassword(devACtx, &userv1.ChangePasswordRequest{
		CurrentPassword:     pass1,
		NewPassword:         pass2,
		CurrentRefreshToken: devA.GetRefreshToken(),
		UserAgent:           "DeviceA/1.1",
	})
	if err != nil {
		t.Fatalf("ChangePassword(keep current): %v", err)
	}
	if !cpResp.GetOk() || cpResp.GetReauthRequired() {
		t.Fatalf("want ok=true reauth_required=false, got %+v", cpResp)
	}
	if cpResp.GetAccessToken() == "" || cpResp.GetRefreshToken() == "" || cpResp.GetRefreshToken() == devA.GetRefreshToken() {
		t.Fatalf("expected fresh access_token and rotated refresh_token, got %+v", cpResp)
	}

	// Device A's new access token works immediately.
	devANewCtx := ctxWithToken(t, authMgr, cpResp.GetAccessToken())
	if _, err := srv.GetProfile(devANewCtx, &userv1.GetProfileRequest{}); err != nil {
		t.Fatalf("Device A fresh access token must remain usable: %v", err)
	}

	// Device B's access token AND refresh token are revoked.
	if _, err := srv.GetProfile(devBCtx, &userv1.GetProfileRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("Device B access token after ChangePassword: want Unauthenticated, got %v", err)
	}
	if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: devB.GetRefreshToken()}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("Device B refresh token after ChangePassword: want Unauthenticated, got %v", err)
	}

	// ListSessions shows only Device A's active session.
	sessResp, err := srv.ListSessions(devANewCtx, &userv1.ListSessionsRequest{CurrentRefreshToken: cpResp.GetRefreshToken()})
	if err != nil || len(sessResp.GetSessions()) != 1 || !sessResp.GetSessions()[0].GetIsCurrent() {
		t.Fatalf("expected 1 active current session after ChangePassword, got %+v err=%v", sessResp, err)
	}

	// Device A's rotated refresh token can refresh again cleanly.
	refResp, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: cpResp.GetRefreshToken()})
	if err != nil || refResp.GetAccessToken() == "" {
		t.Fatalf("RefreshToken with rotated Device A token: err=%v", err)
	}

	// Branch 2: ChangePassword without valid current_refresh_token falls back to revoking ALL sessions.
	devA2Ctx := ctxWithToken(t, authMgr, refResp.GetAccessToken())
	cpAllResp, err := srv.ChangePassword(devA2Ctx, &userv1.ChangePasswordRequest{
		CurrentPassword:     pass2,
		NewPassword:         pass3,
		CurrentRefreshToken: "invalid-or-foreign-refresh-token",
	})
	if err != nil {
		t.Fatalf("ChangePassword(fallback revoke all): %v", err)
	}
	if !cpAllResp.GetOk() || !cpAllResp.GetReauthRequired() || cpAllResp.GetAccessToken() != "" || cpAllResp.GetRefreshToken() != "" {
		t.Fatalf("want ok=true reauth_required=true with empty tokens, got %+v", cpAllResp)
	}
	if _, err := srv.GetProfile(devA2Ctx, &userv1.GetProfileRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("access token after fallback revoke-all: want Unauthenticated, got %v", err)
	}
	if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{RefreshToken: refResp.GetRefreshToken()}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("refresh token after fallback revoke-all: want Unauthenticated, got %v", err)
	}
}

type fakeGoogleOIDCServer struct {
	t            *testing.T
	srv          *httptest.Server
	privKey      *rsa.PrivateKey
	kid          string
	clientID     string
	clientSecret string
	mu           sync.Mutex
	nextClaims   map[string]any
	nextHeader   map[string]any
	nextSigKey   *rsa.PrivateKey
	tokenStatus  []int
	tokenCalls   atomic.Int32
	jwksCalls    atomic.Int32
}

func newFakeGoogleOIDCServer(t *testing.T, clientID, clientSecret string) *fakeGoogleOIDCServer {
	t.Helper()
	priv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("rsa.GenerateKey: %v", err)
	}
	f := &fakeGoogleOIDCServer{
		t:            t,
		privKey:      priv,
		kid:          "test-kid-1",
		clientID:     clientID,
		clientSecret: clientSecret,
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/token", f.handleToken)
	mux.HandleFunc("/jwks", f.handleJWKS)
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeGoogleOIDCServer) handleToken(w http.ResponseWriter, r *http.Request) {
	f.tokenCalls.Add(1)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "bad form", http.StatusBadRequest)
		return
	}
	f.mu.Lock()
	var forcedStatus int
	if len(f.tokenStatus) > 0 {
		forcedStatus = f.tokenStatus[0]
		f.tokenStatus = f.tokenStatus[1:]
	}
	claims := make(map[string]any, len(f.nextClaims))
	for k, v := range f.nextClaims {
		claims[k] = v
	}
	hdr := map[string]any{"alg": "RS256", "typ": "JWT", "kid": f.kid}
	for k, v := range f.nextHeader {
		hdr[k] = v
	}
	signKey := f.privKey
	if f.nextSigKey != nil {
		signKey = f.nextSigKey
	}
	f.mu.Unlock()

	if forcedStatus != 0 {
		w.WriteHeader(forcedStatus)
		_, _ = w.Write([]byte(`{"error":"forced"}`))
		return
	}
	if r.FormValue("grant_type") != "authorization_code" ||
		r.FormValue("client_id") != f.clientID ||
		r.FormValue("client_secret") != f.clientSecret ||
		r.FormValue("code_verifier") == "" ||
		r.FormValue("redirect_uri") == "" {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
		return
	}

	idToken := signFakeRS256JWT(f.t, hdr, claims, signKey)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": "google-access-tok",
		"token_type":   "Bearer",
		"id_token":     idToken,
	})
}

func (f *fakeGoogleOIDCServer) handleJWKS(w http.ResponseWriter, _ *http.Request) {
	f.jwksCalls.Add(1)
	f.mu.Lock()
	pub := &f.privKey.PublicKey
	kid := f.kid
	f.mu.Unlock()

	eBytes := big.NewInt(int64(pub.E)).Bytes()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=300")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"keys": []map[string]any{
			{
				"kty": "RSA",
				"use": "sig",
				"alg": "RS256",
				"kid": kid,
				"n":   base64.RawURLEncoding.EncodeToString(pub.N.Bytes()),
				"e":   base64.RawURLEncoding.EncodeToString(eBytes),
			},
		},
	})
}

func signFakeRS256JWT(t *testing.T, hdr, claims map[string]any, key *rsa.PrivateKey) string {
	t.Helper()
	hRaw, err := json.Marshal(hdr)
	if err != nil {
		t.Fatalf("marshal header: %v", err)
	}
	pRaw, err := json.Marshal(claims)
	if err != nil {
		t.Fatalf("marshal claims: %v", err)
	}
	hB64 := base64.RawURLEncoding.EncodeToString(hRaw)
	pB64 := base64.RawURLEncoding.EncodeToString(pRaw)
	signingInput := hB64 + "." + pB64
	digest := sha256.Sum256([]byte(signingInput))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
	if err != nil {
		t.Fatalf("rsa.SignPKCS1v15: %v", err)
	}
	return signingInput + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func TestTronBo0912_B11_GoogleOAuth(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	// 1. Disabled by default when credentials are missing -> FailedPrecondition OAUTH_DISABLED.
	t.Run("disabled when env credentials missing", func(t *testing.T) {
		srv, _, _, _, _ := newTestHarness(t)
		srv.googleOAuth = NewGoogleOAuthClient(GoogleOAuthConfig{})
		_, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
			Code:         "abc",
			CodeVerifier: "verifier",
			RedirectUri:  "https://nexusmart.vn/api/auth/google/callback",
			Nonce:        "n1",
		})
		if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "OAUTH_DISABLED") {
			t.Fatalf("disabled OAuth: want FailedPrecondition OAUTH_DISABLED, got %v", err)
		}
	})

	const (
		clientID     = "google-client-id-123"
		clientSecret = "super-secret-google-key-xyz"
		redirectURI  = "https://nexusmart.localhost:3300/api/auth/google/callback"
	)
	fakeGoogle := newFakeGoogleOIDCServer(t, clientID, clientSecret)
	srv, st, _, pub, authMgr := newTestHarness(t)
	var logBuf bytes.Buffer
	srv.log = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	srv.opts.Now = func() time.Time { return now }
	srv.googleOAuth = NewGoogleOAuthClient(GoogleOAuthConfig{
		ClientID:       clientID,
		ClientSecret:   clientSecret,
		TokenURL:       fakeGoogle.srv.URL + "/token",
		JWKSURL:        fakeGoogle.srv.URL + "/jwks",
		Issuer:         fakeGoogle.srv.URL,
		AttemptTimeout: 2 * time.Second,
		MaxRetries:     2,
		BaseBackoff:    5 * time.Millisecond,
		CBMaxFailures:  3,
		CBOpenTimeout:  20 * time.Second,
		Now:            func() time.Time { return now },
	})

	setClaims := func(sub, email, name, nonce string, verified bool, exp int64) {
		fakeGoogle.mu.Lock()
		fakeGoogle.nextHeader = nil
		fakeGoogle.nextSigKey = nil
		fakeGoogle.nextClaims = map[string]any{
			"iss":            fakeGoogle.srv.URL,
			"aud":            clientID,
			"sub":            sub,
			"email":          email,
			"email_verified": verified,
			"name":           name,
			"nonce":          nonce,
			"exp":            exp,
		}
		fakeGoogle.mu.Unlock()
	}

	// 2. New user signup: creates passwordless ACTIVE buyer, links sub, issues valid session.
	setClaims("google-sub-1", "NewGoogle@Example.com", "Nguyen Google", "nonce-1", true, now.Add(10*time.Minute).Unix())
	resp1, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code:         "auth-code-secret-1",
		CodeVerifier: "pkce-verifier-secret-1",
		RedirectUri:  redirectURI,
		Nonce:        "nonce-1",
		UserAgent:    "Chrome/131",
	})
	if err != nil {
		t.Fatalf("LoginWithGoogle new user: %v", err)
	}
	if !resp1.GetIsNewUser() || resp1.GetAccessToken() == "" || resp1.GetRefreshToken() == "" ||
		resp1.GetUser().GetEmail() != "newgoogle@example.com" ||
		resp1.GetUser().GetStatus() != userv1.UserStatus_USER_STATUS_ACTIVE {
		t.Fatalf("unexpected new user response: %+v", resp1)
	}
	st.mu.Lock()
	createdRow := st.users[resp1.GetUser().GetId()]
	st.mu.Unlock()
	if createdRow.PasswordHash != "" {
		t.Fatalf("expected passwordless OAuth account, got non-empty password_hash")
	}
	// Passwordless account cannot log in with password.
	if _, err := srv.Login(ctx, &userv1.LoginRequest{Email: "newgoogle@example.com", Password: "AnyPassword123!"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("password login on OAuth-only account: want Unauthenticated, got %v", err)
	}
	// Access token works on GetProfile.
	if _, err := srv.GetProfile(ctxWithToken(t, authMgr, resp1.GetAccessToken()), &userv1.GetProfileRequest{}); err != nil {
		t.Fatalf("GetProfile with Google OAuth JWT: %v", err)
	}

	// 3. Repeat login with same sub -> existing user, is_new_user=false.
	setClaims("google-sub-1", "newgoogle@example.com", "Nguyen Google", "nonce-2", true, now.Add(10*time.Minute).Unix())
	resp2, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code:         "auth-code-2",
		CodeVerifier: "pkce-verifier-2",
		RedirectUri:  redirectURI,
		Nonce:        "nonce-2",
	})
	if err != nil || resp2.GetIsNewUser() || resp2.GetUser().GetId() != resp1.GetUser().GetId() {
		t.Fatalf("repeat LoginWithGoogle: resp=%+v err=%v", resp2, err)
	}
	if got := fakeGoogle.jwksCalls.Load(); got != 1 {
		t.Fatalf("expected JWKS to be cached across logins, got %d fetches", got)
	}

	// 4. Link to existing verified ACTIVE email account.
	existingID := registerActiveUser(t, srv, pub, "existing-verified@example.com", "0907771122")
	setClaims("google-sub-link", "existing-verified@example.com", "Verified User", "nonce-3", true, now.Add(10*time.Minute).Unix())
	respLink, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code:         "auth-code-3",
		CodeVerifier: "pkce-verifier-3",
		RedirectUri:  redirectURI,
		Nonce:        "nonce-3",
	})
	if err != nil || respLink.GetIsNewUser() || respLink.GetUser().GetId() != existingID {
		t.Fatalf("link to existing verified account: resp=%+v want user=%s err=%v", respLink, existingID, err)
	}

	// 5. Pre-account takeover defense: unverified PENDING_VERIFICATION account is NOT linked; replaced cleanly.
	pendingReg, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Attacker Squat",
		Email:    "squatted@example.com",
		Phone:    "0907773344",
		Password: "AttackerPassword#123!",
	})
	if err != nil {
		t.Fatalf("Register squatted: %v", err)
	}
	setClaims("google-sub-victim", "squatted@example.com", "Real Victim", "nonce-4", true, now.Add(10*time.Minute).Unix())
	respVictim, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code:         "auth-code-4",
		CodeVerifier: "pkce-verifier-4",
		RedirectUri:  redirectURI,
		Nonce:        "nonce-4",
	})
	if err != nil || !respVictim.GetIsNewUser() || respVictim.GetUser().GetId() == pendingReg.GetUserId() {
		t.Fatalf("squatted email must create clean new user instead of linking pending account: resp=%+v err=%v", respVictim, err)
	}
	if _, err := srv.Login(ctx, &userv1.LoginRequest{Email: "squatted@example.com", Password: "AttackerPassword#123!"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("attacker password must not work after victim Google signup: %v", err)
	}

	// 6. LOCKED and SUSPENDED accounts are rejected with PermissionDenied ACCOUNT_LOCKED.
	st.mu.Lock()
	uLocked := st.users[existingID]
	uLocked.Status = StatusLocked
	st.users[existingID] = uLocked
	st.mu.Unlock()
	setClaims("google-sub-link", "existing-verified@example.com", "Verified User", "nonce-5", true, now.Add(10*time.Minute).Unix())
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c5", CodeVerifier: "v5", RedirectUri: redirectURI, Nonce: "nonce-5",
	}); status.Code(err) != codes.PermissionDenied || !strings.Contains(err.Error(), "ACCOUNT_LOCKED") {
		t.Fatalf("locked linked user: want PermissionDenied ACCOUNT_LOCKED, got %v", err)
	}

	suspEmailID := registerActiveUser(t, srv, pub, "suspended-user@example.com", "0907775566")
	st.mu.Lock()
	uSusp := st.users[suspEmailID]
	uSusp.Status = "SUSPENDED"
	st.users[suspEmailID] = uSusp
	st.mu.Unlock()
	setClaims("google-sub-susp", "suspended-user@example.com", "Susp User", "nonce-6", true, now.Add(10*time.Minute).Unix())
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c6", CodeVerifier: "v6", RedirectUri: redirectURI, Nonce: "nonce-6",
	}); status.Code(err) != codes.PermissionDenied || !strings.Contains(err.Error(), "ACCOUNT_LOCKED") {
		t.Fatalf("suspended email user: want PermissionDenied ACCOUNT_LOCKED, got %v", err)
	}

	// 7. Unverified Google email -> PermissionDenied OAUTH_EMAIL_UNVERIFIED.
	setClaims("google-sub-unver", "unverified@example.com", "No Verify", "nonce-7", false, now.Add(10*time.Minute).Unix())
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c7", CodeVerifier: "v7", RedirectUri: redirectURI, Nonce: "nonce-7",
	}); status.Code(err) != codes.PermissionDenied || !strings.Contains(err.Error(), "OAUTH_EMAIL_UNVERIFIED") {
		t.Fatalf("unverified email: want PermissionDenied OAUTH_EMAIL_UNVERIFIED, got %v", err)
	}

	// 8. Token verification failures: wrong nonce, expired, wrong iss, wrong aud, bad signature, alg=none.
	wrongKey, _ := rsa.GenerateKey(rand.Reader, 2048)
	tokenFailureCases := []struct {
		name  string
		setup func()
	}{
		{"wrong_nonce", func() {
			setClaims("s", "bad@example.com", "Bad", "different-nonce", true, now.Add(10*time.Minute).Unix())
		}},
		{"expired", func() {
			setClaims("s", "bad@example.com", "Bad", "nonce-bad", true, now.Add(-time.Second).Unix())
		}},
		{"wrong_iss", func() {
			setClaims("s", "bad@example.com", "Bad", "nonce-bad", true, now.Add(10*time.Minute).Unix())
			fakeGoogle.mu.Lock()
			fakeGoogle.nextClaims["iss"] = "https://evil.example.com"
			fakeGoogle.mu.Unlock()
		}},
		{"wrong_aud", func() {
			setClaims("s", "bad@example.com", "Bad", "nonce-bad", true, now.Add(10*time.Minute).Unix())
			fakeGoogle.mu.Lock()
			fakeGoogle.nextClaims["aud"] = "other-client-id"
			fakeGoogle.mu.Unlock()
		}},
		{"bad_signature", func() {
			setClaims("s", "bad@example.com", "Bad", "nonce-bad", true, now.Add(10*time.Minute).Unix())
			fakeGoogle.mu.Lock()
			fakeGoogle.nextSigKey = wrongKey
			fakeGoogle.mu.Unlock()
		}},
		{"alg_none", func() {
			setClaims("s", "bad@example.com", "Bad", "nonce-bad", true, now.Add(10*time.Minute).Unix())
			fakeGoogle.mu.Lock()
			fakeGoogle.nextHeader = map[string]any{"alg": "none", "kid": fakeGoogle.kid}
			fakeGoogle.mu.Unlock()
		}},
	}
	for _, tc := range tokenFailureCases {
		tc.setup()
		if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
			Code: "c-bad", CodeVerifier: "v-bad", RedirectUri: redirectURI, Nonce: "nonce-bad",
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("token failure %s: want InvalidArgument, got %v", tc.name, err)
		}
	}

	// 9. Resilience: 503 retries recover; 400 does not retry/trip breaker; sustained 503 opens circuit breaker.
	setClaims("google-sub-1", "newgoogle@example.com", "Nguyen Google", "nonce-retry", true, now.Add(10*time.Minute).Unix())
	fakeGoogle.mu.Lock()
	fakeGoogle.tokenStatus = []int{http.StatusServiceUnavailable, http.StatusServiceUnavailable}
	fakeGoogle.mu.Unlock()
	beforeRetry := fakeGoogle.tokenCalls.Load()
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c-retry", CodeVerifier: "v-retry", RedirectUri: redirectURI, Nonce: "nonce-retry",
	}); err != nil {
		t.Fatalf("expected transient 503x2 to succeed on 3rd attempt: %v", err)
	}
	if got := fakeGoogle.tokenCalls.Load() - beforeRetry; got != 3 {
		t.Fatalf("retry attempts = %d, want 3", got)
	}

	// 400 invalid_grant does NOT retry and does NOT trip breaker.
	fakeGoogle.mu.Lock()
	fakeGoogle.tokenStatus = []int{http.StatusBadRequest}
	fakeGoogle.mu.Unlock()
	before400 := fakeGoogle.tokenCalls.Load()
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c-400", CodeVerifier: "v-400", RedirectUri: redirectURI, Nonce: "nonce-retry",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("400 invalid_grant: want InvalidArgument, got %v", err)
	}
	if got := fakeGoogle.tokenCalls.Load() - before400; got != 1 {
		t.Fatalf("400 must not retry: calls = %d, want 1", got)
	}

	// 3 consecutive 503 failures trip circuit breaker; next call short-circuits with 0 HTTP calls.
	fakeGoogle.mu.Lock()
	fakeGoogle.tokenStatus = []int{http.StatusServiceUnavailable, http.StatusServiceUnavailable, http.StatusServiceUnavailable}
	fakeGoogle.mu.Unlock()
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c-cb", CodeVerifier: "v-cb", RedirectUri: redirectURI, Nonce: "nonce-retry",
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("sustained 503: want Unavailable, got %v", err)
	}
	beforeOpen := fakeGoogle.tokenCalls.Load()
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c-cb2", CodeVerifier: "v-cb2", RedirectUri: redirectURI, Nonce: "nonce-retry",
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("open circuit: want Unavailable, got %v", err)
	}
	if got := fakeGoogle.tokenCalls.Load() - beforeOpen; got != 0 {
		t.Fatalf("open circuit must not hit upstream: calls = %d, want 0", got)
	}

	// After openTimeout elapses, half-open probe succeeds and closes circuit.
	now = now.Add(25 * time.Second)
	setClaims("google-sub-1", "newgoogle@example.com", "Nguyen Google", "nonce-recover", true, now.Add(10*time.Minute).Unix())
	if _, err := srv.LoginWithGoogle(ctx, &userv1.LoginWithGoogleRequest{
		Code: "c-rec", CodeVerifier: "v-rec", RedirectUri: redirectURI, Nonce: "nonce-recover",
	}); err != nil {
		t.Fatalf("half-open recovery failed: %v", err)
	}

	// Logs must never leak client_secret, code, code_verifier, or issued tokens.
	logs := logBuf.String()
	for _, secret := range []string{clientSecret, "auth-code-secret-1", "pkce-verifier-secret-1", resp1.GetAccessToken(), resp1.GetRefreshToken()} {
		if strings.Contains(logs, secret) {
			t.Fatalf("SECURITY: secret %q leaked into OAuth logs", secret)
		}
	}
}

func TestTronBo0912_B11_LoginHandoff(t *testing.T) {
	srv, st, sec, pub, authMgr := newTestHarness(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	srv.opts.Now = func() time.Time { return now }
	sec.nowFn = func() time.Time { return now }

	userID := registerActiveUser(t, srv, pub, "handoff-user@example.com", "0906661122")
	loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
		Email:    "handoff-user@example.com",
		Password: "Password123!",
	})
	if err != nil {
		t.Fatalf("Login handoff user: %v", err)
	}
	userCtx := ctxWithToken(t, authMgr, loginResp.GetAccessToken())

	seedPublishedShopSiteForTest(t, st, uuid.NewString(), "shop-pub", "shop-custom.example.com", ShopStatusActive, SiteStatusPublished, DomainStatusActive, now)
	seedPublishedShopSiteForTest(t, st, uuid.NewString(), "shop-pending-dom", "pending-custom.example.com", ShopStatusActive, SiteStatusPublished, DomainStatusPending, now)
	seedPublishedShopSiteForTest(t, st, uuid.NewString(), "shop-draft", "", ShopStatusActive, SiteStatusDraft, "", now)
	seedPublishedShopSiteForTest(t, st, uuid.NewString(), "shop-susp", "", ShopStatusSuspended, SiteStatusPublished, "", now)

	// Unauthenticated & service token rejected.
	if _, err := srv.CreateLoginHandoff(ctx, &userv1.CreateLoginHandoffRequest{TargetHost: "nexusmart.localhost"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anon CreateLoginHandoff: want Unauthenticated, got %v", err)
	}
	if _, err := srv.CreateLoginHandoff(ctxWithService("order-service"), &userv1.CreateLoginHandoffRequest{TargetHost: "nexusmart.localhost"}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service CreateLoginHandoff: want PermissionDenied, got %v", err)
	}

	// Untrusted / unpublished / unverified / suspended hosts rejected with HANDOFF_INVALID.
	for _, badHost := range []string{
		"",
		"evil.example.com",
		"pending-custom.example.com",
		"shop-draft.nexusmart.localhost",
		"shop-susp.nexusmart.localhost",
		"https://shop-pub.nexusmart.localhost/path",
	} {
		if _, err := srv.CreateLoginHandoff(userCtx, &userv1.CreateLoginHandoffRequest{TargetHost: badHost}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("CreateLoginHandoff(%q): want InvalidArgument HANDOFF_INVALID, got %v", badHost, err)
		}
	}

	// Valid hosts: platform root, published subdomain, verified custom domain.
	for _, goodHost := range []string{"nexusmart.localhost", "shop-pub.nexusmart.localhost:3300", "shop-custom.example.com"} {
		cr, err := srv.CreateLoginHandoff(userCtx, &userv1.CreateLoginHandoffRequest{TargetHost: goodHost})
		if err != nil {
			t.Fatalf("CreateLoginHandoff(%q): %v", goodHost, err)
		}
		if cr.GetCode() == "" || cr.GetExpiresInSeconds() != 60 {
			t.Fatalf("CreateLoginHandoff(%q) unexpected response: %+v", goodHost, cr)
		}
		// Plain code must be hashed before storage (not stored verbatim as key).
		sec.mu.Lock()
		_, storedPlain := sec.loginHandoffs[cr.GetCode()]
		_, storedHash := sec.loginHandoffs[hashToken(cr.GetCode())]
		sec.mu.Unlock()
		if storedPlain || !storedHash {
			t.Fatalf("handoff code must be stored hashed only (plain=%v hash=%v)", storedPlain, storedHash)
		}

		// Redeem on matching host succeeds and issues usable session.
		red, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code:      cr.GetCode(),
			Host:      goodHost,
			UserAgent: "Safari/18",
		})
		if err != nil {
			t.Fatalf("RedeemLoginHandoff(%q): %v", goodHost, err)
		}
		if red.GetUser().GetId() != userID || red.GetAccessToken() == "" || red.GetRefreshToken() == "" {
			t.Fatalf("unexpected RedeemLoginHandoff response: %+v", red)
		}
		if _, err := srv.GetProfile(ctxWithToken(t, authMgr, red.GetAccessToken()), &userv1.GetProfileRequest{}); err != nil {
			t.Fatalf("redeemed JWT GetProfile: %v", err)
		}

		// Replay fails (single-use).
		if _, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
			Code: cr.GetCode(),
			Host: goodHost,
		}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
			t.Fatalf("handoff replay: want InvalidArgument HANDOFF_INVALID, got %v", err)
		}
	}

	// Host mismatch rejects AND burns the single-use code.
	crMismatch, err := srv.CreateLoginHandoff(userCtx, &userv1.CreateLoginHandoffRequest{TargetHost: "shop-pub.nexusmart.localhost"})
	if err != nil {
		t.Fatalf("CreateLoginHandoff mismatch setup: %v", err)
	}
	if _, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code: crMismatch.GetCode(),
		Host: "shop-custom.example.com",
	}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
		t.Fatalf("host mismatch: want InvalidArgument HANDOFF_INVALID, got %v", err)
	}
	if _, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code: crMismatch.GetCode(),
		Host: "shop-pub.nexusmart.localhost",
	}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
		t.Fatalf("code after host mismatch must be burned: want HANDOFF_INVALID, got %v", err)
	}

	// Expiry after 60s -> HANDOFF_INVALID.
	crExp, err := srv.CreateLoginHandoff(userCtx, &userv1.CreateLoginHandoffRequest{TargetHost: "shop-pub.nexusmart.localhost"})
	if err != nil {
		t.Fatalf("CreateLoginHandoff expiry setup: %v", err)
	}
	now = now.Add(61 * time.Second)
	if _, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code: crExp.GetCode(),
		Host: "shop-pub.nexusmart.localhost",
	}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "HANDOFF_INVALID") {
		t.Fatalf("expired handoff: want HANDOFF_INVALID, got %v", err)
	}

	// Locking user between Create and Redeem -> PermissionDenied ACCOUNT_LOCKED.
	crLock, err := srv.CreateLoginHandoff(userCtx, &userv1.CreateLoginHandoffRequest{TargetHost: "shop-pub.nexusmart.localhost"})
	if err != nil {
		t.Fatalf("CreateLoginHandoff lock setup: %v", err)
	}
	st.mu.Lock()
	u := st.users[userID]
	u.Status = StatusLocked
	st.users[userID] = u
	st.mu.Unlock()
	if _, err := srv.RedeemLoginHandoff(ctx, &userv1.RedeemLoginHandoffRequest{
		Code: crLock.GetCode(),
		Host: "shop-pub.nexusmart.localhost",
	}); status.Code(err) != codes.PermissionDenied || !strings.Contains(err.Error(), "ACCOUNT_LOCKED") {
		t.Fatalf("locked user redeem: want PermissionDenied ACCOUNT_LOCKED, got %v", err)
	}
}

func TestTronBo0912_SHIP01_UpdateAddressLegacy(t *testing.T) {
	srv, _, _, pub, _ := newTestHarness(t)

	userID := registerActiveUser(t, srv, pub, "ship01-buyer@example.com", "0905551234")
	userCtx := ctxWithUser(userID, RoleBuyer, "")

	created, err := srv.CreateAddress(userCtx, &userv1.CreateAddressRequest{
		RecipientName:  "Nguyen Van A",
		RecipientPhone: "0905551234",
		ProvinceCode:   "79",
		ProvinceName:   "TP. Hồ Chí Minh",
		WardCode:       "26734",
		WardName:       "Phường Bến Nghé",
		StreetAddress:  "12 Lê Lợi",
		LegacyProvince: "79",
		LegacyDistrict: "760",
		LegacyWard:     "26734",
	})
	if err != nil {
		t.Fatalf("CreateAddress: %v", err)
	}
	addrID := created.GetAddress().GetId()

	// 1. Update non-location fields without legacy_* -> preserves existing legacy_*.
	upd1, err := srv.UpdateAddress(userCtx, &userv1.UpdateAddressRequest{
		AddressId:     addrID,
		StreetAddress: "34 Lê Lợi",
	})
	if err != nil {
		t.Fatalf("UpdateAddress(street only): %v", err)
	}
	if upd1.GetAddress().GetLegacyProvinceCode() != "79" ||
		upd1.GetAddress().GetLegacyDistrictCode() != "760" ||
		upd1.GetAddress().GetLegacyWardCode() != "26734" {
		t.Fatalf("expected legacy codes preserved on street-only edit, got %+v", upd1.GetAddress())
	}

	// 2. Change ward/province WITHOUT sending legacy_* -> clears stale legacy_*.
	upd2, err := srv.UpdateAddress(userCtx, &userv1.UpdateAddressRequest{
		AddressId:    addrID,
		ProvinceCode: "01",
		ProvinceName: "TP. Hà Nội",
		WardCode:     "00001",
		WardName:     "Phường Phúc Xá",
	})
	if err != nil {
		t.Fatalf("UpdateAddress(location changed without legacy): %v", err)
	}
	if upd2.GetAddress().GetLegacyProvinceCode() != "" ||
		upd2.GetAddress().GetLegacyDistrictCode() != "" ||
		upd2.GetAddress().GetLegacyWardCode() != "" {
		t.Fatalf("expected stale legacy codes cleared on location change, got %+v", upd2.GetAddress())
	}

	// 3. Update with explicit new legacy_* codes -> persists them.
	upd3, err := srv.UpdateAddress(userCtx, &userv1.UpdateAddressRequest{
		AddressId:          addrID,
		ProvinceCode:       "01",
		WardCode:           "00001",
		LegacyProvinceCode: "01",
		LegacyDistrictCode: "001",
		LegacyWardCode:     "00001",
	})
	if err != nil {
		t.Fatalf("UpdateAddress(with new legacy): %v", err)
	}
	if upd3.GetAddress().GetLegacyProvinceCode() != "01" ||
		upd3.GetAddress().GetLegacyDistrictCode() != "001" ||
		upd3.GetAddress().GetLegacyWardCode() != "00001" {
		t.Fatalf("expected new legacy codes saved, got %+v", upd3.GetAddress())
	}
}

func TestTronBo0912_S18_PriceInflationViolation(t *testing.T) {
	srv, st, _, _, _ := newTestHarness(t)
	ctx := context.Background()

	ownerID := uuid.NewString()
	shopID := uuid.NewString()
	st.mu.Lock()
	st.shops[shopID] = db.Shop{
		ID:          shopID,
		OwnerUserID: ownerID,
		Name:        "Shop S18",
		Slug:        "shop-s18",
		Status:      ShopStatusActive,
	}
	st.mu.Unlock()

	svcCtx := func(name string) context.Context {
		return auth.WithClaims(ctx, &auth.Claims{
			Role:             auth.ServiceRole,
			Service:          name,
			RegisteredClaims: jwt.RegisteredClaims{Subject: name},
		})
	}

	// Strict pairing: only promotion-service may record PRICE_INFLATION.
	for _, badSvc := range []string{"order-service", "product-service", "shipping-service"} {
		if _, err := srv.RecordShopViolation(svcCtx(badSvc), &userv1.RecordShopViolationRequest{
			ShopId:  shopID,
			Kind:    ShopViolationKindPriceInflation,
			RefType: "shop_discount_program",
			RefId:   "prog-spoof",
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s recording PRICE_INFLATION: want PermissionDenied, got %v", badSvc, err)
		}
	}
	// promotion-service cannot spoof other violation kinds.
	if _, err := srv.RecordShopViolation(svcCtx("promotion-service"), &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "ord-spoof",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("promotion-service recording ORDER_CONFIRM_TIMEOUT: want PermissionDenied, got %v", err)
	}
	// Wrong ref_type rejected.
	if _, err := srv.RecordShopViolation(svcCtx("promotion-service"), &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindPriceInflation,
		RefType: "order",
		RefId:   "prog-bad-ref",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("wrong ref_type for PRICE_INFLATION: want InvalidArgument, got %v", err)
	}

	// Valid record (with empty ref_type defaulting to shop_discount_program) + idempotent replay.
	rec1, err := srv.RecordShopViolation(svcCtx("promotion-service"), &userv1.RecordShopViolationRequest{
		ShopId: shopID,
		Kind:   ShopViolationKindPriceInflation,
		RefId:  "prog-123",
		Note:   "Tăng giá gốc trong 30 ngày trước khi giảm giá",
	})
	if err != nil || rec1.GetAlreadyExisted() ||
		rec1.GetViolation().GetKind() != ShopViolationKindPriceInflation ||
		rec1.GetViolation().GetRefType() != "shop_discount_program" ||
		rec1.GetViolation().GetCreatedByService() != "promotion-service" {
		t.Fatalf("RecordShopViolation PRICE_INFLATION: resp=%+v err=%v", rec1, err)
	}

	rec2, err := srv.RecordShopViolation(svcCtx("promotion-service"), &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindPriceInflation,
		RefType: "shop_discount_program",
		RefId:   "prog-123",
	})
	if err != nil || !rec2.GetAlreadyExisted() || rec2.GetViolation().GetId() != rec1.GetViolation().GetId() {
		t.Fatalf("idempotent replay PRICE_INFLATION: resp=%+v err=%v", rec2, err)
	}

	// Visible via ListShopViolations for seller.
	listResp, err := srv.ListShopViolations(ctxWithUser(ownerID, RoleSeller, shopID), &userv1.ListShopViolationsRequest{})
	if err != nil || listResp.GetTotal() != 1 || listResp.GetViolations()[0].GetKind() != ShopViolationKindPriceInflation {
		t.Fatalf("ListShopViolations: resp=%+v err=%v", listResp, err)
	}
}

func TestTronBo0912_PAY02_PhoneOTPPayloadAndMasking(t *testing.T) {
	clk := newW2BClock(time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC))
	srv, _, sec, pub, logBuf := newW2BHarness(t, Options{Now: clk.Now})
	sec.nowFn = clk.Now

	const rawPhone = "0901234789"
	userID := registerActiveUser(t, srv, pub, "pay02-buyer@example.com", "")
	userCtx := ctxWithUser(userID, RoleBuyer, "")

	// Request with +84 formatted phone -> event payload carries canonical 0xxxxxxxxx Phone + PhoneMasked.
	resp, err := srv.RequestPhoneOTP(userCtx, &userv1.RequestPhoneOTPRequest{Phone: "+84 901-234-789"})
	if err != nil || !resp.GetSent() || resp.GetPhoneMasked() != "090****789" {
		t.Fatalf("RequestPhoneOTP: resp=%+v err=%v", resp, err)
	}
	if len(pub.phoneOTPRequested) != 1 {
		t.Fatalf("expected 1 phone OTP event, got %d", len(pub.phoneOTPRequested))
	}
	ev := pub.phoneOTPRequested[0]
	if ev.Phone != rawPhone || ev.PhoneMasked != "090****789" || len(ev.OTP) != 6 {
		t.Fatalf("unexpected PhoneOTPRequestedPayload: phone=%q masked=%q otpLen=%d", ev.Phone, ev.PhoneMasked, len(ev.OTP))
	}

	// Failure path (publish error) must also mask phone and never log raw phone or OTP.
	clk.Advance(61 * time.Second)
	pub.publishPhoneOTPErr = errors.New("nats down")
	if _, err := srv.RequestPhoneOTP(userCtx, &userv1.RequestPhoneOTPRequest{Phone: rawPhone}); status.Code(err) != codes.Internal {
		t.Fatalf("RequestPhoneOTP on publish error: want Internal, got %v", err)
	}
	pub.publishPhoneOTPErr = nil

	assertNoSensitiveLeak(t, "pay02 phone otp logs", logBuf.String(), ev.OTP, rawPhone, "+84 901-234-789")
}
