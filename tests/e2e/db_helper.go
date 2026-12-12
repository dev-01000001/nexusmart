package e2e

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// SetDomainCreatedAtOffset adjusts domains.created_at in user_db relative to database NOW()
// so E2E tests can deterministically exercise time-window rules (e.g. 48-hour PENDING hold).
func SetDomainCreatedAtOffset(ctx context.Context, databaseURL, domainID string, offset time.Duration) error {
	dsn := strings.TrimSpace(databaseURL)
	if dsn == "" {
		return fmt.Errorf("user database URL is empty")
	}
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return fmt.Errorf("connect user_db: %w", err)
	}
	defer func() { _ = conn.Close(ctx) }()

	tag, err := conn.Exec(
		ctx,
		`UPDATE domains SET created_at = NOW() + ($1 * INTERVAL '1 second') WHERE id = $2`,
		int64(offset.Seconds()),
		domainID,
	)
	if err != nil {
		return fmt.Errorf("update domain %s created_at: %w", domainID, err)
	}
	if tag.RowsAffected() != 1 {
		return fmt.Errorf("update domain %s created_at: expected 1 row affected, got %d", domainID, tag.RowsAffected())
	}
	return nil
}

// MarkCheckoutGroupFailedForTest transitions a checkout_groups row in order_db to FAILED
// (clearing response_snapshot_json, pending_stock_confirm, and needs_cleanup) so E2E tests
// can deterministically exercise D11(iii) persisted-orders FAILED replay rejection after
// PaymentService.CreatePayment became strictly order-service-only (T17 v-14).
func MarkCheckoutGroupFailedForTest(ctx context.Context, databaseURL, checkoutGroupID, paymentStatus string) error {
	dsn := strings.TrimSpace(databaseURL)
	if dsn == "" {
		return fmt.Errorf("order database URL is empty")
	}
	statusVal := strings.TrimSpace(paymentStatus)
	if statusVal == "" {
		statusVal = "FAILED"
	}
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return fmt.Errorf("connect order_db: %w", err)
	}
	defer func() { _ = conn.Close(ctx) }()

	tag, err := conn.Exec(
		ctx,
		`UPDATE checkout_groups
		 SET status = 'FAILED',
		     payment_status = $2,
		     response_snapshot_json = NULL,
		     pending_stock_confirm = FALSE,
		     needs_cleanup = FALSE,
		     updated_at = NOW()
		 WHERE id = $1`,
		checkoutGroupID,
		statusVal,
	)
	if err != nil {
		return fmt.Errorf("mark checkout_group %s FAILED: %w", checkoutGroupID, err)
	}
	if tag.RowsAffected() != 1 {
		return fmt.Errorf("mark checkout_group %s FAILED: expected 1 row affected, got %d", checkoutGroupID, tag.RowsAffected())
	}
	return nil
}
