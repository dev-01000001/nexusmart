package grpcserver

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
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
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestGRPC_AI11_AI12_AI13_RBACAndErrorCodes(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemoryStore()
	rag, err := policy.NewRAG("", "mock")
	if err != nil {
		t.Fatalf("policy.NewRAG: %v", err)
	}
	rag.SetDBLoader(service.NewStorePolicyDBLoader(st))

	ticketID := uuid.NewString()
	if err := st.SaveHandoffTicket(ctx, store.HandoffTicket{
		ID:                 ticketID,
		UserID:             "buyer-1",
		ShopID:             "shop-1",
		ChatConversationID: "chat-conv-1",
		Status:             "in_progress",
		AssignedTo:         "staff-cskh",
		CreatedAt:          time.Now().UTC(),
		UpdatedAt:          time.Now().UTC(),
	}); err != nil {
		t.Fatalf("SaveHandoffTicket: %v", err)
	}

	svc := service.New(service.Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(100, 200),
		Guardrail: guardrail.New(),
		Policies:  rag,
		Store:     st,
	})
	srv := New(svc)

	withRole := func(role string) context.Context {
		c := &auth.Claims{Role: role}
		c.Subject = "user-" + role
		return auth.WithClaims(ctx, c)
	}
	svcClaims := &auth.Claims{Service: "chat-service", Role: auth.ServiceRole}
	svcClaims.Subject = "chat-service"
	svcCtx := auth.WithClaims(ctx, svcClaims)

	// --- AI11: Policy Docs RBAC (assistant_policies.read: super_admin/admin/moderator/cskh/ops; write: super_admin/admin/moderator/ops) ---
	if _, err := srv.AdminListPolicyDocs(ctx, &assistantv1.AdminListPolicyDocsRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauth AdminListPolicyDocs: want Unauthenticated, got %v", err)
	}
	if _, err := srv.AdminListPolicyDocs(svcCtx, &assistantv1.AdminListPolicyDocsRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token AdminListPolicyDocs: want PermissionDenied, got %v", err)
	}
	if _, err := srv.AdminListPolicyDocs(withRole(auth.RoleBuyer), &assistantv1.AdminListPolicyDocsRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("buyer AdminListPolicyDocs: want PermissionDenied, got %v", err)
	}
	// CSKH can read policy docs, cannot write.
	if _, err := srv.AdminListPolicyDocs(withRole(auth.RoleCSKH), &assistantv1.AdminListPolicyDocsRequest{}); err != nil {
		t.Fatalf("cskh AdminListPolicyDocs: %v", err)
	}
	if _, err := srv.AdminUpsertPolicyDoc(withRole(auth.RoleCSKH), &assistantv1.AdminUpsertPolicyDocRequest{
		Slug: "faq", Title: "FAQ", BodyMarkdown: "## Q\n\nA",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("cskh AdminUpsertPolicyDoc: want PermissionDenied, got %v", err)
	}

	// Moderator can upsert & delete; error codes preserve canonical prefixes for gateway mapping.
	modCtx := withRole(auth.RoleModerator)
	if _, err := srv.AdminUpsertPolicyDoc(modCtx, &assistantv1.AdminUpsertPolicyDocRequest{
		Slug: "INVALID SLUG", Title: "T", BodyMarkdown: "B",
	}); status.Code(err) != codes.InvalidArgument || !strings.HasPrefix(status.Convert(err).Message(), "INVALID_POLICY_SLUG:") {
		t.Fatalf("bad slug gRPC error: got %v", err)
	}
	if _, err := srv.AdminUpsertPolicyDoc(modCtx, &assistantv1.AdminUpsertPolicyDocRequest{
		Slug: "huge-doc", Title: "Huge", BodyMarkdown: strings.Repeat("x", 100001),
	}); status.Code(err) != codes.InvalidArgument || !strings.HasPrefix(status.Convert(err).Message(), "POLICY_BODY_TOO_LARGE:") {
		t.Fatalf("oversized body gRPC error: got %v", err)
	}
	upResp, err := srv.AdminUpsertPolicyDoc(modCtx, &assistantv1.AdminUpsertPolicyDocRequest{
		Slug: "custom-faq", Title: "Câu hỏi thường gặp", BodyMarkdown: "## Thanh toán\n\nHỗ trợ VietQR và COD.",
	})
	if err != nil || !upResp.GetCreated() || !upResp.GetRagReloaded() {
		t.Fatalf("moderator AdminUpsertPolicyDoc: resp=%+v err=%v", upResp, err)
	}
	if _, err := srv.AdminDeletePolicyDoc(modCtx, &assistantv1.AdminDeletePolicyDocRequest{Slug: "does-not-exist"}); status.Code(err) != codes.NotFound || !strings.HasPrefix(status.Convert(err).Message(), "POLICY_DOC_NOT_FOUND:") {
		t.Fatalf("missing delete gRPC error: got %v", err)
	}
	delResp, err := srv.AdminDeletePolicyDoc(modCtx, &assistantv1.AdminDeletePolicyDocRequest{Slug: "custom-faq"})
	if err != nil || !delResp.GetOk() || !delResp.GetRagReloaded() {
		t.Fatalf("moderator AdminDeletePolicyDoc: resp=%+v err=%v", delResp, err)
	}

	// --- AI12: GetSupportTicket RBAC (support_tickets.read: super_admin/admin/cskh/ops; rejects service token) ---
	if _, err := srv.GetSupportTicket(ctx, &assistantv1.GetSupportTicketRequest{TicketId: ticketID}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauth GetSupportTicket: want Unauthenticated, got %v", err)
	}
	if _, err := srv.GetSupportTicket(svcCtx, &assistantv1.GetSupportTicketRequest{TicketId: ticketID}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token GetSupportTicket: want PermissionDenied, got %v", err)
	}
	if _, err := srv.GetSupportTicket(withRole(auth.RoleModerator), &assistantv1.GetSupportTicketRequest{TicketId: ticketID}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("moderator GetSupportTicket: want PermissionDenied, got %v", err)
	}
	tkResp, err := srv.GetSupportTicket(withRole(auth.RoleCSKH), &assistantv1.GetSupportTicketRequest{TicketId: ticketID})
	if err != nil || tkResp.GetTicket().GetId() != ticketID || tkResp.GetTicket().GetAssignedTo() != "staff-cskh" || tkResp.GetTicket().GetChatConversationId() != "chat-conv-1" {
		t.Fatalf("cskh GetSupportTicket: resp=%+v err=%v", tkResp, err)
	}

	// --- AI13: AdminGetQualityStats RBAC (support_tickets.read) + INVALID_DATE_RANGE ---
	if _, err := srv.AdminGetQualityStats(ctx, &assistantv1.AdminGetQualityStatsRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauth AdminGetQualityStats: want Unauthenticated, got %v", err)
	}
	if _, err := srv.AdminGetQualityStats(svcCtx, &assistantv1.AdminGetQualityStatsRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token AdminGetQualityStats: want PermissionDenied, got %v", err)
	}
	if _, err := srv.AdminGetQualityStats(withRole(auth.RoleSeller), &assistantv1.AdminGetQualityStatsRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("seller AdminGetQualityStats: want PermissionDenied, got %v", err)
	}
	now := time.Now().UTC()
	if _, err := srv.AdminGetQualityStats(withRole(auth.RoleOps), &assistantv1.AdminGetQualityStatsRequest{
		FromTime: timestamppb.New(now),
		ToTime:   timestamppb.New(now.Add(-time.Hour)),
	}); status.Code(err) != codes.InvalidArgument || !strings.HasPrefix(status.Convert(err).Message(), "INVALID_DATE_RANGE:") {
		t.Fatalf("invalid date range gRPC error: got %v", err)
	}
	qResp, err := srv.AdminGetQualityStats(withRole(auth.RoleOps), &assistantv1.AdminGetQualityStatsRequest{})
	if err != nil || qResp.GetFromTime() == nil || qResp.GetToTime() == nil {
		t.Fatalf("ops AdminGetQualityStats: resp=%+v err=%v", qResp, err)
	}
}
