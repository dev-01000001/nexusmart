package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/events"
	"github.com/nexusmart/core/services/user/internal/security"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const maxUserAgentRunes = 256

// sanitizeUserAgent strips CR/LF and control bytes and bounds user_agent length for safe storage.
func sanitizeUserAgent(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	var b strings.Builder
	b.Grow(min(len(trimmed), maxUserAgentRunes))
	runes := 0
	for _, r := range trimmed {
		if r < 0x20 || r == 0x7f {
			continue
		}
		b.WriteRune(r)
		runes++
		if runes >= maxUserAgentRunes {
			break
		}
	}
	return strings.TrimSpace(b.String())
}

// maskEmail masks the local part of an email address for safe logging, responses, and audit trails.
func maskEmail(raw string) string {
	clean := strings.ToLower(strings.TrimSpace(raw))
	at := strings.IndexByte(clean, '@')
	if at <= 0 || at >= len(clean)-1 {
		return "***"
	}
	local := []rune(clean[:at])
	domain := clean[at+1:]
	switch {
	case len(local) <= 1:
		return "*@" + domain
	case len(local) == 2:
		return string(local[0]) + "*@" + domain
	default:
		return string(local[:2]) + "***" + string(local[len(local)-1]) + "@" + domain
	}
}

func auditEmailChangeSnapshot(userID, email string) map[string]any {
	return map[string]any{
		"id":           userID,
		"email_masked": maskEmail(email),
	}
}

// ListSessions returns active, non-expired refresh token sessions for the authenticated user (UC-B19).
func (s *Server) ListSessions(ctx context.Context, req *userv1.ListSessionsRequest) (*userv1.ListSessionsResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for session management")
	}
	userID := claims.UserID()
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	var currentFamilyID string
	if rawTok := strings.TrimSpace(req.GetCurrentRefreshToken()); rawTok != "" {
		if rt, lookupErr := s.store.GetRefreshTokenByHash(ctx, hashToken(rawTok)); lookupErr == nil {
			if rt.UserID == userID && rt.RevokedAt == nil {
				currentFamilyID = rt.FamilyID
			}
		}
	}

	rows, err := s.store.ListActiveUserSessions(ctx, userID)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list active sessions")
	}

	// Deduplicate by family_id preserving the most recent token row per session family.
	seen := make(map[string]bool, len(rows))
	sessions := make([]*userv1.UserSession, 0, len(rows))
	for _, rt := range rows {
		if seen[rt.FamilyID] {
			continue
		}
		seen[rt.FamilyID] = true
		lastUsed := rt.LastUsedAt
		if lastUsed.IsZero() {
			lastUsed = rt.CreatedAt
		}
		sessions = append(sessions, &userv1.UserSession{
			SessionId:  rt.FamilyID,
			UserAgent:  rt.UserAgent,
			IpAddress:  rt.IPAddress,
			CreatedAt:  timestamppb.New(rt.CreatedAt),
			LastUsedAt: timestamppb.New(lastUsed),
			ExpiresAt:  timestamppb.New(rt.ExpiresAt),
			IsCurrent:  currentFamilyID != "" && rt.FamilyID == currentFamilyID,
		})
	}

	return &userv1.ListSessionsResponse{Sessions: sessions}, nil
}

// RevokeSession logs out one specific device session or all other sessions belonging to the caller (UC-B19).
func (s *Server) RevokeSession(ctx context.Context, req *userv1.RevokeSessionRequest) (*userv1.RevokeSessionResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for session management")
	}
	userID := claims.UserID()
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	rawIP := auditIPFromContext(ctx, claims, "")

	var (
		currentFamilyID      string
		currentTokenFamilyID string
	)
	if rawTok := strings.TrimSpace(req.GetCurrentRefreshToken()); rawTok != "" {
		if rt, lookupErr := s.store.GetRefreshTokenByHash(ctx, hashToken(rawTok)); lookupErr == nil {
			if rt.UserID == userID {
				currentTokenFamilyID = rt.FamilyID
				if rt.RevokedAt == nil {
					currentFamilyID = rt.FamilyID
				}
			}
		}
	}

	if req.GetRevokeOthers() {
		keepFamily := currentFamilyID
		if keepFamily == "" {
			candidate := strings.TrimSpace(req.GetSessionId())
			if !isValidUUID(candidate) {
				return nil, status.Error(codes.InvalidArgument, "current session could not be identified")
			}
			activeRows, listErr := s.store.ListActiveUserSessions(ctx, userID)
			if listErr != nil {
				return nil, status.Error(codes.Internal, "failed to verify current session")
			}
			for _, rt := range activeRows {
				if rt.FamilyID == candidate {
					keepFamily = candidate
					break
				}
			}
		}
		if !isValidUUID(keepFamily) {
			return nil, status.Error(codes.InvalidArgument, "current session could not be identified")
		}
		revoked, revErr := s.store.RevokeOtherUserSessions(ctx, db.RevokeOtherUserSessionsParams{
			UserID:   userID,
			FamilyID: keepFamily,
		})
		if revErr != nil {
			return nil, status.Error(codes.Internal, "failed to revoke other sessions")
		}
		s.recordActivityBestEffort(ctx, userID, ActivityEventSessionRevoked, ActivityCategoryAuth, rawIP, map[string]any{
			"scope":         "others",
			"revoked_count": revoked,
		})
		return &userv1.RevokeSessionResponse{
			Ok:             true,
			RevokedCount:   int32(revoked),
			RevokedCurrent: false,
		}, nil
	}

	sessionID := strings.TrimSpace(req.GetSessionId())
	if !isValidUUID(sessionID) {
		return nil, status.Error(codes.InvalidArgument, "valid session_id is required")
	}

	revoked, err := s.store.RevokeUserSessionByFamily(ctx, db.RevokeUserSessionByFamilyParams{
		UserID:   userID,
		FamilyID: sessionID,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to revoke session")
	}
	revokedCurrent := currentTokenFamilyID != "" && currentTokenFamilyID == sessionID
	if revoked == 0 && !revokedCurrent {
		return nil, status.Error(codes.NotFound, "session not found")
	}

	// If revoking the current session (including an idempotent retry after DB revocation already
	// committed while a previous RevokeJTI failed in Redis), immediately blacklist the access token JTI.
	if revokedCurrent && claims.JTI() != "" {
		if s.sec == nil {
			return nil, status.Error(codes.Unavailable, "token revocation service unavailable")
		}
		ttl := s.opts.AccessTTL
		if claims.ExpiresAt != nil {
			if rem := time.Until(claims.ExpiresAt.Time); rem > 0 {
				ttl = rem
			}
		}
		if revErr := s.sec.RevokeJTI(ctx, claims.JTI(), ttl); revErr != nil {
			s.log.ErrorContext(ctx, "failed to revoke current session access token jti",
				slog.String("user_id", userID),
				slog.String("error", revErr.Error()),
			)
			return nil, status.Error(codes.Unavailable, "failed to revoke access token")
		}
	}

	if revoked > 0 {
		s.recordActivityBestEffort(ctx, userID, ActivityEventSessionRevoked, ActivityCategoryAuth, rawIP, map[string]any{
			"scope":      "single",
			"session_id": sessionID,
		})
	}

	return &userv1.RevokeSessionResponse{
		Ok:             true,
		RevokedCount:   int32(revoked),
		RevokedCurrent: revokedCurrent,
	}, nil
}

// RequestEmailOTP generates and emails a 6-digit OTP to a user's proposed new email address (UC-B19).
// SECURITY: OTP is published directly via NATS (never persisted in outbox_events) and rolled back if publish fails.
func (s *Server) RequestEmailOTP(ctx context.Context, req *userv1.RequestEmailOTPRequest) (*userv1.RequestEmailOTPResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for email otp endpoint")
	}
	userID := claims.UserID()
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}
	if s.sec == nil {
		return nil, status.Error(codes.Unavailable, "email verification service unavailable")
	}

	newEmail := normalizeEmail(req.GetNewEmail())
	if !isValidEmail(newEmail) || utf8.RuneCountInString(newEmail) > 254 {
		return nil, status.Error(codes.InvalidArgument, "valid email address is required")
	}
	currentPassword := req.GetCurrentPassword()
	if currentPassword == "" {
		return nil, status.Error(codes.InvalidArgument, "current_password is required")
	}

	// SECURITY (H-02): Require current-password re-authentication with brute-force lockout so a
	// stolen short-lived access token cannot swap the account email and trigger password reset.
	locked, lockErr := s.sec.IsPasswordChangeLocked(ctx, userID)
	if lockErr != nil {
		s.log.ErrorContext(ctx, "failed to check password verification lock status for email change",
			slog.String("user_id", userID),
			slog.String("error", lockErr.Error()),
		)
		return nil, status.Error(codes.Unavailable, "email verification service unavailable")
	}
	if locked {
		return nil, status.Error(codes.ResourceExhausted, "quá nhiều lần nhập sai mật khẩu hiện tại, vui lòng thử lại sau")
	}

	user, err := s.store.GetUserByID(ctx, userID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "user not found")
		}
		return nil, status.Error(codes.Internal, "failed to load user")
	}
	if user.Status != StatusActive {
		return nil, status.Error(codes.FailedPrecondition, "user account is not active")
	}

	passOK, passErr := s.hasher.Verify(currentPassword, user.PasswordHash)
	if passErr != nil || !passOK {
		nowLocked, _, recErr := s.sec.RecordPasswordChangeFailure(
			ctx,
			userID,
			s.opts.LoginMaxFailedAttempts,
			s.opts.LoginLockoutDuration,
		)
		if recErr != nil {
			s.log.WarnContext(ctx, "failed to record password verification failure for email change",
				slog.String("user_id", userID),
				slog.String("error", recErr.Error()),
			)
		}
		if nowLocked {
			return nil, status.Error(codes.ResourceExhausted, "quá nhiều lần nhập sai mật khẩu hiện tại, vui lòng thử lại sau")
		}
		return nil, status.Error(codes.InvalidArgument, "INVALID_CURRENT_PASSWORD: current password is incorrect")
	}
	_ = s.sec.ClearPasswordChangeFailures(ctx, userID)

	currentEmail := normalizeEmail(user.Email)
	if newEmail == currentEmail {
		return nil, status.Error(codes.InvalidArgument, "new email must differ from current email")
	}

	if other, lookupErr := s.store.GetUserByEmail(ctx, newEmail); lookupErr == nil && other.ID != user.ID {
		return nil, status.Error(codes.AlreadyExists, "email is already in use")
	} else if lookupErr != nil && !isNotFoundErr(lookupErr) {
		return nil, status.Error(codes.Internal, "failed to check email uniqueness")
	}

	otpCode, err := generateOTP()
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to generate otp")
	}

	retryAfter, err := s.sec.SaveEmailOTP(
		ctx,
		user.ID,
		newEmail,
		currentEmail,
		otpCode,
		s.opts.PhoneOTPTTL,
		s.opts.PhoneOTPCooldown,
		s.opts.PhoneOTPMaxPerHour,
		s.opts.PhoneOTPRateWindow,
	)
	if err != nil {
		switch {
		case errors.Is(err, security.ErrEmailOTPCooldown):
			waitSec := int(math.Ceil(retryAfter.Seconds()))
			if waitSec < 1 {
				waitSec = 1
			}
			return nil, status.Errorf(codes.ResourceExhausted, "please wait %d seconds before requesting another email otp", waitSec)
		case errors.Is(err, security.ErrEmailOTPRateLimitReached):
			return nil, status.Error(codes.ResourceExhausted, "too many email otp requests; please try again later")
		default:
			s.log.ErrorContext(ctx, "failed to save email otp in redis",
				slog.String("user_id", user.ID),
				slog.String("error", err.Error()),
			)
			return nil, status.Error(codes.Unavailable, "email verification service unavailable")
		}
	}

	now := s.now()
	expiresAt := now.Add(s.opts.PhoneOTPTTL)
	masked := maskEmail(newEmail)

	if s.pub != nil {
		if pubErr := s.pub.PublishEmailOTPRequested(ctx, events.EmailOTPRequestedPayload{
			UserID:    user.ID,
			NewEmail:  newEmail,
			FullName:  user.FullName,
			OTP:       otpCode,
			ExpiresAt: expiresAt.Format(time.RFC3339),
		}); pubErr != nil {
			s.log.ErrorContext(ctx, "failed to publish user.email_otp_requested",
				slog.String("user_id", user.ID),
				slog.String("email_masked", masked),
				slog.String("error", pubErr.Error()),
			)
			cleanupCtx, cleanupCancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cleanupCancel()
			if rbErr := s.sec.RollbackEmailOTP(cleanupCtx, user.ID, newEmail, currentEmail, otpCode); rbErr != nil {
				s.log.WarnContext(cleanupCtx, "failed to rollback undelivered email otp",
					slog.String("user_id", user.ID),
					slog.String("email_masked", masked),
					slog.String("error", rbErr.Error()),
				)
			}
			return nil, status.Error(codes.Internal, "failed to emit email otp event")
		}
	}

	s.recordActivityBestEffort(ctx, user.ID, ActivityEventEmailOTPRequested, ActivityCategoryEmail, auditIPFromContext(ctx, claims, ""), map[string]any{
		"email_masked": masked,
	})

	s.log.InfoContext(ctx, "email change otp requested",
		slog.String("user_id", user.ID),
		slog.String("email_masked", masked),
	)

	return &userv1.RequestEmailOTPResponse{
		Sent:              true,
		ExpiresInSeconds:  int32(s.opts.PhoneOTPTTL / time.Second),
		RetryAfterSeconds: int32(s.opts.PhoneOTPCooldown / time.Second),
		EmailMasked:       masked,
	}, nil
}

// VerifyEmailOTP verifies the 6-digit OTP sent to new_email and atomically updates the user's email
// with audit log, activity record, and transactional outbox alert (UC-B19).
func (s *Server) VerifyEmailOTP(ctx context.Context, req *userv1.VerifyEmailOTPRequest) (*userv1.VerifyEmailOTPResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for email otp endpoint")
	}
	userID := claims.UserID()
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}
	if s.sec == nil {
		return nil, status.Error(codes.Unavailable, "email verification service unavailable")
	}

	newEmail := normalizeEmail(req.GetNewEmail())
	if !isValidEmail(newEmail) || utf8.RuneCountInString(newEmail) > 254 {
		return nil, status.Error(codes.InvalidArgument, "valid email address is required")
	}
	otp := strings.TrimSpace(req.GetOtp())
	if otp == "" {
		return nil, status.Error(codes.InvalidArgument, "otp is required")
	}

	rawIP := auditIPFromContext(ctx, claims, "")
	traceID, traceparent := outboxTraceFromContext(ctx)

	var (
		updated   db.User
		revokedAt time.Time
		otpFailed bool
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		user, txErr := q.GetUserByIDForUpdate(ctx, userID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "user not found")
			}
			return txErr
		}
		if user.Status != StatusActive {
			return status.Error(codes.FailedPrecondition, "user account is not active")
		}

		currentEmail := normalizeEmail(user.Email)
		if newEmail == currentEmail {
			return status.Error(codes.InvalidArgument, "new email must differ from current email")
		}

		if other, lookupErr := q.GetUserByEmail(ctx, newEmail); lookupErr == nil && other.ID != user.ID {
			return status.Error(codes.AlreadyExists, "email is already in use")
		} else if lookupErr != nil && !isNotFoundErr(lookupErr) {
			return status.Error(codes.Internal, "failed to check email uniqueness")
		}

		if vErr := s.sec.VerifyEmailOTP(ctx, user.ID, newEmail, currentEmail, otp, s.opts.PhoneOTPMaxAttempts); vErr != nil {
			switch {
			case errors.Is(vErr, security.ErrOTPNotFound),
				errors.Is(vErr, security.ErrOTPInvalid),
				errors.Is(vErr, security.ErrOTPTooManyAttempts):
				otpFailed = true
				return status.Error(codes.InvalidArgument, errMsgInvalidOrExpiredOTP)
			default:
				s.log.ErrorContext(ctx, "failed to verify email otp in redis",
					slog.String("user_id", user.ID),
					slog.String("error", vErr.Error()),
				)
				return status.Error(codes.Unavailable, "email verification service unavailable")
			}
		}

		updated, txErr = q.UpdateUserEmail(ctx, db.UpdateUserEmailParams{
			ID:    user.ID,
			Email: newEmail,
		})
		if txErr != nil {
			if isUniqueViolation(txErr) {
				return status.Error(codes.AlreadyExists, "email is already in use")
			}
			return txErr
		}

		if _, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    claims.UserID(),
			ActorRole:  claims.Role,
			Action:     "user.email.change",
			TargetType: "user",
			TargetID:   updated.ID,
			BeforeJSON: marshalAuditJSON(auditEmailChangeSnapshot(user.ID, user.Email)),
			AfterJSON:  marshalAuditJSON(auditEmailChangeSnapshot(updated.ID, updated.Email)),
			Reason:     "",
			IPAddress:  rawIP,
		}); txErr != nil {
			return txErr
		}

		if txErr = s.recordActivityTx(ctx, q, updated.ID, ActivityEventEmailOTPVerified, ActivityCategoryEmail, rawIP, map[string]any{
			"old_email_masked": maskEmail(user.Email),
			"new_email_masked": maskEmail(updated.Email),
		}); txErr != nil {
			return txErr
		}

		payloadBytes, mErr := json.Marshal(events.EmailChangedPayload{
			UserID:    updated.ID,
			OldEmail:  user.Email,
			NewEmail:  updated.Email,
			FullName:  updated.FullName,
			ChangedAt: s.now().UTC().Format(time.RFC3339),
		})
		if mErr != nil {
			return fmt.Errorf("marshal email changed payload: %w", mErr)
		}
		if txErr = q.InsertOutboxEvent(ctx, db.InsertOutboxEventParams{
			ID:          uuid.NewString(),
			AggregateID: updated.ID,
			EventType:   events.SubjectEmailChanged,
			TraceID:     traceID,
			Traceparent: traceparent,
			PayloadJSON: payloadBytes,
		}); txErr != nil {
			return txErr
		}

		// SECURITY (H-02): Invalidate pending password-reset tokens and revoke all existing
		// sessions on email change so compromised sessions/reset links cannot hijack the account.
		revokedAt = s.now()
		if txErr = q.InvalidateUserPasswordResets(ctx, db.InvalidateUserPasswordResetsParams{
			UserID: updated.ID,
			UsedAt: &revokedAt,
		}); txErr != nil {
			return txErr
		}
		if txErr = q.RevokeAllUserRefreshTokens(ctx, updated.ID); txErr != nil {
			return txErr
		}
		return nil
	})
	if err != nil {
		if otpFailed {
			s.recordActivityBestEffort(ctx, userID, ActivityEventEmailOTPFailed, ActivityCategoryEmail, rawIP, map[string]any{
				"email_masked": maskEmail(newEmail),
			})
		}
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to verify email otp")
	}

	s.notifyOutbox()
	if rErr := s.sec.SetRevokedBefore(ctx, updated.ID, revokedAt.Unix(), s.revokedBeforeTTL()); rErr != nil {
		s.log.ErrorContext(ctx, "failed to set revoked_before after email change commit",
			slog.String("user_id", updated.ID),
			slog.String("error", rErr.Error()),
		)
		return nil, status.Error(codes.Unavailable, "failed to revoke active sessions")
	}
	s.log.InfoContext(ctx, "user email changed via otp",
		slog.String("user_id", updated.ID),
		slog.String("email_masked", maskEmail(updated.Email)),
	)

	return &userv1.VerifyEmailOTPResponse{
		Verified: true,
		User:     toProtoUser(updated),
	}, nil
}
