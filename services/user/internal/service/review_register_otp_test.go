package service

import (
	"context"
	"errors"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/security"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type clockedOTPSecurity struct {
	*memSecurity
	nowFn       func() time.Time
	otpExpires  map[string]time.Time
	hasOTPErr   error
	hasOTPCalls int
}

func newClockedOTPSecurity(base *memSecurity, nowFn func() time.Time) *clockedOTPSecurity {
	return &clockedOTPSecurity{
		memSecurity: base,
		nowFn:       nowFn,
		otpExpires:  make(map[string]time.Time),
	}
}

func (c *clockedOTPSecurity) SaveOTP(ctx context.Context, email, code string, ttl time.Duration) error {
	if err := c.memSecurity.SaveOTP(ctx, email, code, ttl); err != nil {
		return err
	}
	c.otpExpires[normalizeEmail(email)] = c.nowFn().Add(ttl)
	return nil
}

func (c *clockedOTPSecurity) DeleteOTP(ctx context.Context, email string) error {
	delete(c.otpExpires, normalizeEmail(email))
	return c.memSecurity.DeleteOTP(ctx, email)
}

func (c *clockedOTPSecurity) VerifyOTP(ctx context.Context, email, code string) error {
	k := normalizeEmail(email)
	exp, ok := c.otpExpires[k]
	if !ok || !c.nowFn().Before(exp) {
		delete(c.otpExpires, k)
		return security.ErrOTPNotFound
	}
	err := c.memSecurity.VerifyOTP(ctx, email, code)
	if err == nil {
		delete(c.otpExpires, k)
	}
	return err
}

func (c *clockedOTPSecurity) HasActiveOTP(_ context.Context, email string) (bool, error) {
	c.hasOTPCalls++
	if c.hasOTPErr != nil {
		return false, c.hasOTPErr
	}
	exp, ok := c.otpExpires[normalizeEmail(email)]
	if !ok {
		return false, nil
	}
	return c.nowFn().Before(exp), nil
}

func TestReview_RegisterRespectsResentActiveOTP(t *testing.T) {
	t.Run("SameEmail_ResendOTPExtendsProtectionPastCreatedAt", func(t *testing.T) {
		srv, store, baseSec, pub, _ := newTestHarness(t)
		ctx := context.Background()
		curNow := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
		srv.opts.Now = func() time.Time { return curNow }
		srv.opts.OTPTTL = 10 * time.Minute
		sec := newClockedOTPSecurity(baseSec, func() time.Time { return curNow })
		srv.sec = sec

		reg, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "Alice Real",
			Email:    "alice@example.com",
			Password: "StrongPassword123!",
		})
		if err != nil {
			t.Fatalf("initial Register: %v", err)
		}
		store.mu.Lock()
		u := store.users[reg.GetUserId()]
		u.CreatedAt = curNow
		store.users[reg.GetUserId()] = u
		store.mu.Unlock()

		// At t=9m, Alice resends OTP (valid until t=19m).
		curNow = curNow.Add(9 * time.Minute)
		if _, err := srv.ResendOTP(ctx, &userv1.ResendOTPRequest{Email: "alice@example.com"}); err != nil {
			t.Fatalf("ResendOTP: %v", err)
		}
		resentOTP := pub.userRegistered[len(pub.userRegistered)-1].OTP

		// At t=10m01s (past CreatedAt + OTPTTL, but resent OTP is still active until t=19m):
		curNow = curNow.Add(1*time.Minute + time.Second)
		if _, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "Attacker",
			Email:    "alice@example.com",
			Password: "OtherPassword123!",
		}); status.Code(err) != codes.AlreadyExists {
			t.Fatalf("Register with same email during active resent OTP = %v, want AlreadyExists", err)
		}

		// Original pending account and resent OTP must remain intact.
		if _, err := store.GetUserByID(ctx, reg.GetUserId()); err != nil {
			t.Fatalf("original pending user was deleted despite active resent OTP: %v", err)
		}
		if _, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{
			Email: "alice@example.com",
			Otp:   resentOTP,
		}); err != nil {
			t.Fatalf("VerifyOTP with resent OTP failed after blocked Register: %v", err)
		}
	})

	t.Run("SamePhone_ResendOTPExtendsProtectionPastCreatedAt", func(t *testing.T) {
		srv, store, baseSec, pub, _ := newTestHarness(t)
		ctx := context.Background()
		curNow := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
		srv.opts.Now = func() time.Time { return curNow }
		srv.opts.OTPTTL = 10 * time.Minute
		sec := newClockedOTPSecurity(baseSec, func() time.Time { return curNow })
		srv.sec = sec

		reg, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "Alice Phone",
			Email:    "alice-phone@example.com",
			Phone:    "0901234567",
			Password: "StrongPassword123!",
		})
		if err != nil {
			t.Fatalf("initial Register: %v", err)
		}
		store.mu.Lock()
		u := store.users[reg.GetUserId()]
		u.CreatedAt = curNow
		// GetUserByPhone filters phone_verified=TRUE; set it to exercise the phone reclaim branch.
		u.PhoneVerified = true
		store.users[reg.GetUserId()] = u
		store.mu.Unlock()

		curNow = curNow.Add(9 * time.Minute)
		if _, err := srv.ResendOTP(ctx, &userv1.ResendOTPRequest{Email: "alice-phone@example.com"}); err != nil {
			t.Fatalf("ResendOTP: %v", err)
		}
		resentOTP := pub.userRegistered[len(pub.userRegistered)-1].OTP

		// At t=10m01s, different email with same phone must NOT delete Alice's pending record.
		curNow = curNow.Add(1*time.Minute + time.Second)
		if _, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "Other User",
			Email:    "other@example.com",
			Phone:    "0901234567",
			Password: "OtherPassword123!",
		}); status.Code(err) != codes.AlreadyExists {
			t.Fatalf("Register with same phone during active resent OTP = %v, want AlreadyExists", err)
		}
		if _, err := srv.VerifyOTP(ctx, &userv1.VerifyOTPRequest{
			Email: "alice-phone@example.com",
			Otp:   resentOTP,
		}); err != nil {
			t.Fatalf("VerifyOTP with resent OTP failed after blocked phone Register: %v", err)
		}
	})

	t.Run("AfterResentOTPExpires_ReclaimSucceeds", func(t *testing.T) {
		srv, store, baseSec, _, _ := newTestHarness(t)
		ctx := context.Background()
		curNow := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
		srv.opts.Now = func() time.Time { return curNow }
		srv.opts.OTPTTL = 10 * time.Minute
		sec := newClockedOTPSecurity(baseSec, func() time.Time { return curNow })
		srv.sec = sec

		reg, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "Abandoned",
			Email:    "abandoned@example.com",
			Password: "OldPassword123!",
		})
		if err != nil {
			t.Fatalf("initial Register: %v", err)
		}
		store.mu.Lock()
		u := store.users[reg.GetUserId()]
		u.CreatedAt = curNow
		store.users[reg.GetUserId()] = u
		store.mu.Unlock()

		curNow = curNow.Add(9 * time.Minute)
		if _, err := srv.ResendOTP(ctx, &userv1.ResendOTPRequest{Email: "abandoned@example.com"}); err != nil {
			t.Fatalf("ResendOTP: %v", err)
		}

		// Advance past t=19m so resent OTP has genuinely expired.
		curNow = curNow.Add(10*time.Minute + time.Second)
		reclaimed, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "Legit Owner",
			Email:    "abandoned@example.com",
			Password: "NewPassword123!",
		})
		if err != nil {
			t.Fatalf("Register after resent OTP expiry failed: %v", err)
		}
		if reclaimed.GetUserId() == reg.GetUserId() {
			t.Fatalf("expected new user ID after reclaiming expired pending signup")
		}
	})

	t.Run("RedisCheckError_FailsClosedWithoutDeletingPendingUser", func(t *testing.T) {
		srv, store, baseSec, _, _ := newTestHarness(t)
		ctx := context.Background()
		curNow := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
		srv.opts.Now = func() time.Time { return curNow }
		srv.opts.OTPTTL = 10 * time.Minute
		sec := newClockedOTPSecurity(baseSec, func() time.Time { return curNow })
		srv.sec = sec

		reg, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "Pending User",
			Email:    "rediserr@example.com",
			Password: "OldPassword123!",
		})
		if err != nil {
			t.Fatalf("initial Register: %v", err)
		}
		store.mu.Lock()
		u := store.users[reg.GetUserId()]
		u.CreatedAt = curNow
		store.users[reg.GetUserId()] = u
		store.mu.Unlock()

		curNow = curNow.Add(11 * time.Minute)
		sec.hasOTPErr = errors.New("redis connection refused")

		if _, err := srv.Register(ctx, &userv1.RegisterRequest{
			FullName: "New User",
			Email:    "rediserr@example.com",
			Password: "NewPassword123!",
		}); status.Code(err) != codes.Unavailable {
			t.Fatalf("Register on Redis error = %v, want Unavailable", err)
		}
		if _, err := store.GetUserByID(ctx, reg.GetUserId()); err != nil {
			t.Fatalf("pending user must not be deleted when Redis check errors: %v", err)
		}
	})
}
