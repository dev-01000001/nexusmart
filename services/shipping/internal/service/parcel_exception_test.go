package service

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/events"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

func TestParcelException_BlocksRedeliveryAndClearsOnRecovery(t *testing.T) {
	ctx := context.Background()
	for raw, want := range map[string]struct{ kind, desc string }{
		"lost":          {"LOST", "Kiện hàng bị thất lạc"},
		"damage":        {"DAMAGED", "Kiện hàng bị hư hỏng"},
		"delivery_fail": {"", "Giao thất bại"},
	} {
		t.Run(raw, func(t *testing.T) {
			repo := newMemRepo()
			log := slog.New(slog.NewTextHandler(io.Discard, nil))
			ghn := carrier.NewGHNAdapter(carrier.GHNConfig{Mode: "mock", Token: "sandbox-ghn-token"})
			svc := NewShippingService(repo, carrier.NewAggregator(log, ghn), nil, nil, log)
			sh, _, err := svc.CreateShipment(ctx, CreateShipmentInput{
				OrderID: "ord-1", ShopID: "shop-1", BuyerID: "buyer-1", CarrierCode: "ghn", WeightGrams: 500,
			})
			if err != nil {
				t.Fatalf("CreateShipment: %v", err)
			}
			at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
			webhook := func(id, rawStatus string) events.ShipmentUpdatedPayload {
				t.Helper()
				at = at.Add(time.Minute)
				if _, _, err := svc.HandleWebhook(ctx, WebhookInput{
					EventID: id, CarrierCode: "ghn", TrackingCode: sh.TrackingCode, RawStatus: rawStatus, OccurredAt: at,
				}); err != nil {
					t.Fatalf("webhook %s: %v", rawStatus, err)
				}
				var p events.ShipmentUpdatedPayload
				raw := repo.outbox[len(repo.outbox)-1].Payload
				if err := json.Unmarshal(raw, &p); err != nil {
					t.Fatalf("payload: %v", err)
				}
				return p
			}
			kindNow := func() string {
				t.Helper()
				got, evs, err := svc.GetShipment(ctx, "ord-1", "", store.DirectionForward)
				if err != nil {
					t.Fatalf("GetShipment: %v", err)
				}
				return ShipmentExceptionKind(got, evs)
			}

			p := webhook("evt-fail", raw)
			if p.Status != "failed" || p.ExceptionKind != want.kind || p.Description != want.desc {
				t.Fatalf("payload = %+v, want kind=%q desc=%q", p, want.kind, want.desc)
			}
			if got := kindNow(); got != want.kind {
				t.Fatalf("exception kind = %q, want %q", got, want.kind)
			}

			// The carrier finds the parcel again: the exception is over.
			if p := webhook("evt-again", "delivering"); p.ExceptionKind != "" || kindNow() != "" {
				t.Fatalf("exception survived recovery: payload=%q now=%q", p.ExceptionKind, kindNow())
			}
			webhook("evt-fail-2", raw)
			_, err = svc.RequestRedelivery(ctx, "buyer-1", "ord-1", "", "")
			if want.kind == "" {
				if err != nil {
					t.Fatalf("an ordinary failed delivery must allow redelivery: %v", err)
				}
				return
			}
			if !errors.Is(err, ErrRedeliveryNotAllowed) || !strings.Contains(err.Error(), "không thể giao lại") {
				t.Fatalf("redelivery error = %v", err)
			}
		})
	}
}

// The sandbox and live carriers are polled, and a failed parcel that is then lost keeps the status "failed".
func TestParcelException_PollRecordsLossAfterFailedDeliveryOnce(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	raw := "delivery_fail"
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	live := &leaseTestLiveCarrier{code: "ghn", statusFn: func(_ context.Context, tracking string) (*carrier.TrackingStatus, error) {
		return &carrier.TrackingStatus{
			TrackingCode: tracking, Status: carrier.StatusFailed, RawStatus: raw,
			Description: carrier.StatusDescriptionVI(carrier.StatusFailed), OccurredAt: at, Changed: true,
		}, nil
	}}
	svc := NewShippingService(repo, carrier.NewAggregator(log, live), nil, nil, log)
	if _, _, err := svc.CreateShipment(ctx, CreateShipmentInput{
		OrderID: "ord-1", ShopID: "shop-1", BuyerID: "buyer-1", CarrierCode: "ghn", WeightGrams: 500,
	}); err != nil {
		t.Fatalf("CreateShipment: %v", err)
	}
	poll := func() (kind string, failedEvents int) {
		t.Helper()
		sh, _, err := svc.GetShipment(ctx, "ord-1", "", store.DirectionForward)
		if err != nil {
			t.Fatalf("GetShipment: %v", err)
		}
		svc.pollSingleShipment(ctx, *sh, time.Second)
		sh, evs, err := svc.GetShipment(ctx, "ord-1", "", store.DirectionForward)
		if err != nil {
			t.Fatalf("GetShipment: %v", err)
		}
		for _, ev := range evs {
			if ev.Status == carrier.StatusFailed {
				failedEvents++
			}
		}
		return ShipmentExceptionKind(sh, evs), failedEvents
	}

	if kind, n := poll(); kind != "" || n != 1 {
		t.Fatalf("after delivery_fail: kind=%q failed events=%d", kind, n)
	}
	raw = "lost" // same carrier timestamp on purpose: the event must not count as a duplicate
	for i := range 2 {
		if kind, n := poll(); kind != carrier.ExceptionLost || n != 2 {
			t.Fatalf("poll %d after lost: kind=%q failed events=%d, want LOST once", i+1, kind, n)
		}
		at = at.Add(time.Minute)
	}
}
