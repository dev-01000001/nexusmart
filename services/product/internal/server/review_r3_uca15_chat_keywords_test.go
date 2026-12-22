package server

import (
	"context"
	"testing"

	"github.com/golang-jwt/jwt/v5"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/product/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestReviewR3_UCA15_ListBannedKeywordsAllowsChatServiceOnly(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)

	modCtx := ctxWithRole("mod-uca15", auth.RoleModerator, "")
	if _, err := srv.CreateBannedKeyword(modCtx, &productv1.CreateBannedKeywordRequest{
		Term:     "hàng giả cấm",
		Category: "COUNTERFEIT",
		Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
	}); err != nil {
		t.Fatalf("CreateBannedKeyword: %v", err)
	}

	svcCtx := func(svcName string) context.Context {
		return auth.WithClaims(context.Background(), &auth.Claims{
			Role:    auth.ServiceRole,
			Service: svcName,
			RegisteredClaims: jwt.RegisteredClaims{
				Subject: svcName,
			},
		})
	}

	// 1. chat-service token is allowed and receives the active banned keywords.
	resp, err := srv.ListBannedKeywords(svcCtx("chat-service"), &productv1.ListBannedKeywordsRequest{})
	if err != nil {
		t.Fatalf("UC-A15: chat-service ListBannedKeywords must succeed, got %v", err)
	}
	if resp.GetTotal() != 1 || len(resp.GetKeywords()) != 1 || resp.GetKeywords()[0].GetTerm() != "hàng giả cấm" {
		t.Fatalf("unexpected banned keywords response for chat-service: %+v", resp)
	}

	// 2. Other service identities (e.g. order-service) MUST still receive PermissionDenied.
	if _, err := srv.ListBannedKeywords(svcCtx("order-service"), &productv1.ListBannedKeywordsRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("order-service ListBannedKeywords = %v, want PermissionDenied", err)
	}

	// 3. End-user RBAC unchanged: moderator allowed; buyer/seller/cskh/accountant denied; anonymous unauthenticated.
	if _, err := srv.ListBannedKeywords(modCtx, &productv1.ListBannedKeywordsRequest{}); err != nil {
		t.Fatalf("moderator ListBannedKeywords: %v", err)
	}
	for role, ctx := range map[string]context.Context{
		"buyer":      ctxWithRole("b-1", auth.RoleBuyer, ""),
		"seller":     ctxWithRole("s-1", auth.RoleSeller, "shop-1"),
		"cskh":       ctxWithRole("c-1", auth.RoleCSKH, ""),
		"accountant": ctxWithRole("a-1", auth.RoleAccountant, ""),
	} {
		if _, err := srv.ListBannedKeywords(ctx, &productv1.ListBannedKeywordsRequest{}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s ListBannedKeywords = %v, want PermissionDenied", role, err)
		}
	}
	if _, err := srv.ListBannedKeywords(context.Background(), &productv1.ListBannedKeywordsRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous ListBannedKeywords = %v, want Unauthenticated", err)
	}
}

func TestD11_ListBannedKeywordsAllowsChatAssistantAndUserServicesOnly(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)

	modCtx := ctxWithRole("mod-d11", auth.RoleModerator, "")
	if _, err := srv.CreateBannedKeyword(modCtx, &productv1.CreateBannedKeywordRequest{
		Term:     "hàng cấm d11",
		Category: "COUNTERFEIT",
		Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
	}); err != nil {
		t.Fatalf("CreateBannedKeyword: %v", err)
	}

	svcCtx := func(svcName string) context.Context {
		return auth.WithClaims(context.Background(), &auth.Claims{
			Role:    auth.ServiceRole,
			Service: svcName,
			RegisteredClaims: jwt.RegisteredClaims{
				Subject: svcName,
			},
		})
	}

	for _, allowed := range []string{"chat-service", "assistant-service", "user-service"} {
		resp, err := srv.ListBannedKeywords(svcCtx(allowed), &productv1.ListBannedKeywordsRequest{})
		if err != nil {
			t.Fatalf("D11: %s ListBannedKeywords must succeed, got %v", allowed, err)
		}
		if resp.GetTotal() != 1 || len(resp.GetKeywords()) != 1 || resp.GetKeywords()[0].GetTerm() != "hàng cấm d11" {
			t.Fatalf("D11: unexpected banned keywords response for %s: %+v", allowed, resp)
		}
	}

	for _, denied := range []string{"order-service", "search-service", "payment-service", "notification-service"} {
		if _, err := srv.ListBannedKeywords(svcCtx(denied), &productv1.ListBannedKeywordsRequest{}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("D11: %s ListBannedKeywords = %v, want PermissionDenied", denied, err)
		}
	}
}
