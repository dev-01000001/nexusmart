package quota

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func TestShopDailyCostQuota_MemoryAndRedisIsolation(t *testing.T) {
	ctx := context.Background()
	fixedNow := time.Date(2026, 12, 12, 15, 0, 0, 0, time.UTC) // 22:00 VN on 2026-12-12

	t.Run("memory manager isolates shop A from shop B", func(t *testing.T) {
		m := NewMemoryManager(Config{
			ShopDailyCostLimitVND: 50000,
			Now:                   func() time.Time { return fixedNow },
		})

		dec, err := m.CheckShopDailyCost(ctx, "shop-a", 10000)
		if err != nil || !dec.Allowed || dec.UsedCostVND != 0 {
			t.Fatalf("initial shop-a check: dec=%+v err=%v", dec, err)
		}
		if _, err := m.RecordShopCostVND(ctx, "shop-a", 10000, 10000); err != nil {
			t.Fatalf("RecordShopCostVND: %v", err)
		}

		decA, err := m.CheckShopDailyCost(ctx, "shop-a", 10000)
		if err != nil || decA.Allowed || decA.UsedCostVND != 10000 {
			t.Fatalf("shop-a over budget should be blocked: dec=%+v err=%v", decA, err)
		}

		decB, err := m.CheckShopDailyCost(ctx, "shop-b", 10000)
		if err != nil || !decB.Allowed || decB.UsedCostVND != 0 {
			t.Fatalf("shop-b must remain allowed when shop-a is capped: dec=%+v err=%v", decB, err)
		}
	})

	t.Run("redis manager uses assistant:shopcost:<VN-date>:<shop_id> and isolates shops", func(t *testing.T) {
		mr := miniredis.RunT(t)
		rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
		defer func() { _ = rdb.Close() }()

		m := NewRedisManager(rdb, Config{
			ShopDailyCostLimitVND: 50000,
			Now:                   func() time.Time { return fixedNow },
		})

		if _, err := m.RecordShopCostVND(ctx, "shop-a", 50000, 50000); err != nil {
			t.Fatalf("RecordShopCostVND: %v", err)
		}

		expectedKey := "assistant:shopcost:2026-12-12:shop-a"
		if !mr.Exists(expectedKey) {
			t.Fatalf("expected Redis key %q to exist, keys=%v", expectedKey, mr.Keys())
		}
		if val, err := mr.Get(expectedKey); err != nil || strings.TrimSpace(val) != "50000" {
			t.Fatalf("unexpected value for %q: val=%q err=%v", expectedKey, val, err)
		}

		decA, err := m.CheckShopDailyCost(ctx, "shop-a", 0)
		if err != nil || decA.Allowed {
			t.Fatalf("shop-a should be blocked at default 50000 limit: dec=%+v err=%v", decA, err)
		}
		decB, err := m.CheckShopDailyCost(ctx, "shop-b", 0)
		if err != nil || !decB.Allowed {
			t.Fatalf("shop-b must stay allowed: dec=%+v err=%v", decB, err)
		}
	})
}
