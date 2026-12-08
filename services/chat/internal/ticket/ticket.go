package ticket

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/redis/go-redis/v9"
)

const (
	ticketKeyPrefix        = "chat:ws_ticket:"
	revokedJTIKeyPrefix    = "user:revoked_jti:"
	revokedBeforeKeyPrefix = "user:revoked_before:"
	defaultTicketTTL       = 60 * time.Second
	wsTokenTTL             = 60 * time.Second
	ticketEntropyBytes     = 32
	wsTokenIssuer          = "nexusmart-chat-ws"

	// DevWSTicketSecret is the repository dev-only CHAT_WS_TICKET_SECRET value.
	DevWSTicketSecret = "dev-only-chat-ws-ticket-secret-change-me"
)

var (
	ErrInvalidTicket = errors.New("invalid, expired, or already used ws ticket")
	ErrRevokedToken  = errors.New("session token has been revoked")
	ErrEmptySecret   = errors.New("CHAT_WS_TICKET_SECRET must not be empty")
	ErrDevSecret     = errors.New("dev CHAT_WS_TICKET_SECRET is not allowed unless ALLOW_DEV_KEYS=true")
)

type storedPayload struct {
	UserID    string `json:"user_id"`
	Role      string `json:"role"`
	ShopID    string `json:"shop_id,omitempty"`
	JTI       string `json:"jti,omitempty"`
	IssuedAt  int64  `json:"iat,omitempty"`
	ExpiresAt int64  `json:"exp,omitempty"`
}

// Redeemed holds the authenticated identity and freshly minted short-lived WS ticket token.
type Redeemed struct {
	UserID    string
	Role      string
	ShopID    string
	JTI       string
	IssuedAt  int64
	ExpiresAt int64
	WSToken   string
}

// Manager issues and atomically redeems short-lived single-use WebSocket tickets via Redis,
// signing and verifying short-lived HS256 ws_token credentials with CHAT_WS_TICKET_SECRET
// (chat-only HMAC secret, never the user EdDSA key).
type Manager struct {
	rdb          *redis.Client
	ticketSecret []byte
	ttl          time.Duration
}

// ValidateSecret checks that CHAT_WS_TICKET_SECRET is non-empty and refuses the dev secret
// unless allowDevKeys is true.
func ValidateSecret(secret string, allowDevKeys bool) error {
	trimmed := strings.TrimSpace(secret)
	if trimmed == "" {
		return ErrEmptySecret
	}
	if !allowDevKeys && trimmed == DevWSTicketSecret {
		return ErrDevSecret
	}
	return nil
}

// NewManager creates a single-use WS ticket manager using CHAT_WS_TICKET_SECRET (HMAC-SHA256).
func NewManager(rdb *redis.Client, ticketSecret string, ttl time.Duration) (*Manager, error) {
	if rdb == nil {
		return nil, errors.New("redis client is required for ticket manager")
	}
	trimmed := strings.TrimSpace(ticketSecret)
	if trimmed == "" {
		return nil, ErrEmptySecret
	}
	if ttl <= 0 {
		ttl = defaultTicketTTL
	}
	return &Manager{
		rdb:          rdb,
		ticketSecret: []byte(trimmed),
		ttl:          ttl,
	}, nil
}

// Create generates a 256-bit random base64url ticket and stores its SHA-256 hash in Redis with TTL.
func (m *Manager) Create(ctx context.Context, claims *auth.Claims) (string, time.Time, error) {
	if claims == nil || strings.TrimSpace(claims.UserID()) == "" {
		return "", time.Time{}, auth.ErrMissingClaims
	}

	rawBytes := make([]byte, ticketEntropyBytes)
	if _, err := rand.Read(rawBytes); err != nil {
		return "", time.Time{}, fmt.Errorf("generate ticket entropy: %w", err)
	}
	rawTicket := base64.RawURLEncoding.EncodeToString(rawBytes)

	var issuedAt, claimExpiresAt int64
	if claims.IssuedAt != nil && !claims.IssuedAt.Time.IsZero() {
		issuedAt = claims.IssuedAt.Unix()
	}
	if claims.ExpiresAt != nil && !claims.ExpiresAt.Time.IsZero() {
		claimExpiresAt = claims.ExpiresAt.Unix()
	}

	payload := storedPayload{
		UserID:    claims.UserID(),
		Role:      claims.Role,
		ShopID:    claims.ShopID,
		JTI:       claims.JTI(),
		IssuedAt:  issuedAt,
		ExpiresAt: claimExpiresAt,
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("marshal ticket payload: %w", err)
	}

	key := hashKey(rawTicket)
	expiresAt := time.Now().UTC().Add(m.ttl)
	if err := m.rdb.Set(ctx, key, encoded, m.ttl).Err(); err != nil {
		return "", time.Time{}, fmt.Errorf("store ws ticket in redis: %w", err)
	}
	return rawTicket, expiresAt, nil
}

// Redeem atomically consumes rawTicket using Redis GETDEL (single-use!), verifies JTI revocation,
// and mints a short-lived 60s HS256 ws_token signed with CHAT_WS_TICKET_SECRET.
func (m *Manager) Redeem(ctx context.Context, rawTicket string) (Redeemed, error) {
	rawTicket = strings.TrimSpace(rawTicket)
	if rawTicket == "" {
		return Redeemed{}, ErrInvalidTicket
	}

	key := hashKey(rawTicket)
	rawPayload, err := m.rdb.GetDel(ctx, key).Result()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return Redeemed{}, ErrInvalidTicket
		}
		return Redeemed{}, fmt.Errorf("redeem ws ticket: %w", err)
	}

	var payload storedPayload
	if err := json.Unmarshal([]byte(rawPayload), &payload); err != nil || strings.TrimSpace(payload.UserID) == "" {
		return Redeemed{}, ErrInvalidTicket
	}
	now := time.Now().UTC()
	if payload.ExpiresAt > 0 && now.Unix() >= payload.ExpiresAt {
		return Redeemed{}, ErrInvalidTicket
	}

	checkClaims := &auth.Claims{
		Role:   payload.Role,
		ShopID: payload.ShopID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: payload.UserID,
			ID:      payload.JTI,
		},
	}
	if payload.IssuedAt > 0 {
		checkClaims.IssuedAt = jwt.NewNumericDate(time.Unix(payload.IssuedAt, 0).UTC())
	}
	revoked, err := m.IsTokenRevoked(ctx, checkClaims)
	if err != nil {
		return Redeemed{}, err
	}
	if revoked {
		return Redeemed{}, ErrRevokedToken
	}

	wsToken, err := m.signWSToken(payload.UserID, payload.Role, payload.ShopID, now, payload.ExpiresAt)
	if err != nil {
		return Redeemed{}, fmt.Errorf("sign ws token: %w", err)
	}

	return Redeemed{
		UserID:    payload.UserID,
		Role:      payload.Role,
		ShopID:    payload.ShopID,
		JTI:       payload.JTI,
		IssuedAt:  payload.IssuedAt,
		ExpiresAt: payload.ExpiresAt,
		WSToken:   wsToken,
	}, nil
}

func (m *Manager) signWSToken(userID, role, shopID string, now time.Time, maxExpUnix int64) (string, error) {
	exp := now.Add(wsTokenTTL)
	if maxExpUnix > 0 {
		if origExp := time.Unix(maxExpUnix, 0).UTC(); origExp.Before(exp) {
			exp = origExp
		}
	}
	claims := auth.Claims{
		Role:   role,
		ShopID: shopID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID,
			ID:        uuid.NewString(),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(exp),
			Issuer:    wsTokenIssuer,
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(m.ticketSecret)
	if err != nil {
		return "", fmt.Errorf("sign hs256 ws token: %w", err)
	}
	return signed, nil
}

// VerifyWSToken validates an HS256 ws_token signed by this Manager's CHAT_WS_TICKET_SECRET.
// It rejects non-HS256 algorithms, missing exp, wrong issuer, or tokens carrying a service claim.
func (m *Manager) VerifyWSToken(tokenStr string) (*auth.Claims, error) {
	if m == nil || len(m.ticketSecret) == 0 {
		return nil, auth.ErrInvalidToken
	}
	tokenStr = strings.TrimSpace(tokenStr)
	tokenStr = strings.TrimPrefix(tokenStr, "Bearer ")
	tokenStr = strings.TrimPrefix(tokenStr, "bearer ")
	tokenStr = strings.TrimSpace(tokenStr)
	if tokenStr == "" {
		return nil, auth.ErrInvalidToken
	}

	claims := &auth.Claims{}
	parsed, err := jwt.ParseWithClaims(tokenStr, claims, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodHS256 {
			return nil, fmt.Errorf("unexpected ws token alg: %v", token.Header["alg"])
		}
		return m.ticketSecret, nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithExpirationRequired(),
		jwt.WithIssuer(wsTokenIssuer),
	)
	if err != nil || !parsed.Valid || claims.Subject == "" || claims.Service != "" || claims.Issuer != wsTokenIssuer {
		return nil, auth.ErrInvalidToken
	}
	return claims, nil
}

// IsTokenRevoked checks both per-token JTI revocation (`user:revoked_jti:<jti>`) and
// global per-user revocation (`user:revoked_before:<uid>`) in a single Redis MGET round-trip,
// failing closed if `revoked_before` is set while `iat` is missing or unparseable.
func (m *Manager) IsTokenRevoked(ctx context.Context, claims *auth.Claims) (bool, error) {
	if claims == nil {
		return false, nil
	}
	jti := strings.TrimSpace(claims.JTI())
	userID := strings.TrimSpace(claims.UserID())

	keys := make([]string, 0, 2)
	jtiIdx, beforeIdx := -1, -1
	if jti != "" {
		jtiIdx = len(keys)
		keys = append(keys, revokedJTIKeyPrefix+jti)
	}
	if userID != "" {
		beforeIdx = len(keys)
		keys = append(keys, revokedBeforeKeyPrefix+userID)
	}
	if len(keys) == 0 {
		return false, nil
	}

	vals, err := m.rdb.MGet(ctx, keys...).Result()
	if err != nil {
		return false, fmt.Errorf("check token revocation: %w", err)
	}

	if jtiIdx >= 0 && jtiIdx < len(vals) && vals[jtiIdx] != nil {
		return true, nil
	}
	if beforeIdx >= 0 && beforeIdx < len(vals) && vals[beforeIdx] != nil {
		if claims.IssuedAt == nil || claims.IssuedAt.Time.IsZero() {
			return true, nil
		}
		raw := strings.TrimSpace(fmt.Sprint(vals[beforeIdx]))
		revokedBefore, parseErr := strconv.ParseInt(raw, 10, 64)
		if parseErr != nil {
			return true, nil
		}
		if claims.IssuedAt.Unix() <= revokedBefore {
			return true, nil
		}
	}
	return false, nil
}

// IsJTIRevoked checks whether a user's access token JTI has been revoked in Redis.
func (m *Manager) IsJTIRevoked(ctx context.Context, jti string) (bool, error) {
	jti = strings.TrimSpace(jti)
	if jti == "" {
		return false, nil
	}
	exists, err := m.rdb.Exists(ctx, revokedJTIKeyPrefix+jti).Result()
	if err != nil {
		return false, fmt.Errorf("check revoked jti: %w", err)
	}
	return exists > 0, nil
}

func hashKey(rawTicket string) string {
	sum := sha256.Sum256([]byte(rawTicket))
	return ticketKeyPrefix + hex.EncodeToString(sum[:])
}
