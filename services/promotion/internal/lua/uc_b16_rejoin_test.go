package lua_test

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nexusmart/core/services/promotion/internal/lua"
)

func TestUCB16_RejoinRotatesTokenPreservesPTTLAndInvalidatesOld(t *testing.T) {
	ctx := context.Background()
	mr, engine := newTestEngine(t)

	fsID := "fs-b16-rejoin"
	t0 := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)

	in := func(now time.Time) lua.FlashQueueInput {
		return lua.FlashQueueInput{
			FlashSaleID:    fsID,
			UserID:         "buyer-rejoin-1",
			Now:            now,
			AdmitPerSecond: 1,
			MaxSize:        10,
			AdmissionTTL:   90 * time.Second,
			QueueTTL:       10 * time.Minute,
			StaleTimeout:   60 * time.Second,
		}
	}

	// 1. First join admits immediately with token1 and ~90s TTL.
	out1, err := engine.JoinFlashSaleQueue(ctx, in(t0))
	if err != nil {
		t.Fatalf("first join: %v", err)
	}
	if out1.State != lua.FlashQueueStateAdmitted || out1.AdmissionToken == "" {
		t.Fatalf("expected ADMITTED with token1, got %+v", out1)
	}

	// 2. Status poll while already admitted returns ALREADY_ADMITTED without issuing or rotating token.
	stat, err := engine.GetFlashSaleQueueStatus(ctx, in(t0.Add(5*time.Second)))
	if err != nil {
		t.Fatalf("status while admitted: %v", err)
	}
	if stat.State != lua.FlashQueueStateAlreadyAdmitted || stat.AdmissionToken != "" {
		t.Fatalf("expected ALREADY_ADMITTED with empty token on status, got %+v", stat)
	}
	admitKey := lua.FlashQueueAdmitKey(fsID, "buyer-rejoin-1")
	storedAfterStatus, err := mr.Get(admitKey)
	if err != nil || storedAfterStatus != lua.HashAdmissionToken(out1.AdmissionToken) {
		t.Fatalf("status must not rotate stored hash: got=%q err=%v", storedAfterStatus, err)
	}

	// 3. Advance Redis TTL by 30s (remaining ~60s) and re-join (buyer clicks Buy a second time within 120s).
	mr.FastForward(30 * time.Second)
	ttlBeforeRejoin := mr.TTL(admitKey)
	if ttlBeforeRejoin <= 0 || ttlBeforeRejoin > 60*time.Second {
		t.Fatalf("expected remaining TTL in (0, 60s] before rejoin, got %v", ttlBeforeRejoin)
	}

	out2, err := engine.JoinFlashSaleQueue(ctx, in(t0.Add(30*time.Second)))
	if err != nil {
		t.Fatalf("second join: %v", err)
	}
	if out2.State != lua.FlashQueueStateAdmitted || out2.AdmissionToken == "" {
		t.Fatalf("expected ADMITTED with fresh token on rejoin, got %+v", out2)
	}
	if out2.AdmissionToken == out1.AdmissionToken {
		t.Fatalf("expected rotated fresh token on rejoin, got same token")
	}
	if out2.AdmissionTTL <= 0 || out2.AdmissionTTL > ttlBeforeRejoin {
		t.Fatalf("expected returned AdmissionTTL <= remaining TTL (%v), got %v", ttlBeforeRejoin, out2.AdmissionTTL)
	}

	ttlAfterRejoin := mr.TTL(admitKey)
	if ttlAfterRejoin <= 0 || ttlAfterRejoin > ttlBeforeRejoin {
		t.Fatalf("rejoin must preserve remaining PTTL (<= %v), got %v", ttlBeforeRejoin, ttlAfterRejoin)
	}

	storedAfterRejoin, err := mr.Get(admitKey)
	if err != nil || storedAfterRejoin == out2.AdmissionToken || storedAfterRejoin != lua.HashAdmissionToken(out2.AdmissionToken) {
		t.Fatalf("expected sha256(token2) stored in Redis, got %q err=%v", storedAfterRejoin, err)
	}

	// 4. Old token is invalidated immediately.
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, "buyer-rejoin-1", out1.AdmissionToken); err != nil || ok {
		t.Fatalf("old token must fail consume after rotation: ok=%v err=%v", ok, err)
	}

	// 5. New token remains bound to (flashSaleID, userID) and is single-use.
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, "other-buyer", out2.AdmissionToken); err != nil || ok {
		t.Fatalf("cross-user consume of rotated token must fail: ok=%v err=%v", ok, err)
	}
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, "other-fs", "buyer-rejoin-1", out2.AdmissionToken); err != nil || ok {
		t.Fatalf("cross-flash-sale consume of rotated token must fail: ok=%v err=%v", ok, err)
	}
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, "buyer-rejoin-1", out2.AdmissionToken); err != nil || !ok {
		t.Fatalf("rotated token must consume once: ok=%v err=%v", ok, err)
	}
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, "buyer-rejoin-1", out2.AdmissionToken); err != nil || ok {
		t.Fatalf("rotated token replay must fail: ok=%v err=%v", ok, err)
	}
}

func TestUCB16_RejoinRotatesToken_RealRedis(t *testing.T) {
	addr := strings.TrimSpace(os.Getenv("TEST_REDIS_ADDR"))
	if addr == "" {
		t.Skip("TEST_REDIS_ADDR not set; skipping real Redis B16 rejoin test")
	}
	rdb := redis.NewClient(&redis.Options{Addr: addr})
	t.Cleanup(func() { _ = rdb.Close() })

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := rdb.Ping(ctx).Err(); err != nil {
		t.Fatalf("ping real redis %s: %v", addr, err)
	}

	engine := lua.NewEngine(rdb)
	fsID := "test-b16-rejoin-real-" + time.Now().UTC().Format("20060102150405.000000000")
	userID := "buyer-b16-real-1"
	admitKey := lua.FlashQueueAdmitKey(fsID, userID)
	t.Cleanup(func() {
		_ = engine.ClearFlashSaleQueue(context.Background(), fsID)
		_ = rdb.Del(context.Background(), admitKey).Err()
	})

	in := lua.FlashQueueInput{
		FlashSaleID:    fsID,
		UserID:         userID,
		Now:            time.Now().UTC(),
		AdmitPerSecond: 1,
		MaxSize:        10,
		AdmissionTTL:   60 * time.Second,
		QueueTTL:       2 * time.Minute,
		StaleTimeout:   30 * time.Second,
	}

	out1, err := engine.JoinFlashSaleQueue(ctx, in)
	if err != nil || out1.State != lua.FlashQueueStateAdmitted || out1.AdmissionToken == "" {
		t.Fatalf("real redis first join: out=%+v err=%v", out1, err)
	}

	// Status does not issue or rotate token.
	stat, err := engine.GetFlashSaleQueueStatus(ctx, in)
	if err != nil || stat.State != lua.FlashQueueStateAlreadyAdmitted || stat.AdmissionToken != "" {
		t.Fatalf("real redis status while admitted: out=%+v err=%v", stat, err)
	}

	pttl1, err := rdb.PTTL(ctx, admitKey).Result()
	if err != nil || pttl1 <= 0 {
		t.Fatalf("real redis pttl1: %v err=%v", pttl1, err)
	}

	time.Sleep(150 * time.Millisecond)

	// Re-join rotates token while preserving remaining PTTL (never extending back to 60s).
	in.Now = time.Now().UTC()
	out2, err := engine.JoinFlashSaleQueue(ctx, in)
	if err != nil || out2.State != lua.FlashQueueStateAdmitted || out2.AdmissionToken == "" || out2.AdmissionToken == out1.AdmissionToken {
		t.Fatalf("real redis rejoin must return rotated token: out1=%+v out2=%+v err=%v", out1, out2, err)
	}
	pttl2, err := rdb.PTTL(ctx, admitKey).Result()
	if err != nil || pttl2 <= 0 || pttl2 > pttl1 {
		t.Fatalf("real redis rejoin must preserve remaining PTTL (0 < pttl2 <= %v), got %v err=%v", pttl1, pttl2, err)
	}

	// Old token invalid, new token single-use.
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, userID, out1.AdmissionToken); err != nil || ok {
		t.Fatalf("real redis old token must fail: ok=%v err=%v", ok, err)
	}
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, userID, out2.AdmissionToken); err != nil || !ok {
		t.Fatalf("real redis rotated token must succeed once: ok=%v err=%v", ok, err)
	}
	if ok, err := engine.ConsumeFlashSaleAdmission(ctx, fsID, userID, out2.AdmissionToken); err != nil || ok {
		t.Fatalf("real redis rotated token replay must fail: ok=%v err=%v", ok, err)
	}
}
