package store_test

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

// The service tests run on the memory store and production on Postgres, so both go through the same checks.
func TestGiftProgramStore(t *testing.T) {
	t.Run("memory", func(t *testing.T) { testGiftProgramStore(t, store.NewMemoryStore()) })
	t.Run("postgres", func(t *testing.T) {
		st, _ := openTestPGStore(t)
		testGiftProgramStore(t, st)
	})
}

func testGiftProgramStore(t *testing.T, st store.Store) {
	ctx := context.Background()
	now := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	id := func(name string) string { return name + "-" + t.Name() + "-" + uuid.NewString()[:8] }
	shopID, skuA, skuB := id("shop"), id("sku-a"), id("sku-b")
	program := func(startsAt, endsAt time.Time, skuIDs ...string) domain.GiftProgram {
		p := domain.GiftProgram{ShopID: shopID, Name: "Mua 1 tặng 1", StartsAt: startsAt, EndsAt: endsAt, BuyQuantity: 1, GiftQuantity: 1}
		for _, sku := range skuIDs {
			p.SKUs = append(p.SKUs, domain.GiftProgramSKU{SKUID: sku, ProductID: "prod-" + sku})
		}
		return p
	}
	reserve := func(orderID, userID string, gifts ...domain.ReservedGift) error {
		_, _, err := st.CommitReservation(ctx, domain.PromotionReservation{OrderID: orderID, UserID: userID, Gifts: gifts}, now)
		return err
	}

	draft := program(now.Add(-time.Hour), now.Add(time.Hour), skuA, skuB)
	draft.PerUserLimit, draft.TotalLimit = 3, 4
	p, err := st.CreateGiftProgram(ctx, draft, now)
	if err != nil {
		t.Fatalf("CreateGiftProgram: %v", err)
	}
	gift := func(sku string, qty int32) domain.ReservedGift {
		return domain.ReservedGift{GiftProgramID: p.ID, SKUID: sku, Quantity: qty, ShopID: shopID, RulesVersion: p.RulesVersion}
	}
	assertCounts := func(step string, wantGifted int32, userID string, wantUsed int32) {
		t.Helper()
		list, _, err := st.ListGiftPrograms(ctx, shopID, "", now, 1, 50)
		if err != nil {
			t.Fatalf("%s: ListGiftPrograms: %v", step, err)
		}
		for _, got := range list {
			if got.ID == p.ID && got.GiftedCount != wantGifted {
				t.Fatalf("%s: gifted_count = %d, want %d", step, got.GiftedCount, wantGifted)
			}
		}
		key := store.UserUsageKey{Kind: domain.UsageKindGift, TargetID: p.ID}
		used, err := st.GetUserUsageBatch(ctx, userID, []store.UserUsageKey{key})
		if err != nil {
			t.Fatalf("%s: GetUserUsageBatch: %v", step, err)
		}
		if used[key] != wantUsed {
			t.Fatalf("%s: usage of %s = %d, want %d", step, userID, used[key], wantUsed)
		}
	}
	activeIDs := func(at time.Time, skuIDs ...string) []string {
		t.Helper()
		list, err := st.ListActiveGiftPrograms(ctx, skuIDs, shopID, at)
		if err != nil {
			t.Fatalf("ListActiveGiftPrograms: %v", err)
		}
		out := make([]string, 0, len(list))
		for _, got := range list {
			out = append(out, got.ID)
		}
		return out
	}

	// One SKU sits in one program at a time; back-to-back windows are fine.
	if _, err := st.CreateGiftProgram(ctx, program(now, now.Add(2*time.Hour), skuB), now); !errors.Is(err, store.ErrOverlappingGiftProgram) {
		t.Fatalf("overlapping create: got %v, want ErrOverlappingGiftProgram", err)
	}
	if _, err := st.CreateGiftProgram(ctx, program(p.EndsAt, p.EndsAt.Add(time.Hour), skuB), now); err != nil {
		t.Fatalf("back-to-back create: %v", err)
	}
	for _, tc := range []struct {
		at   time.Time
		sku  string
		want int
	}{{now, skuA, 1}, {now, id("sku-other"), 0}, {p.StartsAt.Add(-time.Second), skuA, 0}, {p.StartsAt, skuA, 1}, {p.EndsAt, skuA, 0}} {
		if got := activeIDs(tc.at, tc.sku); len(got) != tc.want {
			t.Fatalf("active programs for %s at %s = %v, want %d", tc.sku, tc.at, got, tc.want)
		}
	}

	// Quota and per-user limit count units across the program's SKUs.
	user1, user2 := id("user-1"), id("user-2")
	order1, order2 := id("order-1"), id("order-2")
	if err := reserve(order1, user1, gift(skuA, 2), gift(skuB, 1)); err != nil {
		t.Fatalf("reserve order-1: %v", err)
	}
	assertCounts("after order-1", 3, user1, 3)
	if err := reserve(order1, user1, gift(skuA, 2), gift(skuB, 1)); err != nil {
		t.Fatalf("replay order-1: %v", err)
	}
	assertCounts("after replaying order-1", 3, user1, 3)
	if err := reserve(id("order-x"), user1, gift(skuA, 1)); !errors.Is(err, store.ErrGiftUserLimitExceeded) {
		t.Fatalf("4th unit for user-1: got %v, want ErrGiftUserLimitExceeded", err)
	}
	if err := reserve(id("order-x"), user2, gift(skuA, 2)); !errors.Is(err, store.ErrGiftNotEligibleForCommit) {
		t.Fatalf("5th unit of the program: got %v, want ErrGiftNotEligibleForCommit", err)
	}
	assertCounts("after rejected orders", 3, user1, 3)
	if err := reserve(order2, user2, gift(skuB, 1)); err != nil {
		t.Fatalf("reserve order-2: %v", err)
	}
	assertCounts("after order-2", 4, user2, 1)

	// Cancelling gives the units back once.
	for range 2 {
		if _, err := st.ReleaseReservationShop(ctx, order1, shopID, "", false); err != nil {
			t.Fatalf("ReleaseReservationShop: %v", err)
		}
		assertCounts("after releasing order-1", 1, user1, 0)
	}

	// An edit invalidates gifts computed from the old rules.
	stale := gift(skuA, 1)
	if p, err = st.UpdateGiftProgram(ctx, p.ID, now, func(cur *domain.GiftProgram) error {
		cur.BuyQuantity = 2
		cur.SKUs = cur.SKUs[:1]
		return nil
	}); err != nil {
		t.Fatalf("UpdateGiftProgram: %v", err)
	}
	if p.GiftedCount != 1 || p.BuyQuantity != 2 || len(p.SKUs) != 1 {
		t.Fatalf("updated program = %+v", p)
	}
	if err := reserve(id("order-x"), user1, stale); !errors.Is(err, store.ErrGiftNotEligibleForCommit) {
		t.Fatalf("reserve with old rules: got %v, want ErrGiftNotEligibleForCommit", err)
	}

	// Ending frees the SKU for a new program; a later cancellation still restores the counters.
	if p, err = st.UpdateGiftProgram(ctx, p.ID, now, func(cur *domain.GiftProgram) error {
		cur.EndedAt = &now
		return nil
	}); err != nil {
		t.Fatalf("end program: %v", err)
	}
	if got := activeIDs(now, skuA); len(got) != 0 {
		t.Fatalf("ended program still active: %v", got)
	}
	if err := reserve(id("order-x"), user1, gift(skuA, 1)); !errors.Is(err, store.ErrGiftNotEligibleForCommit) {
		t.Fatalf("reserve from ended program: got %v, want ErrGiftNotEligibleForCommit", err)
	}
	if _, total, err := st.ListGiftPrograms(ctx, shopID, domain.ShopProgramStatusEnded, now, 1, 50); err != nil || total != 1 {
		t.Fatalf("ended programs = %d (%v), want 1", total, err)
	}
	// Sellers load one page: a running program must not be pushed off it by newer ones that ended.
	older, err := st.CreateGiftProgram(ctx, program(now, now.Add(time.Hour), id("sku-c")), now.Add(-time.Minute))
	if err != nil {
		t.Fatalf("CreateGiftProgram: %v", err)
	}
	if list, _, err := st.ListGiftPrograms(ctx, shopID, "", now, 1, 50); err != nil || len(list) != 3 || list[1].ID != older.ID || list[2].ID != p.ID {
		t.Fatalf("listed programs = %+v (%v), want the ended one after the older running one", list, err)
	}
	for range 2 {
		if _, err := st.ReleaseReservation(ctx, order2); err != nil {
			t.Fatalf("ReleaseReservation: %v", err)
		}
		assertCounts("after releasing order-2", 0, user2, 0)
	}
	if _, err := st.UpdateGiftProgram(ctx, id("missing"), now, func(*domain.GiftProgram) error { return nil }); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("update unknown program: got %v, want ErrNotFound", err)
	}

	// Concurrency: one program wins a SKU, and no more units go out than the quota allows.
	countOK := func(n int, wantErr error, call func(i int) error) int32 {
		t.Helper()
		var ok atomic.Int32
		var wg sync.WaitGroup
		for i := range n {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if err := call(i); err == nil {
					ok.Add(1)
				} else if !errors.Is(err, wantErr) {
					t.Errorf("concurrent call %d: %v", i, err)
				}
			}()
		}
		wg.Wait()
		return ok.Load()
	}
	raceSKU := id("sku-race")
	if won := countOK(8, store.ErrOverlappingGiftProgram, func(int) error {
		race := program(now, now.Add(time.Hour), raceSKU)
		race.TotalLimit = 5
		_, err := st.CreateGiftProgram(ctx, race, now)
		return err
	}); won != 1 {
		t.Fatalf("%d concurrent programs took the same SKU, want 1", won)
	}
	race, err := st.ListActiveGiftPrograms(ctx, []string{raceSKU}, "", now)
	if err != nil || len(race) != 1 {
		t.Fatalf("race program = %v (%v)", race, err)
	}
	if won := countOK(20, store.ErrGiftNotEligibleForCommit, func(i int) error {
		return reserve(id(fmt.Sprintf("order-race-%d", i)), id("user-race"), domain.ReservedGift{
			GiftProgramID: race[0].ID, SKUID: raceSKU, Quantity: 1, ShopID: shopID, RulesVersion: race[0].RulesVersion,
		})
	}); won != 5 {
		t.Fatalf("%d concurrent gifts granted, want 5", won)
	}
}
