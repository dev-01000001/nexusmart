package events_test

import (
	"context"
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/events"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

func TestT13_VoucherExpiringPayload_ShopID(t *testing.T) {
	ctx := context.Background()
	mem := store.NewMemoryStore()
	pub := &recordingEventPublisher{}
	log := logger.New("promo-t13-test", logger.WithWriter(io.Discard))

	now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC)

	vShop, err := mem.CreateVoucher(ctx, domain.Voucher{
		Code:         "SHOPEXP1",
		Name:         "Shop Expiring Voucher",
		Scope:        domain.VoucherScopeShop,
		ShopID:       "shop-t13-001",
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     20000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-24 * time.Hour),
		EndsAt:       now.Add(10 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(shop): %v", err)
	}

	vPlatform, err := mem.CreateVoucher(ctx, domain.Voucher{
		Code:         "PLATEXP1",
		Name:         "Platform Expiring Voucher",
		Scope:        domain.VoucherScopePlatform,
		ShopID:       "",
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     15000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-24 * time.Hour),
		EndsAt:       now.Add(11 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(platform): %v", err)
	}

	vFreeship, err := mem.CreateVoucher(ctx, domain.Voucher{
		Code:         "SHIPEXP1",
		Name:         "Freeship Expiring Voucher",
		Scope:        domain.VoucherScopeFreeship,
		ShopID:       "",
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     10000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-24 * time.Hour),
		EndsAt:       now.Add(12 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(freeship): %v", err)
	}

	if _, err := mem.SaveUserVoucher(ctx, "buyer-shop", vShop.ID); err != nil {
		t.Fatalf("SaveUserVoucher(shop): %v", err)
	}
	if _, err := mem.SaveUserVoucher(ctx, "buyer-plat", vPlatform.ID); err != nil {
		t.Fatalf("SaveUserVoucher(platform): %v", err)
	}
	if _, err := mem.SaveUserVoucher(ctx, "buyer-ship", vFreeship.ID); err != nil {
		t.Fatalf("SaveUserVoucher(freeship): %v", err)
	}

	job := events.NewVoucherExpiryJob(mem, pub, 24*time.Hour, log)
	job.SetClock(func() time.Time { return now })

	sent, err := job.RunOnce(ctx)
	if err != nil {
		t.Fatalf("RunOnce: %v", err)
	}
	if sent != 3 {
		t.Fatalf("expected 3 sent events, got %d", sent)
	}

	msgs := pub.Messages()
	if len(msgs) != 3 {
		t.Fatalf("expected 3 published messages, got %d", len(msgs))
	}

	rawByCode := make(map[string]map[string]any, len(msgs))
	for _, m := range msgs {
		if m.Subject != events.SubjectVoucherExpiring {
			t.Fatalf("subject = %q, want %q", m.Subject, events.SubjectVoucherExpiring)
		}
		var env events.Envelope
		if err := json.Unmarshal(m.Data, &env); err != nil {
			t.Fatalf("unmarshal envelope: %v", err)
		}
		var raw map[string]any
		if err := json.Unmarshal(env.Payload, &raw); err != nil {
			t.Fatalf("unmarshal raw payload: %v", err)
		}
		code, _ := raw["code"].(string)
		rawByCode[code] = raw
	}

	// 1. Shop voucher MUST carry shop_id alongside existing fields.
	shopRaw, ok := rawByCode["SHOPEXP1"]
	if !ok {
		t.Fatalf("missing SHOPEXP1 event in %v", rawByCode)
	}
	if shopRaw["user_id"] != "buyer-shop" ||
		shopRaw["voucher_id"] != vShop.ID ||
		shopRaw["ends_at"] != vShop.EndsAt.UTC().Format(time.RFC3339) {
		t.Fatalf("unexpected existing fields for shop voucher: %v", shopRaw)
	}
	gotShopID, hasShopID := shopRaw["shop_id"]
	if !hasShopID || gotShopID != "shop-t13-001" {
		t.Fatalf("shop voucher payload must include shop_id=%q, got present=%v value=%v raw=%v",
			"shop-t13-001", hasShopID, gotShopID, shopRaw)
	}

	// 2. Platform voucher MUST omit shop_id key from JSON.
	platRaw, ok := rawByCode["PLATEXP1"]
	if !ok {
		t.Fatalf("missing PLATEXP1 event in %v", rawByCode)
	}
	if platRaw["user_id"] != "buyer-plat" ||
		platRaw["voucher_id"] != vPlatform.ID ||
		platRaw["ends_at"] != vPlatform.EndsAt.UTC().Format(time.RFC3339) {
		t.Fatalf("unexpected existing fields for platform voucher: %v", platRaw)
	}
	if val, exists := platRaw["shop_id"]; exists {
		t.Fatalf("platform voucher JSON must omit shop_id key, got shop_id=%v raw=%v", val, platRaw)
	}

	// 3. Freeship platform voucher MUST also omit shop_id key from JSON.
	shipRaw, ok := rawByCode["SHIPEXP1"]
	if !ok {
		t.Fatalf("missing SHIPEXP1 event in %v", rawByCode)
	}
	if val, exists := shipRaw["shop_id"]; exists {
		t.Fatalf("freeship voucher JSON must omit shop_id key, got shop_id=%v raw=%v", val, shipRaw)
	}
}
