package tools

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

const defaultPendingCartTTL = 10 * time.Minute

// PendingCartAction represents a server-side pending add_to_cart confirmation bound
// to a specific canonical SKU ID and quantity.
type PendingCartAction struct {
	SKUID    string
	Quantity int32
}

// PendingCartStore stores and atomically consumes pending add_to_cart confirmations
// scoped by (user_id, shop_id).
type PendingCartStore interface {
	SavePendingCart(ctx context.Context, userID, shopID string, action PendingCartAction, ttl time.Duration) error
	ConsumePendingCart(ctx context.Context, userID, shopID string, expected PendingCartAction) (bool, error)
}

func pendingCartKey(userID, shopID string) string {
	uid := strings.TrimSpace(userID)
	sid := strings.TrimSpace(shopID)
	if sid == "" {
		sid = "_global"
	}
	return "assistant:pending_cart:" + uid + ":" + sid
}

func encodePendingCartAction(a PendingCartAction) string {
	return strings.TrimSpace(a.SKUID) + "\x00" + strconv.FormatInt(int64(a.Quantity), 10)
}

// consumePendingCartScript atomically checks whether the stored pending cart action matches
// ARGV[1] and deletes it in a single Redis round-trip so confirmation is strictly single-use.
var consumePendingCartScript = redis.NewScript(`
local cur = redis.call('GET', KEYS[1])
if not cur or cur ~= ARGV[1] then
  return 0
end
redis.call('DEL', KEYS[1])
return 1
`)

// RedisPendingCartStore implements PendingCartStore backed by Redis with atomic Lua consumption.
type RedisPendingCartStore struct {
	client *redis.Client
}

// NewRedisPendingCartStore creates a Redis-backed PendingCartStore.
func NewRedisPendingCartStore(client *redis.Client) *RedisPendingCartStore {
	return &RedisPendingCartStore{client: client}
}

func (s *RedisPendingCartStore) SavePendingCart(ctx context.Context, userID, shopID string, action PendingCartAction, ttl time.Duration) error {
	if s == nil || s.client == nil {
		return errors.New("redis pending cart store not initialized")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(action.SKUID) == "" || action.Quantity <= 0 {
		return errors.New("invalid pending cart action")
	}
	if ttl <= 0 {
		ttl = defaultPendingCartTTL
	}
	if err := s.client.Set(ctx, pendingCartKey(userID, shopID), encodePendingCartAction(action), ttl).Err(); err != nil {
		return fmt.Errorf("save pending cart action: %w", err)
	}
	return nil
}

func (s *RedisPendingCartStore) ConsumePendingCart(ctx context.Context, userID, shopID string, expected PendingCartAction) (bool, error) {
	if s == nil || s.client == nil {
		return false, errors.New("redis pending cart store not initialized")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(expected.SKUID) == "" || expected.Quantity <= 0 {
		return false, nil
	}
	res, err := consumePendingCartScript.Run(
		ctx,
		s.client,
		[]string{pendingCartKey(userID, shopID)},
		encodePendingCartAction(expected),
	).Int64()
	if err != nil {
		return false, fmt.Errorf("consume pending cart action: %w", err)
	}
	return res == 1, nil
}

type memoryPendingCartEntry struct {
	value     string
	expiresAt time.Time
}

// MemoryPendingCartStore is a thread-safe in-memory PendingCartStore used in standalone
// dev mode, unit tests, and offline evaluations.
type MemoryPendingCartStore struct {
	mu    sync.Mutex
	items map[string]memoryPendingCartEntry
	now   func() time.Time
}

// NewMemoryPendingCartStore constructs an in-memory PendingCartStore.
func NewMemoryPendingCartStore(now func() time.Time) *MemoryPendingCartStore {
	if now == nil {
		now = time.Now
	}
	return &MemoryPendingCartStore{
		items: make(map[string]memoryPendingCartEntry),
		now:   now,
	}
}

func (m *MemoryPendingCartStore) SavePendingCart(_ context.Context, userID, shopID string, action PendingCartAction, ttl time.Duration) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(action.SKUID) == "" || action.Quantity <= 0 {
		return errors.New("invalid pending cart action")
	}
	if ttl <= 0 {
		ttl = defaultPendingCartTTL
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.items[pendingCartKey(userID, shopID)] = memoryPendingCartEntry{
		value:     encodePendingCartAction(action),
		expiresAt: m.now().Add(ttl),
	}
	return nil
}

func (m *MemoryPendingCartStore) ConsumePendingCart(_ context.Context, userID, shopID string, expected PendingCartAction) (bool, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(expected.SKUID) == "" || expected.Quantity <= 0 {
		return false, nil
	}
	key := pendingCartKey(userID, shopID)
	want := encodePendingCartAction(expected)

	m.mu.Lock()
	defer m.mu.Unlock()
	entry, ok := m.items[key]
	if !ok {
		return false, nil
	}
	if !m.now().Before(entry.expiresAt) {
		delete(m.items, key)
		return false, nil
	}
	if entry.value != want {
		return false, nil
	}
	delete(m.items, key)
	return true, nil
}
