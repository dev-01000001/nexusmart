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
	"github.com/nexusmart/core/pkg/common/telemetry"
)

const (
	handoffAggregateType           = "handoff_ticket"
	defaultOutboxLease             = 30 * time.Second
	defaultOutboxPublishTimeout    = 5 * time.Second
	defaultOutboxPoisonLogAttempts = int32(10)
)

// handoffOutboxPayload is the canonical, strictly PII-free payload emitted for
// assistant.handoff.{created,assigned,closed} (docs/contracts.md §5, UC-AI12).
type handoffOutboxPayload struct {
	TicketID           string `json:"ticket_id"`
	TicketCode         string `json:"ticket_code"`
	UserID             string `json:"user_id"`
	ShopID             string `json:"shop_id"`
	ChatConversationID string `json:"chat_conversation_id"`
	Status             string `json:"status"`
	AssignedTo         string `json:"assigned_to"`
	ActorID            string `json:"actor_id"`
	OccurredAt         string `json:"occurred_at"`
}

func formatOutboxTicketCode(rawTicketID string) string {
	clean := strings.TrimSpace(rawTicketID)
	if clean == "" {
		return ""
	}
	if _, err := uuid.Parse(clean); err == nil {
		hexOnly := strings.ReplaceAll(clean, "-", "")
		if len(hexOnly) >= 8 {
			return "#HT-" + strings.ToUpper(hexOnly[len(hexOnly)-8:])
		}
	}
	if len(clean) >= 3 && len(clean) <= 24 {
		valid := true
		for i := 0; i < len(clean); i++ {
			c := clean[i]
			if !((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '#' || c == '_' || c == '-') {
				valid = false
				break
			}
		}
		if valid {
			if strings.HasPrefix(clean, "#") {
				return clean
			}
			return "#" + clean
		}
	}
	return ""
}

func buildHandoffOutboxEvent(ctx context.Context, eventType string, ticket HandoffTicket, actorID string, occurredAt time.Time) (OutboxEvent, error) {
	ts := occurredAt.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	payloadBytes, err := json.Marshal(handoffOutboxPayload{
		TicketID:           ticket.ID,
		TicketCode:         formatOutboxTicketCode(ticket.ID),
		UserID:             ticket.UserID,
		ShopID:             ticket.ShopID,
		ChatConversationID: ticket.ChatConversationID,
		Status:             ticket.Status,
		AssignedTo:         ticket.AssignedTo,
		ActorID:            strings.TrimSpace(actorID),
		OccurredAt:         ts.Format(time.RFC3339),
	})
	if err != nil {
		return OutboxEvent{}, fmt.Errorf("marshal %s outbox payload: %w", eventType, err)
	}

	carrier := map[string]string{}
	if ctx != nil {
		telemetry.InjectTraceHeaders(ctx, carrier)
	}
	traceID := ""
	if ctx != nil {
		traceID = telemetry.TraceIDFromContext(ctx)
	}

	return OutboxEvent{
		ID:            uuid.NewString(),
		AggregateType: handoffAggregateType,
		AggregateID:   ticket.ID,
		EventType:     eventType,
		PayloadJSON:   json.RawMessage(payloadBytes),
		TraceID:       traceID,
		Traceparent:   carrier["traceparent"],
		CreatedAt:     ts,
	}, nil
}

func insertOutboxEventTx(ctx context.Context, tx pgx.Tx, ev OutboxEvent) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO outbox_events (
			id, aggregate_type, aggregate_id, event_type, payload_json, trace_id, traceparent, created_at
		)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
	`, ev.ID, ev.AggregateType, ev.AggregateID, ev.EventType, string(ev.PayloadJSON), ev.TraceID, ev.Traceparent, ev.CreatedAt.UTC())
	if err != nil {
		return fmt.Errorf("insert outbox event %s: %w", ev.EventType, err)
	}
	return nil
}

func normalizeOutboxOpts(opts OutboxProcessOptions) OutboxProcessOptions {
	if opts.Lease <= 0 {
		opts.Lease = defaultOutboxLease
	}
	if opts.Lease < 2*time.Millisecond {
		opts.Lease = 2 * time.Millisecond
	}
	if opts.PublishTimeout <= 0 {
		opts.PublishTimeout = defaultOutboxPublishTimeout
	}
	if opts.PublishTimeout >= opts.Lease {
		opts.PublishTimeout = opts.Lease / 2
	}
	if opts.PoisonLogAttempt <= 0 {
		opts.PoisonLogAttempt = defaultOutboxPoisonLogAttempts
	}
	if opts.IsInfraError == nil {
		opts.IsInfraError = func(err error) bool {
			return errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled)
		}
	}
	if opts.RetryBackoff == nil {
		opts.RetryBackoff = func(attempts int32) time.Duration {
			if attempts <= 0 {
				return time.Second
			}
			if attempts >= 6 {
				return 60 * time.Second
			}
			return time.Duration(1<<attempts) * time.Second
		}
	}
	return opts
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

// ProcessPendingOutbox implements the canonical lease-based transactional outbox relay pattern:
//  1. Claims a batch in a short TX ordered strictly by seq ASC with per-aggregate ordering, then commits.
//  2. Publishes each event outside any DB transaction within remaining lease budget and pubTimeout.
//  3. Marks published/failed guarded by claim_token and releases remaining claims on abort/lost lease.
func (s *PGStore) ProcessPendingOutbox(ctx context.Context, limit int32, opts OutboxProcessOptions, publishFn func(ctx context.Context, ev OutboxEvent) error) (int, error) {
	if limit <= 0 {
		return 0, nil
	}
	opts = normalizeOutboxOpts(opts)
	lease, pubTimeout := opts.Lease, opts.PublishTimeout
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
			isInfra := opts.IsInfraError(pubErr)
			failCtx, failCancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			var newAttempts int32
			var failErr error
			if isInfra {
				failErr = s.pool.QueryRow(failCtx, `
					UPDATE outbox_events
					SET attempts = attempts + 1,
					    last_error = $1,
					    claim_token = '',
					    claimed_until = NULL
					WHERE id = $2 AND claim_token = $3 AND published_at IS NULL
					RETURNING attempts
				`, pubErr.Error(), ev.ID, claimToken).Scan(&newAttempts)
			} else {
				backoffSec := int64(opts.RetryBackoff(ev.Attempts + 1).Seconds())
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
			if newAttempts >= opts.PoisonLogAttempt {
				slog.Default().ErrorContext(ctx, "assistant outbox event repeatedly failing publish",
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

type memOutboxRow struct {
	event        OutboxEvent
	published    bool
	claimedUntil time.Time
}

func (m *MemoryStore) enqueueOutboxLocked(ev OutboxEvent) {
	m.outboxSeq++
	ev.Seq = m.outboxSeq
	ev.PayloadJSON = append(json.RawMessage(nil), ev.PayloadJSON...)
	m.outbox = append(m.outbox, memOutboxRow{event: ev})
}

// ProcessPendingOutbox processes unpublished in-memory outbox rows in strict seq ASC order,
// respecting per-aggregate ordering and infra/non-infra backoff semantics for tests.
func (m *MemoryStore) ProcessPendingOutbox(ctx context.Context, limit int32, opts OutboxProcessOptions, publishFn func(ctx context.Context, ev OutboxEvent) error) (int, error) {
	if limit <= 0 {
		return 0, nil
	}
	opts = normalizeOutboxOpts(opts)
	now := time.Now().UTC()

	m.mu.Lock()
	var batch []OutboxEvent
	blockedAgg := make(map[string]struct{})
	for i := range m.outbox {
		row := &m.outbox[i]
		if row.published {
			continue
		}
		aggKey := outboxAggregateKey(row.event)
		if !row.claimedUntil.IsZero() && row.claimedUntil.After(now) {
			blockedAgg[aggKey] = struct{}{}
			continue
		}
		if _, blocked := blockedAgg[aggKey]; blocked {
			continue
		}
		if int32(len(batch)) >= limit {
			break
		}
		ev := row.event
		ev.PayloadJSON = append(json.RawMessage(nil), ev.PayloadJSON...)
		batch = append(batch, ev)
	}
	m.mu.Unlock()

	published := 0
	failedAggs := make(map[string]struct{})
	for _, ev := range batch {
		if ctx.Err() != nil {
			return published, ctx.Err()
		}
		aggKey := outboxAggregateKey(ev)
		if _, blocked := failedAggs[aggKey]; blocked {
			continue
		}
		if err := publishFn(ctx, ev); err != nil {
			isInfra := opts.IsInfraError(err)
			m.mu.Lock()
			for i := range m.outbox {
				if m.outbox[i].event.ID == ev.ID && !m.outbox[i].published {
					m.outbox[i].event.Attempts++
					m.outbox[i].event.LastError = err.Error()
					if isInfra {
						m.outbox[i].claimedUntil = time.Time{}
					} else {
						m.outbox[i].claimedUntil = time.Now().UTC().Add(opts.RetryBackoff(m.outbox[i].event.Attempts))
					}
					break
				}
			}
			m.mu.Unlock()
			if isInfra {
				return published, err
			}
			failedAggs[aggKey] = struct{}{}
			continue
		}

		m.mu.Lock()
		for i := range m.outbox {
			if m.outbox[i].event.ID == ev.ID && !m.outbox[i].published {
				m.outbox[i].published = true
				m.outbox[i].claimedUntil = time.Time{}
				break
			}
		}
		m.mu.Unlock()
		published++
	}
	return published, nil
}

// PendingOutboxEvents returns a snapshot of unpublished outbox events in seq order (for unit tests).
func (m *MemoryStore) PendingOutboxEvents() []OutboxEvent {
	m.mu.RLock()
	defer m.mu.RUnlock()

	var out []OutboxEvent
	for _, row := range m.outbox {
		if row.published {
			continue
		}
		ev := row.event
		ev.PayloadJSON = append(json.RawMessage(nil), ev.PayloadJSON...)
		out = append(out, ev)
	}
	return out
}
