package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/notification/internal/db"
)

func TestUCB23_PGStore_PushSubscriptionsAndIdempotentMigration(t *testing.T) {
	dsn := os.Getenv("TEST_NOTIFICATION_DB_URL")
	if dsn == "" {
		t.Skip("TEST_NOTIFICATION_DB_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	// Notification re-runs all SQL files on startup: migrating twice must succeed idempotently.
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("first Migrate: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("second Migrate (idempotency check): %v", err)
	}

	st := NewPGStore(pool)
	userID := "pg-push-user-" + uuid.NewString()
	ep1 := "https://fcm.googleapis.com/fcm/send/" + uuid.NewString()

	saved, err := st.UpsertPushSubscription(ctx, PushSubscription{
		UserID:    userID,
		Endpoint:  ep1,
		P256DH:    "pub1",
		Auth:      "auth1",
		UserAgent: "Chrome/130",
	}, 2)
	if err != nil || saved.ID == "" {
		t.Fatalf("UpsertPushSubscription #1: sub=%+v err=%v", saved, err)
	}

	// Re-registering same endpoint updates keys without consuming a new slot.
	updated, err := st.UpsertPushSubscription(ctx, PushSubscription{
		UserID:    userID,
		Endpoint:  ep1,
		P256DH:    "pub1-rotated",
		Auth:      "auth1-rotated",
		UserAgent: "Chrome/131",
	}, 2)
	if err != nil || updated.ID != saved.ID || updated.P256DH != "pub1-rotated" {
		t.Fatalf("UpsertPushSubscription update: %+v err=%v", updated, err)
	}

	// Second distinct endpoint succeeds; third hits maxPerUser=2.
	ep2 := fmt.Sprintf("https://fcm.googleapis.com/fcm/send/%s", uuid.NewString())
	if _, err := st.UpsertPushSubscription(ctx, PushSubscription{
		UserID:   userID,
		Endpoint: ep2,
		P256DH:   "pub2",
		Auth:     "auth2",
	}, 2); err != nil {
		t.Fatalf("UpsertPushSubscription #2: %v", err)
	}
	ep3 := fmt.Sprintf("https://fcm.googleapis.com/fcm/send/%s", uuid.NewString())
	if _, err := st.UpsertPushSubscription(ctx, PushSubscription{
		UserID:   userID,
		Endpoint: ep3,
		P256DH:   "pub3",
		Auth:     "auth3",
	}, 2); !errors.Is(err, ErrPushSubscriptionLimitReached) {
		t.Fatalf("UpsertPushSubscription #3: want ErrPushSubscriptionLimitReached, got %v", err)
	}

	// Owner-scoped delete refuses foreign user, succeeds for owner.
	removed, err := st.DeletePushSubscription(ctx, "other-user", ep1)
	if err != nil || removed {
		t.Fatalf("foreign delete: want removed=false, got removed=%v err=%v", removed, err)
	}
	removed, err = st.DeletePushSubscription(ctx, userID, ep1)
	if err != nil || !removed {
		t.Fatalf("owner delete: want removed=true, got removed=%v err=%v", removed, err)
	}

	// DeletePushSubscriptionByEndpoint removes stale 404/410 subscription.
	if err := st.DeletePushSubscriptionByEndpoint(ctx, ep2); err != nil {
		t.Fatalf("DeletePushSubscriptionByEndpoint: %v", err)
	}
	remaining, err := st.ListPushSubscriptions(ctx, userID)
	if err != nil || len(remaining) != 0 {
		t.Fatalf("expected 0 remaining subscriptions, got %+v err=%v", remaining, err)
	}
}
