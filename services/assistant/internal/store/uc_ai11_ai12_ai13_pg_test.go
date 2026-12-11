package store_test

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/migrations"
)

func TestUCAI11_AI12_AI13_PostgresIntegration(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_ASSISTANT_DB_URL"))
	if dsn == "" {
		t.Skip("TEST_ASSISTANT_DB_URL not set; skipping real Postgres integration test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatalf("migrations.Apply: %v", err)
	}
	pg := store.NewPGStore(pool)

	// 1. AI11: assistant_policy_docs CRUD.
	slug := "pg-test-policy-" + uuid.NewString()[:8]
	saved, created, err := pg.UpsertPolicyDoc(ctx, store.PolicyDoc{
		Slug:         slug,
		Title:        "Chính sách kiểm thử PG",
		BodyMarkdown: "## Mục 1\n\nNội dung kiểm thử.",
		UpdatedBy:    "admin-pg",
	})
	if err != nil || !created || saved.Slug != slug {
		t.Fatalf("UpsertPolicyDoc(create): saved=%+v created=%v err=%v", saved, created, err)
	}
	updated, created2, err := pg.UpsertPolicyDoc(ctx, store.PolicyDoc{
		Slug:         slug,
		Title:        "Chính sách kiểm thử PG v2",
		BodyMarkdown: "## Mục 1\n\nNội dung v2.",
		UpdatedBy:    "admin-pg-2",
	})
	if err != nil || created2 || updated.Title != "Chính sách kiểm thử PG v2" {
		t.Fatalf("UpsertPolicyDoc(update): saved=%+v created=%v err=%v", updated, created2, err)
	}
	if err := pg.DeletePolicyDoc(ctx, slug); err != nil {
		t.Fatalf("DeletePolicyDoc: %v", err)
	}
	if err := pg.DeletePolicyDoc(ctx, slug); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("second DeletePolicyDoc: want ErrNotFound, got %v", err)
	}

	// 2. AI12: transactional outbox on handoff ticket create/assign/close + ProcessPendingOutbox.
	ticketID := uuid.NewString()
	if err := pg.SaveHandoffTicket(ctx, store.HandoffTicket{
		ID:                 ticketID,
		UserID:             "buyer-pg-1",
		ShopID:             "shop-pg-1",
		ChatConversationID: "chat-pg-1",
		Reason:             "Hỗ trợ đơn hàng",
		Summary:            "Tóm tắt",
		Status:             "connected",
	}); err != nil {
		t.Fatalf("SaveHandoffTicket: %v", err)
	}
	if _, err := pg.UpdateHandoffTicket(ctx, store.UpdateHandoffTicketInput{
		ID:               ticketID,
		Status:           "in_progress",
		AssignedTo:       "staff-pg-1",
		HasAssignedTo:    true,
		ActorID:          "staff-pg-1",
		AutoClaimActorID: "staff-pg-1",
	}); err != nil {
		t.Fatalf("UpdateHandoffTicket(assign): %v", err)
	}
	if _, err := pg.UpdateHandoffTicket(ctx, store.UpdateHandoffTicketInput{
		ID:               ticketID,
		Status:           "closed",
		ActorID:          "staff-pg-1",
		AutoClaimActorID: "staff-pg-1",
	}); err != nil {
		t.Fatalf("UpdateHandoffTicket(close): %v", err)
	}

	var gotTypes []string
	_, err = pg.ProcessPendingOutbox(ctx, 100, store.OutboxProcessOptions{}, func(_ context.Context, ev store.OutboxEvent) error {
		if ev.AggregateID == ticketID {
			gotTypes = append(gotTypes, ev.EventType)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("ProcessPendingOutbox: %v", err)
	}
	wantTypes := []string{store.EventHandoffCreated, store.EventHandoffAssigned, store.EventHandoffClosed}
	if len(gotTypes) != len(wantTypes) || gotTypes[0] != wantTypes[0] || gotTypes[1] != wantTypes[1] || gotTypes[2] != wantTypes[2] {
		t.Fatalf("PG outbox event order for %s = %v, want %v", ticketID, gotTypes, wantTypes)
	}

	// 3. AI13: assistant_feedback prompt_version & model + GetFeedbackQualityStats.
	pv := "prompt_pg_" + uuid.NewString()[:6]
	now := time.Now().UTC()
	for _, helpful := range []bool{true, true, false} {
		if err := pg.SaveFeedback(ctx, store.Feedback{
			ConversationID: "conv-" + pv,
			UserID:         "buyer-pg-1",
			Helpful:        helpful,
			PromptVersion:  pv,
			Model:          "mock-pg",
			CreatedAt:      now,
		}); err != nil {
			t.Fatalf("SaveFeedback: %v", err)
		}
	}
	buckets, err := pg.GetFeedbackQualityStats(ctx, now.Add(-time.Minute), now.Add(time.Minute))
	if err != nil {
		t.Fatalf("GetFeedbackQualityStats: %v", err)
	}
	found := false
	for _, b := range buckets {
		if b.PromptVersion == pv && b.Model == "mock-pg" {
			found = true
			if b.TotalFeedback != 3 || b.HelpfulCount != 2 || b.UnhelpfulCount != 1 {
				t.Fatalf("unexpected PG feedback bucket: %+v", b)
			}
		}
	}
	if !found {
		t.Fatalf("expected bucket for %s/mock-pg, got %+v", pv, buckets)
	}
}
