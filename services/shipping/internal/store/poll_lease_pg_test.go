package store

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestClaimActiveShipmentsForPoll_PGLeaseWindow(t *testing.T) {
	pool := openIsolatedShippingTestPool(t)
	ctx := context.Background()

	st := NewPGStore(pool)
	if err := st.MigrateAndSeed(ctx); err != nil {
		t.Fatalf("MigrateAndSeed failed: %v", err)
	}

	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	sh, _, err := st.CreateShipment(ctx, &Shipment{
		ID:           uuid.NewString(),
		OrderID:      "pg-poll-lease-" + suffix,
		ShopID:       "shop-lease",
		BuyerID:      "buyer-lease",
		Direction:    DirectionForward,
		CarrierCode:  "ghn",
		ServiceCode:  "STANDARD",
		TrackingCode: "PG-LEASE-" + suffix,
		Status:       "created",
		FeeVND:       22000,
		WeightGrams:  500,
		CreatedAt:    now,
		UpdatedAt:    now,
	}, nil)
	if err != nil {
		t.Fatalf("CreateShipment failed: %v", err)
	}

	const lease = 30 * time.Second

	// Replica A claims the shipment at T0 with staleBefore = T0 - lease.
	claimedA, err := st.ClaimActiveShipmentsForPoll(ctx, []string{"ghn"}, 4, now.Add(-lease), now)
	if err != nil {
		t.Fatalf("replica A ClaimActiveShipmentsForPoll failed: %v", err)
	}
	if len(claimedA) != 1 || claimedA[0].ID != sh.ID {
		t.Fatalf("replica A claimed %d shipments (%+v), want shipment %s", len(claimedA), claimedA, sh.ID)
	}

	// Replica B ticks 1ms later while replica A is still polling: lease window must hold.
	tB := now.Add(1 * time.Millisecond)
	claimedB, err := st.ClaimActiveShipmentsForPoll(ctx, []string{"ghn"}, 4, tB.Add(-lease), tB)
	if err != nil {
		t.Fatalf("replica B ClaimActiveShipmentsForPoll failed: %v", err)
	}
	if len(claimedB) != 0 {
		t.Fatalf("replica B unexpectedly re-claimed %d shipment(s) inside lease window", len(claimedB))
	}

	// After the lease window expires (T0 + lease + 1s), replica B can claim it again.
	tAfter := now.Add(lease + time.Second)
	claimedAfter, err := st.ClaimActiveShipmentsForPoll(ctx, []string{"ghn"}, 4, tAfter.Add(-lease), tAfter)
	if err != nil {
		t.Fatalf("replica B post-lease ClaimActiveShipmentsForPoll failed: %v", err)
	}
	if len(claimedAfter) != 1 || claimedAfter[0].ID != sh.ID {
		t.Fatalf("replica B post-lease claimed %d shipments (%+v), want shipment %s", len(claimedAfter), claimedAfter, sh.ID)
	}
}
