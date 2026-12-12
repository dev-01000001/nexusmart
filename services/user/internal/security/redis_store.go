package security

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	defaultOTPMaxAttempts = 5
	defaultPhoneOTPTTL    = 5 * time.Minute
	defaultPhoneOTPMaxHr  = 5
	resendWindow          = 15 * time.Minute
)

// incrWithTTLScript atomically increments a counter and ensures its TTL is set (recovering any
// persisted key whose PTTL < 0 so a transient Redis failure can never lock a counter permanently).
const incrWithTTLScript = `
local c = redis.call('INCR', KEYS[1])
if c == 1 or redis.call('PTTL', KEYS[1]) < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return c
`

// savePhoneOTPScript atomically enforces per-user cooldown and hourly send limits,
// then stores the hashed phone OTP digest and clears prior failed-attempt counters.
// Returns {code, pttl_ms}:
//
//	{ 1, 0 }:       saved
//	{-1, pttl_ms}:  cooldown active
//	{-2, pttl_ms}:  hourly limit reached
const savePhoneOTPScript = `
local otp_key = KEYS[1]
local attempts_key = KEYS[2]
local cooldown_key = KEYS[3]
local hourly_key = KEYS[4]
local digest = ARGV[1]
local otp_ttl_ms = tonumber(ARGV[2])
local cooldown_ms = tonumber(ARGV[3])
local max_per_hour = tonumber(ARGV[4])
local window_ms = tonumber(ARGV[5])

local cooldown_pttl = redis.call('PTTL', cooldown_key)
if cooldown_pttl > 0 then
  return { -1, cooldown_pttl }
end

local count = tonumber(redis.call('GET', hourly_key) or '0')
if count >= max_per_hour then
  local window_pttl = redis.call('PTTL', hourly_key)
  if window_pttl < 0 then
    redis.call('PEXPIRE', hourly_key, window_ms)
    window_pttl = window_ms
  end
  return { -2, window_pttl }
end

local new_count = redis.call('INCR', hourly_key)
if new_count == 1 or redis.call('PTTL', hourly_key) < 0 then
  redis.call('PEXPIRE', hourly_key, window_ms)
end

redis.call('SET', otp_key, digest, 'PX', otp_ttl_ms)
redis.call('DEL', attempts_key)
if cooldown_ms > 0 then
  redis.call('SET', cooldown_key, '1', 'PX', cooldown_ms)
end
return { 1, 0 }
`

// verifyPhoneOTPScript atomically verifies a phone OTP digest using a constant-time
// byte-by-byte comparison (no early exit), increments attempts on mismatch, and deletes
// the OTP once max_attempts is reached.
// Returns:
//
//	 1: matched (OTP and attempts deleted)
//	 0: mismatch (attempt incremented, still under limit)
//	-1: not found / expired
//	-2: too many invalid attempts (OTP and attempts deleted)
const verifyPhoneOTPScript = `
local function ct_eq(a, b)
  local la = #a
  local lb = #b
  local diff = math.abs(la - lb)
  local n = la
  if lb < n then
    n = lb
  end
  for i = 1, n do
    diff = diff + math.abs(string.byte(a, i) - string.byte(b, i))
  end
  return diff == 0
end

local otp_key = KEYS[1]
local attempts_key = KEYS[2]
local expected_digest = ARGV[1]
local max_attempts = tonumber(ARGV[2])

local stored = redis.call('GET', otp_key)
if not stored then
  return -1
end
if ct_eq(stored, expected_digest) then
  redis.call('DEL', otp_key, attempts_key)
  return 1
end
local attempts = redis.call('INCR', attempts_key)
if attempts == 1 or redis.call('PTTL', attempts_key) < 0 then
  local pttl = redis.call('PTTL', otp_key)
  if pttl > 0 then
    redis.call('PEXPIRE', attempts_key, pttl)
  end
end
if attempts >= max_attempts then
  redis.call('DEL', otp_key, attempts_key)
  return -2
end
return 0
`

// rollbackPhoneOTPScript removes an undelivered phone OTP, its cooldown, and decrements
// the hourly send counter only if the stored digest still matches expected_digest.
const rollbackPhoneOTPScript = `
local function ct_eq(a, b)
  local la = #a
  local lb = #b
  local diff = math.abs(la - lb)
  local n = la
  if lb < n then
    n = lb
  end
  for i = 1, n do
    diff = diff + math.abs(string.byte(a, i) - string.byte(b, i))
  end
  return diff == 0
end

local stored = redis.call('GET', KEYS[1])
if stored and ct_eq(stored, ARGV[1]) then
  redis.call('DEL', KEYS[1], KEYS[2], KEYS[3])
  local rem = redis.call('DECR', KEYS[4])
  if rem <= 0 then
    redis.call('DEL', KEYS[4])
  end
  return 1
end
return 0
`

// verifyOTPScript atomically checks OTP digest, increments attempts on failure,
// and deletes the OTP once max_attempts is reached to prevent concurrent brute-force races.
// Returns:
//
//	 1: matched (OTP, attempts, and resend keys deleted)
//	 0: mismatch (attempt incremented, still under limit)
//	-1: not found / expired
//	-2: too many invalid attempts (OTP and attempts deleted)
const verifyOTPScript = `
local otp_key = KEYS[1]
local attempts_key = KEYS[2]
local resend_key = KEYS[3]
local expected_digest = ARGV[1]
local max_attempts = tonumber(ARGV[2])

local stored = redis.call('GET', otp_key)
if not stored then
  return -1
end
if stored == expected_digest then
  redis.call('DEL', otp_key, attempts_key, resend_key)
  return 1
end
local attempts = redis.call('INCR', attempts_key)
if attempts == 1 then
  local pttl = redis.call('PTTL', otp_key)
  if pttl > 0 then
    redis.call('PEXPIRE', attempts_key, pttl)
  end
end
if attempts >= max_attempts then
  redis.call('DEL', otp_key, attempts_key)
  return -2
end
return 0
`

var (
	ErrOTPNotFound               = errors.New("otp not found or expired")
	ErrOTPInvalid                = errors.New("invalid otp")
	ErrOTPTooManyAttempts        = errors.New("too many invalid otp attempts")
	ErrOTPResendLimitReached     = errors.New("otp resend limit exceeded")
	ErrPasswordResetLimitReached = errors.New("too many password reset requests")
	ErrPhoneOTPCooldown          = errors.New("phone otp cooldown active")
	ErrPhoneOTPRateLimitReached  = errors.New("too many phone otp requests")
	ErrEmailOTPCooldown          = errors.New("email otp cooldown active")
	ErrEmailOTPRateLimitReached  = errors.New("too many email otp requests")
	ErrLoginHandoffNotFound      = errors.New("login handoff not found or expired")
	ErrTokenSessionNotFound      = errors.New("token session not found or expired")
)

// LoginHandoffRecord stores single-use cross-host login handoff metadata bound to the source session.
type LoginHandoffRecord struct {
	UserID          string    `json:"user_id"`
	TargetHost      string    `json:"target_host"`
	SourceJTI       string    `json:"source_jti,omitempty"`
	SourceIAT       int64     `json:"source_iat"`
	SourceSessionID string    `json:"source_session_id,omitempty"`
	SourceExpiresAt time.Time `json:"source_expires_at,omitempty"`
}

// Store manages OTP codes, password reset rate limits, login brute-force lockouts, and token revocations.
type Store interface {
	SaveOTP(ctx context.Context, email, code string, ttl time.Duration) error
	DeleteOTP(ctx context.Context, email string) error
	VerifyOTP(ctx context.Context, email, code string) error
	IncrementOTPResend(ctx context.Context, email string, maxResends int) error
	IncrementPasswordResetRequest(ctx context.Context, email string, maxRequests int, window time.Duration) error

	SavePhoneOTP(ctx context.Context, userID, phone, profilePhone, code string, ttl, cooldown time.Duration, maxPerHour int, window time.Duration) (retryAfter time.Duration, err error)
	VerifyPhoneOTP(ctx context.Context, userID, phone, profilePhone, code string, maxAttempts int) error
	RollbackPhoneOTP(ctx context.Context, userID, phone, profilePhone, code string) error
	DeletePhoneOTP(ctx context.Context, userID string) error

	SaveEmailOTP(ctx context.Context, userID, newEmail, currentEmail, code string, ttl, cooldown time.Duration, maxPerHour int, window time.Duration) (retryAfter time.Duration, err error)
	VerifyEmailOTP(ctx context.Context, userID, newEmail, currentEmail, code string, maxAttempts int) error
	RollbackEmailOTP(ctx context.Context, userID, newEmail, currentEmail, code string) error
	DeleteEmailOTP(ctx context.Context, userID string) error

	IsLoginLocked(ctx context.Context, email string) (bool, error)
	RecordLoginFailure(ctx context.Context, email string, maxAttempts int, lockout time.Duration) (locked bool, attempts int, err error)
	ClearLoginFailures(ctx context.Context, email string) error

	IsPasswordChangeLocked(ctx context.Context, userID string) (bool, error)
	RecordPasswordChangeFailure(ctx context.Context, userID string, maxAttempts int, lockout time.Duration) (locked bool, attempts int, err error)
	ClearPasswordChangeFailures(ctx context.Context, userID string) error

	RevokeJTI(ctx context.Context, jti string, ttl time.Duration) error
	IsJTIRevoked(ctx context.Context, jti string) (bool, error)
	SetRevokedBefore(ctx context.Context, userID string, unixSec int64, ttl time.Duration) error
	GetRevokedBefore(ctx context.Context, userID string) (int64, error)
	IsTokenRevoked(ctx context.Context, userID, jti string, issuedAt *time.Time) (bool, error)
	SaveTokenSession(ctx context.Context, jti, userID, sessionID string, ttl time.Duration) error
	GetTokenSession(ctx context.Context, jti string) (userID string, sessionID string, err error)
	SaveLoginHandoff(ctx context.Context, codeHash string, rec LoginHandoffRecord, ttl time.Duration) error
	ConsumeLoginHandoff(ctx context.Context, codeHash string) (LoginHandoffRecord, error)
	Ping(ctx context.Context) error
}

// RedisStore implements Store backed by Redis.
type RedisStore struct {
	client              *redis.Client
	verifyScript        *redis.Script
	savePhoneScript     *redis.Script
	verifyPhoneScript   *redis.Script
	rollbackPhoneScript *redis.Script
	otpMaxAttempts      int
}

// NewRedisStore creates a Redis-backed security store.
func NewRedisStore(client *redis.Client) *RedisStore {
	return &RedisStore{
		client:              client,
		verifyScript:        redis.NewScript(verifyOTPScript),
		savePhoneScript:     redis.NewScript(savePhoneOTPScript),
		verifyPhoneScript:   redis.NewScript(verifyPhoneOTPScript),
		rollbackPhoneScript: redis.NewScript(rollbackPhoneOTPScript),
		otpMaxAttempts:      defaultOTPMaxAttempts,
	}
}

func otpKey(email string) string {
	return "user:otp:" + strings.ToLower(strings.TrimSpace(email))
}

func otpAttemptsKey(email string) string {
	return "user:otp_attempts:" + strings.ToLower(strings.TrimSpace(email))
}

func otpResendKey(email string) string {
	return "user:otp_resend:" + strings.ToLower(strings.TrimSpace(email))
}

func loginFailKey(email string) string {
	return "user:login_fail:" + strings.ToLower(strings.TrimSpace(email))
}

func loginLockKey(email string) string {
	return "user:login_lock:" + strings.ToLower(strings.TrimSpace(email))
}

func passwordChangeFailKey(userID string) string {
	return "user:pw_change_fail:" + strings.TrimSpace(userID)
}

func passwordChangeLockKey(userID string) string {
	return "user:pw_change_lock:" + strings.TrimSpace(userID)
}

func revokedJTIKey(jti string) string {
	return "user:revoked_jti:" + jti
}

func revokedBeforeKey(userID string) string {
	return "user:revoked_before:" + strings.TrimSpace(userID)
}

func passwordResetReqKey(email string) string {
	return "user:pwd_reset_req:" + strings.ToLower(strings.TrimSpace(email))
}

func phoneOTPKey(userID string) string {
	return "user:phone_otp:" + strings.TrimSpace(userID)
}

func phoneOTPAttemptsKey(userID string) string {
	return "user:phone_otp_attempts:" + strings.TrimSpace(userID)
}

func phoneOTPCooldownKey(userID string) string {
	return "user:phone_otp_cooldown:" + strings.TrimSpace(userID)
}

func phoneOTPHourlyKey(userID string) string {
	return "user:phone_otp_hourly:" + strings.TrimSpace(userID)
}

func emailOTPKey(userID string) string {
	return "user:email_otp:" + strings.TrimSpace(userID)
}

func emailOTPAttemptsKey(userID string) string {
	return "user:email_otp_attempts:" + strings.TrimSpace(userID)
}

func emailOTPCooldownKey(userID string) string {
	return "user:email_otp_cooldown:" + strings.TrimSpace(userID)
}

func emailOTPHourlyKey(userID string) string {
	return "user:email_otp_hourly:" + strings.TrimSpace(userID)
}

func hashEmailOTP(userID, newEmail, currentEmail, code string) string {
	sum := sha256.Sum256([]byte(
		"email_otp\x00" +
			strings.TrimSpace(userID) + "\x00" +
			strings.ToLower(strings.TrimSpace(newEmail)) + "\x00" +
			strings.ToLower(strings.TrimSpace(currentEmail)) + "\x00" +
			strings.TrimSpace(code),
	))
	return hex.EncodeToString(sum[:])
}

func hashOTP(email, code string) string {
	sum := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(email)) + ":" + strings.TrimSpace(code)))
	return hex.EncodeToString(sum[:])
}

func hashPhoneOTP(userID, phone, profilePhone, code string) string {
	sum := sha256.Sum256([]byte(
		"phone_otp\x00" +
			strings.TrimSpace(userID) + "\x00" +
			strings.TrimSpace(phone) + "\x00" +
			strings.TrimSpace(profilePhone) + "\x00" +
			strings.TrimSpace(code),
	))
	return hex.EncodeToString(sum[:])
}

func mapSavePhoneOTPResult(res []int64) (time.Duration, error) {
	if len(res) < 2 {
		return 0, fmt.Errorf("unexpected save phone otp lua result len=%d", len(res))
	}
	retryAfter := time.Duration(res[1]) * time.Millisecond
	switch res[0] {
	case 1:
		return 0, nil
	case -1:
		return retryAfter, ErrPhoneOTPCooldown
	case -2:
		return retryAfter, ErrPhoneOTPRateLimitReached
	default:
		return 0, fmt.Errorf("unexpected save phone otp lua code=%d", res[0])
	}
}

func (s *RedisStore) SavePhoneOTP(
	ctx context.Context,
	userID, phone, profilePhone, code string,
	ttl, cooldown time.Duration,
	maxPerHour int,
	window time.Duration,
) (time.Duration, error) {
	if ttl <= 0 {
		ttl = defaultPhoneOTPTTL
	}
	if cooldown < 0 {
		cooldown = 0
	}
	if maxPerHour <= 0 {
		maxPerHour = defaultPhoneOTPMaxHr
	}
	if window <= 0 {
		window = time.Hour
	}

	res, err := s.savePhoneScript.Run(
		ctx,
		s.client,
		[]string{
			phoneOTPKey(userID),
			phoneOTPAttemptsKey(userID),
			phoneOTPCooldownKey(userID),
			phoneOTPHourlyKey(userID),
		},
		hashPhoneOTP(userID, phone, profilePhone, code),
		ttl.Milliseconds(),
		cooldown.Milliseconds(),
		maxPerHour,
		window.Milliseconds(),
	).Int64Slice()
	if err != nil {
		return 0, fmt.Errorf("save phone otp lua: %w", err)
	}
	return mapSavePhoneOTPResult(res)
}

func (s *RedisStore) VerifyPhoneOTP(ctx context.Context, userID, phone, profilePhone, code string, maxAttempts int) error {
	if maxAttempts <= 0 {
		maxAttempts = s.otpMaxAttempts
	}
	res, err := s.verifyPhoneScript.Run(
		ctx,
		s.client,
		[]string{phoneOTPKey(userID), phoneOTPAttemptsKey(userID)},
		hashPhoneOTP(userID, phone, profilePhone, code),
		maxAttempts,
	).Int64()
	if err != nil {
		return fmt.Errorf("verify phone otp lua: %w", err)
	}
	return mapVerifyOTPResult(res)
}

func (s *RedisStore) RollbackPhoneOTP(ctx context.Context, userID, phone, profilePhone, code string) error {
	if _, err := s.rollbackPhoneScript.Run(
		ctx,
		s.client,
		[]string{
			phoneOTPKey(userID),
			phoneOTPAttemptsKey(userID),
			phoneOTPCooldownKey(userID),
			phoneOTPHourlyKey(userID),
		},
		hashPhoneOTP(userID, phone, profilePhone, code),
	).Int64(); err != nil {
		return fmt.Errorf("rollback phone otp lua: %w", err)
	}
	return nil
}

func (s *RedisStore) DeletePhoneOTP(ctx context.Context, userID string) error {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil
	}
	if err := s.client.Del(ctx, phoneOTPKey(userID), phoneOTPAttemptsKey(userID)).Err(); err != nil {
		return fmt.Errorf("delete phone otp: %w", err)
	}
	return nil
}

func (s *RedisStore) SaveEmailOTP(
	ctx context.Context,
	userID, newEmail, currentEmail, code string,
	ttl, cooldown time.Duration,
	maxPerHour int,
	window time.Duration,
) (time.Duration, error) {
	if ttl <= 0 {
		ttl = defaultPhoneOTPTTL
	}
	if cooldown < 0 {
		cooldown = 0
	}
	if maxPerHour <= 0 {
		maxPerHour = defaultPhoneOTPMaxHr
	}
	if window <= 0 {
		window = time.Hour
	}

	res, err := s.savePhoneScript.Run(
		ctx,
		s.client,
		[]string{
			emailOTPKey(userID),
			emailOTPAttemptsKey(userID),
			emailOTPCooldownKey(userID),
			emailOTPHourlyKey(userID),
		},
		hashEmailOTP(userID, newEmail, currentEmail, code),
		ttl.Milliseconds(),
		cooldown.Milliseconds(),
		maxPerHour,
		window.Milliseconds(),
	).Int64Slice()
	if err != nil {
		return 0, fmt.Errorf("save email otp lua: %w", err)
	}
	retryAfter, mapErr := mapSavePhoneOTPResult(res)
	if errors.Is(mapErr, ErrPhoneOTPCooldown) {
		return retryAfter, ErrEmailOTPCooldown
	}
	if errors.Is(mapErr, ErrPhoneOTPRateLimitReached) {
		return retryAfter, ErrEmailOTPRateLimitReached
	}
	return retryAfter, mapErr
}

func (s *RedisStore) VerifyEmailOTP(ctx context.Context, userID, newEmail, currentEmail, code string, maxAttempts int) error {
	if maxAttempts <= 0 {
		maxAttempts = s.otpMaxAttempts
	}
	res, err := s.verifyPhoneScript.Run(
		ctx,
		s.client,
		[]string{emailOTPKey(userID), emailOTPAttemptsKey(userID)},
		hashEmailOTP(userID, newEmail, currentEmail, code),
		maxAttempts,
	).Int64()
	if err != nil {
		return fmt.Errorf("verify email otp lua: %w", err)
	}
	return mapVerifyOTPResult(res)
}

func (s *RedisStore) RollbackEmailOTP(ctx context.Context, userID, newEmail, currentEmail, code string) error {
	if _, err := s.rollbackPhoneScript.Run(
		ctx,
		s.client,
		[]string{
			emailOTPKey(userID),
			emailOTPAttemptsKey(userID),
			emailOTPCooldownKey(userID),
			emailOTPHourlyKey(userID),
		},
		hashEmailOTP(userID, newEmail, currentEmail, code),
	).Int64(); err != nil {
		return fmt.Errorf("rollback email otp lua: %w", err)
	}
	return nil
}

func (s *RedisStore) DeleteEmailOTP(ctx context.Context, userID string) error {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil
	}
	if err := s.client.Del(ctx, emailOTPKey(userID), emailOTPAttemptsKey(userID)).Err(); err != nil {
		return fmt.Errorf("delete email otp: %w", err)
	}
	return nil
}

func (s *RedisStore) SaveOTP(ctx context.Context, email, code string, ttl time.Duration) error {
	if ttl <= 0 {
		ttl = 10 * time.Minute
	}
	pipe := s.client.TxPipeline()
	pipe.Set(ctx, otpKey(email), hashOTP(email, code), ttl)
	pipe.Del(ctx, otpAttemptsKey(email))
	if _, err := pipe.Exec(ctx); err != nil {
		return fmt.Errorf("save otp: %w", err)
	}
	return nil
}

func (s *RedisStore) DeleteOTP(ctx context.Context, email string) error {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return nil
	}
	if err := s.client.Del(ctx, otpKey(email), otpAttemptsKey(email)).Err(); err != nil {
		return fmt.Errorf("delete otp: %w", err)
	}
	return nil
}

// HasActiveOTP reports whether a registration OTP for email still exists in Redis.
func (s *RedisStore) HasActiveOTP(ctx context.Context, email string) (bool, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return false, nil
	}
	exists, err := s.client.Exists(ctx, otpKey(email)).Result()
	if err != nil {
		return false, fmt.Errorf("check active otp: %w", err)
	}
	return exists > 0, nil
}

func (s *RedisStore) VerifyOTP(ctx context.Context, email, code string) error {
	res, err := s.verifyScript.Run(
		ctx,
		s.client,
		[]string{otpKey(email), otpAttemptsKey(email), otpResendKey(email)},
		hashOTP(email, code),
		s.otpMaxAttempts,
	).Int64()
	if err != nil {
		return fmt.Errorf("verify otp lua: %w", err)
	}
	return mapVerifyOTPResult(res)
}

func mapVerifyOTPResult(res int64) error {
	switch res {
	case 1:
		return nil
	case -1:
		return ErrOTPNotFound
	case -2:
		return ErrOTPTooManyAttempts
	default:
		return ErrOTPInvalid
	}
}

func (s *RedisStore) incrWithTTL(ctx context.Context, key string, ttl time.Duration) (int64, error) {
	ttlMs := ttl.Milliseconds()
	if ttlMs <= 0 {
		ttlMs = (time.Minute).Milliseconds()
	}
	return s.client.Eval(ctx, incrWithTTLScript, []string{key}, ttlMs).Int64()
}

func (s *RedisStore) IncrementOTPResend(ctx context.Context, email string, maxResends int) error {
	if maxResends <= 0 {
		maxResends = 3
	}
	key := otpResendKey(email)
	count, err := s.incrWithTTL(ctx, key, resendWindow)
	if err != nil {
		return fmt.Errorf("incr otp resend: %w", err)
	}
	if int(count) > maxResends {
		return ErrOTPResendLimitReached
	}
	return nil
}

func (s *RedisStore) IsLoginLocked(ctx context.Context, email string) (bool, error) {
	return s.isLocked(ctx, loginLockKey(email), "login")
}

func (s *RedisStore) RecordLoginFailure(ctx context.Context, email string, maxAttempts int, lockout time.Duration) (bool, int, error) {
	return s.recordFailure(ctx, loginFailKey(email), loginLockKey(email), "login", maxAttempts, lockout)
}

func (s *RedisStore) ClearLoginFailures(ctx context.Context, email string) error {
	return s.clearFailures(ctx, loginFailKey(email), loginLockKey(email))
}

func (s *RedisStore) IsPasswordChangeLocked(ctx context.Context, userID string) (bool, error) {
	return s.isLocked(ctx, passwordChangeLockKey(userID), "password change")
}

func (s *RedisStore) RecordPasswordChangeFailure(ctx context.Context, userID string, maxAttempts int, lockout time.Duration) (bool, int, error) {
	return s.recordFailure(ctx, passwordChangeFailKey(userID), passwordChangeLockKey(userID), "password change", maxAttempts, lockout)
}

func (s *RedisStore) ClearPasswordChangeFailures(ctx context.Context, userID string) error {
	return s.clearFailures(ctx, passwordChangeFailKey(userID), passwordChangeLockKey(userID))
}

func (s *RedisStore) isLocked(ctx context.Context, lockKey, label string) (bool, error) {
	exists, err := s.client.Exists(ctx, lockKey).Result()
	if err != nil {
		return false, fmt.Errorf("check %s lock: %w", label, err)
	}
	return exists > 0, nil
}

func (s *RedisStore) recordFailure(ctx context.Context, failKey, lockKey, label string, maxAttempts int, lockout time.Duration) (bool, int, error) {
	if maxAttempts <= 0 {
		maxAttempts = 5
	}
	if lockout <= 0 {
		lockout = 15 * time.Minute
	}

	count, err := s.incrWithTTL(ctx, failKey, lockout)
	if err != nil {
		return false, 0, fmt.Errorf("incr %s fail: %w", label, err)
	}
	if int(count) >= maxAttempts {
		if err := s.client.Set(ctx, lockKey, "1", lockout).Err(); err != nil {
			return false, int(count), fmt.Errorf("set %s lock: %w", label, err)
		}
		_ = s.client.Del(ctx, failKey).Err()
		return true, int(count), nil
	}
	return false, int(count), nil
}

func (s *RedisStore) clearFailures(ctx context.Context, failKey, lockKey string) error {
	return s.client.Del(ctx, failKey, lockKey).Err()
}

func (s *RedisStore) RevokeJTI(ctx context.Context, jti string, ttl time.Duration) error {
	if strings.TrimSpace(jti) == "" {
		return nil
	}
	if ttl <= 0 {
		ttl = 15 * time.Minute
	}
	return s.client.Set(ctx, revokedJTIKey(jti), "1", ttl).Err()
}

func (s *RedisStore) IsJTIRevoked(ctx context.Context, jti string) (bool, error) {
	if strings.TrimSpace(jti) == "" {
		return false, nil
	}
	exists, err := s.client.Exists(ctx, revokedJTIKey(jti)).Result()
	if err != nil {
		return false, fmt.Errorf("check revoked jti: %w", err)
	}
	return exists > 0, nil
}

func (s *RedisStore) IncrementPasswordResetRequest(ctx context.Context, email string, maxRequests int, window time.Duration) error {
	if maxRequests <= 0 {
		maxRequests = 3
	}
	if window <= 0 {
		window = time.Hour
	}
	key := passwordResetReqKey(email)
	count, err := s.incrWithTTL(ctx, key, window)
	if err != nil {
		return fmt.Errorf("incr password reset request: %w", err)
	}
	if int(count) > maxRequests {
		return ErrPasswordResetLimitReached
	}
	return nil
}

func (s *RedisStore) SetRevokedBefore(ctx context.Context, userID string, unixSec int64, ttl time.Duration) error {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil
	}
	if ttl <= 0 {
		ttl = 16 * time.Minute
	}
	if err := s.client.Set(ctx, revokedBeforeKey(userID), strconv.FormatInt(unixSec, 10), ttl).Err(); err != nil {
		return fmt.Errorf("set revoked_before: %w", err)
	}
	return nil
}

func (s *RedisStore) GetRevokedBefore(ctx context.Context, userID string) (int64, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return 0, nil
	}
	val, err := s.client.Get(ctx, revokedBeforeKey(userID)).Result()
	if errors.Is(err, redis.Nil) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("get revoked_before: %w", err)
	}
	ts, err := strconv.ParseInt(strings.TrimSpace(val), 10, 64)
	if err != nil {
		return 0, fmt.Errorf("parse revoked_before: %w", err)
	}
	return ts, nil
}

func (s *RedisStore) IsTokenRevoked(ctx context.Context, userID, jti string, issuedAt *time.Time) (bool, error) {
	userID = strings.TrimSpace(userID)
	jti = strings.TrimSpace(jti)
	if userID == "" && jti == "" {
		return false, nil
	}
	keys := make([]string, 0, 2)
	jtiIdx, userIdx := -1, -1
	if jti != "" {
		jtiIdx = len(keys)
		keys = append(keys, revokedJTIKey(jti))
	}
	if userID != "" {
		userIdx = len(keys)
		keys = append(keys, revokedBeforeKey(userID))
	}
	vals, err := s.client.MGet(ctx, keys...).Result()
	if err != nil {
		return false, fmt.Errorf("check token revocation: %w", err)
	}
	var jtiVal, revokedBeforeVal any
	if jtiIdx >= 0 && jtiIdx < len(vals) {
		jtiVal = vals[jtiIdx]
	}
	if userIdx >= 0 && userIdx < len(vals) {
		revokedBeforeVal = vals[userIdx]
	}
	return evalTokenRevocation(jtiVal, revokedBeforeVal, issuedAt)
}

func evalTokenRevocation(jtiVal, revokedBeforeVal any, issuedAt *time.Time) (bool, error) {
	if jtiVal != nil {
		return true, nil
	}
	if revokedBeforeVal == nil {
		return false, nil
	}
	raw, ok := revokedBeforeVal.(string)
	if !ok {
		return false, fmt.Errorf("unexpected revoked_before value type %T", revokedBeforeVal)
	}
	revokedBefore, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil {
		return false, fmt.Errorf("parse revoked_before: %w", err)
	}
	if issuedAt == nil {
		return true, nil
	}
	return issuedAt.Unix() <= revokedBefore, nil
}

func tokenSessionKey(jti string) string {
	return "user:token_session:" + strings.TrimSpace(jti)
}

type tokenSessionRecord struct {
	UserID    string `json:"user_id"`
	SessionID string `json:"session_id"`
}

func (s *RedisStore) SaveTokenSession(ctx context.Context, jti, userID, sessionID string, ttl time.Duration) error {
	jti = strings.TrimSpace(jti)
	userID = strings.TrimSpace(userID)
	sessionID = strings.TrimSpace(sessionID)
	if jti == "" || userID == "" || sessionID == "" {
		return errors.New("empty token session parameters")
	}
	if ttl <= 0 {
		ttl = 15 * time.Minute
	}
	raw, err := json.Marshal(tokenSessionRecord{
		UserID:    userID,
		SessionID: sessionID,
	})
	if err != nil {
		return fmt.Errorf("marshal token session: %w", err)
	}
	if err := s.client.Set(ctx, tokenSessionKey(jti), string(raw), ttl).Err(); err != nil {
		return fmt.Errorf("save token session: %w", err)
	}
	return nil
}

func (s *RedisStore) GetTokenSession(ctx context.Context, jti string) (string, string, error) {
	jti = strings.TrimSpace(jti)
	if jti == "" {
		return "", "", ErrTokenSessionNotFound
	}
	raw, err := s.client.Get(ctx, tokenSessionKey(jti)).Result()
	if errors.Is(err, redis.Nil) {
		return "", "", ErrTokenSessionNotFound
	}
	if err != nil {
		return "", "", fmt.Errorf("get token session: %w", err)
	}
	var rec tokenSessionRecord
	if err := json.Unmarshal([]byte(raw), &rec); err != nil {
		return "", "", ErrTokenSessionNotFound
	}
	rec.UserID = strings.TrimSpace(rec.UserID)
	rec.SessionID = strings.TrimSpace(rec.SessionID)
	if rec.UserID == "" || rec.SessionID == "" {
		return "", "", ErrTokenSessionNotFound
	}
	return rec.UserID, rec.SessionID, nil
}

func loginHandoffKey(codeHash string) string {
	return "user:login_handoff:" + strings.TrimSpace(codeHash)
}

func (s *RedisStore) SaveLoginHandoff(ctx context.Context, codeHash string, rec LoginHandoffRecord, ttl time.Duration) error {
	codeHash = strings.TrimSpace(codeHash)
	if codeHash == "" {
		return errors.New("empty handoff code hash")
	}
	if ttl <= 0 {
		ttl = 60 * time.Second
	}
	rec.UserID = strings.TrimSpace(rec.UserID)
	rec.TargetHost = strings.TrimSpace(rec.TargetHost)
	rec.SourceJTI = strings.TrimSpace(rec.SourceJTI)
	rec.SourceSessionID = strings.TrimSpace(rec.SourceSessionID)
	if !rec.SourceExpiresAt.IsZero() {
		rec.SourceExpiresAt = rec.SourceExpiresAt.UTC()
	}
	raw, err := json.Marshal(rec)
	if err != nil {
		return fmt.Errorf("marshal login handoff: %w", err)
	}
	if err := s.client.Set(ctx, loginHandoffKey(codeHash), string(raw), ttl).Err(); err != nil {
		return fmt.Errorf("save login handoff: %w", err)
	}
	return nil
}

func (s *RedisStore) ConsumeLoginHandoff(ctx context.Context, codeHash string) (LoginHandoffRecord, error) {
	codeHash = strings.TrimSpace(codeHash)
	if codeHash == "" {
		return LoginHandoffRecord{}, ErrLoginHandoffNotFound
	}
	raw, err := s.client.GetDel(ctx, loginHandoffKey(codeHash)).Result()
	if errors.Is(err, redis.Nil) {
		return LoginHandoffRecord{}, ErrLoginHandoffNotFound
	}
	if err != nil {
		return LoginHandoffRecord{}, fmt.Errorf("consume login handoff: %w", err)
	}
	var rec LoginHandoffRecord
	if err := json.Unmarshal([]byte(raw), &rec); err != nil {
		return LoginHandoffRecord{}, ErrLoginHandoffNotFound
	}
	return rec, nil
}

func (s *RedisStore) Ping(ctx context.Context) error {
	return s.client.Ping(ctx).Err()
}
