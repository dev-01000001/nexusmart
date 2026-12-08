package service

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type txBoundaryStore struct {
	*memStore
	txMu      sync.Mutex
	inTx      bool
	commitErr error
}

func (s *txBoundaryStore) WithTx(ctx context.Context, fn func(q db.Querier) error) error {
	return s.memStore.WithTx(ctx, func(q db.Querier) error {
		s.txMu.Lock()
		s.inTx = true
		s.txMu.Unlock()
		err := fn(q)
		s.txMu.Lock()
		s.inTx = false
		cErr := s.commitErr
		s.txMu.Unlock()
		if err != nil {
			return err
		}
		if cErr != nil {
			return cErr
		}
		return nil
	})
}

func (s *txBoundaryStore) isInTx() bool {
	s.txMu.Lock()
	defer s.txMu.Unlock()
	return s.inTx
}

type txBoundarySecurity struct {
	*memSecurity
	txStore               *txBoundaryStore
	hookMu                sync.Mutex
	setRevokedBeforeCalls int
	setRevokedBeforeInTx  bool
	revokeJTIErr          error
	revokeJTICalls        int
}

func (s *txBoundarySecurity) SetRevokedBefore(ctx context.Context, userID string, unixSec int64, ttl time.Duration) error {
	s.hookMu.Lock()
	s.setRevokedBeforeCalls++
	if s.txStore != nil && s.txStore.isInTx() {
		s.setRevokedBeforeInTx = true
	}
	s.hookMu.Unlock()
	return s.memSecurity.SetRevokedBefore(ctx, userID, unixSec, ttl)
}

func (s *txBoundarySecurity) RevokeJTI(ctx context.Context, jti string, ttl time.Duration) error {
	s.hookMu.Lock()
	s.revokeJTICalls++
	err := s.revokeJTIErr
	s.hookMu.Unlock()
	if err != nil {
		return err
	}
	return s.memSecurity.RevokeJTI(ctx, jti, ttl)
}

func TestReview_SessionsAndEmailRedisTxBoundaries(t *testing.T) {
	t.Run("VerifyEmailOTP_TxCommitFailure_DoesNotCallSetRevokedBefore", func(t *testing.T) {
		srv, baseStore, baseSec, pub, authMgr := newTestHarness(t)
		ctx := context.Background()
		now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
		srv.opts.Now = func() time.Time { return now }
		baseSec.nowFn = func() time.Time { return now }

		st := &txBoundaryStore{memStore: baseStore}
		sec := &txBoundarySecurity{memSecurity: baseSec, txStore: st}
		srv.store = st
		srv.sec = sec

		userID := seedActiveBuyerForB19(t, srv, pub, "commitfail@nexusmart.vn", "StrongPass123!")
		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:    "commitfail@nexusmart.vn",
			Password: "StrongPass123!",
		})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		userCtx := ctxWithToken(t, authMgr, loginResp.GetAccessToken())

		if _, err := srv.RequestEmailOTP(userCtx, &userv1.RequestEmailOTPRequest{
			NewEmail:        "commitfail-new@nexusmart.vn",
			CurrentPassword: "StrongPass123!",
		}); err != nil {
			t.Fatalf("RequestEmailOTP: %v", err)
		}
		otp := pub.emailOTPRequested[len(pub.emailOTPRequested)-1].OTP

		// Simulate DB Commit failing after all queries inside WithTx succeed.
		st.commitErr = errors.New("simulated postgres commit failure")
		_, err = srv.VerifyEmailOTP(userCtx, &userv1.VerifyEmailOTPRequest{
			NewEmail: "commitfail-new@nexusmart.vn",
			Otp:      otp,
		})
		if status.Code(err) != codes.Internal {
			t.Fatalf("VerifyEmailOTP on commit failure = %v, want Internal", err)
		}
		if sec.setRevokedBeforeCalls != 0 {
			t.Fatalf("SetRevokedBefore must NOT run before DB commit: calls=%d inTx=%v", sec.setRevokedBeforeCalls, sec.setRevokedBeforeInTx)
		}
		u, getErr := baseStore.GetUserByID(ctx, userID)
		if getErr != nil {
			t.Fatalf("GetUserByID: %v", getErr)
		}
		if u.Email != "commitfail@nexusmart.vn" {
			t.Fatalf("email changed despite commit failure: got %q", u.Email)
		}
	})

	t.Run("VerifyEmailOTP_RedisFailsAfterCommit_LogsAndReturnsUnavailableWithoutRollback", func(t *testing.T) {
		srv, baseStore, baseSec, pub, authMgr := newTestHarness(t)
		ctx := context.Background()
		now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
		srv.opts.Now = func() time.Time { return now }
		baseSec.nowFn = func() time.Time { return now }

		st := &txBoundaryStore{memStore: baseStore}
		sec := &txBoundarySecurity{memSecurity: baseSec, txStore: st}
		srv.store = st
		srv.sec = sec

		userID := seedActiveBuyerForB19(t, srv, pub, "redisfail@nexusmart.vn", "StrongPass123!")
		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:    "redisfail@nexusmart.vn",
			Password: "StrongPass123!",
		})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		userCtx := ctxWithToken(t, authMgr, loginResp.GetAccessToken())

		if _, err := srv.RequestEmailOTP(userCtx, &userv1.RequestEmailOTPRequest{
			NewEmail:        "redisfail-new@nexusmart.vn",
			CurrentPassword: "StrongPass123!",
		}); err != nil {
			t.Fatalf("RequestEmailOTP: %v", err)
		}
		otp := pub.emailOTPRequested[len(pub.emailOTPRequested)-1].OTP

		baseSec.mu.Lock()
		baseSec.setRevokedBeforeErr = errors.New("redis unavailable after commit")
		baseSec.mu.Unlock()

		_, err = srv.VerifyEmailOTP(userCtx, &userv1.VerifyEmailOTPRequest{
			NewEmail: "redisfail-new@nexusmart.vn",
			Otp:      otp,
		})
		if status.Code(err) != codes.Unavailable {
			t.Fatalf("VerifyEmailOTP on post-commit Redis failure = %v, want Unavailable", err)
		}
		if sec.setRevokedBeforeCalls != 1 || sec.setRevokedBeforeInTx {
			t.Fatalf("SetRevokedBefore must run once AFTER WithTx commit: calls=%d inTx=%v", sec.setRevokedBeforeCalls, sec.setRevokedBeforeInTx)
		}
		// DB commit succeeded before Redis failed.
		u, getErr := baseStore.GetUserByID(ctx, userID)
		if getErr != nil {
			t.Fatalf("GetUserByID: %v", getErr)
		}
		if u.Email != "redisfail-new@nexusmart.vn" {
			t.Fatalf("expected committed email redisfail-new@nexusmart.vn, got %q", u.Email)
		}
		if len(baseStore.outboxEvents) != 1 || baseStore.outboxEvents[0].EventType != events.SubjectEmailChanged {
			t.Fatalf("expected committed email_changed outbox event, got %+v", baseStore.outboxEvents)
		}
	})

	t.Run("RevokeSession_CurrentSession_RetryAfterRevokeJTIFailureStillBlacklistsJTI", func(t *testing.T) {
		srv, baseStore, baseSec, pub, authMgr := newTestHarness(t)
		ctx := context.Background()

		st := &txBoundaryStore{memStore: baseStore}
		sec := &txBoundarySecurity{memSecurity: baseSec, txStore: st}
		srv.store = st
		srv.sec = sec

		_ = seedActiveBuyerForB19(t, srv, pub, "revretry@nexusmart.vn", "StrongPass123!")
		_ = seedActiveBuyerForB19(t, srv, pub, "revother@nexusmart.vn", "StrongPass123!")

		loginResp, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:     "revretry@nexusmart.vn",
			Password:  "StrongPass123!",
			UserAgent: "Chrome/131",
		})
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		loginOther, err := srv.Login(ctx, &userv1.LoginRequest{
			Email:     "revother@nexusmart.vn",
			Password:  "StrongPass123!",
			UserAgent: "Firefox/132",
		})
		if err != nil {
			t.Fatalf("Login(other): %v", err)
		}

		userCtx := ctxWithToken(t, authMgr, loginResp.GetAccessToken())
		otherCtx := ctxWithToken(t, authMgr, loginOther.GetAccessToken())
		claims, _ := auth.ClaimsFromContext(userCtx)

		listResp, err := srv.ListSessions(userCtx, &userv1.ListSessionsRequest{
			CurrentRefreshToken: loginResp.GetRefreshToken(),
		})
		if err != nil || len(listResp.GetSessions()) != 1 {
			t.Fatalf("ListSessions: resp=%+v err=%v", listResp, err)
		}
		curSessionID := listResp.GetSessions()[0].GetSessionId()

		otherList, err := srv.ListSessions(otherCtx, &userv1.ListSessionsRequest{
			CurrentRefreshToken: loginOther.GetRefreshToken(),
		})
		if err != nil || len(otherList.GetSessions()) != 1 {
			t.Fatalf("ListSessions(other): resp=%+v err=%v", otherList, err)
		}
		otherSessionID := otherList.GetSessions()[0].GetSessionId()

		// Attempt 1: transient Redis error during RevokeJTI.
		sec.hookMu.Lock()
		sec.revokeJTIErr = errors.New("redis connection reset")
		sec.hookMu.Unlock()

		if _, err := srv.RevokeSession(userCtx, &userv1.RevokeSessionRequest{
			SessionId:           curSessionID,
			CurrentRefreshToken: loginResp.GetRefreshToken(),
		}); status.Code(err) != codes.Unavailable {
			t.Fatalf("attempt 1 RevokeSession on Redis error = %v, want Unavailable", err)
		}
		if revoked, _ := baseSec.IsJTIRevoked(ctx, claims.JTI()); revoked {
			t.Fatalf("JTI should not be revoked while Redis failed")
		}

		// Redis recovers; client retries RevokeSession with the same access token & refresh token.
		sec.hookMu.Lock()
		sec.revokeJTIErr = nil
		sec.hookMu.Unlock()

		// Foreign session must still return NotFound and must not revoke caller's JTI.
		if _, err := srv.RevokeSession(userCtx, &userv1.RevokeSessionRequest{
			SessionId:           otherSessionID,
			CurrentRefreshToken: loginResp.GetRefreshToken(),
		}); status.Code(err) != codes.NotFound {
			t.Fatalf("RevokeSession(otherSessionID) = %v, want NotFound", err)
		}

		// Retry revoking current session MUST succeed and blacklist the current access token JTI.
		retryResp, err := srv.RevokeSession(userCtx, &userv1.RevokeSessionRequest{
			SessionId:           curSessionID,
			CurrentRefreshToken: loginResp.GetRefreshToken(),
		})
		if err != nil {
			t.Fatalf("retry RevokeSession(current) after DB family revoke failed: %v", err)
		}
		if !retryResp.GetOk() || !retryResp.GetRevokedCurrent() {
			t.Fatalf("retry RevokeSession response = %+v, want Ok=true RevokedCurrent=true", retryResp)
		}
		if revoked, _ := baseSec.IsJTIRevoked(ctx, claims.JTI()); !revoked {
			t.Fatalf("current session JTI was NOT blacklisted after retry")
		}
		if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{
			RefreshToken: loginResp.GetRefreshToken(),
		}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("revoked refresh token still worked: %v", err)
		}
	})
}
