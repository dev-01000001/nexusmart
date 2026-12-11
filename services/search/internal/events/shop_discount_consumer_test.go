package events_test

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/events"
	"github.com/nexusmart/core/services/search/internal/indexer"
)

type stubDiscountHandler struct {
	mu       sync.Mutex
	received []indexer.ShopDiscountChangedInput
	err      error
}

func (h *stubDiscountHandler) HandleProductUpserted(context.Context, string, indexer.ProductUpsertInput) error {
	return nil
}
func (h *stubDiscountHandler) HandleProductDeleted(context.Context, string, string, string, time.Time) error {
	return nil
}
func (h *stubDiscountHandler) HandleCategoryUpdated(context.Context, string, indexer.CategoryUpdateInput) error {
	return nil
}
func (h *stubDiscountHandler) HandleShopReviewed(context.Context, string, indexer.ShopReviewedInput) error {
	return nil
}
func (h *stubDiscountHandler) HandleShopStatusChanged(context.Context, string, indexer.ShopStatusChangedInput) error {
	return nil
}
func (h *stubDiscountHandler) HandleShopDiscountChanged(_ context.Context, _ string, in indexer.ShopDiscountChangedInput) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.err != nil {
		return h.err
	}
	h.received = append(h.received, in)
	return nil
}

type stubDiscountDLQStore struct {
	mu    sync.Mutex
	items []db.InsertDeadLetterEventParams
}

func (d *stubDiscountDLQStore) InsertDeadLetterEvent(_ context.Context, arg db.InsertDeadLetterEventParams) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.items = append(d.items, arg)
	return nil
}

func TestConsumer_PromotionShopDiscountChanged_DispatchAndValidation(t *testing.T) {
	h := &stubDiscountHandler{}
	dlq := &stubDiscountDLQStore{}
	c := events.NewConsumer(nil, nil, dlq, h, nil, "NEXUSMART")

	// 1. Valid promotion.shop_discount_changed dispatches cleanly.
	payloadBytes, _ := json.Marshal(events.ShopDiscountChangedPayload{
		ProgramID: "prog-1",
		ShopID:    "shop-1",
		Action:    "ACTIVATED",
		Version:   1,
		Products: []events.ShopDiscountProductPrice{
			{ProductID: "prod-1", EffectivePriceVND: 149000, OriginalPriceVND: 200000},
		},
		OccurredAt: "2026-12-11T10:00:00Z",
	})
	envBytes, _ := json.Marshal(events.Envelope{
		EventID:    "ev-sd-1",
		EventType:  events.SubjectPromotionShopDiscountChanged,
		TraceID:    "trace-1",
		OccurredAt: time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC),
		Payload:    payloadBytes,
	})

	action, err := c.ProcessRawMessage(context.Background(), events.SubjectPromotionShopDiscountChanged, envBytes, nil, 1)
	if err != nil || action != events.ActionAck {
		t.Fatalf("expected ActionAck, got action=%v err=%v", action, err)
	}
	if len(h.received) != 1 || h.received[0].ProgramID != "prog-1" || len(h.received[0].Products) != 1 ||
		h.received[0].Products[0].EffectivePriceVND != 149000 || h.received[0].Products[0].OriginalPriceVND != 200000 {
		t.Fatalf("unexpected received shop discount input: %+v", h.received)
	}

	// 2. Unrelated promotion.voucher_expiring is safely Acked without DLQ.
	otherEnv, _ := json.Marshal(events.Envelope{
		EventID:   "ev-exp-1",
		EventType: "promotion.voucher_expiring",
		Payload:   json.RawMessage(`{"voucher_id":"v1"}`),
	})
	action, err = c.ProcessRawMessage(context.Background(), "promotion.voucher_expiring", otherEnv, nil, 1)
	if err != nil || action != events.ActionAck {
		t.Fatalf("unrelated promotion subject must Ack cleanly: action=%v err=%v", action, err)
	}
	if len(dlq.items) != 0 {
		t.Fatalf("unrelated promotion subject must not enter DLQ, got %d", len(dlq.items))
	}

	// 3. Malformed promotion.shop_discount_changed routes to DLQ immediately (ErrPermanentPayload).
	badEnv, _ := json.Marshal(events.Envelope{
		EventID:   "ev-sd-bad",
		EventType: events.SubjectPromotionShopDiscountChanged,
		Payload:   json.RawMessage(`{not-json`),
	})
	action, _ = c.ProcessRawMessage(context.Background(), events.SubjectPromotionShopDiscountChanged, badEnv, nil, 1)
	if action != events.ActionDLQ || len(dlq.items) != 1 {
		t.Fatalf("malformed shop_discount_changed must route to DLQ, got action=%v dlq=%d", action, len(dlq.items))
	}
}
