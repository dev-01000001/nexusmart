package service

import (
	"context"
	"math"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/promotion/internal/calculator"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestCreditCoinsSecurityHardeningM10(t *testing.T) {
	ms := store.NewMemoryStore()
	svc := NewPromotionService(ms, nil, nil)
	ctx := auth.WithClaims(context.Background(), &auth.Claims{
		Role: auth.RoleSuperAdmin,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: "admin-1",
		},
	})

	// Oversized amount is rejected.
	if _, err := svc.CreditCoins(ctx, &promotionv1.CreditCoinsRequest{
		UserId: "u-1",
		Amount: maxCreditCoinsAmount + 1,
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument for oversized CreditCoins amount, got %v", err)
	}

	// Reserved internal prefixes are rejected.
	for _, ref := range []string{
		"order_refund_reward_clawback:ord-1",
		"order_reward:ord-1",
		"reserve:ord-1",
		"release:ord-1",
		"credit:u-1:abc",
	} {
		if _, err := svc.CreditCoins(ctx, &promotionv1.CreditCoinsRequest{
			UserId:      "u-1",
			Amount:      100,
			ReferenceId: ref,
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected InvalidArgument for reserved ref %q, got %v", ref, err)
		}
	}

	// Repeated calls without reference_id generate distinct UUID refs even under frozen clock.
	frozen := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	svc.nowFn = func() time.Time { return frozen }
	r1, err := svc.CreditCoins(ctx, &promotionv1.CreditCoinsRequest{UserId: "u-1", Amount: 50})
	if err != nil || r1.GetAlreadyCredited() || r1.GetBalance() != 50 {
		t.Fatalf("first credit failed: resp=%+v err=%v", r1, err)
	}
	r2, err := svc.CreditCoins(ctx, &promotionv1.CreditCoinsRequest{UserId: "u-1", Amount: 50})
	if err != nil || r2.GetAlreadyCredited() || r2.GetBalance() != 100 {
		t.Fatalf("second credit at same timestamp collided: resp=%+v err=%v", r2, err)
	}
}

func TestCalculatorGuardsInt32QuantityOverflowH14(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	out, err := calculator.Calculate(calculator.Input{
		Now: now,
		Shops: []calculator.ShopInput{{
			ShopID: "shop-1",
			Items: []calculator.LineItemInput{
				{SKUID: "sku-1", Quantity: 4, UnitPriceVND: 1000, FlashSaleItemID: "fi-1"},
				// Previously: UserUsedCount(5) + alreadyInOrder(4) + MaxInt32 wrapped negative in int32 and bypassed PerUserLimit(10).
				{SKUID: "sku-1", Quantity: math.MaxInt32, UnitPriceVND: 1000, FlashSaleItemID: "fi-1"},
			},
		}},
		FlashItems: map[string]calculator.FlashItemCandidate{
			"fi-1": {
				Found:          true,
				CheckRemaining: true,
				UserUsedCount:  5,
				RemainingSlots: 100,
				Item: &domain.FlashSaleItem{
					ID:            "fi-1",
					ShopID:        "shop-1",
					SKUID:         "sku-1",
					Status:        domain.FlashStatusApproved,
					FlashPriceVND: 500,
					PerUserLimit:  10,
					StartsAt:      now.Add(-time.Hour),
					EndsAt:        now.Add(time.Hour),
				},
			},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if out.Breakdown.GetTotalDiscountVnd() != 2000 {
		t.Fatalf("expected only line 1 discount (2000) when line 2 overflows int32 limits, got %d", out.Breakdown.GetTotalDiscountVnd())
	}
}

func TestReleaseReservationShopTombstoneBlocksLateRewardM08(t *testing.T) {
	ms := store.NewMemoryStore()
	ctx := context.Background()

	// Release with clawbackOnly=false BEFORE order.completed arrives -> writes tombstone.
	if _, err := ms.ReleaseReservationShop(ctx, "grp-1", "shop-1", "ord-sub-1", false); err != nil {
		t.Fatalf("ReleaseReservationShop: %v", err)
	}
	// Late order.completed event must see the tombstone and NOT credit reward coins.
	_, err := ms.ProcessOrderCompletedEvent(ctx, "ev-late-1", "order.completed", "u-1", "ord-sub-1", 100000)
	if err != nil {
		t.Fatalf("ProcessOrderCompletedEvent: %v", err)
	}
	bal, _, err := ms.GetCoinBalance(ctx, "u-1", 10)
	if err != nil {
		t.Fatalf("GetCoinBalance: %v", err)
	}
	if bal != 0 {
		t.Fatalf("expected 0 late reward coins after shop release tombstone, got %d", bal)
	}
}

func TestCommitReservationRejectsShopProgramPriceChangeM09(t *testing.T) {
	ms := store.NewMemoryStore()
	ctx := context.Background()
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)

	prog, err := ms.CreateShopDiscountProgram(ctx, domain.ShopDiscountProgram{
		ID:       "prog-1",
		ShopID:   "shop-1",
		Name:     "Winter Sale",
		Status:   domain.ShopProgramStatusActive,
		StartsAt: now.Add(-time.Hour),
		EndsAt:   now.Add(time.Hour),
		Items: []domain.ShopDiscountProgramItem{{
			ID:                 "sdi-1",
			ProgramID:          "prog-1",
			ShopID:             "shop-1",
			SKUID:              "sku-1",
			OriginalPriceVND:   200000,
			DiscountedPriceVND: 150000,
			PerUserLimit:       5,
		}},
	}, now)
	if err != nil {
		t.Fatalf("CreateShopDiscountProgram: %v", err)
	}

	// Seller edits discounted price to 180000 while checkout holds stale 150000 snapshot.
	if _, err := ms.UpdateShopDiscountProgram(ctx, prog.ID, now, func(cur *domain.ShopDiscountProgram) (bool, error) {
		cur.Items[0].DiscountedPriceVND = 180000
		return true, nil
	}); err != nil {
		t.Fatalf("UpdateShopDiscountProgram: %v", err)
	}

	_, _, err = ms.CommitReservation(ctx, domain.PromotionReservation{
		OrderID: "ord-toctou-1",
		UserID:  "u-1",
		ShopProgramItems: []domain.ReservedShopProgramItem{{
			ShopDiscountProgramItemID: "sdi-1",
			ShopID:                    "shop-1",
			SKUID:                     "sku-1",
			Quantity:                  1,
			DiscountedPriceVND:        150000,
		}},
	}, now)
	if err == nil {
		t.Fatalf("expected ErrShopProgramNotEligibleForCommit when discounted price changed mid-checkout")
	}
}
