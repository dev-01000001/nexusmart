package store

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestExpectedDeliveryAndInspectionPolicy_PG(t *testing.T) {
	pool := openIsolatedShippingTestPool(t)
	ctx := context.Background()
	st := NewPGStore(pool)
	if err := st.MigrateAndSeed(ctx); err != nil {
		t.Fatalf("MigrateAndSeed failed: %v", err)
	}

	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	first := time.Date(2026, 12, 26, 16, 59, 59, 0, time.UTC)
	for _, at := range []*time.Time{&first, nil} {
		sh, _, err := st.CreateShipment(ctx, &Shipment{
			ID: uuid.NewString(), OrderID: uuid.NewString(), ShopID: "shop-1", CarrierCode: "ghn", TrackingCode: uuid.NewString(),
			Status: "created", WeightGrams: 500, ExpectedDeliveryAt: at, CreatedAt: now, UpdatedAt: now,
		}, nil)
		if err != nil {
			t.Fatalf("CreateShipment: %v", err)
		}
		got, err := st.GetShipmentByID(ctx, sh.ID)
		if err != nil || (at == nil) != (got.ExpectedDeliveryAt == nil) || (at != nil && !got.ExpectedDeliveryAt.Equal(*at)) {
			t.Fatalf("expected delivery = %v (err %v), want %v", got.ExpectedDeliveryAt, err, at)
		}
		later := first.AddDate(0, 0, 1)
		if err := st.SetExpectedDelivery(ctx, sh.ID, later); err != nil {
			t.Fatalf("SetExpectedDelivery: %v", err)
		}
		claimed, err := st.ClaimActiveShipmentsForPoll(ctx, []string{"ghn"}, 1, now, now)
		if err != nil || len(claimed) != 1 || claimed[0].ExpectedDeliveryAt == nil || !claimed[0].ExpectedDeliveryAt.Equal(later) || !claimed[0].UpdatedAt.Equal(now) {
			t.Fatalf("claimed = %+v (err %v), want the later date and an unchanged updated_at", claimed, err)
		}
	}

	save := func(policy string) (*ShopShippingSettings, error) {
		return st.UpsertShopShippingSettings(ctx, &ShopShippingSettings{ShopID: "shop-1", EnabledCarrierCodes: []string{"ghn"}, DefaultWeightGrams: 500, InspectionPolicy: policy})
	}
	for _, tc := range []struct{ save, want string }{
		{"", "VIEW_ONLY"}, // a new shop
		{"NOT_ALLOWED", "NOT_ALLOWED"},
		{"", "NOT_ALLOWED"}, // a client that does not know the setting must not reset it
	} {
		saved, err := save(tc.save)
		if err != nil || saved.InspectionPolicy != tc.want {
			t.Fatalf("saving %q gave %+v (err %v), want %q", tc.save, saved, err, tc.want)
		}
		if got, err := st.GetShopShippingSettings(ctx, "shop-1"); err != nil || got.InspectionPolicy != tc.want {
			t.Fatalf("reading after saving %q gave %+v (err %v), want %q", tc.save, got, err, tc.want)
		}
	}
	if _, err := save("OPEN_AND_KEEP"); err == nil {
		t.Fatal("the database must refuse an unknown policy")
	}
}
