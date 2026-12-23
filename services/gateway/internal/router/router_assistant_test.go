package router

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
	"github.com/prometheus/client_golang/prometheus"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type fakeAssistantClient struct {
	assistantv1.AssistantServiceClient
	lastMD           metadata.MD
	lastHandoffReq   *assistantv1.HandoffRequest
	lastReportReq    *assistantv1.SellerReportRequest
	lastDescribeReq  *assistantv1.DescribeProductRequest
	lastSuggestReq   *assistantv1.SuggestReplyRequest
	lastSeoReq       *assistantv1.SuggestSeoRequest
	lastSiteReq      *assistantv1.SuggestSiteTemplatesRequest
	siteErr          error
	lastImageReq     *assistantv1.DescribeSearchImageRequest
	imageResp        *assistantv1.DescribeSearchImageResponse
	imageErr         error
	lastReviewProdID string
	lastListTickets  *assistantv1.ListHandoffTicketsRequest
	lastUpdateTicket *assistantv1.UpdateHandoffTicketRequest
	reviewCalls      int
	reviewResp       *assistantv1.GetReviewSummaryResponse
}

func (f *fakeAssistantClient) Handoff(ctx context.Context, in *assistantv1.HandoffRequest, _ ...grpc.CallOption) (*assistantv1.HandoffResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastHandoffReq = in
	return &assistantv1.HandoffResponse{
		TicketId:            "tkt-1",
		ConversationId:      "chat-conv-1",
		ShopId:              in.GetShopId(),
		Summary:             "Tóm tắt yêu cầu hỗ trợ",
		Status:              "transferred",
		WithinBusinessHours: true,
		EstimatedResponse:   "5-15 phút",
	}, nil
}

func (f *fakeAssistantClient) SellerReport(ctx context.Context, in *assistantv1.SellerReportRequest, _ ...grpc.CallOption) (*assistantv1.SellerReportResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastReportReq = in
	return &assistantv1.SellerReportResponse{
		ShopId: "shop-42",
		Period: in.GetPeriod(),
		Answer: "Doanh thu tuần này đạt 4.500.000đ.",
		Metrics: &assistantv1.SellerReportMetrics{
			TotalOrders:         12,
			CompletedOrders:     9,
			CancelledOrders:     1,
			CancelRatePct:       8.33,
			GrossRevenueVnd:     4500000,
			AvailableBalanceVnd: 3200000,
			PendingBalanceVnd:   1100000,
			TopProducts: []*assistantv1.TopProductStat{
				{ProductId: "prod-1", ProductName: "Áo thun Cotton", UnitsSold: 5, RevenueVnd: 1500000},
			},
		},
		Usage: &assistantv1.UsageMetrics{InputTokens: 100, OutputTokens: 80, TotalTokens: 180, CostVnd: 190},
	}, nil
}

func (f *fakeAssistantClient) DescribeProduct(ctx context.Context, in *assistantv1.DescribeProductRequest, _ ...grpc.CallOption) (*assistantv1.DescribeProductResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastDescribeReq = in
	return &assistantv1.DescribeProductResponse{
		TitleSuggestion: in.GetName(),
		Description:     "Mô tả sản phẩm chuẩn tiếng Việt.",
		Highlights:      []string{"Cotton 220gsm", "Thoáng mát"},
		AiGenerated:     true,
		Usage:           &assistantv1.UsageMetrics{InputTokens: 80, OutputTokens: 120, TotalTokens: 200, CostVnd: 259},
	}, nil
}

func (f *fakeAssistantClient) SuggestSeo(ctx context.Context, in *assistantv1.SuggestSeoRequest, _ ...grpc.CallOption) (*assistantv1.SuggestSeoResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastSeoReq = in
	return &assistantv1.SuggestSeoResponse{
		Suggestions: []*assistantv1.SeoSuggestion{{Title: "Áo thun Cotton | Xưởng Dệt", Description: "Áo thun may tại xưởng."}},
		AiGenerated: true,
	}, nil
}

func (f *fakeAssistantClient) SuggestSiteTemplates(ctx context.Context, in *assistantv1.SuggestSiteTemplatesRequest, _ ...grpc.CallOption) (*assistantv1.SuggestSiteTemplatesResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastSiteReq = in
	if f.siteErr != nil {
		return nil, f.siteErr
	}
	return &assistantv1.SuggestSiteTemplatesResponse{
		Suggestions: []*assistantv1.SiteTemplateSuggestion{{TemplateId: "editorial", Reason: "Ảnh lớn", Tagline: "Áo thun", HeroTitle: "Xin chào", HeroSubtitle: "Áo thun may tại xưởng.", AccentColor: "#1F5E4B"}},
		AiGenerated: true,
	}, nil
}

func (f *fakeAssistantClient) DescribeSearchImage(ctx context.Context, in *assistantv1.DescribeSearchImageRequest, _ ...grpc.CallOption) (*assistantv1.DescribeSearchImageResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastImageReq = in
	return f.imageResp, f.imageErr
}

func (f *fakeAssistantClient) SuggestReply(ctx context.Context, in *assistantv1.SuggestReplyRequest, _ ...grpc.CallOption) (*assistantv1.SuggestReplyResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastSuggestReq = in
	return &assistantv1.SuggestReplyResponse{
		Suggestions: []*assistantv1.ReplySuggestion{
			{Id: "s1", Text: "Dạ cao 1m72 nặng 68kg mặc size L vừa đẹp ạ.", Tone: "than_thien"},
		},
		NeedsMoreInfo:     false,
		InjectionDetected: false,
		AiGenerated:       true,
		Usage:             &assistantv1.UsageMetrics{InputTokens: 90, OutputTokens: 60, TotalTokens: 150, CostVnd: 149},
	}, nil
}

func (f *fakeAssistantClient) GetReviewSummary(_ context.Context, in *assistantv1.GetReviewSummaryRequest, _ ...grpc.CallOption) (*assistantv1.GetReviewSummaryResponse, error) {
	f.reviewCalls++
	f.lastReviewProdID = in.GetProductId()
	if f.reviewResp != nil {
		return f.reviewResp, nil
	}
	return &assistantv1.GetReviewSummaryResponse{
		ProductId:          in.GetProductId(),
		Available:          true,
		ReviewCount:        15,
		MinReviewsRequired: 10,
		AverageRating:      4.6,
		Summary:            "Khách hàng đánh giá cao chất vải cotton dày dặn.",
		Pros:               []string{"Vải mát", "Giao nhanh"},
		Cons:               []string{"Form hơi rộng"},
		AiGenerated:        true,
		UpdatedAt:          timestamppb.New(time.Date(2026, 11, 21, 7, 0, 0, 0, time.UTC)),
	}, nil
}

func (f *fakeAssistantClient) SubmitFeedback(ctx context.Context, _ *assistantv1.SubmitFeedbackRequest, _ ...grpc.CallOption) (*assistantv1.SubmitFeedbackResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	return &assistantv1.SubmitFeedbackResponse{Ok: true}, nil
}

func (f *fakeAssistantClient) ListHandoffTickets(ctx context.Context, in *assistantv1.ListHandoffTicketsRequest, _ ...grpc.CallOption) (*assistantv1.ListHandoffTicketsResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastListTickets = in
	return &assistantv1.ListHandoffTicketsResponse{
		Items: []*assistantv1.HandoffTicketItem{
			{
				Id:         "11111111-1111-4111-8111-111111111111",
				TicketCode: "#HT-11111111",
				UserId:     "buyer-1",
				ShopId:     "shop-1",
				Reason:     "Hỏi tiến độ giao hàng",
				Summary:    "Khách cần kiểm tra đơn trễ",
				Status:     "open",
				CreatedAt:  timestamppb.New(time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)),
				UpdatedAt:  timestamppb.New(time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)),
			},
		},
		Total:    1,
		Page:     in.GetPage(),
		PageSize: in.GetPageSize(),
	}, nil
}

func (f *fakeAssistantClient) UpdateHandoffTicket(ctx context.Context, in *assistantv1.UpdateHandoffTicketRequest, _ ...grpc.CallOption) (*assistantv1.UpdateHandoffTicketResponse, error) {
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	f.lastUpdateTicket = in
	return &assistantv1.UpdateHandoffTicketResponse{
		Ticket: &assistantv1.HandoffTicketItem{
			Id:             in.GetTicketId(),
			TicketCode:     "#HT-11111111",
			Status:         in.GetStatus(),
			AssignedTo:     in.GetAssignedTo(),
			ResolutionNote: in.GetResolutionNote(),
			CreatedAt:      timestamppb.New(time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)),
			UpdatedAt:      timestamppb.New(time.Date(2026, 12, 7, 10, 5, 0, 0, time.UTC)),
		},
	}, nil
}

type fakeAssistantProductClient struct {
	productv1.ProductServiceClient
	calls  int
	lastMD metadata.MD
	fn     func(ctx context.Context, in *productv1.GetProductRequest) (*productv1.GetProductResponse, error)
}

func (f *fakeAssistantProductClient) GetProduct(ctx context.Context, in *productv1.GetProductRequest, _ ...grpc.CallOption) (*productv1.GetProductResponse, error) {
	f.calls++
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	if f.fn != nil {
		return f.fn(ctx, in)
	}
	return &productv1.GetProductResponse{
		Product: &productv1.Product{
			Id:     in.GetId(),
			Name:   "Áo thun Cotton",
			Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
		},
	}, nil
}

func TestGatewayAssistantRoutesSSEAuthRBACAndNoShadowing(t *testing.T) {
	shutdown, err := telemetry.Init(context.Background(), telemetry.Config{ServiceName: "gateway-assistant-test"})
	if err != nil {
		t.Fatalf("telemetry.Init: %v", err)
	}
	defer func() { _ = shutdown(context.Background()) }()

	authMgr, err := authtest.NewManager("assistant-router-test-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")
	sellerTok, _, _, _ := authMgr.SignAccessToken("seller-1", "seller", "shop-42")
	sellerNoShopTok, _, _, _ := authMgr.SignAccessToken("seller-2", "seller", "")

	var seenSSEAuth, seenSSEPath, seenSpoofHeader string
	sseUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenSSEAuth = r.Header.Get("Authorization")
		seenSSEPath = r.URL.Path
		seenSpoofHeader = r.Header.Get("X-User-Id")
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("event: token\ndata: {\"text\":\"Xin chào\"}\n\nevent: done\ndata: {\"ttft_ms\":5}\n\n"))
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
	}))
	defer sseUpstream.Close()

	mockClient := &fakeAssistantClient{}
	restore := setAssistantTestUpstream(mockClient, sseUpstream.URL)
	defer restore()

	log := logger.New("gateway-assistant-test", logger.WithWriter(io.Discard))
	reg := prometheus.NewRegistry()
	h := New(Dependencies{
		ServiceName: "gateway-assistant-test",
		Clients: &clients.Clients{
			Product: &fakeAssistantProductClient{},
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		RED:         metrics.NewRED("gateway-assistant-test", reg),
		Logger:      log,
	})

	// 1. SSE chat works anonymously (strips spoofed X-User-Id, sets X-Accel-Buffering: no).
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"messages":[{"role":"user","content":"Chào"}],"shop_id":"shop-1"}`))
	req.Header.Set("X-User-Id", "spoofed-admin")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for anonymous SSE chat, got %d (%s)", rec.Code, rec.Body.String())
	}
	if seenSSEPath != "/assistant/chat" || seenSSEAuth != "" || seenSpoofHeader != "" {
		t.Fatalf("unexpected SSE upstream headers: path=%q auth=%q spoof=%q", seenSSEPath, seenSSEAuth, seenSpoofHeader)
	}
	if rec.Header().Get("X-Accel-Buffering") != "no" || !strings.Contains(rec.Body.String(), "event: token") {
		t.Fatalf("expected SSE stream headers and token event, got headers=%v body=%q", rec.Header(), rec.Body.String())
	}

	// 2. SSE chat with valid buyer JWT forwards Bearer token verbatim.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"messages":[{"role":"user","content":"Đơn của tôi"}]}`))
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || seenSSEAuth != "Bearer "+buyerTok {
		t.Fatalf("expected 200 and forwarded buyer JWT, got code=%d auth=%q", rec.Code, seenSSEAuth)
	}

	// 3. SSE chat with invalid JWT returns 401.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"messages":[{"role":"user","content":"Hi"}]}`))
	req.Header.Set("Authorization", "Bearer bad.token.here")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for invalid JWT on SSE chat, got %d", rec.Code)
	}

	// 4. Handoff requires auth and forwards buyer JWT.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/assistant/handoff", strings.NewReader(`{"shop_id":"shop-1","reason":"Cần gặp nhân viên"}`))
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated handoff, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/assistant/handoff", strings.NewReader(`{"shop_id":"shop-1","reason":"Cần gặp nhân viên"}`))
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on authenticated handoff, got %d (%s)", rec.Code, rec.Body.String())
	}
	if vals := mockClient.lastMD.Get(auth.MDAuthorization); len(vals) == 0 || vals[0] != "Bearer "+buyerTok {
		t.Fatalf("expected buyer Bearer JWT forwarded to gRPC Handoff, got %+v", mockClient.lastMD)
	}

	// 5. Seller assistant routes enforce RBAC (buyer -> 403, seller without shop -> 403, seller -> 200).
	for _, path := range []string{
		"/api/v1/seller/assistant/report",
		"/api/v1/seller/assistant/describe-product",
		"/api/v1/seller/assistant/suggest-seo",
		"/api/v1/seller/assistant/suggest-reply",
	} {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"question":"doanh thu","name":"Áo","customer_message":"Size gì"}`))
		req.Header.Set("Authorization", "Bearer "+buyerTok)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for buyer on %s, got %d", path, rec.Code)
		}

		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"question":"doanh thu","name":"Áo","customer_message":"Size gì"}`))
		req.Header.Set("Authorization", "Bearer "+sellerNoShopTok)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for seller without shop on %s, got %d", path, rec.Code)
		}
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/report", strings.NewReader(`{"question":"Top sản phẩm tuần này","period":"7d"}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for seller report, got %d (%s)", rec.Code, rec.Body.String())
	}
	var reportResp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &reportResp); err != nil {
		t.Fatalf("decode report json: %v", err)
	}
	if reportResp["shop_id"] != "shop-42" {
		t.Fatalf("expected shop_id=shop-42, got %+v", reportResp)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/describe-product", strings.NewReader(`{"name":"Áo thun Cotton","category":"Áo thun","attributes":{"chat_lieu":"Cotton"}}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || mockClient.lastDescribeReq.GetName() != "Áo thun Cotton" {
		t.Fatalf("expected 200 on describe-product, got %d (%s)", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-seo", strings.NewReader(`{"shop_name":"Xưởng Dệt","page_title":"Bảng size","product_names":["Áo thun"],"keywords":["áo cotton"],"seen_titles":["Cũ"]}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	seo := mockClient.lastSeoReq
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"title":"Áo thun Cotton | Xưởng Dệt"`) ||
		seo.GetShopName() != "Xưởng Dệt" || seo.GetPageTitle() != "Bảng size" || len(seo.GetProductNames()) != 1 ||
		seo.GetKeywords()[0] != "áo cotton" || seo.GetSeenTitles()[0] != "Cũ" {
		t.Fatalf("expected 200 on suggest-seo, got %d (%s), sent %+v", rec.Code, rec.Body.String(), seo)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-reply", strings.NewReader(`{"product_id":"prod-1","customer_message":"Cao 1m72 mặc size gì?"}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || mockClient.lastSuggestReq.GetProductId() != "prod-1" {
		t.Fatalf("expected 200 on suggest-reply, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 5b. Website template suggestions: the roles that can open a shop, with or without one.
	suggestSite := func(tok string) *httptest.ResponseRecorder {
		mockClient.lastSiteReq = nil
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/suggest-site-templates", strings.NewReader(`{"shop_name":"Xưởng Dệt","description":"Áo thun","style":"Tối giản","seen_template_ids":["dense-grid"]}`))
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		h.ServeHTTP(rec, req)
		return rec
	}
	staffTok, _, _, _ := authMgr.SignAccessToken("staff-1", "cskh", "")
	for tok, want := range map[string]int{"": http.StatusUnauthorized, staffTok: http.StatusForbidden} {
		if rec = suggestSite(tok); rec.Code != want || mockClient.lastSiteReq != nil {
			t.Fatalf("suggest-site-templates: want %d and no gRPC call, got %d (%s)", want, rec.Code, rec.Body.String())
		}
	}
	wantSiteReq := &assistantv1.SuggestSiteTemplatesRequest{ShopName: "Xưởng Dệt", Description: "Áo thun", Style: "Tối giản", SeenTemplateIds: []string{"dense-grid"}}
	for _, tok := range []string{sellerTok, sellerNoShopTok, buyerTok} {
		if rec = suggestSite(tok); rec.Code != http.StatusOK || !proto.Equal(mockClient.lastSiteReq, wantSiteReq) || mockClient.lastMD.Get(auth.MDAuthorization)[0] != "Bearer "+tok {
			t.Fatalf("expected 200 on suggest-site-templates, got %d (%s), sent %+v", rec.Code, rec.Body.String(), mockClient.lastSiteReq)
		}
	}
	if want := `"suggestions":[{"accent_color":"#1F5E4B","hero_subtitle":"Áo thun may tại xưởng.","hero_title":"Xin chào","reason":"Ảnh lớn","tagline":"Áo thun","template_id":"editorial"}]`; !strings.Contains(rec.Body.String(), want) {
		t.Fatalf("want %s in %s", want, rec.Body.String())
	}
	mockClient.siteErr = status.Error(codes.ResourceExhausted, "ABUSE_LOCKED: locked")
	if rec = suggestSite(buyerTok); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), `"code":"ABUSE_LOCKED"`) {
		t.Fatalf("want 429 ABUSE_LOCKED, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 6. Public review-summary works for a valid UUID product and does NOT shadow existing GET /api/v1/products/{id}.
	const validProdUUID = "11111111-1111-4111-8111-111111111111"
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validProdUUID+"/review-summary", nil))
	if rec.Code != http.StatusOK || mockClient.lastReviewProdID != validProdUUID {
		t.Fatalf("expected 200 on review-summary, got code=%d prod=%q body=%s", rec.Code, mockClient.lastReviewProdID, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validProdUUID, nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Áo thun Cotton") {
		t.Fatalf("existing GET /api/v1/products/{id} must not be shadowed: code=%d body=%s", rec.Code, rec.Body.String())
	}

	// 7. Feedback route requires auth and returns ok.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/assistant/feedback", strings.NewReader(`{"conversation_id":"c1","message_id":"m1","helpful":true}`))
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"ok":true`) {
		t.Fatalf("expected 200 on feedback, got code=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestGatewayAssistantSSETrustedProxyClientIP(t *testing.T) {
	var seenXFF, seenXRI string
	sseUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenXFF = r.Header.Get("X-Forwarded-For")
		seenXRI = r.Header.Get("X-Real-IP")
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("event: done\ndata: {}\n\n"))
	}))
	defer sseUpstream.Close()

	restore := setAssistantTestUpstream(&fakeAssistantClient{}, sseUpstream.URL)
	defer restore()

	trusted, err := middleware.ParseTrustedProxies("172.31.250.0/28")
	if err != nil {
		t.Fatalf("ParseTrustedProxies: %v", err)
	}
	authMgr, err := authtest.NewManager("assistant-ip-test-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}

	h := New(Dependencies{
		ServiceName:    "gateway-assistant-ip-test",
		AuthManager:    authMgr,
		TrustedProxies: trusted,
		Logger:         logger.New("gateway-assistant-ip-test", logger.WithWriter(io.Discard)),
	})

	call := func(remoteAddr, xff, xri string) (subject string, gotXFF string, gotXRI string) {
		seenXFF, seenXRI = "", ""
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"messages":[{"role":"user","content":"Chào"}]}`))
		req.RemoteAddr = remoteAddr
		if xff != "" {
			req.Header.Set("X-Forwarded-For", xff)
		}
		if xri != "" {
			req.Header.Set("X-Real-IP", xri)
		}
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
		}
		return "ip:" + seenXFF, seenXFF, seenXRI
	}

	// 1. Two distinct browser clients behind the same trusted BFF container -> two distinct quota subjects.
	subjA, xffA, xriA := call("172.31.250.5:41001", "203.0.113.10", "203.0.113.10")
	subjB, xffB, xriB := call("172.31.250.5:41002", "203.0.113.20", "")
	if xffA != "203.0.113.10" || xffB != "203.0.113.20" {
		t.Fatalf("expected resolved client IPs via trusted BFF, got A=%q B=%q", xffA, xffB)
	}
	if subjA == subjB {
		t.Fatalf("expected distinct subjects for two clients behind trusted BFF, both got %q", subjA)
	}
	if xriA != "" || xriB != "" {
		t.Fatalf("expected X-Real-IP stripped upstream, got A=%q B=%q", xriA, xriB)
	}

	// 2. Spoofed left-most XFF behind trusted BFF picks right-most untrusted hop.
	_, xffMulti, _ := call("172.31.250.5:41003", "1.2.3.4, 203.0.113.15", "")
	if xffMulti != "203.0.113.15" {
		t.Fatalf("expected right-most untrusted IP 203.0.113.15, got %q", xffMulti)
	}

	// 3. Trusted BFF sending only X-Real-IP resolves and forwards it as X-Forwarded-For.
	_, xffFromXRI, xriCleared := call("172.31.250.5:41004", "", "203.0.113.30")
	if xffFromXRI != "203.0.113.30" || xriCleared != "" {
		t.Fatalf("expected X-Real-IP fallback 203.0.113.30 and cleared X-Real-IP, got xff=%q xri=%q", xffFromXRI, xriCleared)
	}

	// 4. Untrusted direct peer spoofing X-Forwarded-For and X-Real-IP -> spoofed headers discarded.
	_, xffUntrusted, xriUntrusted := call("198.51.100.77:55555", "203.0.113.99", "203.0.113.88")
	if xffUntrusted != "198.51.100.77" || xriUntrusted != "" {
		t.Fatalf("expected untrusted peer IP 198.51.100.77 with spoofed headers ignored, got xff=%q xri=%q", xffUntrusted, xriUntrusted)
	}
}

func TestGatewayReviewSummaryProductValidation(t *testing.T) {
	authMgr, err := authtest.NewManager("review-summary-validation-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	adminTok, _, _, _ := authMgr.SignAccessToken("admin-1", auth.RoleAdmin, "")

	const validID = "22222222-2222-4222-8222-222222222222"

	prodMock := &fakeAssistantProductClient{}
	assistMock := &fakeAssistantClient{}
	restore := setAssistantTestUpstream(assistMock, "")
	defer restore()

	h := New(Dependencies{
		ServiceName: "gateway-review-summary-test",
		Clients: &clients.Clients{
			Product: prodMock,
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		Logger:      logger.New("gateway-review-summary-test", logger.WithWriter(io.Discard)),
	})

	// 1. Non-UUID id -> 400 INVALID_ARGUMENT without calling Product or Assistant.
	for _, badID := range []string{"not-a-uuid", "prod-99", "12345"} {
		prodMock.calls = 0
		assistMock.reviewCalls = 0
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+badID+"/review-summary", nil))
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"INVALID_ARGUMENT"`) {
			t.Fatalf("bad id %q: want 400 INVALID_ARGUMENT, got %d (%s)", badID, rec.Code, rec.Body.String())
		}
		if prodMock.calls != 0 || assistMock.reviewCalls != 0 {
			t.Fatalf("bad id %q: must not call Product(%d) or Assistant(%d)", badID, prodMock.calls, assistMock.reviewCalls)
		}
	}

	// 2. Non-existent product (ProductService returns NotFound) -> 404 NOT_FOUND, Assistant not called.
	prodMock.fn = func(context.Context, *productv1.GetProductRequest) (*productv1.GetProductResponse, error) {
		return nil, status.Error(codes.NotFound, "product not found")
	}
	prodMock.calls = 0
	assistMock.reviewCalls = 0
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validID+"/review-summary", nil))
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"NOT_FOUND"`) {
		t.Fatalf("missing product: want 404 NOT_FOUND, got %d (%s)", rec.Code, rec.Body.String())
	}
	if prodMock.calls != 1 || assistMock.reviewCalls != 0 {
		t.Fatalf("missing product: want Product=1 Assistant=0, got Product=%d Assistant=%d", prodMock.calls, assistMock.reviewCalls)
	}

	// 3. Non-public products (PENDING/REJECTED/HIDDEN/shop_suspended/nil) -> 404 NOT_FOUND even with admin JWT;
	//    and PublicOutgoingContext must strip Authorization before calling ProductService.GetProduct.
	nonPublicCases := []struct {
		name string
		resp *productv1.GetProductResponse
	}{
		{"nil_product", &productv1.GetProductResponse{}},
		{"pending", &productv1.GetProductResponse{Product: &productv1.Product{Id: validID, Status: productv1.ProductStatus_PRODUCT_STATUS_PENDING}}},
		{"rejected", &productv1.GetProductResponse{Product: &productv1.Product{Id: validID, Status: productv1.ProductStatus_PRODUCT_STATUS_REJECTED}}},
		{"hidden", &productv1.GetProductResponse{Product: &productv1.Product{Id: validID, Status: productv1.ProductStatus_PRODUCT_STATUS_HIDDEN}}},
		{"shop_suspended", &productv1.GetProductResponse{Product: &productv1.Product{Id: validID, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, ShopSuspended: true}}},
	}
	for _, tc := range nonPublicCases {
		prodMock.fn = func(ctx context.Context, _ *productv1.GetProductRequest) (*productv1.GetProductResponse, error) {
			if _, hasDeadline := ctx.Deadline(); !hasDeadline {
				t.Errorf("%s: expected deadline on ProductService.GetProduct context", tc.name)
			}
			return tc.resp, nil
		}
		assistMock.reviewCalls = 0
		rec = httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validID+"/review-summary", nil)
		req.Header.Set("Authorization", "Bearer "+adminTok)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"NOT_FOUND"`) {
			t.Fatalf("%s: want 404 NOT_FOUND, got %d (%s)", tc.name, rec.Code, rec.Body.String())
		}
		if vals := prodMock.lastMD.Get(auth.MDAuthorization); len(vals) != 0 {
			t.Fatalf("%s: ProductService.GetProduct must use PublicOutgoingContext (no auth), got %v", tc.name, vals)
		}
		if assistMock.reviewCalls != 0 {
			t.Fatalf("%s: must not call AssistantService.GetReviewSummary", tc.name)
		}
	}

	// 4. Transient ProductService errors MUST NOT become 404.
	for _, tc := range []struct {
		code       codes.Code
		wantStatus int
	}{
		{codes.Unavailable, http.StatusServiceUnavailable},
		{codes.DeadlineExceeded, http.StatusGatewayTimeout},
		{codes.Internal, http.StatusInternalServerError},
	} {
		prodMock.fn = func(context.Context, *productv1.GetProductRequest) (*productv1.GetProductResponse, error) {
			return nil, status.Error(tc.code, "transient product error")
		}
		assistMock.reviewCalls = 0
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validID+"/review-summary", nil))
		if rec.Code != tc.wantStatus || rec.Code == http.StatusNotFound {
			t.Fatalf("product %v: want HTTP %d (never 404), got %d (%s)", tc.code, tc.wantStatus, rec.Code, rec.Body.String())
		}
		if assistMock.reviewCalls != 0 {
			t.Fatalf("product %v: must not call AssistantService.GetReviewSummary", tc.code)
		}
	}

	// 5. Real public product (APPROVED or OUT_OF_STOCK) with insufficient reviews -> 200 with available=false.
	assistMock.reviewResp = &assistantv1.GetReviewSummaryResponse{
		ProductId:          validID,
		Available:          false,
		ReviewCount:        3,
		MinReviewsRequired: 10,
		AverageRating:      4.5,
		AiGenerated:        false,
	}
	for _, st := range []productv1.ProductStatus{
		productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
		productv1.ProductStatus_PRODUCT_STATUS_OUT_OF_STOCK,
	} {
		prodMock.fn = func(context.Context, *productv1.GetProductRequest) (*productv1.GetProductResponse, error) {
			return &productv1.GetProductResponse{
				Product: &productv1.Product{Id: validID, Name: "Áo khoác", Status: st},
			}, nil
		}
		assistMock.reviewCalls = 0
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validID+"/review-summary", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("public status %v: want 200, got %d (%s)", st, rec.Code, rec.Body.String())
		}
		var out map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode json: %v", err)
		}
		if out["available"] != false || out["review_count"] != float64(3) || assistMock.reviewCalls != 1 {
			t.Fatalf("public status %v: want available=false review_count=3 calls=1, got out=%+v calls=%d", st, out, assistMock.reviewCalls)
		}
	}
}

func TestGatewayReviewSummaryShopIDIsolation(t *testing.T) {
	authMgr, err := authtest.NewManager("review-summary-shop-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	sellerATok, _, _, _ := authMgr.SignAccessToken("seller-a", auth.RoleSeller, "shop-a")

	const validID = "33333333-3333-4333-8333-333333333333"

	prodMock := &fakeAssistantProductClient{}
	assistMock := &fakeAssistantClient{}
	restore := setAssistantTestUpstream(assistMock, "")
	defer restore()

	h := New(Dependencies{
		ServiceName: "gateway-review-summary-shop-test",
		Clients: &clients.Clients{
			Product: prodMock,
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		Logger:      logger.New("gateway-review-summary-shop-test", logger.WithWriter(io.Discard)),
	})

	prodMock.fn = func(context.Context, *productv1.GetProductRequest) (*productv1.GetProductResponse, error) {
		return &productv1.GetProductResponse{
			Product: &productv1.Product{
				Id:     validID,
				ShopId: "shop-a",
				Name:   "Áo khoác Shop A",
				Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
			},
		}, nil
	}

	// 1. Matching shop_id -> 200 and AssistantService.GetReviewSummary called once.
	assistMock.reviewCalls = 0
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validID+"/review-summary?shop_id=shop-a", nil))
	if rec.Code != http.StatusOK || assistMock.reviewCalls != 1 {
		t.Fatalf("matching shop_id: want 200 calls=1, got code=%d calls=%d body=%s", rec.Code, assistMock.reviewCalls, rec.Body.String())
	}

	// 2. Mismatched shop_id -> 404 NOT_FOUND and AssistantService.GetReviewSummary MUST NOT be called.
	assistMock.reviewCalls = 0
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validID+"/review-summary?shop_id=shop-b", nil))
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"NOT_FOUND"`) {
		t.Fatalf("mismatched shop_id: want 404 NOT_FOUND, got %d (%s)", rec.Code, rec.Body.String())
	}
	if assistMock.reviewCalls != 0 {
		t.Fatalf("mismatched shop_id: must not call AssistantService.GetReviewSummary, got %d calls", assistMock.reviewCalls)
	}

	// 3. Matching shop_id on a non-public product (PENDING) still returns 404 even with owning seller JWT.
	prodMock.fn = func(context.Context, *productv1.GetProductRequest) (*productv1.GetProductResponse, error) {
		return &productv1.GetProductResponse{
			Product: &productv1.Product{
				Id:     validID,
				ShopId: "shop-a",
				Name:   "Áo chưa duyệt",
				Status: productv1.ProductStatus_PRODUCT_STATUS_PENDING,
			},
		}, nil
	}
	assistMock.reviewCalls = 0
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/products/"+validID+"/review-summary?shop_id=shop-a", nil)
	req.Header.Set("Authorization", "Bearer "+sellerATok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"NOT_FOUND"`) {
		t.Fatalf("non-public product with matching shop_id: want 404 NOT_FOUND, got %d (%s)", rec.Code, rec.Body.String())
	}
	if assistMock.reviewCalls != 0 {
		t.Fatalf("non-public product with matching shop_id: must not call AssistantService, got %d", assistMock.reviewCalls)
	}
}

func TestGatewayAdminSupportTicketsRBACAndFlow(t *testing.T) {
	authMgr, err := authtest.NewManager("support-tickets-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", auth.RoleBuyer, "")
	opsTok, _, _, _ := authMgr.SignAccessToken("ops-1", auth.RoleOps, "")
	cskhTok, _, _, _ := authMgr.SignAccessToken("cskh-1", auth.RoleCSKH, "")
	modTok, _, _, _ := authMgr.SignAccessToken("mod-1", auth.RoleModerator, "")

	assistMock := &fakeAssistantClient{}
	restore := setAssistantTestUpstream(assistMock, "")
	defer restore()

	h := New(Dependencies{
		ServiceName: "gateway-support-tickets-test",
		AuthManager: authMgr,
		Logger:      logger.New("gateway-support-tickets-test", logger.WithWriter(io.Discard)),
	})

	const ticketID = "11111111-1111-4111-8111-111111111111"

	// 1. Unauthenticated -> 401.
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/admin/support-tickets", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET support-tickets: want 401, got %d", rec.Code)
	}

	// 2. Buyer & moderator denied read -> 403.
	for name, tok := range map[string]string{"buyer": buyerTok, "moderator": modTok} {
		rec = httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/support-tickets", nil)
		req.Header.Set("Authorization", "Bearer "+tok)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s GET support-tickets: want 403, got %d", name, rec.Code)
		}
	}

	// 3. Ops can read (200) but cannot mutate (403).
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/support-tickets?status=active&page=2&page_size=10", nil)
	req.Header.Set("Authorization", "Bearer "+opsTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || assistMock.lastListTickets.GetStatus() != "active" || assistMock.lastListTickets.GetPage() != 2 {
		t.Fatalf("ops GET support-tickets: code=%d req=%+v body=%s", rec.Code, assistMock.lastListTickets, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPatch, "/api/v1/admin/support-tickets/"+ticketID, strings.NewReader(`{"status":"in_progress"}`))
	req.Header.Set("Authorization", "Bearer "+opsTok)
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("ops PATCH support-tickets: want 403, got %d", rec.Code)
	}

	// 4. CSKH can update ticket with valid UUID (200) and invalid UUID returns 400.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPatch, "/api/v1/admin/support-tickets/not-a-uuid", strings.NewReader(`{"status":"in_progress"}`))
	req.Header.Set("Authorization", "Bearer "+cskhTok)
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid ticket UUID PATCH: want 400, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPatch, "/api/v1/admin/support-tickets/"+ticketID, strings.NewReader(`{"status":"resolved","resolution_note":"Đã xử lý xong"}`))
	req.Header.Set("Authorization", "Bearer "+cskhTok)
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("cskh PATCH support-tickets: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if assistMock.lastUpdateTicket.GetTicketId() != ticketID || assistMock.lastUpdateTicket.GetStatus() != "resolved" || assistMock.lastUpdateTicket.GetResolutionNote() != "Đã xử lý xong" {
		t.Fatalf("unexpected UpdateHandoffTicket request: %+v", assistMock.lastUpdateTicket)
	}
	if got := assistMock.lastMD.Get(auth.MDAuthorization); len(got) == 0 || got[0] != "Bearer "+cskhTok {
		t.Fatalf("expected forwarded Bearer token, got %v", got)
	}
}

func TestGatewaySearchImage(t *testing.T) {
	const shopID = "11111111-1111-4111-8111-111111111111"
	authMgr, err := authtest.NewManager("search-image-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")
	trusted, err := middleware.ParseTrustedProxies("172.31.250.0/28")
	if err != nil {
		t.Fatalf("ParseTrustedProxies: %v", err)
	}
	mock := &fakeAssistantClient{}
	defer setAssistantTestUpstream(mock, "")()

	var logs strings.Builder
	h := New(Dependencies{
		ServiceName:    "gateway-search-image-test",
		AuthManager:    authMgr,
		TrustedProxies: trusted,
		RateLimiter:    newW2ARateLimiter(),
		Logger:         logger.New("gateway-search-image-test", logger.WithWriter(&logs)),
	})

	// Every call comes from the BFF, so only X-Forwarded-For tells the visitors apart.
	post := func(ip, tok, body string) *httptest.ResponseRecorder {
		mock.lastImageReq, mock.lastMD = nil, nil
		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/search-image", strings.NewReader(body))
		req.RemoteAddr = "172.31.250.5:41001"
		req.Header.Set("X-Forwarded-For", ip)
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	payload := func(shop string, image []byte, categories string) string {
		return fmt.Sprintf(`{"shop_id":%q,"image_base64":%q,"categories":[%s]}`, shop, base64.StdEncoding.EncodeToString(image), categories)
	}
	jpeg := []byte("\xff\xd8\xff\xe0 photo")
	const category = `{"slug":"ao-thun","name":"Áo thun"}`
	good := payload(shopID, jpeg, category)

	mock.imageResp = &assistantv1.DescribeSearchImageResponse{
		Status: "ok", Queries: []string{"áo thun trắng", "áo thun"}, CategorySlug: "ao-thun",
		Usage: &assistantv1.UsageMetrics{InputTokens: 10, OutputTokens: 5, TotalTokens: 15, CostVnd: 7},
	}
	wantReq := &assistantv1.DescribeSearchImageRequest{
		ShopId: shopID, Image: jpeg, Categories: []*assistantv1.SearchImageCategory{{Slug: "ao-thun", Name: "Áo thun"}},
	}
	for _, tok := range []string{"", buyerTok} {
		rec := post("203.0.113.10", tok, good)
		if rec.Code != http.StatusOK || !proto.Equal(mock.lastImageReq, wantReq) {
			t.Fatalf("token=%t: want 200, got %d (%s), sent %+v", tok != "", rec.Code, rec.Body.String(), mock.lastImageReq)
		}
		if want := `{"category_slug":"ao-thun","queries":["áo thun trắng","áo thun"],"status":"ok","usage":{"input_tokens":10,"output_tokens":5,"total_tokens":15,"cost_vnd":7}}`; strings.TrimSpace(rec.Body.String()) != want {
			t.Fatalf("want %s, got %s", want, rec.Body.String())
		}
		if got := mock.lastMD.Get(clients.MDClientIP); len(got) != 1 || got[0] != "203.0.113.10" {
			t.Fatalf("want the visitor IP in metadata, got %v", got)
		}
		wantAuth := ""
		if tok != "" {
			wantAuth = "Bearer " + tok
		}
		if got := strings.Join(mock.lastMD.Get(auth.MDAuthorization), ","); got != wantAuth {
			t.Fatalf("want authorization %q in metadata, got %q", wantAuth, got)
		}
	}

	// PNG and WebP pass too, and an answer without queries still carries an array.
	mock.imageResp = &assistantv1.DescribeSearchImageResponse{Status: "unclear"}
	for _, image := range []string{"\x89PNG\r\n\x1a\n....", "RIFF\x00\x00\x00\x00WEBPVP8 ...."} {
		if rec := post("203.0.113.11", "", payload(shopID, []byte(image), "")); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"queries":[]`) {
			t.Fatalf("want 200 with an empty queries array, got %d (%s)", rec.Code, rec.Body.String())
		}
	}

	atLimit := append([]byte{}, jpeg...)
	atLimit = append(atLimit, make([]byte, maxSearchImageBytes-len(jpeg))...)
	if rec := post("203.0.113.11", "", payload(shopID, atLimit, "")); rec.Code != http.StatusOK {
		t.Fatalf("an image of exactly 1 MiB must pass, got %d (%s)", rec.Code, rec.Body.String())
	}

	for name, tc := range map[string]struct {
		body   string
		status int
		code   string
	}{
		"no shop":        {payload("", jpeg, ""), http.StatusBadRequest, "INVALID_ARGUMENT"},
		"bad shop":       {payload("shop-1", jpeg, ""), http.StatusBadRequest, "INVALID_ARGUMENT"},
		"bad base64":     {`{"shop_id":"` + shopID + `","image_base64":"data:image/jpeg;base64,/9j/"}`, http.StatusBadRequest, "INVALID_ARGUMENT"},
		"no image":       {payload(shopID, nil, ""), http.StatusBadRequest, "INVALID_ARGUMENT"},
		"61 categories":  {payload(shopID, jpeg, strings.Repeat(category+",", 60)+category), http.StatusBadRequest, "INVALID_ARGUMENT"},
		"over 1 MiB":     {payload(shopID, append(atLimit, 0), ""), http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE"},
		"over body size": {payload(shopID, make([]byte, 2<<20), ""), http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE"},
		"gif":            {payload(shopID, []byte("GIF89a...."), ""), http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE"},
		"svg":            {payload(shopID, []byte("<svg xmlns='http://www.w3.org/2000/svg'/>"), ""), http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE"},
	} {
		rec := post("203.0.113.12", "", tc.body)
		if rec.Code != tc.status || !strings.Contains(rec.Body.String(), `"code":"`+tc.code+`"`) || mock.lastImageReq != nil {
			t.Errorf("%s: want %d %s and no gRPC call, got %d (%.200s)", name, tc.status, tc.code, rec.Code, rec.Body.String())
		}
	}

	if rec := post("203.0.113.13", "bad.token.here", good); rec.Code != http.StatusUnauthorized || mock.lastImageReq != nil {
		t.Fatalf("want 401 for an invalid JWT, got %d", rec.Code)
	}

	mock.imageErr = status.Error(codes.ResourceExhausted, "ABUSE_LOCKED: locked")
	if rec := post("203.0.113.13", "", good); rec.Code != http.StatusTooManyRequests || !strings.Contains(rec.Body.String(), `"code":"ABUSE_LOCKED"`) {
		t.Fatalf("want 429 ABUSE_LOCKED, got %d (%s)", rec.Code, rec.Body.String())
	}
	mock.imageErr = nil

	// The strict limit counts each visitor behind the BFF, not the BFF, and a sign-in does not lift it.
	for i := range searchImageIPPerMin {
		if rec := post("203.0.113.20", "", good); rec.Code != http.StatusOK {
			t.Fatalf("call %d: want 200, got %d (%s)", i+1, rec.Code, rec.Body.String())
		}
	}
	for _, tok := range []string{"", buyerTok} {
		if rec := post("203.0.113.20", tok, good); rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" || mock.lastImageReq != nil {
			t.Fatalf("want 429 with Retry-After over the limit, got %d (%s)", rec.Code, rec.Body.String())
		}
	}
	if rec := post("203.0.113.21", "", good); rec.Code != http.StatusOK {
		t.Fatalf("another visitor must keep a separate limit, got %d (%s)", rec.Code, rec.Body.String())
	}

	if out := logs.String(); out == "" || strings.Contains(out, base64.StdEncoding.EncodeToString(jpeg)) || strings.Contains(out, "photo") {
		t.Fatalf("request logs must exist and must not hold the photo: %.500s", out)
	}
}
