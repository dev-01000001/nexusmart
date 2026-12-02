package store

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/notification/internal/db"
)

func TestPGStoreListNotificationsSameCreatedAtAndIdempotentMigrate(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_NOTIFICATION_DB_URL"))
	if dsn == "" {
		t.Skip("TEST_NOTIFICATION_DB_URL not set; skipping Postgres notification ordering test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	adminPool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect admin pool: %v", err)
	}
	defer adminPool.Close()

	schemaName := "test_notif_seq_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	if _, err := adminPool.Exec(ctx, fmt.Sprintf("CREATE SCHEMA %s", schemaName)); err != nil {
		t.Fatalf("create schema %s: %v", schemaName, err)
	}
	t.Cleanup(func() {
		dropCtx, dropCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer dropCancel()
		_, _ = adminPool.Exec(dropCtx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
	})

	poolCfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatalf("parse dsn: %v", err)
	}
	if poolCfg.ConnConfig.RuntimeParams == nil {
		poolCfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	poolCfg.ConnConfig.RuntimeParams["search_path"] = schemaName

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		t.Fatalf("connect isolated pool: %v", err)
	}
	defer pool.Close()

	// Run db.Migrate TWICE to verify 000006 (and all earlier migrations) are strictly idempotent
	// on repeated startups and do not create orphan sequences.
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("first db.Migrate failed: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("second db.Migrate failed (not idempotent): %v", err)
	}

	var seqCount int
	if err := pool.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relkind = 'S'
	`, schemaName).Scan(&seqCount); err != nil {
		t.Fatalf("count sequences: %v", err)
	}
	if seqCount != 1 {
		t.Fatalf("expected exactly 1 sequence after repeated db.Migrate (no orphan sequences), got %d", seqCount)
	}

	pgStore := NewPGStore(pool)
	sameTime := time.Date(2026, 12, 2, 8, 30, 0, 0, time.UTC)
	userID := "buyer-cod-seq-pg"

	// Insert COD order.created FIRST with lexicographically HIGHER UUID, then order.confirmed SECOND
	// with lexicographically LOWER UUID, both sharing the exact same created_at.
	var createdSeq, confirmedSeq int64
	if _, err := pgStore.ProcessEventTx(ctx, "evt-pg-cod-created", "order.created", func(tx TxStore) error {
		saved, insErr := tx.InsertNotification(ctx, Notification{
			ID:        "ffffffff-ffff-4fff-8fff-ffffffffffff",
			UserID:    userID,
			Category:  CategoryOrder,
			Title:     "Đã đặt hàng (thanh toán khi nhận hàng)",
			Body:      "Đã đặt đơn hàng NM-20261202-COD01.",
			EventID:   "evt-pg-cod-created",
			CreatedAt: sameTime,
		})
		if insErr != nil {
			return insErr
		}
		createdSeq = saved.Seq
		return nil
	}); err != nil {
		t.Fatalf("insert created notification: %v", err)
	}

	if _, err := pgStore.ProcessEventTx(ctx, "evt-pg-cod-confirmed", "order.confirmed", func(tx TxStore) error {
		saved, insErr := tx.InsertNotification(ctx, Notification{
			ID:        "00000000-0000-4000-8000-000000000001",
			UserID:    userID,
			Category:  CategoryOrder,
			Title:     "Đơn hàng NM-20261202-COD01 đã được xác nhận",
			Body:      "Đơn hàng NM-20261202-COD01 đã xác nhận.",
			EventID:   "evt-pg-cod-confirmed",
			CreatedAt: sameTime,
		})
		if insErr != nil {
			return insErr
		}
		confirmedSeq = saved.Seq
		return nil
	}); err != nil {
		t.Fatalf("insert confirmed notification: %v", err)
	}

	if confirmedSeq <= createdSeq {
		t.Fatalf("expected strictly increasing seq: created=%d confirmed=%d", createdSeq, confirmedSeq)
	}

	items, unread, total, err := pgStore.ListNotifications(ctx, userID, "", false, 20, 0)
	if err != nil {
		t.Fatalf("ListNotifications: %v", err)
	}
	if total != 2 || unread != 2 || len(items) != 2 {
		t.Fatalf("expected 2 notifications, got len=%d unread=%d total=%d", len(items), unread, total)
	}
	if items[0].EventID != "evt-pg-cod-confirmed" || items[1].EventID != "evt-pg-cod-created" {
		t.Fatalf("same created_at must tie-break by seq DESC (confirmed first, created second), got [%s (seq=%d), %s (seq=%d)]",
			items[0].EventID, items[0].Seq, items[1].EventID, items[1].Seq)
	}

	// Verify pagination consistency across page 1 and page 2 with limit=1.
	page1, _, _, err := pgStore.ListNotifications(ctx, userID, CategoryOrder, false, 1, 0)
	if err != nil || len(page1) != 1 || page1[0].EventID != "evt-pg-cod-confirmed" {
		t.Fatalf("page 1 mismatch: items=%+v err=%v", page1, err)
	}
	page2, _, _, err := pgStore.ListNotifications(ctx, userID, CategoryOrder, false, 1, 1)
	if err != nil || len(page2) != 1 || page2[0].EventID != "evt-pg-cod-created" {
		t.Fatalf("page 2 mismatch: items=%+v err=%v", page2, err)
	}
}
