package grpcserver

import (
	"context"
	"errors"
	"strings"
	"time"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// AssistantBackend is the service interface required by the gRPC server.
type AssistantBackend interface {
	Handoff(ctx context.Context, cc tools.CallContext, req service.HandoffRequest) (*service.HandoffResult, error)
	SellerReport(ctx context.Context, cc tools.CallContext, question, period string) (*service.SellerReportResult, error)
	DescribeProduct(ctx context.Context, cc tools.CallContext, req service.DescribeProductRequest) (*service.DescribeProductResult, error)
	SuggestSeo(ctx context.Context, cc tools.CallContext, req service.SuggestSeoRequest) (*service.SuggestSeoResult, error)
	SuggestSiteTemplates(ctx context.Context, cc tools.CallContext, req service.SuggestSiteTemplatesRequest) (*service.SuggestSiteTemplatesResult, error)
	DescribeSearchImage(ctx context.Context, cc tools.CallContext, clientIP string, req service.DescribeSearchImageRequest) (*service.DescribeSearchImageResult, error)
	SuggestReply(ctx context.Context, cc tools.CallContext, req service.SuggestReplyRequest) (*service.SuggestReplyResult, error)
	GetReviewSummary(ctx context.Context, productID string) (*service.ReviewSummaryResult, error)
	RefreshReviewSummary(ctx context.Context, productID, shopID string, reviews []service.ReviewInput) (*service.ReviewSummaryResult, error)
	SubmitFeedback(ctx context.Context, userID string, req service.FeedbackRequest) error
	GetSupportTicket(ctx context.Context, ticketID string) (*service.HandoffTicketRecord, error)
	ListHandoffTickets(ctx context.Context, filter service.ListHandoffTicketsFilter) (*service.ListHandoffTicketsResult, error)
	UpdateHandoffTicket(ctx context.Context, actorID string, req service.UpdateHandoffTicketRequest) (*service.HandoffTicketRecord, error)
	GetShopSettings(ctx context.Context, cc tools.CallContext) (*service.ShopSettingsResult, error)
	UpdateShopSettings(ctx context.Context, cc tools.CallContext, suggestReplyEnabled bool) (*service.ShopSettingsResult, error)
	RecordReplySuggestionFeedback(ctx context.Context, cc tools.CallContext, req service.ReplySuggestionFeedbackRequest) (*service.ReplySuggestionFeedbackResult, error)
	GetReplySuggestionStats(ctx context.Context, cc tools.CallContext, days int32) (*service.ReplySuggestionStatsResult, error)
	AdminListPolicyDocs(ctx context.Context) (*service.AdminListPolicyDocsResult, error)
	AdminUpsertPolicyDoc(ctx context.Context, actorID string, req service.AdminUpsertPolicyDocRequest) (*service.AdminUpsertPolicyDocResult, error)
	AdminDeletePolicyDoc(ctx context.Context, slug string) (*service.AdminDeletePolicyDocResult, error)
	AdminGetQualityStats(ctx context.Context, fromTime, toTime *time.Time) (*service.AdminGetQualityStatsResult, error)
	GetAssistantProfile(ctx context.Context, cc tools.CallContext) (*service.AssistantProfileRecord, error)
	UpdateAssistantProfile(ctx context.Context, cc tools.CallContext, in service.UpdateAssistantProfileInput) (*service.AssistantProfileRecord, error)
	GetPublicAssistantProfile(ctx context.Context, shopID string) (*service.PublicAssistantProfileResult, error)
	ListAssistantConversations(ctx context.Context, cc tools.CallContext, in service.ListShopConversationsInput) (*service.ListShopConversationsResult, error)
	GetAssistantConversation(ctx context.Context, cc tools.CallContext, conversationID string) (*service.GetShopConversationResult, error)
	UpdateShopHandoffTicket(ctx context.Context, cc tools.CallContext, ticketID, status string) (*service.HandoffTicketRecord, error)
	AdminListShopAssistantUsage(ctx context.Context, days, page, pageSize int32) (*service.AdminListShopAssistantUsageResult, error)
	AdminUpdateShopAssistantControls(ctx context.Context, shopID string, dailyCostLimitVND int64, knowledgeDisabled bool) (*service.AdminShopControlsResult, error)
}

// Server implements assistantv1.AssistantServiceServer.
type Server struct {
	assistantv1.UnimplementedAssistantServiceServer
	svc AssistantBackend
}

// New constructs a gRPC AssistantServiceServer.
func New(svc AssistantBackend) *Server {
	return &Server{svc: svc}
}

func (s *Server) Handoff(ctx context.Context, req *assistantv1.HandoffRequest) (*assistantv1.HandoffResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	msgs := make([]service.ChatMessage, 0, len(req.GetMessages()))
	for _, m := range req.GetMessages() {
		msgs = append(msgs, service.ChatMessage{
			Role:    m.GetRole(),
			Content: m.GetContent(),
		})
	}
	res, err := s.svc.Handoff(ctx, cc, service.HandoffRequest{
		ShopID:         req.GetShopId(),
		ConversationID: req.GetConversationId(),
		Reason:         req.GetReason(),
		Messages:       msgs,
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.HandoffResponse{
		TicketId:            res.TicketID,
		ConversationId:      res.ConversationID,
		ShopId:              res.ShopID,
		Summary:             res.Summary,
		Status:              res.Status,
		WithinBusinessHours: res.WithinBusinessHours,
		EstimatedResponse:   res.EstimatedResponse,
	}, nil
}

func (s *Server) SellerReport(ctx context.Context, req *assistantv1.SellerReportRequest) (*assistantv1.SellerReportResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.SellerReport(ctx, cc, req.GetQuestion(), req.GetPeriod())
	if err != nil {
		return nil, mapError(err)
	}
	lowStock := make([]*assistantv1.LowStockItem, 0, len(res.LowStock))
	for _, it := range res.LowStock {
		lowStock = append(lowStock, &assistantv1.LowStockItem{
			ProductId:    it.ProductID,
			ProductName:  it.ProductName,
			VariantLabel: it.VariantLabel,
			Available:    it.Available,
		})
	}
	out := &assistantv1.SellerReportResponse{
		ShopId:              res.ShopID,
		Period:              res.Period,
		Answer:              res.Answer,
		Metrics:             toProtoSellerReportMetrics(res.Metrics),
		Usage:               toProtoUsage(res.Usage),
		Intent:              res.Intent,
		LowStock:            lowStock,
		PreviousPeriodLabel: res.PreviousPeriodLabel,
	}
	if res.PreviousMetrics != nil {
		out.PreviousMetrics = toProtoSellerReportMetrics(*res.PreviousMetrics)
	}
	return out, nil
}

func toProtoSellerReportMetrics(m service.SellerReportMetrics) *assistantv1.SellerReportMetrics {
	top := make([]*assistantv1.TopProductStat, 0, len(m.TopProducts))
	for _, tp := range m.TopProducts {
		top = append(top, &assistantv1.TopProductStat{
			ProductId:   tp.ProductID,
			ProductName: tp.ProductName,
			UnitsSold:   tp.UnitsSold,
			RevenueVnd:  tp.RevenueVND,
		})
	}
	return &assistantv1.SellerReportMetrics{
		TotalOrders:         m.TotalOrders,
		CompletedOrders:     m.CompletedOrders,
		CancelledOrders:     m.CancelledOrders,
		CancelRatePct:       m.CancelRatePct,
		GrossRevenueVnd:     m.GrossRevenueVND,
		AvailableBalanceVnd: m.AvailableBalanceVND,
		PendingBalanceVnd:   m.PendingBalanceVND,
		TopProducts:         top,
	}
}

func (s *Server) DescribeProduct(ctx context.Context, req *assistantv1.DescribeProductRequest) (*assistantv1.DescribeProductResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.DescribeProduct(ctx, cc, service.DescribeProductRequest{
		Name:       req.GetName(),
		Category:   req.GetCategory(),
		Attributes: req.GetAttributes(),
		PriceVND:   req.GetPriceVnd(),
		Tone:       req.GetTone(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.DescribeProductResponse{
		TitleSuggestion: res.TitleSuggestion,
		Description:     res.Description,
		Highlights:      res.Highlights,
		AiGenerated:     res.AIGenerated,
		Usage:           toProtoUsage(res.Usage),
	}, nil
}

func (s *Server) SuggestSeo(ctx context.Context, req *assistantv1.SuggestSeoRequest) (*assistantv1.SuggestSeoResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.SuggestSeo(ctx, cc, service.SuggestSeoRequest{
		ShopName:     req.GetShopName(),
		PageTitle:    req.GetPageTitle(),
		Summary:      req.GetSummary(),
		ProductNames: req.GetProductNames(),
		Keywords:     req.GetKeywords(),
		SeenTitles:   req.GetSeenTitles(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	suggestions := make([]*assistantv1.SeoSuggestion, 0, len(res.Suggestions))
	for _, sug := range res.Suggestions {
		suggestions = append(suggestions, &assistantv1.SeoSuggestion{Title: sug.Title, Description: sug.Description})
	}
	return &assistantv1.SuggestSeoResponse{
		Suggestions: suggestions,
		AiGenerated: res.AIGenerated,
		Usage:       toProtoUsage(res.Usage),
	}, nil
}

func (s *Server) SuggestSiteTemplates(ctx context.Context, req *assistantv1.SuggestSiteTemplatesRequest) (*assistantv1.SuggestSiteTemplatesResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.SuggestSiteTemplates(ctx, cc, service.SuggestSiteTemplatesRequest{
		ShopName:        req.GetShopName(),
		Description:     req.GetDescription(),
		Style:           req.GetStyle(),
		SeenTemplateIDs: req.GetSeenTemplateIds(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	suggestions := make([]*assistantv1.SiteTemplateSuggestion, 0, len(res.Suggestions))
	for _, sug := range res.Suggestions {
		suggestions = append(suggestions, &assistantv1.SiteTemplateSuggestion{
			TemplateId:   sug.TemplateID,
			Reason:       sug.Reason,
			Tagline:      sug.Tagline,
			HeroTitle:    sug.HeroTitle,
			HeroSubtitle: sug.HeroSubtitle,
			AccentColor:  sug.AccentColor,
		})
	}
	return &assistantv1.SuggestSiteTemplatesResponse{
		Suggestions: suggestions,
		AiGenerated: res.AIGenerated,
		Usage:       toProtoUsage(res.Usage),
	}, nil
}

// DescribeSearchImage is public: visitors who are not signed in are limited by client IP.
// The image must never be logged.
func (s *Server) DescribeSearchImage(ctx context.Context, req *assistantv1.DescribeSearchImageRequest) (*assistantv1.DescribeSearchImageResponse, error) {
	var cc tools.CallContext
	if _, ok := auth.ClaimsFromContext(ctx); ok {
		var err error
		if cc, err = requireAuthCallContext(ctx); err != nil {
			return nil, err
		}
	}
	categories := make([]service.SearchImageCategory, 0, len(req.GetCategories()))
	for _, c := range req.GetCategories() {
		categories = append(categories, service.SearchImageCategory{Slug: c.GetSlug(), Name: c.GetName()})
	}
	res, err := s.svc.DescribeSearchImage(ctx, cc, clientIPFromMetadata(ctx), service.DescribeSearchImageRequest{
		ShopID:     req.GetShopId(),
		Image:      req.GetImage(),
		Categories: categories,
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.DescribeSearchImageResponse{
		Status:       res.Status,
		Queries:      res.Queries,
		CategorySlug: res.CategorySlug,
		Usage:        toProtoUsage(res.Usage),
	}, nil
}

func (s *Server) SuggestReply(ctx context.Context, req *assistantv1.SuggestReplyRequest) (*assistantv1.SuggestReplyResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	history := make([]service.ChatHistoryMessage, 0, len(req.GetHistory()))
	for _, h := range req.GetHistory() {
		history = append(history, service.ChatHistoryMessage{
			Sender: h.GetSender(),
			Body:   h.GetBody(),
		})
	}
	res, err := s.svc.SuggestReply(ctx, cc, service.SuggestReplyRequest{
		ConversationID:  req.GetConversationId(),
		ProductID:       req.GetProductId(),
		CustomerMessage: req.GetCustomerMessage(),
		History:         history,
	})
	if err != nil {
		return nil, mapError(err)
	}
	suggestions := make([]*assistantv1.ReplySuggestion, 0, len(res.Suggestions))
	for _, sug := range res.Suggestions {
		suggestions = append(suggestions, &assistantv1.ReplySuggestion{
			Id:   sug.ID,
			Text: sug.Text,
			Tone: sug.Tone,
		})
	}
	return &assistantv1.SuggestReplyResponse{
		Suggestions:       suggestions,
		NeedsMoreInfo:     res.NeedsMoreInfo,
		InjectionDetected: res.InjectionDetected,
		AiGenerated:       res.AIGenerated,
		Usage:             toProtoUsage(res.Usage),
		SuggestionId:      res.SuggestionID,
	}, nil
}

func (s *Server) GetReviewSummary(ctx context.Context, req *assistantv1.GetReviewSummaryRequest) (*assistantv1.GetReviewSummaryResponse, error) {
	res, err := s.svc.GetReviewSummary(ctx, req.GetProductId())
	if err != nil {
		return nil, mapError(err)
	}
	return toProtoReviewSummary(res), nil
}

func (s *Server) RefreshReviewSummary(ctx context.Context, req *assistantv1.RefreshReviewSummaryRequest) (*assistantv1.RefreshReviewSummaryResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasRole(claims, auth.RoleSeller) && !auth.HasCapability(claims, auth.CapProductsReview) {
		return nil, status.Error(codes.PermissionDenied, "only seller or authorized staff can refresh review summaries")
	}
	shopID := strings.TrimSpace(req.GetShopId())
	if strings.EqualFold(claims.Role, "seller") {
		if claims.ShopID == "" {
			return nil, status.Error(codes.PermissionDenied, "seller shop claim missing")
		}
		if shopID != "" && shopID != claims.ShopID {
			return nil, status.Error(codes.PermissionDenied, "cannot refresh reviews for another shop")
		}
		shopID = claims.ShopID
	}

	revs := make([]service.ReviewInput, 0, len(req.GetReviews()))
	for _, r := range req.GetReviews() {
		revs = append(revs, service.ReviewInput{
			ReviewID: r.GetReviewId(),
			Rating:   r.GetRating(),
			Comment:  r.GetComment(),
		})
	}
	res, err := s.svc.RefreshReviewSummary(ctx, req.GetProductId(), shopID, revs)
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.RefreshReviewSummaryResponse{
		Summary: toProtoReviewSummary(res),
	}, nil
}

func (s *Server) SubmitFeedback(ctx context.Context, req *assistantv1.SubmitFeedbackRequest) (*assistantv1.SubmitFeedbackResponse, error) {
	userID := ""
	if claims, ok := auth.ClaimsFromContext(ctx); ok {
		userID = claims.UserID()
	}
	err := s.svc.SubmitFeedback(ctx, userID, service.FeedbackRequest{
		ConversationID: req.GetConversationId(),
		MessageID:      req.GetMessageId(),
		Helpful:        req.GetHelpful(),
		Comment:        req.GetComment(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.SubmitFeedbackResponse{Ok: true}, nil
}

func (s *Server) GetSupportTicket(ctx context.Context, req *assistantv1.GetSupportTicketRequest) (*assistantv1.GetSupportTicketResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapSupportTicketsRead) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to read support ticket")
	}
	ticket, err := s.svc.GetSupportTicket(ctx, req.GetTicketId())
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.GetSupportTicketResponse{
		Ticket: toProtoHandoffTicket(*ticket),
	}, nil
}

func (s *Server) ListHandoffTickets(ctx context.Context, req *assistantv1.ListHandoffTicketsRequest) (*assistantv1.ListHandoffTicketsResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapSupportTicketsRead) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to list support tickets")
	}
	res, err := s.svc.ListHandoffTickets(ctx, service.ListHandoffTicketsFilter{
		Status:     req.GetStatus(),
		ShopID:     req.GetShopId(),
		AssignedTo: req.GetAssignedTo(),
		Page:       req.GetPage(),
		PageSize:   req.GetPageSize(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	items := make([]*assistantv1.HandoffTicketItem, 0, len(res.Items))
	for _, it := range res.Items {
		items = append(items, toProtoHandoffTicket(it))
	}
	return &assistantv1.ListHandoffTicketsResponse{
		Items:    items,
		Total:    res.Total,
		Page:     res.Page,
		PageSize: res.PageSize,
	}, nil
}

func (s *Server) UpdateHandoffTicket(ctx context.Context, req *assistantv1.UpdateHandoffTicketRequest) (*assistantv1.UpdateHandoffTicketResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapSupportTicketsWrite) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to update support tickets")
	}
	updated, err := s.svc.UpdateHandoffTicket(ctx, claims.UserID(), service.UpdateHandoffTicketRequest{
		TicketID:       req.GetTicketId(),
		Status:         req.GetStatus(),
		AssignedTo:     req.GetAssignedTo(),
		ResolutionNote: req.GetResolutionNote(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.UpdateHandoffTicketResponse{
		Ticket: toProtoHandoffTicket(*updated),
	}, nil
}

func (s *Server) GetShopSettings(ctx context.Context, _ *assistantv1.GetShopSettingsRequest) (*assistantv1.GetShopSettingsResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.GetShopSettings(ctx, cc)
	if err != nil {
		return nil, mapError(err)
	}
	out := &assistantv1.GetShopSettingsResponse{
		ShopId:              res.ShopID,
		SuggestReplyEnabled: res.SuggestReplyEnabled,
	}
	if !res.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(res.UpdatedAt)
	}
	return out, nil
}

func (s *Server) UpdateShopSettings(ctx context.Context, req *assistantv1.UpdateShopSettingsRequest) (*assistantv1.UpdateShopSettingsResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.UpdateShopSettings(ctx, cc, req.GetSuggestReplyEnabled())
	if err != nil {
		return nil, mapError(err)
	}
	out := &assistantv1.UpdateShopSettingsResponse{
		ShopId:              res.ShopID,
		SuggestReplyEnabled: res.SuggestReplyEnabled,
	}
	if !res.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(res.UpdatedAt)
	}
	return out, nil
}

func (s *Server) RecordReplySuggestionFeedback(ctx context.Context, req *assistantv1.RecordReplySuggestionFeedbackRequest) (*assistantv1.RecordReplySuggestionFeedbackResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.RecordReplySuggestionFeedback(ctx, cc, service.ReplySuggestionFeedbackRequest{
		SuggestionID:     req.GetSuggestionId(),
		Outcome:          protoOutcomeToString(req.GetOutcome()),
		SelectedOptionID: req.GetSelectedOptionId(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.RecordReplySuggestionFeedbackResponse{
		Ok:              res.OK,
		SuggestionId:    res.SuggestionID,
		Outcome:         stringToProtoOutcome(res.Outcome),
		AlreadyRecorded: res.AlreadyRecorded,
	}, nil
}

func (s *Server) GetReplySuggestionStats(ctx context.Context, req *assistantv1.GetReplySuggestionStatsRequest) (*assistantv1.GetReplySuggestionStatsResponse, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.GetReplySuggestionStats(ctx, cc, req.GetDays())
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.GetReplySuggestionStatsResponse{
		ShopId:           res.ShopID,
		TotalSuggestions: res.TotalSuggestions,
		AcceptedCount:    res.AcceptedCount,
		EditedCount:      res.EditedCount,
		DismissedCount:   res.DismissedCount,
		AdoptionRatePct:  res.AdoptionRatePct,
	}, nil
}

func (s *Server) AdminListPolicyDocs(ctx context.Context, _ *assistantv1.AdminListPolicyDocsRequest) (*assistantv1.AdminListPolicyDocsResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapAssistantPoliciesRead) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to read assistant policy documents")
	}
	res, err := s.svc.AdminListPolicyDocs(ctx)
	if err != nil {
		return nil, mapError(err)
	}
	docs := make([]*assistantv1.PolicyDoc, 0, len(res.Docs))
	for _, d := range res.Docs {
		docs = append(docs, toProtoPolicyDoc(d))
	}
	out := &assistantv1.AdminListPolicyDocsResponse{
		Docs: docs,
	}
	if !res.RAGReloadedAt.IsZero() {
		out.RagReloadedAt = timestamppb.New(res.RAGReloadedAt)
	}
	return out, nil
}

func (s *Server) AdminUpsertPolicyDoc(ctx context.Context, req *assistantv1.AdminUpsertPolicyDocRequest) (*assistantv1.AdminUpsertPolicyDocResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapAssistantPoliciesWrite) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to write assistant policy documents")
	}
	res, err := s.svc.AdminUpsertPolicyDoc(ctx, claims.UserID(), service.AdminUpsertPolicyDocRequest{
		Slug:         req.GetSlug(),
		Title:        req.GetTitle(),
		BodyMarkdown: req.GetBodyMarkdown(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.AdminUpsertPolicyDocResponse{
		Doc:         toProtoPolicyDoc(res.Doc),
		Created:     res.Created,
		RagReloaded: res.RAGReloaded,
	}, nil
}

func (s *Server) AdminDeletePolicyDoc(ctx context.Context, req *assistantv1.AdminDeletePolicyDocRequest) (*assistantv1.AdminDeletePolicyDocResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapAssistantPoliciesWrite) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to delete assistant policy documents")
	}
	res, err := s.svc.AdminDeletePolicyDoc(ctx, req.GetSlug())
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.AdminDeletePolicyDocResponse{
		Ok:          res.OK,
		RagReloaded: res.RAGReloaded,
	}, nil
}

func (s *Server) AdminGetQualityStats(ctx context.Context, req *assistantv1.AdminGetQualityStatsRequest) (*assistantv1.AdminGetQualityStatsResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapSupportTicketsRead) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to view assistant quality stats")
	}
	var fromTime, toTime *time.Time
	if req.GetFromTime() != nil {
		t := req.GetFromTime().AsTime().UTC()
		fromTime = &t
	}
	if req.GetToTime() != nil {
		t := req.GetToTime().AsTime().UTC()
		toTime = &t
	}
	res, err := s.svc.AdminGetQualityStats(ctx, fromTime, toTime)
	if err != nil {
		return nil, mapError(err)
	}
	buckets := make([]*assistantv1.QualityStatsBucket, 0, len(res.Buckets))
	for _, b := range res.Buckets {
		pb := &assistantv1.QualityStatsBucket{
			PromptVersion:               b.PromptVersion,
			Model:                       b.Model,
			TotalFeedback:               b.TotalFeedback,
			HelpfulCount:                b.HelpfulCount,
			UnhelpfulCount:              b.UnhelpfulCount,
			HelpfulRatePct:              b.HelpfulRatePct,
			HasEval:                     b.HasEval,
			LatestEvalPassRate:          b.LatestEvalPassRate,
			LatestEvalRecallAtK:         b.LatestEvalRecallAtK,
			LatestEvalMrr:               b.LatestEvalMRR,
			LatestEvalHallucinationRate: b.LatestEvalHallucinationRate,
		}
		if !b.LatestEvalAt.IsZero() {
			pb.LatestEvalAt = timestamppb.New(b.LatestEvalAt)
		}
		buckets = append(buckets, pb)
	}
	return &assistantv1.AdminGetQualityStatsResponse{
		FromTime:              timestamppb.New(res.FromTime),
		ToTime:                timestamppb.New(res.ToTime),
		TotalFeedback:         res.TotalFeedback,
		HelpfulCount:          res.HelpfulCount,
		OverallHelpfulRatePct: res.OverallHelpfulRatePct,
		Buckets:               buckets,
		PromptVersion:         res.PromptVersion,
		Model:                 res.Model,
		Effort:                res.Effort,
		FallbackModel:         res.FallbackModel,
	}, nil
}

func (s *Server) GetAssistantProfile(ctx context.Context, _ *assistantv1.GetAssistantProfileRequest) (*assistantv1.GetAssistantProfileResponse, error) {
	cc, err := requireVerifiedSellerCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.GetAssistantProfile(ctx, cc)
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.GetAssistantProfileResponse{
		Profile: toProtoAssistantProfile(res),
	}, nil
}

func (s *Server) UpdateAssistantProfile(ctx context.Context, req *assistantv1.UpdateAssistantProfileRequest) (*assistantv1.UpdateAssistantProfileResponse, error) {
	cc, err := requireVerifiedSellerCallContext(ctx)
	if err != nil {
		return nil, err
	}
	p := req.GetProfile()
	if p == nil {
		return nil, status.Error(codes.InvalidArgument, "profile: Thiếu thông tin hồ sơ trợ lý.")
	}
	knowledge := make([]service.ShopKnowledgeItemRecord, 0, len(p.GetKnowledge()))
	for _, k := range p.GetKnowledge() {
		if k == nil {
			continue
		}
		knowledge = append(knowledge, service.ShopKnowledgeItemRecord{
			ID:       k.GetId(),
			Category: k.GetCategory(),
			Question: k.GetQuestion(),
			Answer:   k.GetAnswer(),
			Enabled:  k.GetEnabled(),
		})
	}
	res, err := s.svc.UpdateAssistantProfile(ctx, cc, service.UpdateAssistantProfileInput{
		Enabled:             p.GetEnabled(),
		DisplayName:         p.GetDisplayName(),
		Greeting:            p.GetGreeting(),
		Tone:                protoToneToString(p.GetTone()),
		StarterPrompts:      p.GetStarterPrompts(),
		HandoffPresetTopics: p.GetHandoffPresetTopics(),
		HandoffCustomTopics: p.GetHandoffCustomTopics(),
		Knowledge:           knowledge,
	})
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.UpdateAssistantProfileResponse{
		Profile: toProtoAssistantProfile(res),
	}, nil
}

func (s *Server) GetPublicAssistantProfile(ctx context.Context, req *assistantv1.GetPublicAssistantProfileRequest) (*assistantv1.GetPublicAssistantProfileResponse, error) {
	res, err := s.svc.GetPublicAssistantProfile(ctx, req.GetShopId())
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.GetPublicAssistantProfileResponse{
		Enabled:        res.Enabled,
		DisplayName:    res.DisplayName,
		Greeting:       res.Greeting,
		StarterPrompts: res.StarterPrompts,
	}, nil
}

func (s *Server) ListAssistantConversations(ctx context.Context, req *assistantv1.ListAssistantConversationsRequest) (*assistantv1.ListAssistantConversationsResponse, error) {
	cc, err := requireVerifiedSellerCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.ListAssistantConversations(ctx, cc, service.ListShopConversationsInput{
		Filter:   req.GetFilter(),
		Days:     req.GetDays(),
		Page:     req.GetPage(),
		PageSize: req.GetPageSize(),
	})
	if err != nil {
		return nil, mapError(err)
	}
	items := make([]*assistantv1.AssistantConversationSummary, 0, len(res.Items))
	for _, it := range res.Items {
		items = append(items, toProtoConversationSummary(it))
	}
	return &assistantv1.ListAssistantConversationsResponse{
		Items:    items,
		Total:    res.Total,
		Page:     res.Page,
		PageSize: res.PageSize,
		Stats: &assistantv1.AssistantShopStats{
			Conversations:  res.Stats.Conversations,
			HandedOff:      res.Stats.HandedOff,
			HandoffRatePct: res.Stats.HandoffRatePct,
			FeedbackTotal:  res.Stats.FeedbackTotal,
			Helpful:        res.Stats.Helpful,
			HelpfulRatePct: res.Stats.HelpfulRatePct,
			Blocked:        res.Stats.Blocked,
		},
	}, nil
}

func (s *Server) GetAssistantConversation(ctx context.Context, req *assistantv1.GetAssistantConversationRequest) (*assistantv1.GetAssistantConversationResponse, error) {
	cc, err := requireVerifiedSellerCallContext(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.GetAssistantConversation(ctx, cc, req.GetConversationId())
	if err != nil {
		return nil, mapError(err)
	}
	msgs := make([]*assistantv1.AssistantTranscriptMessage, 0, len(res.Messages))
	for _, m := range res.Messages {
		pm := &assistantv1.AssistantTranscriptMessage{
			Id:       m.ID,
			Role:     m.Role,
			Content:  m.Content,
			Feedback: m.Feedback,
		}
		if !m.CreatedAt.IsZero() {
			pm.CreatedAt = timestamppb.New(m.CreatedAt)
		}
		msgs = append(msgs, pm)
	}
	return &assistantv1.GetAssistantConversationResponse{
		Conversation: toProtoConversationSummary(res.Conversation),
		Messages:     msgs,
	}, nil
}

func (s *Server) UpdateShopHandoffTicket(ctx context.Context, req *assistantv1.UpdateShopHandoffTicketRequest) (*assistantv1.UpdateShopHandoffTicketResponse, error) {
	cc, err := requireVerifiedSellerCallContext(ctx)
	if err != nil {
		return nil, err
	}
	updated, err := s.svc.UpdateShopHandoffTicket(ctx, cc, req.GetTicketId(), req.GetStatus())
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.UpdateShopHandoffTicketResponse{
		Ticket: toProtoHandoffTicket(*updated),
	}, nil
}

func (s *Server) AdminListShopAssistantUsage(ctx context.Context, req *assistantv1.AdminListShopAssistantUsageRequest) (*assistantv1.AdminListShopAssistantUsageResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapAssistantPoliciesRead) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to read shop assistant usage")
	}
	res, err := s.svc.AdminListShopAssistantUsage(ctx, req.GetDays(), req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, mapError(err)
	}
	items := make([]*assistantv1.ShopAssistantUsage, 0, len(res.Items))
	for _, it := range res.Items {
		items = append(items, &assistantv1.ShopAssistantUsage{
			ShopId:            it.ShopID,
			ShopName:          it.ShopName,
			Conversations:     it.Conversations,
			Requests:          it.Requests,
			CostVnd:           it.CostVND,
			TodayCostVnd:      it.TodayCostVND,
			DailyCostLimitVnd: it.DailyCostLimitVND,
			DislikedRatePct:   it.DislikedRatePct,
			Blocked:           it.Blocked,
			KnowledgeItems:    it.KnowledgeItems,
			KnowledgeDisabled: it.KnowledgeDisabled,
		})
	}
	return &assistantv1.AdminListShopAssistantUsageResponse{
		Items:                    items,
		Total:                    res.Total,
		Page:                     res.Page,
		PageSize:                 res.PageSize,
		DefaultDailyCostLimitVnd: res.DefaultDailyCostLimitVND,
	}, nil
}

func (s *Server) AdminUpdateShopAssistantControls(ctx context.Context, req *assistantv1.AdminUpdateShopAssistantControlsRequest) (*assistantv1.AdminUpdateShopAssistantControlsResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasCapability(claims, auth.CapAssistantPoliciesWrite) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to update shop assistant controls")
	}
	res, err := s.svc.AdminUpdateShopAssistantControls(ctx, req.GetShopId(), req.GetDailyCostLimitVnd(), req.GetKnowledgeDisabled())
	if err != nil {
		return nil, mapError(err)
	}
	return &assistantv1.AdminUpdateShopAssistantControlsResponse{
		ShopId:            res.ShopID,
		DailyCostLimitVnd: res.DailyCostLimitVND,
		KnowledgeDisabled: res.KnowledgeDisabled,
	}, nil
}

func requireVerifiedSellerCallContext(ctx context.Context) (tools.CallContext, error) {
	cc, err := requireAuthCallContext(ctx)
	if err != nil {
		return tools.CallContext{}, err
	}
	if !strings.EqualFold(cc.UserRole, "seller") || strings.TrimSpace(cc.SellerShopID) == "" {
		return tools.CallContext{}, status.Error(codes.PermissionDenied, "Chỉ người bán đã xác thực cửa hàng mới có quyền truy cập.")
	}
	return cc, nil
}

func protoToneToString(t assistantv1.AssistantTone) string {
	switch t {
	case assistantv1.AssistantTone_ASSISTANT_TONE_FRIENDLY:
		return "friendly"
	case assistantv1.AssistantTone_ASSISTANT_TONE_FORMAL, assistantv1.AssistantTone_ASSISTANT_TONE_UNSPECIFIED:
		return "formal"
	default:
		return "invalid"
	}
}

func stringToProtoTone(s string) assistantv1.AssistantTone {
	if strings.EqualFold(strings.TrimSpace(s), "friendly") {
		return assistantv1.AssistantTone_ASSISTANT_TONE_FRIENDLY
	}
	return assistantv1.AssistantTone_ASSISTANT_TONE_FORMAL
}

func toProtoAssistantProfile(p *service.AssistantProfileRecord) *assistantv1.AssistantProfile {
	if p == nil {
		return &assistantv1.AssistantProfile{}
	}
	knowledge := make([]*assistantv1.ShopKnowledgeItem, 0, len(p.Knowledge))
	for _, k := range p.Knowledge {
		knowledge = append(knowledge, &assistantv1.ShopKnowledgeItem{
			Id:       k.ID,
			Category: k.Category,
			Question: k.Question,
			Answer:   k.Answer,
			Enabled:  k.Enabled,
		})
	}
	out := &assistantv1.AssistantProfile{
		ShopId:                   p.ShopID,
		Enabled:                  p.Enabled,
		DisplayName:              p.DisplayName,
		Greeting:                 p.Greeting,
		Tone:                     stringToProtoTone(p.Tone),
		StarterPrompts:           p.StarterPrompts,
		HandoffPresetTopics:      p.HandoffPresetTopics,
		HandoffCustomTopics:      p.HandoffCustomTopics,
		Knowledge:                knowledge,
		KnowledgeDisabledByAdmin: p.KnowledgeDisabledByAdmin,
	}
	if !p.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(p.UpdatedAt)
	}
	return out
}

func toProtoConversationSummary(s service.ShopConversationSummaryRecord) *assistantv1.AssistantConversationSummary {
	out := &assistantv1.AssistantConversationSummary{
		Id:            s.ID,
		CustomerLabel: s.CustomerLabel,
		FirstQuestion: s.FirstQuestion,
		MessageCount:  s.MessageCount,
		HandedOff:     s.HandedOff,
		TicketId:      s.TicketID,
		TicketCode:    s.TicketCode,
		TicketStatus:  s.TicketStatus,
		Disliked:      s.Disliked,
		Blocked:       s.Blocked,
	}
	if !s.StartedAt.IsZero() {
		out.StartedAt = timestamppb.New(s.StartedAt)
	}
	if !s.LastMessageAt.IsZero() {
		out.LastMessageAt = timestamppb.New(s.LastMessageAt)
	}
	return out
}

func protoOutcomeToString(o assistantv1.ReplySuggestionOutcome) string {
	switch o {
	case assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_ACCEPTED:
		return "accepted"
	case assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_EDITED:
		return "edited"
	case assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_DISMISSED:
		return "dismissed"
	default:
		return ""
	}
}

func stringToProtoOutcome(s string) assistantv1.ReplySuggestionOutcome {
	switch s {
	case "accepted":
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_ACCEPTED
	case "edited":
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_EDITED
	case "dismissed":
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_DISMISSED
	default:
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_UNSPECIFIED
	}
}

// requireAuthCallContext extracts verified JWT claims & raw Bearer token ONLY from
// auth.ClaimsFromContext / auth.RawTokenFromContext (never plain gRPC metadata).
func requireAuthCallContext(ctx context.Context) (tools.CallContext, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return tools.CallContext{}, status.Error(codes.Unauthenticated, "authentication required")
	}
	rawBearer := auth.RawTokenFromContext(ctx)
	if strings.TrimSpace(rawBearer) == "" {
		return tools.CallContext{}, status.Error(codes.Unauthenticated, "end-user bearer token required")
	}
	return tools.CallContext{
		UserID:       claims.UserID(),
		UserRole:     claims.Role,
		SellerShopID: claims.ShopID,
		RawBearer:    rawBearer,
	}, nil
}

// clientIPFromMetadata returns the client IP that the gateway resolved, or "" when absent.
func clientIPFromMetadata(ctx context.Context) string {
	if v := metadata.ValueFromIncomingContext(ctx, "x-client-ip"); len(v) > 0 {
		return strings.TrimSpace(v[0])
	}
	return ""
}

func grpcErrorMessage(err error) string {
	var de *service.DomainError
	if errors.As(err, &de) && de.Code != "" {
		switch de.Code {
		case "INVALID_POLICY_SLUG", "POLICY_BODY_TOO_LARGE", "POLICY_DOC_NOT_FOUND", "INVALID_DATE_RANGE", "GUARDRAIL_BLOCKED", "BANNED_CONTENT", "MODERATION_UNAVAILABLE", "SHOP_BUDGET_EXCEEDED", "ABUSE_LOCKED":
			if de.Message != "" {
				return de.Code + ": " + de.Message
			}
			return de.Code
		}
	}
	return err.Error()
}

func mapError(err error) error {
	msg := grpcErrorMessage(err)
	switch {
	case errors.Is(err, service.ErrUnauthorized):
		return status.Error(codes.Unauthenticated, msg)
	case errors.Is(err, service.ErrForbidden):
		return status.Error(codes.PermissionDenied, msg)
	case errors.Is(err, service.ErrInvalidArgument):
		return status.Error(codes.InvalidArgument, msg)
	case errors.Is(err, service.ErrRateLimited), errors.Is(err, service.ErrBudgetExceeded), errors.Is(err, service.ErrAbuseLocked):
		return status.Error(codes.ResourceExhausted, msg)
	case errors.Is(err, service.ErrNotFound):
		return status.Error(codes.NotFound, msg)
	case errors.Is(err, service.ErrFailedPrecondition):
		return status.Error(codes.FailedPrecondition, msg)
	case errors.Is(err, service.ErrUnavailable):
		return status.Error(codes.Unavailable, msg)
	default:
		return status.Error(codes.Internal, "internal assistant error")
	}
}

func toProtoUsage(u llm.Usage) *assistantv1.UsageMetrics {
	return &assistantv1.UsageMetrics{
		InputTokens:  int32(u.InputTokens),
		OutputTokens: int32(u.OutputTokens),
		TotalTokens:  int32(u.TotalTokens),
		CostVnd:      u.CostVND,
	}
}

func toProtoReviewSummary(res *service.ReviewSummaryResult) *assistantv1.GetReviewSummaryResponse {
	if res == nil {
		return &assistantv1.GetReviewSummaryResponse{}
	}
	out := &assistantv1.GetReviewSummaryResponse{
		ProductId:          res.ProductID,
		Available:          res.Available,
		ReviewCount:        res.ReviewCount,
		MinReviewsRequired: res.MinReviewsRequired,
		AverageRating:      res.AverageRating,
		Summary:            res.Summary,
		Pros:               res.Pros,
		Cons:               res.Cons,
		AiGenerated:        res.AIGenerated,
	}
	if !res.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(res.UpdatedAt)
	}
	return out
}

func toProtoHandoffTicket(t service.HandoffTicketRecord) *assistantv1.HandoffTicketItem {
	item := &assistantv1.HandoffTicketItem{
		Id:                 t.ID,
		TicketCode:         t.TicketCode,
		UserId:             t.UserID,
		ShopId:             t.ShopID,
		ConversationId:     t.ConversationID,
		ChatConversationId: t.ChatConversationID,
		Reason:             t.Reason,
		Summary:            t.Summary,
		Status:             t.Status,
		AssignedTo:         t.AssignedTo,
		ResolutionNote:     t.ResolutionNote,
	}
	if !t.CreatedAt.IsZero() {
		item.CreatedAt = timestamppb.New(t.CreatedAt)
	}
	if !t.UpdatedAt.IsZero() {
		item.UpdatedAt = timestamppb.New(t.UpdatedAt)
	}
	if t.ClosedAt != nil && !t.ClosedAt.IsZero() {
		item.ClosedAt = timestamppb.New(*t.ClosedAt)
	}
	return item
}

func toProtoPolicyDoc(d service.PolicyDocRecord) *assistantv1.PolicyDoc {
	out := &assistantv1.PolicyDoc{
		Slug:         d.Slug,
		Title:        d.Title,
		BodyMarkdown: d.BodyMarkdown,
		UpdatedBy:    d.UpdatedBy,
		Source:       d.Source,
	}
	if !d.CreatedAt.IsZero() {
		out.CreatedAt = timestamppb.New(d.CreatedAt)
	}
	if !d.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(d.UpdatedAt)
	}
	return out
}
