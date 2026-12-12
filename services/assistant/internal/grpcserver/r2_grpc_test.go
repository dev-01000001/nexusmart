package grpcserver

import (
	"context"
	"testing"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func ctxWithAuth(sub, role, shopID, rawBearer string) context.Context {
	claims := &auth.Claims{Role: role, ShopID: shopID}
	claims.Subject = sub
	ctx := auth.WithClaims(context.Background(), claims)
	if rawBearer != "" {
		ctx = auth.WithRawToken(ctx, rawBearer)
	}
	return ctx
}

func TestR2GRPCRPCs_RBACAndPublicProfile(t *testing.T) {
	srv := New(&fakeBackend{})

	buyerCtx := ctxWithAuth("buyer-1", auth.RoleBuyer, "", "Bearer buyer-jwt")
	sellerNoShopCtx := ctxWithAuth("seller-0", auth.RoleSeller, "", "Bearer seller0-jwt")
	sellerCtx := ctxWithAuth("seller-1", auth.RoleSeller, "shop-a", "Bearer seller-jwt")
	adminReadCtx := ctxWithAuth("cskh-1", auth.RoleCSKH, "", "Bearer cskh-jwt")
	adminWriteCtx := ctxWithAuth("admin-1", auth.RoleAdmin, "", "Bearer admin-jwt")

	t.Run("GetPublicAssistantProfile allows anonymous without token", func(t *testing.T) {
		resp, err := srv.GetPublicAssistantProfile(context.Background(), &assistantv1.GetPublicAssistantProfileRequest{ShopId: "shop-a"})
		if err != nil {
			t.Fatalf("GetPublicAssistantProfile anon: %v", err)
		}
		if !resp.GetEnabled() || resp.GetDisplayName() != "Trợ lý AI" {
			t.Fatalf("unexpected public profile response: %+v", resp)
		}
	})

	t.Run("Seller RPCs reject buyer and seller without shop, allow verified seller", func(t *testing.T) {
		for name, call := range map[string]func(context.Context) error{
			"GetAssistantProfile": func(ctx context.Context) error {
				_, err := srv.GetAssistantProfile(ctx, &assistantv1.GetAssistantProfileRequest{})
				return err
			},
			"UpdateAssistantProfile": func(ctx context.Context) error {
				_, err := srv.UpdateAssistantProfile(ctx, &assistantv1.UpdateAssistantProfileRequest{
					Profile: &assistantv1.AssistantProfile{Enabled: true, Tone: assistantv1.AssistantTone_ASSISTANT_TONE_FRIENDLY},
				})
				return err
			},
			"ListAssistantConversations": func(ctx context.Context) error {
				_, err := srv.ListAssistantConversations(ctx, &assistantv1.ListAssistantConversationsRequest{})
				return err
			},
			"GetAssistantConversation": func(ctx context.Context) error {
				_, err := srv.GetAssistantConversation(ctx, &assistantv1.GetAssistantConversationRequest{ConversationId: "conv-1"})
				return err
			},
			"UpdateShopHandoffTicket": func(ctx context.Context) error {
				_, err := srv.UpdateShopHandoffTicket(ctx, &assistantv1.UpdateShopHandoffTicketRequest{TicketId: "t-1", Status: "resolved"})
				return err
			},
		} {
			if err := call(context.Background()); status.Code(err) != codes.Unauthenticated {
				t.Errorf("%s unauth: got %v, want Unauthenticated", name, status.Code(err))
			}
			if err := call(buyerCtx); status.Code(err) != codes.PermissionDenied {
				t.Errorf("%s buyer: got %v, want PermissionDenied", name, status.Code(err))
			}
			if err := call(sellerNoShopCtx); status.Code(err) != codes.PermissionDenied {
				t.Errorf("%s seller without shop: got %v, want PermissionDenied", name, status.Code(err))
			}
			if err := call(sellerCtx); err != nil {
				t.Errorf("%s verified seller: unexpected err %v", name, err)
			}
		}
	})

	t.Run("Admin usage & controls enforce CapAssistantPoliciesRead / Write", func(t *testing.T) {
		if _, err := srv.AdminListShopAssistantUsage(sellerCtx, &assistantv1.AdminListShopAssistantUsageRequest{}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("seller calling AdminListShopAssistantUsage: got %v, want PermissionDenied", status.Code(err))
		}
		usageResp, err := srv.AdminListShopAssistantUsage(adminReadCtx, &assistantv1.AdminListShopAssistantUsageRequest{Days: 7})
		if err != nil || usageResp.GetDefaultDailyCostLimitVnd() != 50000 {
			t.Fatalf("AdminListShopAssistantUsage(adminRead): resp=%+v err=%v", usageResp, err)
		}
		if _, err := srv.AdminUpdateShopAssistantControls(adminReadCtx, &assistantv1.AdminUpdateShopAssistantControlsRequest{ShopId: "shop-a"}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("read-only admin calling AdminUpdateShopAssistantControls: got %v, want PermissionDenied", status.Code(err))
		}
		ctrlResp, err := srv.AdminUpdateShopAssistantControls(adminWriteCtx, &assistantv1.AdminUpdateShopAssistantControlsRequest{
			ShopId:            "shop-a",
			DailyCostLimitVnd: 100000,
			KnowledgeDisabled: true,
		})
		if err != nil || ctrlResp.GetDailyCostLimitVnd() != 100000 || !ctrlResp.GetKnowledgeDisabled() {
			t.Fatalf("AdminUpdateShopAssistantControls(adminWrite): resp=%+v err=%v", ctrlResp, err)
		}
	})

	t.Run("AdminGetQualityStats exposes prompt_version, model, effort, fallback_model", func(t *testing.T) {
		qResp, err := srv.AdminGetQualityStats(adminReadCtx, &assistantv1.AdminGetQualityStatsRequest{})
		if err != nil {
			t.Fatalf("AdminGetQualityStats: %v", err)
		}
		if qResp.GetPromptVersion() != "prompt_v6" || qResp.GetModel() != "mock" || qResp.GetEffort() != "low" || qResp.GetFallbackModel() != "claude-haiku-5-5" {
			t.Fatalf("missing running config fields on quality stats: %+v", qResp)
		}
	})
}
