package events_test

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/events"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

type publishedOutboxMsg struct {
	subject string
	msgID   string
	data    []byte
	headers map[string]string
}

type fakeOutboxPublisher struct {
	mu      sync.Mutex
	msgs    []publishedOutboxMsg
	failErr error
}

func (p *fakeOutboxPublisher) Publish(_ context.Context, subject, msgID string, data []byte, headers map[string]string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.failErr != nil {
		return p.failErr
	}
	hdrCopy := make(map[string]string, len(headers))
	for k, v := range headers {
		hdrCopy[k] = v
	}
	p.msgs = append(p.msgs, publishedOutboxMsg{
		subject: subject,
		msgID:   msgID,
		data:    append([]byte(nil), data...),
		headers: hdrCopy,
	})
	return nil
}

type fakeSKULookup struct {
	skus map[string]*productv1.SKU
}

func (f *fakeSKULookup) GetSKUsBatch(_ context.Context, skuIDs []string) (map[string]*productv1.SKU, error) {
	out := make(map[string]*productv1.SKU, len(skuIDs))
	for _, id := range skuIDs {
		if sku, ok := f.skus[id]; ok {
			out[id] = sku
		}
	}
	return out, nil
}

func TestOutboxRelay_PublishesCanonicalEnvelopeWithMsgIDAndBackfillsSweep(t *testing.T) {
	mem := store.NewMemoryStore()
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)

	// Create a scheduled program without product_id (simulating legacy pre-008 row).
	prog, err := mem.CreateShopDiscountProgram(context.Background(), domain.ShopDiscountProgram{
		ShopID:   "shop-1",
		Name:     "Legacy Scheduled",
		StartsAt: now.Add(5 * time.Minute),
		EndsAt:   now.Add(60 * time.Minute),
		Items: []domain.ShopDiscountProgramItem{
			{
				SKUID:              "sku-legacy-1",
				OriginalPriceVND:   200000,
				DiscountedPriceVND: 149000,
				DiscountPercent:    25,
			},
		},
	}, now)
	if err != nil {
		t.Fatalf("CreateShopDiscountProgram: %v", err)
	}

	triggered := false
	sweeper := events.NewShopDiscountSweeper(mem, &fakeSKULookup{
		skus: map[string]*productv1.SKU{
			"sku-legacy-1": {Id: "sku-legacy-1", ProductId: "prod-legacy-1", ShopId: "shop-1"},
		},
	}, func() { triggered = true }, nil)
	sweeper.SetClock(func() time.Time { return now.Add(10 * time.Minute) })

	n, err := sweeper.SweepOnce(context.Background())
	if err != nil || n != 1 || !triggered {
		t.Fatalf("SweepOnce: n=%d triggered=%v err=%v", n, triggered, err)
	}

	pub := &fakeOutboxPublisher{}
	relay := events.NewOutboxRelay(mem, pub, nil)

	// Non-infra publish failure leaves event pending (backoff) without dropping it.
	pub.failErr = errors.New("bad serialization")
	if sent, err := relay.FlushOnce(context.Background()); err != nil || sent != 0 {
		t.Fatalf("expected non-infra failure to defer without returning batch error, got sent=%d err=%v", sent, err)
	}
	if len(mem.PendingOutboxEvents()) != 1 {
		t.Fatalf("event must remain pending after failed publish")
	}

	// Fresh active event publishes cleanly with canonical JSON envelope and Nats-Msg-Id == event_id.
	pub.failErr = nil
	_, err = mem.EndShopDiscountProgram(context.Background(), prog.ID, now.Add(15*time.Minute), nil)
	if err != nil {
		t.Fatalf("EndShopDiscountProgram: %v", err)
	}
	// Create another program for another aggregate so it isn't blocked by prog.ID's backoff.
	prog2, err := mem.CreateShopDiscountProgram(context.Background(), domain.ShopDiscountProgram{
		ShopID:   "shop-1",
		Name:     "Active Program 2",
		StartsAt: now,
		EndsAt:   now.Add(60 * time.Minute),
		Items: []domain.ShopDiscountProgramItem{
			{
				SKUID:              "sku-2",
				ProductID:          "prod-2",
				OriginalPriceVND:   300000,
				DiscountedPriceVND: 220000,
				DiscountPercent:    26,
			},
		},
	}, now.Add(15*time.Minute))
	if err != nil {
		t.Fatalf("CreateShopDiscountProgram 2: %v", err)
	}

	sent, err := relay.FlushOnce(context.Background())
	if err != nil || sent != 1 {
		t.Fatalf("FlushOnce for non-blocked aggregate: want sent=1 err=nil, got sent=%d err=%v", sent, err)
	}
	if len(pub.msgs) != 1 {
		t.Fatalf("expected 1 published message, got %d", len(pub.msgs))
	}
	msg := pub.msgs[0]
	if msg.subject != events.SubjectShopDiscountChanged || msg.msgID == "" {
		t.Fatalf("unexpected msg subject/id: %+v", msg)
	}
	var env events.Envelope
	if err := json.Unmarshal(msg.data, &env); err != nil {
		t.Fatalf("unmarshal envelope: %v", err)
	}
	if env.EventID != msg.msgID || env.EventType != events.SubjectShopDiscountChanged {
		t.Fatalf("envelope mismatch: %+v", env)
	}
	var payload domain.ShopDiscountChangedPayload
	if err := json.Unmarshal(env.Payload, &payload); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if payload.ProgramID != prog2.ID || payload.Action != "ACTIVATED" || len(payload.Products) != 1 || payload.Products[0].EffectivePriceVND != 220000 {
		t.Fatalf("unexpected payload: %+v", payload)
	}
}
