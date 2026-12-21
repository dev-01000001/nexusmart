package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	oauthProviderFacebook = "facebook"

	defaultFacebookGraphURL = "https://graph.facebook.com"

	errMsgFacebookDisabled      = "OAUTH_DISABLED: Đăng nhập bằng Facebook hiện chưa được kích hoạt. Vui lòng dùng email và mật khẩu."
	errMsgFacebookEmailRequired = "OAUTH_EMAIL_REQUIRED: Tài khoản Facebook chưa có email. Vui lòng đăng nhập bằng email hoặc Google."
	errMsgFacebookEmailTaken    = "OAUTH_EMAIL_TAKEN: Email này đã có tài khoản NexusMart. Vui lòng đăng nhập bằng email hoặc Google."
)

// FacebookOAuthConfig configures the Facebook Login (manual web flow) client.
// When AppID or AppSecret is empty, Facebook login stays disabled (OAUTH_DISABLED).
type FacebookOAuthConfig struct {
	AppID     string
	AppSecret string
	// GraphURL is the Graph API base, optionally pinned to a version (e.g. https://graph.facebook.com/v23.0).
	GraphURL       string
	AttemptTimeout time.Duration
	MaxRetries     int
	BaseBackoff    time.Duration
	CBMaxFailures  int
	CBOpenTimeout  time.Duration
	HTTPClient     *http.Client
	Now            func() time.Time
}

// FacebookIdentity holds the app-scoped user id plus the name and email returned by Graph /me.
// Email is "" when the Facebook account has no email.
type FacebookIdentity struct {
	ID    string
	Email string
	Name  string
}

// FacebookOAuthClient exchanges Facebook authorization codes server-side (with the app secret)
// and reads the user's id, name and email from the Graph API.
type FacebookOAuthClient struct {
	appID     string
	appSecret string
	graphURL  string
	// ponytail: reuses the Google client's timeout/retry/backoff transport (doResilientHTTP);
	// extract a shared oauthHTTP type when a third provider lands.
	transport *GoogleOAuthClient
	tokenCB   *oauthCircuitBreaker
	graphCB   *oauthCircuitBreaker
}

// NewFacebookOAuthClient constructs a FacebookOAuthClient from cfg.
func NewFacebookOAuthClient(cfg FacebookOAuthConfig) *FacebookOAuthClient {
	graphURL := strings.TrimRight(strings.TrimSpace(cfg.GraphURL), "/")
	if graphURL == "" {
		graphURL = defaultFacebookGraphURL
	}
	return &FacebookOAuthClient{
		appID:     strings.TrimSpace(cfg.AppID),
		appSecret: strings.TrimSpace(cfg.AppSecret),
		graphURL:  graphURL,
		transport: NewGoogleOAuthClient(GoogleOAuthConfig{
			AttemptTimeout: cfg.AttemptTimeout,
			MaxRetries:     cfg.MaxRetries,
			BaseBackoff:    cfg.BaseBackoff,
			HTTPClient:     cfg.HTTPClient,
			Now:            cfg.Now,
		}),
		tokenCB: newOAuthCircuitBreaker(cfg.CBMaxFailures, cfg.CBOpenTimeout),
		graphCB: newOAuthCircuitBreaker(cfg.CBMaxFailures, cfg.CBOpenTimeout),
	}
}

// Enabled reports whether both the Facebook app id and app secret are configured.
func (c *FacebookOAuthClient) Enabled() bool {
	return c != nil && c.appID != "" && c.appSecret != ""
}

// ExchangeAndFetch exchanges the authorization code for a user access token and reads Graph /me.
// The access token never leaves this function.
func (c *FacebookOAuthClient) ExchangeAndFetch(ctx context.Context, code, redirectURI string) (FacebookIdentity, error) {
	if !c.Enabled() {
		return FacebookIdentity{}, errOAuthDisabled
	}

	tokenQuery := url.Values{}
	tokenQuery.Set("client_id", c.appID)
	tokenQuery.Set("client_secret", c.appSecret)
	tokenQuery.Set("redirect_uri", redirectURI)
	tokenQuery.Set("code", code)
	statusCode, body, _, err := c.transport.doResilientHTTP(ctx, c.tokenCB, http.MethodGet,
		c.graphURL+"/oauth/access_token?"+tokenQuery.Encode(), "", nil)
	if err != nil {
		return FacebookIdentity{}, err
	}
	if statusCode != http.StatusOK {
		return FacebookIdentity{}, errOAuthInvalidGrant
	}
	var tokenResp struct {
		AccessToken string `json:"access_token"`
	}
	if json.Unmarshal(body, &tokenResp) != nil || strings.TrimSpace(tokenResp.AccessToken) == "" {
		return FacebookIdentity{}, errOAuthInvalidGrant
	}
	accessToken := strings.TrimSpace(tokenResp.AccessToken)

	mac := hmac.New(sha256.New, []byte(c.appSecret))
	mac.Write([]byte(accessToken))
	meQuery := url.Values{}
	meQuery.Set("fields", "id,name,email")
	meQuery.Set("access_token", accessToken)
	meQuery.Set("appsecret_proof", hex.EncodeToString(mac.Sum(nil)))
	statusCode, body, _, err = c.transport.doResilientHTTP(ctx, c.graphCB, http.MethodGet,
		c.graphURL+"/me?"+meQuery.Encode(), "", nil)
	if err != nil {
		return FacebookIdentity{}, err
	}
	if statusCode != http.StatusOK {
		return FacebookIdentity{}, errOAuthInvalidToken
	}
	var me struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Email string `json:"email"`
	}
	if json.Unmarshal(body, &me) != nil {
		return FacebookIdentity{}, errOAuthInvalidToken
	}
	id := strings.TrimSpace(me.ID)
	if id == "" || len(id) > 64 || hasControlChar(id) {
		return FacebookIdentity{}, errOAuthInvalidToken
	}
	email := normalizeEmail(me.Email)
	if !isValidEmail(email) {
		email = ""
	}
	return FacebookIdentity{
		ID:    id,
		Email: email,
		Name:  sanitizeOAuthDisplayName(me.Name, email),
	}, nil
}

// LoginWithFacebook exchanges a Facebook authorization code, then logs in the user linked to that
// Facebook account or creates a new ACTIVE buyer.
//
// SECURITY: Graph /me carries no email_verified flag, so unlike Google this never links a Facebook
// account to an existing NexusMart account by email: an email already in use is rejected
// (OAUTH_EMAIL_TAKEN) and an account without email is rejected (OAUTH_EMAIL_REQUIRED).
func (s *Server) LoginWithFacebook(ctx context.Context, req *userv1.LoginWithFacebookRequest) (*userv1.LoginWithFacebookResponse, error) {
	if !s.facebookOAuth.Enabled() {
		return nil, status.Error(codes.FailedPrecondition, errMsgFacebookDisabled)
	}

	code := strings.TrimSpace(req.GetCode())
	redirectURI := strings.TrimSpace(req.GetRedirectUri())
	if code == "" || len(code) > 4096 || hasControlChar(code) {
		return nil, status.Error(codes.InvalidArgument, "code is required")
	}
	if !isValidOAuthRedirectURI(redirectURI) {
		return nil, status.Error(codes.InvalidArgument, "valid redirect_uri is required")
	}

	identity, err := s.facebookOAuth.ExchangeAndFetch(ctx, code, redirectURI)
	if err != nil {
		switch {
		case errors.Is(err, errOAuthDisabled):
			return nil, status.Error(codes.FailedPrecondition, errMsgFacebookDisabled)
		case errors.Is(err, errOAuthInvalidGrant), errors.Is(err, errOAuthInvalidToken):
			return nil, status.Error(codes.InvalidArgument, "Xác thực tài khoản Facebook thất bại. Vui lòng thử lại.")
		default:
			s.log.WarnContext(ctx, "facebook oauth exchange failed", slog.String("error", err.Error()))
			return nil, status.Error(codes.Unavailable, "Không thể kết nối đến Facebook lúc này. Vui lòng thử lại sau.")
		}
	}

	rawIP := auditIPFromContext(ctx, nil, "")
	userAgent := sanitizeUserAgent(req.GetUserAgent())

	var (
		user            db.User
		refreshPlain    string
		sessionFamilyID string
		isNewUser       bool
	)
	// Retry once on a concurrent unique violation during a first-time Facebook signup.
	for attempt := 0; attempt < 2; attempt++ {
		isNewUser = false
		err = s.store.WithTx(ctx, func(q db.Querier) error {
			now := s.now()
			var target db.User

			link, linkErr := q.GetUserOAuthIdentity(ctx, db.GetUserOAuthIdentityParams{
				Provider:    oauthProviderFacebook,
				ProviderSub: identity.ID,
			})
			switch {
			case linkErr == nil:
				u, uErr := q.GetUserByIDForUpdate(ctx, link.UserID)
				if uErr != nil {
					if isNotFoundErr(uErr) {
						return status.Error(codes.Internal, "linked user account missing")
					}
					return uErr
				}
				if u.Status != StatusActive {
					return status.Error(codes.PermissionDenied, errMsgAccountLockedB11)
				}
				if identity.Email != "" && link.Email != identity.Email {
					if _, updErr := q.UpdateUserOAuthIdentityEmail(ctx, db.UpdateUserOAuthIdentityEmailParams{
						ID:        link.ID,
						Email:     identity.Email,
						UpdatedAt: now,
					}); updErr != nil {
						return updErr
					}
				}
				target = u

			case isNotFoundErr(linkErr):
				if identity.Email == "" {
					return status.Error(codes.PermissionDenied, errMsgFacebookEmailRequired)
				}
				if _, emailErr := q.GetUserByEmail(ctx, identity.Email); emailErr == nil {
					return status.Error(codes.AlreadyExists, errMsgFacebookEmailTaken)
				} else if !isNotFoundErr(emailErr) {
					return emailErr
				}
				created, cErr := q.CreateUser(ctx, db.CreateUserParams{
					ID:            uuid.NewString(),
					FullName:      identity.Name,
					Email:         identity.Email,
					Phone:         "",
					PasswordHash:  "",
					Role:          RoleBuyer,
					Status:        StatusActive,
					PhoneVerified: false,
				})
				if cErr != nil {
					return cErr
				}
				if _, lErr := q.CreateUserOAuthIdentity(ctx, db.CreateUserOAuthIdentityParams{
					ID:          uuid.NewString(),
					UserID:      created.ID,
					Provider:    oauthProviderFacebook,
					ProviderSub: identity.ID,
					Email:       identity.Email,
					CreatedAt:   now,
					UpdatedAt:   now,
				}); lErr != nil {
					return lErr
				}
				target = created
				isNewUser = true

			default:
				return linkErr
			}

			rPlain, rHash, genErr := generateOpaqueToken()
			if genErr != nil {
				return genErr
			}
			famID := uuid.NewString()
			if _, rtErr := q.CreateRefreshToken(ctx, db.CreateRefreshTokenParams{
				ID:         uuid.NewString(),
				UserID:     target.ID,
				FamilyID:   famID,
				TokenHash:  rHash,
				ExpiresAt:  now.Add(s.opts.RefreshTTL),
				UserAgent:  userAgent,
				IPAddress:  rawIP,
				LastUsedAt: now,
			}); rtErr != nil {
				return rtErr
			}
			if actErr := s.recordActivityTx(ctx, q, target.ID, ActivityEventLoginSucceeded, ActivityCategoryAuth, rawIP, map[string]any{
				"role":        target.Role,
				"provider":    oauthProviderFacebook,
				"is_new_user": isNewUser,
			}); actErr != nil {
				return actErr
			}
			user = target
			refreshPlain = rPlain
			sessionFamilyID = famID
			return nil
		})
		if err == nil {
			break
		}
		if attempt == 0 && isUniqueViolation(err) {
			continue
		}
		break
	}
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		s.log.ErrorContext(ctx, "login_with_facebook: failed to complete oauth login", slog.String("error", err.Error()))
		return nil, status.Error(codes.Internal, "failed to complete facebook login")
	}

	if s.sec != nil {
		_ = s.sec.ClearLoginFailures(ctx, user.Email)
	}
	if waitErr := s.waitPastRevokedBefore(ctx, user.ID); waitErr != nil {
		return nil, waitErr
	}
	accessToken, accessJTI, _, signErr := s.authMgr.SignAccessToken(user.ID, user.Role, effectiveSellerShopID(user))
	if signErr != nil {
		s.log.ErrorContext(ctx, "login_with_facebook: failed to sign access token",
			slog.String("user_id", user.ID),
			slog.String("error", signErr.Error()),
		)
		return nil, status.Error(codes.Internal, "failed to sign access token")
	}
	// Required so CreateLoginHandoff can carry this session to a storefront host.
	s.bindAccessTokenSession(ctx, accessJTI, user.ID, sessionFamilyID)

	s.log.InfoContext(ctx, "user logged in with facebook",
		slog.String("user_id", user.ID),
		slog.String("role", user.Role),
		slog.Bool("is_new_user", isNewUser),
	)
	return &userv1.LoginWithFacebookResponse{
		AccessToken:      accessToken,
		RefreshToken:     refreshPlain,
		ExpiresInSeconds: int64(s.opts.AccessTTL.Seconds()),
		User:             toProtoUser(user),
		IsNewUser:        isNewUser,
	}, nil
}
