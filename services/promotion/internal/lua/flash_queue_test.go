package lua_test

import (
	"context"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nexusmart/core/services/promotion/internal/lua"
)

func TestFlashQueue_OrderSinglePositionRateMaxSizeAndSingleUse(t *testing.T) {
	ctx := context.Background()
	mr, engine := newTestEngine(t)

	fsID := "fs-b16-1"
	t0 := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)

	baseInput := func(userID string, now time.Time) lua.FlashQueueInput {
		return lua.FlashQueueInput{
			FlashSaleID:    fsID,
			UserID:         userID,
			Now:            now,
			AdmitPerSecond: 2,
			MaxSize:        3,
			AdmissionTTL:   90 * time.Second,
			QueueTTL:       10 * time.Minute,
			StaleTimeout:   60 * time.Second,
		}
	}

	// First 2 users fill the initial burst capacity (admit_per_sec = 2) and get admitted immediately.
	u1Out, err := engine.JoinFlashSaleQueue(ctx, baseInput("u1", t0))
	if err != nil {
		t.Fatalf("u1 join: %v", err)
	}
	if u1Out.State != lua.FlashQueueStateAdmitted || u1Out.AdmissionToken == "" {
		t.Fatalf("expected u1 ADMITTED with token, got %+v", u1Out)
	}
	if u1Out.AdmissionTTL <= 0 || u1Out.AdmissionTTL > 120*time.Second {
		t.Fatalf("expected TTL <= 120s, got %v", u1Out.AdmissionTTL)
	}

	// Verify Redis stores SHA-256 hash, NEVER plaintext token.
	storedHash, err := mr.Get(lua.FlashQueueAdmitKey(fsID, "u1"))
	if err != nil {
		t.Fatalf("read admit key from miniredis: %v", err)
	}
	if storedHash == u1Out.AdmissionToken || storedHash != lua.HashAdmissionToken(u1Out.AdmissionToken) {
		t.Fatalf("expected hashed token in Redis, got %q", storedHash)
	}

	// Status while already admitted preserves token without issuing or rotating.
	u1Stat, err := engine.GetFlashSaleQueueStatus(ctx, baseInput("u1", t0.Add(50*time.Millisecond)))
	if err != nil {
		t.Fatalf("u1 status while admitted: %v", err)
	}
	if u1Stat.State != lua.FlashQueueStateAlreadyAdmitted || u1Stat.AdmissionToken != "" {
		t.Fatalf("expected ALREADY_ADMITTED without token on status, got %+v", u1Stat)
	}

	// Re-joining while already admitted rotates to a fresh token while preserving PTTL (UC-B16).
	u1Again, err := engine.JoinFlashSaleQueue(ctx, baseInput("u1", t0.Add(100*time.Millisecond)))
	if err != nil {
		t.Fatalf("u1 re-join: %v", err)
	}
	if u1Again.State != lua.FlashQueueStateAdmitted || u1Again.AdmissionToken == "" || u1Again.AdmissionToken == u1Out.AdmissionToken {
		t.Fatalf("expected ADMITTED with rotated token on re-join, got %+v", u1Again)
	}
	u1Out = u1Again

	u2Out, err := engine.JoinFlashSaleQueue(ctx, baseInput("u2", t0))
	if err != nil {
		t.Fatalf("u2 join: %v", err)
	}
	if u2Out.State != lua.FlashQueueStateAdmitted || u2Out.AdmissionToken == "" {
		t.Fatalf("expected u2 ADMITTED, got %+v", u2Out)
	}

	// Next 3 users must queue in FIFO order (positions 1, 2, 3).
	u3Out, err := engine.JoinFlashSaleQueue(ctx, baseInput("u3", t0.Add(10*time.Millisecond)))
	if err != nil || u3Out.State != lua.FlashQueueStateWaiting || u3Out.Position != 1 || u3Out.TotalWaiting != 1 {
		t.Fatalf("expected u3 WAITING pos=1 total=1, got out=%+v err=%v", u3Out, err)
	}
	if u3Out.RetryAfterMS < 500 || u3Out.RetryAfterMS > 5000 {
		t.Fatalf("expected retry_after_ms in [500,5000], got %d", u3Out.RetryAfterMS)
	}

	u4Out, err := engine.JoinFlashSaleQueue(ctx, baseInput("u4", t0.Add(20*time.Millisecond)))
	if err != nil || u4Out.State != lua.FlashQueueStateWaiting || u4Out.Position != 2 || u4Out.TotalWaiting != 2 {
		t.Fatalf("expected u4 WAITING pos=2 total=2, got out=%+v err=%v", u4Out, err)
	}

	u5Out, err := engine.JoinFlashSaleQueue(ctx, baseInput("u5", t0.Add(30*time.Millisecond)))
	if err != nil || u5Out.State != lua.FlashQueueStateWaiting || u5Out.Position != 3 || u5Out.TotalWaiting != 3 {
		t.Fatalf("expected u5 WAITING pos=3 total=3, got out=%+v err=%v", u5Out, err)
	}

	// Duplicate join by u3 keeps original position 1 (strictly one position per user).
	u3Dup, err := engine.JoinFlashSaleQueue(ctx, baseInput("u3", t0.Add(40*time.Millisecond)))
	if err != nil || u3Dup.State != lua.FlashQueueStateWaiting || u3Dup.Position != 1 || u3Dup.TotalWaiting != 3 {
		t.Fatalf("expected duplicate join to keep pos=1 total=3, got out=%+v err=%v", u3Dup, err)
	}

	// Queue max size = 3 -> u6 rejected with QUEUE_FULL.
	u6Out, err := engine.JoinFlashSaleQueue(ctx, baseInput("u6", t0.Add(50*time.Millisecond)))
	if err != nil || u6Out.State != lua.FlashQueueStateFull {
		t.Fatalf("expected u6 QUEUE_FULL, got out=%+v err=%v", u6Out, err)
	}

	// Status for user not in queue returns NOT_IN_QUEUE.
	u6Stat, err := engine.GetFlashSaleQueueStatus(ctx, baseInput("u6", t0.Add(60*time.Millisecond)))
	if err != nil || u6Stat.State != lua.FlashQueueStateNotInQueue {
		t.Fatalf("expected u6 NOT_IN_QUEUE, got out=%+v err=%v", u6Stat, err)
	}

	// Advance 500ms at 2/sec => 1 slot available: u4 (rank 1) still WAITING, u3 (rank 0) ADMITTED!
	t1 := t0.Add(500 * time.Millisecond)
	u4Check, err := engine.GetFlashSaleQueueStatus(ctx, baseInput("u4", t1))
	if err != nil || u4Check.State != lua.FlashQueueStateWaiting || u4Check.Position != 2 {
		t.Fatalf("expected u4 still WAITING pos=2, got out=%+v err=%v", u4Check, err)
	}
	u3Admit, err := engine.GetFlashSaleQueueStatus(ctx, baseInput("u3", t1))
	if err != nil || u3Admit.State != lua.FlashQueueStateAdmitted || u3Admit.AdmissionToken == "" {
		t.Fatalf("expected u3 ADMITTED at t1, got out=%+v err=%v", u3Admit, err)
	}

	// Cross-user and cross-flash-sale consumption must fail.
	ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, "u2", u1Out.AdmissionToken)
	if err != nil || ok {
		t.Fatalf("cross-user consume must fail: ok=%v err=%v", ok, err)
	}
	ok, err = engine.ConsumeFlashSaleAdmission(ctx, "other-fs", "u1", u1Out.AdmissionToken)
	if err != nil || ok {
		t.Fatalf("cross-flash-sale consume must fail: ok=%v err=%v", ok, err)
	}

	// 20 concurrent goroutines racing to consume u1's token -> strictly 1 succeeds (atomic Lua single-use).
	var (
		wg       sync.WaitGroup
		startCh  = make(chan struct{})
		consumed atomic.Int32
	)
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startCh
			got, cErr := engine.ConsumeFlashSaleAdmission(ctx, fsID, "u1", u1Out.AdmissionToken)
			if cErr != nil {
				t.Errorf("consume error: %v", cErr)
				return
			}
			if got {
				consumed.Add(1)
			}
		}()
	}
	close(startCh)
	wg.Wait()
	if consumed.Load() != 1 {
		t.Fatalf("expected exactly 1 atomic consumption, got %d", consumed.Load())
	}

	// Stale waiter eviction: u5 keeps heartbeating at t1+35s (using a fresh queue with slow rate 1/60s?
	// No, here at t1+35s rate=2/s already has tokens, so instead verify u4 evicted and u5 kept when u5
	// polls before stale timeout on a 1/s queue with 100 waiters? Even simpler: check u4 stale eviction
	// directly by having u5 heartbeat at t0+35s with rate=1/s? At t1+35s u5 gets admitted anyway!)
	// Verify stale eviction strictly: open a second queue with admitPerSec=1, burst=1 -> uA admitted,
	// uB & uC queued; advance 35s with uC heartbeating (wait: tokens would refill!).
	// Wait: with rate=1/s, uB at rank 0 hasn't polled for 65s while uC joins at t0+50s (rank 1) when
	// tokens were drained, then at t0+65s uB is evicted and uC is rank 0!
	fsStale := "fs-b16-stale"
	staleIn := func(uid string, now time.Time) lua.FlashQueueInput {
		return lua.FlashQueueInput{
			FlashSaleID:    fsStale,
			UserID:         uid,
			Now:            now,
			AdmitPerSecond: 1,
			MaxSize:        10,
			AdmissionTTL:   60 * time.Second,
			QueueTTL:       10 * time.Minute,
			StaleTimeout:   60 * time.Second,
		}
	}
	if _, err := engine.JoinFlashSaleQueue(ctx, staleIn("ua", t0)); err != nil {
		t.Fatalf("ua join: %v", err)
	}
	if out, err := engine.JoinFlashSaleQueue(ctx, staleIn("ub", t0)); err != nil || out.State != lua.FlashQueueStateWaiting {
		t.Fatalf("ub join: out=%+v err=%v", out, err)
	}
	// ub never polls again; at t0+65s, ub is evicted as stale so a status check for ub returns NOT_IN_QUEUE!
	ubAfterStale, err := engine.GetFlashSaleQueueStatus(ctx, staleIn("ub", t0.Add(65*time.Second)))
	if err != nil || ubAfterStale.State != lua.FlashQueueStateNotInQueue || ubAfterStale.TotalWaiting != 0 {
		t.Fatalf("expected ub evicted as stale (NOT_IN_QUEUE, total=0), got out=%+v err=%v", ubAfterStale, err)
	}
}

func TestFlashQueue_RealRedis(t *testing.T) {
	addr := strings.TrimSpace(os.Getenv("TEST_REDIS_ADDR"))
	if addr == "" {
		t.Skip("TEST_REDIS_ADDR not set; skipping real Redis flash sale queue test")
	}
	rdb := redis.NewClient(&redis.Options{Addr: addr})
	t.Cleanup(func() { _ = rdb.Close() })

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := rdb.Ping(ctx).Err(); err != nil {
		t.Fatalf("ping real redis %s: %v", addr, err)
	}

	engine := lua.NewEngine(rdb)
	fsID := "test-b16-real-" + time.Now().UTC().Format("20060102150405.000000000")
	t.Cleanup(func() { _ = engine.ClearFlashSaleQueue(context.Background(), fsID) })

	now := time.Now().UTC()
	out, err := engine.JoinFlashSaleQueue(ctx, lua.FlashQueueInput{
		FlashSaleID:    fsID,
		UserID:         "buyer-real-1",
		Now:            now,
		AdmitPerSecond: 1,
		MaxSize:        10,
		AdmissionTTL:   60 * time.Second,
		QueueTTL:       2 * time.Minute,
		StaleTimeout:   30 * time.Second,
	})
	if err != nil || out.State != lua.FlashQueueStateAdmitted || out.AdmissionToken == "" {
		t.Fatalf("real redis join: out=%+v err=%v", out, err)
	}
	ttl, err := rdb.PTTL(ctx, lua.FlashQueueAdmitKey(fsID, "buyer-real-1")).Result()
	if err != nil || ttl <= 0 || ttl > 120*time.Second {
		t.Fatalf("expected PTTL in (0, 120s], got %v err=%v", ttl, err)
	}

	ok1, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, "buyer-real-1", out.AdmissionToken)
	if err != nil || !ok1 {
		t.Fatalf("first consume must succeed: ok=%v err=%v", ok1, err)
	}
	ok2, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, "buyer-real-1", out.AdmissionToken)
	if err != nil || ok2 {
		t.Fatalf("replay consume must fail: ok=%v err=%v", ok2, err)
	}
}
