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
	"google.golang.org/grpc/status"
)

type rv1412ErrAssistantClient struct {
	*fakeR2AssistantClient
	reportErr error
}

func (f *rv1412ErrAssistantClient) SellerReport(_ context.Context, _ *assistantv1.SellerReportRequest, _ ...grpc.CallOption) (*assistantv1.SellerReportResponse, error) {
	if f.reportErr != nil {
		return nil, f.reportErr
	}
	return f.fakeR2AssistantClient.SellerReport(context.Background(), nil)
}

// R4-ai-09: PATCH /api/v1/admin/assistant/shops/{shop_id}/controls must not silently reset omitted fields
// to 0/false, and gateway must preserve GUARDRAIL_BLOCKED / SHOP_BUDGET_EXCEEDED error codes.
func TestRV1412_A1_09_AdminControlsRejectsPartialResetAndPreservesDomainErrors(t *testing.T) {
	mgr, err := authtest.NewManager("rv1412-a1-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	fakeAC := &rv1412ErrAssistantClient{fakeR2AssistantClient: &fakeR2AssistantClient{}}
	restore := setAssistantTestUpstream(fakeAC, "http://127.0.0.1:1")
	defer restore()

	r := New(Dependencies{
		ServiceName: "gateway-test",
		AuthManager: mgr,
		Clients:     &clients.Clients{Timeout: 5 * time.Second},
		RED:         metrics.NewRED("gateway-test", prometheus.NewRegistry()),
		Logger:      logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	adminTok, _, _, err := mgr.SignAccessToken("admin-1", auth.RoleAdmin, "")
	if err != nil {
		t.Fatalf("sign admin token: %v", err)
	}
	sellerTok, _, _, err := mgr.SignAccessToken("seller-1", auth.RoleSeller, "shop-r2")
	if err != nil {
		t.Fatalf("sign seller token: %v", err)
	}

	do := func(method, path, tok, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+tok)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}

	t.Run("partial PATCH missing daily_cost_limit_vnd or knowledge_disabled returns 400 and never calls RPC", func(t *testing.T) {
		for _, badBody := range []string{
			`{}`,
			`{"knowledge_disabled":true}`,
			`{"daily_cost_limit_vnd":80000}`,
			`{"daily_cost_limit_vnd":null,"knowledge_disabled":true}`,
			`{"daily_cost_limit_vnd":80000,"knowledge_disabled":null}`,
		} {
			fakeAC.lastAdminControlsReq = nil
			rec := do(http.MethodPatch, "/api/v1/admin/assistant/shops/shop-r2/controls", adminTok, badBody)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("PATCH %s: status=%d, want 400 (body=%s)", badBody, rec.Code, rec.Body.String())
			}
			if fakeAC.lastAdminControlsReq != nil {
				t.Fatalf("PATCH %s must not invoke AdminUpdateShopAssistantControls RPC, got %+v", badBody, fakeAC.lastAdminControlsReq)
			}
		}

		// Explicit zero values (0 and false) must still succeed.
		rec := do(http.MethodPatch, "/api/v1/admin/assistant/shops/shop-r2/controls", adminTok, `{"daily_cost_limit_vnd":0,"knowledge_disabled":false}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("explicit 0/false PATCH: status=%d body=%s", rec.Code, rec.Body.String())
		}
		if fakeAC.lastAdminControlsReq == nil || fakeAC.lastAdminControlsReq.GetDailyCostLimitVnd() != 0 || fakeAC.lastAdminControlsReq.GetKnowledgeDisabled() {
			t.Fatalf("unexpected RPC req: %+v", fakeAC.lastAdminControlsReq)
		}
	})

	t.Run("gateway preserves GUARDRAIL_BLOCKED and SHOP_BUDGET_EXCEEDED codes in JSON error body", func(t *testing.T) {
		fakeAC.reportErr = status.Error(codes.InvalidArgument, "GUARDRAIL_BLOCKED: Nội dung không hợp lệ.")
		rec1 := do(http.MethodPost, "/api/v1/seller/assistant/report", sellerTok, `{"question":"test"}`)
		if rec1.Code != http.StatusBadRequest {
			t.Fatalf("GUARDRAIL_BLOCKED status=%d, want 400", rec1.Code)
		}
		var env1 struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal(rec1.Body.Bytes(), &env1); err != nil || env1.Error.Code != "GUARDRAIL_BLOCKED" {
			t.Fatalf("expected error.code=GUARDRAIL_BLOCKED, got body=%s", rec1.Body.String())
		}

		fakeAC.reportErr = status.Error(codes.ResourceExhausted, "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay.")
		rec2 := do(http.MethodPost, "/api/v1/seller/assistant/report", sellerTok, `{"question":"test"}`)
		if rec2.Code != http.StatusTooManyRequests {
			t.Fatalf("SHOP_BUDGET_EXCEEDED status=%d, want 429", rec2.Code)
		}
		var env2 struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal(rec2.Body.Bytes(), &env2); err != nil || env2.Error.Code != "SHOP_BUDGET_EXCEEDED" {
			t.Fatalf("expected error.code=SHOP_BUDGET_EXCEEDED, got body=%s", rec2.Body.String())
		}
	})
}
