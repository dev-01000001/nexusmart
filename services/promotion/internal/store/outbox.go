package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"go.opentelemetry.io/otel/trace"

	"github.com/nexusmart/core/pkg/common/jetstream"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/promotion/internal/domain"
)

const (
	// SubjectShopDiscountChanged is the NATS JetStream subject for UC-S18 shop discount indexing.
	SubjectShopDiscountChanged = "promotion.shop_discount_changed"
)

type skuProductMapKey struct{}

// WithSKUProductIDs attaches a pre-resolved sku_id -> product_id map to ctx for backfilling
// legacy shop_discount_program_items rows inside store transactions without performing gRPC inside TX.
func WithSKUProductIDs(ctx context.Context, m map[string]string) context.Context {
	if len(m) == 0 {
		return ctx
	}
	cp := make(map[string]string, len(m))
	for k, v := range m {
		if k != "" && v != "" {
			cp[k] = v
		}
	}
	if len(cp) == 0 {
		return ctx
	}
	return context.WithValue(ctx, skuProductMapKey{}, cp)
}

func skuProductIDsFromContext(ctx context.Context) map[string]string {
	if ctx == nil {
		return nil
	}
	m, _ := ctx.Value(skuProductMapKey{}).(map[string]string)
	return m
}

func extractTraceMetadata(ctx context.Context) (traceID, traceparent string) {
	if ctx == nil {
		return "", ""
	}
	if sc := trace.SpanContextFromContext(ctx); sc.IsValid() {
		traceID = sc.TraceID().String()
	}
	hdrs := make(map[string]string, 2)
	telemetry.InjectTraceHeaders(ctx, hdrs)
	traceparent = hdrs["traceparent"]
	return traceID, traceparent
}

func buildShopDiscountOutboxEvent(
	ctx context.Context,
	programID, shopID, action string,
	version int64,
	products []domain.ShopDiscountProductPrice,
	now time.Time,
) (domain.OutboxEvent, bool, error) {
	if len(products) == 0 {
		return domain.OutboxEvent{}, false, nil
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	sort.Slice(products, func(i, j int) bool {
		return products[i].ProductID < products[j].ProductID
	})
	payload := domain.ShopDiscountChangedPayload{
		ProgramID:  programID,
		ShopID:     shopID,
		Action:     action,
		Version:    version,
		Products:   products,
		OccurredAt: now.UTC().Format(time.RFC3339),
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return domain.OutboxEvent{}, false, fmt.Errorf("marshal %s payload: %w", SubjectShopDiscountChanged, err)
	}
	traceID, traceparent := extractTraceMetadata(ctx)
	return domain.OutboxEvent{
		ID:          uuid.NewString(),
		EventType:   SubjectShopDiscountChanged,
		AggregateID: programID,
		TraceID:     traceID,
		Traceparent: traceparent,
		PayloadJSON: raw,
		CreatedAt:   now.UTC(),
	}, true, nil
}

func insertOutboxEventTx(ctx context.Context, tx pgx.Tx, ev domain.OutboxEvent) error {
	if ev.ID == "" {
		ev.ID = uuid.NewString()
	}
	if ev.CreatedAt.IsZero() {
		ev.CreatedAt = time.Now().UTC()
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO outbox_events (
			id, event_type, aggregate_id, trace_id, traceparent, payload_json, created_at
		) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
	`, ev.ID, ev.EventType, ev.AggregateID, ev.TraceID, ev.Traceparent, string(ev.PayloadJSON), ev.CreatedAt.UTC())
	if err != nil {
		return fmt.Errorf("insert promotion outbox event: %w", err)
	}
	return nil
}

// computeProductDiscountsFromItems computes lowest active discounted_price_vnd (and paired original_price_vnd)
// per affected product_id, emitting 0/0 for any affected product with no remaining active discount.
func computeProductDiscountsFromItems(
	affectedProductIDs []string,
	activeItems []domain.ShopDiscountProgramItem,
) []domain.ShopDiscountProductPrice {
	affected := make(map[string]struct{}, len(affectedProductIDs))
	for _, pid := range affectedProductIDs {
		pid = strings.TrimSpace(pid)
		if pid != "" {
			affected[pid] = struct{}{}
		}
	}
	if len(affected) == 0 {
		return nil
	}

	type bestPrice struct {
		eff   int64
		orig  int64
		skuID string
	}
	bestByProd := make(map[string]bestPrice, len(affected))
	for _, it := range activeItems {
		pid := strings.TrimSpace(it.ProductID)
		if pid == "" {
			continue
		}
		if _, ok := affected[pid]; !ok {
			continue
		}
		if it.DiscountedPriceVND <= 0 {
			continue
		}
		cur, exists := bestByProd[pid]
		if !exists ||
			it.DiscountedPriceVND < cur.eff ||
			(it.DiscountedPriceVND == cur.eff && it.OriginalPriceVND > cur.orig) ||
			(it.DiscountedPriceVND == cur.eff && it.OriginalPriceVND == cur.orig && it.SKUID < cur.skuID) {
			bestByProd[pid] = bestPrice{
				eff:   it.DiscountedPriceVND,
				orig:  it.OriginalPriceVND,
				skuID: it.SKUID,
			}
		}
	}

	out := make([]domain.ShopDiscountProductPrice, 0, len(affected))
	for pid := range affected {
		if b, ok := bestByProd[pid]; ok {
			out = append(out, domain.ShopDiscountProductPrice{
				ProductID:         pid,
				EffectivePriceVND: b.eff,
				OriginalPriceVND:  b.orig,
			})
		} else {
			out = append(out, domain.ShopDiscountProductPrice{
				ProductID:         pid,
				EffectivePriceVND: 0,
				OriginalPriceVND:  0,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].ProductID < out[j].ProductID
	})
	return out
}

func collectProductIDsFromItems(items []domain.ShopDiscountProgramItem, fallback map[string]string) []string {
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, it := range items {
		pid := strings.TrimSpace(it.ProductID)
		if pid == "" && fallback != nil {
			pid = strings.TrimSpace(fallback[it.SKUID])
		}
		if pid == "" {
			continue
		}
		if _, ok := seen[pid]; ok {
			continue
		}
		seen[pid] = struct{}{}
		out = append(out, pid)
	}
	sort.Strings(out)
	return out
}

func queryActiveShopProductPricesTx(
	ctx context.Context,
	tx pgx.Tx,
	shopID string,
	affectedProductIDs []string,
	now time.Time,
) ([]domain.ShopDiscountProductPrice, error) {
	if len(affectedProductIDs) == 0 {
		return nil, nil
	}
	const q = `
		SELECT sdi.sku_id, sdi.product_id, sdi.original_price_vnd, sdi.discounted_price_vnd
		FROM shop_discount_program_items sdi
		JOIN shop_discount_programs sdp ON sdp.id = sdi.program_id
		WHERE sdi.shop_id = $1
		  AND sdi.product_id = ANY($2::text[])
		  AND sdp.status <> 'ENDED'
		  AND sdp.ended_at IS NULL
		  AND sdp.starts_at <= $3
		  AND sdp.ends_at > $3
	`
	rows, err := tx.Query(ctx, q, shopID, affectedProductIDs, now.UTC())
	if err != nil {
		return nil, fmt.Errorf("query active shop product discount prices: %w", err)
	}
	defer rows.Close()

	activeItems := make([]domain.ShopDiscountProgramItem, 0)
	for rows.Next() {
		var it domain.ShopDiscountProgramItem
		if scanErr := rows.Scan(&it.SKUID, &it.ProductID, &it.OriginalPriceVND, &it.DiscountedPriceVND); scanErr != nil {
			return nil, fmt.Errorf("scan active shop product discount price: %w", scanErr)
		}
		activeItems = append(activeItems, it)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate active shop product discount prices: %w", err)
	}
	return computeProductDiscountsFromItems(affectedProductIDs, activeItems), nil
}

// ListDueShopDiscountProgramSKUs returns SKU IDs on due (SCHEDULED->ACTIVE or ACTIVE->ENDED)
// shop discount programs that do not yet have product_id populated (legacy rows pre-migration 008).
func (s *PostgresStore) ListDueShopDiscountProgramSKUs(ctx context.Context, now time.Time) ([]string, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	const q = `
		SELECT DISTINCT sdi.sku_id
		FROM shop_discount_program_items sdi
		JOIN shop_discount_programs sdp ON sdp.id = sdi.program_id
		WHERE sdi.product_id = ''
		  AND sdp.ended_at IS NULL
		  AND (
		      (sdp.status = 'SCHEDULED' AND sdp.starts_at <= $1 AND sdp.ends_at > $1)
		      OR (sdp.status IN ('SCHEDULED', 'ACTIVE') AND sdp.ends_at <= $1)
		  )
		ORDER BY sdi.sku_id ASC
		LIMIT 200
	`
	rows, err := s.pool.Query(ctx, q, now.UTC())
	if err != nil {
		return nil, fmt.Errorf("list due shop discount program skus: %w", err)
	}
	defer rows.Close()

	var skus []string
	for rows.Next() {
		var skuID string
		if scanErr := rows.Scan(&skuID); scanErr != nil {
			return nil, fmt.Errorf("scan due shop discount sku: %w", scanErr)
		}
		skus = append(skus, skuID)
	}
	return skus, rows.Err()
}

// SweepDueShopDiscountPrograms transitions due SCHEDULED -> ACTIVE and expired ACTIVE/SCHEDULED -> ENDED
// shop discount programs, emitting promotion.shop_discount_changed via transactional outbox (UC-S18).
func (s *PostgresStore) SweepDueShopDiscountPrograms(ctx context.Context, now time.Time, skuProductIDs map[string]string) (int, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	now = now.UTC()

	const listQ = `
		SELECT id
		FROM shop_discount_programs
		WHERE ended_at IS NULL
		  AND (
		      (status = 'SCHEDULED' AND starts_at <= $1 AND ends_at > $1)
		      OR (status IN ('SCHEDULED', 'ACTIVE') AND ends_at <= $1)
		  )
		ORDER BY starts_at ASC, id ASC
		LIMIT 100
	`
	rows, err := s.pool.Query(ctx, listQ, now)
	if err != nil {
		return 0, fmt.Errorf("list due shop discount programs: %w", err)
	}
	var ids []string
	for rows.Next() {
		var id string
		if scanErr := rows.Scan(&id); scanErr != nil {
			rows.Close()
			return 0, fmt.Errorf("scan due shop discount program id: %w", scanErr)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, fmt.Errorf("iterate due shop discount program ids: %w", err)
	}
	rows.Close()

	transitioned := 0
	for _, id := range ids {
		ok, txErr := s.transitionDueShopDiscountProgramTx(ctx, id, now, skuProductIDs)
		if txErr != nil {
			return transitioned, txErr
		}
		if ok {
			transitioned++
		}
	}
	return transitioned, nil
}

func (s *PostgresStore) transitionDueShopDiscountProgramTx(
	ctx context.Context,
	programID string,
	now time.Time,
	skuProductIDs map[string]string,
) (bool, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return false, fmt.Errorf("begin due shop discount transition tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	prog, err := scanShopDiscountProgram(tx.QueryRow(ctx, `
		SELECT id, shop_id, name, starts_at, ends_at, status, ended_at, event_version, created_by, created_at, updated_at
		FROM shop_discount_programs
		WHERE id = $1
		FOR UPDATE SKIP LOCKED
	`, programID))
	if errorsIsNoRows(err) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("lock due shop discount program %s: %w", programID, err)
	}
	if prog.EndedAt != nil || prog.Status == domain.ShopProgramStatusEnded {
		return false, nil
	}

	var action string
	var newStatus string
	var setEndedAt *time.Time
	emitEvent := false

	switch {
	case !prog.EndsAt.After(now):
		newStatus = domain.ShopProgramStatusEnded
		t := prog.EndsAt.UTC()
		setEndedAt = &t
		action = "ENDED"
		emitEvent = prog.Status == domain.ShopProgramStatusActive || prog.EventVersion > 0
	case prog.Status == domain.ShopProgramStatusScheduled && !now.Before(prog.StartsAt) && prog.EndsAt.After(now):
		newStatus = domain.ShopProgramStatusActive
		action = "ACTIVATED"
		emitEvent = true
	default:
		return false, nil
	}

	itemsMap, err := s.loadProgramItems(ctx, tx, []string{prog.ID})
	if err != nil {
		return false, err
	}
	items := itemsMap[prog.ID]

	// Backfill missing legacy product_id inside the locked TX if provided.
	for i := range items {
		if items[i].ProductID == "" && skuProductIDs != nil {
			if pid := strings.TrimSpace(skuProductIDs[items[i].SKUID]); pid != "" {
				items[i].ProductID = pid
				if _, updErr := tx.Exec(ctx, `
					UPDATE shop_discount_program_items SET product_id = $2, updated_at = NOW()
					WHERE id = $1 AND product_id = ''
				`, items[i].ID, pid); updErr != nil {
					return false, fmt.Errorf("backfill shop discount item product_id: %w", updErr)
				}
			}
		}
	}

	nextVersion := prog.EventVersion
	if emitEvent {
		nextVersion++
	}
	if _, err := tx.Exec(ctx, `
		UPDATE shop_discount_programs
		SET status = $2,
			ended_at = COALESCE(ended_at, $3),
			event_version = $4,
			updated_at = NOW()
		WHERE id = $1
	`, prog.ID, newStatus, setEndedAt, nextVersion); err != nil {
		return false, fmt.Errorf("update due shop discount program %s: %w", prog.ID, err)
	}

	if emitEvent {
		affectedPIDs := collectProductIDsFromItems(items, skuProductIDs)
		products, pErr := queryActiveShopProductPricesTx(ctx, tx, prog.ShopID, affectedPIDs, now)
		if pErr != nil {
			return false, pErr
		}
		ev, ok, evErr := buildShopDiscountOutboxEvent(ctx, prog.ID, prog.ShopID, action, nextVersion, products, now)
		if evErr != nil {
			return false, evErr
		}
		if ok {
			if insErr := insertOutboxEventTx(ctx, tx, ev); insErr != nil {
				return false, insErr
			}
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit due shop discount transition %s: %w", prog.ID, err)
	}
	return true, nil
}

func errorsIsNoRows(err error) bool {
	return errors.Is(err, pgx.ErrNoRows)
}

// --- Transactional Outbox Relay Persistence (D9-bis) ---

// ProcessPendingOutbox claims eligible unpublished outbox rows via 2-stage CTE (strict per-aggregate
// seq ordering), publishes outside any DB transaction, checks lease budget, and updates status/backoff.
func (s *PostgresStore) ProcessPendingOutbox(
	ctx context.Context,
	limit int32,
	publishFn func(ctx context.Context, ev domain.OutboxEvent) error,
) (int, error) {
	if limit <= 0 {
		limit = 50
	}
	lease := jetstream.DefaultOutboxLease
	pubTimeout := jetstream.DefaultOutboxPublishTimeout
	leaseDeadline := time.Now().UTC().Add(lease)

	claimed, claimToken, err := s.claimPendingOutbox(ctx, limit, lease)
	if err != nil {
		return 0, err
	}
	if len(claimed) == 0 {
		return 0, nil
	}

	var toRelease []string
	defer func() {
		if len(toRelease) > 0 {
			s.releaseOutboxClaims(ctx, toRelease, claimToken)
		}
	}()

	published := 0
	failedAggs := make(map[string]bool)
	for i, ev := range claimed {
		if ctx.Err() != nil {
			for _, rem := range claimed[i:] {
				toRelease = append(toRelease, rem.ID)
			}
			return published, ctx.Err()
		}
		if time.Until(leaseDeadline) < pubTimeout {
			for _, rem := range claimed[i:] {
				toRelease = append(toRelease, rem.ID)
			}
			return published, nil
		}
		aggKey := strings.TrimSpace(ev.AggregateID)
		if aggKey != "" && failedAggs[aggKey] {
			toRelease = append(toRelease, ev.ID)
			continue
		}

		pubCtx, cancel := context.WithTimeout(ctx, pubTimeout)
		pubErr := publishFn(pubCtx, ev)
		cancel()

		if pubErr != nil {
			infraErr := jetstream.IsInfraError(pubErr)
			var backoff time.Duration
			if !infraErr {
				backoff = jetstream.OutboxRetryBackoff(ev.Attempts + 1)
			}
			newAttempts, updated, markErr := s.markOutboxAttemptFailed(ctx, ev.ID, claimToken, pubErr.Error(), backoff)
			if markErr != nil {
				for _, rem := range claimed[i+1:] {
					toRelease = append(toRelease, rem.ID)
				}
				return published, markErr
			}
			if infraErr {
				for _, rem := range claimed[i+1:] {
					toRelease = append(toRelease, rem.ID)
				}
				return published, pubErr
			}
			if !updated {
				for _, rem := range claimed[i+1:] {
					toRelease = append(toRelease, rem.ID)
				}
				return published, nil
			}
			if newAttempts >= jetstream.OutboxPoisonLogAttempt {
				slog.Default().ErrorContext(ctx, "promotion outbox event repeatedly failed",
					slog.String("event_id", ev.ID),
					slog.String("event_type", ev.EventType),
					slog.String("aggregate_id", aggKey),
					slog.Int("attempts", int(newAttempts)),
					slog.String("error", pubErr.Error()),
				)
			}
			if aggKey != "" {
				failedAggs[aggKey] = true
			}
			continue
		}

		ok, markErr := s.markOutboxPublished(ctx, ev.ID, claimToken)
		if markErr != nil {
			for _, rem := range claimed[i+1:] {
				toRelease = append(toRelease, rem.ID)
			}
			return published, markErr
		}
		if !ok {
			for _, rem := range claimed[i+1:] {
				toRelease = append(toRelease, rem.ID)
			}
			return published, nil
		}
		published++
	}
	return published, nil
}

func (s *PostgresStore) claimPendingOutbox(ctx context.Context, limit int32, lease time.Duration) ([]domain.OutboxEvent, string, error) {
	claimToken := uuid.NewString()
	leaseMicros := lease.Microseconds()

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, "", fmt.Errorf("begin claim promotion outbox tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	const q = `
		WITH locked AS (
			SELECT o.id, o.seq, o.aggregate_id
			FROM outbox_events o
			WHERE o.published_at IS NULL
			  AND (o.claimed_until IS NULL OR o.claimed_until <= NOW())
			  AND (
			      o.aggregate_id = ''
			      OR NOT EXISTS (
			          SELECT 1
			          FROM outbox_events prev
			          WHERE prev.published_at IS NULL
			            AND prev.aggregate_id = o.aggregate_id
			            AND prev.seq < o.seq
			            AND prev.claimed_until > NOW()
			      )
			  )
			ORDER BY o.seq ASC
			LIMIT $1
			FOR UPDATE OF o SKIP LOCKED
		),
		eligible AS (
			SELECT l.id
			FROM locked l
			WHERE l.aggregate_id = ''
			   OR NOT EXISTS (
			       SELECT 1
			       FROM outbox_events prev
			       WHERE prev.published_at IS NULL
			         AND prev.aggregate_id = l.aggregate_id
			         AND prev.seq < l.seq
			         AND prev.id NOT IN (SELECT id FROM locked)
			   )
		)
		UPDATE outbox_events o
		SET claimed_until = NOW() + ($2::bigint * INTERVAL '1 microsecond'),
		    claim_token = $3
		FROM eligible e
		WHERE o.id = e.id
		RETURNING o.id, o.seq, o.event_type, o.aggregate_id, o.trace_id, o.traceparent,
		          o.payload_json, o.published_at, o.attempts, o.last_error,
		          o.claimed_until, o.claim_token, o.created_at
	`
	rows, err := tx.Query(ctx, q, limit, leaseMicros, claimToken)
	if err != nil {
		return nil, "", fmt.Errorf("claim promotion outbox: %w", err)
	}
	defer rows.Close()

	var events []domain.OutboxEvent
	for rows.Next() {
		var ev domain.OutboxEvent
		if scanErr := rows.Scan(
			&ev.ID, &ev.Seq, &ev.EventType, &ev.AggregateID, &ev.TraceID, &ev.Traceparent,
			&ev.PayloadJSON, &ev.PublishedAt, &ev.Attempts, &ev.LastError,
			&ev.ClaimedUntil, &ev.ClaimToken, &ev.CreatedAt,
		); scanErr != nil {
			return nil, "", fmt.Errorf("scan promotion outbox event: %w", scanErr)
		}
		events = append(events, ev)
	}
	if err := rows.Err(); err != nil {
		return nil, "", fmt.Errorf("iterate promotion outbox events: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, "", fmt.Errorf("commit claim promotion outbox: %w", err)
	}

	sort.Slice(events, func(i, j int) bool {
		return events[i].Seq < events[j].Seq
	})
	return events, claimToken, nil
}

func (s *PostgresStore) markOutboxPublished(ctx context.Context, id, claimToken string) (bool, error) {
	tag, err := s.pool.Exec(ctx, `
		UPDATE outbox_events
		SET published_at = NOW(),
		    claimed_until = NULL,
		    claim_token = '',
		    last_error = ''
		WHERE id = $1 AND claim_token = $2 AND published_at IS NULL
	`, id, claimToken)
	if err != nil {
		return false, fmt.Errorf("mark promotion outbox published: %w", err)
	}
	return tag.RowsAffected() > 0, nil
}

func (s *PostgresStore) markOutboxAttemptFailed(ctx context.Context, id, claimToken, errMsg string, backoff time.Duration) (int32, bool, error) {
	var attempts int32
	var claimedUntilExpr *time.Time
	if backoff > 0 {
		t := time.Now().UTC().Add(backoff)
		claimedUntilExpr = &t
	}
	err := s.pool.QueryRow(ctx, `
		UPDATE outbox_events
		SET attempts = attempts + 1,
		    last_error = $3,
		    claimed_until = $4,
		    claim_token = ''
		WHERE id = $1 AND claim_token = $2 AND published_at IS NULL
		RETURNING attempts
	`, id, claimToken, errMsg, claimedUntilExpr).Scan(&attempts)
	if errorsIsNoRows(err) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, fmt.Errorf("mark promotion outbox failed: %w", err)
	}
	return attempts, true, nil
}

func (s *PostgresStore) releaseOutboxClaims(ctx context.Context, ids []string, claimToken string) {
	if len(ids) == 0 {
		return
	}
	relCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_, _ = s.pool.Exec(relCtx, `
		UPDATE outbox_events
		SET claimed_until = NULL,
		    claim_token = ''
		WHERE id = ANY($1::text[]) AND claim_token = $2 AND published_at IS NULL
	`, ids, claimToken)
}
