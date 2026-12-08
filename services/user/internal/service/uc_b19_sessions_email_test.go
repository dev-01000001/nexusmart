package service

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"strings"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
)

func seedActiveBuyerForB19(t *testing.T, srv *Server, pub *memPublisher, email, pass string) string {
	t.Helper()
	regResp, err := srv.Register(context.Background(), &userv1.RegisterRequest{
		FullName: "Nguyen Van B19",
		Email:    email,
		Password: pass,
	})
	if err != nil {
		t.Fatalf("Register(%s): %v", email, err)
	}
	otp := pub.userRegistered[len(pub.userRegistered)-1].OTP
	if _, err := srv.VerifyOTP(context.Background(), &userv1.VerifyOTPRequest{Email: email, Otp: otp}); err != nil {
		t.Fatalf("VerifyOTP(%s): %v", email, err)
	}
	return regResp.GetUserId()
}

func TestUCB19ActiveSessionsListAndRemoteRevoke(t *testing.T) {
	srv, _, sec, pub, authMgr := newTestHarness(t)
	ctx := context.Background()

	_ = seedActiveBuyerForB19(t, srv, pub, "buyer-a@nexusmart.vn", "StrongPass123!")
	_ = seedActiveBuyerForB19(t, srv, pub, "buyer-b@nexusmart.vn", "StrongPass123!")

	// Device 1 login with trusted gateway loopback peer + IP & User-Agent.
	trustedPeerCtx := peer.NewContext(ctx, &peer.Peer{Addr: &net.TCPAddr{IP: net.ParseIP("127.0.0.1"), Port: 41234}})
	ctxDev1 := metadata.NewIncomingContext(trustedPeerCtx, metadata.Pairs("x-client-ip", "203.0.113.10"))
	login1, err := srv.Login(ctxDev1, &userv1.LoginRequest{
		Email:     "buyer-a@nexusmart.vn",
		Password:  "StrongPass123!",
		UserAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0\r\nInjected: bad",
	})
	if err != nil {
		t.Fatalf("login1: %v", err)
	}

	// Device 2 login.
	ctxDev2 := metadata.NewIncomingContext(trustedPeerCtx, metadata.Pairs("x-client-ip", "198.51.100.25"))
	login2, err := srv.Login(ctxDev2, &userv1.LoginRequest{
		Email:     "buyer-a@nexusmart.vn",
		Password:  "StrongPass123!",
		UserAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1",
	})
	if err != nil {
		t.Fatalf("login2: %v", err)
	}

	// Device 3 login for user B (must never appear or be revocable by user A).
	loginB, err := srv.Login(ctxDev1, &userv1.LoginRequest{
		Email:     "buyer-b@nexusmart.vn",
		Password:  "StrongPass123!",
		UserAgent: "Firefox/132.0",
	})
	if err != nil {
		t.Fatalf("loginB: %v", err)
	}

	// Refresh device 1 without user_agent -> must preserve sanitized user_agent.
	ref1, err := srv.RefreshToken(ctxDev1, &userv1.RefreshTokenRequest{
		RefreshToken: login1.GetRefreshToken(),
	})
	if err != nil {
		t.Fatalf("refresh1: %v", err)
	}

	// List sessions for user A using device 1's rotated refresh token.
	userACtx := ctxWithToken(t, authMgr, ref1.GetAccessToken())
	listResp, err := srv.ListSessions(userACtx, &userv1.ListSessionsRequest{
		CurrentRefreshToken: ref1.GetRefreshToken(),
	})
	if err != nil {
		t.Fatalf("ListSessions: %v", err)
	}
	if len(listResp.GetSessions()) != 2 {
		t.Fatalf("want 2 active sessions for userA, got %d", len(listResp.GetSessions()))
	}

	var dev1Session, dev2Session *userv1.UserSession
	for _, sess := range listResp.GetSessions() {
		if sess.GetIsCurrent() {
			dev1Session = sess
		} else {
			dev2Session = sess
		}
	}
	if dev1Session == nil || dev2Session == nil {
		t.Fatalf("expected 1 current session and 1 other session, got %+v", listResp.GetSessions())
	}
	if strings.Contains(dev1Session.GetUserAgent(), "\r") || strings.Contains(dev1Session.GetUserAgent(), "\n") {
		t.Fatalf("user_agent must strip CR/LF, got %q", dev1Session.GetUserAgent())
	}
	if dev1Session.GetIpAddress() != "203.0.113.10" {
		t.Fatalf("want ip 203.0.113.10 on dev1, got %q", dev1Session.GetIpAddress())
	}

	// Cross-user revoke attempt must return NotFound (never revoke userB's session).
	userBCtx := ctxWithToken(t, authMgr, loginB.GetAccessToken())
	listB, err := srv.ListSessions(userBCtx, &userv1.ListSessionsRequest{CurrentRefreshToken: loginB.GetRefreshToken()})
	if err != nil || len(listB.GetSessions()) != 1 {
		t.Fatalf("userB ListSessions: %+v err=%v", listB, err)
	}
	if _, err := srv.RevokeSession(userACtx, &userv1.RevokeSessionRequest{
		SessionId: listB.GetSessions()[0].GetSessionId(),
	}); status.Code(err) != codes.NotFound {
		t.Fatalf("cross-user RevokeSession: want NotFound, got %v", err)
	}

	// Remote logout device 2 from device 1.
	revResp, err := srv.RevokeSession(userACtx, &userv1.RevokeSessionRequest{
		SessionId:           dev2Session.GetSessionId(),
		CurrentRefreshToken: ref1.GetRefreshToken(),
	})
	if err != nil || !revResp.GetOk() || revResp.GetRevokedCount() != 1 {
		t.Fatalf("RevokeSession(dev2): resp=%+v err=%v", revResp, err)
	}

	// Device 2's refresh token must now be rejected.
	if _, err := srv.RefreshToken(ctxDev2, &userv1.RefreshTokenRequest{
		RefreshToken: login2.GetRefreshToken(),
	}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("revoked dev2 RefreshToken: want Unauthenticated, got %v", err)
	}

	// Login 2 more devices and revoke all others keeping device 1.
	login3, _ := srv.Login(ctxDev2, &userv1.LoginRequest{Email: "buyer-a@nexusmart.vn", Password: "StrongPass123!", UserAgent: "Edge/130"})
	login4, _ := srv.Login(ctxDev2, &userv1.LoginRequest{Email: "buyer-a@nexusmart.vn", Password: "StrongPass123!", UserAgent: "Safari/17"})
	_ = login3
	_ = login4

	revOthers, err := srv.RevokeSession(userACtx, &userv1.RevokeSessionRequest{
		RevokeOthers:        true,
		CurrentRefreshToken: ref1.GetRefreshToken(),
	})
	if err != nil || !revOthers.GetOk() || revOthers.GetRevokedCount() != 2 {
		t.Fatalf("RevokeSession(revoke_others): resp=%+v err=%v", revOthers, err)
	}

	afterOthers, err := srv.ListSessions(userACtx, &userv1.ListSessionsRequest{CurrentRefreshToken: ref1.GetRefreshToken()})
	if err != nil || len(afterOthers.GetSessions()) != 1 || !afterOthers.GetSessions()[0].GetIsCurrent() {
		t.Fatalf("after revoke_others want only current session, got %+v err=%v", afterOthers, err)
	}

	// Non-owned fallback session_id on revoke_others must be rejected instead of revoking all sessions.
	if _, err := srv.RevokeSession(userACtx, &userv1.RevokeSessionRequest{
		RevokeOthers: true,
		SessionId:    listB.GetSessions()[0].GetSessionId(),
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("revoke_others with foreign session_id: want InvalidArgument, got %v", err)
	}

	// Revoking current session also blacklists the caller's JTI in Redis and flags revoked_current=true.
	claims, _ := auth.ClaimsFromContext(userACtx)
	revCurResp, err := srv.RevokeSession(userACtx, &userv1.RevokeSessionRequest{
		SessionId:           dev1Session.GetSessionId(),
		CurrentRefreshToken: ref1.GetRefreshToken(),
	})
	if err != nil {
		t.Fatalf("RevokeSession(current): %v", err)
	}
	if !revCurResp.GetRevokedCurrent() {
		t.Fatalf("expected RevokedCurrent=true when revoking own session")
	}
	if revoked, _ := sec.IsJTIRevoked(ctx, claims.JTI()); !revoked {
		t.Fatalf("expected current session JTI to be revoked immediately")
	}
}

func TestUCB19ChangeEmailOTPFlowAndSecurity(t *testing.T) {
	srv, st, sec, pub, authMgr := newTestHarness(t)
	ctx := context.Background()

	now := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	srv.opts.Now = func() time.Time { return now }
	sec.nowFn = func() time.Time { return now }

	_ = seedActiveBuyerForB19(t, srv, pub, "old-email@nexusmart.vn", "StrongPass123!")
	_ = seedActiveBuyerForB19(t, srv, pub, "taken@nexusmart.vn", "StrongPass123!")

	loginA, err := srv.Login(ctx, &userv1.LoginRequest{Email: "old-email@nexusmart.vn", Password: "StrongPass123!"})
	if err != nil {
		t.Fatalf("loginA: %v", err)
	}
	userACtx := ctxWithToken(t, authMgr, loginA.GetAccessToken())

	// 1. Missing or wrong current_password, invalid email, same email, already-used email rejected.
	if _, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "new-email@nexusmart.vn"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("missing current_password: want InvalidArgument, got %v", err)
	}
	if _, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "new-email@nexusmart.vn", CurrentPassword: "WrongPassword123!"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("wrong current_password: want InvalidArgument, got %v", err)
	}
	if _, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "not-an-email", CurrentPassword: "StrongPass123!"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("invalid email: want InvalidArgument, got %v", err)
	}
	if _, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "OLD-EMAIL@nexusmart.vn", CurrentPassword: "StrongPass123!"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("same email: want InvalidArgument, got %v", err)
	}
	if _, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "taken@nexusmart.vn", CurrentPassword: "StrongPass123!"}); status.Code(err) != codes.AlreadyExists {
		t.Fatalf("taken email: want AlreadyExists, got %v", err)
	}

	// 2. Publish failure rolls back Redis OTP & cooldown so user can retry immediately.
	pub.publishEmailOTPErr = errors.New("nats temporary error")
	if _, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "new-email@nexusmart.vn", CurrentPassword: "StrongPass123!"}); status.Code(err) != codes.Internal {
		t.Fatalf("publish failure: want Internal, got %v", err)
	}
	pub.publishEmailOTPErr = nil

	// 3. Successful OTP request emits direct event (never persisted in outbox_events).
	reqResp, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "New-Email@NexusMart.vn", CurrentPassword: "StrongPass123!"})
	if err != nil || !reqResp.GetSent() || reqResp.GetExpiresInSeconds() <= 0 {
		t.Fatalf("RequestEmailOTP: resp=%+v err=%v", reqResp, err)
	}
	if len(pub.emailOTPRequested) != 1 || pub.emailOTPRequested[0].NewEmail != "new-email@nexusmart.vn" || len(pub.emailOTPRequested[0].OTP) != 6 {
		t.Fatalf("unexpected published email OTP event: %+v", pub.emailOTPRequested)
	}
	if len(st.outboxEvents) != 0 {
		t.Fatalf("OTP must NEVER be stored in outbox_events, found %d", len(st.outboxEvents))
	}

	// 4. Cooldown rejects immediate resend.
	if _, err := srv.RequestEmailOTP(userACtx, &userv1.RequestEmailOTPRequest{NewEmail: "new-email@nexusmart.vn", CurrentPassword: "StrongPass123!"}); status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("immediate resend: want ResourceExhausted, got %v", err)
	}

	// 5. Wrong OTP rejected; mismatched target email rejected.
	if _, err := srv.VerifyEmailOTP(userACtx, &userv1.VerifyEmailOTPRequest{
		NewEmail: "new-email@nexusmart.vn",
		Otp:      "000000",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("wrong OTP: want InvalidArgument, got %v", err)
	}
	if _, err := srv.VerifyEmailOTP(userACtx, &userv1.VerifyEmailOTPRequest{
		NewEmail: "other-email@nexusmart.vn",
		Otp:      pub.emailOTPRequested[0].OTP,
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("mismatched email: want InvalidArgument, got %v", err)
	}

	// 6. Correct OTP updates email, revokes existing sessions, writes masked audit log, and inserts transactional outbox event.
	verResp, err := srv.VerifyEmailOTP(userACtx, &userv1.VerifyEmailOTPRequest{
		NewEmail: "new-email@nexusmart.vn",
		Otp:      pub.emailOTPRequested[0].OTP,
	})
	if err != nil || !verResp.GetVerified() || verResp.GetUser().GetEmail() != "new-email@nexusmart.vn" {
		t.Fatalf("VerifyEmailOTP: resp=%+v err=%v", verResp, err)
	}

	// Prior refresh token must be revoked immediately after email change.
	if _, err := srv.RefreshToken(ctx, &userv1.RefreshTokenRequest{
		RefreshToken: loginA.GetRefreshToken(),
	}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("prior RefreshToken after email change: want Unauthenticated, got %v", err)
	}

	// Reusing the same OTP fails.
	if _, err := srv.VerifyEmailOTP(userACtx, &userv1.VerifyEmailOTPRequest{
		NewEmail: "new-email@nexusmart.vn",
		Otp:      pub.emailOTPRequested[0].OTP,
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("reused OTP: want InvalidArgument, got %v", err)
	}

	// Outbox contains user.email_changed with old & new email.
	if len(st.outboxEvents) != 1 || st.outboxEvents[0].EventType != events.SubjectEmailChanged {
		t.Fatalf("expected 1 user.email_changed outbox event, got %+v", st.outboxEvents)
	}
	var changedPayload events.EmailChangedPayload
	if err := json.Unmarshal(st.outboxEvents[0].PayloadJSON, &changedPayload); err != nil {
		t.Fatalf("unmarshal email_changed payload: %v", err)
	}
	if changedPayload.OldEmail != "old-email@nexusmart.vn" || changedPayload.NewEmail != "new-email@nexusmart.vn" {
		t.Fatalf("unexpected email_changed payload: %+v", changedPayload)
	}

	// Audit log contains masked emails (never raw email).
	foundAudit := false
	for _, al := range st.auditLogs {
		if al.Action == "user.email.change" {
			foundAudit = true
			if strings.Contains(al.BeforeJSON, "old-email@nexusmart.vn") || strings.Contains(al.AfterJSON, "new-email@nexusmart.vn") {
				t.Fatalf("audit log must mask emails: before=%s after=%s", al.BeforeJSON, al.AfterJSON)
			}
		}
	}
	if !foundAudit {
		t.Fatalf("expected user.email.change audit log entry")
	}
}
