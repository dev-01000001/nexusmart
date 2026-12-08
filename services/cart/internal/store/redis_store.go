package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	cartKeyPrefix = "cart:"
	defaultTTL    = 30 * 24 * time.Hour
)

// ErrCartLimitExceeded is returned when adding a distinct SKU would exceed the maximum cart SKU cap (M-12).
var ErrCartLimitExceeded = errors.New("cart distinct SKU limit exceeded")

// Item is the JSON payload stored per SKU field inside Redis hash cart:<user_id>.
type Item struct {
	Quantity      int32 `json:"quantity"`
	AddedPriceVND int64 `json:"added_price_vnd"`
	Selected      bool  `json:"selected"`
}

// Store defines cart persistence operations.
type Store interface {
	GetAll(ctx context.Context, userID string) (map[string]Item, error)
	Get(ctx context.Context, userID, skuID string) (Item, bool, error)
	Set(ctx context.Context, userID, skuID string, item Item) error
	AddItemAtomic(ctx context.Context, userID, skuID string, deltaQty, maxAvail int32, livePriceVND int64, maxDistinctSKUs int) (Item, bool, error)
	UpdateItemQtyAtomic(ctx context.Context, userID, skuID string, qty, maxAvail int32, livePriceVND int64, maxDistinctSKUs int) (Item, bool, error)
	SetSelected(ctx context.Context, userID string, skuIDs []string, selected bool) error
	Delete(ctx context.Context, userID string, skuIDs ...string) error
	ClearAll(ctx context.Context, userID string) error
	Ping(ctx context.Context) error
}

// addItemAtomicScript atomically increments an item's quantity in Redis hash `cart:<user_id>`,
// enforcing maxDistinctSKUs for new SKUs, preserving added_price_vnd, clamping to maxAvail,
// and refreshing key TTL without lost updates (M-12).
var addItemAtomicScript = redis.NewScript(`
local key = KEYS[1]
local sku = ARGV[1]
local delta = tonumber(ARGV[2])
local maxAvail = tonumber(ARGV[3])
local livePrice = tonumber(ARGV[4])
local maxSKUs = tonumber(ARGV[5])
local ttl = tonumber(ARGV[6])
local maxInt32 = 2147483647

local raw = redis.call("HGET", key, sku)
local existingQty = 0
local addedPrice = livePrice
local existed = false
if raw then
	local ok, obj = pcall(cjson.decode, raw)
	if ok and type(obj) == "table" and tonumber(obj.quantity or 0) > 0 then
		existed = true
		existingQty = tonumber(obj.quantity)
		if tonumber(obj.added_price_vnd or 0) > 0 then
			addedPrice = tonumber(obj.added_price_vnd)
		end
	end
end

if (not existed) and maxSKUs > 0 then
	local curLen = tonumber(redis.call("HLEN", key))
	if curLen >= maxSKUs then
		return { -1, 0, 0, 0 }
	end
end

local desired = existingQty + delta
local clamped = 0
if desired > maxAvail then
	desired = maxAvail
	clamped = 1
end
if desired > maxInt32 then
	desired = maxInt32
	clamped = 1
end

local payload = cjson.encode({
	quantity = desired,
	added_price_vnd = addedPrice,
	selected = true,
})
redis.call("HSET", key, sku, payload)
if ttl and ttl > 0 then
	redis.call("EXPIRE", key, ttl)
end
return { desired, clamped, addedPrice, 1 }
`)

// updateItemQtyAtomicScript atomically updates an item's quantity in Redis hash `cart:<user_id>`,
// preserving concurrent `selected` flag updates and added_price_vnd while enforcing maxDistinctSKUs (M-12).
var updateItemQtyAtomicScript = redis.NewScript(`
local key = KEYS[1]
local sku = ARGV[1]
local desired = tonumber(ARGV[2])
local maxAvail = tonumber(ARGV[3])
local livePrice = tonumber(ARGV[4])
local maxSKUs = tonumber(ARGV[5])
local ttl = tonumber(ARGV[6])
local maxInt32 = 2147483647

local raw = redis.call("HGET", key, sku)
local addedPrice = livePrice
local selected = true
local existed = false
if raw then
	local ok, obj = pcall(cjson.decode, raw)
	if ok and type(obj) == "table" and tonumber(obj.quantity or 0) > 0 then
		existed = true
		if tonumber(obj.added_price_vnd or 0) > 0 then
			addedPrice = tonumber(obj.added_price_vnd)
		end
		if obj.selected ~= nil then
			selected = obj.selected == true
		end
	end
end

if (not existed) and maxSKUs > 0 then
	local curLen = tonumber(redis.call("HLEN", key))
	if curLen >= maxSKUs then
		return { -1, 0, 0, 0 }
	end
end

local clamped = 0
if desired > maxAvail then
	desired = maxAvail
	clamped = 1
end
if desired > maxInt32 then
	desired = maxInt32
	clamped = 1
end

local payload = cjson.encode({
	quantity = desired,
	added_price_vnd = addedPrice,
	selected = selected,
})
redis.call("HSET", key, sku, payload)
if ttl and ttl > 0 then
	redis.call("EXPIRE", key, ttl)
end
local selNum = 0
if selected then
	selNum = 1
end
return { desired, clamped, addedPrice, selNum }
`)

// setItemsSelectedScript atomically updates the `selected` flag on existing cart items
// inside Redis hash `cart:<user_id>` without clobbering concurrent quantity/price updates
// and silently ignoring SKUs not present in the hash.
var setItemsSelectedScript = redis.NewScript(`
local key = KEYS[1]
local selected = ARGV[1] == "1"
local ttl = tonumber(ARGV[2])
local updated = 0
for i = 3, #ARGV do
	local sku = ARGV[i]
	local raw = redis.call("HGET", key, sku)
	if raw then
		local ok, obj = pcall(cjson.decode, raw)
		if ok and type(obj) == "table" and tonumber(obj.quantity or 0) > 0 then
			obj.selected = selected
			redis.call("HSET", key, sku, cjson.encode(obj))
			updated = updated + 1
		end
	end
end
if updated > 0 and ttl and ttl > 0 then
	redis.call("EXPIRE", key, ttl)
end
return updated
`)

// RedisStore stores buyer carts in Redis hashes keyed by cart:<user_id>.
type RedisStore struct {
	client redis.UniversalClient
	ttl    time.Duration
}

// NewRedisStore creates a RedisStore backed by go-redis/v9.
func NewRedisStore(client redis.UniversalClient) *RedisStore {
	return &RedisStore{
		client: client,
		ttl:    defaultTTL,
	}
}

func cartKey(userID string) string {
	return cartKeyPrefix + userID
}

func (s *RedisStore) Ping(ctx context.Context) error {
	return s.client.Ping(ctx).Err()
}

func (s *RedisStore) GetAll(ctx context.Context, userID string) (map[string]Item, error) {
	raw, err := s.client.HGetAll(ctx, cartKey(userID)).Result()
	if err != nil {
		return nil, fmt.Errorf("redis hgetall cart: %w", err)
	}
	items := make(map[string]Item, len(raw))
	for skuID, payload := range raw {
		var it Item
		if err := json.Unmarshal([]byte(payload), &it); err != nil {
			continue
		}
		if it.Quantity <= 0 {
			continue
		}
		items[skuID] = it
	}
	return items, nil
}

func (s *RedisStore) Get(ctx context.Context, userID, skuID string) (Item, bool, error) {
	raw, err := s.client.HGet(ctx, cartKey(userID), skuID).Result()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return Item{}, false, nil
		}
		return Item{}, false, fmt.Errorf("redis hget cart item: %w", err)
	}
	var it Item
	if err := json.Unmarshal([]byte(raw), &it); err != nil {
		return Item{}, false, nil
	}
	if it.Quantity <= 0 {
		return Item{}, false, nil
	}
	return it, true, nil
}

func (s *RedisStore) Set(ctx context.Context, userID, skuID string, item Item) error {
	payload, err := json.Marshal(item)
	if err != nil {
		return fmt.Errorf("marshal cart item: %w", err)
	}
	key := cartKey(userID)
	pipe := s.client.Pipeline()
	pipe.HSet(ctx, key, skuID, string(payload))
	pipe.Expire(ctx, key, s.ttl)
	if _, err := pipe.Exec(ctx); err != nil {
		return fmt.Errorf("redis hset cart item: %w", err)
	}
	return nil
}

func (s *RedisStore) AddItemAtomic(
	ctx context.Context,
	userID, skuID string,
	deltaQty, maxAvail int32,
	livePriceVND int64,
	maxDistinctSKUs int,
) (Item, bool, error) {
	return s.runAtomicQtyScript(ctx, addItemAtomicScript, userID, skuID, deltaQty, maxAvail, livePriceVND, maxDistinctSKUs)
}

func (s *RedisStore) UpdateItemQtyAtomic(
	ctx context.Context,
	userID, skuID string,
	qty, maxAvail int32,
	livePriceVND int64,
	maxDistinctSKUs int,
) (Item, bool, error) {
	return s.runAtomicQtyScript(ctx, updateItemQtyAtomicScript, userID, skuID, qty, maxAvail, livePriceVND, maxDistinctSKUs)
}

func (s *RedisStore) runAtomicQtyScript(
	ctx context.Context,
	script *redis.Script,
	userID, skuID string,
	qty, maxAvail int32,
	livePriceVND int64,
	maxDistinctSKUs int,
) (Item, bool, error) {
	ttlSecs := int64(s.ttl / time.Second)
	res, err := script.Run(
		ctx,
		s.client,
		[]string{cartKey(userID)},
		skuID,
		int64(qty),
		int64(maxAvail),
		livePriceVND,
		int64(maxDistinctSKUs),
		ttlSecs,
	).Int64Slice()
	if err != nil {
		return Item{}, false, fmt.Errorf("redis lua update cart item: %w", err)
	}
	if len(res) < 4 {
		return Item{}, false, fmt.Errorf("unexpected redis lua cart response length: %d", len(res))
	}
	if res[0] < 0 {
		return Item{}, false, ErrCartLimitExceeded
	}
	return Item{
		Quantity:      int32(res[0]),
		AddedPriceVND: res[2],
		Selected:      res[3] == 1,
	}, res[1] == 1, nil
}

func (s *RedisStore) SetSelected(ctx context.Context, userID string, skuIDs []string, selected bool) error {
	if len(skuIDs) == 0 {
		return nil
	}
	flag := "0"
	if selected {
		flag = "1"
	}
	ttlSecs := int64(s.ttl / time.Second)
	args := make([]any, 0, 2+len(skuIDs))
	args = append(args, flag, ttlSecs)
	for _, skuID := range skuIDs {
		args = append(args, skuID)
	}
	if err := setItemsSelectedScript.Run(ctx, s.client, []string{cartKey(userID)}, args...).Err(); err != nil {
		return fmt.Errorf("redis lua set cart items selected: %w", err)
	}
	return nil
}

func (s *RedisStore) Delete(ctx context.Context, userID string, skuIDs ...string) error {
	if len(skuIDs) == 0 {
		return nil
	}
	if err := s.client.HDel(ctx, cartKey(userID), skuIDs...).Err(); err != nil {
		return fmt.Errorf("redis hdel cart items: %w", err)
	}
	return nil
}

func (s *RedisStore) ClearAll(ctx context.Context, userID string) error {
	if err := s.client.Del(ctx, cartKey(userID)).Err(); err != nil {
		return fmt.Errorf("redis del cart: %w", err)
	}
	return nil
}
