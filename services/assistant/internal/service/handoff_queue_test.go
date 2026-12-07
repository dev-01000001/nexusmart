package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
)

func TestHandoffTicketQueueLifecycleAndFilters(t *testing.T) {
	ctx := context.Background()
	mem := store.NewMemoryStore()
	now := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)

	svc := New(Deps{
		Config: config.Load(),
		LLM:    llm.NewMockProvider(100, 200),
		Store:  mem,
		Now:    func() time.Time { return now },
	})

	tickets := []store.HandoffTicket{
		{
			ID:                 "11111111-1111-4111-8111-111111111111",
			UserID:             "buyer-1",
			ShopID:             "shop-a",
			ChatConversationID: "chat-1",
			Reason:             "Hỏi bảo hành",
			Summary:            "Khách hỏi chính sách bảo hành",
			Status:             "open",
			CreatedAt:          now.Add(-30 * time.Minute),
		},
		{
			ID:                 "22222222-2222-4222-8222-222222222222",
			UserID:             "buyer-2",
			ShopID:             "shop-a",
			ChatConversationID: "chat-2",
			Reason:             "Hỗ trợ ngoài giờ",
			Summary:            "Khách gửi yêu cầu ngoài giờ làm việc",
			Status:             "queued_offline",
			CreatedAt:          now.Add(-20 * time.Minute),
		},
		{
			ID:                 "33333333-3333-4333-8333-333333333333",
			UserID:             "buyer-3",
			ShopID:             "shop-b",
			ChatConversationID: "chat-3",
			Reason:             "Đổi size sản phẩm",
			Summary:            "Khách muốn đổi sang size L",
			Status:             "connected",
			CreatedAt:          now.Add(-10 * time.Minute),
		},
	}
	for _, tk := range tickets {
		if err := mem.SaveHandoffTicket(ctx, tk); err != nil {
			t.Fatalf("SaveHandoffTicket(%s): %v", tk.ID, err)
		}
	}

	// List all active tickets ordered newest first.
	res, err := svc.ListHandoffTickets(ctx, ListHandoffTicketsFilter{Status: "active", Page: 1, PageSize: 20})
	if err != nil {
		t.Fatalf("ListHandoffTickets(active): %v", err)
	}
	if res.Total != 3 || len(res.Items) != 3 {
		t.Fatalf("want 3 active tickets, got total=%d len=%d", res.Total, len(res.Items))
	}
	if res.Items[0].ID != tickets[2].ID || res.Items[0].TicketCode != "#HT-33333333" {
		t.Fatalf("expected newest ticket first with formatted code, got %+v", res.Items[0])
	}

	// Filter by shop_id + unassigned.
	shopRes, err := svc.ListHandoffTickets(ctx, ListHandoffTicketsFilter{ShopID: "shop-a", AssignedTo: "unassigned"})
	if err != nil {
		t.Fatalf("ListHandoffTickets(shop-a): %v", err)
	}
	if shopRes.Total != 2 {
		t.Fatalf("want 2 unassigned tickets for shop-a, got %d", shopRes.Total)
	}

	// Reject invalid filter status.
	if _, err := svc.ListHandoffTickets(ctx, ListHandoffTicketsFilter{Status: "invalid_state"}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("invalid status filter: want ErrInvalidArgument, got %v", err)
	}

	// CSKH claims ticket -> transitions to in_progress and auto-assigns actorID.
	claimed, err := svc.UpdateHandoffTicket(ctx, "cskh-1", UpdateHandoffTicketRequest{
		TicketID: tickets[1].ID,
		Status:   "in_progress",
	})
	if err != nil {
		t.Fatalf("claim ticket: %v", err)
	}
	if claimed.Status != "in_progress" || claimed.AssignedTo != "cskh-1" || claimed.ClosedAt != nil {
		t.Fatalf("unexpected claimed ticket: %+v", claimed)
	}

	// Active filter should now exclude in_progress (2 left).
	activeAfterClaim, err := svc.ListHandoffTickets(ctx, ListHandoffTicketsFilter{Status: "active"})
	if err != nil || activeAfterClaim.Total != 2 {
		t.Fatalf("after claim want 2 active tickets, got total=%d err=%v", activeAfterClaim.Total, err)
	}

	// Resolve ticket with PII in resolution note -> PII must be redacted and ClosedAt set.
	now = now.Add(5 * time.Minute)
	resolved, err := svc.UpdateHandoffTicket(ctx, "cskh-1", UpdateHandoffTicketRequest{
		TicketID:       tickets[1].ID,
		Status:         "resolved",
		ResolutionNote: "Đã gọi khách qua số 0912345678 và gửi email buyer@example.com xác nhận.",
	})
	if err != nil {
		t.Fatalf("resolve ticket: %v", err)
	}
	if resolved.Status != "resolved" || resolved.ClosedAt == nil {
		t.Fatalf("expected resolved status with ClosedAt, got %+v", resolved)
	}
	if strings.Contains(resolved.ResolutionNote, "0912345678") || strings.Contains(resolved.ResolutionNote, "buyer@example.com") {
		t.Fatalf("expected PII redacted in resolution note, got %q", resolved.ResolutionNote)
	}

	// Reopening a resolved ticket clears ClosedAt.
	reopened, err := svc.UpdateHandoffTicket(ctx, "cskh-2", UpdateHandoffTicketRequest{
		TicketID:   tickets[1].ID,
		Status:     "in_progress",
		AssignedTo: "cskh-2",
	})
	if err != nil {
		t.Fatalf("reopen ticket: %v", err)
	}
	if reopened.Status != "in_progress" || reopened.AssignedTo != "cskh-2" || reopened.ClosedAt != nil {
		t.Fatalf("expected reopened ticket with cleared ClosedAt, got %+v", reopened)
	}

	// Close ticket -> subsequent mutation must fail.
	closed, err := svc.UpdateHandoffTicket(ctx, "cskh-2", UpdateHandoffTicketRequest{
		TicketID: tickets[1].ID,
		Status:   "closed",
	})
	if err != nil || closed.Status != "closed" || closed.ClosedAt == nil {
		t.Fatalf("close ticket: closed=%+v err=%v", closed, err)
	}
	if _, err := svc.UpdateHandoffTicket(ctx, "cskh-2", UpdateHandoffTicketRequest{
		TicketID: tickets[1].ID,
		Status:   "in_progress",
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("mutating closed ticket: want ErrInvalidArgument, got %v", err)
	}

	// Not found ticket returns ErrNotFound.
	if _, err := svc.UpdateHandoffTicket(ctx, "cskh-1", UpdateHandoffTicketRequest{
		TicketID: "99999999-9999-4999-8999-999999999999",
		Status:   "in_progress",
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing ticket: want ErrNotFound, got %v", err)
	}
}
