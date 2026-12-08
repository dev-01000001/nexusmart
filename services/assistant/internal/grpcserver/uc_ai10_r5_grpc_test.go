package grpcserver

import (
	"context"
	"testing"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func withUserCtx(userID, role, shopID, tok string) context.Context {
	claims := &auth.Claims{Role: role, ShopID: shopID}
	claims.Subject = userID
	ctx := auth.WithClaims(context.Background(), claims)
	if tok != "" {
		ctx = auth.WithRawToken(ctx, tok)
	}
	return ctx
}

func TestUCAI10_R5_GRPCSettingsToggleAndFeedbackFlow(t *testing.T) {
	polRet, err := policy.NewRAG("", "mock")
	if err != nil {
		t.Fatalf("NewRAG: %v", err)
	}
	svc := service.New(service.Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guardrail.New(),
		Policies:  polRet,
		Store:     store.NewMemoryStore(),
	})
	srv := New(svc)

	sellerACtx := withUserCtx("seller-a", "seller", "shop-a", "Bearer seller-a-jwt")
	sellerBCtx := withUserCtx("seller-b", "seller", "shop-b", "Bearer seller-b-jwt")
	buyerCtx := withUserCtx("buyer-1", "buyer", "", "Bearer buyer-jwt")

	// Unauthenticated -> Unauthenticated.
	if _, err := srv.GetShopSettings(context.Background(), &assistantv1.GetShopSettingsRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauth GetShopSettings: want Unauthenticated, got %v", err)
	}
	// Buyer -> PermissionDenied.
	if _, err := srv.UpdateShopSettings(buyerCtx, &assistantv1.UpdateShopSettingsRequest{SuggestReplyEnabled: false}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("buyer UpdateShopSettings: want PermissionDenied, got %v", err)
	}

	// Seller turns off suggest-reply -> SuggestReply returns codes.FailedPrecondition.
	upd, err := srv.UpdateShopSettings(sellerACtx, &assistantv1.UpdateShopSettingsRequest{SuggestReplyEnabled: false})
	if err != nil || upd.GetShopId() != "shop-a" || upd.GetSuggestReplyEnabled() {
		t.Fatalf("UpdateShopSettings(false): resp=%+v err=%v", upd, err)
	}
	if _, err := srv.SuggestReply(sellerACtx, &assistantv1.SuggestReplyRequest{
		ConversationId:  "conv-1",
		CustomerMessage: "Áo còn hàng không?",
	}); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("SuggestReply when disabled: want FailedPrecondition, got %v", err)
	}

	// Re-enable -> SuggestReply returns SuggestionId -> feedback idempotent + cross-shop denied + stats.
	if _, err := srv.UpdateShopSettings(sellerACtx, &assistantv1.UpdateShopSettingsRequest{SuggestReplyEnabled: true}); err != nil {
		t.Fatalf("UpdateShopSettings(true): %v", err)
	}
	sugResp, err := srv.SuggestReply(sellerACtx, &assistantv1.SuggestReplyRequest{
		ConversationId:  "conv-1",
		CustomerMessage: "Chính sách đổi trả thế nào?",
	})
	if err != nil || sugResp.GetSuggestionId() == "" {
		t.Fatalf("SuggestReply enabled: resp=%+v err=%v", sugResp, err)
	}

	if _, err := srv.RecordReplySuggestionFeedback(sellerBCtx, &assistantv1.RecordReplySuggestionFeedbackRequest{
		SuggestionId: sugResp.GetSuggestionId(),
		Outcome:      assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_ACCEPTED,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("cross-shop feedback: want PermissionDenied, got %v", err)
	}

	fb1, err := srv.RecordReplySuggestionFeedback(sellerACtx, &assistantv1.RecordReplySuggestionFeedbackRequest{
		SuggestionId:     sugResp.GetSuggestionId(),
		Outcome:          assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_EDITED,
		SelectedOptionId: "s1",
	})
	if err != nil || !fb1.GetOk() || fb1.GetAlreadyRecorded() || fb1.GetOutcome() != assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_EDITED {
		t.Fatalf("first feedback: resp=%+v err=%v", fb1, err)
	}

	fb2, err := srv.RecordReplySuggestionFeedback(sellerACtx, &assistantv1.RecordReplySuggestionFeedbackRequest{
		SuggestionId: sugResp.GetSuggestionId(),
		Outcome:      assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_DISMISSED,
	})
	if err != nil || !fb2.GetAlreadyRecorded() || fb2.GetOutcome() != assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_EDITED {
		t.Fatalf("duplicate feedback: resp=%+v err=%v", fb2, err)
	}

	stats, err := srv.GetReplySuggestionStats(sellerACtx, &assistantv1.GetReplySuggestionStatsRequest{Days: 30})
	if err != nil {
		t.Fatalf("GetReplySuggestionStats: %v", err)
	}
	if stats.GetShopId() != "shop-a" || stats.GetTotalSuggestions() != 1 || stats.GetEditedCount() != 1 || stats.GetAdoptionRatePct() != 100.0 {
		t.Fatalf("unexpected stats: %+v", stats)
	}
}
