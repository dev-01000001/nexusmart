package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type ai12FakeToolExecutor struct {
	chatConvID string
}

func (f *ai12FakeToolExecutor) AllowedTools(_ tools.CallContext) []llm.ToolDefinition { return nil }

func (f *ai12FakeToolExecutor) Execute(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
	if name == "handoff_to_agent" {
		return tools.Result{
			Name: name,
			OK:   true,
			Data: map[string]any{
				"chat_conversation_id": f.chatConvID,
				"status":               "connected",
			},
		}
	}
	return tools.Result{Name: name, OK: false}
}

func TestUCAI12_GetSupportTicketAndOutboxWakeLifecycle(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemoryStore()
	wakeCh := make(chan struct{}, 4)

	svc := New(Deps{
		Config:       config.Load(),
		LLM:          llm.NewMockProvider(100, 200),
		Guardrail:    guardrail.New(),
		Tools:        &ai12FakeToolExecutor{chatConvID: "chat-conv-777"},
		Store:        st,
		OutboxWakeCh: wakeCh,
		Now:          func() time.Time { return time.Date(2026, 12, 11, 3, 0, 0, 0, time.UTC) }, // 10:00 ICT (in business hours)
	})

	// Invalid UUID rejected; unknown UUID returns ErrNotFound.
	if _, err := svc.GetSupportTicket(ctx, "not-a-uuid"); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("invalid UUID: want ErrInvalidArgument, got %v", err)
	}
	if _, err := svc.GetSupportTicket(ctx, uuid.NewString()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing UUID: want ErrNotFound, got %v", err)
	}

	// Create ticket via Handoff -> enqueues assistant.handoff.created + wakes outbox.
	cc := tools.CallContext{
		UserID:    "buyer-42",
		UserRole:  "buyer",
		ShopID:    "shop-99",
		RawBearer: "Bearer buyer-jwt",
	}
	created, err := svc.Handoff(ctx, cc, HandoffRequest{
		ShopID: "shop-99",
		Reason: "Hỏi đổi địa chỉ giao hàng",
	})
	if err != nil {
		t.Fatalf("Handoff: %v", err)
	}
	if len(wakeCh) != 1 {
		t.Fatalf("expected 1 outbox wake after Handoff, got %d", len(wakeCh))
	}
	<-wakeCh

	// GetSupportTicket returns created ticket with chat_conversation_id.
	got, err := svc.GetSupportTicket(ctx, created.TicketID)
	if err != nil {
		t.Fatalf("GetSupportTicket: %v", err)
	}
	if got.ID != created.TicketID || got.ChatConversationID != "chat-conv-777" || got.Status != "connected" || got.AssignedTo != "" {
		t.Fatalf("unexpected GetSupportTicket result: %+v", got)
	}

	// Claim ticket -> enqueues assistant.handoff.assigned.
	updated, err := svc.UpdateHandoffTicket(ctx, "staff-cskh-9", UpdateHandoffTicketRequest{
		TicketID: created.TicketID,
		Status:   "in_progress",
	})
	if err != nil {
		t.Fatalf("UpdateHandoffTicket(claim): %v", err)
	}
	if updated.AssignedTo != "staff-cskh-9" || updated.Status != "in_progress" {
		t.Fatalf("unexpected claimed ticket: %+v", updated)
	}
	if len(wakeCh) != 1 {
		t.Fatalf("expected outbox wake after claim")
	}
	<-wakeCh

	// Updating only resolution_note without changing assignee/status must NOT enqueue extra events.
	if _, err := svc.UpdateHandoffTicket(ctx, "staff-cskh-9", UpdateHandoffTicketRequest{
		TicketID:       created.TicketID,
		ResolutionNote: "Đang kiểm tra kho vận",
	}); err != nil {
		t.Fatalf("UpdateHandoffTicket(note only): %v", err)
	}

	// Resolve ticket -> enqueues assistant.handoff.closed.
	if _, err := svc.UpdateHandoffTicket(ctx, "staff-cskh-9", UpdateHandoffTicketRequest{
		TicketID: created.TicketID,
		Status:   "resolved",
	}); err != nil {
		t.Fatalf("UpdateHandoffTicket(resolve): %v", err)
	}

	pending := st.PendingOutboxEvents()
	wantTypes := []string{store.EventHandoffCreated, store.EventHandoffAssigned, store.EventHandoffClosed}
	if len(pending) != len(wantTypes) {
		t.Fatalf("pending outbox count = %d, want %d (%+v)", len(pending), len(wantTypes), pending)
	}
	for i, want := range wantTypes {
		if pending[i].EventType != want {
			t.Fatalf("outbox[%d].EventType = %q, want %q", i, pending[i].EventType, want)
		}
		if pending[i].AggregateID != created.TicketID {
			t.Fatalf("outbox[%d].AggregateID = %q, want %q", i, pending[i].AggregateID, created.TicketID)
		}
	}
}
