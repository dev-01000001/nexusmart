package events

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/indexer"
)

type stubDLQPub struct {
	fail bool
	msgs []*nats.Msg
}

func (p *stubDLQPub) PublishMsg(m *nats.Msg, _ ...nats.PubOpt) (*nats.PubAck, error) {
	if p.fail {
		return nil, errors.New("nats dlq unavailable")
	}
	p.msgs = append(p.msgs, m)
	return &nats.PubAck{Stream: "NEXUSMART_DLQ", Sequence: uint64(len(p.msgs))}, nil
}

type stubDLQStore struct {
	fail bool
	rows []db.InsertDeadLetterEventParams
}

func (s *stubDLQStore) InsertDeadLetterEvent(_ context.Context, arg db.InsertDeadLetterEventParams) error {
	if s.fail {
		return errors.New("db dlq unavailable")
	}
	s.rows = append(s.rows, arg)
	return nil
}

type stubEventHandler struct {
	shopStatusErr error
	upsertErr     error
	upserts       int
}

func (h *stubEventHandler) HandleProductUpserted(context.Context, string, indexer.ProductUpsertInput) error {
	h.upserts++
	return h.upsertErr
}
func (h *stubEventHandler) HandleProductDeleted(context.Context, string, string, string, time.Time) error {
	return nil
}
func (h *stubEventHandler) HandleCategoryUpdated(context.Context, string, indexer.CategoryUpdateInput) error {
	return nil
}
func (h *stubEventHandler) HandleShopReviewed(context.Context, string, indexer.ShopReviewedInput) error {
	return nil
}
func (h *stubEventHandler) HandleShopStatusChanged(_ context.Context, _ string, in indexer.ShopStatusChangedInput) error {
	if in.Version <= 0 {
		return fmt.Errorf("%w: non-positive version %d", indexer.ErrPermanentPayload, in.Version)
	}
	return h.shopStatusErr
}

func TestConsumer_E1_DLQSemanticsAndUnknownSubjects(t *testing.T) {
	ctx := context.Background()

	t.Run("malformed JSON routes to DLQ and acks only if sink succeeds", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		c := NewConsumer(nil, dlqPub, dlqStore, &stubEventHandler{}, nil, "NEXUSMART")

		act, err := c.ProcessRawMessage(ctx, SubjectProductUpserted, []byte(`{bad`), nil, 1)
		if err == nil || act != ActionDLQ {
			t.Fatalf("got action=%v err=%v, want ActionDLQ + err", act, err)
		}
		if len(dlqStore.rows) != 1 || len(dlqPub.msgs) != 1 {
			t.Fatalf("expected both DLQ sinks written, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
	})

	t.Run("both DLQ sinks failing returns ActionNak instead of dropping poison message", func(t *testing.T) {
		dlqPub := &stubDLQPub{fail: true}
		dlqStore := &stubDLQStore{fail: true}
		c := NewConsumer(nil, dlqPub, dlqStore, &stubEventHandler{}, nil, "NEXUSMART")

		act, err := c.ProcessRawMessage(ctx, SubjectProductUpserted, []byte(`{bad`), nil, 1)
		if err == nil || act != ActionNak {
			t.Fatalf("expected ActionNak when both DLQ sinks fail, got action=%v err=%v", act, err)
		}
	})

	t.Run("shop_status_changed version<=0 routes immediately to DLQ", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		c := NewConsumer(nil, dlqPub, dlqStore, &stubEventHandler{}, nil, "NEXUSMART")

		raw, _ := json.Marshal(Envelope{
			EventID:    "ev-bad-v0",
			EventType:  SubjectUserShopStatusChanged,
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"shop_id":"shop-1","to_status":"SUSPENDED","version":0}`),
		})
		act, err := c.ProcessRawMessage(ctx, SubjectUserShopStatusChanged, raw, nil, 1)
		if err == nil || act != ActionDLQ {
			t.Fatalf("expected ActionDLQ for version=0, got action=%v err=%v", act, err)
		}
		if len(dlqStore.rows) != 1 {
			t.Fatalf("expected dead_letter_events row for version=0")
		}
	})

	t.Run("unrelated user/product subjects safely Ack without touching DLQ", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		c := NewConsumer(nil, dlqPub, dlqStore, &stubEventHandler{}, nil, "NEXUSMART")

		for _, subj := range []string{"product.reviewed", "user.registered", "user.phone_otp_requested", "user.password_reset_requested"} {
			raw, _ := json.Marshal(Envelope{
				EventID:    "ev-" + subj,
				EventType:  subj,
				OccurredAt: time.Now().UTC(),
				Payload:    json.RawMessage(`{"user_id":"u1"}`),
			})
			act, err := c.ProcessRawMessage(ctx, subj, raw, nil, 1)
			if err != nil || act != ActionAck {
				t.Fatalf("subject %s got action=%v err=%v, want ActionAck", subj, act, err)
			}
		}
		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("unrelated subjects must not write DLQ")
		}
	})

	t.Run("transient error retries until maxAttempts then DLQ", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := &stubEventHandler{upsertErr: errors.New("temporary db hiccup")}
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
		c.SetMaxAttempts(3)

		raw, _ := json.Marshal(Envelope{
			EventID:    "ev-transient",
			EventType:  SubjectProductUpserted,
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"product_id":"p1","status":"APPROVED"}`),
		})
		act1, _ := c.ProcessRawMessage(ctx, SubjectProductUpserted, raw, nil, 1)
		act2, _ := c.ProcessRawMessage(ctx, SubjectProductUpserted, raw, nil, 2)
		act3, _ := c.ProcessRawMessage(ctx, SubjectProductUpserted, raw, nil, 3)
		if act1 != ActionNak || act2 != ActionNak || act3 != ActionDLQ {
			t.Fatalf("got actions [%v, %v, %v], want [Nak, Nak, DLQ]", act1, act2, act3)
		}
		if len(dlqStore.rows) != 1 || len(dlqPub.msgs) != 1 {
			t.Fatalf("expected 1 DLQ write at attempt 3, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
	})

	t.Run("shutdown cancellation never DLQs even on attempt >= maxAttempts", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		c := NewConsumer(nil, dlqPub, dlqStore, &stubEventHandler{}, nil, "NEXUSMART")
		_ = c.Stop()

		raw, _ := json.Marshal(Envelope{
			EventID:    "ev-shut",
			EventType:  SubjectProductUpserted,
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"product_id":"p1","status":"APPROVED"}`),
		})
		act, _ := c.ProcessRawMessage(ctx, SubjectProductUpserted, raw, nil, 25)
		if act != ActionNak {
			t.Fatalf("expected ActionNak while stopping, got %v", act)
		}
		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("stopping consumer must never write DLQ")
		}
	})

	t.Run("S13 default maxAttempts is 20 for transient errors", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := &stubEventHandler{upsertErr: errors.New("meili restarting")}
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")

		raw, _ := json.Marshal(Envelope{
			EventID:    "ev-s13-transient",
			EventType:  SubjectProductUpserted,
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"product_id":"p1","status":"APPROVED"}`),
		})
		for attempt := uint64(1); attempt <= 19; attempt++ {
			act, _ := c.ProcessRawMessage(ctx, SubjectProductUpserted, raw, nil, attempt)
			if act != ActionNak {
				t.Fatalf("attempt %d: got %v, want ActionNak (S13 maxAttempts=20)", attempt, act)
			}
		}
		act20, _ := c.ProcessRawMessage(ctx, SubjectProductUpserted, raw, nil, 20)
		if act20 != ActionDLQ {
			t.Fatalf("attempt 20: got %v, want ActionDLQ", act20)
		}
		if len(dlqStore.rows) != 1 || len(dlqPub.msgs) != 1 {
			t.Fatalf("expected 1 DLQ write at attempt 20, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}

		// Verify S13 backoff schedule: min(2s * n, 30s).
		wantDelays := map[uint64]time.Duration{
			0:  2 * time.Second,
			1:  2 * time.Second,
			5:  10 * time.Second,
			14: 28 * time.Second,
			15: 30 * time.Second,
			20: 30 * time.Second,
		}
		for n, want := range wantDelays {
			if got := nakDelay(n); got != want {
				t.Fatalf("S13 nakDelay(%d) = %v, want %v", n, got, want)
			}
		}
	})
}

func TestConsumer_K2_MaxAckPendingBudget(t *testing.T) {
	if maxAckPending != 4 {
		t.Fatalf("K2: maxAckPending = %d, want 4", maxAckPending)
	}
	if processTimeout != 25*time.Second {
		t.Fatalf("K2: processTimeout = %v, want 25s", processTimeout)
	}
	if ackWait != 120*time.Second {
		t.Fatalf("K2: ackWait = %v, want 120s", ackWait)
	}
	if budget := time.Duration(maxAckPending) * processTimeout; budget >= ackWait {
		t.Fatalf("K2 invariant violated: maxAckPending(%d) * processTimeout(%v) = %v must be < ackWait(%v)",
			maxAckPending, processTimeout, budget, ackWait)
	}
}

type capturedLogRecord struct {
	level slog.Level
	msg   string
}

type captureLogHandler struct {
	mu      sync.Mutex
	records []capturedLogRecord
}

func (h *captureLogHandler) Enabled(_ context.Context, _ slog.Level) bool { return true }

func (h *captureLogHandler) Handle(_ context.Context, r slog.Record) error {
	h.mu.Lock()
	h.records = append(h.records, capturedLogRecord{level: r.Level, msg: r.Message})
	h.mu.Unlock()
	return nil
}

func (h *captureLogHandler) WithAttrs(_ []slog.Attr) slog.Handler { return h }
func (h *captureLogHandler) WithGroup(_ string) slog.Handler      { return h }

func TestConsumer_IgnoresUnrelatedEventTypesWithoutDLQ(t *testing.T) {
	ctx := context.Background()

	t.Run("unrelated subjects with malformed or non-envelope payloads Ack at debug level without DLQ", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := &stubEventHandler{}
		logCap := &captureLogHandler{}
		c := NewConsumer(nil, dlqPub, dlqStore, h, slog.New(logCap), "NEXUSMART")

		cases := []struct {
			name    string
			subject string
			data    []byte
		}{
			{
				name:    "user.phone_otp_requested malformed JSON with otp",
				subject: "user.phone_otp_requested",
				data:    []byte(`{"otp":"741928",corrupt-json`),
			},
			{
				name:    "user.phone_otp_requested missing event_id",
				subject: "user.phone_otp_requested",
				data:    []byte(`{"event_type":"user.phone_otp_requested","payload":{"otp":"654321"}}`),
			},
			{
				name:    "user.registered empty payload",
				subject: "user.registered",
				data:    nil,
			},
			{
				name:    "user.password_reset_requested non-canonical schema",
				subject: "user.password_reset_requested",
				data:    []byte(`{"occurred_at":"not-a-timestamp"}`),
			},
			{
				name:    "product.reviewed malformed JSON",
				subject: "product.reviewed",
				data:    []byte(`{bad`),
			},
			{
				name:    "order.created unrelated domain",
				subject: "order.created",
				data:    []byte(`not-json`),
			},
		}

		for _, tc := range cases {
			act, err := c.ProcessRawMessage(ctx, tc.subject, tc.data, nil, 1)
			if err != nil || act != ActionAck {
				t.Fatalf("%s: got action=%v err=%v, want ActionAck + nil", tc.name, act, err)
			}
		}

		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("unrelated subjects must never route to DLQ, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
		if h.upserts != 0 {
			t.Fatalf("unrelated subjects must not invoke handlers, got upserts=%d", h.upserts)
		}
		logCap.mu.Lock()
		recs := append([]capturedLogRecord(nil), logCap.records...)
		logCap.mu.Unlock()
		if len(recs) != len(cases) {
			t.Fatalf("expected %d debug log entries, got %d (%+v)", len(cases), len(recs), recs)
		}
		for i, r := range recs {
			if r.level != slog.LevelDebug {
				t.Fatalf("record %d logged at %v (%q), want LevelDebug", i, r.level, r.msg)
			}
		}
	})

	t.Run("unrelated event_type with valid envelope Acks at debug level without DLQ", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := &stubEventHandler{}
		logCap := &captureLogHandler{}
		c := NewConsumer(nil, dlqPub, dlqStore, h, slog.New(logCap), "NEXUSMART")

		cases := []struct {
			name      string
			subject   string
			eventType string
		}{
			{name: "product.reviewed", subject: "product.reviewed", eventType: "product.reviewed"},
			{name: "product.created", subject: "product.created", eventType: "product.created"},
			{name: "unrelated event_type on handled subject", subject: SubjectProductUpserted, eventType: "product.reviewed"},
			{name: "empty event_type falls back to unrelated subject", subject: "product.reviewed", eventType: ""},
		}

		for i, tc := range cases {
			raw, err := json.Marshal(Envelope{
				EventID:    fmt.Sprintf("ev-unrel-type-%d", i),
				EventType:  tc.eventType,
				OccurredAt: time.Now().UTC(),
				Payload:    json.RawMessage(`{"product_id":"p-1"}`),
			})
			if err != nil {
				t.Fatalf("marshal envelope: %v", err)
			}
			act, err := c.ProcessRawMessage(ctx, tc.subject, raw, nil, 1)
			if err != nil || act != ActionAck {
				t.Fatalf("%s: got action=%v err=%v, want ActionAck + nil", tc.name, act, err)
			}
		}

		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("unrelated event_type must never route to DLQ, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
		if h.upserts != 0 {
			t.Fatalf("unrelated event_type must not invoke handlers, got upserts=%d", h.upserts)
		}
		logCap.mu.Lock()
		recs := append([]capturedLogRecord(nil), logCap.records...)
		logCap.mu.Unlock()
		if len(recs) != len(cases) {
			t.Fatalf("expected %d debug log entries, got %d (%+v)", len(cases), len(recs), recs)
		}
		for i, r := range recs {
			if r.level != slog.LevelDebug {
				t.Fatalf("record %d logged at %v (%q), want LevelDebug", i, r.level, r.msg)
			}
		}
	})

	t.Run("custom subject with handled event_type processes normally", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := &stubEventHandler{}
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")

		raw, err := json.Marshal(Envelope{
			EventID:    "ev-custom-subj-1",
			EventType:  SubjectProductUpserted,
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"product_id":"p-iso","status":"APPROVED"}`),
		})
		if err != nil {
			t.Fatalf("marshal envelope: %v", err)
		}
		act, err := c.ProcessRawMessage(ctx, "product.e1iso_abc12345", raw, nil, 1)
		if err != nil || act != ActionAck {
			t.Fatalf("custom subject with handled event_type got action=%v err=%v, want ActionAck + nil", act, err)
		}
		if h.upserts != 1 {
			t.Fatalf("expected HandleProductUpserted called once, got %d", h.upserts)
		}
		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("valid custom-subject event must not write DLQ, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}

		// Handled event_type on a custom subject still enforces required event_id via DLQ.
		missingIDRaw, err := json.Marshal(Envelope{
			EventType:  SubjectProductUpserted,
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"product_id":"p-iso","status":"APPROVED"}`),
		})
		if err != nil {
			t.Fatalf("marshal missing event_id envelope: %v", err)
		}
		act, err = c.ProcessRawMessage(ctx, "product.e1iso_abc12345", missingIDRaw, nil, 1)
		if err == nil || act != ActionDLQ {
			t.Fatalf("missing event_id for handled event_type got action=%v err=%v, want ActionDLQ + err", act, err)
		}
		if len(dlqStore.rows) != 1 || len(dlqPub.msgs) != 1 {
			t.Fatalf("expected 1 DLQ write for missing event_id, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
	})

	t.Run("valid handled product.upserted event still processes normally", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := &stubEventHandler{}
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")

		raw, err := json.Marshal(Envelope{
			EventID:    "ev-product-ok-1",
			EventType:  SubjectProductUpserted,
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"product_id":"p-ok-1","shop_id":"shop-1","name":"Ao thun","status":"APPROVED"}`),
		})
		if err != nil {
			t.Fatalf("marshal envelope: %v", err)
		}
		act, err := c.ProcessRawMessage(ctx, SubjectProductUpserted, raw, nil, 1)
		if err != nil || act != ActionAck {
			t.Fatalf("valid product.upserted got action=%v err=%v, want ActionAck + nil", act, err)
		}
		if h.upserts != 1 {
			t.Fatalf("expected HandleProductUpserted called once, got %d", h.upserts)
		}
		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("valid product.upserted must not write DLQ, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
	})
}
