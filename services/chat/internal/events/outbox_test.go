package events

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nexusmart/core/services/chat/internal/store"
)

type fakeJSPublisher struct {
	msgs []*nats.Msg
	err  error
}

func (f *fakeJSPublisher) PublishMsg(m *nats.Msg, _ ...nats.PubOpt) (*nats.PubAck, error) {
	if f.err != nil {
		return nil, f.err
	}
	f.msgs = append(f.msgs, m)
	return &nats.PubAck{Stream: "NEXUSMART", Sequence: uint64(len(f.msgs))}, nil
}

func TestOutboxRelayPublishesCanonicalEnvelopeHeadersAndTraceparent(t *testing.T) {
	st := store.NewMemStore()
	conv, _, err := st.CreateOrGetConversation(context.Background(), "buyer-1", "shop-1", "shop1.nexusmart.localhost")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	payload, _ := json.Marshal(MessageCreatedPayload{
		MessageID:        "msg-1",
		ConversationID:   conv.ID,
		Seq:              1,
		ShopID:           "shop-1",
		BuyerID:          "buyer-1",
		SenderID:         "buyer-1",
		SenderRole:       store.RoleBuyer,
		RecipientRole:    store.RoleSeller,
		Kind:             store.KindText,
		Preview:          "Còn hàng không shop?",
		RecipientOffline: true,
		CreatedAt:        time.Now().UTC().Format(time.RFC3339),
	})

	_, created, err := st.CreateMessage(context.Background(), store.CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "buyer-1",
		SenderRole:     store.RoleBuyer,
		Kind:           store.KindText,
		Body:           "Còn hàng không shop?",
		Now:            time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC),
		BuildOutboxFn: func(msg store.Message) *store.OutboxEventInput {
			return &store.OutboxEventInput{
				AggregateType: "chat_conversation",
				AggregateID:   conv.ID,
				EventType:     SubjectMessageCreated,
				PayloadJSON:   payload,
				TraceID:       "0123456789abcdef0123456789abcdef",
				Traceparent:   "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01",
			}
		},
	})
	if err != nil || !created {
		t.Fatalf("CreateMessage failed: err=%v created=%v", err, created)
	}

	pub := &fakeJSPublisher{}
	relay := NewOutboxRelay(st, pub, nil, 50*time.Millisecond, nil)
	n := relay.FlushOnce(context.Background())
	if n != 1 {
		t.Fatalf("FlushOnce published=%d, want 1", n)
	}
	if len(pub.msgs) != 1 {
		t.Fatalf("expected 1 NATS message, got %d", len(pub.msgs))
	}

	m := pub.msgs[0]
	if m.Subject != SubjectMessageCreated {
		t.Fatalf("subject=%q, want %q", m.Subject, SubjectMessageCreated)
	}
	msgID := m.Header.Get(nats.MsgIdHdr)
	if msgID == "" {
		t.Fatalf("missing Nats-Msg-Id header")
	}
	if tp := m.Header.Get("traceparent"); tp == "" {
		t.Fatalf("missing traceparent header")
	}

	var env Envelope
	if err := json.Unmarshal(m.Data, &env); err != nil {
		t.Fatalf("unmarshal envelope: %v", err)
	}
	if env.EventID != msgID || env.EventType != SubjectMessageCreated {
		t.Fatalf("unexpected envelope metadata: %+v", env)
	}
	if env.TraceID != "0123456789abcdef0123456789abcdef" {
		t.Fatalf("trace_id=%q, want preserved trace_id", env.TraceID)
	}

	var got MessageCreatedPayload
	if err := json.Unmarshal(env.Payload, &got); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if !got.RecipientOffline || got.RecipientRole != store.RoleSeller || got.Preview != "Còn hàng không shop?" {
		t.Fatalf("unexpected payload: %+v", got)
	}

	// Second flush must publish nothing (already marked published).
	if n2 := relay.FlushOnce(context.Background()); n2 != 0 {
		t.Fatalf("expected 0 on second flush, got %d", n2)
	}
}

func TestOutboxRelayKeepsEventPendingOnPublishFailure(t *testing.T) {
	st := store.NewMemStore()
	conv, _, _ := st.CreateOrGetConversation(context.Background(), "buyer-2", "shop-2", "")
	_, _, err := st.CreateMessage(context.Background(), store.CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "buyer-2",
		SenderRole:     store.RoleBuyer,
		Kind:           store.KindText,
		Body:           "Xin chào",
		BuildOutboxFn: func(msg store.Message) *store.OutboxEventInput {
			return &store.OutboxEventInput{
				AggregateType: "chat_conversation",
				AggregateID:   conv.ID,
				EventType:     SubjectMessageCreated,
				PayloadJSON:   []byte(`{"message_id":"m1"}`),
			}
		},
	})
	if err != nil {
		t.Fatalf("CreateMessage: %v", err)
	}

	pub := &fakeJSPublisher{err: errors.New("nats down")}
	relay := NewOutboxRelay(st, pub, nil, 50*time.Millisecond, nil)
	if n := relay.FlushOnce(context.Background()); n != 0 {
		t.Fatalf("expected 0 published on error, got %d", n)
	}
	pending := st.PendingOutboxEvents()
	if len(pending) != 1 || pending[0].Attempts != 1 {
		t.Fatalf("expected 1 pending event with attempts=1, got %+v", pending)
	}

	pub.err = nil
	if n := relay.FlushOnce(context.Background()); n != 1 {
		t.Fatalf("expected 1 published after recovery, got %d", n)
	}
	if len(st.PendingOutboxEvents()) != 0 {
		t.Fatalf("expected 0 pending events after recovery")
	}
}
