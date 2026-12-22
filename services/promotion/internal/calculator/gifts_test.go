package calculator

import (
	"testing"
	"time"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/promotion/internal/domain"
)

func TestGrantGifts(t *testing.T) {
	line := func(sku string, qty int32) LineItemInput {
		return LineItemInput{SKUID: sku, Quantity: qty, UnitPriceVND: 100_000}
	}
	program := func(edit func(*domain.GiftProgram)) domain.GiftProgram {
		p := domain.GiftProgram{
			ID: "p1", ShopID: "s1", BuyQuantity: 1, GiftQuantity: 1,
			SKUs: []domain.GiftProgramSKU{{SKUID: "a"}, {SKUID: "b"}},
		}
		if edit != nil {
			edit(&p)
		}
		return p
	}
	type want struct {
		sku               string
		qty, entitled     int32
		reason            string
		missingQty        int32
		missingOrderValue int64
	}
	tests := []struct {
		name      string
		programs  []domain.GiftProgram
		lines     []LineItemInput
		used      map[string]int32
		available map[string]int32
		want      []want
	}{
		{
			name:     "buy 1 get 1 of the same SKU, per SKU",
			programs: []domain.GiftProgram{program(nil)},
			lines:    []LineItemInput{line("b", 3), line("a", 2), line("other", 5)},
			want:     []want{{sku: "a", qty: 2, entitled: 2}, {sku: "b", qty: 3, entitled: 3}},
		},
		{
			name:     "buy 2 get 1 rounds down and does not mix SKUs",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.BuyQuantity = 2 })},
			lines:    []LineItemInput{line("a", 5), line("b", 1)},
			want:     []want{{sku: "a", qty: 2, entitled: 2}, {sku: "b", missingQty: 1}},
		},
		{
			name: "a fixed gift counts all program SKUs together",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) {
				p.BuyQuantity, p.GiftQuantity, p.GiftSKUID = 2, 3, "g"
			})},
			lines: []LineItemInput{line("a", 1), line("b", 3)},
			want:  []want{{sku: "g", qty: 6, entitled: 6}},
		},
		{
			name:     "the per-order cap is spent across SKUs in order",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.MaxGiftsPerOrder = 3 })},
			lines:    []LineItemInput{line("a", 2), line("b", 2)},
			want:     []want{{sku: "a", qty: 2, entitled: 2}, {sku: "b", qty: 1, entitled: 1}},
		},
		{
			name:      "a gift that ran out leaves the per-order cap to the next SKU",
			programs:  []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.BuyQuantity, p.MaxGiftsPerOrder = 2, 1 })},
			lines:     []LineItemInput{line("a", 2), line("b", 2)},
			available: map[string]int32{"a": 2, "b": 9},
			want:      []want{{sku: "b", qty: 1, entitled: 1}},
		},
		{
			name:      "an order that got all the gifts one order can get is not told that any ran out",
			programs:  []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.MaxGiftsPerOrder = 2 })},
			lines:     []LineItemInput{line("a", 2), line("b", 2)},
			available: map[string]int32{"a": 3, "b": 9},
			want:      []want{{sku: "a", qty: 1, entitled: 1}, {sku: "b", qty: 1, entitled: 1}},
		},
		{
			name:      "below the per-order cap the buyer does learn that a gift ran out",
			programs:  []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.MaxGiftsPerOrder = 3 })},
			lines:     []LineItemInput{line("a", 2), line("b", 1)},
			available: map[string]int32{"a": 2, "b": 9},
			want:      []want{{sku: "a", entitled: 2, reason: GiftShortageOutOfGifts}, {sku: "b", qty: 1, entitled: 1}},
		},
		{
			name:     "no hint to buy more once the buyer's limit is used up",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.BuyQuantity, p.PerUserLimit = 2, 1 })},
			lines:    []LineItemInput{line("a", 1), line("b", 2)},
			want:     []want{{sku: "b", qty: 1, entitled: 1}},
		},
		{
			name:     "above the per-order cap the cheaper gift is given first",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.MaxGiftsPerOrder = 1 })},
			lines:    []LineItemInput{{SKUID: "a", Quantity: 1, UnitPriceVND: 549_000}, {SKUID: "b", Quantity: 1, UnitPriceVND: 99_000}},
			want:     []want{{sku: "b", qty: 1, entitled: 1}},
		},
		{
			name:     "the buyer's own limit",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.PerUserLimit = 3 })},
			lines:    []LineItemInput{line("a", 4)},
			used:     map[string]int32{"p1": 1},
			want:     []want{{sku: "a", qty: 2, entitled: 4, reason: GiftShortageUserLimit}},
		},
		{
			name: "the program's total runs out",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) {
				p.TotalLimit, p.GiftedCount = 10, 10
			})},
			lines: []LineItemInput{line("a", 1)},
			want:  []want{{sku: "a", entitled: 1, reason: GiftShortageOutOfGifts}},
		},
		{
			name:      "paid units take stock before gifts",
			programs:  []domain.GiftProgram{program(nil)},
			lines:     []LineItemInput{line("a", 3)},
			available: map[string]int32{"a": 4},
			want:      []want{{sku: "a", qty: 1, entitled: 3, reason: GiftShortageOutOfGifts}},
		},
		{
			name: "two programs share the stock of one gift",
			programs: []domain.GiftProgram{
				program(func(p *domain.GiftProgram) { p.SKUs, p.GiftSKUID = p.SKUs[:1], "g" }),
				program(func(p *domain.GiftProgram) { p.ID, p.SKUs, p.GiftSKUID = "p2", p.SKUs[1:], "g" }),
			},
			lines:     []LineItemInput{line("a", 2), line("b", 2), line("g", 1)},
			available: map[string]int32{"g": 4},
			want: []want{
				{sku: "g", qty: 2, entitled: 2},
				{sku: "g", qty: 1, entitled: 2, reason: GiftShortageOutOfGifts},
			},
		},
		{
			name:     "below the minimum order the buyer sees what is missing",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.MinOrderVND = 250_000 })},
			lines:    []LineItemInput{line("a", 2)},
			want:     []want{{sku: "a", missingOrderValue: 50_000}},
		},
		{
			name:      "no hint when there is nothing left to give",
			programs:  []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.BuyQuantity, p.GiftSKUID = 2, "g" })},
			lines:     []LineItemInput{line("a", 1)},
			available: map[string]int32{"g": 0},
		},
		{
			name:      "no hint when the units still to buy would take the last gift",
			programs:  []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.BuyQuantity = 2 })},
			lines:     []LineItemInput{line("a", 1), line("b", 1)},
			available: map[string]int32{"a": 2, "b": 3},
			want:      []want{{sku: "b", missingQty: 1}},
		},
		{
			name: "hints together promise no more than the per-order cap",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) {
				p.MinOrderVND, p.MaxGiftsPerOrder = 1_000_000, 1
			})},
			lines: []LineItemInput{line("a", 2), line("b", 2)},
			want:  []want{{sku: "a", missingOrderValue: 600_000}},
		},
		{
			name: "a hint counts only on what the earned gifts leave",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) {
				p.BuyQuantity, p.PerUserLimit = 2, 2
				p.SKUs = append(p.SKUs, domain.GiftProgramSKU{SKUID: "c"})
			})},
			lines:     []LineItemInput{line("a", 1), line("b", 1), line("c", 2)},
			available: map[string]int32{"a": 9, "b": 9, "c": 9},
			want:      []want{{sku: "a", missingQty: 1}, {sku: "c", qty: 1, entitled: 1}},
		},
		{
			name: "no hint when less than what it promises is left",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) {
				p.BuyQuantity, p.GiftQuantity, p.TotalLimit, p.GiftedCount = 2, 2, 10, 9
			})},
			lines: []LineItemInput{line("a", 1)},
		},
		{
			name:     "programs of other shops are ignored",
			programs: []domain.GiftProgram{program(func(p *domain.GiftProgram) { p.ShopID = "s2" })},
			lines:    []LineItemInput{line("a", 1)},
		},
	}
	for _, tc := range tests {
		if tc.available == nil {
			tc.available = map[string]int32{"a": 100, "b": 100, "g": 100}
		}
		t.Run(tc.name, func(t *testing.T) {
			out, err := Calculate(Input{
				Shops: []ShopInput{{ShopID: "s1", Items: tc.lines}},
				Gifts: GiftInput{Programs: tc.programs, UserUsed: tc.used, Available: tc.available},
			})
			if err != nil {
				t.Fatal(err)
			}
			got := out.Breakdown.Shops[0].Gifts
			if len(got) != len(tc.want) {
				t.Fatalf("got %d gifts %v, want %d", len(got), got, len(tc.want))
			}
			for i, w := range tc.want {
				g := got[i]
				if (want{g.SkuId, g.Quantity, g.EntitledQuantity, g.ShortageReason, g.MissingQuantity, g.MissingOrderVnd}) != w {
					t.Errorf("gift %d = %v, want %+v", i, g, w)
				}
				// "g" is the only fixed gift in this table; every other row gives more of the bought SKU.
				if g.SameSku != (g.SkuId != "g") {
					t.Errorf("gift %d same_sku = %v", i, g.SameSku)
				}
			}
			var paid int64
			for _, l := range tc.lines {
				paid += l.UnitPriceVND * int64(l.Quantity)
			}
			if out.Breakdown.FinalPayableVnd != paid || out.Breakdown.TotalDiscountVnd != 0 {
				t.Errorf("gifts changed the amounts: payable %d, discount %d", out.Breakdown.FinalPayableVnd, out.Breakdown.TotalDiscountVnd)
			}
		})
	}
}

// Flash Sale units are already sold below price, so they take stock but earn nothing.
func TestGrantGiftsSkipsFlashSaleUnits(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	flash := &domain.FlashSaleItem{
		ID: "f1", ShopID: "s1", SKUID: "a", FlashPriceVND: 60_000, RemainingSlots: 10,
		Status: domain.FlashStatusApproved, StartsAt: now.Add(-time.Hour), EndsAt: now.Add(time.Hour),
	}
	run := func(flashID string) *promotionv1.ShopDiscountBreakdown {
		out, err := Calculate(Input{
			Now: now,
			Shops: []ShopInput{{ShopID: "s1", Items: []LineItemInput{
				{SKUID: "a", Quantity: 2, UnitPriceVND: 100_000, FlashSaleItemID: flashID},
			}}},
			FlashItems: map[string]FlashItemCandidate{"f1": {Item: flash, Found: true}},
			Gifts: GiftInput{Available: map[string]int32{"a": 100}, Programs: []domain.GiftProgram{{
				ID: "p1", ShopID: "s1", BuyQuantity: 1, GiftQuantity: 1, SKUs: []domain.GiftProgramSKU{{SKUID: "a"}},
			}}},
		})
		if err != nil {
			t.Fatal(err)
		}
		return out.Breakdown.Shops[0]
	}
	if got := run("f1"); got.FlashSaleDiscountVnd != 80_000 || len(got.Gifts) != 0 {
		t.Errorf("flash line: discount %d, gifts %v; want 80000 and none", got.FlashSaleDiscountVnd, got.Gifts)
	}
	// A dead Flash Sale falls back to the regular price in previews, and then the units count again.
	if got := run("gone"); len(got.Gifts) != 1 || got.Gifts[0].Quantity != 2 {
		t.Errorf("regular-price line: gifts %v, want 2 units", got.Gifts)
	}
}
