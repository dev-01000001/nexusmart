package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/prometheus/client_golang/prometheus"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type fakeR2AssistantClient struct {
	assistantv1.AssistantServiceClient

	lastAuth              string
	lastUpdateProfileReq  *assistantv1.UpdateAssistantProfileRequest
	updateProfileErr      error
	lastPublicShopID      string
	lastListConvReq       *assistantv1.ListAssistantConversationsRequest
	lastGetConvReq        *assistantv1.GetAssistantConversationRequest
	lastShopTicketReq     *assistantv1.UpdateShopHandoffTicketRequest
	lastAdminUsageReq     *assistantv1.AdminListShopAssistantUsageRequest
	lastAdminControlsReq  *assistantv1.AdminUpdateShopAssistantControlsRequest
	publicProfileAuthSent bool
}

func r2IncomingAuth(ctx context.Context) string {
	md, ok := metadata.FromOutgoingContext(ctx)
	if !ok {
		return ""
	}
	vals := md.Get(auth.MDAuthorization)
	if len(vals) == 0 {
		return ""
	}
	return vals[0]
}

func (f *fakeR2AssistantClient) GetAssistantProfile(ctx context.Context, _ *assistantv1.GetAssistantProfileRequest, _ ...grpc.CallOption) (*assistantv1.GetAssistantProfileResponse, error) {
	f.lastAuth = r2IncomingAuth(ctx)
	return &assistantv1.GetAssistantProfileResponse{
		Profile: &assistantv1.AssistantProfile{
			ShopId:              "shop-r2",
			Enabled:             true,
			DisplayName:         "Trợ lý Bạch Đằng",
			Greeting:            "Xin chào bạn!",
			Tone:                assistantv1.AssistantTone_ASSISTANT_TONE_FRIENDLY,
			StarterPrompts:      []string{"Áo thun có những mẫu nào?"},
			HandoffPresetTopics: []string{"complaint"},
			HandoffCustomTopics: []string{"Đặt may đồng phục"},
			Knowledge: []*assistantv1.ShopKnowledgeItem{
				{Id: "k-1", Category: "shipping", Question: "Giao nhanh?", Answer: "Nội thành 2 giờ.", Enabled: true},
			},
			KnowledgeDisabledByAdmin: false,
			UpdatedAt:                timestamppb.New(time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)),
		},
	}, nil
}

func (f *fakeR2AssistantClient) UpdateAssistantProfile(ctx context.Context, in *assistantv1.UpdateAssistantProfileRequest, _ ...grpc.CallOption) (*assistantv1.UpdateAssistantProfileResponse, error) {
	f.lastAuth = r2IncomingAuth(ctx)
	f.lastUpdateProfileReq = in
	if f.updateProfileErr != nil {
		return nil, f.updateProfileErr
	}
	p := in.GetProfile()
	p.ShopId = "shop-r2"
	p.UpdatedAt = timestamppb.New(time.Date(2026, 12, 12, 10, 5, 0, 0, time.UTC))
	return &assistantv1.UpdateAssistantProfileResponse{Profile: p}, nil
}

func (f *fakeR2AssistantClient) GetPublicAssistantProfile(ctx context.Context, in *assistantv1.GetPublicAssistantProfileRequest, _ ...grpc.CallOption) (*assistantv1.GetPublicAssistantProfileResponse, error) {
	f.publicProfileAuthSent = r2IncomingAuth(ctx) != ""
	f.lastPublicShopID = in.GetShopId()
	return &assistantv1.GetPublicAssistantProfileResponse{
		Enabled:        true,
		DisplayName:    "Trợ lý Bạch Đằng",
		Greeting:       "Chào mừng bạn đến cửa hàng!",
		StarterPrompts: []string{"Có áo thun cotton không?"},
	}, nil
}

func (f *fakeR2AssistantClient) ListAssistantConversations(ctx context.Context, in *assistantv1.ListAssistantConversationsRequest, _ ...grpc.CallOption) (*assistantv1.ListAssistantConversationsResponse, error) {
	f.lastAuth = r2IncomingAuth(ctx)
	f.lastListConvReq = in
	ts := timestamppb.New(time.Date(2026, 12, 12, 9, 0, 0, 0, time.UTC))
	return &assistantv1.ListAssistantConversationsResponse{
		Items: []*assistantv1.AssistantConversationSummary{
			{
				Id:            "conv-1",
				CustomerLabel: "Khách #a1b2",
				FirstQuestion: "Shop có áo thun size L không?",
				MessageCount:  4,
				HandedOff:     true,
				TicketId:      "11111111-1111-4111-8111-111111111111",
				TicketCode:    "TK-2026-0001",
				TicketStatus:  "in_progress",
				StartedAt:     ts,
				LastMessageAt: ts,
			},
		},
		Total:    1,
		Page:     1,
		PageSize: 20,
		Stats: &assistantv1.AssistantShopStats{
			Conversations:  5,
			HandedOff:      1,
			HandoffRatePct: 20,
			FeedbackTotal:  4,
			Helpful:        3,
			HelpfulRatePct: 75,
			Blocked:        1,
		},
	}, nil
}

func (f *fakeR2AssistantClient) GetAssistantConversation(ctx context.Context, in *assistantv1.GetAssistantConversationRequest, _ ...grpc.CallOption) (*assistantv1.GetAssistantConversationResponse, error) {
	f.lastAuth = r2IncomingAuth(ctx)
	f.lastGetConvReq = in
	ts := timestamppb.New(time.Date(2026, 12, 12, 9, 0, 0, 0, time.UTC))
	return &assistantv1.GetAssistantConversationResponse{
		Conversation: &assistantv1.AssistantConversationSummary{
			Id:            in.GetConversationId(),
			CustomerLabel: "Khách hàng chưa đăng nhập",
			FirstQuestion: "Xin chào",
			MessageCount:  2,
			StartedAt:     ts,
			LastMessageAt: ts,
		},
		Messages: []*assistantv1.AssistantTranscriptMessage{
			{Id: "m-1", Role: "user", Content: "Xin chào", CreatedAt: ts},
			{Id: "m-2", Role: "assistant", Content: "Chào bạn!", Feedback: "helpful", CreatedAt: ts},
		},
	}, nil
}

func (f *fakeR2AssistantClient) UpdateShopHandoffTicket(ctx context.Context, in *assistantv1.UpdateShopHandoffTicketRequest, _ ...grpc.CallOption) (*assistantv1.UpdateShopHandoffTicketResponse, error) {
	f.lastAuth = r2IncomingAuth(ctx)
	f.lastShopTicketReq = in
	return &assistantv1.UpdateShopHandoffTicketResponse{
		Ticket: &assistantv1.HandoffTicketItem{
			Id:         in.GetTicketId(),
			TicketCode: "TK-2026-0001",
			ShopId:     "shop-r2",
			Status:     in.GetStatus(),
		},
	}, nil
}

func (f *fakeR2AssistantClient) AdminListShopAssistantUsage(ctx context.Context, in *assistantv1.AdminListShopAssistantUsageRequest, _ ...grpc.CallOption) (*assistantv1.AdminListShopAssistantUsageResponse, error) {
	f.lastAuth = r2IncomingAuth(ctx)
	f.lastAdminUsageReq = in
	return &assistantv1.AdminListShopAssistantUsageResponse{
		Items: []*assistantv1.ShopAssistantUsage{
			{
				ShopId:            "shop-r2",
				ShopName:          "Bạch Đằng Studio",
				Conversations:     12,
				Requests:          40,
				CostVnd:           18500,
				TodayCostVnd:      4200,
				DailyCostLimitVnd: 50000,
				DislikedRatePct:   5.5,
				Blocked:           2,
				KnowledgeItems:    3,
				KnowledgeDisabled: false,
			},
		},
		Total:                    1,
		Page:                     1,
		PageSize:                 20,
		DefaultDailyCostLimitVnd: 50000,
	}, nil
}

func (f *fakeR2AssistantClient) AdminUpdateShopAssistantControls(ctx context.Context, in *assistantv1.AdminUpdateShopAssistantControlsRequest, _ ...grpc.CallOption) (*assistantv1.AdminUpdateShopAssistantControlsResponse, error) {
	f.lastAuth = r2IncomingAuth(ctx)
	f.lastAdminControlsReq = in
	return &assistantv1.AdminUpdateShopAssistantControlsResponse{
		ShopId:            in.GetShopId(),
		DailyCostLimitVnd: in.GetDailyCostLimitVnd(),
		KnowledgeDisabled: in.GetKnowledgeDisabled(),
	}, nil
}

func (f *fakeR2AssistantClient) SellerReport(_ context.Context, in *assistantv1.SellerReportRequest, _ ...grpc.CallOption) (*assistantv1.SellerReportResponse, error) {
	return &assistantv1.SellerReportResponse{
		ShopId: "shop-r2",
		Period: in.GetPeriod(),
		Answer: "Có 1 biến thể sắp hết hàng.",
		Intent: "low_stock",
		LowStock: []*assistantv1.LowStockItem{
			{ProductId: "p-1", ProductName: "Áo Thun Cotton", VariantLabel: "Trắng / M", Available: 3},
		},
		Metrics: &assistantv1.SellerReportMetrics{
			TotalOrders:     10,
			CompletedOrders: 8,
			GrossRevenueVnd: 2000000,
		},
		PreviousMetrics: &assistantv1.SellerReportMetrics{
			TotalOrders:     8,
			CompletedOrders: 7,
			GrossRevenueVnd: 1500000,
		},
		PreviousPeriodLabel: "7 ngày trước đó",
		Usage:               &assistantv1.UsageMetrics{},
	}, nil
}

func (f *fakeR2AssistantClient) AdminListPolicyDocs(_ context.Context, _ *assistantv1.AdminListPolicyDocsRequest, _ ...grpc.CallOption) (*assistantv1.AdminListPolicyDocsResponse, error) {
	return &assistantv1.AdminListPolicyDocsResponse{
		Docs: []*assistantv1.PolicyDoc{
			{Slug: "returns", Title: "Chính sách đổi trả", BodyMarkdown: "7 ngày", Source: "builtin"},
		},
	}, nil
}

func (f *fakeR2AssistantClient) AdminGetQualityStats(_ context.Context, _ *assistantv1.AdminGetQualityStatsRequest, _ ...grpc.CallOption) (*assistantv1.AdminGetQualityStatsResponse, error) {
	return &assistantv1.AdminGetQualityStatsResponse{
		PromptVersion: "prompt_v6",
		Model:         "claude-sonnet-5-5",
		Effort:        "low",
		FallbackModel: "claude-haiku-5-5",
	}, nil
}

func TestR2GatewayAssistantRoutes_RBACAndContract(t *testing.T) {
	authMgr, err := authtest.NewManager("assistant-r2-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", auth.RoleBuyer, "")
	sellerNoShopTok, _, _, _ := authMgr.SignAccessToken("seller-0", auth.RoleSeller, "")
	sellerTok, _, _, _ := authMgr.SignAccessToken("seller-1", auth.RoleSeller, "shop-r2")
	cskhTok, _, _, _ := authMgr.SignAccessToken("cskh-1", auth.RoleCSKH, "")
	adminTok, _, _, _ := authMgr.SignAccessToken("admin-1", auth.RoleAdmin, "")

	var capturedSSEBody []byte
	sseUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedSSEBody, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "event: done\ndata: {\"conversation_id\":\"c1\"}\n\n")
	}))
	defer sseUpstream.Close()

	fakeClient := &fakeR2AssistantClient{}
	restore := setAssistantTestUpstream(fakeClient, sseUpstream.URL)
	defer restore()

	r := New(Dependencies{
		ServiceName: "gateway-test",
		AuthManager: authMgr,
		Clients:     &clients.Clients{Timeout: 5 * time.Second},
		RED:         metrics.NewRED("gateway-test", prometheus.NewRegistry()),
		Logger:      logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	doReq := func(method, target, token, body string) *httptest.ResponseRecorder {
		var bodyReader io.Reader
		if body != "" {
			bodyReader = strings.NewReader(body)
		}
		req := httptest.NewRequest(method, target, bodyReader)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rr := httptest.NewRecorder()
		r.ServeHTTP(rr, req)
		return rr
	}

	t.Run("public profile works without token and does not forward auth", func(t *testing.T) {
		rr := doReq(http.MethodGet, "/api/v1/assistant/shops/shop-r2/profile", "", "")
		if rr.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
		}
		if fakeClient.lastPublicShopID != "shop-r2" || fakeClient.publicProfileAuthSent {
			t.Fatalf("unexpected public RPC call: shop=%q authSent=%v", fakeClient.lastPublicShopID, fakeClient.publicProfileAuthSent)
		}
		var out map[string]any
		if err := json.Unmarshal(rr.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if out["enabled"] != true || out["display_name"] != "Trợ lý Bạch Đằng" || out["greeting"] != "Chào mừng bạn đến cửa hàng!" {
			t.Fatalf("unexpected public profile payload: %+v", out)
		}
		if _, ok := out["starter_prompts"].([]any); !ok {
			t.Fatalf("expected starter_prompts array, got %+v", out)
		}
	})

	t.Run("buyer and seller-without-shop receive 403 on seller routes", func(t *testing.T) {
		sellerEndpoints := []struct {
			method, path, body string
		}{
			{http.MethodGet, "/api/v1/seller/assistant/profile", ""},
			{http.MethodPut, "/api/v1/seller/assistant/profile", `{"enabled":true,"tone":"formal"}`},
			{http.MethodGet, "/api/v1/seller/assistant/conversations", ""},
			{http.MethodGet, "/api/v1/seller/assistant/conversations/conv-1", ""},
			{http.MethodPatch, "/api/v1/seller/assistant/tickets/11111111-1111-4111-8111-111111111111", `{"status":"resolved"}`},
		}
		for _, ep := range sellerEndpoints {
			if rr := doReq(ep.method, ep.path, buyerTok, ep.body); rr.Code != http.StatusForbidden {
				t.Errorf("buyer %s %s: status=%d, want 403", ep.method, ep.path, rr.Code)
			}
			if rr := doReq(ep.method, ep.path, sellerNoShopTok, ep.body); rr.Code != http.StatusForbidden {
				t.Errorf("seller-no-shop %s %s: status=%d, want 403", ep.method, ep.path, rr.Code)
			}
		}
	})

	t.Run("seller profile GET, PUT, tone conversion, and verbatim 400 validation error", func(t *testing.T) {
		rr := doReq(http.MethodGet, "/api/v1/seller/assistant/profile", sellerTok, "")
		if rr.Code != http.StatusOK {
			t.Fatalf("GET profile status=%d body=%s", rr.Code, rr.Body.String())
		}
		var getOut struct {
			Profile map[string]any `json:"profile"`
		}
		if err := json.Unmarshal(rr.Body.Bytes(), &getOut); err != nil {
			t.Fatalf("unmarshal GET profile: %v", err)
		}
		if getOut.Profile["tone"] != "friendly" || getOut.Profile["display_name"] != "Trợ lý Bạch Đằng" {
			t.Fatalf("unexpected profile JSON: %+v", getOut.Profile)
		}

		// Invalid tone rejected 400 before RPC.
		rrBadTone := doReq(http.MethodPut, "/api/v1/seller/assistant/profile", sellerTok, `{"enabled":true,"tone":"robot"}`)
		if rrBadTone.Code != http.StatusBadRequest || !strings.Contains(rrBadTone.Body.String(), "tone: ") {
			t.Fatalf("invalid tone: status=%d body=%s", rrBadTone.Code, rrBadTone.Body.String())
		}

		// Valid PUT converts tone string -> proto enum.
		putBody := `{"enabled":true,"display_name":"Trợ lý Shop","greeting":"Chào bạn","tone":"friendly","starter_prompts":["Hỏi giá"],"handoff_preset_topics":["complaint"],"handoff_custom_topics":["Đặt sỉ"],"knowledge":[{"id":"k1","category":"size","question":"Đổi kích cỡ?","answer":"Hỗ trợ trong 7 ngày.","enabled":true}]}`
		rrPut := doReq(http.MethodPut, "/api/v1/seller/assistant/profile", sellerTok, putBody)
		if rrPut.Code != http.StatusOK {
			t.Fatalf("PUT profile status=%d body=%s", rrPut.Code, rrPut.Body.String())
		}
		if fakeClient.lastUpdateProfileReq.GetProfile().GetTone() != assistantv1.AssistantTone_ASSISTANT_TONE_FRIENDLY {
			t.Fatalf("tone enum = %v, want FRIENDLY", fakeClient.lastUpdateProfileReq.GetProfile().GetTone())
		}

		// gRPC InvalidArgument validation error preserved verbatim in HTTP 400.
		wantErrMsg := "knowledge[3].answer: Câu trả lời có câu ra lệnh cho trợ lý. Hãy viết thành thông tin cho khách."
		fakeClient.updateProfileErr = status.Error(codes.InvalidArgument, wantErrMsg)
		defer func() { fakeClient.updateProfileErr = nil }()
		rrValErr := doReq(http.MethodPut, "/api/v1/seller/assistant/profile", sellerTok, putBody)
		if rrValErr.Code != http.StatusBadRequest || !strings.Contains(rrValErr.Body.String(), wantErrMsg) {
			t.Fatalf("expected HTTP 400 preserving verbatim message %q, got status=%d body=%s", wantErrMsg, rrValErr.Code, rrValErr.Body.String())
		}
	})

	t.Run("seller conversations list, detail, and ticket status patch", func(t *testing.T) {
		rrList := doReq(http.MethodGet, "/api/v1/seller/assistant/conversations?filter=handed_off&days=14&page=1&page_size=20", sellerTok, "")
		if rrList.Code != http.StatusOK {
			t.Fatalf("list conversations status=%d body=%s", rrList.Code, rrList.Body.String())
		}
		if fakeClient.lastListConvReq.GetFilter() != "handed_off" || fakeClient.lastListConvReq.GetDays() != 14 {
			t.Fatalf("unexpected list conv RPC req: %+v", fakeClient.lastListConvReq)
		}
		var listOut map[string]any
		if err := json.Unmarshal(rrList.Body.Bytes(), &listOut); err != nil {
			t.Fatalf("unmarshal list: %v", err)
		}
		if _, ok := listOut["stats"].(map[string]any); !ok {
			t.Fatalf("expected stats object in list response: %+v", listOut)
		}

		rrDetail := doReq(http.MethodGet, "/api/v1/seller/assistant/conversations/conv-1", sellerTok, "")
		if rrDetail.Code != http.StatusOK || !strings.Contains(rrDetail.Body.String(), `"feedback":"helpful"`) {
			t.Fatalf("get conversation status=%d body=%s", rrDetail.Code, rrDetail.Body.String())
		}

		ticketID := "11111111-1111-4111-8111-111111111111"
		rrPatch := doReq(http.MethodPatch, "/api/v1/seller/assistant/tickets/"+ticketID, sellerTok, `{"status":"resolved"}`)
		if rrPatch.Code != http.StatusOK {
			t.Fatalf("patch ticket status=%d body=%s", rrPatch.Code, rrPatch.Body.String())
		}
		if fakeClient.lastShopTicketReq.GetTicketId() != ticketID || fakeClient.lastShopTicketReq.GetStatus() != "resolved" {
			t.Fatalf("unexpected ticket RPC req: %+v", fakeClient.lastShopTicketReq)
		}
	})

	t.Run("admin shop-usage and controls enforce RBAC capabilities", func(t *testing.T) {
		// Seller -> 403 on both admin routes.
		if rr := doReq(http.MethodGet, "/api/v1/admin/assistant/shop-usage", sellerTok, ""); rr.Code != http.StatusForbidden {
			t.Fatalf("seller admin shop-usage: status=%d, want 403", rr.Code)
		}
		if rr := doReq(http.MethodPatch, "/api/v1/admin/assistant/shops/shop-r2/controls", sellerTok, `{"daily_cost_limit_vnd":10000,"knowledge_disabled":true}`); rr.Code != http.StatusForbidden {
			t.Fatalf("seller admin controls: status=%d, want 403", rr.Code)
		}

		// CSKH has CapAssistantPoliciesRead (200 on usage) but NOT CapAssistantPoliciesWrite (403 on controls).
		if rr := doReq(http.MethodGet, "/api/v1/admin/assistant/shop-usage?days=7", cskhTok, ""); rr.Code != http.StatusOK {
			t.Fatalf("cskh shop-usage: status=%d, want 200; body=%s", rr.Code, rr.Body.String())
		}
		if rr := doReq(http.MethodPatch, "/api/v1/admin/assistant/shops/shop-r2/controls", cskhTok, `{"daily_cost_limit_vnd":10000,"knowledge_disabled":true}`); rr.Code != http.StatusForbidden {
			t.Fatalf("cskh controls write: status=%d, want 403", rr.Code)
		}

		// Admin succeeds on both and returns exact snake_case fields.
		rrUsage := doReq(http.MethodGet, "/api/v1/admin/assistant/shop-usage?days=7&page=1&page_size=20", adminTok, "")
		if rrUsage.Code != http.StatusOK {
			t.Fatalf("admin shop-usage: status=%d body=%s", rrUsage.Code, rrUsage.Body.String())
		}
		for _, wantKey := range []string{`"default_daily_cost_limit_vnd":50000`, `"today_cost_vnd":4200`, `"knowledge_items":3`} {
			if !strings.Contains(rrUsage.Body.String(), wantKey) {
				t.Errorf("shop-usage JSON missing %s: %s", wantKey, rrUsage.Body.String())
			}
		}

		rrCtrl := doReq(http.MethodPatch, "/api/v1/admin/assistant/shops/shop-r2/controls", adminTok, `{"daily_cost_limit_vnd":80000,"knowledge_disabled":true}`)
		if rrCtrl.Code != http.StatusOK {
			t.Fatalf("admin controls: status=%d body=%s", rrCtrl.Code, rrCtrl.Body.String())
		}
		if fakeClient.lastAdminControlsReq.GetDailyCostLimitVnd() != 80000 || !fakeClient.lastAdminControlsReq.GetKnowledgeDisabled() {
			t.Fatalf("unexpected controls RPC req: %+v", fakeClient.lastAdminControlsReq)
		}
	})

	t.Run("updated existing routes expose new fields and SSE forwards preview=true", func(t *testing.T) {
		rrRep := doReq(http.MethodPost, "/api/v1/seller/assistant/report", sellerTok, `{"question":"hàng nào sắp hết?","period":"7d"}`)
		if rrRep.Code != http.StatusOK {
			t.Fatalf("seller report: status=%d body=%s", rrRep.Code, rrRep.Body.String())
		}
		for _, wantKey := range []string{`"intent":"low_stock"`, `"low_stock":[`, `"variant_label":"Trắng / M"`, `"previous_metrics":{`, `"previous_period_label":"7 ngày trước đó"`} {
			if !strings.Contains(rrRep.Body.String(), wantKey) {
				t.Errorf("seller report JSON missing %s: %s", wantKey, rrRep.Body.String())
			}
		}

		rrPol := doReq(http.MethodGet, "/api/v1/admin/assistant/policies", adminTok, "")
		if rrPol.Code != http.StatusOK || !strings.Contains(rrPol.Body.String(), `"source":"builtin"`) {
			t.Fatalf("admin policies missing source: status=%d body=%s", rrPol.Code, rrPol.Body.String())
		}

		rrQual := doReq(http.MethodGet, "/api/v1/admin/assistant/quality-stats", adminTok, "")
		if rrQual.Code != http.StatusOK {
			t.Fatalf("admin quality-stats: status=%d body=%s", rrQual.Code, rrQual.Body.String())
		}
		for _, wantKey := range []string{`"prompt_version":"prompt_v6"`, `"model":"claude-sonnet-5-5"`, `"effort":"low"`, `"fallback_model":"claude-haiku-5-5"`} {
			if !strings.Contains(rrQual.Body.String(), wantKey) {
				t.Errorf("quality-stats JSON missing %s: %s", wantKey, rrQual.Body.String())
			}
		}

		rrSSE := doReq(http.MethodPost, "/api/v1/assistant/chat", sellerTok, `{"shop_id":"shop-r2","preview":true,"host":"r2.localhost","messages":[{"role":"user","content":"Xin chào"}]}`)
		if rrSSE.Code != http.StatusOK {
			t.Fatalf("SSE chat: status=%d body=%s", rrSSE.Code, rrSSE.Body.String())
		}
		if !strings.Contains(string(capturedSSEBody), `"preview":true`) || !strings.Contains(string(capturedSSEBody), `"host":"r2.localhost"`) {
			t.Fatalf("SSE proxy did not forward preview/host verbatim: %s", string(capturedSSEBody))
		}
	})
}
