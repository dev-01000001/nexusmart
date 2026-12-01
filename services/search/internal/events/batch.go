package events

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/search/internal/indexer"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

var _ ProductBatchHandler = (*indexer.Indexer)(nil)

// deliveryMsg abstracts the *nats.Msg operations needed by the batching worker and fallback path.
type deliveryMsg interface {
	Subject() string
	Data() []byte
	Headers() map[string]string
	NumDelivered() uint64
	AckSync() error
	NakWithDelay(delay time.Duration) error
	InProgress() error
}

type natsDeliveryMsg struct {
	msg *nats.Msg
}

func (m natsDeliveryMsg) Subject() string { return m.msg.Subject }
func (m natsDeliveryMsg) Data() []byte    { return m.msg.Data }

func (m natsDeliveryMsg) Headers() map[string]string {
	if len(m.msg.Header) == 0 {
		return nil
	}
	headers := make(map[string]string, len(m.msg.Header))
	for k, vals := range m.msg.Header {
		if len(vals) > 0 {
			headers[strings.ToLower(k)] = vals[0]
		}
	}
	return headers
}

func (m natsDeliveryMsg) NumDelivered() uint64 {
	if meta, err := m.msg.Metadata(); err == nil && meta != nil && meta.NumDelivered > 0 {
		return meta.NumDelivered
	}
	return 1
}

func (m natsDeliveryMsg) AckSync() error                     { return m.msg.AckSync() }
func (m natsDeliveryMsg) NakWithDelay(d time.Duration) error { return m.msg.NakWithDelay(d) }
func (m natsDeliveryMsg) InProgress() error                  { return m.msg.InProgress() }

func isProductSubject(subject string) bool {
	s := strings.TrimSpace(subject)
	return s == "product.>" || s == SubjectProductUpserted || s == SubjectProductDeleted || strings.HasPrefix(s, "product.")
}

func (c *Consumer) batchHandlerForSpec(sp SubscriptionSpec) (ProductBatchHandler, bool) {
	if c.batchMaxSize <= 1 || !isProductSubject(sp.Subject) {
		return nil, false
	}
	bh, ok := c.handler.(ProductBatchHandler)
	if !ok || bh == nil {
		return nil, false
	}
	return bh, true
}

// ensureConsumerConfig updates an existing durable consumer's MaxAckPending, AckWait, and
// MaxDeliver in-place via UpdateConsumer without changing its durable name, deliver subject,
// queue group, deliver policy, or ack floor.
func (c *Consumer) ensureConsumerConfig(ctx context.Context, sp SubscriptionSpec, desiredMaxAckPending, desiredMaxDeliver int) error {
	if c.js == nil || strings.TrimSpace(sp.Durable) == "" {
		return nil
	}
	opCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	info, err := c.js.ConsumerInfo(c.streamName, sp.Durable, nats.Context(opCtx))
	if err != nil {
		if errors.Is(err, nats.ErrConsumerNotFound) {
			return nil
		}
		return fmt.Errorf("inspect consumer %s (%s): %w", sp.Subject, sp.Durable, err)
	}
	if info == nil {
		return nil
	}
	if info.Config.MaxAckPending == desiredMaxAckPending &&
		info.Config.AckWait == ackWait &&
		info.Config.MaxDeliver == desiredMaxDeliver {
		return nil
	}

	updated := info.Config
	updated.MaxAckPending = desiredMaxAckPending
	updated.AckWait = ackWait
	updated.MaxDeliver = desiredMaxDeliver
	if _, err := c.js.UpdateConsumer(c.streamName, &updated, nats.Context(opCtx)); err != nil {
		return fmt.Errorf("update consumer %s (%s): %w", sp.Subject, sp.Durable, err)
	}
	c.logger.InfoContext(ctx, "updated JetStream durable consumer config in-place",
		"stream", c.streamName,
		"durable", sp.Durable,
		"subject", sp.Subject,
		"old_max_ack_pending", info.Config.MaxAckPending,
		"new_max_ack_pending", desiredMaxAckPending,
	)
	return nil
}

func (c *Consumer) onBatchMessage(ctx context.Context, stopCh <-chan struct{}, ch chan<- deliveryMsg, msg *nats.Msg) {
	c.mu.Lock()
	if c.stopping || ctx.Err() != nil {
		c.mu.Unlock()
		// E1: Do NOT Nak while shutting down; AckWait redelivers cleanly without burning MaxDeliver.
		return
	}
	c.wg.Add(1)
	c.mu.Unlock()
	defer c.wg.Done()

	select {
	case ch <- natsDeliveryMsg{msg: msg}:
	case <-stopCh:
	case <-ctx.Done():
	}
}

type batchEntry struct {
	msg   deliveryMsg
	event indexer.ProductBatchEvent
}

type productMsgClass uint8

const (
	msgClassBatch productMsgClass = iota
	msgClassBarrierSingle
	msgClassSingle
)

func classifyProductMessage(msg deliveryMsg) (productMsgClass, indexer.ProductBatchEvent) {
	if !isHandledSubject(msg.Subject()) {
		return msgClassSingle, indexer.ProductBatchEvent{}
	}
	var env Envelope
	if err := json.Unmarshal(msg.Data(), &env); err != nil {
		return msgClassSingle, indexer.ProductBatchEvent{}
	}
	eventID := strings.TrimSpace(env.EventID)
	if eventID == "" {
		return msgClassSingle, indexer.ProductBatchEvent{}
	}
	eventType := strings.TrimSpace(env.EventType)
	if eventType == "" {
		eventType = msg.Subject()
	}

	switch eventType {
	case SubjectProductUpserted:
		in, err := decodeProductUpsertedPayload(env.Payload, env.OccurredAt)
		if err != nil {
			return msgClassSingle, indexer.ProductBatchEvent{}
		}
		return msgClassBatch, indexer.ProductBatchEvent{
			EventID: eventID,
			Subject: SubjectProductUpserted,
			Kind:    indexer.ProductBatchUpsert,
			Upsert:  in,
		}

	case SubjectProductDeleted:
		p, ts, err := decodeProductDeletedPayload(env.Payload, env.OccurredAt)
		if err != nil {
			return msgClassSingle, indexer.ProductBatchEvent{}
		}
		return msgClassBatch, indexer.ProductBatchEvent{
			EventID:   eventID,
			Subject:   SubjectProductDeleted,
			Kind:      indexer.ProductBatchDelete,
			ProductID: p.ProductID,
			ShopID:    p.ShopID,
			UpdatedAt: ts,
		}

	case SubjectProductCategoryUpdated:
		return msgClassBarrierSingle, indexer.ProductBatchEvent{}

	default:
		return msgClassSingle, indexer.ProductBatchEvent{}
	}
}

func (c *Consumer) runBatchLoop(ctx context.Context, stopCh <-chan struct{}, ch <-chan deliveryMsg, batchHandler ProductBatchHandler) {
	maxSize := c.batchMaxSize
	if maxSize <= 0 {
		maxSize = defaultProductBatchSize
	}
	maxWait := c.batchMaxWait
	if maxWait <= 0 {
		maxWait = defaultProductBatchWait
	}

	pending := make([]batchEntry, 0, maxSize)
	var (
		batchFirstAt time.Time
		timer        *time.Timer
		timerCh      <-chan time.Time
	)

	stopTimer := func() {
		if timer == nil {
			timerCh = nil
			return
		}
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
		timerCh = nil
	}
	defer stopTimer()

	startTimer := func() {
		if timer == nil {
			timer = time.NewTimer(maxWait)
		} else {
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			timer.Reset(maxWait)
		}
		timerCh = timer.C
	}

	flushPending := func() {
		if len(pending) == 0 {
			return
		}
		stopTimer()
		c.flushBatch(ctx, pending, batchFirstAt, batchHandler)
		clear(pending)
		pending = pending[:0]
	}

	handleIncoming := func(msg deliveryMsg) {
		class, ev := classifyProductMessage(msg)
		switch class {
		case msgClassBatch:
			if len(pending) == 0 {
				batchFirstAt = time.Now()
				startTimer()
			}
			pending = append(pending, batchEntry{msg: msg, event: ev})
			if len(pending) >= maxSize {
				flushPending()
			}
		case msgClassBarrierSingle:
			// Preserve stream ordering between product writes and category branch updates.
			flushPending()
			c.handleDeliveryMessage(ctx, msg)
		default:
			c.handleDeliveryMessage(ctx, msg)
		}
	}

	for {
		if ctx.Err() != nil || c.isStopping() {
			return
		}

		if len(pending) == 0 {
			select {
			case msg, ok := <-ch:
				if !ok {
					return
				}
				handleIncoming(msg)
			case <-stopCh:
				return
			case <-ctx.Done():
				return
			}
			continue
		}

		select {
		case msg, ok := <-ch:
			if !ok {
				return
			}
			handleIncoming(msg)
		case <-timerCh:
			timerCh = nil
			flushPending()
		case <-stopCh:
			return
		case <-ctx.Done():
			return
		}
	}
}

func (c *Consumer) flushBatch(
	baseCtx context.Context,
	batch []batchEntry,
	batchFirstAt time.Time,
	batchHandler ProductBatchHandler,
) {
	if len(batch) == 0 || baseCtx.Err() != nil || c.isStopping() {
		return
	}

	spanCtx := baseCtx
	if headers := batch[0].msg.Headers(); len(headers) > 0 {
		spanCtx = telemetry.ExtractTraceHeaders(spanCtx, headers)
	}
	tracer := otel.Tracer("search")
	spanCtx, span := tracer.Start(spanCtx, "nats.consume product.batch",
		trace.WithSpanKind(trace.SpanKindConsumer),
		trace.WithAttributes(attribute.Int("messaging.batch.message_count", len(batch))),
	)

	eventsSlice := make([]indexer.ProductBatchEvent, len(batch))
	for i := range batch {
		eventsSlice[i] = batch[i].event
	}

	procCtx, cancel := context.WithTimeout(spanCtx, batchProcessTimeout)
	err := batchHandler.HandleProductBatch(procCtx, eventsSlice)
	cancel()
	span.End()

	if err == nil {
		for _, entry := range batch {
			if ackErr := entry.msg.AckSync(); ackErr != nil {
				c.logger.WarnContext(baseCtx, "failed to ack NATS message in batch",
					"subject", entry.msg.Subject(),
					"event_id", entry.event.EventID,
					"error", ackErr,
				)
			}
		}
		return
	}

	if baseCtx.Err() != nil || c.isStopping() {
		// E1: Do NOT Nak and do NOT DLQ on shutdown cancellation; AckWait redelivers cleanly.
		return
	}

	c.logger.WarnContext(baseCtx, "product batch indexing failed; falling back to per-event processing",
		"batch_size", len(batch),
		"error", err.Error(),
	)

	// Poison-batch fallback: replay each event individually in stream order so valid events
	// succeed & ack while only bad/poison events nak or route to DLQ.
	lastProgressPing := batchFirstAt
	consecutiveNaks := 0
	for i, entry := range batch {
		if baseCtx.Err() != nil || c.isStopping() {
			return
		}

		// Protect remaining messages from expiring AckWait during a sustained Meilisearch/DB outage.
		if consecutiveNaks >= fallbackOutageStreak && !batchFirstAt.IsZero() && time.Since(batchFirstAt) >= ackWait-fallbackAckWaitReserve {
			for _, rem := range batch[i:] {
				if baseCtx.Err() != nil || c.isStopping() {
					return
				}
				delay := nakDelay(rem.msg.NumDelivered())
				if nakErr := rem.msg.NakWithDelay(delay); nakErr != nil {
					c.logger.WarnContext(baseCtx, "failed to nak remaining NATS message after outage abort",
						"subject", rem.msg.Subject(),
						"error", nakErr,
					)
				}
			}
			return
		}

		// Refresh AckWait for remaining messages when fallback is making forward progress on a large batch.
		if !lastProgressPing.IsZero() && time.Since(lastProgressPing) >= ackWait/2 {
			for _, rem := range batch[i:] {
				_ = rem.msg.InProgress()
			}
			lastProgressPing = time.Now()
		}

		action := c.handleDeliveryMessage(baseCtx, entry.msg)
		if action == ActionNak {
			consecutiveNaks++
		} else {
			consecutiveNaks = 0
		}
	}
}
