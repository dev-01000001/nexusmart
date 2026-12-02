package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"strings"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/peer"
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

func TestUCB19_PasswordChangedOutboxEvents(t *testing.T) {
	srv, store, sec, pub, authMgr := newTestHarness(t)
	trigger := make(chan struct{}, 8)
	srv.outboxTrigger = trigger

	fixedNow := time.Now().UTC().Truncate(time.Second)
	srv.opts.Now = func() time.Time { return fixedNow }
	sec.nowFn = func() time.Time { return fixedNow }

	const (
		email     = "ucb19-outbox@example.com"
		pass1     = "InitialPass#2026!"
		pass2     = "ChangedPass#2026!"
		pass3     = "ResetPass#2026!"
		rawIPAddr = "203.0.113.42"
	)

	regResp, err := srv.Register(context.Background(), &userv1.RegisterRequest{
		FullName: "Nguyen Van Bao Mat",
		Email:    email,
		Phone:    "0905557788",
		Password: pass1,
	})
	if err != nil {
		t.Fatalf("Register: %v", err)
	}
	userID := regResp.GetUserId()
	otp := pub.userRegistered[len(pub.userRegistered)-1].OTP
	if _, err := srv.VerifyOTP(context.Background(), &userv1.VerifyOTPRequest{Email: email, Otp: otp}); err != nil {
		t.Fatalf("VerifyOTP: %v", err)
	}

	loginResp, err := srv.Login(context.Background(), &userv1.LoginRequest{Email: email, Password: pass1})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	userCtx := peer.NewContext(ctxWithToken(t, authMgr, loginResp.GetAccessToken()), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP(rawIPAddr), Port: 54321},
	})

	drainTrigger := func() int {
		n := 0
		for {
			select {
			case <-trigger:
				n++
			default:
				return n
			}
		}
	}

	snapshotPasswordChangedOutbox := func() []db.OutboxEvent {
		store.mu.Lock()
		defer store.mu.Unlock()
		var out []db.OutboxEvent
		for _, ev := range store.outboxEvents {
			if ev.EventType == "user.password_changed" {
				out = append(out, ev)
			}
		}
		return out
	}

	// 1. ChangePassword failure (Redis SetRevokedBefore outage) rolls back tx -> 0 outbox rows, no trigger.
	sec.mu.Lock()
	sec.setRevokedBeforeErr = errors.New("redis unavailable")
	sec.mu.Unlock()
	if _, err := srv.ChangePassword(userCtx, &userv1.ChangePasswordRequest{
		CurrentPassword: pass1,
		NewPassword:     pass2,
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("ChangePassword during Redis outage: want Unavailable, got %v", err)
	}
	sec.mu.Lock()
	sec.setRevokedBeforeErr = nil
	sec.mu.Unlock()

	if got := snapshotPasswordChangedOutbox(); len(got) != 0 {
		t.Fatalf("rolled-back ChangePassword must leave 0 user.password_changed outbox rows, got %d", len(got))
	}
	if trig := drainTrigger(); trig != 0 {
		t.Fatalf("rolled-back ChangePassword must not notify outboxTrigger, got %d", trig)
	}

	// 2. Successful ChangePassword writes 1 outbox row in same tx (works even with nil direct pub) and triggers outbox relay.
	srv.pub = nil
	if _, err := srv.ChangePassword(userCtx, &userv1.ChangePasswordRequest{
		CurrentPassword: pass1,
		NewPassword:     pass2,
	}); err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	srv.pub = pub

	evs := snapshotPasswordChangedOutbox()
	if len(evs) != 1 {
		t.Fatalf("outbox user.password_changed count after ChangePassword = %d, want 1", len(evs))
	}
	if evs[0].AggregateID != userID {
		t.Fatalf("outbox aggregate_id = %q, want %q", evs[0].AggregateID, userID)
	}
	rawPayload := string(evs[0].PayloadJSON)
	for _, forbidden := range []string{pass1, pass2, rawIPAddr} {
		if strings.Contains(rawPayload, forbidden) {
			t.Fatalf("SECURITY: forbidden secret/raw IP %q leaked in ChangePassword outbox payload: %s", forbidden, rawPayload)
		}
	}
	var p1 map[string]any
	if err := json.Unmarshal(evs[0].PayloadJSON, &p1); err != nil {
		t.Fatalf("unmarshal ChangePassword payload: %v", err)
	}
	if p1["user_id"] != userID || p1["via"] != "change" || p1["changed_at"] != fixedNow.Format(time.RFC3339) {
		t.Fatalf("unexpected ChangePassword payload: %+v", p1)
	}
	if len(p1) != 3 {
		t.Fatalf("ChangePassword payload must contain only minimal fields (user_id, changed_at, via), got %+v", p1)
	}
	if trig := drainTrigger(); trig != 1 {
		t.Fatalf("expected 1 outboxTrigger signal after ChangePassword, got %d", trig)
	}

	// 3. ForgotPassword + rolled-back ResetPassword (Redis outage) -> still 1 outbox row total, no trigger.
	if _, err := srv.ForgotPassword(context.Background(), &userv1.ForgotPasswordRequest{Email: email}); err != nil {
		t.Fatalf("ForgotPassword: %v", err)
	}
	resetToken := pub.passwordResetRequested[len(pub.passwordResetRequested)-1].ResetToken
	resetCtx := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP(rawIPAddr), Port: 54322},
	})

	sec.mu.Lock()
	sec.setRevokedBeforeErr = errors.New("redis unavailable")
	sec.mu.Unlock()
	if _, err := srv.ResetPassword(resetCtx, &userv1.ResetPasswordRequest{
		Token:       resetToken,
		NewPassword: pass3,
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("ResetPassword during Redis outage: want Unavailable, got %v", err)
	}
	sec.mu.Lock()
	sec.setRevokedBeforeErr = nil
	sec.mu.Unlock()

	if got := snapshotPasswordChangedOutbox(); len(got) != 1 {
		t.Fatalf("rolled-back ResetPassword must not add outbox rows, got %d", len(got))
	}
	if trig := drainTrigger(); trig != 0 {
		t.Fatalf("rolled-back ResetPassword must not notify outboxTrigger, got %d", trig)
	}

	// 4. Successful ResetPassword writes 1 outbox row (via="reset") in same tx and triggers outbox relay.
	fixedNow = fixedNow.Add(5 * time.Minute)
	srv.pub = nil
	if _, err := srv.ResetPassword(resetCtx, &userv1.ResetPasswordRequest{
		Token:       resetToken,
		NewPassword: pass3,
	}); err != nil {
		t.Fatalf("ResetPassword: %v", err)
	}
	srv.pub = pub

	evs = snapshotPasswordChangedOutbox()
	if len(evs) != 2 {
		t.Fatalf("outbox user.password_changed count after ResetPassword = %d, want 2", len(evs))
	}
	if evs[1].AggregateID != userID {
		t.Fatalf("ResetPassword outbox aggregate_id = %q, want %q", evs[1].AggregateID, userID)
	}
	rawPayload2 := string(evs[1].PayloadJSON)
	for _, forbidden := range []string{pass2, pass3, resetToken, rawIPAddr} {
		if strings.Contains(rawPayload2, forbidden) {
			t.Fatalf("SECURITY: forbidden secret/raw IP %q leaked in ResetPassword outbox payload: %s", forbidden, rawPayload2)
		}
	}
	var p2 map[string]any
	if err := json.Unmarshal(evs[1].PayloadJSON, &p2); err != nil {
		t.Fatalf("unmarshal ResetPassword payload: %v", err)
	}
	if p2["user_id"] != userID || p2["via"] != "reset" || p2["changed_at"] != fixedNow.Format(time.RFC3339) {
		t.Fatalf("unexpected ResetPassword payload: %+v", p2)
	}
	if len(p2) != 3 {
		t.Fatalf("ResetPassword payload must contain only minimal fields (user_id, changed_at, via), got %+v", p2)
	}
	if trig := drainTrigger(); trig != 1 {
		t.Fatalf("expected 1 outboxTrigger signal after ResetPassword, got %d", trig)
	}
}

func TestUCB19_ChangePasswordLockout(t *testing.T) {
	srv, store, sec, pub, authMgr := newTestHarness(t)
	now := time.Now().UTC().Truncate(time.Second)
	srv.opts.Now = func() time.Time { return now }
	sec.nowFn = func() time.Time { return now }

	const (
		emailA = "pw-lock-a@example.com"
		emailB = "pw-lock-b@example.com"
		pass1  = "OldSecret#2026!"
		pass2  = "NewSecret#2026!"
		pass3  = "ThirdSecret#2026!"
	)

	registerAndLogin := func(email, phone string) (string, context.Context) {
		t.Helper()
		reg, err := srv.Register(context.Background(), &userv1.RegisterRequest{
			FullName: "Lockout User",
			Email:    email,
			Phone:    phone,
			Password: pass1,
		})
		if err != nil {
			t.Fatalf("Register(%s): %v", email, err)
		}
		otp := pub.userRegistered[len(pub.userRegistered)-1].OTP
		if _, err := srv.VerifyOTP(context.Background(), &userv1.VerifyOTPRequest{Email: email, Otp: otp}); err != nil {
			t.Fatalf("VerifyOTP(%s): %v", email, err)
		}
		login, err := srv.Login(context.Background(), &userv1.LoginRequest{Email: email, Password: pass1})
		if err != nil {
			t.Fatalf("Login(%s): %v", email, err)
		}
		return reg.GetUserId(), ctxWithToken(t, authMgr, login.GetAccessToken())
	}

	userIDA, ctxA := registerAndLogin(emailA, "0905558811")
	_, ctxB := registerAndLogin(emailB, "0905558822")

	// 1. 4 consecutive wrong current_password attempts return InvalidArgument; a valid change clears the counter.
	for i := 1; i <= 4; i++ {
		_, err := srv.ChangePassword(ctxA, &userv1.ChangePasswordRequest{
			CurrentPassword: "WrongPassword#1!",
			NewPassword:     pass2,
		})
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("wrong attempt %d: want InvalidArgument, got %v", i, err)
		}
	}
	if _, err := srv.ChangePassword(ctxA, &userv1.ChangePasswordRequest{
		CurrentPassword: pass1,
		NewPassword:     pass2,
	}); err != nil {
		t.Fatalf("valid ChangePassword after 4 failures should succeed and clear counter: %v", err)
	}
	sec.mu.Lock()
	remainingFails := sec.pwChangeFails[userIDA]
	_, stillLocked := sec.pwChangeLocks[userIDA]
	sec.mu.Unlock()
	if remainingFails != 0 || stillLocked {
		t.Fatalf("expected failure counter & lock cleared on success, got fails=%d locked=%v", remainingFails, stillLocked)
	}

	// Re-login after token revocation (advance past revoked_before second).
	now = now.Add(2 * time.Second)
	loginA2, err := srv.Login(context.Background(), &userv1.LoginRequest{Email: emailA, Password: pass2})
	if err != nil {
		t.Fatalf("re-login after ChangePassword: %v", err)
	}
	ctxA2 := ctxWithToken(t, authMgr, loginA2.GetAccessToken())

	// 2. 5 consecutive wrong attempts lock user A on the 5th failure.
	for i := 1; i <= 4; i++ {
		_, err := srv.ChangePassword(ctxA2, &userv1.ChangePasswordRequest{
			CurrentPassword: "WrongPassword#2!",
			NewPassword:     pass3,
		})
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("post-reset wrong attempt %d: want InvalidArgument, got %v", i, err)
		}
	}
	if _, err := srv.ChangePassword(ctxA2, &userv1.ChangePasswordRequest{
		CurrentPassword: "WrongPassword#5!",
		NewPassword:     pass3,
	}); status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("5th consecutive wrong attempt: want ResourceExhausted, got %v", err)
	}

	// 3. While locked, lockout is enforced BEFORE DB lookup and Argon2id verify:
	//    even supplying the correct current_password (or a user whose hash is corrupted) returns ResourceExhausted.
	store.mu.Lock()
	savedHash := store.users[userIDA].PasswordHash
	u := store.users[userIDA]
	u.PasswordHash = "corrupted-hash-must-not-be-verified"
	store.users[userIDA] = u
	store.mu.Unlock()

	if _, err := srv.ChangePassword(ctxA2, &userv1.ChangePasswordRequest{
		CurrentPassword: pass2,
		NewPassword:     pass3,
	}); status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("locked user must be rejected with ResourceExhausted before Argon2id verify, got %v", err)
	}

	store.mu.Lock()
	u = store.users[userIDA]
	u.PasswordHash = savedHash
	store.users[userIDA] = u
	store.mu.Unlock()

	// 4. User A lockout does NOT block user B or user A's login bucket.
	if _, err := srv.ChangePassword(ctxB, &userv1.ChangePasswordRequest{
		CurrentPassword: pass1,
		NewPassword:     pass2,
	}); err != nil {
		t.Fatalf("user B should not be affected by user A password change lockout: %v", err)
	}

	// 5. Lockout check Redis error fails closed with Unavailable.
	sec.mu.Lock()
	sec.isPwChangeLockedErr = errors.New("redis down")
	sec.mu.Unlock()
	if _, err := srv.ChangePassword(ctxA2, &userv1.ChangePasswordRequest{
		CurrentPassword: pass2,
		NewPassword:     pass3,
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("lock check redis error: want Unavailable, got %v", err)
	}
	sec.mu.Lock()
	sec.isPwChangeLockedErr = nil
	sec.mu.Unlock()

	// 6. After lockout window expires, user A can change password again.
	now = now.Add(16 * time.Minute)
	if _, err := srv.ChangePassword(ctxA2, &userv1.ChangePasswordRequest{
		CurrentPassword: pass2,
		NewPassword:     pass3,
	}); err != nil {
		t.Fatalf("ChangePassword after lockout expiry should succeed: %v", err)
	}
}
