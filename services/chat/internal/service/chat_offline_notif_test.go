package service

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/chat/internal/events"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/store"
)

type fakePresence struct {
	users map[string]bool
	shops map[string]bool
}

func (f *fakePresence) IsUserOnline(_ context.Context, userID string) bool {
	return f.users[userID]
}

func (f *fakePresence) IsShopOnline(_ context.Context, shopID string) bool {
	return f.shops[shopID]
}

func TestSendMessageOfflineNotificationOutbox(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "chat-test", nil, nil)
	pres := &fakePresence{
		users: map[string]bool{},
		shops: map[string]bool{},
	}
	wakes := 0
	svc := NewChatService(st, h, nil, nil, nil,
		WithPresenceChecker(pres),
		WithOutboxNotify(func() { wakes++ }),
	)

	buyerClaims := &auth.Claims{Role: "buyer"}
	buyerClaims.Subject = "buyer-100"
	sellerClaims := &auth.Claims{Role: "seller", ShopID: "shop-200"}
	sellerClaims.Subject = "seller-200"

	// Enable auto-reply on shop-200 to prove auto-reply never emits offline notifications.
	if _, err := svc.UpsertAutoReplyConfig(ctx, sellerClaims, store.AutoReplyConfig{
		ShopID:          "shop-200",
		Enabled:         true,
		GreetingMessage: "Chào bạn, cửa hàng sẽ sớm phản hồi!",
		CooldownMinutes: 30,
	}); err != nil {
		t.Fatalf("UpsertAutoReplyConfig: %v", err)
	}

	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyerClaims, "shop-200", "shop200.nexusmart.localhost", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// 1. Buyer sends message while seller is OFFLINE -> 1 outbox event for buyer msg, 0 for auto-reply.
	out1, err := svc.SendMessage(ctx, buyerClaims, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cho mình hỏi áo còn size L không?",
		ClientMsgID:    "cmsg-1",
	})
	if err != nil {
		t.Fatalf("SendMessage buyer offline: %v", err)
	}
	if out1.AutoReply == nil {
		t.Fatalf("expected auto-reply to fire")
	}
	pending := st.PendingOutboxEvents()
	if len(pending) != 1 {
		t.Fatalf("expected exactly 1 outbox event (human msg only, no auto-reply), got %d", len(pending))
	}
	if wakes != 1 {
		t.Fatalf("expected 1 outbox wake, got %d", wakes)
	}
	var p1 events.MessageCreatedPayload
	if err := json.Unmarshal(pending[0].PayloadJSON, &p1); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if p1.MessageID != out1.Message.ID || p1.SenderRole != store.RoleBuyer || p1.RecipientRole != store.RoleSeller || !p1.RecipientOffline {
		t.Fatalf("unexpected buyer->seller payload: %+v", p1)
	}

	// 2. Duplicate client_msg_id retry -> NO duplicate outbox event.
	if _, err := svc.SendMessage(ctx, buyerClaims, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cho mình hỏi áo còn size L không?",
		ClientMsgID:    "cmsg-1",
	}); err != nil {
		t.Fatalf("SendMessage duplicate retry: %v", err)
	}
	if len(st.PendingOutboxEvents()) != 1 {
		t.Fatalf("duplicate retry must not enqueue a second outbox event")
	}

	// 3. Buyer sends message while seller is ONLINE -> NO new outbox event.
	pres.shops["shop-200"] = true
	if _, err := svc.SendMessage(ctx, buyerClaims, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Mình đặt 2 chiếc nhé",
		ClientMsgID:    "cmsg-2",
	}); err != nil {
		t.Fatalf("SendMessage seller online: %v", err)
	}
	if len(st.PendingOutboxEvents()) != 1 {
		t.Fatalf("expected no outbox event when recipient shop is online, got %d", len(st.PendingOutboxEvents()))
	}

	// 4. Seller replies while buyer is OFFLINE -> enqueues outbox event targeting buyer.
	out2, err := svc.SendMessage(ctx, sellerClaims, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Dạ còn đủ size L ạ!",
		ClientMsgID:    "smsg-1",
	})
	if err != nil {
		t.Fatalf("SendMessage seller->buyer offline: %v", err)
	}
	pending = st.PendingOutboxEvents()
	if len(pending) != 2 {
		t.Fatalf("expected 2 outbox events total, got %d", len(pending))
	}
	var p2 events.MessageCreatedPayload
	if err := json.Unmarshal(pending[1].PayloadJSON, &p2); err != nil {
		t.Fatalf("unmarshal payload 2: %v", err)
	}
	if p2.MessageID != out2.Message.ID || p2.SenderRole != store.RoleSeller || p2.RecipientRole != store.RoleBuyer || p2.BuyerID != "buyer-100" {
		t.Fatalf("unexpected seller->buyer payload: %+v", p2)
	}
}

func TestSendMessageOutboxDisabledSkipsOutboxEvents(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "chat-no-nats", nil, nil)
	pres := &fakePresence{users: map[string]bool{}, shops: map[string]bool{}}
	svc := NewChatService(st, h, nil, nil, nil,
		WithPresenceChecker(pres),
		WithOutboxEnabled(false),
	)

	buyerClaims := &auth.Claims{Role: "buyer"}
	buyerClaims.Subject = "buyer-no-nats"
	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyerClaims, "shop-no-nats", "", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}
	if _, err := svc.SendMessage(ctx, buyerClaims, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Offline recipient without NATS",
	}); err != nil {
		t.Fatalf("SendMessage: %v", err)
	}
	if got := len(st.PendingOutboxEvents()); got != 0 {
		t.Fatalf("L24: expected 0 outbox events when outboxEnabled=false, got %d", got)
	}
}
