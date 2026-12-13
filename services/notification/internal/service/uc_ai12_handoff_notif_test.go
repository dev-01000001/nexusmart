package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

type ai12ShopResolver struct {
	ownerByShop     map[string]string
	subdomainByShop map[string]string
}

func (r *ai12ShopResolver) GetUserContact(_ context.Context, _ string) (string, string, error) {
	return "", "", nil
}

func (r *ai12ShopResolver) GetShopOwner(_ context.Context, shopID string) (string, string, error) {
	return r.ownerByShop[shopID], "Shop " + shopID, nil
}

func (r *ai12ShopResolver) ListStaffByCapability(_ context.Context, _ string) ([]string, error) {
	return nil, nil
}

func (r *ai12ShopResolver) GetSiteSubdomain(_ context.Context, shopID string) (string, error) {
	return r.subdomainByShop[shopID], nil
}

func TestUCAI12_HandoffEventsNotifyBuyerStaffAndAreIdempotent(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	resolver := &ai12ShopResolver{
		ownerByShop:     map[string]string{"shop-1": "seller-1"},
		subdomainByShop: map[string]string{"shop-1": "shop1"},
	}
	svc := NewNotificationService(
		repo,
		nil,
		resolver,
		nil,
		WithSiteLinks(resolver, SiteLinkConfig{Scheme: "https", RootDomain: "nexusmart.local"}),
	)

	// 1. assistant.handoff.created -> notifies buyer (storefront chat link) + shop owner.
	createdPayload, _ := json.Marshal(map[string]any{
		"ticket_id":            "11111111-1111-4111-8111-111111111111",
		"ticket_code":          "#HT-11111111",
		"user_id":              "buyer-1",
		"shop_id":              "shop-1",
		"chat_conversation_id": "conv-chat-1",
		"status":               "connected",
		"assigned_to":          "",
		"actor_id":             "buyer-1",
		"occurred_at":          time.Now().UTC().Format(time.RFC3339),
	})
	createdEnv := Envelope{
		EventID:   "evt-handoff-created-1",
		EventType: "assistant.handoff.created",
		Payload:   createdPayload,
	}
	dup, err := svc.ProcessEvent(ctx, "assistant.handoff.created", createdEnv)
	if err != nil || dup {
		t.Fatalf("ProcessEvent(created): dup=%v err=%v", dup, err)
	}
	// Replay same event_id -> idempotent no-op.
	dup2, err := svc.ProcessEvent(ctx, "assistant.handoff.created", createdEnv)
	if err != nil || !dup2 {
		t.Fatalf("ProcessEvent(created replay): want dup=true err=nil, got dup=%v err=%v", dup2, err)
	}

	buyerItems, buyerTotal, _, err := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20)
	if err != nil || buyerTotal != 1 {
		t.Fatalf("buyer notifications after created: total=%d err=%v", buyerTotal, err)
	}
	if !strings.Contains(buyerItems[0].Title, "#HT-11111111") || !strings.Contains(buyerItems[0].Link, "shop1.nexusmart.local") {
		t.Fatalf("unexpected buyer created notification: %+v", buyerItems[0])
	}

	sellerItems, sellerTotal, _, err := svc.ListNotifications(ctx, "seller-1", "", false, 1, 20)
	if err != nil || sellerTotal != 1 {
		t.Fatalf("seller notifications after created: total=%d err=%v", sellerTotal, err)
	}
	if !strings.Contains(sellerItems[0].Link, "/seller/chat?conversation_id=conv-chat-1") {
		t.Fatalf("unexpected seller created notification link: %+v", sellerItems[0])
	}

	// 2. assistant.handoff.assigned -> notifies assigned staff (/admin/support?ticket_id=...) AND buyer.
	assignedPayload, _ := json.Marshal(map[string]any{
		"ticket_id":            "11111111-1111-4111-8111-111111111111",
		"ticket_code":          "#HT-11111111",
		"user_id":              "buyer-1",
		"shop_id":              "shop-1",
		"chat_conversation_id": "conv-chat-1",
		"status":               "in_progress",
		"assigned_to":          "staff-cskh-1",
		"actor_id":             "staff-cskh-1",
		"occurred_at":          time.Now().UTC().Format(time.RFC3339),
	})
	if dup, err := svc.ProcessEvent(ctx, "assistant.handoff.assigned", Envelope{
		EventID:   "evt-handoff-assigned-1",
		EventType: "assistant.handoff.assigned",
		Payload:   assignedPayload,
	}); err != nil || dup {
		t.Fatalf("ProcessEvent(assigned): dup=%v err=%v", dup, err)
	}

	staffItems, staffTotal, _, err := svc.ListNotifications(ctx, "staff-cskh-1", "", false, 1, 20)
	if err != nil || staffTotal != 1 {
		t.Fatalf("staff notifications after assigned: total=%d err=%v", staffTotal, err)
	}
	if !strings.Contains(staffItems[0].Link, "/admin/support?ticket_id=11111111-1111-4111-8111-111111111111") {
		t.Fatalf("unexpected staff assigned notification: %+v", staffItems[0])
	}

	_, buyerTotal2, _, err := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20)
	if err != nil || buyerTotal2 != 2 {
		t.Fatalf("buyer notifications after assigned: want 2, got %d err=%v", buyerTotal2, err)
	}

	// 3. assistant.handoff.closed by another admin -> notifies buyer AND assigned staff.
	closedPayload, _ := json.Marshal(map[string]any{
		"ticket_id":            "11111111-1111-4111-8111-111111111111",
		"ticket_code":          "#HT-11111111",
		"user_id":              "buyer-1",
		"shop_id":              "shop-1",
		"chat_conversation_id": "conv-chat-1",
		"status":               "closed",
		"assigned_to":          "staff-cskh-1",
		"actor_id":             "admin-supervisor",
		"occurred_at":          time.Now().UTC().Format(time.RFC3339),
	})
	if dup, err := svc.ProcessEvent(ctx, "assistant.handoff.closed", Envelope{
		EventID:   "evt-handoff-closed-1",
		EventType: "assistant.handoff.closed",
		Payload:   closedPayload,
	}); err != nil || dup {
		t.Fatalf("ProcessEvent(closed): dup=%v err=%v", dup, err)
	}

	_, buyerTotal3, _, err := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20)
	if err != nil || buyerTotal3 != 3 {
		t.Fatalf("buyer notifications after closed: want 3, got %d err=%v", buyerTotal3, err)
	}
	_, staffTotal2, _, err := svc.ListNotifications(ctx, "staff-cskh-1", "", false, 1, 20)
	if err != nil || staffTotal2 != 2 {
		t.Fatalf("staff notifications after supervisor close: want 2, got %d err=%v", staffTotal2, err)
	}
}

func TestUCAI12_HandoffMalformedPayloadReturnsMalformedError(t *testing.T) {
	ctx := context.Background()
	svc := NewNotificationService(newMemRepo(), nil, nil, nil)

	// Missing ticket_id on created -> ErrMalformedPayload.
	if _, err := svc.ProcessEvent(ctx, "assistant.handoff.created", Envelope{
		EventID:   "evt-bad-1",
		EventType: "assistant.handoff.created",
		Payload:   json.RawMessage(`{"user_id":"buyer-1"}`),
	}); !errors.Is(err, ErrMalformedPayload) {
		t.Fatalf("missing ticket_id: want ErrMalformedPayload, got %v", err)
	}

	// Missing assigned_to on assigned -> ErrMalformedPayload.
	if _, err := svc.ProcessEvent(ctx, "assistant.handoff.assigned", Envelope{
		EventID:   "evt-bad-2",
		EventType: "assistant.handoff.assigned",
		Payload:   json.RawMessage(`{"ticket_id":"t-1","user_id":"buyer-1","assigned_to":""}`),
	}); !errors.Is(err, ErrMalformedPayload) {
		t.Fatalf("missing assigned_to: want ErrMalformedPayload, got %v", err)
	}
}
