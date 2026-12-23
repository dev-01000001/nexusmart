package store

import (
	"context"
	"testing"
	"time"

	"github.com/nexusmart/core/services/order/internal/db"
)

func TestPostgresVATRates(t *testing.T) {
	st, _ := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	rateAt := func(at time.Time) int32 {
		t.Helper()
		bps, err := st.VATBPSAt(ctx, at)
		if err != nil {
			t.Fatal(err)
		}
		return bps
	}
	add := func(id string, bps int32, from time.Time) {
		t.Helper()
		if _, err := st.AddVATRate(ctx, db.InsertVATRateParams{ID: id, VATBPS: bps, EffectiveFrom: from, CreatedBy: "admin-1"}); err != nil {
			t.Fatal(err)
		}
	}

	if got := rateAt(now); got != 0 {
		t.Fatalf("no entry yet: %d bps, want 0", got)
	}
	add("v1", 800, now)
	add("v2", 850, now) // same moment: the later entry wins
	add("v3", 1000, now.Add(time.Hour))
	if got := rateAt(now); got != 850 {
		t.Errorf("rate now: %d, want 850", got)
	}
	if got := rateAt(now.Add(time.Hour)); got != 1000 {
		t.Errorf("rate in an hour: %d, want 1000", got)
	}
	rates, err := st.ListVATRates(ctx)
	if err != nil || len(rates) != 3 || rates[0].ID != "v3" || rates[1].ID != "v2" {
		t.Errorf("history order: %+v, %v", rates, err)
	}
	if _, err := st.AddVATRate(ctx, db.InsertVATRateParams{ID: "bad", VATBPS: 2001, EffectiveFrom: now}); err == nil {
		t.Error("2001 bps must be rejected by the database")
	}

	seedPGCheckoutGroupWithOrder(t, st, "grp-vat", "buyer-vat", "shop-1", "idem-vat", db.InsertOrderParams{
		ID: "ord-vat", OrderCode: "NM-VAT", CheckoutGroupID: "grp-vat", BuyerID: "buyer-vat", ShopID: "shop-1",
		Status: "CONFIRMED", PaymentMethod: "COD", PaymentStatus: "PENDING", SubtotalVND: 540_000, TotalPayableVND: 540_000,
		ShippingAddressJSON: []byte(`{}`), SalesChannel: "STOREFRONT", StorefrontShopID: "shop-1", VATBPS: 850,
	}, now)
	agg, err := st.GetOrderWithDetails(ctx, "ord-vat")
	if err != nil || agg.Order.VATBPS != 850 {
		t.Errorf("stored order rate: %+v, %v", agg, err)
	}
}
