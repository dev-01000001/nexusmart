package store

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/nexusmart/core/pkg/common/jetstream"
)

func clampOutboxTimings(lease, pubTimeout time.Duration) (time.Duration, time.Duration) {
	if lease <= 0 {
		lease = jetstream.DefaultOutboxLease
	}
	if lease < 2*time.Millisecond {
		lease = 2 * time.Millisecond
	}
	if pubTimeout <= 0 {
		pubTimeout = jetstream.DefaultOutboxPublishTimeout
	}
	if pubTimeout >= lease {
		pubTimeout = lease / 2
	}
	return lease, pubTimeout
}

func outboxAggregateKey(ev OutboxEvent) string {
	if agg := strings.TrimSpace(ev.AggregateID); agg != "" {
		return agg
	}
	return ev.ID
}

func collectOutboxClaimIDs(skipped []string, remaining []OutboxEvent) []string {
	total := len(skipped) + len(remaining)
	if total == 0 {
		return nil
	}
	ids := make([]string, 0, total)
	ids = append(ids, skipped...)
	for _, ev := range remaining {
		ids = append(ids, ev.ID)
	}
	return ids
}

func (s *PGStore) releaseOutboxClaimIDs(ctx context.Context, ids []string, claimToken string) {
	if len(ids) == 0 {
		return
	}
	relCtx, relCancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer relCancel()
	_, _ = s.pool.Exec(relCtx, `
		UPDATE outbox_events
		SET claim_token = '', claimed_until = NULL
		WHERE id = ANY($1::uuid[])
		  AND claim_token = $2
		  AND published_at IS NULL
	`, ids, claimToken)
}

// ProcessPendingOutbox implements the lease-based transactional outbox relay pattern:
//  1. Claims a batch in a short TX ordered strictly by seq ASC with per-aggregate ordering, then commits.
//  2. Publishes each event outside any DB transaction within remaining lease budget and pubTimeout.
//  3. Marks published/failed guarded by claim_token and releases remaining claims on abort/lost lease.
func (s *PGStore) ProcessPendingOutbox(ctx context.Context, limit int32, publishFn func(ctx context.Context, ev OutboxEvent) error) (int, error) {
	if limit <= 0 {
		return 0, nil
	}
	lease, pubTimeout := clampOutboxTimings(jetstream.DefaultOutboxLease, jetstream.DefaultOutboxPublishTimeout)
	leaseDeadline := time.Now().Add(lease)
	leaseMs := lease.Milliseconds()
	if leaseMs <= 0 {
		leaseMs = 1
	}
	claimToken := uuid.NewString()

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin outbox claim tx: %w", err)
	}
	rows, err := tx.Query(ctx, `
		WITH locked AS (
			SELECT o.id, o.aggregate_id, o.seq
			FROM outbox_events o
			WHERE o.published_at IS NULL
			  AND (o.claimed_until IS NULL OR o.claimed_until <= NOW())
			  AND NOT EXISTS (
				SELECT 1
				FROM outbox_events prev
				WHERE prev.published_at IS NULL
				  AND prev.aggregate_id = o.aggregate_id
				  AND prev.seq < o.seq
				  AND prev.claimed_until IS NOT NULL
				  AND prev.claimed_until > NOW()
			  )
			ORDER BY o.seq ASC
			LIMIT $1
			FOR UPDATE OF o SKIP LOCKED
		),
		eligible AS (
			SELECT l.id
			FROM locked l
			WHERE NOT EXISTS (
				SELECT 1
				FROM outbox_events prev
				WHERE prev.published_at IS NULL
				  AND prev.aggregate_id = l.aggregate_id
				  AND prev.seq < l.seq
				  AND prev.id NOT IN (SELECT id FROM locked)
			)
		)
		UPDATE outbox_events o
		SET claim_token = $2,
		    claimed_until = NOW() + ($3 * INTERVAL '1 millisecond')
		FROM eligible e
		WHERE o.id = e.id
		RETURNING o.id, o.seq, o.aggregate_type, o.aggregate_id, o.event_type,
		          o.payload_json, o.trace_id, o.traceparent, o.attempts, o.last_error, o.created_at
	`, limit, claimToken, leaseMs)
	if err != nil {
		_ = tx.Rollback(ctx)
		return 0, fmt.Errorf("claim pending outbox events: %w", err)
	}

	var batch []OutboxEvent
	for rows.Next() {
		var (
			ev      OutboxEvent
			id      uuid.UUID
			payload []byte
		)
		if scanErr := rows.Scan(
			&id, &ev.Seq, &ev.AggregateType, &ev.AggregateID, &ev.EventType,
			&payload, &ev.TraceID, &ev.Traceparent, &ev.Attempts, &ev.LastError, &ev.CreatedAt,
		); scanErr != nil {
			rows.Close()
			_ = tx.Rollback(ctx)
			return 0, fmt.Errorf("scan outbox event: %w", scanErr)
		}
		ev.ID = id.String()
		ev.PayloadJSON = append([]byte(nil), payload...)
		batch = append(batch, ev)
	}
	if rowsErr := rows.Err(); rowsErr != nil {
		rows.Close()
		_ = tx.Rollback(ctx)
		return 0, fmt.Errorf("iterate outbox events: %w", rowsErr)
	}
	rows.Close()

	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit outbox claim tx: %w", err)
	}
	if len(batch) == 0 {
		return 0, nil
	}

	sort.Slice(batch, func(i, j int) bool {
		if batch[i].Seq != batch[j].Seq {
			return batch[i].Seq < batch[j].Seq
		}
		return batch[i].ID < batch[j].ID
	})

	published := 0
	failedAggs := make(map[string]struct{})
	var skippedIDs []string
	for i, ev := range batch {
		if ctx.Err() != nil {
			s.releaseOutboxClaimIDs(ctx, collectOutboxClaimIDs(skippedIDs, batch[i:]), claimToken)
			return published, ctx.Err()
		}
		if time.Until(leaseDeadline) < pubTimeout {
			s.releaseOutboxClaimIDs(ctx, collectOutboxClaimIDs(skippedIDs, batch[i:]), claimToken)
			return published, nil
		}

		aggKey := outboxAggregateKey(ev)
		if _, blocked := failedAggs[aggKey]; blocked {
			skippedIDs = append(skippedIDs, ev.ID)
			continue
		}

		pubCtx, pubCancel := context.WithTimeout(ctx, pubTimeout)
		pubErr := publishFn(pubCtx, ev)
		pubCancel()
		if pubErr != nil {
			isInfra := jetstream.IsInfraError(pubErr)
			failCtx, failCancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			var newAttempts int32
			var failErr error
			if isInfra {
				failErr = s.pool.QueryRow(failCtx, `
					UPDATE outbox_events
					SET last_error = $1, claim_token = '', claimed_until = NULL
					WHERE id = $2 AND claim_token = $3 AND published_at IS NULL
					RETURNING attempts
				`, pubErr.Error(), ev.ID, claimToken).Scan(&newAttempts)
			} else {
				backoffSec := int64(jetstream.OutboxRetryBackoff(ev.Attempts + 1).Seconds())
				failErr = s.pool.QueryRow(failCtx, `
					UPDATE outbox_events
					SET attempts = attempts + 1,
					    last_error = $1,
					    claim_token = '',
					    claimed_until = NOW() + ($2 * INTERVAL '1 second')
					WHERE id = $3 AND claim_token = $4 AND published_at IS NULL
					RETURNING attempts
				`, pubErr.Error(), backoffSec, ev.ID, claimToken).Scan(&newAttempts)
			}
			failCancel()

			if isInfra {
				releaseFrom := batch[i+1:]
				if failErr != nil {
					releaseFrom = batch[i:]
				}
				s.releaseOutboxClaimIDs(ctx, collectOutboxClaimIDs(skippedIDs, releaseFrom), claimToken)
				return published, pubErr
			}
			if errors.Is(failErr, pgx.ErrNoRows) {
				s.releaseOutboxClaimIDs(ctx, collectOutboxClaimIDs(skippedIDs, batch[i+1:]), claimToken)
				return published, nil
			}
			if failErr != nil {
				s.releaseOutboxClaimIDs(ctx, collectOutboxClaimIDs(skippedIDs, batch[i+1:]), claimToken)
				return published, fmt.Errorf("mark outbox event attempt failed: %w", failErr)
			}
			if newAttempts >= jetstream.OutboxPoisonLogAttempt {
				slog.Default().ErrorContext(ctx, "chat outbox event repeatedly failing publish",
					slog.String("event_id", ev.ID),
					slog.String("event_type", ev.EventType),
					slog.Int("attempts", int(newAttempts)),
					slog.String("error", pubErr.Error()),
				)
			}
			failedAggs[aggKey] = struct{}{}
			continue
		}

		ackCtx, ackCancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		tag, markErr := s.pool.Exec(ackCtx, `
			UPDATE outbox_events
			SET published_at = NOW(), claim_token = '', claimed_until = NULL
			WHERE id = $1 AND claim_token = $2 AND published_at IS NULL
		`, ev.ID, claimToken)
		ackCancel()
		if markErr != nil {
			s.releaseOutboxClaimIDs(ctx, collectOutboxClaimIDs(skippedIDs, batch[i+1:]), claimToken)
			return published, fmt.Errorf("mark outbox event published: %w", markErr)
		}
		if tag.RowsAffected() == 0 {
			s.releaseOutboxClaimIDs(ctx, collectOutboxClaimIDs(skippedIDs, batch[i+1:]), claimToken)
			return published, nil
		}
		published++
	}

	if len(skippedIDs) > 0 {
		s.releaseOutboxClaimIDs(ctx, skippedIDs, claimToken)
	}
	return published, nil
}
