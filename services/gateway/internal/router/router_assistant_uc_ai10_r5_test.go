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

type fakeUCAI10AssistantClient struct {
	assistantv1.AssistantServiceClient

	enabled         bool
	lastAuth        string
	lastFeedbackReq *assistantv1.RecordReplySuggestionFeedbackRequest
	lastStatsReq    *assistantv1.GetReplySuggestionStatsRequest
	feedbackErr     error
	alreadyRecorded bool
}

func firstIncomingAuth(ctx context.Context) string {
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

func (f *fakeUCAI10AssistantClient) GetShopSettings(ctx context.Context, _ *assistantv1.GetShopSettingsRequest, _ ...grpc.CallOption) (*assistantv1.GetShopSettingsResponse, error) {
	f.lastAuth = firstIncomingAuth(ctx)
	return &assistantv1.GetShopSettingsResponse{
		ShopId:              "shop-r5",
		SuggestReplyEnabled: f.enabled,
		UpdatedAt:           timestamppb.New(time.Date(2026, 12, 9, 2, 0, 0, 0, time.UTC)),
	}, nil
}

func (f *fakeUCAI10AssistantClient) UpdateShopSettings(ctx context.Context, in *assistantv1.UpdateShopSettingsRequest, _ ...grpc.CallOption) (*assistantv1.UpdateShopSettingsResponse, error) {
	f.lastAuth = firstIncomingAuth(ctx)
	f.enabled = in.GetSuggestReplyEnabled()
	return &assistantv1.UpdateShopSettingsResponse{
		ShopId:              "shop-r5",
		SuggestReplyEnabled: f.enabled,
		UpdatedAt:           timestamppb.New(time.Date(2026, 12, 9, 2, 5, 0, 0, time.UTC)),
	}, nil
}

func (f *fakeUCAI10AssistantClient) SuggestReply(ctx context.Context, _ *assistantv1.SuggestReplyRequest, _ ...grpc.CallOption) (*assistantv1.SuggestReplyResponse, error) {
	f.lastAuth = firstIncomingAuth(ctx)
	if !f.enabled {
		return nil, status.Error(codes.FailedPrecondition, "Tính năng gợi ý trả lời AI đang tạm tắt cho cửa hàng này. Vui lòng bật lại trong Cài đặt Kênh Người Bán.")
	}
	return &assistantv1.SuggestReplyResponse{
		SuggestionId: "11111111-1111-4111-8111-111111111111",
		Suggestions: []*assistantv1.ReplySuggestion{
			{Id: "s1", Text: "Xin chào bạn, sản phẩm hiện còn hàng.", Tone: "than_thien"},
		},
		AiGenerated: true,
	}, nil
}

func (f *fakeUCAI10AssistantClient) RecordReplySuggestionFeedback(ctx context.Context, in *assistantv1.RecordReplySuggestionFeedbackRequest, _ ...grpc.CallOption) (*assistantv1.RecordReplySuggestionFeedbackResponse, error) {
	f.lastAuth = firstIncomingAuth(ctx)
	f.lastFeedbackReq = in
	if f.feedbackErr != nil {
		return nil, f.feedbackErr
	}
	already := f.alreadyRecorded
	f.alreadyRecorded = true
	return &assistantv1.RecordReplySuggestionFeedbackResponse{
		Ok:              true,
		SuggestionId:    in.GetSuggestionId(),
		Outcome:         in.GetOutcome(),
		AlreadyRecorded: already,
	}, nil
}

func (f *fakeUCAI10AssistantClient) GetReplySuggestionStats(ctx context.Context, in *assistantv1.GetReplySuggestionStatsRequest, _ ...grpc.CallOption) (*assistantv1.GetReplySuggestionStatsResponse, error) {
	f.lastAuth = firstIncomingAuth(ctx)
	f.lastStatsReq = in
	return &assistantv1.GetReplySuggestionStatsResponse{
		ShopId:           "shop-r5",
		TotalSuggestions: 10,
		AcceptedCount:    5,
		EditedCount:      2,
		DismissedCount:   1,
		AdoptionRatePct:  70.0,
	}, nil
}

func TestUCAI10_R5_GatewaySellerAssistantSettingsAndFeedbackRoutes(t *testing.T) {
	authMgr, err := authtest.NewManager("assistant-uc-ai10-r5-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	sellerTok, _, _, _ := authMgr.SignAccessToken("seller-r5", "seller", "shop-r5")
	sellerNoShopTok, _, _, _ := authMgr.SignAccessToken("seller-noshop", "seller", "")
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-r5", "buyer", "")

	fake := &fakeUCAI10AssistantClient{enabled: true}
	restore := setAssistantTestUpstream(fake, "")
	defer restore()

	h := New(Dependencies{
		ServiceName: "gateway-assistant-r5-test",
		Clients: &clients.Clients{
			Product: &fakeAssistantProductClient{},
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		RED:         metrics.NewRED("gateway-assistant-r5-test", prometheus.NewRegistry()),
		Logger:      logger.New("gateway-assistant-r5-test", logger.WithWriter(io.Discard)),
	})

	// 1. RBAC enforcement on all 4 routes: unauth -> 401, buyer / seller-without-shop -> 403.
	protected := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodGet, "/api/v1/seller/assistant/settings", ""},
		{http.MethodPut, "/api/v1/seller/assistant/settings", `{"suggest_reply_enabled":false}`},
		{http.MethodPost, "/api/v1/seller/assistant/suggest-reply/feedback", `{"suggestion_id":"11111111-1111-4111-8111-111111111111","outcome":"accepted"}`},
		{http.MethodGet, "/api/v1/seller/assistant/suggest-reply/stats", ""},
	}
	for _, ep := range protected {
		// Unauthenticated -> 401.
		req := httptest.NewRequest(ep.method, ep.path, strings.NewReader(ep.body))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("unauth %s %s: want 401, got %d", ep.method, ep.path, rec.Code)
		}
		// Buyer -> 403.
		req = httptest.NewRequest(ep.method, ep.path, strings.NewReader(ep.body))
		req.Header.Set("Authorization", "Bearer "+buyerTok)
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("buyer %s %s: want 403, got %d", ep.method, ep.path, rec.Code)
		}
		// Seller without shop_id claim -> 403.
		req = httptest.NewRequest(ep.method, ep.path, strings.NewReader(ep.body))
		req.Header.Set("Authorization", "Bearer "+sellerNoShopTok)
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("seller-no-shop %s %s: want 403, got %d", ep.method, ep.path, rec.Code)
		}
	}

	// 2. GET /api/v1/seller/assistant/settings -> 200 enabled=true, JWT forwarded.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/seller/assistant/settings", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET settings: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if fake.lastAuth != "Bearer "+sellerTok {
		t.Fatalf("expected seller JWT forwarded, got %q", fake.lastAuth)
	}
	var settingsResp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &settingsResp); err != nil {
		t.Fatalf("decode settings: %v", err)
	}
	if settingsResp["suggest_reply_enabled"] != true || settingsResp["shop_id"] != "shop-r5" {
		t.Fatalf("unexpected settings response: %+v", settingsResp)
	}

	// 3. PUT /api/v1/seller/assistant/settings missing required boolean -> 400.
	req = httptest.NewRequest(http.MethodPut, "/api/v1/seller/assistant/settings", strings.NewReader(`{}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("PUT settings missing field: want 400, got %d", rec.Code)
	}

	// 4. PUT /api/v1/seller/assistant/settings false -> 200; subsequent SuggestReply -> 409 Conflict.
	req = httptest.NewRequest(http.MethodPut, "/api/v1/seller/assistant/settings", strings.NewReader(`{"suggest_reply_enabled":false}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"suggest_reply_enabled":false`) {
		t.Fatalf("PUT settings false: want 200 false, got %d (%s)", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-reply", strings.NewReader(`{"conversation_id":"c1","customer_message":"Còn hàng không?"}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "cửa hàng") {
		t.Fatalf("SuggestReply when disabled: want 409 Conflict with Vietnamese message, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Re-enable -> SuggestReply returns 200 with suggestion_id.
	req = httptest.NewRequest(http.MethodPut, "/api/v1/seller/assistant/settings", strings.NewReader(`{"suggest_reply_enabled":true}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT settings true: want 200, got %d", rec.Code)
	}
	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-reply", strings.NewReader(`{"conversation_id":"c1","customer_message":"Còn hàng không?"}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"suggestion_id":"11111111-1111-4111-8111-111111111111"`) {
		t.Fatalf("SuggestReply when enabled: want 200 with suggestion_id, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 5. POST /api/v1/seller/assistant/suggest-reply/feedback validation + happy path + idempotent repeat.
	for _, badBody := range []string{
		`{"suggestion_id":"bad-id","outcome":"accepted"}`,
		`{"suggestion_id":"11111111-1111-4111-8111-111111111111","outcome":"invalid"}`,
	} {
		req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-reply/feedback", strings.NewReader(badBody))
		req.Header.Set("Authorization", "Bearer "+sellerTok)
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("bad feedback body %s: want 400, got %d", badBody, rec.Code)
		}
	}

	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-reply/feedback", strings.NewReader(`{"suggestion_id":"11111111-1111-4111-8111-111111111111","outcome":"accepted","selected_option_id":"s1"}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"already_recorded":false`) || !strings.Contains(rec.Body.String(), `"outcome":"accepted"`) {
		t.Fatalf("first feedback: want 200 already_recorded=false, got %d (%s)", rec.Code, rec.Body.String())
	}
	if fake.lastFeedbackReq.GetOutcome() != assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_ACCEPTED || fake.lastFeedbackReq.GetSelectedOptionId() != "s1" {
		t.Fatalf("unexpected gRPC feedback request: %+v", fake.lastFeedbackReq)
	}

	// Duplicate call returns 200 already_recorded=true.
	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-reply/feedback", strings.NewReader(`{"suggestion_id":"11111111-1111-4111-8111-111111111111","outcome":"accepted","selected_option_id":"s1"}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"already_recorded":true`) {
		t.Fatalf("duplicate feedback: want 200 already_recorded=true, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Cross-shop PermissionDenied propagates as 403.
	fake.feedbackErr = status.Error(codes.PermissionDenied, "Bạn không có quyền ghi nhận phản hồi cho gợi ý của cửa hàng khác.")
	req = httptest.NewRequest(http.MethodPost, "/api/v1/seller/assistant/suggest-reply/feedback", strings.NewReader(`{"suggestion_id":"11111111-1111-4111-8111-111111111111","outcome":"edited"}`))
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-shop feedback: want 403, got %d (%s)", rec.Code, rec.Body.String())
	}
	fake.feedbackErr = nil

	// 6. GET /api/v1/seller/assistant/suggest-reply/stats validation + happy path.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/seller/assistant/suggest-reply/stats?days=999", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("stats days=999: want 400, got %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodGet, "/api/v1/seller/assistant/suggest-reply/stats?days=30", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("stats days=30: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if fake.lastStatsReq.GetDays() != 30 {
		t.Fatalf("expected days=30 forwarded to gRPC, got %d", fake.lastStatsReq.GetDays())
	}
	var statsResp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &statsResp); err != nil {
		t.Fatalf("decode stats: %v", err)
	}
	if statsResp["total_suggestions"] != float64(10) || statsResp["adoption_rate_pct"] != float64(70) {
		t.Fatalf("unexpected stats response: %+v", statsResp)
	}
}
