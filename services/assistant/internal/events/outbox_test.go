package events

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nats-io/nats.go"
	"github.com/nexusmart/core/services/assistant/internal/store"
)

type fakeJSPublisher struct {
	failFirst int
	failErr   error
	published []*nats.Msg
}

func (f *fakeJSPublisher) PublishMsg(m *nats.Msg, _ ...nats.PubOpt) (*nats.PubAck, error) {
	if f.failFirst > 0 {
		f.failFirst--
		if f.failErr != nil {
			return nil, f.failErr
		}
		return nil, nats.ErrTimeout
	}
	cp := *m
	cp.Data = append([]byte(nil), m.Data...)
	cp.Header = nats.Header{}
	for k, vals := range m.Header {
		cp.Header[k] = append([]string(nil), vals...)
	}
	f.published = append(f.published, &cp)
	return &nats.PubAck{Stream: "NEXUSMART", Sequence: uint64(len(f.published))}, nil
}

func TestUCAI12_OutboxRelayPublishesHandoffLifecycleInOrderWithoutPII(t *testing.T) {
	ctx := context.Background()
	mem := store.NewMemoryStore()

	ticketID := uuid.NewString()
	if err := mem.SaveHandoffTicket(ctx, store.HandoffTicket{
		ID:                 ticketID,
		UserID:             "buyer-101",
		ShopID:             "shop-202",
		ConversationID:     "ai-conv-1",
		ChatConversationID: "chat-conv-303",
		Reason:             "Gọi tôi số 0901234567 hoặc email secret@example.com",
		Summary:            "Khách tên Nguyễn Văn A cần hỗ trợ gấp",
		Status:             "connected",
		CreatedAt:          time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC),
	}); err != nil {
		t.Fatalf("SaveHandoffTicket: %v", err)
	}

	if _, err := mem.UpdateHandoffTicket(ctx, store.UpdateHandoffTicketInput{
		ID:               ticketID,
		Status:           "in_progress",
		AssignedTo:       "staff-cskh-1",
		HasAssignedTo:    true,
		ActorID:          "staff-cskh-1",
		AutoClaimActorID: "staff-cskh-1",
		UpdatedAt:        time.Date(2026, 12, 11, 10, 5, 0, 0, time.UTC),
	}); err != nil {
		t.Fatalf("UpdateHandoffTicket(assign): %v", err)
	}

	if _, err := mem.UpdateHandoffTicket(ctx, store.UpdateHandoffTicketInput{
		ID:                ticketID,
		Status:            "closed",
		ActorID:           "staff-admin-2",
		AutoClaimActorID:  "staff-admin-2",
		ResolutionNote:    "Đã gọi lại cho khách 0909888777 và xử lý xong",
		HasResolutionNote: true,
		UpdatedAt:         time.Date(2026, 12, 11, 10, 15, 0, 0, time.UTC),
	}); err != nil {
		t.Fatalf("UpdateHandoffTicket(close): %v", err)
	}

	pub := &fakeJSPublisher{failFirst: 1, failErr: nats.ErrTimeout}
	relay := NewOutboxRelay(mem, pub, nil, 10*time.Millisecond, nil)

	// First flush fails with transient infra error (nats.ErrTimeout) -> 0 published, all 3 remain pending.
	if n := relay.FlushOnce(ctx); n != 0 {
		t.Fatalf("first FlushOnce under infra timeout: want 0, got %d", n)
	}
	if pending := len(mem.PendingOutboxEvents()); pending != 3 {
		t.Fatalf("expected 3 pending outbox events after infra error, got %d", pending)
	}

	// Second flush drains all 3 in strict seq ASC order.
	if n := relay.FlushOnce(ctx); n != 3 {
		t.Fatalf("second FlushOnce: want 3, got %d", n)
	}
	if pending := len(mem.PendingOutboxEvents()); pending != 0 {
		t.Fatalf("expected 0 pending outbox events after flush, got %d", pending)
	}

	wantSubjects := []string{
		store.EventHandoffCreated,
		store.EventHandoffAssigned,
		store.EventHandoffClosed,
	}
	if len(pub.published) != len(wantSubjects) {
		t.Fatalf("published count = %d, want %d", len(pub.published), len(wantSubjects))
	}

	for i, msg := range pub.published {
		if msg.Subject != wantSubjects[i] {
			t.Fatalf("msg[%d].Subject = %q, want %q", i, msg.Subject, wantSubjects[i])
		}
		var env Envelope
		if err := json.Unmarshal(msg.Data, &env); err != nil {
			t.Fatalf("unmarshal envelope[%d]: %v", i, err)
		}
		if env.EventID == "" || msg.Header.Get(nats.MsgIdHdr) != env.EventID {
			t.Fatalf("msg[%d] missing matching Nats-Msg-Id header: hdr=%q env=%q", i, msg.Header.Get(nats.MsgIdHdr), env.EventID)
		}
		if env.EventType != wantSubjects[i] {
			t.Fatalf("env[%d].EventType = %q, want %q", i, env.EventType, wantSubjects[i])
		}

		// Ensure zero PII or free-text ticket fields leak into NATS payload.
		rawPayload := string(env.Payload)
		for _, forbidden := range []string{"0901234567", "0909888777", "secret@example.com", "Nguyễn Văn A", "reason", "summary", "resolution_note"} {
			if strings.Contains(rawPayload, forbidden) {
				t.Fatalf("outbox payload[%d] leaked forbidden content %q: %s", i, forbidden, rawPayload)
			}
		}

		var p struct {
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
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			t.Fatalf("unmarshal payload[%d]: %v", i, err)
		}
		if p.TicketID != ticketID || !strings.HasPrefix(p.TicketCode, "#HT-") || p.UserID != "buyer-101" || p.ShopID != "shop-202" || p.ChatConversationID != "chat-conv-303" {
			t.Fatalf("unexpected payload[%d]: %+v", i, p)
		}
		if i == 1 && (p.AssignedTo != "staff-cskh-1" || p.ActorID != "staff-cskh-1") {
			t.Fatalf("unexpected assigned payload: %+v", p)
		}
		if i == 2 && (p.Status != "closed" || p.ActorID != "staff-admin-2") {
			t.Fatalf("unexpected closed payload: %+v", p)
		}
	}
}

func TestUCAI12_OutboxNonInfraErrorBlocksSameAggregateOnly(t *testing.T) {
	ctx := context.Background()
	mem := store.NewMemoryStore()

	t1 := uuid.NewString()
	t2 := uuid.NewString()
	if err := mem.SaveHandoffTicket(ctx, store.HandoffTicket{ID: t1, UserID: "b1", ShopID: "s1", Status: "open"}); err != nil {
		t.Fatalf("SaveHandoffTicket t1: %v", err)
	}
	if _, err := mem.UpdateHandoffTicket(ctx, store.UpdateHandoffTicketInput{
		ID: t1, Status: "in_progress", AssignedTo: "staff-1", HasAssignedTo: true, ActorID: "staff-1",
	}); err != nil {
		t.Fatalf("UpdateHandoffTicket t1: %v", err)
	}
	if err := mem.SaveHandoffTicket(ctx, store.HandoffTicket{ID: t2, UserID: "b2", ShopID: "s2", Status: "open"}); err != nil {
		t.Fatalf("SaveHandoffTicket t2: %v", err)
	}

	var publishedIDs []string
	n, err := mem.ProcessPendingOutbox(ctx, 10, store.OutboxProcessOptions{}, func(_ context.Context, ev store.OutboxEvent) error {
		if ev.AggregateID == t1 {
			return errors.New("invalid subject non-infra error")
		}
		publishedIDs = append(publishedIDs, ev.AggregateID)
		return nil
	})
	if err != nil {
		t.Fatalf("ProcessPendingOutbox returned unexpected error on non-infra failure: %v", err)
	}
	if n != 1 || len(publishedIDs) != 1 || publishedIDs[0] != t2 {
		t.Fatalf("expected only aggregate t2 published while t1 blocked, got n=%d published=%v", n, publishedIDs)
	}
	if pending := len(mem.PendingOutboxEvents()); pending != 2 {
		t.Fatalf("expected both events of aggregate t1 still pending, got %d", pending)
	}
}
