package store

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestUCB26_PGStore_UpdateShipmentAddressAndPickedUpGuard(t *testing.T) {
	dsn := os.Getenv("TEST_SHIPPING_DB_URL")
	if dsn == "" {
		t.Skip("TEST_SHIPPING_DB_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	st := NewPGStore(pool)
	if err := st.MigrateAndSeed(ctx); err != nil {
		t.Fatalf("MigrateAndSeed: %v", err)
	}

	now := time.Now().UTC().Truncate(time.Microsecond)
	shID := uuid.NewString()
	ordID := uuid.NewString()
	sh := &Shipment{
		ID:                shID,
		OrderID:           ordID,
		ShopID:            uuid.NewString(),
		BuyerID:           uuid.NewString(),
		Direction:         DirectionForward,
		CarrierCode:       "ghn",
		ServiceCode:       "STANDARD",
		TrackingCode:      "GHN-PG-" + shID[:8],
		LabelURL:          "http://localhost/labels/test",
		Status:            "created",
		FeeVND:            22000,
		CODAmountVND:      100000,
		WeightGrams:       500,
		FromName:          "Shop",
		FromPhone:         "0901111111",
		FromStreetAddress: "1 Le Loi",
		FromProvinceCode:  "79",
		FromWardCode:      "26740",
		ToName:            "Old Buyer",
		ToPhone:           "0902222222",
		ToStreetAddress:   "2 Nguyen Hue",
		ToProvinceCode:    "79",
		ToWardCode:        "26740",
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	if _, _, err := st.CreateShipment(ctx, sh, &ShipmentEvent{
		ID:          uuid.NewString(),
		ShipmentID:  shID,
		Status:      "created",
		RawStatus:   "created",
		Description: "Đã tạo vận đơn",
		OccurredAt:  now,
	}); err != nil {
		t.Fatalf("CreateShipment: %v", err)
	}

	fetched, err := st.GetShipmentByID(ctx, shID)
	if err != nil || fetched.TrackingCode != sh.TrackingCode {
		t.Fatalf("GetShipmentByID: sh=%+v err=%v", fetched, err)
	}

	updated, err := st.UpdateShipmentAddress(ctx, UpdateShipmentParams{
		ShipmentID:      shID,
		ToName:          "New Buyer",
		ToPhone:         "0903333333",
		ToStreetAddress: "99 Trang Tien",
		ToProvinceCode:  "01",
		ToWardCode:      "00004",
		FeeVND:          38000,
		CODAmountVND:    116000,
		HasCODAmountVND: true,
		Event: &ShipmentEvent{
			ID:          uuid.NewString(),
			ShipmentID:  shID,
			Status:      "created",
			RawStatus:   "address_updated",
			Description: "Đã cập nhật địa chỉ nhận hàng",
			OccurredAt:  now.Add(time.Second),
		},
	})
	if err != nil {
		t.Fatalf("UpdateShipmentAddress: %v", err)
	}
	if updated.ToName != "New Buyer" || updated.FeeVND != 38000 || updated.CODAmountVND != 116000 || updated.ToProvinceCode != "01" {
		t.Fatalf("unexpected updated shipment: %+v", updated)
	}

	// Mark shipment as delivering and ensure UpdateShipmentAddress rejects with ErrCannotCancel.
	if _, err := pool.Exec(ctx, `UPDATE shipments SET status = 'delivering' WHERE id = $1`, shID); err != nil {
		t.Fatalf("force status delivering: %v", err)
	}
	if _, err := st.UpdateShipmentAddress(ctx, UpdateShipmentParams{
		ShipmentID:      shID,
		ToName:          "Late Buyer",
		ToPhone:         "0903333333",
		ToStreetAddress: "100 Late St",
		ToProvinceCode:  "01",
		ToWardCode:      "00004",
	}); !errors.Is(err, ErrCannotCancel) {
		t.Fatalf("expected ErrCannotCancel when status=delivering, got %v", err)
	}
}
