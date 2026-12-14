package store_test

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/migrations"
)

func runRV1412A1StoreSuite(t *testing.T, st store.Store) {
	t.Helper()
	ctx := context.Background()
	shopID := "shop-rv1412-" + uuid.NewString()[:8]
	now := time.Now().UTC().Truncate(time.Second)

	realConvID := uuid.NewString()
	previewConvID := uuid.NewString()
	techErrConvID := uuid.NewString()
	guardBlockedConvID := uuid.NewString()

	for _, c := range []store.Conversation{
		{ID: realConvID, UserID: "buyer-1", ShopID: shopID, IsPreview: false, CreatedAt: now.Add(-10 * time.Minute), UpdatedAt: now.Add(-10 * time.Minute)},
		{ID: previewConvID, UserID: "seller-1", ShopID: shopID, IsPreview: true, CreatedAt: now.Add(-9 * time.Minute), UpdatedAt: now.Add(-9 * time.Minute)},
		{ID: techErrConvID, UserID: "buyer-2", ShopID: shopID, IsPreview: false, CreatedAt: now.Add(-8 * time.Minute), UpdatedAt: now.Add(-8 * time.Minute)},
		{ID: guardBlockedConvID, UserID: "buyer-3", ShopID: shopID, IsPreview: false, CreatedAt: now.Add(-7 * time.Minute), UpdatedAt: now.Add(-7 * time.Minute)},
	} {
		if _, err := st.EnsureConversation(ctx, c); err != nil {
			t.Fatalf("EnsureConversation(%s): %v", c.ID, err)
		}
	}

	previewMsgID := uuid.NewString()
	realMsgID := uuid.NewString()
	if err := st.SaveMessage(ctx, store.Message{ID: previewMsgID, ConversationID: previewConvID, Role: "assistant", Content: "Chạy thử", CreatedAt: now.Add(-9 * time.Minute)}); err != nil {
		t.Fatalf("SaveMessage preview: %v", err)
	}
	if err := st.SaveMessage(ctx, store.Message{ID: realMsgID, ConversationID: realConvID, Role: "assistant", Content: "Thật", CreatedAt: now.Add(-10 * time.Minute)}); err != nil {
		t.Fatalf("SaveMessage real: %v", err)
	}

	// R4-ai-05: Feedback attached to preview conversation (by conversation_id OR message_id) must be excluded from GetFeedbackQualityStats.
	if err := st.SaveFeedback(ctx, store.Feedback{
		ConversationID: previewConvID,
		MessageID:      previewMsgID,
		UserID:         "seller-1",
		Helpful:        false,
		PromptVersion:  "pv-rv1412-" + shopID,
		Model:          "mock",
		CreatedAt:      now.Add(-5 * time.Minute),
	}); err != nil {
		t.Fatalf("SaveFeedback preview conv: %v", err)
	}
	if err := st.SaveFeedback(ctx, store.Feedback{
		ConversationID: "",
		MessageID:      previewMsgID,
		UserID:         "seller-1",
		Helpful:        false,
		PromptVersion:  "pv-rv1412-" + shopID,
		Model:          "mock",
		CreatedAt:      now.Add(-4 * time.Minute),
	}); err != nil {
		t.Fatalf("SaveFeedback preview msg-only: %v", err)
	}
	if err := st.SaveFeedback(ctx, store.Feedback{
		ConversationID: realConvID,
		MessageID:      realMsgID,
		UserID:         "buyer-1",
		Helpful:        true,
		PromptVersion:  "pv-rv1412-" + shopID,
		Model:          "mock",
		CreatedAt:      now.Add(-3 * time.Minute),
	}); err != nil {
		t.Fatalf("SaveFeedback real: %v", err)
	}

	buckets, err := st.GetFeedbackQualityStats(ctx, now.Add(-time.Hour), now.Add(time.Hour))
	if err != nil {
		t.Fatalf("GetFeedbackQualityStats: %v", err)
	}
	pvKey := "pv-rv1412-" + shopID
	var matched *store.FeedbackQualityBucket
	for i := range buckets {
		if buckets[i].PromptVersion == pvKey {
			matched = &buckets[i]
			break
		}
	}
	if matched == nil || matched.TotalFeedback != 1 || matched.HelpfulCount != 1 || matched.UnhelpfulCount != 0 {
		t.Fatalf("R4-ai-05 GetFeedbackQualityStats included preview feedback: got %+v, want Total=1 Helpful=1 Unhelpful=0", matched)
	}

	// Usage logs:
	// 1. Preview chat usage (real cost 3000 VND, blocked_reason="instruction_override") -> excluded from requests & blocked, keeps cost.
	// 2. Technical LLM errors on non-preview conversations -> excluded from blocked.
	// 3. Real guardrail block on non-preview conversation -> counted in blocked.
	usageLogs := []store.UsageLog{
		{ShopID: shopID, ConversationID: previewConvID, Endpoint: "chat", Model: "claude", CostVND: 3000, BlockedReason: "instruction_override", CreatedAt: now.Add(-6 * time.Minute)},
		{ShopID: shopID, ConversationID: techErrConvID, Endpoint: "chat", Model: "claude", CostVND: 1000, BlockedReason: "llm_error", CreatedAt: now.Add(-5 * time.Minute)},
		{ShopID: shopID, ConversationID: techErrConvID, Endpoint: "chat", Model: "keyword-fallback", CostVND: 0, BlockedReason: "llm_error_keyword_fallback", CreatedAt: now.Add(-4 * time.Minute)},
		{ShopID: shopID, ConversationID: "", Endpoint: "describe_product", Model: "claude", CostVND: 500, BlockedReason: "invalid_response", CreatedAt: now.Add(-3 * time.Minute)},
		{ShopID: shopID, ConversationID: guardBlockedConvID, Endpoint: "chat", Model: "guardrail", CostVND: 0, BlockedReason: "prompt_injection", CreatedAt: now.Add(-2 * time.Minute)},
	}
	for i, ul := range usageLogs {
		if err := st.SaveUsageLog(ctx, ul); err != nil {
			t.Fatalf("SaveUsageLog[%d]: %v", i, err)
		}
	}

	// R4-ai-06: ListShopConversations stats.Blocked and per-conversation Blocked.
	items, total, stats, err := st.ListShopConversations(ctx, store.ListShopConversationsFilter{
		ShopID: shopID, Since: now.Add(-time.Hour), Page: 1, PageSize: 20,
	})
	if err != nil {
		t.Fatalf("ListShopConversations: %v", err)
	}
	if total != 3 || stats.Blocked != 1 {
		t.Fatalf("R4-ai-06 ListShopConversations: total=%d stats.Blocked=%d, want total=3 stats.Blocked=1", total, stats.Blocked)
	}
	for _, it := range items {
		if it.ID == techErrConvID && it.Blocked {
			t.Fatalf("R4-ai-06 technical error conversation marked Blocked=true: %+v", it)
		}
		if it.ID == guardBlockedConvID && !it.Blocked {
			t.Fatalf("R4-ai-06 guardrail blocked conversation marked Blocked=false: %+v", it)
		}
	}

	// Filter=blocked must return ONLY guardBlockedConvID.
	blItems, blTotal, _, err := st.ListShopConversations(ctx, store.ListShopConversationsFilter{
		ShopID: shopID, Filter: "blocked", Since: now.Add(-time.Hour), Page: 1, PageSize: 20,
	})
	if err != nil || blTotal != 1 || len(blItems) != 1 || blItems[0].ID != guardBlockedConvID {
		t.Fatalf("R4-ai-06 filter=blocked: total=%d items=%+v err=%v", blTotal, blItems, err)
	}

	// GetShopConversationDetail for techErrConvID must report Blocked=false.
	_, sumDet, _, _, err := st.GetShopConversationDetail(ctx, techErrConvID)
	if err != nil || sumDet == nil || sumDet.Blocked {
		t.Fatalf("R4-ai-06 GetShopConversationDetail(techErrConvID): sum=%+v err=%v, want Blocked=false", sumDet, err)
	}

	// R4-ai-05 & R4-ai-06: AdminListShopAssistantUsage must exclude preview from requests/blocked
	// and exclude technical errors from blocked, while preserving total CostVND (4500).
	adminRows, _, err := st.AdminListShopAssistantUsage(ctx, store.AdminShopUsageFilter{
		Since: now.Add(-time.Hour), TodayStart: now.Add(-time.Hour), Page: 1, PageSize: 100,
	})
	if err != nil {
		t.Fatalf("AdminListShopAssistantUsage: %v", err)
	}
	var shopRow *store.ShopAssistantUsageRow
	for i := range adminRows {
		if adminRows[i].ShopID == shopID {
			shopRow = &adminRows[i]
			break
		}
	}
	if shopRow == nil {
		t.Fatalf("expected shop %s in AdminListShopAssistantUsage", shopID)
	}
	if shopRow.Requests != 4 || shopRow.Blocked != 1 || shopRow.CostVND != 4500 || shopRow.TodayCostVND != 4500 {
		t.Fatalf("R4-ai-05/06 AdminListShopAssistantUsage got %+v, want Requests=4 Blocked=1 CostVND=4500 TodayCostVND=4500", shopRow)
	}
}

func TestRV1412_A1_Store_Memory(t *testing.T) {
	t.Parallel()
	runRV1412A1StoreSuite(t, store.NewMemoryStore())
}

func TestRV1412_A1_Store_Postgres(t *testing.T) {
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
	runRV1412A1StoreSuite(t, store.NewPGStore(pool))
}

func runRV1412A1S3FeedbackQualityStatsSuite(t *testing.T, st store.Store) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	pvKey := "pv-s3-01-" + uuid.NewString()[:8]
	shopID := "shop-s3-01-" + uuid.NewString()[:8]

	realConvID := uuid.NewString()
	previewConvID := uuid.NewString()
	fakeConvID := "00000000-0000-0000-0000-" + uuid.NewString()[:12]

	for _, c := range []store.Conversation{
		{ID: realConvID, UserID: "buyer-s3", ShopID: shopID, IsPreview: false, CreatedAt: now.Add(-10 * time.Minute), UpdatedAt: now.Add(-10 * time.Minute)},
		{ID: previewConvID, UserID: "seller-s3", ShopID: shopID, IsPreview: true, CreatedAt: now.Add(-9 * time.Minute), UpdatedAt: now.Add(-9 * time.Minute)},
	} {
		if _, err := st.EnsureConversation(ctx, c); err != nil {
			t.Fatalf("EnsureConversation(%s): %v", c.ID, err)
		}
	}

	realMsgID := uuid.NewString()
	previewMsgID := uuid.NewString()
	if err := st.SaveMessage(ctx, store.Message{ID: realMsgID, ConversationID: realConvID, Role: "assistant", Content: "Câu trả lời thật", CreatedAt: now.Add(-10 * time.Minute)}); err != nil {
		t.Fatalf("SaveMessage real: %v", err)
	}
	if err := st.SaveMessage(ctx, store.Message{ID: previewMsgID, ConversationID: previewConvID, Role: "assistant", Content: "Câu trả lời preview", CreatedAt: now.Add(-9 * time.Minute)}); err != nil {
		t.Fatalf("SaveMessage preview: %v", err)
	}

	// 1. S3-01 exploit: non-existent conversation_id + preview message_id -> MUST be excluded.
	// 2. S3-01 exploit: real non-preview conversation_id + preview message_id -> MUST be excluded.
	// 3. Preview conversation_id + real message_id -> MUST be excluded.
	// 4. Empty conversation_id + preview message_id -> MUST be excluded.
	// 5. Real conversation_id + real message_id -> MUST be counted (the only row counted).
	rows := []store.Feedback{
		{ConversationID: fakeConvID, MessageID: previewMsgID, UserID: "seller-s3", Helpful: false, PromptVersion: pvKey, Model: "mock", CreatedAt: now.Add(-5 * time.Minute)},
		{ConversationID: realConvID, MessageID: previewMsgID, UserID: "seller-s3", Helpful: false, PromptVersion: pvKey, Model: "mock", CreatedAt: now.Add(-4 * time.Minute)},
		{ConversationID: previewConvID, MessageID: realMsgID, UserID: "seller-s3", Helpful: false, PromptVersion: pvKey, Model: "mock", CreatedAt: now.Add(-3 * time.Minute)},
		{ConversationID: "", MessageID: previewMsgID, UserID: "seller-s3", Helpful: false, PromptVersion: pvKey, Model: "mock", CreatedAt: now.Add(-2 * time.Minute)},
		{ConversationID: realConvID, MessageID: realMsgID, UserID: "buyer-s3", Helpful: true, PromptVersion: pvKey, Model: "mock", CreatedAt: now.Add(-1 * time.Minute)},
	}
	for i, fb := range rows {
		if err := st.SaveFeedback(ctx, fb); err != nil {
			t.Fatalf("SaveFeedback[%d]: %v", i, err)
		}
	}

	buckets, err := st.GetFeedbackQualityStats(ctx, now.Add(-time.Hour), now.Add(time.Hour))
	if err != nil {
		t.Fatalf("GetFeedbackQualityStats: %v", err)
	}
	var matched *store.FeedbackQualityBucket
	for i := range buckets {
		if buckets[i].PromptVersion == pvKey {
			matched = &buckets[i]
			break
		}
	}
	if matched == nil || matched.TotalFeedback != 1 || matched.HelpfulCount != 1 || matched.UnhelpfulCount != 0 {
		t.Fatalf("S3-01 GetFeedbackQualityStats leaked preview message_id feedback: got %+v, want Total=1 Helpful=1 Unhelpful=0", matched)
	}
}

func TestRV1412_A1_S3_01_GetFeedbackQualityStatsExcludesPreviewByMessageID_Memory(t *testing.T) {
	t.Parallel()
	runRV1412A1S3FeedbackQualityStatsSuite(t, store.NewMemoryStore())
}

func TestRV1412_A1_S3_01_GetFeedbackQualityStatsExcludesPreviewByMessageID_Postgres(t *testing.T) {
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
	runRV1412A1S3FeedbackQualityStatsSuite(t, store.NewPGStore(pool))
}
