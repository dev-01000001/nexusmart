package service

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

type chatTestUserResolver struct {
	shops map[string]struct {
		ownerID  string
		shopName string
	}
}

func (f *chatTestUserResolver) GetUserContact(_ context.Context, _ string) (string, string, error) {
	return "", "", nil
}

func (f *chatTestUserResolver) GetShopOwner(_ context.Context, shopID string) (string, string, error) {
	if s, ok := f.shops[shopID]; ok {
		return s.ownerID, s.shopName, nil
	}
	return "", "", nil
}

func (f *chatTestUserResolver) ListStaffByCapability(_ context.Context, _ string) ([]string, error) {
	return nil, nil
}

type chatTestSiteResolver struct {
	subdomains map[string]string
}

func (f *chatTestSiteResolver) GetSiteSubdomain(_ context.Context, shopID string) (string, error) {
	return f.subdomains[shopID], nil
}

func TestProcessEvent_ChatMessageCreated_BuyerToOfflineSeller(t *testing.T) {
	repo := newMemRepo()
	resolver := &chatTestUserResolver{
		shops: map[string]struct {
			ownerID  string
			shopName string
		}{
			"shop-1": {ownerID: "seller-user-1", shopName: "Gốm Men Lam"},
		},
	}
	svc := NewNotificationService(repo, nil, resolver, nil)

	payload, _ := json.Marshal(map[string]any{
		"message_id":        "msg-001",
		"conversation_id":   "conv-001",
		"shop_id":           "shop-1",
		"buyer_id":          "buyer-1",
		"sender_role":       "buyer",
		"recipient_role":    "seller",
		"kind":              "text",
		"preview":           "Cửa hàng còn bộ ấm trà này không?",
		"recipient_offline": true,
	})
	env := Envelope{
		EventID:   "evt-chat-1",
		EventType: "chat.message_created",
		Payload:   payload,
	}

	dup, err := svc.ProcessEvent(context.Background(), "chat.message_created", env)
	if err != nil || dup {
		t.Fatalf("ProcessEvent failed: dup=%v err=%v", dup, err)
	}

	items, unread, total, err := svc.ListNotifications(context.Background(), "seller-user-1", "", false, 1, 20)
	if err != nil || total != 1 || unread != 1 || len(items) != 1 {
		t.Fatalf("expected 1 unread notification for seller, got total=%d unread=%d items=%+v err=%v", total, unread, items, err)
	}
	if items[0].Title != "Tin nhắn mới từ khách hàng" {
		t.Fatalf("unexpected title: %q", items[0].Title)
	}
	if items[0].Body != "Cửa hàng còn bộ ấm trà này không?" {
		t.Fatalf("unexpected body: %q", items[0].Body)
	}
	if items[0].Link != "/seller/chat?conversation_id=conv-001" {
		t.Fatalf("unexpected link: %q", items[0].Link)
	}

	// Idempotent replay with same event_id
	dup2, err := svc.ProcessEvent(context.Background(), "chat.message_created", env)
	if err != nil || !dup2 {
		t.Fatalf("expected duplicate=true on replay, got dup=%v err=%v", dup2, err)
	}
	_, _, total2, _ := svc.ListNotifications(context.Background(), "seller-user-1", "", false, 1, 20)
	if total2 != 1 {
		t.Fatalf("expected 1 notification after replay, got %d", total2)
	}
}

func TestProcessEvent_ChatMessageCreated_SellerToOfflineBuyer_ResolvesSiteLink(t *testing.T) {
	repo := newMemRepo()
	siteRes := &chatTestSiteResolver{
		subdomains: map[string]string{
			"shop-1": "gom-men-lam",
		},
	}
	svc := NewNotificationService(repo, nil, nil, nil, WithSiteLinks(siteRes, SiteLinkConfig{
		Scheme:     "http",
		Port:       "3300",
		RootDomain: "nexusmart.localhost",
	}))

	payload, _ := json.Marshal(map[string]any{
		"message_id":        "msg-002",
		"conversation_id":   "conv-002",
		"shop_id":           "shop-1",
		"buyer_id":          "buyer-2",
		"sender_role":       "seller",
		"recipient_role":    "buyer",
		"kind":              "text",
		"preview":           "Dạ sản phẩm vẫn còn hàng ạ.",
		"recipient_offline": true,
	})
	env := Envelope{
		EventID:   "evt-chat-2",
		EventType: "chat.message_created",
		Payload:   payload,
	}

	if _, err := svc.ProcessEvent(context.Background(), "chat.message_created", env); err != nil {
		t.Fatalf("ProcessEvent failed: %v", err)
	}

	items, _, total, err := svc.ListNotifications(context.Background(), "buyer-2", "", false, 1, 20)
	if err != nil || total != 1 || len(items) != 1 {
		t.Fatalf("expected 1 notification for buyer, got total=%d err=%v", total, err)
	}
	if items[0].Title != "Tin nhắn mới từ cửa hàng" {
		t.Fatalf("unexpected title: %q", items[0].Title)
	}
	if items[0].Link != "http://gom-men-lam.nexusmart.localhost:3300/?chat=conv-002" {
		t.Fatalf("unexpected buyer chat link: %q", items[0].Link)
	}
}

func TestProcessEvent_ChatMessageCreated_MalformedPayloadRoutesToDLQ(t *testing.T) {
	repo := newMemRepo()
	svc := NewNotificationService(repo, nil, nil, nil)

	env := Envelope{
		EventID:   "evt-chat-bad",
		EventType: "chat.message_created",
		Payload:   []byte(`{"message_id":"","sender_role":"unknown"}`),
	}
	_, err := svc.ProcessEvent(context.Background(), "chat.message_created", env)
	if !errors.Is(err, ErrMalformedPayload) {
		t.Fatalf("expected ErrMalformedPayload, got %v", err)
	}
}
