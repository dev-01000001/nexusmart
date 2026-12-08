package grpcserver

import (
	"context"
	"strings"
	"testing"

	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/service"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/validator"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type stubActionChecker struct {
	blocked     bool
	reviewMatch bool
}

func (s *stubActionChecker) CheckBannedKeyword(_ context.Context, _ string) (bool, bool, error) {
	return s.blocked, s.reviewMatch, nil
}

func TestGRPCServer_UCA15_BannedContentErrorCode(t *testing.T) {
	st := store.NewMemStore()
	h := hub.New(nil, "inst-grpc-a15", nil, nil)
	imgVal := validator.NewImageValidator(validator.ImageValidatorConfig{Mode: validator.ModeMetadata})
	checker := &stubActionChecker{blocked: true}
	chatSvc := service.NewChatService(st, h, nil, imgVal, nil,
		service.WithBannedKeywordChecker(checker),
		service.WithOutboxEnabled(false),
	)
	srv := New(chatSvc)

	buyerCtx := auth.WithClaims(context.Background(), &auth.Claims{Role: auth.RoleBuyer})
	buyerClaims, _ := auth.ClaimsFromContext(buyerCtx)
	buyerClaims.Subject = "buyer-grpc-a15"

	convResp, err := srv.CreateOrGetConversation(buyerCtx, &chatv1.CreateOrGetConversationRequest{
		ShopId:   "shop-grpc-a15",
		SiteHost: "shop.nexusmart.localhost",
	})
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// BLOCK keyword -> InvalidArgument with BANNED_CONTENT: prefix.
	_, err = srv.SendMessage(buyerCtx, &chatv1.SendMessageRequest{
		ConversationId: convResp.GetConversation().GetId(),
		Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
		Body:           "Bán hàng giả",
	})
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("SendMessage banned status code = %v, want InvalidArgument (err=%v)", status.Code(err), err)
	}
	if !strings.HasPrefix(status.Convert(err).Message(), "BANNED_CONTENT:") {
		t.Fatalf("SendMessage banned message = %q, want BANNED_CONTENT: prefix", status.Convert(err).Message())
	}

	// REVIEW keyword -> allowed through without blocking.
	checker.blocked = false
	checker.reviewMatch = true
	resp, err := srv.SendMessage(buyerCtx, &chatv1.SendMessageRequest{
		ConversationId: convResp.GetConversation().GetId(),
		Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
		Body:           "Cam kết 100%",
	})
	if err != nil || resp.GetMessage().GetId() == "" {
		t.Fatalf("SendMessage REVIEW keyword should pass: resp=%+v err=%v", resp, err)
	}
}
