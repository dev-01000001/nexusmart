package store_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nexusmart/core/services/promotion/internal/domain"
)

func TestPGStore_QAOps13_UnlimitedBudgetShopVoucherCommitAndRelease(t *testing.T) {
	st, _ := openTestPGStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	suffix := uuid.NewString()[:8]
	shopID := "pg-shop-qa13-" + suffix
	buyerID := "pg-buyer-qa13-" + suffix

	v, err := st.CreateVoucher(ctx, domain.Voucher{
		Code:         "QA13_" + suffix,
		Name:         "Giảm 20k không trần ngân sách",
		Scope:        domain.VoucherScopeShop,
		ShopID:       shopID,
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     20000,
		MinOrderVND:  100000,
		Quota:        120,
		PerUserLimit: 5,
		BudgetVND:    0,
		StartsAt:     now.Add(-time.Hour),
		EndsAt:       now.Add(24 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
		CreatedBy:    "seller-qa13",
	})
	if err != nil {
		t.Fatalf("CreateVoucher: %v", err)
	}

	// 1. Commit reservation with SHOP voucher reducing 20,000 VND (BudgetVND=0, HasBudget=false).
	order1 := "ord-qa13-pg-1-" + suffix
	if _, already, err := st.CommitReservation(ctx, domain.PromotionReservation{
		OrderID: order1,
		UserID:  buyerID,
		Vouchers: []domain.ReservedVoucher{{
			VoucherID:    v.ID,
			Scope:        domain.VoucherScopeShop,
			ShopID:       shopID,
			DiscountVND:  20000,
			HasBudget:    false,
			RulesVersion: v.RulesVersion,
		}},
		BreakdownJSON: []byte(`{}`),
	}, now); err != nil || already {
		t.Fatalf("CommitReservation(1): already=%v err=%v", already, err)
	}

	afterCommit, err := st.GetVoucherByID(ctx, v.ID)
	if err != nil {
		t.Fatalf("GetVoucherByID after commit: %v", err)
	}
	if afterCommit.UsedCount != 1 || afterCommit.UsedBudgetVND != 20000 {
		t.Fatalf("after commit: used_count=%d used_budget_vnd=%d, want 1 / 20000", afterCommit.UsedCount, afterCommit.UsedBudgetVND)
	}

	// 2. Full release restores used_count and used_budget_vnd to 0.
	if _, err := st.ReleaseReservation(ctx, order1); err != nil {
		t.Fatalf("ReleaseReservation: %v", err)
	}
	afterRelease, err := st.GetVoucherByID(ctx, v.ID)
	if err != nil {
		t.Fatalf("GetVoucherByID after release: %v", err)
	}
	if afterRelease.UsedCount != 0 || afterRelease.UsedBudgetVND != 0 {
		t.Fatalf("after release: used_count=%d used_budget_vnd=%d, want 0 / 0", afterRelease.UsedCount, afterRelease.UsedBudgetVND)
	}

	// 3. Per-shop release also restores used_count and used_budget_vnd to 0.
	order2 := "ord-qa13-pg-2-" + suffix
	if _, _, err := st.CommitReservation(ctx, domain.PromotionReservation{
		OrderID: order2,
		UserID:  buyerID,
		Vouchers: []domain.ReservedVoucher{{
			VoucherID:    v.ID,
			Scope:        domain.VoucherScopeShop,
			ShopID:       shopID,
			DiscountVND:  20000,
			HasBudget:    false,
			RulesVersion: v.RulesVersion,
		}},
		BreakdownJSON: []byte(`{"shops":[{"shop_id":"` + shopID + `"}]}`),
	}, now); err != nil {
		t.Fatalf("CommitReservation(2): %v", err)
	}
	if _, err := st.ReleaseReservationShop(ctx, order2, shopID, "sub-"+suffix, false); err != nil {
		t.Fatalf("ReleaseReservationShop: %v", err)
	}
	afterShopRelease, err := st.GetVoucherByID(ctx, v.ID)
	if err != nil {
		t.Fatalf("GetVoucherByID after shop release: %v", err)
	}
	if afterShopRelease.UsedCount != 0 || afterShopRelease.UsedBudgetVND != 0 {
		t.Fatalf("after shop release: used_count=%d used_budget_vnd=%d, want 0 / 0", afterShopRelease.UsedCount, afterShopRelease.UsedBudgetVND)
	}
}
