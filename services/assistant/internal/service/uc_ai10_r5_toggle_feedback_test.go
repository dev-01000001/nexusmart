package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/quota"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func TestUCAI10_R5_ShopToggleAndSuggestionFeedbackAdoption(t *testing.T) {
	ctx := context.Background()
	memStore := store.NewMemoryStore()
	polRet, err := policy.NewRAG("", "mock")
	if err != nil {
		t.Fatalf("NewRAG: %v", err)
	}
	reg := prometheus.NewRegistry()
	metrics := NewMetrics(reg)
	qm := quota.NewMemoryManager(quota.Config{
		DailyUserTokenLimit: 50000,
		DailyCostLimitVND:   500000,
	})
	nowTime := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)

	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guardrail.New(),
		Policies:  polRet,
		Quota:     qm,
		Store:     memStore,
		Metrics:   metrics,
		Now:       func() time.Time { return nowTime },
	})

	sellerA := tools.CallContext{
		UserID:       "seller-a",
		UserRole:     "seller",
		SellerShopID: "shop-a",
		RawBearer:    "Bearer jwt-a",
	}
	sellerB := tools.CallContext{
		UserID:       "seller-b",
		UserRole:     "seller",
		SellerShopID: "shop-b",
		RawBearer:    "Bearer jwt-b",
	}
	buyerCC := tools.CallContext{
		UserID:    "buyer-1",
		UserRole:  "buyer",
		RawBearer: "Bearer jwt-buyer",
	}

	// 1. RBAC: buyer & unauthenticated cannot read/write settings, feedback, or stats.
	if _, err := svc.GetShopSettings(ctx, tools.CallContext{}); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("unauth GetShopSettings: want ErrUnauthorized, got %v", err)
	}
	if _, err := svc.GetShopSettings(ctx, buyerCC); !errors.Is(err, ErrForbidden) {
		t.Fatalf("buyer GetShopSettings: want ErrForbidden, got %v", err)
	}
	if _, err := svc.UpdateShopSettings(ctx, buyerCC, false); !errors.Is(err, ErrForbidden) {
		t.Fatalf("buyer UpdateShopSettings: want ErrForbidden, got %v", err)
	}
	if _, err := svc.GetReplySuggestionStats(ctx, buyerCC, 30); !errors.Is(err, ErrForbidden) {
		t.Fatalf("buyer GetReplySuggestionStats: want ErrForbidden, got %v", err)
	}

	// 2. Default toggle is ON for shop-a.
	defSettings, err := svc.GetShopSettings(ctx, sellerA)
	if err != nil {
		t.Fatalf("GetShopSettings default: %v", err)
	}
	if defSettings.ShopID != "shop-a" || !defSettings.SuggestReplyEnabled {
		t.Fatalf("expected default enabled=true for shop-a, got %+v", defSettings)
	}

	// 3. Disable for shop-a -> SuggestReply returns ErrFailedPrecondition with glossary text and does NOT consume quota.
	disabled, err := svc.UpdateShopSettings(ctx, sellerA, false)
	if err != nil || disabled.SuggestReplyEnabled || disabled.ShopID != "shop-a" {
		t.Fatalf("UpdateShopSettings(false): res=%+v err=%v", disabled, err)
	}
	_, err = svc.SuggestReply(ctx, sellerA, SuggestReplyRequest{
		ConversationID:  "conv-disabled",
		CustomerMessage: "Áo này còn hàng không?",
	})
	if !errors.Is(err, ErrFailedPrecondition) {
		t.Fatalf("SuggestReply when disabled: want ErrFailedPrecondition, got %v", err)
	}
	if !strings.Contains(err.Error(), "cửa hàng") || !strings.Contains(err.Error(), "Kênh Người Bán") {
		t.Fatalf("expected glossary-compliant Vietnamese error message, got %q", err.Error())
	}
	// Verify quota was NOT consumed when feature is disabled.
	qDec, err := qm.CheckAndReserveTokens(ctx, "user:seller-a", 50000)
	if err != nil || !qDec.Allowed {
		t.Fatalf("SuggestReply while disabled should not consume token quota: dec=%+v err=%v", qDec, err)
	}
	_ = qm.RecordActualTokens(ctx, "user:seller-a", -50000)

	// Shop-b stays enabled by default even while shop-a is disabled.
	resB, err := svc.SuggestReply(ctx, sellerB, SuggestReplyRequest{
		ConversationID:  "conv-b1",
		CustomerMessage: "Chính sách đổi trả thế nào?",
	})
	if err != nil || uuid.Validate(resB.SuggestionID) != nil {
		t.Fatalf("shop-b SuggestReply should stay enabled with valid UUID suggestion_id, got res=%+v err=%v", resB, err)
	}

	// 4. Re-enable shop-a and generate 4 suggestion batches.
	if _, err := svc.UpdateShopSettings(ctx, sellerA, true); err != nil {
		t.Fatalf("UpdateShopSettings(true): %v", err)
	}
	var idsA []string
	for i := 0; i < 4; i++ {
		res, sErr := svc.SuggestReply(ctx, sellerA, SuggestReplyRequest{
			ConversationID:  "conv-a",
			CustomerMessage: "Chính sách đổi trả thế nào?",
		})
		if sErr != nil {
			t.Fatalf("shop-a SuggestReply #%d: %v", i+1, sErr)
		}
		if uuid.Validate(res.SuggestionID) != nil {
			t.Fatalf("expected valid UUID suggestion_id, got %q", res.SuggestionID)
		}
		idsA = append(idsA, res.SuggestionID)
	}

	// 5. Validation & cross-shop isolation on RecordReplySuggestionFeedback.
	if _, err := svc.RecordReplySuggestionFeedback(ctx, sellerA, ReplySuggestionFeedbackRequest{
		SuggestionID: "not-a-uuid",
		Outcome:      "accepted",
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("invalid UUID: want ErrInvalidArgument, got %v", err)
	}
	if _, err := svc.RecordReplySuggestionFeedback(ctx, sellerA, ReplySuggestionFeedbackRequest{
		SuggestionID: idsA[0],
		Outcome:      "bogus",
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("invalid outcome: want ErrInvalidArgument, got %v", err)
	}
	if _, err := svc.RecordReplySuggestionFeedback(ctx, sellerA, ReplySuggestionFeedbackRequest{
		SuggestionID: uuid.NewString(),
		Outcome:      "accepted",
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown suggestion_id: want ErrNotFound, got %v", err)
	}
	if _, err := svc.RecordReplySuggestionFeedback(ctx, sellerB, ReplySuggestionFeedbackRequest{
		SuggestionID: idsA[0],
		Outcome:      "accepted",
	}); !errors.Is(err, ErrForbidden) || err.Error() != "Tài khoản này không có quyền ghi nhận phản hồi cho gợi ý của cửa hàng khác." {
		t.Fatalf("cross-shop sellerB on shopA suggestion: want ErrForbidden with A-6 wording, got %v", err)
	}

	// 6. Idempotent recording + Prometheus counter increments strictly ONCE per suggestion.
	fb1, err := svc.RecordReplySuggestionFeedback(ctx, sellerA, ReplySuggestionFeedbackRequest{
		SuggestionID:     idsA[0],
		Outcome:          "accepted",
		SelectedOptionID: "s1",
	})
	if err != nil || !fb1.OK || fb1.AlreadyRecorded || fb1.Outcome != "accepted" {
		t.Fatalf("first feedback accepted: res=%+v err=%v", fb1, err)
	}
	// Duplicate call (even with a different outcome) returns AlreadyRecorded=true, preserves "accepted", and does NOT double-count.
	fb1Dup, err := svc.RecordReplySuggestionFeedback(ctx, sellerA, ReplySuggestionFeedbackRequest{
		SuggestionID:     idsA[0],
		Outcome:          "dismissed",
		SelectedOptionID: "s2",
	})
	if err != nil || !fb1Dup.OK || !fb1Dup.AlreadyRecorded || fb1Dup.Outcome != "accepted" {
		t.Fatalf("duplicate feedback should be idempotent: res=%+v err=%v", fb1Dup, err)
	}

	if _, err := svc.RecordReplySuggestionFeedback(ctx, sellerA, ReplySuggestionFeedbackRequest{
		SuggestionID:     idsA[1],
		Outcome:          "edited",
		SelectedOptionID: "s2",
	}); err != nil {
		t.Fatalf("feedback edited: %v", err)
	}
	if _, err := svc.RecordReplySuggestionFeedback(ctx, sellerA, ReplySuggestionFeedbackRequest{
		SuggestionID: idsA[2],
		Outcome:      "dismissed",
	}); err != nil {
		t.Fatalf("feedback dismissed: %v", err)
	}
	// idsA[3] left without feedback (pending).

	if got := counterMetricValue(t, reg, "assistant_reply_suggestion_outcomes_total", map[string]string{"outcome": "accepted"}); got != 1 {
		t.Fatalf("prometheus accepted counter: want 1, got %v", got)
	}
	if got := counterMetricValue(t, reg, "assistant_reply_suggestion_outcomes_total", map[string]string{"outcome": "edited"}); got != 1 {
		t.Fatalf("prometheus edited counter: want 1, got %v", got)
	}
	if got := counterMetricValue(t, reg, "assistant_reply_suggestion_outcomes_total", map[string]string{"outcome": "dismissed"}); got != 1 {
		t.Fatalf("prometheus dismissed counter: want 1, got %v", got)
	}

	// 7. Per-shop adoption stats: 4 total, 1 accepted + 1 edited = 2 adopted -> 50.0%.
	statsA, err := svc.GetReplySuggestionStats(ctx, sellerA, 30)
	if err != nil {
		t.Fatalf("GetReplySuggestionStats(shop-a): %v", err)
	}
	if statsA.ShopID != "shop-a" || statsA.TotalSuggestions != 4 || statsA.AcceptedCount != 1 || statsA.EditedCount != 1 || statsA.DismissedCount != 1 || statsA.AdoptionRatePct != 50.0 {
		t.Fatalf("unexpected stats for shop-a: %+v", statsA)
	}

	// Shop-b only sees its own 1 suggestion (0% adopted).
	statsB, err := svc.GetReplySuggestionStats(ctx, sellerB, 30)
	if err != nil {
		t.Fatalf("GetReplySuggestionStats(shop-b): %v", err)
	}
	if statsB.ShopID != "shop-b" || statsB.TotalSuggestions != 1 || statsB.AdoptionRatePct != 0 {
		t.Fatalf("unexpected stats for shop-b: %+v", statsB)
	}
	if _, err := svc.GetReplySuggestionStats(ctx, sellerA, -1); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("negative days: want ErrInvalidArgument, got %v", err)
	}
}
