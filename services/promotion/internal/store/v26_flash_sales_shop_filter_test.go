package store_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

func TestMemoryStore_V26_ListAllFlashSalesForShop(t *testing.T) {
	m := store.NewMemoryStore()
	ctx := context.Background()
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)

	fsActive, err := m.CreateFlashSale(ctx, domain.FlashSale{
		Name:     "Active Window",
		StartsAt: now.Add(-time.Hour),
		EndsAt:   now.Add(2 * time.Hour),
	})
	if err != nil {
		t.Fatalf("CreateFlashSale active: %v", err)
	}
	fsEnded, err := m.CreateFlashSale(ctx, domain.FlashSale{
		Name:     "Ended Window",
		StartsAt: now.Add(-30 * time.Minute),
		EndsAt:   now.Add(30 * time.Minute),
	})
	if err != nil {
		t.Fatalf("CreateFlashSale ended: %v", err)
	}

	itemA, err := m.RegisterFlashSaleItem(ctx, domain.FlashSaleItem{
		FlashSaleID:   fsActive.ID,
		ShopID:        "shop-a",
		SKUID:         "sku-a",
		FlashPriceVND: 90000,
		TotalSlots:    10,
		PerUserLimit:  2,
	}, now)
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem A: %v", err)
	}
	if _, _, err := m.ApproveFlashSaleItem(ctx, itemA.ID, "admin-1", true, "", 150000, now); err != nil {
		t.Fatalf("ApproveFlashSaleItem A: %v", err)
	}

	itemB, err := m.RegisterFlashSaleItem(ctx, domain.FlashSaleItem{
		FlashSaleID:   fsActive.ID,
		ShopID:        "shop-b",
		SKUID:         "sku-b",
		FlashPriceVND: 80000,
		TotalSlots:    15,
		PerUserLimit:  2,
	}, now)
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem B: %v", err)
	}
	if _, _, err := m.ApproveFlashSaleItem(ctx, itemB.ID, "admin-1", true, "", 160000, now); err != nil {
		t.Fatalf("ApproveFlashSaleItem B: %v", err)
	}

	itemBEnded, err := m.RegisterFlashSaleItem(ctx, domain.FlashSaleItem{
		FlashSaleID:   fsEnded.ID,
		ShopID:        "shop-b",
		SKUID:         "sku-b-ended",
		FlashPriceVND: 70000,
		TotalSlots:    8,
		PerUserLimit:  1,
	}, now)
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem B ended: %v", err)
	}
	if _, _, err := m.ApproveFlashSaleItem(ctx, itemBEnded.ID, "admin-1", true, "", 140000, now); err != nil {
		t.Fatalf("ApproveFlashSaleItem B ended: %v", err)
	}
	if _, _, err := m.EndFlashSaleWindow(ctx, fsEnded.ID, now); err != nil {
		t.Fatalf("EndFlashSaleWindow: %v", err)
	}

	// Seller A scoped query returns both shared windows, with ONLY shop-a items.
	shopASales, total, err := m.ListAllFlashSalesForShop(ctx, now, "", "shop-a", 1, 20)
	if err != nil || total != 2 || len(shopASales) != 2 {
		t.Fatalf("ListAllFlashSalesForShop(shop-a): total=%d len=%d err=%v", total, len(shopASales), err)
	}
	for _, fs := range shopASales {
		for _, it := range fs.Items {
			if it.ShopID != "shop-a" {
				t.Fatalf("shop-a query leaked item from %s in %s", it.ShopID, fs.ID)
			}
		}
		if fs.ID == fsActive.ID && len(fs.Items) != 1 {
			t.Fatalf("shop-a active window: want 1 item, got %d", len(fs.Items))
		}
		if fs.ID == fsEnded.ID && len(fs.Items) != 0 {
			t.Fatalf("shop-a ended window: want 0 items, got %d", len(fs.Items))
		}
	}

	// Unscoped admin query still returns all approved items across shops.
	allSales, _, err := m.ListAllFlashSales(ctx, now, "", 1, 20)
	if err != nil {
		t.Fatalf("ListAllFlashSales(admin): %v", err)
	}
	for _, fs := range allSales {
		if fs.ID == fsActive.ID && len(fs.Items) != 2 {
			t.Fatalf("admin active window: want 2 items, got %d", len(fs.Items))
		}
		if fs.ID == fsEnded.ID && len(fs.Items) != 1 {
			t.Fatalf("admin ended window: want 1 item, got %d", len(fs.Items))
		}
	}
}

func TestPGStore_V26_ListAllFlashSalesForShop(t *testing.T) {
	st, pool := openTestPGStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	suffix := uuid.NewString()[:8]
	shopA := "pg-v26-a-" + suffix
	shopB := "pg-v26-b-" + suffix

	var fsID string
	t.Cleanup(func() {
		cleanCtx := context.Background()
		if fsID != "" {
			_, _ = pool.Exec(cleanCtx, `DELETE FROM flash_sale_items WHERE flash_sale_id = $1`, fsID)
			_, _ = pool.Exec(cleanCtx, `DELETE FROM flash_sales WHERE id = $1`, fsID)
		}
	})

	fs, err := st.CreateFlashSale(ctx, domain.FlashSale{
		Name:     "PG V26 " + suffix,
		StartsAt: now.Add(-time.Hour),
		EndsAt:   now.Add(2 * time.Hour),
	})
	if err != nil {
		t.Fatalf("CreateFlashSale: %v", err)
	}
	fsID = fs.ID

	itemA, err := st.RegisterFlashSaleItem(ctx, domain.FlashSaleItem{
		FlashSaleID:   fs.ID,
		ShopID:        shopA,
		SKUID:         "sku-a-" + suffix,
		FlashPriceVND: 90000,
		TotalSlots:    10,
		PerUserLimit:  2,
	}, now)
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem A: %v", err)
	}
	if _, _, err := st.ApproveFlashSaleItem(ctx, itemA.ID, "admin-pg", true, "", 150000, now); err != nil {
		t.Fatalf("ApproveFlashSaleItem A: %v", err)
	}

	itemB, err := st.RegisterFlashSaleItem(ctx, domain.FlashSaleItem{
		FlashSaleID:   fs.ID,
		ShopID:        shopB,
		SKUID:         "sku-b-" + suffix,
		FlashPriceVND: 85000,
		TotalSlots:    12,
		PerUserLimit:  2,
	}, now)
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem B: %v", err)
	}
	if _, _, err := st.ApproveFlashSaleItem(ctx, itemB.ID, "admin-pg", true, "", 160000, now); err != nil {
		t.Fatalf("ApproveFlashSaleItem B: %v", err)
	}

	scoped, _, err := st.ListAllFlashSalesForShop(ctx, now, "ACTIVE", shopA, 1, 50)
	if err != nil {
		t.Fatalf("ListAllFlashSalesForShop: %v", err)
	}
	var found *domain.FlashSale
	for i := range scoped {
		if scoped[i].ID == fs.ID {
			found = &scoped[i]
			break
		}
	}
	if found == nil {
		t.Fatalf("expected flash sale %s in ListAllFlashSalesForShop", fs.ID)
	}
	if len(found.Items) != 1 || found.Items[0].ShopID != shopA {
		t.Fatalf("PG ListAllFlashSalesForShop(%s): want only shopA item, got %+v", shopA, found.Items)
	}
}
