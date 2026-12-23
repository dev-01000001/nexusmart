package lua

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	// MaxFlashAdmissionTTLSeconds enforces docs/contracts.md §4.4 (TTL <= 120s).
	MaxFlashAdmissionTTLSeconds = 120
	DefaultFlashAdmitPerSecond  = 50
	DefaultFlashQueueMaxSize    = 10000
	DefaultFlashQueueStaleMS    = 60_000
)

var (
	//go:embed flash_queue_atomic.lua
	flashQueueAtomicLua string

	//go:embed consume_flash_admission.lua
	consumeFlashAdmissionLua string

	flashQueueScript            = redis.NewScript(flashQueueAtomicLua)
	consumeFlashAdmissionScript = redis.NewScript(consumeFlashAdmissionLua)
)

// FlashQueueState represents the atomic outcome returned by flash_queue_atomic.lua.
type FlashQueueState string

const (
	FlashQueueStateWaiting         FlashQueueState = "WAITING"
	FlashQueueStateAdmitted        FlashQueueState = "ADMITTED"
	FlashQueueStateAlreadyAdmitted FlashQueueState = "ALREADY_ADMITTED"
	FlashQueueStateNotInQueue      FlashQueueState = "NOT_IN_QUEUE"
	FlashQueueStateFull            FlashQueueState = "QUEUE_FULL"
)

// FlashQueueInput configures one Join or Status evaluation against a flash sale waiting room.
type FlashQueueInput struct {
	FlashSaleID    string
	UserID         string
	Now            time.Time
	AdmitPerSecond int
	MaxSize        int
	AdmissionTTL   time.Duration
	QueueTTL       time.Duration
	StaleTimeout   time.Duration
}

// FlashQueueOutcome holds the atomic result of JoinFlashSaleQueue or GetFlashSaleQueueStatus.
type FlashQueueOutcome struct {
	State          FlashQueueState
	Position       int32
	TotalWaiting   int32
	AdmissionToken string // Populated only on fresh ADMITTED transition (hashed in Redis).
	AdmissionTTL   time.Duration
	RetryAfterMS   int32
}

// Key helpers for the flash sale waiting queue.

func FlashQueueZSetKey(flashSaleID string) string {
	return "promo:fsq:" + flashSaleID + ":zset"
}

func FlashQueueHeartbeatKey(flashSaleID string) string {
	return "promo:fsq:" + flashSaleID + ":hb"
}

func FlashQueueRateKey(flashSaleID string) string {
	return "promo:fsq:" + flashSaleID + ":rate"
}

func FlashQueueSeqKey(flashSaleID string) string {
	return "promo:fsq:" + flashSaleID + ":seq"
}

func FlashQueueAdmitKey(flashSaleID, userID string) string {
	return "promo:fsq:" + flashSaleID + ":admit:" + userID
}

// HashAdmissionToken computes the lowercase SHA-256 hex digest stored in Redis.
func HashAdmissionToken(rawToken string) string {
	sum := sha256.Sum256([]byte(rawToken))
	return hex.EncodeToString(sum[:])
}

func generateAdmissionToken() (rawToken, tokenHash string, err error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", "", fmt.Errorf("generate flash sale admission token: %w", err)
	}
	rawToken = base64.RawURLEncoding.EncodeToString(buf)
	return rawToken, HashAdmissionToken(rawToken), nil
}

// JoinFlashSaleQueue atomically enqueues userID (at most once) or admits them with a single-use token.
func (e *Engine) JoinFlashSaleQueue(ctx context.Context, in FlashQueueInput) (FlashQueueOutcome, error) {
	return e.runFlashQueue(ctx, "join", in)
}

// GetFlashSaleQueueStatus atomically checks userID's queue position and promotes them when their turn arrives.
func (e *Engine) GetFlashSaleQueueStatus(ctx context.Context, in FlashQueueInput) (FlashQueueOutcome, error) {
	return e.runFlashQueue(ctx, "status", in)
}

func (e *Engine) runFlashQueue(ctx context.Context, mode string, in FlashQueueInput) (FlashQueueOutcome, error) {
	now := in.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	admitPerSec := in.AdmitPerSecond
	if admitPerSec <= 0 {
		admitPerSec = DefaultFlashAdmitPerSecond
	}
	maxSize := in.MaxSize
	if maxSize <= 0 {
		maxSize = DefaultFlashQueueMaxSize
	}
	admitTTL := in.AdmissionTTL
	if admitTTL <= 0 {
		admitTTL = MaxFlashAdmissionTTLSeconds * time.Second
	}
	if admitTTL > MaxFlashAdmissionTTLSeconds*time.Second {
		admitTTL = MaxFlashAdmissionTTLSeconds * time.Second
	}
	if admitTTL < time.Second {
		admitTTL = time.Second
	}
	queueTTL := in.QueueTTL
	if queueTTL < admitTTL {
		queueTTL = admitTTL
	}
	staleMS := in.StaleTimeout.Milliseconds()
	if in.StaleTimeout == 0 {
		staleMS = DefaultFlashQueueStaleMS
	}

	rawToken, tokenHash, err := generateAdmissionToken()
	if err != nil {
		return FlashQueueOutcome{}, err
	}

	keys := []string{
		FlashQueueZSetKey(in.FlashSaleID),
		FlashQueueHeartbeatKey(in.FlashSaleID),
		FlashQueueRateKey(in.FlashSaleID),
		FlashQueueSeqKey(in.FlashSaleID),
		FlashQueueAdmitKey(in.FlashSaleID, in.UserID),
	}
	args := []any{
		mode,
		in.UserID,
		now.UnixMilli(),
		admitPerSec,
		maxSize,
		admitTTL.Milliseconds(),
		queueTTL.Milliseconds(),
		staleMS,
		tokenHash,
	}

	raw, err := flashQueueScript.Run(ctx, e.rdb, keys, args...).Result()
	if err != nil {
		return FlashQueueOutcome{}, fmt.Errorf("run flash_queue_atomic.lua: %w", err)
	}
	parts, err := toStringSlice(raw)
	if err != nil || len(parts) == 0 {
		return FlashQueueOutcome{}, fmt.Errorf("unexpected flash_queue_atomic.lua reply: %v", raw)
	}

	parseInt32 := func(idx int) int32 {
		if idx >= len(parts) {
			return 0
		}
		v, _ := strconv.ParseInt(parts[idx], 10, 32)
		return int32(v)
	}
	parseInt64 := func(idx int) int64 {
		if idx >= len(parts) {
			return 0
		}
		v, _ := strconv.ParseInt(parts[idx], 10, 64)
		return v
	}

	switch FlashQueueState(parts[0]) {
	case FlashQueueStateAdmitted:
		return FlashQueueOutcome{
			State:          FlashQueueStateAdmitted,
			Position:       0,
			TotalWaiting:   parseInt32(2),
			AdmissionToken: rawToken,
			AdmissionTTL:   time.Duration(parseInt64(1)) * time.Millisecond,
			RetryAfterMS:   0,
		}, nil
	case FlashQueueStateAlreadyAdmitted:
		return FlashQueueOutcome{
			State:        FlashQueueStateAlreadyAdmitted,
			Position:     0,
			TotalWaiting: parseInt32(2),
			AdmissionTTL: time.Duration(parseInt64(1)) * time.Millisecond,
			RetryAfterMS: 0,
		}, nil
	case FlashQueueStateWaiting:
		return FlashQueueOutcome{
			State:        FlashQueueStateWaiting,
			Position:     parseInt32(1),
			TotalWaiting: parseInt32(2),
			RetryAfterMS: parseInt32(3),
		}, nil
	case FlashQueueStateNotInQueue:
		return FlashQueueOutcome{
			State:        FlashQueueStateNotInQueue,
			Position:     0,
			TotalWaiting: parseInt32(2),
		}, nil
	case FlashQueueStateFull:
		return FlashQueueOutcome{
			State:        FlashQueueStateFull,
			Position:     0,
			TotalWaiting: parseInt32(2),
		}, nil
	default:
		return FlashQueueOutcome{}, fmt.Errorf("unknown flash_queue_atomic.lua state: %q", parts[0])
	}
}

// ConsumeFlashSaleAdmission atomically verifies and deletes the single-use hashed admission token
// bound to (flashSaleID, userID). Returns true iff the token matched and was consumed.
func (e *Engine) ConsumeFlashSaleAdmission(ctx context.Context, flashSaleID, userID, rawToken string) (bool, error) {
	if rawToken == "" {
		return false, nil
	}
	tokenHash := HashAdmissionToken(rawToken)
	raw, err := consumeFlashAdmissionScript.Run(
		ctx,
		e.rdb,
		[]string{FlashQueueAdmitKey(flashSaleID, userID)},
		tokenHash,
	).Result()
	if err != nil {
		return false, fmt.Errorf("run consume_flash_admission.lua: %w", err)
	}
	parts, err := toStringSlice(raw)
	if err != nil || len(parts) == 0 {
		return false, fmt.Errorf("unexpected consume_flash_admission.lua reply: %v", raw)
	}
	return parts[0] == "CONSUMED", nil
}

// ClearFlashSaleQueue deletes the waiting queue structures for an ended flash sale window.
func (e *Engine) ClearFlashSaleQueue(ctx context.Context, flashSaleID string) error {
	return e.rdb.Del(
		ctx,
		FlashQueueZSetKey(flashSaleID),
		FlashQueueHeartbeatKey(flashSaleID),
		FlashQueueRateKey(flashSaleID),
		FlashQueueSeqKey(flashSaleID),
	).Err()
}

// The checkout waiting room of an ordinary SKU reuses the flash sale queue under this id prefix.
const checkoutQueuePrefix = "sku:"

// CheckoutQueueID is the queue id of one SKU.
func CheckoutQueueID(skuID string) string { return checkoutQueuePrefix + skuID }

func checkoutWaitingKey(userID string) string { return "promo:fsq:checkout_waiting:" + userID }

// RememberCheckoutQueue stores which SKU the buyer waits for, so status checks need no SKU from the browser.
func (e *Engine) RememberCheckoutQueue(ctx context.Context, userID, skuID string, ttl time.Duration) error {
	return e.rdb.Set(ctx, checkoutWaitingKey(userID), skuID, ttl).Err()
}

// CheckoutQueueOf returns the SKU the buyer waits for, or "" when they are not waiting.
func (e *Engine) CheckoutQueueOf(ctx context.Context, userID string) (string, error) {
	skuID, err := e.rdb.Get(ctx, checkoutWaitingKey(userID)).Result()
	if errors.Is(err, redis.Nil) {
		return "", nil
	}
	return skuID, err
}

// SpendCheckoutAdmissions uses up the buyer's turns: the next order of the same SKUs needs new ones.
func (e *Engine) SpendCheckoutAdmissions(ctx context.Context, userID string, skuIDs []string) error {
	keys := []string{checkoutWaitingKey(userID)}
	for _, id := range skuIDs {
		keys = append(keys, FlashQueueAdmitKey(CheckoutQueueID(id), userID))
	}
	return e.rdb.Del(ctx, keys...).Err()
}
