package service

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

const (
	handoffLockTTL          = 30 * time.Second
	handoffLockWaitMax      = 2 * time.Second
	handoffLockPollInterval = 50 * time.Millisecond
)

// HandoffLocker serializes concurrent handoff creation for the same (user_id, shop_id)
// so parallel button/text requests do not send duplicate chat summaries or save duplicate tickets.
type HandoffLocker interface {
	AcquireHandoffLock(ctx context.Context, userID, shopID string, ttl time.Duration) (token string, acquired bool, err error)
	ReleaseHandoffLock(ctx context.Context, userID, shopID, token string) error
}

func handoffLockKey(userID, shopID string) string {
	return "assistant:handoff:lock:" + strings.TrimSpace(userID) + ":" + strings.TrimSpace(shopID)
}

// releaseHandoffLockScript deletes the lock key only when the stored token matches
// the caller's token so a slow caller can never release another caller's lock.
var releaseHandoffLockScript = redis.NewScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`)

// RedisHandoffLocker implements HandoffLocker via Redis SET NX with TTL.
type RedisHandoffLocker struct {
	rdb *redis.Client
}

// NewRedisHandoffLocker wraps an existing Redis client. Returns untyped nil when rdb is nil
// so callers can safely assign the result to Deps.HandoffLocker without a typed-nil interface.
func NewRedisHandoffLocker(rdb *redis.Client) HandoffLocker {
	if rdb == nil {
		return nil
	}
	return &RedisHandoffLocker{rdb: rdb}
}

func (l *RedisHandoffLocker) AcquireHandoffLock(ctx context.Context, userID, shopID string, ttl time.Duration) (string, bool, error) {
	if l == nil || l.rdb == nil {
		return "", true, nil
	}
	if ttl <= 0 {
		ttl = handoffLockTTL
	}
	token := uuid.NewString()
	ok, err := l.rdb.SetNX(ctx, handoffLockKey(userID, shopID), token, ttl).Result()
	if err != nil {
		return "", false, err
	}
	if !ok {
		return "", false, nil
	}
	return token, true, nil
}

func (l *RedisHandoffLocker) ReleaseHandoffLock(ctx context.Context, userID, shopID, token string) error {
	if l == nil || l.rdb == nil || token == "" {
		return nil
	}
	return releaseHandoffLockScript.Run(ctx, l.rdb, []string{handoffLockKey(userID, shopID)}, token).Err()
}
