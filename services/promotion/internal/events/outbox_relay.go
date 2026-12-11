package events

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/jetstream"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

const (
	// SubjectShopDiscountChanged is the NATS subject for UC-S18 shop discount search indexing.
	SubjectShopDiscountChanged = store.SubjectShopDiscountChanged

	defaultOutboxBatchSize = int32(50)
)

// OutboxRelay flushes promotion_db.outbox_events to NATS JetStream with strict per-aggregate seq order (D9-bis).
type OutboxRelay struct {
	store     store.Store
	publisher EventPublisher
	logger    *slog.Logger
	triggerCh chan struct{}
	batchSize int32
}

// NewOutboxRelay constructs a transactional outbox relay for promotion events.
func NewOutboxRelay(st store.Store, pub EventPublisher, log *slog.Logger) *OutboxRelay {
	if log == nil {
		log = slog.Default()
	}
	return &OutboxRelay{
		store:     st,
		publisher: pub,
		logger:    log,
		triggerCh: make(chan struct{}, 1),
		batchSize: defaultOutboxBatchSize,
	}
}

// Trigger wakes the relay loop non-blockingly after a transaction writes an outbox row.
func (r *OutboxRelay) Trigger() {
	if r == nil || r.triggerCh == nil {
		return
	}
	select {
	case r.triggerCh <- struct{}{}:
	default:
	}
}

// FlushOnce claims and publishes up to one batch of pending outbox events.
func (r *OutboxRelay) FlushOnce(ctx context.Context) (int, error) {
	if r == nil || r.store == nil || r.publisher == nil {
		return 0, nil
	}
	return r.store.ProcessPendingOutbox(ctx, r.batchSize, r.publishEvent)
}

func (r *OutboxRelay) publishEvent(ctx context.Context, ev domain.OutboxEvent) error {
	tracer := otel.Tracer("promotion")
	if ev.Traceparent != "" {
		ctx = telemetry.ExtractTraceHeaders(ctx, map[string]string{"traceparent": ev.Traceparent})
	}
	ctx, span := tracer.Start(ctx, "nats.publish "+ev.EventType,
		trace.WithSpanKind(trace.SpanKindProducer),
		trace.WithAttributes(
			attribute.String("messaging.destination", ev.EventType),
			attribute.String("promotion.outbox.event_id", ev.ID),
			attribute.String("promotion.outbox.aggregate_id", ev.AggregateID),
		),
	)
	defer span.End()

	traceID := ev.TraceID
	if traceID == "" {
		if sc := span.SpanContext(); sc.IsValid() {
			traceID = sc.TraceID().String()
		}
	}

	occurredAt := ev.CreatedAt
	if occurredAt.IsZero() {
		occurredAt = time.Now().UTC()
	}
	envBytes, err := json.Marshal(Envelope{
		EventID:    ev.ID,
		EventType:  ev.EventType,
		TraceID:    traceID,
		OccurredAt: occurredAt.UTC().Format(time.RFC3339),
		Payload:    ev.PayloadJSON,
	})
	if err != nil {
		return fmt.Errorf("marshal outbox envelope %s: %w", ev.ID, err)
	}

	headers := make(map[string]string, 2)
	telemetry.InjectTraceHeaders(ctx, headers)
	if headers["traceparent"] == "" && ev.Traceparent != "" {
		headers["traceparent"] = ev.Traceparent
	}

	if err := r.publisher.Publish(ctx, ev.EventType, ev.ID, envBytes, headers); err != nil {
		return fmt.Errorf("publish outbox event %s (%s): %w", ev.ID, ev.EventType, err)
	}
	return nil
}

// Start runs the shared outbox relay loop with exponential backoff until ctx is cancelled.
func (r *OutboxRelay) Start(ctx context.Context, pollInterval time.Duration) {
	if r == nil || r.store == nil || r.publisher == nil {
		return
	}
	jetstream.RunOutboxRelayLoop(ctx, pollInterval, r.triggerCh, func(loopCtx context.Context) error {
		n, err := r.FlushOnce(loopCtx)
		if err != nil && loopCtx.Err() == nil {
			r.logger.WarnContext(loopCtx, "promotion outbox flush error",
				slog.Int("published", n),
				slog.String("error", err.Error()),
			)
		}
		return err
	})
}

// SKULookup abstracts ProductService.GetSKUsBatch for backfilling legacy product_ids during sweep.
type SKULookup interface {
	GetSKUsBatch(ctx context.Context, skuIDs []string) (map[string]*productv1.SKU, error)
}

// ShopDiscountSweeper periodically transitions due SCHEDULED->ACTIVE and ACTIVE->ENDED shop discount
// programs and enqueues promotion.shop_discount_changed events via transactional outbox (UC-S18).
type ShopDiscountSweeper struct {
	store        store.Store
	skuLookup    SKULookup
	onTransition func()
	logger       *slog.Logger
	nowFn        func() time.Time
}

// NewShopDiscountSweeper builds a ShopDiscountSweeper.
func NewShopDiscountSweeper(st store.Store, skuLookup SKULookup, onTransition func(), log *slog.Logger) *ShopDiscountSweeper {
	if log == nil {
		log = slog.Default()
	}
	return &ShopDiscountSweeper{
		store:        st,
		skuLookup:    skuLookup,
		onTransition: onTransition,
		logger:       log,
		nowFn:        func() time.Time { return time.Now().UTC() },
	}
}

// SetClock overrides the wall clock for deterministic unit tests.
func (w *ShopDiscountSweeper) SetClock(fn func() time.Time) {
	if fn != nil {
		w.nowFn = fn
	}
}

// SweepOnce transitions currently due shop discount programs and wakes the outbox relay when any changed.
func (w *ShopDiscountSweeper) SweepOnce(ctx context.Context) (int, error) {
	if w == nil || w.store == nil {
		return 0, nil
	}
	now := w.nowFn().UTC()

	var skuPIDMap map[string]string
	if w.skuLookup != nil {
		missingSKUs, err := w.store.ListDueShopDiscountProgramSKUs(ctx, now)
		if err != nil {
			w.logger.WarnContext(ctx, "list legacy shop discount skus failed", slog.String("error", err.Error()))
		} else if len(missingSKUs) > 0 {
			skuMap, lookupErr := w.skuLookup.GetSKUsBatch(ctx, missingSKUs)
			if lookupErr != nil {
				w.logger.WarnContext(ctx, "resolve legacy shop discount sku product_ids failed", slog.String("error", lookupErr.Error()))
			} else if len(skuMap) > 0 {
				skuPIDMap = make(map[string]string, len(skuMap))
				for sid, sku := range skuMap {
					if sku != nil && sku.GetProductId() != "" {
						skuPIDMap[sid] = sku.GetProductId()
					}
				}
			}
		}
	}

	n, err := w.store.SweepDueShopDiscountPrograms(ctx, now, skuPIDMap)
	if n > 0 && w.onTransition != nil {
		w.onTransition()
	}
	return n, err
}

// Start periodically runs SweepOnce until ctx is cancelled.
func (w *ShopDiscountSweeper) Start(ctx context.Context, interval time.Duration) {
	if w == nil || w.store == nil {
		return
	}
	if interval <= 0 {
		interval = 5 * time.Second
	}

	run := func() {
		sweepCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		n, err := w.SweepOnce(sweepCtx)
		if err != nil && ctx.Err() == nil {
			w.logger.WarnContext(sweepCtx, "shop discount sweep error", slog.String("error", err.Error()))
		} else if n > 0 {
			w.logger.InfoContext(sweepCtx, "swept due shop discount programs", slog.Int("transitioned", n))
		}
	}

	run()
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}
