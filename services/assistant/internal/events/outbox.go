package events

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nexusmart/core/pkg/common/jetstream"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"go.opentelemetry.io/otel"
	otelcodes "go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

// Envelope is the canonical NEXUSMART JSON event envelope.
type Envelope struct {
	EventID    string          `json:"event_id"`
	EventType  string          `json:"event_type"`
	TraceID    string          `json:"trace_id,omitempty"`
	OccurredAt string          `json:"occurred_at"`
	Payload    json.RawMessage `json:"payload"`
}

// OutboxStore is the minimal store interface needed by OutboxRelay.
type OutboxStore interface {
	ProcessPendingOutbox(ctx context.Context, limit int32, opts store.OutboxProcessOptions, publishFn func(ctx context.Context, ev store.OutboxEvent) error) (int, error)
}

// JetStreamPublisher abstracts JetStream PublishMsg for unit tests.
type JetStreamPublisher interface {
	PublishMsg(m *nats.Msg, opts ...nats.PubOpt) (*nats.PubAck, error)
}

// OutboxRelay polls outbox_events and publishes canonical JSON envelopes to NATS JetStream (NEXUSMART).
type OutboxRelay struct {
	store        OutboxStore
	publisher    JetStreamPublisher
	logger       *slog.Logger
	pollInterval time.Duration
	batchSize    int32
	triggerCh    <-chan struct{}
}

// NewOutboxRelay constructs an OutboxRelay backed by the shared jetstream relay loop.
func NewOutboxRelay(st OutboxStore, publisher JetStreamPublisher, logger *slog.Logger, pollInterval time.Duration, triggerCh <-chan struct{}) *OutboxRelay {
	if logger == nil {
		logger = slog.Default()
	}
	if pollInterval <= 0 {
		pollInterval = jetstream.DefaultOutboxPollInterval
	}
	return &OutboxRelay{
		store:        st,
		publisher:    publisher,
		logger:       logger,
		pollInterval: pollInterval,
		batchSize:    50,
		triggerCh:    triggerCh,
	}
}

// Run polls and flushes outbox events until ctx is cancelled, applying exponential backoff on errors.
func (r *OutboxRelay) Run(ctx context.Context) {
	jetstream.RunOutboxRelayLoop(ctx, r.pollInterval, r.triggerCh, func(c context.Context) error {
		_, err := r.flushOnceErr(c)
		return err
	})
}

// FlushOnce publishes pending outbox events in batches until drained or error.
func (r *OutboxRelay) FlushOnce(ctx context.Context) int {
	n, _ := r.flushOnceErr(ctx)
	return n
}

func (r *OutboxRelay) flushOnceErr(ctx context.Context) (int, error) {
	totalPublished := 0
	for {
		if ctx.Err() != nil {
			return totalPublished, ctx.Err()
		}
		opts := store.OutboxProcessOptions{
			Lease:            jetstream.DefaultOutboxLease,
			PublishTimeout:   jetstream.DefaultOutboxPublishTimeout,
			PoisonLogAttempt: jetstream.OutboxPoisonLogAttempt,
			IsInfraError:     jetstream.IsInfraError,
			RetryBackoff:     jetstream.OutboxRetryBackoff,
		}
		n, err := r.store.ProcessPendingOutbox(ctx, r.batchSize, opts, r.publishOutboxEvent)
		totalPublished += n
		if err != nil {
			r.logger.WarnContext(ctx, "assistant outbox relay poll failed", slog.String("error", err.Error()))
			return totalPublished, err
		}
		if int32(n) < r.batchSize {
			return totalPublished, nil
		}
	}
}

func (r *OutboxRelay) publishOutboxEvent(ctx context.Context, ev store.OutboxEvent) error {
	parentCtx := ctx
	if ev.Traceparent != "" {
		parentCtx = telemetry.ExtractTraceHeaders(ctx, map[string]string{"traceparent": ev.Traceparent})
	}
	pubCtx, span := otel.Tracer("assistant").Start(parentCtx, "nats.publish "+ev.EventType, trace.WithSpanKind(trace.SpanKindProducer))
	defer span.End()

	traceID := ev.TraceID
	if traceID == "" {
		traceID = telemetry.TraceIDFromContext(pubCtx)
	}
	env := Envelope{
		EventID:    ev.ID,
		EventType:  ev.EventType,
		TraceID:    traceID,
		OccurredAt: ev.CreatedAt.UTC().Format(time.RFC3339),
		Payload:    json.RawMessage(ev.PayloadJSON),
	}
	body, err := json.Marshal(env)
	if err != nil {
		span.RecordError(err)
		span.SetStatus(otelcodes.Error, err.Error())
		return fmt.Errorf("marshal outbox envelope %s: %w", ev.ID, err)
	}

	msg := &nats.Msg{
		Subject: ev.EventType,
		Data:    body,
		Header:  nats.Header{},
	}
	msg.Header.Set(nats.MsgIdHdr, ev.ID)
	carrier := map[string]string{}
	telemetry.InjectTraceHeaders(pubCtx, carrier)
	if tp := carrier["traceparent"]; tp != "" {
		msg.Header.Set("traceparent", tp)
	} else if ev.Traceparent != "" {
		msg.Header.Set("traceparent", ev.Traceparent)
	}

	if _, err := r.publisher.PublishMsg(msg, nats.Context(pubCtx)); err != nil {
		span.RecordError(err)
		span.SetStatus(otelcodes.Error, err.Error())
		return fmt.Errorf("publish %s (%s): %w", ev.EventType, ev.ID, err)
	}
	return nil
}
