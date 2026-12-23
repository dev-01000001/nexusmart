package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/secretbox"
	"github.com/nexusmart/core/services/user/internal/cloudflare"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/events"
	"github.com/nexusmart/core/services/user/internal/password"
	"github.com/nexusmart/core/services/user/internal/security"
	"github.com/nexusmart/core/services/user/internal/site"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

var (
	errRefreshTokenConcurrentReplay = errors.New("refresh token concurrent replay")
	errRefreshTokenAccountInactive  = errors.New("refresh token account inactive")
)

// AddressCatalog validates Vietnamese 2-level province/ward codes (backed by ShippingService).
type AddressCatalog interface {
	ListProvinces(ctx context.Context, in *shippingv1.ListProvincesRequest, opts ...grpc.CallOption) (*shippingv1.ListProvincesResponse, error)
	ListWards(ctx context.Context, in *shippingv1.ListWardsRequest, opts ...grpc.CallOption) (*shippingv1.ListWardsResponse, error)
}

const errMsgInvalidOrExpiredOTP = "invalid or expired otp"

// Options configures auth/security timings and optional collaborators for Server.
type Options struct {
	AccessTTL               time.Duration
	RefreshTTL              time.Duration
	OTPTTL                  time.Duration
	OTPMaxResends           int
	PasswordResetTTL        time.Duration
	PasswordResetMaxPerHour int
	PasswordResetRateWindow time.Duration
	LoginMaxFailedAttempts  int
	LoginLockoutDuration    time.Duration
	BankPayoutLockDuration  time.Duration
	BankOTPMaxAttempts      int
	BankAddMaxPerHour       int
	BankAddRateWindow       time.Duration
	BankAccountBox          *secretbox.Box
	PhoneOTPTTL             time.Duration
	PhoneOTPCooldown        time.Duration
	PhoneOTPMaxPerHour      int
	PhoneOTPRateWindow      time.Duration
	PhoneOTPMaxAttempts     int
	AddressCatalog          AddressCatalog
	OutboxTrigger           chan<- struct{}
	SiteRootDomain          string
	Cloudflare              cloudflare.Client
	CFMode                  string
	CFPollInterval          time.Duration
	GoogleOAuth             *GoogleOAuthClient
	FacebookOAuth           *FacebookOAuthClient
	Keywords                KeywordRules
	Now                     func() time.Time
}

func (o Options) withDefaults() Options {
	if o.AccessTTL <= 0 {
		o.AccessTTL = auth.DefaultAccessTTL
	}
	if o.RefreshTTL <= 0 {
		o.RefreshTTL = 168 * time.Hour
	}
	if o.OTPTTL <= 0 {
		o.OTPTTL = 10 * time.Minute
	}
	if o.OTPMaxResends <= 0 {
		o.OTPMaxResends = 3
	}
	if o.PasswordResetTTL <= 0 {
		o.PasswordResetTTL = 15 * time.Minute
	}
	if o.PasswordResetMaxPerHour <= 0 {
		o.PasswordResetMaxPerHour = 3
	}
	if o.PasswordResetRateWindow <= 0 {
		o.PasswordResetRateWindow = time.Hour
	}
	if o.LoginMaxFailedAttempts <= 0 {
		o.LoginMaxFailedAttempts = 5
	}
	if o.LoginLockoutDuration <= 0 {
		o.LoginLockoutDuration = 15 * time.Minute
	}
	if o.BankPayoutLockDuration <= 0 {
		o.BankPayoutLockDuration = 24 * time.Hour
	}
	if o.BankOTPMaxAttempts <= 0 {
		o.BankOTPMaxAttempts = 5
	}
	if o.BankAddMaxPerHour <= 0 {
		o.BankAddMaxPerHour = 5
	}
	if o.BankAddRateWindow <= 0 {
		o.BankAddRateWindow = time.Hour
	}
	if o.PhoneOTPTTL <= 0 {
		o.PhoneOTPTTL = 5 * time.Minute
	}
	if o.PhoneOTPCooldown <= 0 {
		o.PhoneOTPCooldown = 60 * time.Second
	}
	if o.PhoneOTPMaxPerHour <= 0 {
		o.PhoneOTPMaxPerHour = 5
	}
	if o.PhoneOTPRateWindow <= 0 {
		o.PhoneOTPRateWindow = time.Hour
	}
	if o.PhoneOTPMaxAttempts <= 0 {
		o.PhoneOTPMaxAttempts = 5
	}
	o.SiteRootDomain = strings.Trim(strings.ToLower(strings.TrimSpace(o.SiteRootDomain)), ".")
	if o.SiteRootDomain == "" {
		o.SiteRootDomain = "nexusmart.localhost"
	}
	o.CFMode = strings.ToLower(strings.TrimSpace(o.CFMode))
	if o.CFMode == "" {
		o.CFMode = "mock"
	}
	if o.CFPollInterval <= 0 {
		o.CFPollInterval = 5 * time.Minute
	}
	if o.Cloudflare == nil {
		o.Cloudflare = cloudflare.NewMock("shops." + o.SiteRootDomain)
	}
	if o.Now == nil {
		o.Now = func() time.Time { return time.Now().UTC() }
	}
	return o
}

// Server implements nexusmart.user.v1.UserServiceServer.
type Server struct {
	userv1.UnimplementedUserServiceServer

	store         db.Store
	sec           security.Store
	hasher        *password.Hasher
	authMgr       *auth.Manager
	pub           events.Publisher
	bankBox       *secretbox.Box
	shipping      AddressCatalog
	outboxTrigger chan<- struct{}
	cf            cloudflare.Client
	googleOAuth   *GoogleOAuthClient
	facebookOAuth *FacebookOAuthClient
	log           *slog.Logger
	opts          Options
}

// NewServer constructs a UserService gRPC server.
func NewServer(
	store db.Store,
	sec security.Store,
	hasher *password.Hasher,
	authMgr *auth.Manager,
	pub events.Publisher,
	log *slog.Logger,
	opts Options,
) *Server {
	resolved := opts.withDefaults()
	return &Server{
		store:         store,
		sec:           sec,
		hasher:        hasher,
		authMgr:       authMgr,
		pub:           pub,
		bankBox:       resolved.BankAccountBox,
		shipping:      resolved.AddressCatalog,
		outboxTrigger: resolved.OutboxTrigger,
		cf:            resolved.Cloudflare,
		googleOAuth:   resolved.GoogleOAuth,
		facebookOAuth: resolved.FacebookOAuth,
		log:           log,
		opts:          resolved,
	}
}

type activeOTPChecker interface {
	HasActiveOTP(ctx context.Context, email string) (bool, error)
}

var _ activeOTPChecker = (*security.RedisStore)(nil)

func (s *Server) isPendingSignupReclaimable(ctx context.Context, existing db.User) (bool, error) {
	if existing.Status != StatusPendingVerification || existing.CreatedAt.IsZero() || s.now().Sub(existing.CreatedAt) < s.opts.OTPTTL {
		return false, nil
	}
	if checker, ok := s.sec.(activeOTPChecker); ok {
		active, err := checker.HasActiveOTP(ctx, normalizeEmail(existing.Email))
		if err != nil {
			s.log.ErrorContext(ctx, "register: failed to check active otp for pending user",
				slog.String("user_id", existing.ID),
				slog.String("error", err.Error()),
			)
			return false, status.Error(codes.Unavailable, "registration service temporarily unavailable")
		}
		if active {
			return false, nil
		}
	}
	return true, nil
}

func (s *Server) now() time.Time {
	if s.opts.Now != nil {
		return s.opts.Now().UTC()
	}
	return time.Now().UTC()
}

func (s *Server) revokedBeforeTTL() time.Duration {
	return s.opts.AccessTTL + time.Minute
}

func (s *Server) waitPastRevokedBefore(ctx context.Context, userID string) error {
	if s.sec == nil {
		return nil
	}
	revokedBefore, err := s.sec.GetRevokedBefore(ctx, userID)
	if err != nil {
		return status.Error(codes.Unavailable, "authentication service unavailable")
	}
	if revokedBefore <= 0 {
		return nil
	}
	// SignAccessToken stamps iat in integer Unix seconds using wall clock.
	// If Login runs in the same second as a revoke (e.g. right after ResetPassword),
	// wait until the next second so the fresh token has iat > revoked_before.
	wait := time.Until(time.Unix(revokedBefore+1, int64(10*time.Millisecond)))
	if wait <= 0 || wait > 1100*time.Millisecond {
		return nil
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return status.FromContextError(ctx.Err()).Err()
	case <-timer.C:
		return nil
	}
}

func (s *Server) requireAuthClaims(ctx context.Context) (*auth.Claims, error) {
	claims, err := requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if s.sec != nil && claims.Service == "" {
		var issuedAt *time.Time
		if claims.IssuedAt != nil {
			t := claims.IssuedAt.Time
			issuedAt = &t
		}
		revoked, rErr := s.sec.IsTokenRevoked(ctx, claims.UserID(), claims.JTI(), issuedAt)
		if rErr != nil {
			s.log.ErrorContext(ctx, "failed to check token revocation", slog.String("error", rErr.Error()))
			return nil, status.Error(codes.Unavailable, "authentication service unavailable")
		}
		if revoked {
			return nil, status.Error(codes.Unauthenticated, "access token has been revoked")
		}
	}
	return claims, nil
}

func (s *Server) requireCapability(ctx context.Context, capName string) (*auth.Claims, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if !auth.HasCapability(claims, capName) {
		return nil, status.Errorf(codes.PermissionDenied, "missing required capability: %s", capName)
	}
	return claims, nil
}

func (s *Server) resolveOwnerUserID(ctx context.Context, requestedUserID string) (string, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return "", err
	}
	target := strings.TrimSpace(requestedUserID)
	if target == "" {
		return claims.UserID(), nil
	}
	if target != claims.UserID() && !isFullAdminRank(claims) {
		return "", status.Error(codes.PermissionDenied, "cannot access another user's resource")
	}
	return target, nil
}

func (s *Server) cleanupPendingRegistration(ctx context.Context, userID, email string) {
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if email != "" && s.sec != nil {
		if delErr := s.sec.DeleteOTP(cleanupCtx, email); delErr != nil {
			s.log.WarnContext(cleanupCtx, "register rollback: failed to delete otp",
				slog.String("user_id", userID),
				slog.String("error", delErr.Error()),
			)
		}
	}
	if userID != "" {
		if _, delErr := s.store.DeletePendingUserByID(cleanupCtx, userID); delErr != nil {
			s.log.WarnContext(cleanupCtx, "register rollback: failed to delete pending user",
				slog.String("user_id", userID),
				slog.String("error", delErr.Error()),
			)
		}
	}
}

func (s *Server) Register(ctx context.Context, req *userv1.RegisterRequest) (*userv1.RegisterResponse, error) {
	fullName := strings.TrimSpace(req.GetFullName())
	email := normalizeEmail(req.GetEmail())
	plainPassword := req.GetPassword()

	if fullName == "" {
		return nil, status.Error(codes.InvalidArgument, "full_name is required")
	}
	if !isValidEmail(email) {
		return nil, status.Error(codes.InvalidArgument, "valid email is required")
	}
	if err := password.ValidateStrength(plainPassword); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	var phone string
	if rawPhone := strings.TrimSpace(req.GetPhone()); rawPhone != "" {
		canon, ok := canonicalVNPhone(rawPhone)
		if !ok {
			return nil, status.Error(codes.InvalidArgument, "valid Vietnamese phone is required")
		}
		phone = canon
	}

	if s.sec == nil {
		s.log.ErrorContext(ctx, "register: security store is unavailable")
		return nil, status.Error(codes.Unavailable, "registration service temporarily unavailable")
	}

	if existing, err := s.store.GetUserByEmail(ctx, email); err == nil {
		// SECURITY (H-04): Reclaim expired unverified PENDING_VERIFICATION signups only after
		// both CreatedAt + OTPTTL has elapsed and no active OTP (e.g. refreshed via ResendOTP) remains.
		reclaimable, rErr := s.isPendingSignupReclaimable(ctx, existing)
		if rErr != nil {
			return nil, rErr
		}
		if reclaimable {
			if _, delErr := s.store.DeletePendingUserByID(ctx, existing.ID); delErr != nil {
				s.log.ErrorContext(ctx, "register: failed to reclaim expired pending user by email", slog.String("user_id", existing.ID), slog.String("error", delErr.Error()))
				return nil, status.Error(codes.Internal, "failed to reclaim expired registration")
			}
			_ = s.sec.DeleteOTP(ctx, email)
		} else {
			return nil, status.Error(codes.AlreadyExists, "email is already registered")
		}
	} else if !isNotFoundErr(err) {
		s.log.ErrorContext(ctx, "register: failed to check email uniqueness", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to check email uniqueness")
	}

	if phone != "" {
		if existingPhone, err := s.store.GetUserByPhone(ctx, phone); err == nil {
			reclaimable, rErr := s.isPendingSignupReclaimable(ctx, existingPhone)
			if rErr != nil {
				return nil, rErr
			}
			if reclaimable {
				if _, delErr := s.store.DeletePendingUserByID(ctx, existingPhone.ID); delErr != nil {
					s.log.ErrorContext(ctx, "register: failed to reclaim expired pending user by phone", slog.String("user_id", existingPhone.ID), slog.String("error", delErr.Error()))
					return nil, status.Error(codes.Internal, "failed to reclaim expired registration")
				}
				_ = s.sec.DeleteOTP(ctx, normalizeEmail(existingPhone.Email))
			} else {
				return nil, status.Error(codes.AlreadyExists, "phone is already registered")
			}
		} else if !isNotFoundErr(err) {
			s.log.ErrorContext(ctx, "register: failed to check phone uniqueness", slog.String("error", err.Error()))
			return nil, status.Error(codes.Internal, "failed to check phone uniqueness")
		}
	}

	hash, err := s.hasher.Hash(plainPassword)
	if err != nil {
		s.log.ErrorContext(ctx, "register: failed to hash password", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to hash password")
	}

	userID := uuid.NewString()
	created, err := s.store.CreateUser(ctx, db.CreateUserParams{
		ID:            userID,
		FullName:      fullName,
		Email:         email,
		Phone:         phone,
		PasswordHash:  hash,
		Role:          RoleBuyer,
		Status:        StatusPendingVerification,
		PhoneVerified: false,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return nil, status.Error(codes.AlreadyExists, "email or phone already registered")
		}
		s.log.ErrorContext(ctx, "register: failed to create user", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to create user")
	}

	otpCode, err := generateOTP()
	if err != nil {
		s.log.ErrorContext(ctx, "register: failed to generate otp", slog.String("user_id", created.ID), slog.String("error", err.Error()))
		s.cleanupPendingRegistration(ctx, created.ID, "")
		return nil, status.Error(codes.Internal, "failed to generate otp")
	}
	if err := s.sec.SaveOTP(ctx, email, otpCode, s.opts.OTPTTL); err != nil {
		s.log.ErrorContext(ctx, "register: failed to persist otp", slog.String("user_id", created.ID), slog.String("error", err.Error()))
		s.cleanupPendingRegistration(ctx, created.ID, "")
		return nil, status.Error(codes.Unavailable, "registration service temporarily unavailable")
	}

	if s.pub != nil {
		expiresAt := s.now().Add(s.opts.OTPTTL).Format(time.RFC3339)
		if err := s.pub.PublishUserRegistered(ctx, events.UserRegisteredPayload{
			UserID:    created.ID,
			Email:     created.Email,
			FullName:  created.FullName,
			OTP:       otpCode,
			ExpiresAt: expiresAt,
		}); err != nil {
			s.log.ErrorContext(ctx, "failed to publish user.registered", slog.String("user_id", created.ID), slog.String("error", err.Error()))
			s.cleanupPendingRegistration(ctx, created.ID, email)
			return nil, status.Error(codes.Unavailable, "failed to emit registration event")
		}
	}

	s.log.InfoContext(ctx, "user registered", slog.String("user_id", created.ID), slog.String("email", created.Email))
	return &userv1.RegisterResponse{
		UserId: created.ID,
		Email:  created.Email,
		Status: created.Status,
	}, nil
}

func (s *Server) VerifyOTP(ctx context.Context, req *userv1.VerifyOTPRequest) (*userv1.VerifyOTPResponse, error) {
	email := normalizeEmail(req.GetEmail())
	otp := strings.TrimSpace(req.GetOtp())
	if !isValidEmail(email) || otp == "" {
		return nil, status.Error(codes.InvalidArgument, "email and otp are required")
	}
	if s.sec == nil {
		s.log.ErrorContext(ctx, "verify_otp: security store is unavailable")
		return nil, status.Error(codes.Unavailable, "otp verification temporarily unavailable")
	}

	user, err := s.store.GetUserByEmail(ctx, email)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.InvalidArgument, errMsgInvalidOrExpiredOTP)
		}
		s.log.ErrorContext(ctx, "verify_otp: failed to lookup user", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to lookup user")
	}
	if user.Status != StatusPendingVerification {
		return nil, status.Error(codes.InvalidArgument, errMsgInvalidOrExpiredOTP)
	}

	if err := s.sec.VerifyOTP(ctx, email, otp); err != nil {
		switch {
		case errors.Is(err, security.ErrOTPNotFound), errors.Is(err, security.ErrOTPInvalid), errors.Is(err, security.ErrOTPTooManyAttempts):
			// Return identical 400 error even when the 5th failure deletes the OTP so email state cannot be enumerated.
			return nil, status.Error(codes.InvalidArgument, errMsgInvalidOrExpiredOTP)
		default:
			s.log.ErrorContext(ctx, "verify_otp: failed to verify otp in security store", slog.String("user_id", user.ID), slog.String("error", err.Error()))
			return nil, status.Error(codes.Unavailable, "failed to verify otp")
		}
	}

	updated, err := s.store.ActivateUser(ctx, db.ActivateUserParams{
		ID:            user.ID,
		PhoneVerified: user.PhoneVerified,
	})
	if err != nil {
		s.log.ErrorContext(ctx, "verify_otp: failed to activate user", slog.String("user_id", user.ID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to activate user")
	}

	s.log.InfoContext(ctx, "user verified otp", slog.String("user_id", updated.ID))
	return &userv1.VerifyOTPResponse{
		Verified: true,
		User:     toProtoUser(updated),
	}, nil
}

func (s *Server) ResendOTP(ctx context.Context, req *userv1.ResendOTPRequest) (*userv1.ResendOTPResponse, error) {
	email := normalizeEmail(req.GetEmail())
	if !isValidEmail(email) {
		return nil, status.Error(codes.InvalidArgument, "valid email is required")
	}
	if s.sec == nil {
		s.log.ErrorContext(ctx, "resend_otp: security store is unavailable")
		return nil, status.Error(codes.Unavailable, "otp resend temporarily unavailable")
	}

	if err := s.sec.IncrementOTPResend(ctx, email, s.opts.OTPMaxResends); err != nil {
		if errors.Is(err, security.ErrOTPResendLimitReached) {
			return nil, status.Error(codes.ResourceExhausted, err.Error())
		}
		s.log.ErrorContext(ctx, "resend_otp: failed to track otp resend", slog.String("error", err.Error()))
		return nil, status.Error(codes.Unavailable, "failed to track otp resend")
	}

	user, err := s.store.GetUserByEmail(ctx, email)
	if err != nil {
		if isNotFoundErr(err) {
			return &userv1.ResendOTPResponse{Sent: true}, nil
		}
		s.log.ErrorContext(ctx, "resend_otp: failed to lookup user", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to lookup user")
	}
	if user.Status != StatusPendingVerification {
		return &userv1.ResendOTPResponse{Sent: true}, nil
	}

	otpCode, err := generateOTP()
	if err != nil {
		s.log.ErrorContext(ctx, "resend_otp: failed to generate otp", slog.String("user_id", user.ID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to generate otp")
	}
	if err := s.sec.SaveOTP(ctx, email, otpCode, s.opts.OTPTTL); err != nil {
		s.log.ErrorContext(ctx, "resend_otp: failed to save otp", slog.String("user_id", user.ID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Unavailable, "failed to save otp")
	}

	if s.pub != nil {
		expiresAt := s.now().Add(s.opts.OTPTTL).Format(time.RFC3339)
		if err := s.pub.PublishUserRegistered(ctx, events.UserRegisteredPayload{
			UserID:    user.ID,
			Email:     user.Email,
			FullName:  user.FullName,
			OTP:       otpCode,
			ExpiresAt: expiresAt,
			IsResend:  true,
		}); err != nil {
			s.log.ErrorContext(ctx, "failed to publish resent otp event", slog.String("user_id", user.ID), slog.String("error", err.Error()))
			cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			if delErr := s.sec.DeleteOTP(cleanupCtx, email); delErr != nil {
				s.log.WarnContext(cleanupCtx, "resend_otp rollback: failed to delete otp", slog.String("user_id", user.ID), slog.String("error", delErr.Error()))
			}
			cancel()
			return nil, status.Error(codes.Unavailable, "failed to emit otp event")
		}
	}

	return &userv1.ResendOTPResponse{Sent: true}, nil
}

func (s *Server) ForgotPassword(ctx context.Context, req *userv1.ForgotPasswordRequest) (*userv1.ForgotPasswordResponse, error) {
	email := normalizeEmail(req.GetEmail())
	if !isValidEmail(email) {
		return nil, status.Error(codes.InvalidArgument, "valid email is required")
	}
	if s.sec == nil {
		s.log.ErrorContext(ctx, "forgot_password: security store is unavailable")
		return nil, status.Error(codes.Unavailable, "password reset temporarily unavailable")
	}

	if err := s.sec.IncrementPasswordResetRequest(ctx, email, s.opts.PasswordResetMaxPerHour, s.opts.PasswordResetRateWindow); err != nil {
		if errors.Is(err, security.ErrPasswordResetLimitReached) {
			return nil, status.Error(codes.ResourceExhausted, err.Error())
		}
		s.log.ErrorContext(ctx, "forgot_password: failed to check rate limit", slog.String("error", err.Error()))
		return nil, status.Error(codes.Unavailable, "failed to check password reset rate limit")
	}

	user, err := s.store.GetUserByEmail(ctx, email)
	if err != nil {
		if isNotFoundErr(err) {
			return &userv1.ForgotPasswordResponse{Sent: true}, nil
		}
		s.log.ErrorContext(ctx, "forgot_password: failed to lookup user", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to lookup user")
	}
	if user.Status != StatusActive {
		return &userv1.ForgotPasswordResponse{Sent: true}, nil
	}

	resetPlain, resetHash, err := generateOpaqueToken()
	if err != nil {
		s.log.ErrorContext(ctx, "forgot_password: failed to generate token", slog.String("user_id", user.ID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to generate password reset token")
	}
	resetID := uuid.NewString()
	now := s.now()
	expiresAt := now.Add(s.opts.PasswordResetTTL)

	rawIP := auditIPFromContext(ctx, nil, "")
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		if txErr := q.InvalidateUserPasswordResets(ctx, db.InvalidateUserPasswordResetsParams{
			UserID: user.ID,
			UsedAt: &now,
		}); txErr != nil {
			return txErr
		}
		if _, txErr := q.CreatePasswordReset(ctx, db.CreatePasswordResetParams{
			ID:        resetID,
			UserID:    user.ID,
			TokenHash: resetHash,
			ExpiresAt: expiresAt,
		}); txErr != nil {
			return txErr
		}
		return s.recordActivityTx(ctx, q, user.ID, ActivityEventPasswordResetRequested, ActivityCategoryAuth, rawIP, map[string]any{
			"source": "self",
		})
	})
	if err != nil {
		s.log.ErrorContext(ctx, "forgot_password: failed to persist password reset request", slog.String("user_id", user.ID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to persist password reset request")
	}

	verifiedSiteHost := ""
	if rawSiteHost := strings.TrimSpace(req.GetSiteHost()); rawSiteHost != "" {
		if normalizedHost, hErr := site.NormalizeHost(rawSiteHost); hErr == nil {
			if siteRow, sErr := s.store.GetPublishedSiteByHost(ctx, normalizedHost); sErr == nil {
				sub := strings.ToLower(strings.TrimSpace(siteRow.Subdomain))
				if sub != "" && s.opts.SiteRootDomain != "" {
					platformHost := sub + "." + s.opts.SiteRootDomain
					primaryHost := strings.ToLower(strings.TrimSpace(s.sitePrimaryHost(sub, siteRow.PrimaryHost)))
					// Only emit site_host when the site has no active custom primary domain;
					// web middleware 308-redirects subdomain GETs to primary_host preserving ?token=,
					// which would expose reset tokens to a seller-DNS-controlled custom domain.
					if primaryHost == platformHost {
						verifiedSiteHost = platformHost
					}
				}
			}
		}
	}

	if s.pub != nil {
		if err := s.pub.PublishPasswordResetRequested(ctx, events.PasswordResetRequestedPayload{
			UserID:     user.ID,
			Email:      user.Email,
			FullName:   user.FullName,
			ResetToken: resetPlain,
			ExpiresAt:  expiresAt.Format(time.RFC3339),
			SiteHost:   verifiedSiteHost,
		}); err != nil {
			s.log.ErrorContext(ctx, "failed to publish user.password_reset_requested", slog.String("user_id", user.ID), slog.String("error", err.Error()))
			invAt := s.now()
			rollbackCtx, rollbackCancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer rollbackCancel()
			if _, invErr := s.store.MarkPasswordResetUsed(rollbackCtx, db.MarkPasswordResetUsedParams{
				ID:     resetID,
				UsedAt: &invAt,
			}); invErr != nil {
				s.log.WarnContext(rollbackCtx, "failed to invalidate password reset after publish error", slog.String("user_id", user.ID), slog.String("error", invErr.Error()))
			}
			// Return identical 200 {"sent":true} so transient NATS failures cannot enumerate emails.
			return &userv1.ForgotPasswordResponse{Sent: true}, nil
		}
	}

	s.log.InfoContext(ctx, "password reset requested", slog.String("user_id", user.ID))
	return &userv1.ForgotPasswordResponse{Sent: true}, nil
}

func (s *Server) ResetPassword(ctx context.Context, req *userv1.ResetPasswordRequest) (*userv1.ResetPasswordResponse, error) {
	rawToken := strings.TrimSpace(req.GetToken())
	newPassword := req.GetNewPassword()
	if rawToken == "" {
		return nil, status.Error(codes.InvalidArgument, "token is required")
	}
	if err := password.ValidateStrength(newPassword); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	tokenHash := hashToken(rawToken)
	traceID, traceparent := outboxTraceFromContext(ctx)
	var resetUser db.User
	err := s.store.WithTx(ctx, func(q db.Querier) error {
		rec, txErr := q.GetPasswordResetByHashForUpdate(ctx, tokenHash)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.InvalidArgument, "invalid or expired reset token")
			}
			return txErr
		}
		if rec.UsedAt != nil || !s.now().Before(rec.ExpiresAt) {
			return status.Error(codes.InvalidArgument, "invalid or expired reset token")
		}
		user, txErr := q.GetUserByID(ctx, rec.UserID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.InvalidArgument, "invalid or expired reset token")
			}
			return txErr
		}
		if user.Status == StatusLocked {
			return status.Error(codes.PermissionDenied, lockedAccountMessage(user.LockReason))
		}
		if user.Status != StatusActive {
			return status.Error(codes.InvalidArgument, "invalid or expired reset token")
		}

		newHash, hashErr := s.hasher.Hash(newPassword)
		if hashErr != nil {
			return status.Error(codes.Internal, "failed to hash password")
		}
		// Update users first to acquire the row lock and serialize with Login/RefreshToken FOR SHARE.
		if _, txErr = q.UpdateUserPassword(ctx, db.UpdateUserPasswordParams{
			ID:           user.ID,
			PasswordHash: newHash,
		}); txErr != nil {
			return txErr
		}
		// Sample revokedAt AFTER holding the users row lock so revoked_before >= iat of any prior session.
		revokedAt := s.now()
		rows, txErr := q.MarkPasswordResetUsed(ctx, db.MarkPasswordResetUsedParams{
			ID:     rec.ID,
			UsedAt: &revokedAt,
		})
		if txErr != nil {
			return txErr
		}
		if rows == 0 {
			return status.Error(codes.InvalidArgument, "invalid or expired reset token")
		}
		// Invalidate every other open password reset token for this user in the same transaction.
		if txErr = q.InvalidateUserPasswordResets(ctx, db.InvalidateUserPasswordResetsParams{
			UserID: user.ID,
			UsedAt: &revokedAt,
		}); txErr != nil {
			return txErr
		}
		if txErr = q.RevokeAllUserRefreshTokens(ctx, user.ID); txErr != nil {
			return txErr
		}
		if txErr = s.recordActivityTx(ctx, q, user.ID, ActivityEventPasswordResetCompleted, ActivityCategoryAuth, auditIPFromContext(ctx, nil, ""), map[string]any{
			"source": "reset_token",
		}); txErr != nil {
			return txErr
		}
		if txErr = insertPasswordChangedOutboxTx(ctx, q, user.ID, revokedAt, "reset", traceID, traceparent); txErr != nil {
			return txErr
		}
		if s.sec != nil {
			if rErr := s.sec.SetRevokedBefore(ctx, user.ID, revokedAt.Unix(), s.revokedBeforeTTL()); rErr != nil {
				s.log.ErrorContext(ctx, "failed to set revoked_before on password reset", slog.String("user_id", user.ID), slog.String("error", rErr.Error()))
				return status.Error(codes.Unavailable, "failed to revoke active sessions")
			}
			_ = s.sec.DeleteEmailOTP(ctx, user.ID)
		}
		resetUser = user
		return nil
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		s.log.ErrorContext(ctx, "reset_password: failed to reset password", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to reset password")
	}

	s.notifyOutbox()
	if s.sec != nil {
		if resetUser.Email != "" {
			_ = s.sec.ClearLoginFailures(ctx, resetUser.Email)
		}
		if resetUser.ID != "" {
			_ = s.sec.ClearPasswordChangeFailures(ctx, resetUser.ID)
		}
	}
	s.log.InfoContext(ctx, "user password reset completed", slog.String("user_id", resetUser.ID))
	return &userv1.ResetPasswordResponse{Ok: true}, nil
}

func (s *Server) Login(ctx context.Context, req *userv1.LoginRequest) (*userv1.LoginResponse, error) {
	email := normalizeEmail(req.GetEmail())
	plainPassword := req.GetPassword()
	if !isValidEmail(email) || plainPassword == "" {
		return nil, status.Error(codes.InvalidArgument, "email and password are required")
	}
	if s.sec == nil {
		s.log.ErrorContext(ctx, "login: security store is unavailable")
		return nil, status.Error(codes.Unavailable, "login service temporarily unavailable")
	}

	locked, err := s.sec.IsLoginLocked(ctx, email)
	if err != nil {
		s.log.ErrorContext(ctx, "login: failed to check login lock status", slog.String("error", err.Error()))
		return nil, status.Error(codes.Unavailable, "failed to check login lock status")
	}
	if locked {
		return nil, status.Error(codes.ResourceExhausted, "account temporarily locked due to too many failed login attempts")
	}

	user, err := s.store.GetUserByEmail(ctx, email)
	if err != nil {
		if isNotFoundErr(err) {
			s.hasher.VerifyDummy(plainPassword)
			nowLocked, _, _ := s.sec.RecordLoginFailure(ctx, email, s.opts.LoginMaxFailedAttempts, s.opts.LoginLockoutDuration)
			if nowLocked {
				return nil, status.Error(codes.ResourceExhausted, "account temporarily locked due to too many failed login attempts")
			}
			return nil, status.Error(codes.Unauthenticated, "invalid email or password")
		}
		s.log.ErrorContext(ctx, "login: failed to lookup user", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to lookup user")
	}

	rawIP := auditIPFromContext(ctx, nil, "")
	var ok bool
	if user.PasswordHash == "" {
		s.hasher.VerifyDummy(plainPassword)
	} else {
		ok, err = s.hasher.Verify(plainPassword, user.PasswordHash)
	}
	if err != nil || !ok {
		nowLocked, _, recErr := s.sec.RecordLoginFailure(ctx, email, s.opts.LoginMaxFailedAttempts, s.opts.LoginLockoutDuration)
		if recErr != nil {
			s.log.WarnContext(ctx, "failed to record login failure", slog.String("error", recErr.Error()))
		}
		s.recordActivityBestEffort(ctx, user.ID, ActivityEventLoginFailed, ActivityCategoryAuth, rawIP, map[string]any{
			"reason": "invalid_credentials",
			"locked": nowLocked,
		})
		if nowLocked {
			return nil, status.Error(codes.ResourceExhausted, "account temporarily locked due to too many failed login attempts")
		}
		return nil, status.Error(codes.Unauthenticated, "invalid email or password")
	}

	switch user.Status {
	case StatusPendingVerification:
		s.recordActivityBestEffort(ctx, user.ID, ActivityEventLoginFailed, ActivityCategoryAuth, rawIP, map[string]any{
			"reason": "pending_verification",
		})
		return nil, status.Error(codes.FailedPrecondition, "account pending verification")
	case StatusLocked:
		s.recordActivityBestEffort(ctx, user.ID, ActivityEventLoginFailed, ActivityCategoryAuth, rawIP, map[string]any{
			"reason": "account_locked",
		})
		return nil, status.Error(codes.PermissionDenied, lockedAccountMessage(user.LockReason))
	case StatusActive:
	default:
		s.recordActivityBestEffort(ctx, user.ID, ActivityEventLoginFailed, ActivityCategoryAuth, rawIP, map[string]any{
			"reason": "account_inactive",
		})
		return nil, status.Error(codes.PermissionDenied, "account is not active")
	}

	if err := s.waitPastRevokedBefore(ctx, user.ID); err != nil {
		return nil, err
	}

	var (
		freshUser    db.User
		accessToken  string
		accessJTI    string
		familyID     string
		refreshPlain string
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		u, txErr := q.GetUserByIDForShare(ctx, user.ID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.Unauthenticated, "invalid email or password")
			}
			return txErr
		}
		if u.PasswordHash != user.PasswordHash {
			return status.Error(codes.Unauthenticated, "invalid email or password")
		}
		switch u.Status {
		case StatusPendingVerification:
			return status.Error(codes.FailedPrecondition, "account pending verification")
		case StatusLocked:
			return status.Error(codes.PermissionDenied, lockedAccountMessage(u.LockReason))
		case StatusActive:
		default:
			return status.Error(codes.PermissionDenied, "account is not active")
		}

		tok, jti, _, signErr := s.authMgr.SignAccessToken(u.ID, u.Role, effectiveSellerShopID(u))
		if signErr != nil {
			s.log.ErrorContext(ctx, "login: failed to sign access token", slog.String("user_id", u.ID), slog.String("error", signErr.Error()))
			return status.Error(codes.Internal, "failed to sign access token")
		}
		rPlain, rHash, genErr := generateOpaqueToken()
		if genErr != nil {
			s.log.ErrorContext(ctx, "login: failed to generate refresh token", slog.String("user_id", u.ID), slog.String("error", genErr.Error()))
			return status.Error(codes.Internal, "failed to generate refresh token")
		}
		famID := uuid.NewString()
		now := s.now()
		if _, txErr = q.CreateRefreshToken(ctx, db.CreateRefreshTokenParams{
			ID:         uuid.NewString(),
			UserID:     u.ID,
			FamilyID:   famID,
			TokenHash:  rHash,
			ExpiresAt:  now.Add(s.opts.RefreshTTL),
			UserAgent:  sanitizeUserAgent(req.GetUserAgent()),
			IPAddress:  rawIP,
			LastUsedAt: now,
		}); txErr != nil {
			return txErr
		}
		if txErr = s.recordActivityTx(ctx, q, u.ID, ActivityEventLoginSucceeded, ActivityCategoryAuth, rawIP, map[string]any{
			"role": u.Role,
		}); txErr != nil {
			return txErr
		}
		freshUser = u
		accessToken = tok
		accessJTI = jti
		familyID = famID
		refreshPlain = rPlain
		return nil
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			switch status.Code(err) {
			case codes.Unauthenticated, codes.PermissionDenied, codes.FailedPrecondition:
				s.recordActivityBestEffort(ctx, user.ID, ActivityEventLoginFailed, ActivityCategoryAuth, rawIP, map[string]any{
					"reason": strings.ToLower(status.Code(err).String()),
				})
			}
			return nil, err
		}
		s.log.ErrorContext(ctx, "login: failed to issue login session", slog.String("user_id", user.ID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to issue login session")
	}

	s.bindAccessTokenSession(ctx, accessJTI, freshUser.ID, familyID)
	_ = s.sec.ClearLoginFailures(ctx, email)
	s.log.InfoContext(ctx, "user logged in", slog.String("user_id", freshUser.ID), slog.String("role", freshUser.Role))
	return &userv1.LoginResponse{
		AccessToken:      accessToken,
		RefreshToken:     refreshPlain,
		ExpiresInSeconds: int64(s.opts.AccessTTL.Seconds()),
		User:             toProtoUser(freshUser),
	}, nil
}

func (s *Server) RefreshToken(ctx context.Context, req *userv1.RefreshTokenRequest) (*userv1.RefreshTokenResponse, error) {
	rawToken := strings.TrimSpace(req.GetRefreshToken())
	if rawToken == "" {
		return nil, status.Error(codes.InvalidArgument, "refresh_token is required")
	}

	tokenHash := hashToken(rawToken)
	existing, err := s.store.GetRefreshTokenByHash(ctx, tokenHash)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.Unauthenticated, "invalid refresh token")
		}
		s.log.ErrorContext(ctx, "refresh_token: failed to lookup refresh token", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to lookup refresh token")
	}

	// Strict reuse detection: if an already-revoked token is replayed, revoke the entire token family.
	if existing.RevokedAt != nil {
		if err := s.store.RevokeRefreshTokenFamily(ctx, existing.FamilyID); err != nil {
			s.log.ErrorContext(ctx, "failed to revoke refresh token family on reuse", slog.String("family_id", existing.FamilyID), slog.String("error", err.Error()))
		}
		s.log.WarnContext(ctx, "refresh token reuse detected; family revoked", slog.String("user_id", existing.UserID), slog.String("family_id", existing.FamilyID))
		return nil, status.Error(codes.Unauthenticated, "refresh token reuse detected; session revoked")
	}

	if s.now().After(existing.ExpiresAt) || (existing.ExpiresCapAt != nil && s.now().After(*existing.ExpiresCapAt)) {
		_ = s.store.RevokeRefreshTokenByHash(ctx, tokenHash)
		return nil, status.Error(codes.Unauthenticated, "refresh token expired")
	}

	if err := s.waitPastRevokedBefore(ctx, existing.UserID); err != nil {
		return nil, err
	}

	newPlain, newHash, err := generateOpaqueToken()
	if err != nil {
		s.log.ErrorContext(ctx, "refresh_token: failed to generate refresh token", slog.String("user_id", existing.UserID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to generate refresh token")
	}
	newID := uuid.NewString()

	var (
		accessToken string
		accessJTI   string
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		// Lock users FOR SHARE first (same lock order users -> refresh_tokens as lock/role/reset).
		user, txErr := q.GetUserByIDForShare(ctx, existing.UserID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.Unauthenticated, "user not found")
			}
			return txErr
		}
		rows, txErr := q.RevokeRefreshTokenWithReplacement(ctx, db.RevokeRefreshTokenWithReplacementParams{
			ID:           existing.ID,
			ReplacedByID: &newID,
		})
		if txErr != nil {
			return txErr
		}
		if rows == 0 {
			// Return sentinel so WithTx rolls back cleanly; family revocation runs outside the rolled-back tx.
			return errRefreshTokenConcurrentReplay
		}
		if user.Status != StatusActive {
			return errRefreshTokenAccountInactive
		}

		tok, jti, _, signErr := s.authMgr.SignAccessToken(user.ID, user.Role, effectiveSellerShopID(user))
		if signErr != nil {
			s.log.ErrorContext(ctx, "refresh_token: failed to sign access token", slog.String("user_id", user.ID), slog.String("error", signErr.Error()))
			return status.Error(codes.Internal, "failed to sign access token")
		}
		ua := sanitizeUserAgent(req.GetUserAgent())
		if ua == "" {
			ua = existing.UserAgent
		}
		ip := auditIPFromContext(ctx, nil, "")
		if ip == "" {
			ip = existing.IPAddress
		}
		now := s.now()
		nextExpiresAt, nextExpiresCapAt := cappedRefreshExpiry(now, s.opts.RefreshTTL, existing.ExpiresCapAt)
		if now.After(nextExpiresAt) {
			return status.Error(codes.Unauthenticated, "refresh token expired")
		}
		if _, txErr = q.CreateRefreshToken(ctx, db.CreateRefreshTokenParams{
			ID:           newID,
			UserID:       user.ID,
			FamilyID:     existing.FamilyID,
			TokenHash:    newHash,
			ExpiresAt:    nextExpiresAt,
			ExpiresCapAt: nextExpiresCapAt,
			UserAgent:    ua,
			IPAddress:    ip,
			LastUsedAt:   now,
		}); txErr != nil {
			return txErr
		}
		accessToken = tok
		accessJTI = jti
		return nil
	})
	if err != nil {
		if errors.Is(err, errRefreshTokenConcurrentReplay) {
			if revErr := s.store.RevokeRefreshTokenFamily(ctx, existing.FamilyID); revErr != nil {
				s.log.ErrorContext(ctx, "failed to revoke refresh token family on concurrent replay", slog.String("family_id", existing.FamilyID), slog.String("error", revErr.Error()))
			}
			s.log.WarnContext(ctx, "concurrent refresh token replay detected; family revoked", slog.String("user_id", existing.UserID), slog.String("family_id", existing.FamilyID))
			return nil, status.Error(codes.Unauthenticated, "refresh token reuse detected; session revoked")
		}
		if errors.Is(err, errRefreshTokenAccountInactive) {
			_ = s.store.RevokeRefreshTokenFamily(ctx, existing.FamilyID)
			return nil, status.Error(codes.PermissionDenied, "account is not active")
		}
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		s.log.ErrorContext(ctx, "refresh_token: failed to rotate refresh token", slog.String("user_id", existing.UserID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to rotate refresh token")
	}

	s.bindAccessTokenSession(ctx, accessJTI, existing.UserID, existing.FamilyID)

	return &userv1.RefreshTokenResponse{
		AccessToken:      accessToken,
		RefreshToken:     newPlain,
		ExpiresInSeconds: int64(s.opts.AccessTTL.Seconds()),
	}, nil
}

// cappedRefreshExpiry computes the next refresh token expiry and preserves any
// upper bound inherited from a login-handoff session. Normal login sessions
// carry a nil capAt and keep sliding RefreshTTL rotation.
func cappedRefreshExpiry(now time.Time, ttl time.Duration, capAt *time.Time) (time.Time, *time.Time) {
	nextExpiry := now.Add(ttl)
	if capAt == nil {
		return nextExpiry, nil
	}
	capCopy := capAt.UTC()
	if capCopy.Before(nextExpiry) {
		nextExpiry = capCopy
	}
	return nextExpiry, &capCopy
}

func (s *Server) Logout(ctx context.Context, req *userv1.LogoutRequest) (*userv1.LogoutResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if rawToken := strings.TrimSpace(req.GetRefreshToken()); rawToken != "" {
		tokenHash := hashToken(rawToken)
		existing, lookupErr := s.store.GetRefreshTokenByHash(ctx, tokenHash)
		if lookupErr == nil {
			if !isFullAdminRank(claims) && existing.UserID != claims.UserID() {
				return nil, status.Error(codes.PermissionDenied, "cannot revoke another user's refresh token")
			}
			if revErr := s.store.RevokeRefreshTokenFamily(ctx, existing.FamilyID); revErr != nil {
				s.log.ErrorContext(ctx, "logout: failed to revoke refresh token family", slog.String("user_id", claims.UserID()), slog.String("error", revErr.Error()))
				return nil, status.Error(codes.Internal, "failed to revoke refresh token")
			}
		} else if !isNotFoundErr(lookupErr) {
			s.log.ErrorContext(ctx, "logout: failed to lookup refresh token", slog.String("user_id", claims.UserID()), slog.String("error", lookupErr.Error()))
			return nil, status.Error(codes.Internal, "failed to lookup refresh token")
		}
	}

	if claims.JTI() != "" {
		if s.sec == nil {
			s.log.ErrorContext(ctx, "logout: security store unavailable for JTI revocation", slog.String("user_id", claims.UserID()))
			return nil, status.Error(codes.Unavailable, "token revocation service unavailable")
		}
		ttl := s.opts.AccessTTL
		if claims.ExpiresAt != nil {
			if rem := time.Until(claims.ExpiresAt.Time); rem > 0 {
				ttl = rem
			}
		}
		if revErr := s.sec.RevokeJTI(ctx, claims.JTI(), ttl); revErr != nil {
			s.log.ErrorContext(ctx, "logout: failed to revoke access token jti", slog.String("user_id", claims.UserID()), slog.String("error", revErr.Error()))
			return nil, status.Error(codes.Unavailable, "failed to revoke access token")
		}
	}
	if claims.Service == "" && isValidUUID(claims.UserID()) {
		s.recordActivityBestEffort(ctx, claims.UserID(), ActivityEventLogout, ActivityCategoryAuth, auditIPFromContext(ctx, claims, ""), map[string]any{})
	}

	return &userv1.LogoutResponse{Ok: true}, nil
}

func (s *Server) GetProfile(ctx context.Context, req *userv1.GetProfileRequest) (*userv1.GetProfileResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	targetID := strings.TrimSpace(req.GetUserId())
	if targetID == "" {
		targetID = claims.UserID()
	}
	if targetID != claims.UserID() && claims.Service == "" && !isFullAdminRank(claims) {
		return nil, status.Error(codes.PermissionDenied, "cannot read another user's profile")
	}
	if targetID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id is required")
	}
	if !isValidUUID(targetID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	user, err := s.store.GetUserByID(ctx, targetID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "user not found")
		}
		return nil, status.Error(codes.Internal, "failed to load profile")
	}
	return &userv1.GetProfileResponse{User: toProtoUser(user)}, nil
}

func (s *Server) UpdateProfile(ctx context.Context, req *userv1.UpdateProfileRequest) (*userv1.UpdateProfileResponse, error) {
	targetID, err := s.resolveOwnerUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	if !isValidUUID(targetID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	claims, _ := auth.ClaimsFromContext(ctx)
	rawIP := auditIPFromContext(ctx, claims, "")

	var (
		updated      db.User
		phoneChanged bool
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		existing, txErr := q.GetUserByIDForUpdate(ctx, targetID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "user not found")
			}
			return txErr
		}

		changedFields := make([]string, 0, 3)
		fullName := existing.FullName
		if v := strings.TrimSpace(req.GetFullName()); v != "" {
			if v != existing.FullName {
				changedFields = append(changedFields, "full_name")
			}
			fullName = v
		}
		existingCanon := canonicalizeAccountPhone(existing.Phone)
		phone := existing.Phone
		phoneVerified := existing.PhoneVerified
		if v := strings.TrimSpace(req.GetPhone()); v != "" {
			newPhone := canonicalizeAccountPhone(v)
			if newPhone != existingCanon {
				if uErr := checkVerifiedPhoneAvailableForUser(ctx, q, existing.ID, newPhone); uErr != nil {
					return uErr
				}
				phone = newPhone
				phoneVerified = false
				phoneChanged = true
				changedFields = append(changedFields, "phone")
			} else {
				// Same phone in another format (e.g. "+84..." or spaces/hyphens): treat as unchanged,
				// preserve phone_verified, and persist canonical form.
				phone = newPhone
			}
		}
		avatarURL := existing.AvatarURL
		if req.GetClearAvatarUrl() {
			if existing.AvatarURL != "" {
				changedFields = append(changedFields, "avatar_url")
			}
			avatarURL = ""
		} else if rawAvatar := req.GetAvatarUrl(); rawAvatar != "" && rawAvatar != existing.AvatarURL {
			if hasControlChar(rawAvatar) {
				return status.Error(codes.InvalidArgument, "đường dẫn ảnh đại diện chứa ký tự điều khiển không hợp lệ")
			}
			if v := strings.TrimSpace(rawAvatar); v != "" && v != existing.AvatarURL {
				if vErr := validateAvatarURL(v); vErr != nil {
					return status.Error(codes.InvalidArgument, vErr.Error())
				}
				changedFields = append(changedFields, "avatar_url")
				avatarURL = v
			}
		}

		dateOfBirth := existing.DateOfBirth
		if req.GetClearDateOfBirth() {
			if existing.DateOfBirth != nil {
				changedFields = append(changedFields, "date_of_birth")
			}
			dateOfBirth = nil
		} else if rawDOB := req.GetDateOfBirth(); rawDOB != "" {
			parsedDOB, dobErr := parseAndValidateDateOfBirth(strings.TrimSpace(rawDOB), s.now())
			if dobErr != nil {
				return status.Error(codes.InvalidArgument, dobErr.Error())
			}
			if existing.DateOfBirth == nil || existing.DateOfBirth.UTC().Format(vnDateLayout) != parsedDOB.Format(vnDateLayout) {
				changedFields = append(changedFields, "date_of_birth")
			}
			dateOfBirth = &parsedDOB
		}

		updated, txErr = q.UpdateUserProfile(ctx, db.UpdateUserProfileParams{
			ID:            existing.ID,
			FullName:      fullName,
			Phone:         phone,
			AvatarURL:     avatarURL,
			PhoneVerified: phoneVerified,
			DateOfBirth:   dateOfBirth,
		})
		if txErr != nil {
			if isUniqueViolation(txErr) {
				return status.Error(codes.AlreadyExists, "phone is already in use")
			}
			return txErr
		}

		meta := map[string]any{
			"changed_fields": changedFields,
		}
		if phoneChanged {
			meta["phone_masked"] = maskVNPhone(updated.Phone)
		}
		if claims != nil && claims.UserID() != "" && claims.UserID() != updated.ID {
			meta["actor_id"] = claims.UserID()
			meta["actor_role"] = claims.Role
		}
		return s.recordActivityTx(ctx, q, updated.ID, ActivityEventProfileUpdated, ActivityCategoryProfile, rawIP, meta)
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to update profile")
	}

	if phoneChanged && s.sec != nil {
		if delErr := s.sec.DeletePhoneOTP(ctx, updated.ID); delErr != nil {
			s.log.WarnContext(ctx, "failed to clear pending phone otp after phone change",
				slog.String("user_id", updated.ID),
				slog.String("error", delErr.Error()),
			)
		}
	}

	return &userv1.UpdateProfileResponse{User: toProtoUser(updated)}, nil
}

func (s *Server) ValidateUser(ctx context.Context, req *userv1.ValidateUserRequest) (*userv1.ValidateUserResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for ValidateUser")
	}

	targetID := strings.TrimSpace(req.GetUserId())
	if targetID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id is required")
	}
	if targetID != claims.UserID() && !isFullAdminRank(claims) {
		return nil, status.Error(codes.PermissionDenied, "cannot validate another user")
	}
	if !isValidUUID(targetID) {
		return &userv1.ValidateUserResponse{Valid: false}, nil
	}

	user, err := s.store.GetUserByID(ctx, targetID)
	if err != nil {
		if isNotFoundErr(err) {
			return &userv1.ValidateUserResponse{Valid: false}, nil
		}
		return nil, status.Error(codes.Internal, "failed to validate user")
	}

	return &userv1.ValidateUserResponse{
		Valid:            user.Status == StatusActive,
		Role:             roleToProto(user.Role),
		Status:           statusToProto(user.Status),
		ShopId:           effectiveSellerShopID(user),
		PhoneVerified:    user.PhoneVerified,
		CodRejectedCount: user.CODRejectedCount,
	}, nil
}

func (s *Server) AdminListUsers(ctx context.Context, req *userv1.AdminListUsersRequest) (*userv1.AdminListUsersResponse, error) {
	if _, err := s.requireCapability(ctx, auth.CapUsersRead); err != nil {
		return nil, err
	}

	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	query := strings.TrimSpace(req.GetQuery())
	role := roleFromProto(req.GetRole())
	st := statusFromProto(req.GetStatus())

	users, err := s.store.ListUsers(ctx, db.ListUsersParams{
		Query:      query,
		Role:       role,
		Status:     st,
		PageLimit:  pageSize,
		PageOffset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list users")
	}
	total, err := s.store.CountUsers(ctx, db.CountUsersParams{
		Query:  query,
		Role:   role,
		Status: st,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count users")
	}

	out := make([]*userv1.User, 0, len(users))
	for _, u := range users {
		out = append(out, toProtoUser(u))
	}
	return &userv1.AdminListUsersResponse{
		Users: out,
		Total: total,
	}, nil
}

const maxListStaffByCapabilityLimit int32 = 200

// ListStaffByCapability returns active staff user IDs whose role grants the requested capability.
// Strictly restricted to notification-service internal tokens (enforced by both interceptor allowlist and handler).
func (s *Server) ListStaffByCapability(ctx context.Context, req *userv1.ListStaffByCapabilityRequest) (*userv1.ListStaffByCapabilityResponse, error) {
	claims, err := requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "notification-service" {
		return nil, status.Error(codes.PermissionDenied, "only notification-service token is allowed")
	}

	capability := strings.TrimSpace(req.GetCapability())
	if capability == "" {
		return nil, status.Error(codes.InvalidArgument, "capability is required")
	}
	roles := auth.CapabilityRoles(capability)
	if len(roles) == 0 {
		return nil, status.Error(codes.InvalidArgument, "unknown capability")
	}

	userIDs, err := s.store.ListActiveUserIDsByRoles(ctx, db.ListActiveUserIDsByRolesParams{
		Roles:   roles,
		MaxRows: maxListStaffByCapabilityLimit,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list staff by capability")
	}
	return &userv1.ListStaffByCapabilityResponse{
		UserIds: userIDs,
	}, nil
}

func (s *Server) AdminUpdateUserStatus(ctx context.Context, req *userv1.AdminUpdateUserStatusRequest) (*userv1.AdminUpdateUserStatusResponse, error) {
	claims, err := s.requireCapability(ctx, auth.CapUsersStatusWrite)
	if err != nil {
		return nil, err
	}

	targetID := strings.TrimSpace(req.GetTargetUserId())
	newStatus := statusFromProto(req.GetStatus())
	if targetID == "" || (newStatus != StatusActive && newStatus != StatusLocked) {
		return nil, status.Error(codes.InvalidArgument, "target_user_id and valid status (ACTIVE or LOCKED) are required")
	}
	if !isValidUUID(targetID) {
		return nil, status.Error(codes.NotFound, "target user not found")
	}

	actorID := claims.UserID()
	if actorID == targetID && newStatus == StatusLocked {
		return nil, status.Error(codes.FailedPrecondition, "admin cannot lock own account")
	}

	reason := strings.TrimSpace(req.GetReason())
	lockReason := ""
	if newStatus == StatusLocked {
		lockReason = reason
	}
	rawIP := auditIPFromContext(ctx, claims, "")

	var updated db.User
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		target, txErr := q.GetUserByIDForUpdate(ctx, targetID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "target user not found")
			}
			return txErr
		}
		// F10: self-lock is already blocked above with FailedPrecondition, and strict
		// RoleRank(actor) > RoleRank(target) blocks locking any super_admin (protecting the last super_admin).
		if !auth.CanActOnTargetRole(claims.Role, target.Role) {
			return status.Error(codes.PermissionDenied, "cannot modify an account with equal or higher role")
		}

		updated, txErr = q.UpdateUserStatus(ctx, db.UpdateUserStatusParams{
			ID:         target.ID,
			Status:     newStatus,
			LockReason: lockReason,
		})
		if txErr != nil {
			return txErr
		}
		if newStatus == StatusLocked {
			if txErr = q.RevokeAllUserRefreshTokens(ctx, target.ID); txErr != nil {
				return txErr
			}
		}
		if _, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    actorID,
			ActorRole:  claims.Role,
			Action:     "admin.user.update_status",
			TargetType: "user",
			TargetID:   target.ID,
			BeforeJSON: marshalAuditJSON(auditUserSnapshot(target)),
			AfterJSON:  marshalAuditJSON(auditUserSnapshot(updated)),
			Reason:     reason,
			IPAddress:  rawIP,
		}); txErr != nil {
			return txErr
		}
		if txErr = s.recordActivityTx(ctx, q, target.ID, ActivityEventStatusChanged, ActivityCategoryStatus, rawIP, map[string]any{
			"from_status": target.Status,
			"to_status":   updated.Status,
			"actor_id":    actorID,
			"actor_role":  claims.Role,
			"reason":      reason,
		}); txErr != nil {
			return txErr
		}
		if newStatus == StatusLocked && s.sec != nil {
			if rErr := s.sec.SetRevokedBefore(ctx, target.ID, s.now().Unix(), s.revokedBeforeTTL()); rErr != nil {
				s.log.ErrorContext(ctx, "failed to set revoked_before on user lock", slog.String("user_id", target.ID), slog.String("error", rErr.Error()))
				return status.Error(codes.Unavailable, "failed to revoke active sessions")
			}
			_ = s.sec.DeleteEmailOTP(ctx, target.ID)
		}
		return nil
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to update user status")
	}

	return &userv1.AdminUpdateUserStatusResponse{User: toProtoUser(updated)}, nil
}

func (s *Server) AdminUpdateUserRole(ctx context.Context, req *userv1.AdminUpdateUserRoleRequest) (*userv1.AdminUpdateUserRoleResponse, error) {
	updated, err := s.UpdateUserRole(ctx, UpdateUserRoleInput{
		TargetUserID: req.GetTargetUserId(),
		Role:         roleFromProto(req.GetRole()),
		Reason:       req.GetReason(),
	})
	if err != nil {
		return nil, err
	}
	return &userv1.AdminUpdateUserRoleResponse{User: toProtoUser(updated)}, nil
}

func (s *Server) RegisterShop(ctx context.Context, req *userv1.RegisterShopRequest) (*userv1.RegisterShopResponse, error) {
	ownerID, err := s.resolveOwnerUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	if !isValidUUID(ownerID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	shopName := strings.TrimSpace(req.GetName())
	if shopName == "" {
		return nil, status.Error(codes.InvalidArgument, "shop name is required")
	}

	pickupAddressID := strings.TrimSpace(req.GetPickupAddressId())
	if pickupAddressID == "" {
		return nil, status.Error(codes.InvalidArgument, "pickup_address_id is required")
	}
	if !isValidUUID(pickupAddressID) {
		return nil, status.Error(codes.InvalidArgument, "invalid pickup_address_id")
	}

	contactPhone := normalizeVNPhone(req.GetContactPhone())
	if !isValidVNPhone(contactPhone) {
		return nil, status.Error(codes.InvalidArgument, "valid Vietnamese contact_phone is required")
	}

	businessLicenseDoc := strings.TrimSpace(req.GetBusinessLicenseDoc())
	kycDocKeys, err := validateAndNormalizeKYCDocKeys(ownerID, req.GetKycDocKeys())
	if err != nil {
		return nil, err
	}
	if businessLicenseDoc == "" && len(kycDocKeys) == 0 {
		return nil, status.Error(codes.InvalidArgument, "business_license_doc or kyc_doc_keys is required")
	}

	rawSlug := strings.TrimSpace(req.GetSlug())
	var explicitSlug string
	if rawSlug != "" {
		explicitSlug = normalizeShopSlug(rawSlug)
		if explicitSlug == "" {
			return nil, status.Error(codes.InvalidArgument, "shop slug must contain letters or digits")
		}
	}

	// Verified by resolveOwnerUserID. The caller can be an admin who acts for ownerID.
	claims, _ := auth.ClaimsFromContext(ctx)

	// Strict lock order: owner -> addresses (FOR SHARE) -> shops (INSERT / UPDATE) -> sites -> hosts -> domains, matching
	// UpdateShopPickupAddress and SaveSiteDraft, and serializing against DeleteAddress (addresses FOR UPDATE)
	// with zero possibility of deadlock.
	var saved db.Shop
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		// One lock for each owner, so two forms at the same moment cannot create two shops. No host name has a colon.
		if txErr := q.LockDomainHost(ctx, "shop-owner:"+ownerID); txErr != nil {
			return txErr
		}
		addr, txErr := q.GetAddressByIDForShare(ctx, pickupAddressID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.InvalidArgument, "pickup address not found")
			}
			return txErr
		}
		if addr.UserID != ownerID {
			return status.Error(codes.PermissionDenied, "pickup address does not belong to user")
		}
		if strings.TrimSpace(addr.ProvinceCode) == "" || strings.TrimSpace(addr.WardCode) == "" {
			return status.Error(codes.InvalidArgument, "pickup address must have province and ward")
		}

		var existingShop *db.Shop
		if existing, txErr := q.GetShopByOwnerID(ctx, ownerID); txErr == nil {
			isResubmittable := existing.Status == ShopStatusRejected ||
				(existing.Status == ShopStatusPending && strings.TrimSpace(existing.RejectionReason) != "")
			if !isResubmittable {
				if existing.Status == ShopStatusSuspended {
					return status.Error(codes.FailedPrecondition, "shop is suspended")
				}
				return status.Error(codes.AlreadyExists, "user already has a pending or active shop")
			}
			existingCopy := existing
			existingShop = &existingCopy
		} else if !isNotFoundErr(txErr) {
			return txErr
		}

		if other, txErr := q.GetShopByName(ctx, shopName); txErr == nil {
			if existingShop == nil || other.ID != existingShop.ID {
				return status.Error(codes.AlreadyExists, "shop name is already taken")
			}
		} else if !isNotFoundErr(txErr) {
			return txErr
		}

		shopID := uuid.NewString()
		if existingShop != nil {
			shopID = existingShop.ID
		}
		var shopSlug string
		if explicitSlug != "" {
			shopSlug = explicitSlug
			if other, txErr := q.GetShopBySlug(ctx, shopSlug); txErr == nil {
				if existingShop == nil || other.ID != existingShop.ID {
					return status.Error(codes.AlreadyExists, "shop slug is already taken")
				}
			} else if !isNotFoundErr(txErr) {
				return txErr
			}
		} else {
			base := slugifyShop(shopName, "shop-"+shopID[:8])
			shopSlug = base
			if other, txErr := q.GetShopBySlug(ctx, shopSlug); txErr == nil {
				if existingShop == nil || other.ID != existingShop.ID {
					shopSlug = base + "-" + shopID[:8]
				}
			} else if !isNotFoundErr(txErr) {
				return txErr
			}
		}

		if existingShop != nil {
			saved, txErr = q.ResubmitShop(ctx, db.ResubmitShopParams{
				ID:                 existingShop.ID,
				Name:               shopName,
				Slug:               shopSlug,
				Description:        strings.TrimSpace(req.GetDescription()),
				PickupAddressID:    pickupAddressID,
				ContactPhone:       contactPhone,
				BusinessLicenseDoc: businessLicenseDoc,
			})
			if isNotFoundErr(txErr) {
				return status.Error(codes.FailedPrecondition, "shop is no longer eligible for resubmission")
			}
		} else {
			saved, txErr = q.CreateShop(ctx, db.CreateShopParams{
				ID:                 shopID,
				OwnerUserID:        ownerID,
				Name:               shopName,
				Slug:               shopSlug,
				Description:        strings.TrimSpace(req.GetDescription()),
				PickupAddressID:    pickupAddressID,
				ContactPhone:       contactPhone,
				BusinessLicenseDoc: businessLicenseDoc,
				Status:             ShopStatusPending,
			})
		}
		if txErr != nil {
			if isUniqueViolation(txErr) {
				return status.Error(codes.AlreadyExists, "shop name or slug is already taken")
			}
			return txErr
		}
		saved, txErr = q.UpdateShopKYCDocKeys(ctx, db.UpdateShopKYCDocKeysParams{
			ID:         saved.ID,
			KycDocKeys: kycDocKeys,
		})
		if txErr != nil {
			return txErr
		}

		if req.GetSiteConfigJson() == "" {
			return nil
		}
		// The shop id is known only here. A refused config rolls the shop back.
		cfg, configJSON, cfgErr := site.ValidateAndCanonicalizeConfigV2ForShop([]byte(req.GetSiteConfigJson()), saved.ID)
		if cfgErr != nil {
			return status.Error(codes.InvalidArgument, "INVALID_SITE_CONFIG: "+strings.TrimPrefix(cfgErr.Error(), "INVALID_SITE_CONFIG: "))
		}
		tmpl, txErr := loadActiveTemplate(ctx, q, cfg.TemplateID)
		if status.Code(txErr) == codes.NotFound {
			return status.Error(codes.InvalidArgument, "INVALID_SITE_CONFIG: template_id is not an active platform template")
		}
		if txErr != nil {
			return txErr
		}
		existingSite, txErr := q.GetSiteByShopIDForUpdate(ctx, saved.ID)
		if txErr != nil && !isNotFoundErr(txErr) {
			return txErr
		}
		_, txErr = s.saveTemplateDraftTx(ctx, q, claims, saved, existingSite, "", tmpl.ID, configJSON)
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		// A taken shop name or slug is reported inside the transaction, so this is the site's subdomain.
		if isUniqueViolation(err) {
			return nil, status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: subdomain is already in use")
		}
		s.log.ErrorContext(ctx, "register_shop: failed to register shop", slog.String("owner_user_id", ownerID), slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to register shop")
	}

	return &userv1.RegisterShopResponse{Shop: toProtoShop(saved)}, nil
}

// UpdateShopPickupAddress updates an ACTIVE shop's pickup_address_id to an address owned by the shop owner (UC-SHIP06).
func (s *Server) UpdateShopPickupAddress(ctx context.Context, req *userv1.UpdateShopPickupAddressRequest) (*userv1.UpdateShopPickupAddressResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for seller pickup address endpoint")
	}
	shopID := strings.TrimSpace(claims.ShopID)
	if !auth.HasRole(claims, RoleSeller) || shopID == "" {
		return nil, status.Error(codes.PermissionDenied, "seller role with active shop required")
	}
	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, "shop not found")
	}

	addressID := strings.TrimSpace(req.GetAddressId())
	if addressID == "" {
		return nil, status.Error(codes.InvalidArgument, "address_id is required")
	}
	if !isValidUUID(addressID) {
		return nil, status.Error(codes.InvalidArgument, "invalid address_id")
	}

	now := s.now()
	var updated db.Shop
	// Strict lock order: addresses (FOR SHARE) -> shops (FOR UPDATE), matching RegisterShop and
	// serializing against DeleteAddress (addresses FOR UPDATE) without any deadlock cycle.
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		addr, txErr := q.GetAddressByIDForShare(ctx, addressID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "pickup address not found")
			}
			return txErr
		}
		if addr.UserID != claims.UserID() {
			return status.Error(codes.PermissionDenied, "pickup address does not belong to shop owner")
		}
		if strings.TrimSpace(addr.ProvinceCode) == "" || strings.TrimSpace(addr.WardCode) == "" {
			return status.Error(codes.InvalidArgument, "pickup address must have province and ward")
		}

		shop, txErr := q.GetShopByIDForUpdate(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "shop not found")
			}
			return txErr
		}
		if shop.OwnerUserID != claims.UserID() {
			return status.Error(codes.PermissionDenied, "caller is not the owner of this shop")
		}
		if shop.Status != ShopStatusActive {
			return status.Error(codes.FailedPrecondition, "only ACTIVE shops can update pickup address")
		}
		if addr.UserID != shop.OwnerUserID {
			return status.Error(codes.PermissionDenied, "pickup address does not belong to shop owner")
		}

		updated, txErr = q.UpdateShopPickupAddress(ctx, db.UpdateShopPickupAddressParams{
			ID:              shop.ID,
			PickupAddressID: addr.ID,
			UpdatedAt:       now,
		})
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.FailedPrecondition, "only ACTIVE shops can update pickup address")
			}
			return txErr
		}

		_, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    claims.UserID(),
			ActorRole:  claims.Role,
			Action:     "seller.shop.pickup_address.update",
			TargetType: "shop",
			TargetID:   updated.ID,
			BeforeJSON: marshalAuditJSON(map[string]any{
				"shop_id":           shop.ID,
				"pickup_address_id": shop.PickupAddressID,
			}),
			AfterJSON: marshalAuditJSON(map[string]any{
				"shop_id":           updated.ID,
				"pickup_address_id": updated.PickupAddressID,
			}),
			Reason:    "",
			IPAddress: auditIPFromContext(ctx, claims, ""),
		})
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to update shop pickup address")
	}

	return &userv1.UpdateShopPickupAddressResponse{Shop: toProtoShop(updated)}, nil
}

func (s *Server) loadShopByRequest(ctx context.Context, shopID, slug, ownerID string) (db.Shop, error) {
	if shopID == "" && slug == "" && ownerID == "" {
		return db.Shop{}, status.Error(codes.InvalidArgument, "shop_id, slug, or owner_user_id is required")
	}

	var (
		shop db.Shop
		err  error
	)
	switch {
	case shopID != "":
		if !isValidUUID(shopID) {
			return db.Shop{}, status.Error(codes.NotFound, "shop not found")
		}
		shop, err = s.store.GetShopByID(ctx, shopID)
	case slug != "":
		shop, err = s.store.GetShopBySlug(ctx, slug)
	default:
		if !isValidUUID(ownerID) {
			return db.Shop{}, status.Error(codes.NotFound, "shop not found")
		}
		shop, err = s.store.GetShopByOwnerID(ctx, ownerID)
	}
	if err != nil {
		if isNotFoundErr(err) {
			return db.Shop{}, status.Error(codes.NotFound, "shop not found")
		}
		return db.Shop{}, status.Error(codes.Internal, "failed to load shop")
	}
	return shop, nil
}

func (s *Server) GetShop(ctx context.Context, req *userv1.GetShopRequest) (*userv1.GetShopResponse, error) {
	shopID := strings.TrimSpace(req.GetShopId())
	slug := strings.ToLower(strings.TrimSpace(req.GetSlug()))
	ownerID := strings.TrimSpace(req.GetOwnerUserId())
	if shopID == "" && slug == "" && ownerID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id, slug, or owner_user_id is required")
	}

	var claims *auth.Claims
	if rawClaims, ok := auth.ClaimsFromContext(ctx); ok && rawClaims != nil {
		if rawClaims.Service != "" {
			return nil, status.Error(codes.PermissionDenied, "service identity not allowed for this RPC")
		}
		verified, err := s.requireAuthClaims(ctx)
		if err != nil {
			return nil, err
		}
		claims = verified
	}

	isAdmin := auth.HasCapability(claims, auth.CapShopsRead)

	// Lookup by owner_user_id is restricted to the shop owner themselves or staff with shops.read.
	if shopID == "" && slug == "" && ownerID != "" {
		if claims == nil {
			return nil, status.Error(codes.Unauthenticated, "authentication required")
		}
		if claims.UserID() != ownerID && !isAdmin {
			return nil, status.Error(codes.PermissionDenied, "cannot look up another user's shop by owner_user_id")
		}
	}

	shop, err := s.loadShopByRequest(ctx, shopID, slug, ownerID)
	if err != nil {
		return nil, err
	}

	isOwner := claims != nil && claims.UserID() != "" && claims.UserID() == shop.OwnerUserID
	if !isOwner && !isAdmin && shop.Status != ShopStatusActive {
		return nil, status.Error(codes.NotFound, "shop not found")
	}

	followerCount, err := s.store.CountShopFollowers(ctx, shop.ID)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count shop followers")
	}

	var protoShop *userv1.Shop
	if isOwner || isAdmin {
		protoShop = toProtoShopAt(shop, s.now())
	} else {
		protoShop = toPublicProtoShopAt(shop, s.now())
	}
	protoShop.FollowerCount = followerCount
	return &userv1.GetShopResponse{Shop: protoShop}, nil
}

func (s *Server) GetShopInternal(ctx context.Context, req *userv1.GetShopInternalRequest) (*userv1.GetShopInternalResponse, error) {
	claims, err := requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service == "" {
		return nil, status.Error(codes.PermissionDenied, "service token required")
	}

	shop, err := s.loadShopByRequest(
		ctx,
		strings.TrimSpace(req.GetShopId()),
		strings.ToLower(strings.TrimSpace(req.GetSlug())),
		strings.TrimSpace(req.GetOwnerUserId()),
	)
	if err != nil {
		return nil, err
	}
	return &userv1.GetShopInternalResponse{Shop: toProtoShopAt(shop, s.now())}, nil
}

func (s *Server) ListPublicShops(ctx context.Context, req *userv1.ListPublicShopsRequest) (*userv1.ListPublicShopsResponse, error) {
	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}

	shops, err := s.store.ListShops(ctx, db.ListShopsParams{
		Status:     ShopStatusActive,
		PageLimit:  pageSize,
		PageOffset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list public shops")
	}
	total, err := s.store.CountShops(ctx, ShopStatusActive)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count public shops")
	}

	now := s.now()
	out := make([]*userv1.Shop, 0, len(shops))
	for _, sh := range shops {
		out = append(out, toPublicProtoShopAt(sh, now))
	}
	return &userv1.ListPublicShopsResponse{
		Shops: out,
		Total: total,
	}, nil
}

func (s *Server) AdminListShops(ctx context.Context, req *userv1.AdminListShopsRequest) (*userv1.AdminListShopsResponse, error) {
	if _, err := s.requireCapability(ctx, auth.CapShopsRead); err != nil {
		return nil, err
	}

	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	st := shopStatusFromProto(req.GetStatus())
	pendingOnly := req.GetBankReviewPendingOnly()
	keyword := strings.TrimSpace(req.GetKeyword())
	if utf8.RuneCountInString(keyword) > 100 {
		return nil, status.Error(codes.InvalidArgument, "keyword must be at most 100 characters")
	}
	var keywordID *string
	if parsed, pErr := uuid.Parse(keyword); pErr == nil {
		canonical := parsed.String()
		keywordID = &canonical
	}
	sortBy := strings.TrimSpace(req.GetSort())
	switch sortBy {
	case "", "newest":
		sortBy = "newest"
	case "pending_first", "name":
	default:
		return nil, status.Error(codes.InvalidArgument, "sort must be one of: newest, pending_first, name")
	}

	shops, err := s.store.AdminListShops(ctx, db.AdminListShopsParams{
		Status:                st,
		BankReviewPendingOnly: pendingOnly,
		Keyword:               keyword,
		KeywordID:             keywordID,
		SortBy:                sortBy,
		PageLimit:             pageSize,
		PageOffset:            (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list shops")
	}
	total, err := s.store.AdminCountShops(ctx, db.AdminCountShopsParams{
		Status:                st,
		BankReviewPendingOnly: pendingOnly,
		Keyword:               keyword,
		KeywordID:             keywordID,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count shops")
	}

	now := s.now()
	out := make([]*userv1.Shop, 0, len(shops))
	for _, sh := range shops {
		out = append(out, toAdminProtoShopAt(shopFromAdminListRow(sh), sh.BankReviewPending, now))
	}
	return &userv1.AdminListShopsResponse{
		Shops: out,
		Total: total,
	}, nil
}

func (s *Server) AdminReviewShop(ctx context.Context, req *userv1.AdminReviewShopRequest) (*userv1.AdminReviewShopResponse, error) {
	claims, err := s.requireCapability(ctx, auth.CapShopsReview)
	if err != nil {
		return nil, err
	}

	shopID := strings.TrimSpace(req.GetShopId())
	if shopID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id is required")
	}
	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, "shop not found")
	}

	var (
		newStatus    string
		decisionName string
		reason       = strings.TrimSpace(req.GetReason())
	)
	switch req.GetDecision() {
	case userv1.ReviewDecision_REVIEW_DECISION_APPROVE:
		newStatus = ShopStatusActive
		decisionName = "APPROVE"
		reason = ""
	case userv1.ReviewDecision_REVIEW_DECISION_REJECT:
		if reason == "" {
			return nil, status.Error(codes.InvalidArgument, "reason is required when rejecting a shop")
		}
		newStatus = ShopStatusRejected
		decisionName = "REJECT"
	case userv1.ReviewDecision_REVIEW_DECISION_REQUEST_INFO:
		if reason == "" {
			return nil, status.Error(codes.InvalidArgument, "reason is required when requesting additional info")
		}
		newStatus = ShopStatusPending
		decisionName = "REQUEST_INFO"
	default:
		return nil, status.Error(codes.InvalidArgument, "valid review decision is required")
	}

	existing, err := s.store.GetShopByID(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "shop not found")
		}
		return nil, status.Error(codes.Internal, "failed to load shop")
	}
	if existing.Status != ShopStatusPending {
		return nil, status.Error(codes.FailedPrecondition, "only PENDING shops can be reviewed")
	}

	expectedOwnerName := strings.TrimSpace(req.GetExpectedOwnerName())
	traceID, traceparent := outboxTraceFromContext(ctx)

	var (
		updated           db.Shop
		bankReviewPending bool
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		var (
			txErr             error
			verifiedOwnerName string
		)
		lockedShop, sErr := q.GetShopByIDForUpdate(ctx, existing.ID)
		if sErr != nil {
			if isNotFoundErr(sErr) {
				return status.Error(codes.NotFound, "shop not found")
			}
			return sErr
		}
		if lockedShop.Status != ShopStatusPending {
			return status.Error(codes.FailedPrecondition, "only PENDING shops can be reviewed")
		}
		existing = lockedShop
		if req.GetDecision() == userv1.ReviewDecision_REVIEW_DECISION_APPROVE {
			owner, uErr := q.GetUserByIDForUpdate(ctx, existing.OwnerUserID)
			if uErr != nil {
				if isNotFoundErr(uErr) {
					return status.Error(codes.NotFound, "shop owner not found")
				}
				return uErr
			}
			if owner.Status != StatusActive {
				return status.Error(codes.FailedPrecondition, "cannot approve shop owned by an inactive or locked user")
			}
			verifiedOwnerName = strings.TrimSpace(owner.FullName)
			if expectedOwnerName != "" && verifiedOwnerName != expectedOwnerName {
				return status.Error(codes.FailedPrecondition, "OWNER_NAME_CHANGED: shop owner full_name has changed since review started")
			}
		}
		updated, txErr = q.UpdateShopReview(ctx, db.UpdateShopReviewParams{
			ID:                existing.ID,
			Status:            newStatus,
			RejectionReason:   reason,
			VerifiedOwnerName: verifiedOwnerName,
		})
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.FailedPrecondition, "only PENDING shops can be reviewed")
			}
			return txErr
		}
		if req.GetDecision() == userv1.ReviewDecision_REVIEW_DECISION_APPROVE {
			sid := updated.ID
			if _, txErr = q.GrantUserSellerShop(ctx, db.GrantUserSellerShopParams{
				ID:     updated.OwnerUserID,
				ShopID: &sid,
			}); txErr != nil {
				return txErr
			}
		}
		bankReviewPending, txErr = q.ExistsPendingBankReviewByShopID(ctx, updated.ID)
		if txErr != nil {
			return txErr
		}
		payloadBytes, mErr := json.Marshal(events.ShopReviewedPayload{
			ShopID:      updated.ID,
			OwnerUserID: updated.OwnerUserID,
			ShopName:    updated.Name,
			Decision:    decisionName,
			Reason:      strings.TrimSpace(req.GetReason()),
		})
		if mErr != nil {
			return fmt.Errorf("marshal shop reviewed payload: %w", mErr)
		}
		if txErr = q.InsertOutboxEvent(ctx, db.InsertOutboxEventParams{
			ID:          uuid.NewString(),
			AggregateID: updated.ID,
			EventType:   events.SubjectShopReviewed,
			TraceID:     traceID,
			Traceparent: traceparent,
			PayloadJSON: payloadBytes,
		}); txErr != nil {
			return txErr
		}
		_, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    claims.UserID(),
			ActorRole:  claims.Role,
			Action:     "admin.shop.review",
			TargetType: "shop",
			TargetID:   updated.ID,
			BeforeJSON: marshalAuditJSON(auditShopSnapshot(existing)),
			AfterJSON:  marshalAuditJSON(auditShopSnapshot(updated)),
			Reason:     strings.TrimSpace(req.GetReason()),
			IPAddress:  auditIPFromContext(ctx, claims, ""),
		})
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to review shop")
	}

	s.notifyOutbox()

	return &userv1.AdminReviewShopResponse{Shop: toAdminProtoShop(updated, bankReviewPending)}, nil
}

func (s *Server) validateProvinceWard(ctx context.Context, provinceCode, wardCode, provinceName, wardName string) (string, string, error) {
	if s.shipping == nil {
		return provinceName, wardName, nil
	}

	callListProvinces := func() (*shippingv1.ListProvincesResponse, error) {
		var lastErr error
		backoff := 50 * time.Millisecond
		for attempt := 0; attempt < 2; attempt++ {
			callCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			resp, err := s.shipping.ListProvinces(callCtx, &shippingv1.ListProvincesRequest{Query: provinceCode})
			cancel()
			if err == nil {
				return resp, nil
			}
			lastErr = err
			code := status.Code(err)
			if code != codes.Unavailable && code != codes.DeadlineExceeded {
				return nil, err
			}
			if attempt == 0 {
				select {
				case <-ctx.Done():
					return nil, ctx.Err()
				case <-time.After(backoff):
				}
			}
		}
		return nil, lastErr
	}

	provResp, err := callListProvinces()
	if err != nil {
		s.log.WarnContext(ctx, "shipping ListProvinces failed", slog.String("error", err.Error()))
		return "", "", status.Error(codes.Unavailable, "failed to validate province_code with shipping service")
	}
	var matchedProv *shippingv1.Province
	for _, p := range provResp.GetProvinces() {
		if p.GetCode() == provinceCode {
			matchedProv = p
			break
		}
	}
	if matchedProv == nil {
		return "", "", status.Error(codes.InvalidArgument, "invalid province_code")
	}

	callListWards := func() (*shippingv1.ListWardsResponse, error) {
		var lastErr error
		backoff := 50 * time.Millisecond
		for attempt := 0; attempt < 2; attempt++ {
			callCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			resp, err := s.shipping.ListWards(callCtx, &shippingv1.ListWardsRequest{
				ProvinceCode: provinceCode,
				Query:        wardCode,
			})
			cancel()
			if err == nil {
				return resp, nil
			}
			lastErr = err
			code := status.Code(err)
			if code != codes.Unavailable && code != codes.DeadlineExceeded {
				return nil, err
			}
			if attempt == 0 {
				select {
				case <-ctx.Done():
					return nil, ctx.Err()
				case <-time.After(backoff):
				}
			}
		}
		return nil, lastErr
	}

	wardResp, err := callListWards()
	if err != nil {
		s.log.WarnContext(ctx, "shipping ListWards failed", slog.String("error", err.Error()))
		return "", "", status.Error(codes.Unavailable, "failed to validate ward_code with shipping service")
	}
	var matchedWard *shippingv1.Ward
	for _, w := range wardResp.GetWards() {
		if w.GetCode() == wardCode && w.GetProvinceCode() == provinceCode {
			matchedWard = w
			break
		}
	}
	if matchedWard == nil {
		return "", "", status.Error(codes.InvalidArgument, "invalid ward_code for province")
	}

	if provinceName == "" {
		provinceName = matchedProv.GetName()
	}
	if wardName == "" {
		wardName = matchedWard.GetName()
	}
	return provinceName, wardName, nil
}

func (s *Server) CreateAddress(ctx context.Context, req *userv1.CreateAddressRequest) (*userv1.CreateAddressResponse, error) {
	ownerID, err := s.resolveOwnerUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	if !isValidUUID(ownerID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	recipientName := strings.TrimSpace(req.GetRecipientName())
	recipientPhone := normalizeVNPhone(req.GetRecipientPhone())
	provinceCode := strings.TrimSpace(req.GetProvinceCode())
	wardCode := strings.TrimSpace(req.GetWardCode())
	streetAddress := strings.TrimSpace(req.GetStreetAddress())

	if recipientName == "" || recipientPhone == "" || provinceCode == "" || wardCode == "" || streetAddress == "" {
		return nil, status.Error(codes.InvalidArgument, "recipient_name, recipient_phone, province_code, ward_code, and street_address are required")
	}
	if !isValidVNPhone(recipientPhone) {
		return nil, status.Error(codes.InvalidArgument, "valid Vietnamese recipient_phone is required")
	}

	provinceName, wardName, err := s.validateProvinceWard(
		ctx,
		provinceCode,
		wardCode,
		strings.TrimSpace(req.GetProvinceName()),
		strings.TrimSpace(req.GetWardName()),
	)
	if err != nil {
		return nil, err
	}

	var created db.Address
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		if req.GetIsDefault() {
			if txErr := q.ClearUserDefaultAddresses(ctx, ownerID); txErr != nil {
				return txErr
			}
		}
		var txErr error
		created, txErr = q.CreateAddress(ctx, db.CreateAddressParams{
			ID:                 uuid.NewString(),
			UserID:             ownerID,
			RecipientName:      recipientName,
			RecipientPhone:     recipientPhone,
			ProvinceCode:       provinceCode,
			ProvinceName:       provinceName,
			WardCode:           wardCode,
			WardName:           wardName,
			StreetAddress:      streetAddress,
			LegacyProvinceCode: strings.TrimSpace(req.GetLegacyProvince()),
			LegacyDistrictCode: strings.TrimSpace(req.GetLegacyDistrict()),
			LegacyWardCode:     strings.TrimSpace(req.GetLegacyWard()),
			IsDefault:          req.GetIsDefault(),
		})
		return txErr
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to create address")
	}

	return &userv1.CreateAddressResponse{Address: toProtoAddress(created)}, nil
}

func (s *Server) ListAddresses(ctx context.Context, req *userv1.ListAddressesRequest) (*userv1.ListAddressesResponse, error) {
	ownerID, err := s.resolveOwnerUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	if !isValidUUID(ownerID) {
		return &userv1.ListAddressesResponse{Addresses: []*userv1.Address{}}, nil
	}

	addrs, err := s.store.ListAddressesByUserID(ctx, ownerID)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list addresses")
	}
	out := make([]*userv1.Address, 0, len(addrs))
	for _, a := range addrs {
		out = append(out, toProtoAddress(a))
	}
	return &userv1.ListAddressesResponse{Addresses: out}, nil
}

func (s *Server) GetAddress(ctx context.Context, req *userv1.GetAddressRequest) (*userv1.GetAddressResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	addressID := strings.TrimSpace(req.GetAddressId())
	if addressID == "" {
		return nil, status.Error(codes.InvalidArgument, "address_id is required")
	}
	if !isValidUUID(addressID) {
		return nil, status.Error(codes.NotFound, "address not found")
	}

	addr, err := s.store.GetAddressByID(ctx, addressID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "address not found")
		}
		return nil, status.Error(codes.Internal, "failed to load address")
	}

	if claims.Service == "" {
		if !isFullAdminRank(claims) && addr.UserID != claims.UserID() {
			return nil, status.Error(codes.PermissionDenied, "cannot access another user's address")
		}
	} else if reqUserID := strings.TrimSpace(req.GetUserId()); reqUserID != "" && addr.UserID != reqUserID {
		return nil, status.Error(codes.PermissionDenied, "address does not belong to user")
	}

	return &userv1.GetAddressResponse{Address: toProtoAddress(addr)}, nil
}

func (s *Server) UpdateAddress(ctx context.Context, req *userv1.UpdateAddressRequest) (*userv1.UpdateAddressResponse, error) {
	ownerID, err := s.resolveOwnerUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}

	addressID := strings.TrimSpace(req.GetAddressId())
	if addressID == "" {
		return nil, status.Error(codes.InvalidArgument, "address_id is required")
	}
	if !isValidUUID(addressID) {
		return nil, status.Error(codes.NotFound, "address not found")
	}

	existing, err := s.store.GetAddressByID(ctx, addressID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "address not found")
		}
		return nil, status.Error(codes.Internal, "failed to load address")
	}

	claims, _ := auth.ClaimsFromContext(ctx)
	if existing.UserID != ownerID && !isFullAdminRank(claims) {
		return nil, status.Error(codes.PermissionDenied, "cannot modify another user's address")
	}

	recipientName := existing.RecipientName
	if v := strings.TrimSpace(req.GetRecipientName()); v != "" {
		recipientName = v
	}
	recipientPhone := existing.RecipientPhone
	if v := strings.TrimSpace(req.GetRecipientPhone()); v != "" {
		norm := normalizeVNPhone(v)
		if !isValidVNPhone(norm) {
			return nil, status.Error(codes.InvalidArgument, "valid Vietnamese recipient_phone is required")
		}
		recipientPhone = norm
	}
	provinceCode := existing.ProvinceCode
	reqProvinceCode := strings.TrimSpace(req.GetProvinceCode())
	if reqProvinceCode != "" {
		provinceCode = reqProvinceCode
	}
	provinceName := existing.ProvinceName
	if v := strings.TrimSpace(req.GetProvinceName()); v != "" {
		provinceName = v
	} else if reqProvinceCode != "" && reqProvinceCode != existing.ProvinceCode {
		provinceName = ""
	}
	wardCode := existing.WardCode
	reqWardCode := strings.TrimSpace(req.GetWardCode())
	if reqWardCode != "" {
		wardCode = reqWardCode
	}
	wardName := existing.WardName
	if v := strings.TrimSpace(req.GetWardName()); v != "" {
		wardName = v
	} else if reqWardCode != "" && reqWardCode != existing.WardCode {
		wardName = ""
	}
	if reqProvinceCode != "" || reqWardCode != "" {
		provinceName, wardName, err = s.validateProvinceWard(ctx, provinceCode, wardCode, provinceName, wardName)
		if err != nil {
			return nil, err
		}
	}
	streetAddress := existing.StreetAddress
	if v := strings.TrimSpace(req.GetStreetAddress()); v != "" {
		streetAddress = v
	}

	// ponytail: UpdateAddressRequest.is_default is a non-optional proto3 bool, so omitted vs explicit false
	// cannot be distinguished. Keep existing.IsDefault when false; promote when true (upgrade path: optional bool in proto).
	isDefault := existing.IsDefault
	if req.GetIsDefault() {
		isDefault = true
	}

	reqLegacyProvince := strings.TrimSpace(req.GetLegacyProvinceCode())
	reqLegacyDistrict := strings.TrimSpace(req.GetLegacyDistrictCode())
	reqLegacyWard := strings.TrimSpace(req.GetLegacyWardCode())
	hasNewLegacy := reqLegacyProvince != "" || reqLegacyDistrict != "" || reqLegacyWard != ""
	locationChanged := provinceCode != existing.ProvinceCode || wardCode != existing.WardCode

	legacyProvinceCode := existing.LegacyProvinceCode
	legacyDistrictCode := existing.LegacyDistrictCode
	legacyWardCode := existing.LegacyWardCode
	switch {
	case hasNewLegacy:
		legacyProvinceCode = reqLegacyProvince
		legacyDistrictCode = reqLegacyDistrict
		legacyWardCode = reqLegacyWard
	case locationChanged:
		legacyProvinceCode = ""
		legacyDistrictCode = ""
		legacyWardCode = ""
	}

	var updated db.Address
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		if req.GetIsDefault() {
			if txErr := q.ClearUserDefaultAddresses(ctx, existing.UserID); txErr != nil {
				return txErr
			}
		}
		var txErr error
		updated, txErr = q.UpdateAddress(ctx, db.UpdateAddressParams{
			ID:                 existing.ID,
			RecipientName:      recipientName,
			RecipientPhone:     recipientPhone,
			ProvinceCode:       provinceCode,
			ProvinceName:       provinceName,
			WardCode:           wardCode,
			WardName:           wardName,
			StreetAddress:      streetAddress,
			LegacyProvinceCode: legacyProvinceCode,
			LegacyDistrictCode: legacyDistrictCode,
			LegacyWardCode:     legacyWardCode,
			IsDefault:          isDefault,
		})
		return txErr
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to update address")
	}

	return &userv1.UpdateAddressResponse{Address: toProtoAddress(updated)}, nil
}

func (s *Server) DeleteAddress(ctx context.Context, req *userv1.DeleteAddressRequest) (*userv1.DeleteAddressResponse, error) {
	ownerID, err := s.resolveOwnerUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}

	addressID := strings.TrimSpace(req.GetAddressId())
	if addressID == "" {
		return nil, status.Error(codes.InvalidArgument, "address_id is required")
	}
	if !isValidUUID(addressID) {
		return nil, status.Error(codes.NotFound, "address not found")
	}

	claims, _ := auth.ClaimsFromContext(ctx)
	// Lock addresses row FOR UPDATE before checking ExistsActiveShopByPickupAddressID so concurrent
	// UpdateShopPickupAddress / RegisterShop (holding FOR SHARE on the same address) serialize cleanly.
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		existing, txErr := q.GetAddressByIDForUpdate(ctx, addressID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "address not found")
			}
			return txErr
		}
		if existing.UserID != ownerID && !isFullAdminRank(claims) {
			return status.Error(codes.PermissionDenied, "cannot delete another user's address")
		}
		inUse, txErr := q.ExistsActiveShopByPickupAddressID(ctx, existing.ID)
		if txErr != nil {
			return txErr
		}
		if inUse {
			return status.Error(codes.FailedPrecondition, "cannot delete pickup address of an active, pending, or suspended shop")
		}
		return q.DeleteAddress(ctx, existing.ID)
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to delete address")
	}
	return &userv1.DeleteAddressResponse{Ok: true}, nil
}

func (s *Server) WriteAuditLog(ctx context.Context, req *userv1.WriteAuditLogRequest) (*userv1.WriteAuditLogResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service == "" && !auth.IsStaffRole(claims.Role) {
		return nil, status.Error(codes.PermissionDenied, "staff role or service token required")
	}

	actorID := claims.UserID()
	actorRole := claims.Role
	if claims.Service != "" {
		if v := strings.TrimSpace(req.GetActorId()); v != "" {
			actorID = v
		}
		if v := strings.TrimSpace(req.GetActorRole()); v != "" {
			actorRole = v
		}
	}

	action := strings.TrimSpace(req.GetAction())
	targetType := strings.TrimSpace(req.GetTargetType())
	targetID := strings.TrimSpace(req.GetTargetId())
	if actorID == "" || action == "" || targetType == "" || targetID == "" {
		return nil, status.Error(codes.InvalidArgument, "actor_id, action, target_type, and target_id are required")
	}

	beforeJSON := strings.TrimSpace(req.GetBeforeJson())
	if beforeJSON == "" {
		beforeJSON = "{}"
	}
	afterJSON := strings.TrimSpace(req.GetAfterJson())
	if afterJSON == "" {
		afterJSON = "{}"
	}
	ipAddr := auditIPFromContext(ctx, claims, req.GetIpAddress())

	created, err := s.store.InsertAuditLog(ctx, db.InsertAuditLogParams{
		ID:         uuid.NewString(),
		ActorID:    actorID,
		ActorRole:  actorRole,
		Action:     action,
		TargetType: targetType,
		TargetID:   targetID,
		BeforeJSON: beforeJSON,
		AfterJSON:  afterJSON,
		Reason:     strings.TrimSpace(req.GetReason()),
		IPAddress:  ipAddr,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to insert audit log")
	}

	return &userv1.WriteAuditLogResponse{AuditLog: toProtoAuditLog(created)}, nil
}

func (s *Server) RecordCODRejection(ctx context.Context, req *userv1.RecordCODRejectionRequest) (*userv1.RecordCODRejectionResponse, error) {
	claims, err := requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service == "" {
		return nil, status.Error(codes.PermissionDenied, "service token required")
	}

	userID := strings.TrimSpace(req.GetUserId())
	orderID := strings.TrimSpace(req.GetOrderId())
	reason := strings.TrimSpace(req.GetReason())
	if userID == "" || orderID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id and order_id are required")
	}
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	var (
		rejectedCount   int32
		alreadyRecorded bool
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		user, txErr := q.GetUserByID(ctx, userID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "user not found")
			}
			return txErr
		}
		rows, txErr := q.InsertCODRejection(ctx, db.InsertCODRejectionParams{
			OrderID: orderID,
			UserID:  user.ID,
			Reason:  reason,
		})
		if txErr != nil {
			return txErr
		}
		if rows == 0 {
			alreadyRecorded = true
			fresh, fErr := q.GetUserByID(ctx, user.ID)
			if fErr != nil {
				return fErr
			}
			rejectedCount = fresh.CODRejectedCount
			return nil
		}
		updated, txErr := q.IncrementUserCODRejectedCount(ctx, user.ID)
		if txErr != nil {
			return txErr
		}
		rejectedCount = updated.CODRejectedCount
		return nil
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to record COD rejection")
	}

	s.log.InfoContext(ctx, "cod rejection processed",
		slog.String("user_id", userID),
		slog.String("order_id", orderID),
		slog.Bool("already_recorded", alreadyRecorded),
		slog.Int("cod_rejected_count", int(rejectedCount)),
	)
	return &userv1.RecordCODRejectionResponse{
		CodRejectedCount: rejectedCount,
		AlreadyRecorded:  alreadyRecorded,
	}, nil
}

func (s *Server) ListAuditLogs(ctx context.Context, req *userv1.ListAuditLogsRequest) (*userv1.ListAuditLogsResponse, error) {
	claims, err := s.requireCapability(ctx, auth.CapAuditLogsRead)
	if err != nil {
		return nil, err
	}

	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	var fromTime, toTime *time.Time
	if req.GetFromTime() != nil {
		t := req.GetFromTime().AsTime()
		fromTime = &t
	}
	if req.GetToTime() != nil {
		t := req.GetToTime().AsTime()
		toTime = &t
	}

	actorID := strings.TrimSpace(req.GetActorId())
	if isScopedAuditViewerRole(claims.Role) {
		// Fail-safe default per §2.1 † / contracts.md §4.11: moderator/cskh/accountant
		// may only inspect their own audit logs (actor_id = me).
		if actorID != "" && actorID != claims.UserID() {
			return nil, status.Error(codes.PermissionDenied, "role can only view own audit logs")
		}
		actorID = claims.UserID()
	}
	targetType := strings.TrimSpace(req.GetTargetType())
	targetID := strings.TrimSpace(req.GetTargetId())
	action := strings.TrimSpace(req.GetAction())
	if utf8.RuneCountInString(action) > 100 {
		return nil, status.Error(codes.InvalidArgument, "action filter must not exceed 100 characters")
	}
	actorRole := strings.ToLower(strings.TrimSpace(req.GetActorRole()))
	if actorRole != "" && !isValidAuditActorRole(actorRole) {
		return nil, status.Error(codes.InvalidArgument, "invalid actor_role")
	}

	logs, err := s.store.ListAuditLogs(ctx, db.ListAuditLogsParams{
		ActorID:    actorID,
		TargetType: targetType,
		TargetID:   targetID,
		Action:     action,
		ActorRole:  actorRole,
		FromTime:   fromTime,
		ToTime:     toTime,
		PageLimit:  pageSize,
		PageOffset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list audit logs")
	}
	total, err := s.store.CountAuditLogs(ctx, db.CountAuditLogsParams{
		ActorID:    actorID,
		TargetType: targetType,
		TargetID:   targetID,
		Action:     action,
		ActorRole:  actorRole,
		FromTime:   fromTime,
		ToTime:     toTime,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count audit logs")
	}

	out := make([]*userv1.AuditLog, 0, len(logs))
	for _, entry := range logs {
		out = append(out, toProtoAuditLog(entry))
	}
	return &userv1.ListAuditLogsResponse{
		Logs:  out,
		Total: total,
	}, nil
}

func isValidAuditActorRole(role string) bool {
	return auth.IsStaffRole(role) || role == RoleSeller || role == RoleBuyer
}
