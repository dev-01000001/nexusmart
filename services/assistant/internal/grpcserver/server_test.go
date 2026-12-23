package grpcserver

import (
	"bytes"
	"context"
	"net"
	"reflect"
	"testing"
	"time"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/proto"
)

type fakeBackend struct {
	lastCC        tools.CallContext
	sellerErr     error
	describeErr   error
	feedbackSaved bool
	lastSeoReq    service.SuggestSeoRequest
	lastSiteReq   service.SuggestSiteTemplatesRequest
	siteErr       error
	lastImageReq  service.DescribeSearchImageRequest
	lastClientIP  string
	imageErr      error
}

func (f *fakeBackend) Handoff(_ context.Context, cc tools.CallContext, req service.HandoffRequest) (*service.HandoffResult, error) {
	f.lastCC = cc
	return &service.HandoffResult{
		TicketID:            "t-1",
		ConversationID:      "chat-1",
		ShopID:              req.ShopID,
		Summary:             "Tóm tắt",
		Status:              "open",
		WithinBusinessHours: true,
		EstimatedResponse:   "5-15 phút",
	}, nil
}

func (f *fakeBackend) SellerReport(_ context.Context, cc tools.CallContext, _, period string) (*service.SellerReportResult, error) {
	f.lastCC = cc
	if f.sellerErr != nil {
		return nil, f.sellerErr
	}
	return &service.SellerReportResult{
		ShopID: cc.SellerShopID,
		Period: period,
		Answer: "Doanh thu 1.000.000đ",
		Metrics: service.SellerReportMetrics{
			TotalOrders:     5,
			GrossRevenueVND: 1000000,
		},
		Usage: llm.Usage{TotalTokens: 50, CostVND: 20},
	}, nil
}

func (f *fakeBackend) DescribeProduct(_ context.Context, cc tools.CallContext, req service.DescribeProductRequest) (*service.DescribeProductResult, error) {
	f.lastCC = cc
	if f.describeErr != nil {
		return nil, f.describeErr
	}
	return &service.DescribeProductResult{
		TitleSuggestion: req.Name,
		Description:     "Mô tả hay",
		Highlights:      []string{"Cotton"},
		AIGenerated:     true,
	}, nil
}

func (f *fakeBackend) SuggestSeo(_ context.Context, cc tools.CallContext, req service.SuggestSeoRequest) (*service.SuggestSeoResult, error) {
	f.lastCC = cc
	f.lastSeoReq = req
	return &service.SuggestSeoResult{
		Suggestions: []service.SeoSuggestion{{Title: "Áo thun Cotton | " + req.ShopName, Description: "Áo thun may tại xưởng."}},
		AIGenerated: true,
	}, nil
}

func (f *fakeBackend) SuggestSiteTemplates(_ context.Context, cc tools.CallContext, req service.SuggestSiteTemplatesRequest) (*service.SuggestSiteTemplatesResult, error) {
	f.lastCC = cc
	f.lastSiteReq = req
	if f.siteErr != nil {
		return nil, f.siteErr
	}
	return &service.SuggestSiteTemplatesResult{
		Suggestions: []service.SiteTemplateSuggestion{{TemplateID: "id", Reason: "reason", Tagline: "tagline", HeroTitle: "title", HeroSubtitle: "subtitle", AccentColor: "#1F5E4B"}},
		AIGenerated: true,
	}, nil
}

func (f *fakeBackend) DescribeSearchImage(_ context.Context, cc tools.CallContext, clientIP string, req service.DescribeSearchImageRequest) (*service.DescribeSearchImageResult, error) {
	f.lastCC = cc
	f.lastClientIP = clientIP
	f.lastImageReq = req
	if f.imageErr != nil {
		return nil, f.imageErr
	}
	return &service.DescribeSearchImageResult{
		Status:       "ok",
		Queries:      []string{"áo thun trắng", "áo thun"},
		CategorySlug: "ao-thun",
		Usage:        llm.Usage{InputTokens: 7, OutputTokens: 3, TotalTokens: 10, CostVND: 5},
	}, nil
}

func (f *fakeBackend) SuggestReply(_ context.Context, cc tools.CallContext, _ service.SuggestReplyRequest) (*service.SuggestReplyResult, error) {
	f.lastCC = cc
	return &service.SuggestReplyResult{
		Suggestions:       []service.ReplySuggestion{{ID: "s1", Text: "Dạ còn hàng ạ", Tone: "than_thien"}},
		InjectionDetected: true,
		AIGenerated:       true,
	}, nil
}

func (f *fakeBackend) GetReviewSummary(_ context.Context, productID string) (*service.ReviewSummaryResult, error) {
	return &service.ReviewSummaryResult{
		ProductID:          productID,
		Available:          true,
		ReviewCount:        12,
		MinReviewsRequired: 10,
		AverageRating:      4.8,
		Summary:            "Rất tốt",
		AIGenerated:        true,
		UpdatedAt:          time.Now().UTC(),
	}, nil
}

func (f *fakeBackend) RefreshReviewSummary(_ context.Context, productID, shopID string, _ []service.ReviewInput) (*service.ReviewSummaryResult, error) {
	return &service.ReviewSummaryResult{
		ProductID:   productID,
		ShopID:      shopID,
		Available:   true,
		ReviewCount: 10,
		AIGenerated: true,
	}, nil
}

func (f *fakeBackend) SubmitFeedback(_ context.Context, _ string, _ service.FeedbackRequest) error {
	f.feedbackSaved = true
	return nil
}

func (f *fakeBackend) GetSupportTicket(_ context.Context, ticketID string) (*service.HandoffTicketRecord, error) {
	return &service.HandoffTicketRecord{
		ID:                 ticketID,
		TicketCode:         service.FormatHandoffTicketCode(ticketID),
		UserID:             "buyer-1",
		ShopID:             "shop-1",
		ChatConversationID: "chat-conv-1",
		Status:             "in_progress",
		AssignedTo:         "staff-cskh",
		CreatedAt:          time.Now().UTC(),
		UpdatedAt:          time.Now().UTC(),
	}, nil
}

func (f *fakeBackend) ListHandoffTickets(_ context.Context, filter service.ListHandoffTicketsFilter) (*service.ListHandoffTicketsResult, error) {
	return &service.ListHandoffTicketsResult{
		Items: []service.HandoffTicketRecord{
			{
				ID:         "11111111-1111-4111-8111-111111111111",
				TicketCode: "#HT-11111111",
				UserID:     "buyer-1",
				ShopID:     "shop-1",
				Reason:     "Cần hỗ trợ đơn hàng",
				Summary:    "Khách cần đổi địa chỉ giao hàng",
				Status:     "open",
				CreatedAt:  time.Now().UTC(),
				UpdatedAt:  time.Now().UTC(),
			},
		},
		Total:    1,
		Page:     max(1, filter.Page),
		PageSize: 20,
	}, nil
}

func (f *fakeBackend) UpdateHandoffTicket(_ context.Context, actorID string, req service.UpdateHandoffTicketRequest) (*service.HandoffTicketRecord, error) {
	return &service.HandoffTicketRecord{
		ID:             req.TicketID,
		TicketCode:     service.FormatHandoffTicketCode(req.TicketID),
		Status:         req.Status,
		AssignedTo:     actorID,
		ResolutionNote: req.ResolutionNote,
		CreatedAt:      time.Now().UTC(),
		UpdatedAt:      time.Now().UTC(),
	}, nil
}

func (f *fakeBackend) GetShopSettings(_ context.Context, cc tools.CallContext) (*service.ShopSettingsResult, error) {
	f.lastCC = cc
	return &service.ShopSettingsResult{
		ShopID:              cc.SellerShopID,
		SuggestReplyEnabled: true,
	}, nil
}

func (f *fakeBackend) UpdateShopSettings(_ context.Context, cc tools.CallContext, enabled bool) (*service.ShopSettingsResult, error) {
	f.lastCC = cc
	return &service.ShopSettingsResult{
		ShopID:              cc.SellerShopID,
		SuggestReplyEnabled: enabled,
		UpdatedAt:           time.Now().UTC(),
	}, nil
}

func (f *fakeBackend) RecordReplySuggestionFeedback(_ context.Context, cc tools.CallContext, req service.ReplySuggestionFeedbackRequest) (*service.ReplySuggestionFeedbackResult, error) {
	f.lastCC = cc
	return &service.ReplySuggestionFeedbackResult{
		OK:           true,
		SuggestionID: req.SuggestionID,
		Outcome:      req.Outcome,
	}, nil
}

func (f *fakeBackend) GetReplySuggestionStats(_ context.Context, cc tools.CallContext, _ int32) (*service.ReplySuggestionStatsResult, error) {
	f.lastCC = cc
	return &service.ReplySuggestionStatsResult{
		ShopID:           cc.SellerShopID,
		TotalSuggestions: 4,
		AcceptedCount:    2,
		EditedCount:      1,
		DismissedCount:   1,
		AdoptionRatePct:  75.0,
	}, nil
}

func (f *fakeBackend) AdminListPolicyDocs(_ context.Context) (*service.AdminListPolicyDocsResult, error) {
	return &service.AdminListPolicyDocsResult{
		Docs:          []service.PolicyDocRecord{},
		RAGReloadedAt: time.Now().UTC(),
	}, nil
}

func (f *fakeBackend) AdminUpsertPolicyDoc(_ context.Context, actorID string, req service.AdminUpsertPolicyDocRequest) (*service.AdminUpsertPolicyDocResult, error) {
	now := time.Now().UTC()
	return &service.AdminUpsertPolicyDocResult{
		Doc: service.PolicyDocRecord{
			Slug:         req.Slug,
			Title:        req.Title,
			BodyMarkdown: req.BodyMarkdown,
			UpdatedBy:    actorID,
			CreatedAt:    now,
			UpdatedAt:    now,
		},
		Created:     true,
		RAGReloaded: true,
	}, nil
}

func (f *fakeBackend) AdminDeletePolicyDoc(_ context.Context, _ string) (*service.AdminDeletePolicyDocResult, error) {
	return &service.AdminDeletePolicyDocResult{
		OK:          true,
		RAGReloaded: true,
	}, nil
}

func (f *fakeBackend) AdminGetQualityStats(_ context.Context, fromTime, toTime *time.Time) (*service.AdminGetQualityStatsResult, error) {
	now := time.Now().UTC()
	from := now.Add(-30 * 24 * time.Hour)
	to := now
	if fromTime != nil {
		from = *fromTime
	}
	if toTime != nil {
		to = *toTime
	}
	return &service.AdminGetQualityStatsResult{
		FromTime:              from,
		ToTime:                to,
		TotalFeedback:         10,
		HelpfulCount:          8,
		OverallHelpfulRatePct: 80.0,
		PromptVersion:         "prompt_v6",
		Model:                 "mock",
		Effort:                "low",
		FallbackModel:         "claude-haiku-5-5",
		Buckets: []service.QualityStatsBucket{
			{
				PromptVersion:  "prompt_v1",
				Model:          "mock",
				TotalFeedback:  10,
				HelpfulCount:   8,
				UnhelpfulCount: 2,
				HelpfulRatePct: 80.0,
			},
		},
	}, nil
}

func (f *fakeBackend) GetAssistantProfile(_ context.Context, cc tools.CallContext) (*service.AssistantProfileRecord, error) {
	f.lastCC = cc
	return &service.AssistantProfileRecord{
		ShopID:      cc.SellerShopID,
		Enabled:     true,
		DisplayName: "Trợ lý AI",
		Tone:        "formal",
	}, nil
}

func (f *fakeBackend) UpdateAssistantProfile(_ context.Context, cc tools.CallContext, in service.UpdateAssistantProfileInput) (*service.AssistantProfileRecord, error) {
	f.lastCC = cc
	return &service.AssistantProfileRecord{
		ShopID:              cc.SellerShopID,
		Enabled:             in.Enabled,
		DisplayName:         in.DisplayName,
		Greeting:            in.Greeting,
		Tone:                in.Tone,
		StarterPrompts:      in.StarterPrompts,
		HandoffPresetTopics: in.HandoffPresetTopics,
		HandoffCustomTopics: in.HandoffCustomTopics,
		Knowledge:           in.Knowledge,
		UpdatedAt:           time.Now().UTC(),
	}, nil
}

func (f *fakeBackend) GetPublicAssistantProfile(_ context.Context, _ string) (*service.PublicAssistantProfileResult, error) {
	return &service.PublicAssistantProfileResult{
		Enabled:        true,
		DisplayName:    "Trợ lý AI",
		Greeting:       "Xin chào!",
		StarterPrompts: []string{"Sản phẩm nổi bật"},
	}, nil
}

func (f *fakeBackend) ListAssistantConversations(_ context.Context, cc tools.CallContext, in service.ListShopConversationsInput) (*service.ListShopConversationsResult, error) {
	f.lastCC = cc
	return &service.ListShopConversationsResult{
		Items:    []service.ShopConversationSummaryRecord{},
		Total:    0,
		Page:     in.Page,
		PageSize: in.PageSize,
	}, nil
}

func (f *fakeBackend) GetAssistantConversation(_ context.Context, cc tools.CallContext, id string) (*service.GetShopConversationResult, error) {
	f.lastCC = cc
	return &service.GetShopConversationResult{
		Conversation: service.ShopConversationSummaryRecord{ID: id, CustomerLabel: "Khách #abc123"},
		Messages:     []service.TranscriptMessageRecord{},
	}, nil
}

func (f *fakeBackend) UpdateShopHandoffTicket(_ context.Context, cc tools.CallContext, ticketID, status string) (*service.HandoffTicketRecord, error) {
	f.lastCC = cc
	return &service.HandoffTicketRecord{
		ID:     ticketID,
		ShopID: cc.SellerShopID,
		Status: status,
	}, nil
}

func (f *fakeBackend) AdminListShopAssistantUsage(_ context.Context, _, page, pageSize int32) (*service.AdminListShopAssistantUsageResult, error) {
	return &service.AdminListShopAssistantUsageResult{
		Items:                    []service.ShopAssistantUsageRecord{},
		Total:                    0,
		Page:                     page,
		PageSize:                 pageSize,
		DefaultDailyCostLimitVND: 50000,
	}, nil
}

func (f *fakeBackend) AdminUpdateShopAssistantControls(_ context.Context, shopID string, limitVND int64, knowledgeDisabled bool) (*service.AdminShopControlsResult, error) {
	return &service.AdminShopControlsResult{
		ShopID:            shopID,
		DailyCostLimitVND: limitVND,
		KnowledgeDisabled: knowledgeDisabled,
	}, nil
}

func TestGRPCServerNeverTrustsPlainHeaders(t *testing.T) {
	srv := New(&fakeBackend{})

	// Plain metadata headers x-user-id / x-user-role / x-shop-id MUST NOT authenticate!
	ctxWithSpoofedMD := metadata.NewIncomingContext(context.Background(), metadata.Pairs(
		"x-user-id", "spoofed-seller",
		"x-user-role", "seller",
		"x-shop-id", "shop-1",
	))
	if _, err := srv.SellerReport(ctxWithSpoofedMD, &assistantv1.SellerReportRequest{Question: "doanh thu"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected Unauthenticated for spoofed headers, got %v", err)
	}
	if _, err := srv.Handoff(ctxWithSpoofedMD, &assistantv1.HandoffRequest{ShopId: "shop-1"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected Unauthenticated for handoff without verified JWT, got %v", err)
	}
}

func TestGRPCServerSuggestSiteTemplates(t *testing.T) {
	backend := &fakeBackend{}
	srv := New(backend)
	req := &assistantv1.SuggestSiteTemplatesRequest{ShopName: "Xưởng Dệt", Description: "Áo thun", Style: "Tối giản", SeenTemplateIds: []string{"editorial"}}
	if _, err := srv.SuggestSiteTemplates(context.Background(), req); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous call: want Unauthenticated, got %v", err)
	}

	claims := &auth.Claims{Role: "buyer"}
	claims.Subject = "buyer-1"
	ctx := auth.WithRawToken(auth.WithClaims(context.Background(), claims), "Bearer real-jwt")
	res, err := srv.SuggestSiteTemplates(ctx, req)
	if err != nil {
		t.Fatalf("a buyer without a shop must be served: %v", err)
	}
	wantReq := service.SuggestSiteTemplatesRequest{ShopName: "Xưởng Dệt", Description: "Áo thun", Style: "Tối giản", SeenTemplateIDs: []string{"editorial"}}
	if backend.lastCC.UserID != "buyer-1" || !reflect.DeepEqual(backend.lastSiteReq, wantReq) {
		t.Fatalf("cc=%+v req=%+v", backend.lastCC, backend.lastSiteReq)
	}
	want := &assistantv1.SiteTemplateSuggestion{TemplateId: "id", Reason: "reason", Tagline: "tagline", HeroTitle: "title", HeroSubtitle: "subtitle", AccentColor: "#1F5E4B"}
	if len(res.GetSuggestions()) != 1 || !proto.Equal(res.GetSuggestions()[0], want) || !res.GetAiGenerated() {
		t.Fatalf("unexpected response: %+v", res)
	}

	backend.siteErr = &service.DomainError{Kind: service.ErrAbuseLocked, Code: "ABUSE_LOCKED", Message: "locked"}
	_, err = srv.SuggestSiteTemplates(ctx, req)
	if st := status.Convert(err); st.Code() != codes.ResourceExhausted || st.Message() != "ABUSE_LOCKED: locked" {
		t.Fatalf("the gateway needs the code to answer 429 ABUSE_LOCKED, got %v", err)
	}
}

func TestGRPCServerDescribeSearchImage(t *testing.T) {
	backend := &fakeBackend{}
	// A real connection with the default options proves that a 1 MiB photo fits the message limit.
	lis := bufconn.Listen(1 << 20)
	grpcSrv := grpc.NewServer()
	assistantv1.RegisterAssistantServiceServer(grpcSrv, New(backend))
	go func() { _ = grpcSrv.Serve(lis) }()
	defer grpcSrv.Stop()
	conn, err := grpc.NewClient("passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return lis.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()

	req := &assistantv1.DescribeSearchImageRequest{
		ShopId:     "shop-1",
		Image:      bytes.Repeat([]byte{0xFF}, 1<<20),
		Categories: []*assistantv1.SearchImageCategory{{Slug: "ao-thun", Name: "Áo thun"}},
	}
	wantReq := service.DescribeSearchImageRequest{
		ShopID:     "shop-1",
		Image:      req.Image,
		Categories: []service.SearchImageCategory{{Slug: "ao-thun", Name: "Áo thun"}},
	}
	want := &assistantv1.DescribeSearchImageResponse{
		Status:       "ok",
		Queries:      []string{"áo thun trắng", "áo thun"},
		CategorySlug: "ao-thun",
		Usage:        &assistantv1.UsageMetrics{InputTokens: 7, OutputTokens: 3, TotalTokens: 10, CostVnd: 5},
	}

	// Anonymous: empty CallContext, client IP from the gateway metadata.
	anon := metadata.AppendToOutgoingContext(context.Background(), "x-client-ip", "203.0.113.9")
	res, err := assistantv1.NewAssistantServiceClient(conn).DescribeSearchImage(anon, req)
	if err != nil || !proto.Equal(res, want) {
		t.Fatalf("anonymous call: res=%v err=%v", res, err)
	}
	if backend.lastCC != (tools.CallContext{}) || backend.lastClientIP != "203.0.113.9" || !reflect.DeepEqual(backend.lastImageReq, wantReq) {
		t.Fatalf("cc=%+v ip=%q shop=%q categories=%v image=%d bytes", backend.lastCC, backend.lastClientIP,
			backend.lastImageReq.ShopID, backend.lastImageReq.Categories, len(backend.lastImageReq.Image))
	}

	// Signed in: identity comes from the verified claims.
	srv := New(backend)
	claims := &auth.Claims{Role: "buyer"}
	claims.Subject = "buyer-1"
	ctx := auth.WithRawToken(auth.WithClaims(context.Background(), claims), "Bearer real-jwt")
	if _, err := srv.DescribeSearchImage(ctx, req); err != nil {
		t.Fatal(err)
	}
	if wantCC := (tools.CallContext{UserID: "buyer-1", UserRole: "buyer", RawBearer: "Bearer real-jwt"}); backend.lastCC != wantCC || backend.lastClientIP != "" {
		t.Fatalf("cc=%+v ip=%q", backend.lastCC, backend.lastClientIP)
	}

	for kind, code := range map[error]codes.Code{
		service.ErrInvalidArgument: codes.InvalidArgument,
		service.ErrRateLimited:     codes.ResourceExhausted,
		service.ErrBudgetExceeded:  codes.ResourceExhausted,
		service.ErrUnavailable:     codes.Unavailable,
	} {
		backend.imageErr = &service.DomainError{Kind: kind, Code: "X", Message: "x"}
		if _, err := srv.DescribeSearchImage(context.Background(), req); status.Code(err) != code {
			t.Fatalf("%v: want %v, got %v", kind, code, err)
		}
	}
}

func TestGRPCServerVerifiedClaimsAndErrorMapping(t *testing.T) {
	backend := &fakeBackend{}
	srv := New(backend)

	claims := &auth.Claims{Role: "seller", ShopID: "shop-bach-dang"}
	claims.Subject = "seller-1"
	ctx := auth.WithRawToken(auth.WithClaims(context.Background(), claims), "Bearer real-jwt")

	rep, err := srv.SellerReport(ctx, &assistantv1.SellerReportRequest{Question: "doanh thu", Period: "7d"})
	if err != nil {
		t.Fatalf("SellerReport: %v", err)
	}
	if rep.GetShopId() != "shop-bach-dang" || backend.lastCC.RawBearer != "Bearer real-jwt" {
		t.Fatalf("unexpected report or CallContext: rep=%+v cc=%+v", rep, backend.lastCC)
	}

	// Cross-shop RefreshReviewSummary rejected for seller.
	if _, err := srv.RefreshReviewSummary(ctx, &assistantv1.RefreshReviewSummaryRequest{
		ProductId: "p1",
		ShopId:    "shop-other",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("expected PermissionDenied for cross-shop refresh, got %v", err)
	}

	// Rate limit maps to ResourceExhausted.
	backend.sellerErr = &service.DomainError{Kind: service.ErrRateLimited, Code: "RATE_LIMITED", Message: "limit"}
	if _, err := srv.SellerReport(ctx, &assistantv1.SellerReportRequest{}); status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("expected ResourceExhausted, got %v", err)
	}

	// Public GetReviewSummary works without auth.
	sum, err := srv.GetReviewSummary(context.Background(), &assistantv1.GetReviewSummaryRequest{ProductId: "p1"})
	if err != nil || !sum.GetAvailable() || sum.GetReviewCount() != 12 {
		t.Fatalf("GetReviewSummary failed: sum=%+v err=%v", sum, err)
	}

	// SubmitFeedback works.
	fb, err := srv.SubmitFeedback(ctx, &assistantv1.SubmitFeedbackRequest{ConversationId: "c1", Helpful: true})
	if err != nil || !fb.GetOk() || !backend.feedbackSaved {
		t.Fatalf("SubmitFeedback failed: fb=%+v err=%v", fb, err)
	}

	// Staff RBAC for RefreshReviewSummary follows capabilities.json (products.review: super_admin, admin, moderator).
	for _, allowedRole := range []string{auth.RoleSuperAdmin, auth.RoleAdmin, auth.RoleModerator} {
		staffClaims := &auth.Claims{Role: allowedRole}
		staffClaims.Subject = "staff-" + allowedRole
		staffCtx := auth.WithClaims(context.Background(), staffClaims)
		if _, err := srv.RefreshReviewSummary(staffCtx, &assistantv1.RefreshReviewSummaryRequest{
			ProductId: "p1",
			ShopId:    "shop-other",
		}); err != nil {
			t.Fatalf("expected role %q with products.review capability to succeed, got %v", allowedRole, err)
		}
	}
	for _, deniedRole := range []string{auth.RoleBuyer, auth.RoleCSKH, auth.RoleAccountant, auth.RoleOps} {
		deniedClaims := &auth.Claims{Role: deniedRole}
		deniedClaims.Subject = "user-" + deniedRole
		deniedCtx := auth.WithClaims(context.Background(), deniedClaims)
		if _, err := srv.RefreshReviewSummary(deniedCtx, &assistantv1.RefreshReviewSummaryRequest{
			ProductId: "p1",
			ShopId:    "shop-other",
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected PermissionDenied for role %q, got %v", deniedRole, err)
		}
	}
	svcClaims := &auth.Claims{Service: "product-service", Role: auth.RoleAdmin}
	svcClaims.Subject = "svc:product-service"
	if _, err := srv.RefreshReviewSummary(auth.WithClaims(context.Background(), svcClaims), &assistantv1.RefreshReviewSummaryRequest{
		ProductId: "p1",
		ShopId:    "shop-other",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("expected PermissionDenied for internal service token, got %v", err)
	}
}

func TestGRPCRefreshReviewSummarySellerCannotOverwriteOtherShopProduct(t *testing.T) {
	cfg := config.Load()
	cfg.MinReviewsSummary = 1
	st := store.NewMemoryStore()
	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{ID: "prod-shop-a", ShopID: "shop-a", Name: "SP Shop A"},
		{ID: "prod-shop-b", ShopID: "shop-b", Name: "SP Shop B"},
	}, nil)
	svc := service.New(service.Deps{
		Config:   cfg,
		LLM:      llm.NewMockProvider(100, 200),
		Products: memRet,
		Store:    st,
	})
	srv := New(svc)

	sellerAClaims := &auth.Claims{Role: auth.RoleSeller, ShopID: "shop-a"}
	sellerAClaims.Subject = "seller-a"
	sellerACtx := auth.WithClaims(context.Background(), sellerAClaims)

	// Seller A sends ShopId="" with Shop B's ProductId -> MUST be rejected PermissionDenied!
	_, err := srv.RefreshReviewSummary(sellerACtx, &assistantv1.RefreshReviewSummaryRequest{
		ProductId: "prod-shop-b",
		ShopId:    "",
		Reviews:   []*assistantv1.ReviewInput{{ReviewId: "r-fake", Rating: 1, Comment: "Fake"}},
	})
	if status.Code(err) != codes.PermissionDenied {
		t.Fatalf("seller A refreshing shop B product with empty shop_id: want PermissionDenied, got %v", err)
	}

	// Seller A refreshing own product succeeds.
	resp, err := srv.RefreshReviewSummary(sellerACtx, &assistantv1.RefreshReviewSummaryRequest{
		ProductId: "prod-shop-a",
		ShopId:    "",
		Reviews:   []*assistantv1.ReviewInput{{ReviewId: "r-ok", Rating: 5, Comment: "Tốt"}},
	})
	if err != nil || !resp.GetSummary().GetAvailable() {
		t.Fatalf("seller A refreshing own product failed: resp=%+v err=%v", resp, err)
	}
}

func TestGRPCSupportTicketQueueRBAC(t *testing.T) {
	srv := New(&fakeBackend{})

	// Unauthenticated requests must be rejected.
	if _, err := srv.ListHandoffTickets(context.Background(), &assistantv1.ListHandoffTicketsRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauthenticated ListHandoffTickets: want Unauthenticated, got %v", err)
	}
	if _, err := srv.UpdateHandoffTicket(context.Background(), &assistantv1.UpdateHandoffTicketRequest{TicketId: "t-1", Status: "in_progress"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauthenticated UpdateHandoffTicket: want Unauthenticated, got %v", err)
	}

	// Read capability: super_admin, admin, cskh, ops allowed; buyer, seller, moderator, accountant, service token denied.
	for _, role := range []string{auth.RoleSuperAdmin, auth.RoleAdmin, auth.RoleCSKH, auth.RoleOps} {
		claims := &auth.Claims{Role: role}
		claims.Subject = "staff-" + role
		resp, err := srv.ListHandoffTickets(auth.WithClaims(context.Background(), claims), &assistantv1.ListHandoffTicketsRequest{Page: 1, PageSize: 20})
		if err != nil || resp.GetTotal() != 1 {
			t.Fatalf("role %q ListHandoffTickets: resp=%+v err=%v", role, resp, err)
		}
	}
	for _, role := range []string{auth.RoleBuyer, auth.RoleSeller, auth.RoleModerator, auth.RoleAccountant} {
		claims := &auth.Claims{Role: role}
		claims.Subject = "user-" + role
		if _, err := srv.ListHandoffTickets(auth.WithClaims(context.Background(), claims), &assistantv1.ListHandoffTicketsRequest{}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("role %q ListHandoffTickets: want PermissionDenied, got %v", role, err)
		}
	}

	// Write capability: super_admin, admin, cskh allowed; ops, moderator, accountant, buyer, seller denied.
	for _, role := range []string{auth.RoleSuperAdmin, auth.RoleAdmin, auth.RoleCSKH} {
		claims := &auth.Claims{Role: role}
		claims.Subject = "staff-" + role
		resp, err := srv.UpdateHandoffTicket(auth.WithClaims(context.Background(), claims), &assistantv1.UpdateHandoffTicketRequest{
			TicketId:       "11111111-1111-4111-8111-111111111111",
			Status:         "resolved",
			ResolutionNote: "Đã liên hệ khách hàng",
		})
		if err != nil || resp.GetTicket().GetAssignedTo() != "staff-"+role {
			t.Fatalf("role %q UpdateHandoffTicket: resp=%+v err=%v", role, resp, err)
		}
	}
	for _, role := range []string{auth.RoleOps, auth.RoleModerator, auth.RoleAccountant, auth.RoleBuyer, auth.RoleSeller} {
		claims := &auth.Claims{Role: role}
		claims.Subject = "user-" + role
		if _, err := srv.UpdateHandoffTicket(auth.WithClaims(context.Background(), claims), &assistantv1.UpdateHandoffTicketRequest{
			TicketId: "11111111-1111-4111-8111-111111111111",
			Status:   "in_progress",
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("role %q UpdateHandoffTicket: want PermissionDenied, got %v", role, err)
		}
	}

	// Service token must be rejected even with admin role.
	svcClaims := &auth.Claims{Service: "order-service", Role: auth.ServiceRole}
	svcClaims.Subject = "order-service"
	if _, err := srv.ListHandoffTickets(auth.WithClaims(context.Background(), svcClaims), &assistantv1.ListHandoffTicketsRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token ListHandoffTickets: want PermissionDenied, got %v", err)
	}
}
