package store_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

func TestMemoryStore_T13_ProcessExpiringSavedVouchers_ShopID(t *testing.T) {
	ctx := context.Background()
	mem := store.NewMemoryStore()
	now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC)

	vShop, err := mem.CreateVoucher(ctx, domain.Voucher{
		Code:         "MEMSHOP1",
		Name:         "Shop Voucher",
		Scope:        domain.VoucherScopeShop,
		ShopID:       "  shop-mem-1  ",
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     10000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-time.Hour),
		EndsAt:       now.Add(6 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(shop): %v", err)
	}
	vPlat, err := mem.CreateVoucher(ctx, domain.Voucher{
		Code:         "MEMPLAT1",
		Name:         "Platform Voucher",
		Scope:        domain.VoucherScopePlatform,
		ShopID:       "stray-shop-ignored",
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     10000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-time.Hour),
		EndsAt:       now.Add(7 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(platform): %v", err)
	}
	vFree, err := mem.CreateVoucher(ctx, domain.Voucher{
		Code:         "MEMFREE1",
		Name:         "Freeship Voucher",
		Scope:        domain.VoucherScopeFreeship,
		ShopID:       "",
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     10000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-time.Hour),
		EndsAt:       now.Add(8 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(freeship): %v", err)
	}

	_, _ = mem.SaveUserVoucher(ctx, "buyer-1", vShop.ID)
	_, _ = mem.SaveUserVoucher(ctx, "buyer-1", vPlat.ID)
	_, _ = mem.SaveUserVoucher(ctx, "buyer-1", vFree.ID)

	gotByID := make(map[string]store.ExpiringSavedVoucher)
	sent, scanned, err := mem.ProcessExpiringSavedVouchers(ctx, now, 24*time.Hour, 50, func(_ context.Context, it store.ExpiringSavedVoucher) error {
		gotByID[it.VoucherID] = it
		return nil
	})
	if err != nil || sent != 3 || scanned != 3 {
		t.Fatalf("ProcessExpiringSavedVouchers: sent=%d scanned=%d err=%v", sent, scanned, err)
	}
	if gotByID[vShop.ID].ShopID != "shop-mem-1" {
		t.Fatalf("shop voucher ShopID = %q, want %q", gotByID[vShop.ID].ShopID, "shop-mem-1")
	}
	if gotByID[vPlat.ID].ShopID != "" {
		t.Fatalf("platform voucher ShopID = %q, want empty", gotByID[vPlat.ID].ShopID)
	}
	if gotByID[vFree.ID].ShopID != "" {
		t.Fatalf("freeship voucher ShopID = %q, want empty", gotByID[vFree.ID].ShopID)
	}
}

func TestPGStore_T13_ProcessExpiringSavedVouchers_ShopID(t *testing.T) {
	st, _ := openTestPGStore(t)
	ctx := context.Background()
	now := time.Now().UTC()
	suffix := uuid.NewString()[:8]
	shopID := "pg-t13-shop-" + suffix

	vShop, err := st.CreateVoucher(ctx, domain.Voucher{
		Code:         "PGT13SHOP" + suffix,
		Name:         "PG T13 Shop",
		Scope:        domain.VoucherScopeShop,
		ShopID:       shopID,
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     15000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-time.Hour),
		EndsAt:       now.Add(4 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(shop): %v", err)
	}
	vPlat, err := st.CreateVoucher(ctx, domain.Voucher{
		Code:         "PGT13PLAT" + suffix,
		Name:         "PG T13 Platform",
		Scope:        domain.VoucherScopePlatform,
		ShopID:       "",
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     15000,
		Quota:        10,
		PerUserLimit: 1,
		StartsAt:     now.Add(-time.Hour),
		EndsAt:       now.Add(5 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
	})
	if err != nil {
		t.Fatalf("CreateVoucher(platform): %v", err)
	}
	buyerID := "pg-t13-buyer-" + suffix
	if _, err := st.SaveUserVoucher(ctx, buyerID, vShop.ID); err != nil {
		t.Fatalf("SaveUserVoucher(shop): %v", err)
	}
	if _, err := st.SaveUserVoucher(ctx, buyerID, vPlat.ID); err != nil {
		t.Fatalf("SaveUserVoucher(platform): %v", err)
	}

	gotByID := make(map[string]store.ExpiringSavedVoucher)
	if _, _, err := st.ProcessExpiringSavedVouchers(ctx, now, 24*time.Hour, 200, func(_ context.Context, it store.ExpiringSavedVoucher) error {
		if it.UserID == buyerID {
			gotByID[it.VoucherID] = it
		}
		return nil
	}); err != nil {
		t.Fatalf("ProcessExpiringSavedVouchers: %v", err)
	}
	if got, ok := gotByID[vShop.ID]; !ok || got.ShopID != shopID {
		t.Fatalf("PG shop voucher = %+v (found=%v), want ShopID=%q", got, ok, shopID)
	}
	if got, ok := gotByID[vPlat.ID]; !ok || got.ShopID != "" {
		t.Fatalf("PG platform voucher = %+v (found=%v), want empty ShopID", got, ok)
	}
}
