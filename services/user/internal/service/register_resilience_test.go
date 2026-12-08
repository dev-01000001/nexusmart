package service

import (
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/user/internal/password"
	"github.com/nexusmart/core/services/user/internal/security"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestRegisterRollsBackPendingUserAndOTPOnPublishFailure(t *testing.T) {
	srv, store, sec, pub, _ := newTestHarness(t)
	ctx := context.Background()

	pub.publishUserRegisteredErr = errors.New("nats: no response from stream")

	_, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Nguyen Van A",
		Email:    "retry-buyer@example.com",
		Phone:    "0901234567",
		Password: "StrongPassword123!",
	})
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("Register error code = %v, want Unavailable (err=%v)", status.Code(err), err)
	}

	// Compensating rollback must remove the orphaned PENDING_VERIFICATION row and OTP.
	if _, lookupErr := store.GetUserByEmail(ctx, "retry-buyer@example.com"); !errors.Is(lookupErr, pgx.ErrNoRows) {
		t.Fatalf("expected orphaned pending user to be rolled back, got err=%v", lookupErr)
	}
	if otpErr := sec.VerifyOTP(ctx, "retry-buyer@example.com", "000000"); !errors.Is(otpErr, security.ErrOTPNotFound) {
		t.Fatalf("expected OTP to be deleted on publish rollback, got err=%v", otpErr)
	}

	// Once NATS recovers, retrying registration with the exact same email must succeed cleanly.
	pub.publishUserRegisteredErr = nil
	regResp, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Nguyen Van A",
		Email:    "retry-buyer@example.com",
		Phone:    "0901234567",
		Password: "StrongPassword123!",
	})
	if err != nil {
		t.Fatalf("retry Register after recovery failed: %v", err)
	}
	if regResp.GetStatus() != StatusPendingVerification {
		t.Fatalf("status = %q, want %q", regResp.GetStatus(), StatusPendingVerification)
	}
	if len(pub.userRegistered) != 1 {
		t.Fatalf("published user.registered events = %d, want 1", len(pub.userRegistered))
	}

	verifyResp, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{
		Email: "retry-buyer@example.com",
		Otp:   pub.userRegistered[0].OTP,
	})
	if err != nil {
		t.Fatalf("VerifyOTP after recovery failed: %v", err)
	}
	if !verifyResp.GetVerified() || verifyResp.GetUser().GetStatus() != userv1.UserStatus_USER_STATUS_ACTIVE {
		t.Fatalf("expected verified ACTIVE user, got verified=%v status=%v", verifyResp.GetVerified(), verifyResp.GetUser().GetStatus())
	}
}

func TestRegisterRollsBackPendingUserOnSaveOTPFailure(t *testing.T) {
	srv, store, sec, pub, _ := newTestHarness(t)
	ctx := context.Background()

	sec.saveOTPErr = errors.New("redis: connection refused")

	_, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Tran Thi B",
		Email:    "redis-fail@example.com",
		Password: "StrongPassword123!",
	})
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("Register error code = %v, want Unavailable (err=%v)", status.Code(err), err)
	}
	if _, lookupErr := store.GetUserByEmail(ctx, "redis-fail@example.com"); !errors.Is(lookupErr, pgx.ErrNoRows) {
		t.Fatalf("expected pending user to be deleted when SaveOTP fails, got err=%v", lookupErr)
	}
	if len(pub.userRegistered) != 0 {
		t.Fatalf("expected 0 published events when SaveOTP fails, got %d", len(pub.userRegistered))
	}

	// Recover Redis and ensure the user can register with the same email immediately.
	sec.saveOTPErr = nil
	if _, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Tran Thi B",
		Email:    "redis-fail@example.com",
		Password: "StrongPassword123!",
	}); err != nil {
		t.Fatalf("retry Register after Redis recovery failed: %v", err)
	}
}

func TestDeletePendingUserByIDNeverDeletesActiveUser(t *testing.T) {
	srv, store, _, pub, _ := newTestHarness(t)
	ctx := context.Background()

	activeUserID := registerActiveUser(t, srv, pub, "active-safe@example.com", "0909876543")
	rows, err := store.DeletePendingUserByID(ctx, activeUserID)
	if err != nil {
		t.Fatalf("DeletePendingUserByID returned error: %v", err)
	}
	if rows != 0 {
		t.Fatalf("DeletePendingUserByID rows = %d, want 0 for ACTIVE user", rows)
	}
	u, err := store.GetUserByID(ctx, activeUserID)
	if err != nil || u.Status != StatusActive {
		t.Fatalf("expected ACTIVE user to remain intact, got user=%+v err=%v", u, err)
	}
}

func TestResendOTPCleansUpUndeliveredOTPWithoutDeletingPendingUser(t *testing.T) {
	srv, store, sec, pub, _ := newTestHarness(t)
	ctx := context.Background()

	regResp, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Le Van C",
		Email:    "resend-fail@example.com",
		Password: "StrongPassword123!",
	})
	if err != nil {
		t.Fatalf("initial Register failed: %v", err)
	}

	pub.publishUserRegisteredErr = errors.New("nats: jetstream unavailable")
	_, err = srv.ResendOTP(ctx, &userv1.ResendOTPRequest{Email: "resend-fail@example.com"})
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("ResendOTP error code = %v, want Unavailable (err=%v)", status.Code(err), err)
	}

	// Pending user must remain intact so user can resend once NATS is healthy again.
	u, err := store.GetUserByID(ctx, regResp.GetUserId())
	if err != nil || u.Status != StatusPendingVerification {
		t.Fatalf("expected pending user to remain intact, got user=%+v err=%v", u, err)
	}
	// Undelivered OTP must have been removed from Redis.
	if otpErr := sec.VerifyOTP(ctx, "resend-fail@example.com", pub.userRegistered[0].OTP); !errors.Is(otpErr, security.ErrOTPNotFound) {
		t.Fatalf("expected undelivered OTP to be deleted, got err=%v", otpErr)
	}

	// Recovery resend + verify succeeds.
	pub.publishUserRegisteredErr = nil
	if _, err := srv.ResendOTP(ctx, &userv1.ResendOTPRequest{Email: "resend-fail@example.com"}); err != nil {
		t.Fatalf("ResendOTP after recovery failed: %v", err)
	}
	if len(pub.userRegistered) != 2 {
		t.Fatalf("expected 2 published events, got %d", len(pub.userRegistered))
	}
	if _, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{
		Email: "resend-fail@example.com",
		Otp:   pub.userRegistered[1].OTP,
	}); err != nil {
		t.Fatalf("VerifyOTP with resent code failed: %v", err)
	}
}

func TestAuthRPCsReturnUnavailableWhenSecurityStoreIsNil(t *testing.T) {
	store := newMemStore()
	pub := &memPublisher{}
	hasher := password.NewDefaultHasher()
	authMgr, err := authtest.NewManager("test-secret-key-hs256", 15*time.Minute)
	if err != nil {
		t.Fatalf("init auth manager: %v", err)
	}
	log := logger.New("user-test", logger.WithWriter(io.Discard))
	srv := NewServer(store, nil, hasher, authMgr, pub, log, Options{})
	ctx := context.Background()

	if _, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Nil Sec",
		Email:    "nil-sec@example.com",
		Password: "StrongPassword123!",
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("Register with nil sec = %v, want Unavailable", status.Code(err))
	}
	if _, lookupErr := store.GetUserByEmail(ctx, "nil-sec@example.com"); !errors.Is(lookupErr, pgx.ErrNoRows) {
		t.Fatalf("Register with nil sec should not create user, got err=%v", lookupErr)
	}
	if _, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{Email: "nil-sec@example.com", Otp: "123456"}); status.Code(err) != codes.Unavailable {
		t.Fatalf("VerifyOTP with nil sec = %v, want Unavailable", status.Code(err))
	}
	if _, err := srv.ResendOTP(ctx, &userv1.ResendOTPRequest{Email: "nil-sec@example.com"}); status.Code(err) != codes.Unavailable {
		t.Fatalf("ResendOTP with nil sec = %v, want Unavailable", status.Code(err))
	}
	if _, err := srv.ForgotPassword(ctx, &userv1.ForgotPasswordRequest{Email: "nil-sec@example.com"}); status.Code(err) != codes.Unavailable {
		t.Fatalf("ForgotPassword with nil sec = %v, want Unavailable", status.Code(err))
	}
	if _, err := srv.Login(ctx, &userv1.LoginRequest{Email: "nil-sec@example.com", Password: "StrongPassword123!"}); status.Code(err) != codes.Unavailable {
		t.Fatalf("Login with nil sec = %v, want Unavailable", status.Code(err))
	}
	tok, _, _, tokErr := authMgr.SignAccessToken("11111111-1111-4111-8111-111111111111", RoleBuyer, "")
	if tokErr != nil {
		t.Fatalf("SignAccessToken: %v", tokErr)
	}
	if _, err := srv.Logout(ctxWithToken(t, authMgr, tok), &userv1.LogoutRequest{}); status.Code(err) != codes.Unavailable {
		t.Fatalf("Logout with nil sec = %v, want Unavailable", status.Code(err))
	}
}

func TestBootstrapAdminDoesNotRePromoteOrUnlockExistingAccount(t *testing.T) {
	_, store, _, _, _ := newTestHarness(t)
	hasher := password.NewDefaultHasher()
	log := logger.New("user-test", logger.WithWriter(io.Discard))
	ctx := context.Background()

	if err := BootstrapAdmin(ctx, store, hasher, log, "boot@nexusmart.local", "StrongBootPass123!"); err != nil {
		t.Fatalf("initial bootstrap failed: %v", err)
	}
	u, err := store.GetUserByEmail(ctx, "boot@nexusmart.local")
	if err != nil {
		t.Fatalf("GetUserByEmail: %v", err)
	}
	if len(store.auditLogs) == 0 {
		t.Fatalf("expected initial bootstrap creation to record an audit log")
	}

	// Simulate operator locking and demoting the bootstrap account.
	store.mu.Lock()
	locked := store.users[u.ID]
	locked.Role = RoleBuyer
	locked.Status = StatusLocked
	locked.LockReason = "compromised"
	store.users[u.ID] = locked
	store.mu.Unlock()

	// Re-running BootstrapAdmin on restart must NOT unlock or re-promote it.
	if err := BootstrapAdmin(ctx, store, hasher, log, "boot@nexusmart.local", "StrongBootPass123!"); err != nil {
		t.Fatalf("second bootstrap failed: %v", err)
	}
	after, err := store.GetUserByID(ctx, u.ID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	if after.Status != StatusLocked || after.Role != RoleBuyer {
		t.Fatalf("BootstrapAdmin mutated existing account: role=%q status=%q, want buyer/LOCKED", after.Role, after.Status)
	}
}

func TestRegisterReclaimsExpiredPendingVerification(t *testing.T) {
	srv, store, _, pub, _ := newTestHarness(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	srv.opts.Now = func() time.Time { return now }

	first, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Squatter",
		Email:    "victim@example.com",
		Password: "AttackerPassword123!",
	})
	if err != nil {
		t.Fatalf("first Register: %v", err)
	}
	store.mu.Lock()
	u := store.users[first.GetUserId()]
	u.CreatedAt = now.Add(-20 * time.Minute)
	store.users[first.GetUserId()] = u
	store.mu.Unlock()

	// After OTP TTL expires, legitimate owner can register with their own password.
	second, err := srv.Register(ctx, &userv1.RegisterRequest{
		FullName: "Real Owner",
		Email:    "victim@example.com",
		Password: "VictimPassword123!",
	})
	if err != nil {
		t.Fatalf("reclaim Register failed: %v", err)
	}
	if second.GetUserId() == first.GetUserId() {
		t.Fatalf("expected new user ID after reclaiming expired pending signup")
	}
	otp := pub.userRegistered[len(pub.userRegistered)-1].OTP
	if _, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{Email: "victim@example.com", Otp: otp}); err != nil {
		t.Fatalf("VerifyOTP failed: %v", err)
	}
	if _, err := srv.Login(ctx, &userv1.LoginRequest{Email: "victim@example.com", Password: "AttackerPassword123!"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("attacker password must not log in after reclaim, got %v", err)
	}
	if _, err := srv.Login(ctx, &userv1.LoginRequest{Email: "victim@example.com", Password: "VictimPassword123!"}); err != nil {
		t.Fatalf("owner password login failed: %v", err)
	}
}

func TestIsValidEmailStrict(t *testing.T) {
	invalid := []string{
		"",
		"plain",
		"a@b",
		"a@b..com",
		"a@b.-com",
		"a b@example.com",
		"a\r\nb@example.com",
		"a@example.com,b@example.com",
		"<a@example.com>",
		"a@@example.com",
	}
	for _, em := range invalid {
		if isValidEmail(em) {
			t.Fatalf("expected isValidEmail(%q) == false", em)
		}
	}
	if !isValidEmail("valid.user+tag@example.co.vn") {
		t.Fatalf("expected valid email to pass")
	}
}
