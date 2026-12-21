package middleware

import (
	"context"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
	"github.com/redis/go-redis/v9"
)

const slidingWindowScript = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry_ms = window
  if #oldest >= 2 then
    retry_ms = math.max(1000, (tonumber(oldest[2]) + window) - now)
  end
  return {0, count, retry_ms}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, count + 1, 0}
`

// RateLimitResult captures the outcome of a rate limit check.
type RateLimitResult struct {
	Allowed    bool
	Remaining  int
	RetryAfter time.Duration
}

// RateLimiter checks whether a key is within limit over window.
type RateLimiter interface {
	Allow(ctx context.Context, key string, limit int, window time.Duration) (RateLimitResult, error)
}

// RedisRateLimiter implements atomic sliding-window rate limiting on Redis via Lua.
type RedisRateLimiter struct {
	client *redis.Client
	script *redis.Script
	nowFn  func() time.Time
}

// NewRedisRateLimiter creates a Redis sliding-window rate limiter.
func NewRedisRateLimiter(client *redis.Client) *RedisRateLimiter {
	return &RedisRateLimiter{
		client: client,
		script: redis.NewScript(slidingWindowScript),
		nowFn:  time.Now,
	}
}

func (l *RedisRateLimiter) Allow(ctx context.Context, key string, limit int, window time.Duration) (RateLimitResult, error) {
	if limit <= 0 {
		return RateLimitResult{Allowed: true, Remaining: 0}, nil
	}
	if window <= 0 {
		window = time.Minute
	}
	nowMS := l.nowFn().UTC().UnixMilli()
	member := fmt.Sprintf("%d-%s", nowMS, uuid.NewString())

	raw, err := l.script.Run(ctx, l.client, []string{key}, nowMS, window.Milliseconds(), limit, member).Int64Slice()
	if err != nil {
		return RateLimitResult{}, fmt.Errorf("run rate limit lua: %w", err)
	}
	if len(raw) < 3 {
		return RateLimitResult{}, fmt.Errorf("unexpected rate limit lua response length: %d", len(raw))
	}

	allowed := raw[0] == 1
	count := int(raw[1])
	retryMS := raw[2]
	remaining := limit - count
	if remaining < 0 {
		remaining = 0
	}
	return RateLimitResult{
		Allowed:    allowed,
		Remaining:  remaining,
		RetryAfter: time.Duration(retryMS) * time.Millisecond,
	}, nil
}

// RateLimitByIP enforces per-IP rate limiting (disabled when limitPerMin <= 0).
// On GET/HEAD requests, when the direct TCP peer belongs to tp, the request carries neither
// X-Forwarded-For nor X-Real-IP (server-side BFF calls not tied to a single visitor), and
// bffLimitPerMin > 0, a dedicated "rl:bff:<peer>" bucket is enforced with that limit instead of
// "rl:ip:<ip>". Non-GET/HEAD methods always stay on "rl:ip:<ip>" with limitPerMin (fail-closed).
func RateLimitByIP(
	limiter RateLimiter,
	limitPerMin int,
	log *slog.Logger,
	tp *TrustedProxies,
	bffLimitPerMin ...int,
) func(http.Handler) http.Handler {
	bffLimit := 0
	if len(bffLimitPerMin) > 0 {
		bffLimit = bffLimitPerMin[0]
	}
	return rateLimitMiddlewareWithLimit(limiter, limitPerMin, time.Minute, log, func(r *http.Request) (string, int) {
		if bffLimit > 0 {
			if peer, ok := bffServerSidePeer(r, tp); ok {
				return "rl:bff:" + peer, bffLimit
			}
		}
		return "rl:ip:" + tp.ClientIP(r), limitPerMin
	})
}

func bffServerSidePeer(r *http.Request, tp *TrustedProxies) (string, bool) {
	if r == nil || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
		return "", false
	}
	if hasForwardedIPHeaders(r) {
		return "", false
	}
	return tp.TrustedPeerIP(r)
}

func hasForwardedIPHeaders(r *http.Request) bool {
	if r == nil {
		return false
	}
	return len(r.Header.Values("X-Forwarded-For")) > 0 || len(r.Header.Values("X-Real-IP")) > 0
}

// RateLimitByUser enforces per-authenticated-user rate limiting (disabled when limitPerMin <= 0).
func RateLimitByUser(limiter RateLimiter, limitPerMin int, log *slog.Logger) func(http.Handler) http.Handler {
	return rateLimitMiddleware(limiter, limitPerMin, time.Minute, log, func(r *http.Request) string {
		if uid := auth.UserIDFromContext(r.Context()); uid != "" {
			return "rl:user:" + uid
		}
		return ""
	})
}

// RateLimitFlashSale enforces stricter rate limits on flash-sale routes (disabled when limitPerMin <= 0).
// On anonymous GET/HEAD requests, when the direct TCP peer belongs to tp, the request carries neither
// X-Forwarded-For nor X-Real-IP (BFF server-side calls), and bffLimitPerMin > 0, it uses a
// dedicated "rl:flash:bff:<peer>" bucket with that limit; authenticated callers, non-GET/HEAD
// methods, and requests with forwarded IP headers keep the standard user/IP bucket and limitPerMin.
func RateLimitFlashSale(
	limiter RateLimiter,
	limitPerMin int,
	log *slog.Logger,
	tp *TrustedProxies,
	bffLimitPerMin ...int,
) func(http.Handler) http.Handler {
	bffLimit := 0
	if len(bffLimitPerMin) > 0 {
		bffLimit = bffLimitPerMin[0]
	}
	return rateLimitMiddlewareWithLimit(limiter, limitPerMin, time.Minute, log, func(r *http.Request) (string, int) {
		if uid := auth.UserIDFromContext(r.Context()); uid != "" {
			return "rl:flash:user:" + uid, limitPerMin
		}
		if bffLimit > 0 {
			if peer, ok := bffServerSidePeer(r, tp); ok {
				return "rl:flash:bff:" + peer, bffLimit
			}
		}
		return "rl:flash:ip:" + tp.ClientIP(r), limitPerMin
	})
}

// AllowFlashCheckout enforces a dedicated per-user sliding-window rate limit on POST /api/v1/checkout
// when the request contains at least one flash_sale_item_id (`rl:flash_checkout:user:<uid>` — UC-B16).
// Returns false after writing HTTP 429 RATE_LIMITED + Retry-After when exceeded.
func AllowFlashCheckout(
	w http.ResponseWriter,
	r *http.Request,
	limiter RateLimiter,
	limitPerMin int,
	log *slog.Logger,
) bool {
	if limiter == nil || limitPerMin <= 0 {
		return true
	}
	uid := auth.UserIDFromContext(r.Context())
	if uid == "" {
		return true
	}
	key := "rl:flash_checkout:user:" + uid
	res, err := limiter.Allow(r.Context(), key, limitPerMin, time.Minute)
	if err != nil {
		if log != nil {
			log.WarnContext(r.Context(), "flash checkout rate limiter unavailable, failing open", slog.String("error", err.Error()))
		}
		return true
	}
	w.Header().Set("X-RateLimit-Limit", strconv.Itoa(limitPerMin))
	w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(res.Remaining))
	if !res.Allowed {
		retrySec := int(math.Ceil(res.RetryAfter.Seconds()))
		if retrySec < 1 {
			retrySec = 1
		}
		w.Header().Set("Retry-After", strconv.Itoa(retrySec))
		httpx.WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "rate limit exceeded, please retry later")
		return false
	}
	return true
}

// RateLimitAuth enforces tighter per-IP rate limiting on sensitive auth endpoints.
// An optional bucket name isolates separate auth groups ("rl:auth:<bucket>:ip:<ip>").
// When omitted, login/register/OTP/refresh paths use "rl:auth:login:ip:<ip>" while
// forgot/reset-password (and generic paths) keep "rl:auth:ip:<ip>", so public auth
// traffic cannot exhaust the tighter password-recovery quota.
func RateLimitAuth(limiter RateLimiter, limitPerMin int, log *slog.Logger, tp *TrustedProxies, bucket ...string) func(http.Handler) http.Handler {
	explicitBucket := ""
	if len(bucket) > 0 {
		explicitBucket = strings.TrimSpace(bucket[0])
	}
	return rateLimitMiddleware(limiter, limitPerMin, time.Minute, log, func(r *http.Request) string {
		ip := tp.ClientIP(r)
		if explicitBucket != "" {
			return "rl:auth:" + explicitBucket + ":ip:" + ip
		}
		if isAuthLoginPath(r) {
			return "rl:auth:login:ip:" + ip
		}
		return "rl:auth:ip:" + ip
	})
}

func isAuthLoginPath(r *http.Request) bool {
	if r == nil || r.URL == nil {
		return false
	}
	switch r.URL.Path {
	case "/api/v1/auth/register",
		"/api/v1/auth/verify-otp",
		"/api/v1/auth/resend-otp",
		"/api/v1/auth/login",
		"/api/v1/auth/refresh",
		"/api/v1/auth/google",
		"/api/v1/auth/facebook",
		"/api/v1/auth/handoff/redeem":
		return true
	default:
		return false
	}
}

// RateLimitWebhook enforces a dedicated per-IP rate limit on /webhooks/* routes.
func RateLimitWebhook(limiter RateLimiter, limitPerMin int, log *slog.Logger, tp *TrustedProxies) func(http.Handler) http.Handler {
	return rateLimitMiddleware(limiter, limitPerMin, time.Minute, log, func(r *http.Request) string {
		return "rl:webhook:ip:" + tp.ClientIP(r)
	})
}

// RateLimitBankOTP enforces a dedicated per-user rate limit on seller bank-account OTP endpoints
// (disabled when limitPerMin <= 0).
func RateLimitBankOTP(limiter RateLimiter, limitPerMin int, log *slog.Logger) func(http.Handler) http.Handler {
	return rateLimitMiddleware(limiter, limitPerMin, time.Minute, log, func(r *http.Request) string {
		if uid := auth.UserIDFromContext(r.Context()); uid != "" {
			return "rl:bank_otp:user:" + uid
		}
		return ""
	})
}

// RateLimitPhoneOTP enforces a dedicated per-user rate limit on buyer phone OTP endpoints
// using a Redis key namespace separate from general user, auth, and bank-OTP buckets (E19).
func RateLimitPhoneOTP(limiter RateLimiter, limitPerMin int, log *slog.Logger) func(http.Handler) http.Handler {
	return rateLimitMiddleware(limiter, limitPerMin, time.Minute, log, func(r *http.Request) string {
		if uid := auth.UserIDFromContext(r.Context()); uid != "" {
			return "rl:phone_otp:user:" + uid
		}
		return ""
	})
}

// RateLimitPasswordChange enforces a dedicated per-user rate limit on POST /api/v1/users/me/password
// using a Redis key namespace separate from IP-based RateLimitAuth (forgot/reset password) so users
// sharing a BFF or NAT IP cannot cross-throttle each other (disabled when limitPer15Min <= 0).
func RateLimitPasswordChange(limiter RateLimiter, limitPer15Min int, log *slog.Logger) func(http.Handler) http.Handler {
	return rateLimitMiddleware(limiter, limitPer15Min, 15*time.Minute, log, func(r *http.Request) string {
		if uid := auth.UserIDFromContext(r.Context()); uid != "" {
			return "rl:pw_change:user:" + uid
		}
		return ""
	})
}

// RateLimitShippingFee enforces rate limiting on public/optional-auth POST /shipping/calculate-fee:
// anonymous callers are keyed by client IP, while authenticated callers are keyed by user ID so
// multiple buyers sharing a NAT/office IP do not block each other at checkout (E17 / E17-bis).
func RateLimitShippingFee(limiter RateLimiter, limitPerMin int, log *slog.Logger, tp *TrustedProxies) func(http.Handler) http.Handler {
	return rateLimitMiddleware(limiter, limitPerMin, time.Minute, log, func(r *http.Request) string {
		if uid := auth.UserIDFromContext(r.Context()); uid != "" {
			return "rl:shipping_fee:user:" + uid
		}
		return "rl:shipping_fee:ip:" + tp.ClientIP(r)
	})
}

// NormalizeOrderLookupCode normalizes an order_code for per-code rate-limit bucketing (G7).
func NormalizeOrderLookupCode(raw string) string {
	return strings.ToUpper(strings.TrimSpace(raw))
}

const maxOrderLookupCodeLen = 128

// RateLimitOrderLookupIP enforces the per-IP sliding-window limit on public POST /api/v1/orders/lookup (G7):
// `rl:order_lookup:ip:<ip>` (ipLimitPerMin / 1m). Tripping the limit returns HTTP 429 RATE_LIMIT_EXCEEDED + Retry-After.
// Per-order-code limiting is checked via AllowOrderLookupCode inside the handler after decoding the JSON body once.
func RateLimitOrderLookupIP(
	limiter RateLimiter,
	ipLimitPerMin int,
	log *slog.Logger,
	tp *TrustedProxies,
) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		if limiter == nil || ipLimitPerMin <= 0 {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ipKey := "rl:order_lookup:ip:" + tp.ClientIP(r)
			if !checkOrderLookupLimit(w, r, limiter, ipKey, ipLimitPerMin, time.Minute, log) {
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// AllowOrderLookupCode enforces the per-order-code sliding-window limit on the exact order_code
// decoded by the lookup handler (G7): `rl:order_lookup:code:<normalized_code>` (codeLimitPer10Min / 10m).
// Returns false after writing the HTTP error response if rejected.
func AllowOrderLookupCode(
	w http.ResponseWriter,
	r *http.Request,
	limiter RateLimiter,
	codeLimitPer10Min int,
	orderCode string,
	log *slog.Logger,
) bool {
	normCode := NormalizeOrderLookupCode(orderCode)
	if normCode == "" {
		return true
	}
	if len(normCode) > maxOrderLookupCodeLen {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "order_code exceeds maximum length")
		return false
	}
	if limiter == nil || codeLimitPer10Min <= 0 {
		return true
	}
	codeKey := "rl:order_lookup:code:" + normCode
	return checkOrderLookupLimit(w, r, limiter, codeKey, codeLimitPer10Min, 10*time.Minute, log)
}

func checkOrderLookupLimit(
	w http.ResponseWriter,
	r *http.Request,
	limiter RateLimiter,
	key string,
	limit int,
	window time.Duration,
	log *slog.Logger,
) bool {
	res, err := limiter.Allow(r.Context(), key, limit, window)
	if err != nil {
		if log != nil {
			log.WarnContext(r.Context(), "order lookup rate limiter unavailable, failing open", slog.String("error", err.Error()))
		}
		return true
	}

	w.Header().Set("X-RateLimit-Limit", strconv.Itoa(limit))
	w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(res.Remaining))

	if !res.Allowed {
		retrySec := int(math.Ceil(res.RetryAfter.Seconds()))
		if retrySec < 1 {
			retrySec = 1
		}
		w.Header().Set("Retry-After", strconv.Itoa(retrySec))
		httpx.WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMIT_EXCEEDED", "rate limit exceeded, please retry later")
		return false
	}
	return true
}

func rateLimitMiddleware(
	limiter RateLimiter,
	limit int,
	window time.Duration,
	log *slog.Logger,
	keyFn func(*http.Request) string,
) func(http.Handler) http.Handler {
	return rateLimitMiddlewareWithLimit(limiter, limit, window, log, func(r *http.Request) (string, int) {
		return keyFn(r), limit
	})
}

func rateLimitMiddlewareWithLimit(
	limiter RateLimiter,
	defaultLimit int,
	window time.Duration,
	log *slog.Logger,
	targetFn func(*http.Request) (string, int),
) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		if limiter == nil || defaultLimit <= 0 {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			key, limit := targetFn(r)
			if key == "" || limit <= 0 {
				next.ServeHTTP(w, r)
				return
			}

			res, err := limiter.Allow(r.Context(), key, limit, window)
			if err != nil {
				if log != nil {
					log.WarnContext(r.Context(), "rate limiter unavailable, failing open", slog.String("error", err.Error()))
				}
				next.ServeHTTP(w, r)
				return
			}

			w.Header().Set("X-RateLimit-Limit", strconv.Itoa(limit))
			w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(res.Remaining))

			if !res.Allowed {
				retrySec := int(math.Ceil(res.RetryAfter.Seconds()))
				if retrySec < 1 {
					retrySec = 1
				}
				w.Header().Set("Retry-After", strconv.Itoa(retrySec))
				httpx.WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "rate limit exceeded, please retry later")
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}
