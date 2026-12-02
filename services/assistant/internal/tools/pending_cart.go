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
	TakePendingCart(ctx context.Context, userID, shopID string) (PendingCartAction, bool, error)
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

func decodePendingCartAction(raw string) (PendingCartAction, bool) {
	skuID, qtyStr, ok := strings.Cut(raw, "\x00")
	if !ok {
		return PendingCartAction{}, false
	}
	skuID = strings.TrimSpace(skuID)
	qty, err := strconv.ParseInt(strings.TrimSpace(qtyStr), 10, 32)
	if skuID == "" || err != nil || qty <= 0 {
		return PendingCartAction{}, false
	}
	return PendingCartAction{
		SKUID:    skuID,
		Quantity: int32(qty),
	}, true
}

// takePendingCartScript atomically fetches and deletes the stored pending cart action
// in a single Redis round-trip so server-side confirmation is strictly single-use.
var takePendingCartScript = redis.NewScript(`
local cur = redis.call('GET', KEYS[1])
if not cur then
  return ''
end
redis.call('DEL', KEYS[1])
return cur
`)

// RedisPendingCartStore implements PendingCartStore backed by Redis with atomic Lua GET+DEL.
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

func (s *RedisPendingCartStore) TakePendingCart(ctx context.Context, userID, shopID string) (PendingCartAction, bool, error) {
	if s == nil || s.client == nil {
		return PendingCartAction{}, false, errors.New("redis pending cart store not initialized")
	}
	if strings.TrimSpace(userID) == "" {
		return PendingCartAction{}, false, nil
	}
	raw, err := takePendingCartScript.Run(
		ctx,
		s.client,
		[]string{pendingCartKey(userID, shopID)},
	).Text()
	if err != nil {
		return PendingCartAction{}, false, fmt.Errorf("take pending cart action: %w", err)
	}
	if raw == "" {
		return PendingCartAction{}, false, nil
	}
	action, valid := decodePendingCartAction(raw)
	if !valid {
		return PendingCartAction{}, false, nil
	}
	return action, true, nil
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

func (m *MemoryPendingCartStore) TakePendingCart(_ context.Context, userID, shopID string) (PendingCartAction, bool, error) {
	if strings.TrimSpace(userID) == "" {
		return PendingCartAction{}, false, nil
	}
	key := pendingCartKey(userID, shopID)

	m.mu.Lock()
	defer m.mu.Unlock()
	entry, ok := m.items[key]
	if !ok {
		return PendingCartAction{}, false, nil
	}
	delete(m.items, key)
	if !m.now().Before(entry.expiresAt) {
		return PendingCartAction{}, false, nil
	}
	action, valid := decodePendingCartAction(entry.value)
	if !valid {
		return PendingCartAction{}, false, nil
	}
	return action, true, nil
}
