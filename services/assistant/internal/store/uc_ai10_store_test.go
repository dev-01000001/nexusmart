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

func runUCAI10StoreContractTests(t *testing.T, st store.Store) {
	t.Helper()
	ctx := context.Background()
	shopA := "shop-a-" + uuid.NewString()[:8]
	shopB := "shop-b-" + uuid.NewString()[:8]

	// 1. Default settings for an unseen shop MUST have suggest_reply_enabled = true.
	def, err := st.GetShopAssistantSettings(ctx, shopA)
	if err != nil {
		t.Fatalf("GetShopAssistantSettings default: %v", err)
	}
	if def.ShopID != shopA || !def.SuggestReplyEnabled {
		t.Fatalf("expected default suggest_reply_enabled=true for %s, got %+v", shopA, def)
	}

	// 2. Disabling shopA leaves shopB unaffected (default ON).
	updated, err := st.UpsertShopAssistantSettings(ctx, store.ShopAssistantSettings{
		ShopID:              shopA,
		SuggestReplyEnabled: false,
	})
	if err != nil {
		t.Fatalf("UpsertShopAssistantSettings(false): %v", err)
	}
	if updated.SuggestReplyEnabled || updated.UpdatedAt.IsZero() {
		t.Fatalf("expected suggest_reply_enabled=false with updated_at, got %+v", updated)
	}
	gotA, err := st.GetShopAssistantSettings(ctx, shopA)
	if err != nil || gotA.SuggestReplyEnabled {
		t.Fatalf("shopA should stay disabled, got %+v err=%v", gotA, err)
	}
	gotB, err := st.GetShopAssistantSettings(ctx, shopB)
	if err != nil || !gotB.SuggestReplyEnabled {
		t.Fatalf("shopB should remain enabled by default, got %+v err=%v", gotB, err)
	}

	// Re-enabling shopA works.
	reEnabled, err := st.UpsertShopAssistantSettings(ctx, store.ShopAssistantSettings{
		ShopID:              shopA,
		SuggestReplyEnabled: true,
	})
	if err != nil || !reEnabled.SuggestReplyEnabled {
		t.Fatalf("re-enable shopA failed: %+v err=%v", reEnabled, err)
	}

	// 3. Save reply suggestions & test idempotency, ownership isolation, and stats.
	now := time.Now().UTC().Truncate(time.Second)
	id1 := uuid.NewString()
	id2 := uuid.NewString()
	id3 := uuid.NewString()
	id4 := uuid.NewString()
	oldID := uuid.NewString()

	for _, rec := range []store.ReplySuggestionRecord{
		{ID: id1, ShopID: shopA, UserID: "seller-a", ConversationID: "c1", SuggestionCount: 3, CreatedAt: now},
		{ID: id2, ShopID: shopA, UserID: "seller-a", ConversationID: "c2", SuggestionCount: 2, CreatedAt: now},
		{ID: id3, ShopID: shopA, UserID: "seller-a", ConversationID: "c3", SuggestionCount: 3, CreatedAt: now},
		{ID: id4, ShopID: shopA, UserID: "seller-a", ConversationID: "c4", SuggestionCount: 1, CreatedAt: now},
		{ID: oldID, ShopID: shopA, UserID: "seller-a", ConversationID: "c0", SuggestionCount: 2, CreatedAt: now.Add(-45 * 24 * time.Hour)},
	} {
		if err := st.SaveReplySuggestion(ctx, rec); err != nil {
			t.Fatalf("SaveReplySuggestion(%s): %v", rec.ID, err)
		}
	}

	// Cross-shop seller cannot record feedback on shopA's suggestion.
	if _, _, err := st.RecordReplySuggestionOutcome(ctx, id1, shopB, "accepted", "s1", now); !errors.Is(err, store.ErrReplySuggestionOwnershipMismatch) {
		t.Fatalf("cross-shop feedback: want ErrReplySuggestionOwnershipMismatch, got %v", err)
	}

	// Missing suggestion returns ErrNotFound.
	if _, _, err := st.RecordReplySuggestionOutcome(ctx, uuid.NewString(), shopA, "accepted", "s1", now); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("missing suggestion feedback: want ErrNotFound, got %v", err)
	}

	// First record succeeds with alreadyRecorded=false.
	rec1, already, err := st.RecordReplySuggestionOutcome(ctx, id1, shopA, "accepted", "s1", now)
	if err != nil || already || rec1.Outcome != "accepted" || rec1.SelectedOptionID != "s1" || rec1.DecidedAt == nil {
		t.Fatalf("first feedback id1: rec=%+v already=%v err=%v", rec1, already, err)
	}

	// Repeat call on same suggestion_id is idempotent (alreadyRecorded=true, preserves original outcome).
	rec1Dup, alreadyDup, err := st.RecordReplySuggestionOutcome(ctx, id1, shopA, "dismissed", "s2", now.Add(time.Minute))
	if err != nil || !alreadyDup || rec1Dup.Outcome != "accepted" || rec1Dup.SelectedOptionID != "s1" {
		t.Fatalf("duplicate feedback id1: rec=%+v already=%v err=%v", rec1Dup, alreadyDup, err)
	}

	if _, already, err := st.RecordReplySuggestionOutcome(ctx, id2, shopA, "edited", "s2", now); err != nil || already {
		t.Fatalf("feedback id2(edited): already=%v err=%v", already, err)
	}
	if _, already, err := st.RecordReplySuggestionOutcome(ctx, id3, shopA, "dismissed", "", now); err != nil || already {
		t.Fatalf("feedback id3(dismissed): already=%v err=%v", already, err)
	}

	// Stats over last 30 days: 4 total (id1=accepted, id2=edited, id3=dismissed, id4=pending) -> adoption = 2/4 = 50.0%.
	since30 := now.Add(-30 * 24 * time.Hour)
	stats30, err := st.GetReplySuggestionStats(ctx, shopA, &since30)
	if err != nil {
		t.Fatalf("GetReplySuggestionStats(30d): %v", err)
	}
	if stats30.TotalSuggestions != 4 || stats30.AcceptedCount != 1 || stats30.EditedCount != 1 || stats30.DismissedCount != 1 || stats30.AdoptionRatePct != 50.0 {
		t.Fatalf("unexpected 30d stats: %+v", stats30)
	}

	// All-time stats include oldID: 5 total -> adoption = 2/5 = 40.0%.
	statsAll, err := st.GetReplySuggestionStats(ctx, shopA, nil)
	if err != nil {
		t.Fatalf("GetReplySuggestionStats(all): %v", err)
	}
	if statsAll.TotalSuggestions != 5 || statsAll.AdoptionRatePct != 40.0 {
		t.Fatalf("unexpected all-time stats: %+v", statsAll)
	}

	// ShopB stats remain strictly isolated (all zeros).
	statsB, err := st.GetReplySuggestionStats(ctx, shopB, nil)
	if err != nil {
		t.Fatalf("GetReplySuggestionStats(shopB): %v", err)
	}
	if statsB.TotalSuggestions != 0 || statsB.AdoptionRatePct != 0 {
		t.Fatalf("expected isolated zero stats for shopB, got %+v", statsB)
	}
}

func TestMemoryStore_UCAI10SettingsAndSuggestionTracking(t *testing.T) {
	runUCAI10StoreContractTests(t, store.NewMemoryStore())
}

func TestPostgres_UCAI10SettingsAndSuggestionTracking(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_ASSISTANT_DB_URL"))
	if dsn == "" {
		t.Skip("TEST_ASSISTANT_DB_URL not set; skipping real Postgres UC-AI10 test")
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
	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatalf("second migrations.Apply (idempotent): %v", err)
	}

	runUCAI10StoreContractTests(t, store.NewPGStore(pool))
}
