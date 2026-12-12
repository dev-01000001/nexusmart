package service

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"

	"github.com/nexusmart/core/services/notification/internal/mailer"
	"github.com/nexusmart/core/services/notification/internal/push"
	"github.com/nexusmart/core/services/notification/internal/store"
)

type l18FlakyMailer struct {
	mu           sync.Mutex
	failAttempts int
	attempts     int
	sent         []mailer.Message
}

func (m *l18FlakyMailer) Send(_ context.Context, msg mailer.Message) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.attempts++
	if m.attempts <= m.failAttempts {
		return errors.New("smtp 421 temporary failure")
	}
	m.sent = append(m.sent, msg)
	return nil
}

type l18RecordingPusher struct {
	mu   sync.Mutex
	sent []push.Payload
}

func (p *l18RecordingPusher) Enabled() bool          { return true }
func (p *l18RecordingPusher) VAPIDPublicKey() string { return "test-vapid-public-key" }
func (p *l18RecordingPusher) ValidateEndpoint(raw string) (string, error) {
	return raw, nil
}
func (p *l18RecordingPusher) Send(_ context.Context, _ store.PushSubscription, payload push.Payload) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sent = append(p.sent, payload)
	return nil
}

func TestL18_WebPushDeliveredOnceAfterSMTPRetry(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	repo.contacts["buyer-l18"] = store.UserContact{
		UserID:   "buyer-l18",
		Email:    "buyer-l18@example.com",
		FullName: "Nguyen Van A",
	}

	flakyMail := &l18FlakyMailer{failAttempts: 1}
	pusher := &l18RecordingPusher{}
	svc := NewNotificationService(
		repo,
		flakyMail,
		nil,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithPushSender(pusher),
	)

	p256, authKey := genClientPushKeys(t)
	if _, err := svc.RegisterPushSubscription(ctx, "buyer-l18", "https://push.example.test/sub-l18", p256, authKey, "TestBrowser/1.0"); err != nil {
		t.Fatalf("RegisterPushSubscription: %v", err)
	}

	payload, err := json.Marshal(map[string]any{
		"order_id":          "ord-l18-1",
		"order_code":        "NM-20261212-L18",
		"buyer_id":          "buyer-l18",
		"shop_id":           "shop-l18",
		"payment_method":    "VIETQR",
		"total_payable_vnd": 250000,
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	env := Envelope{
		EventID:   "evt-l18-smtp-retry-1",
		EventType: "order.created",
		Payload:   payload,
	}

	// Attempt 1: in-app is persisted, SMTP fails and clears processed_events, push has not been sent yet.
	if dup, err := svc.ProcessEvent(ctx, "order.created", env); err == nil || dup {
		t.Fatalf("attempt 1: expected SMTP error and dup=false, got dup=%v err=%v", dup, err)
	}
	if processed, err := repo.IsEventProcessed(ctx, env.EventID); err != nil || processed {
		t.Fatalf("attempt 1: expected processed_events cleared after SMTP error, got processed=%v err=%v", processed, err)
	}
	if _, _, total, err := svc.ListNotifications(ctx, "buyer-l18", "", false, 1, 20); err != nil || total != 1 {
		t.Fatalf("attempt 1: expected 1 in-app notification, got total=%d err=%v", total, err)
	}
	if len(flakyMail.sent) != 0 {
		t.Fatalf("attempt 1: expected 0 delivered emails, got %d", len(flakyMail.sent))
	}
	if len(pusher.sent) != 0 {
		t.Fatalf("attempt 1: expected 0 pushes sent before SMTP succeeded, got %d", len(pusher.sent))
	}

	// Attempt 2 (same event_id): in-app already exists (insertedNotif=false), SMTP succeeds, push MUST be sent once.
	if dup, err := svc.ProcessEvent(ctx, "order.created", env); err != nil || dup {
		t.Fatalf("attempt 2: expected success and dup=false, got dup=%v err=%v", dup, err)
	}
	if _, _, total, err := svc.ListNotifications(ctx, "buyer-l18", "", false, 1, 20); err != nil || total != 1 {
		t.Fatalf("attempt 2: expected still 1 in-app notification (idempotent), got total=%d err=%v", total, err)
	}
	if len(flakyMail.sent) != 1 {
		t.Fatalf("attempt 2: expected 1 delivered email, got %d", len(flakyMail.sent))
	}
	if len(pusher.sent) != 1 {
		t.Fatalf("attempt 2: expected 1 Web Push after SMTP retry, got %d", len(pusher.sent))
	}
	if pusher.sent[0].EventID != env.EventID {
		t.Fatalf("attempt 2: unexpected push payload EventID=%q, want %q", pusher.sent[0].EventID, env.EventID)
	}

	// Attempt 3 (duplicate redelivery): must not send any additional push, email, or in-app notification.
	if dup, err := svc.ProcessEvent(ctx, "order.created", env); err != nil || !dup {
		t.Fatalf("attempt 3: expected dup=true err=nil, got dup=%v err=%v", dup, err)
	}
	if len(pusher.sent) != 1 {
		t.Fatalf("attempt 3: expected push count to stay 1, got %d", len(pusher.sent))
	}
	if len(flakyMail.sent) != 1 {
		t.Fatalf("attempt 3: expected email count to stay 1, got %d", len(flakyMail.sent))
	}
	if _, _, total, err := svc.ListNotifications(ctx, "buyer-l18", "", false, 1, 20); err != nil || total != 1 {
		t.Fatalf("attempt 3: expected in-app count to stay 1, got total=%d err=%v", total, err)
	}

	// Defense in depth: even if processed_events is cleared again, sentPushDedupKey prevents a second push.
	if err := repo.DeleteProcessedEvent(ctx, env.EventID); err != nil {
		t.Fatalf("DeleteProcessedEvent: %v", err)
	}
	if dup, err := svc.ProcessEvent(ctx, "order.created", env); err != nil || dup {
		t.Fatalf("forced replay: expected dup=false err=nil, got dup=%v err=%v", dup, err)
	}
	if len(pusher.sent) != 1 {
		t.Fatalf("forced replay: sentPushDedupKey must prevent duplicate push, got %d", len(pusher.sent))
	}
	if len(flakyMail.sent) != 1 {
		t.Fatalf("forced replay: sentEmailDedupKey must prevent duplicate email, got %d", len(flakyMail.sent))
	}
}
