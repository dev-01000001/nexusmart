package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type b1ViolationUserClient struct {
	userv1.UserServiceClient
	calls   int
	lastReq *userv1.ListShopViolationsRequest
}

func (c *b1ViolationUserClient) ListShopViolations(_ context.Context, in *userv1.ListShopViolationsRequest, _ ...grpc.CallOption) (*userv1.ListShopViolationsResponse, error) {
	c.calls++
	c.lastReq = in
	return &userv1.ListShopViolationsResponse{
		Violations: []*userv1.ShopViolation{
			{
				Id:               "viol-1",
				ShopId:           in.GetShopId(),
				Kind:             "PROHIBITED_CATEGORY_PRODUCT",
				RefType:          "product",
				RefId:            "prod-1",
				Note:             "Danh mục cấm",
				CreatedByService: "product-service",
				CreatedAt:        timestamppb.New(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)),
			},
		},
		Total: 1,
	}, nil
}

func TestB1_GatewayShopViolationsRBACAndPayload(t *testing.T) {
	authMgr, err := authtest.NewManager("b1-gateway-violations-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	uc := &b1ViolationUserClient{}
	h := New(Dependencies{
		ServiceName: "gateway-b1-test",
		AuthManager: authMgr,
		Clients:     &clients.Clients{User: uc, Timeout: 5 * time.Second},
		Logger:      logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")
	sellerTok, _, _, _ := authMgr.SignAccessToken("seller-1", "seller", "shop-claim-1")
	sellerNoShopTok, _, _, _ := authMgr.SignAccessToken("seller-2", "seller", "")
	moderatorTok, _, _, _ := authMgr.SignAccessToken("mod-1", "moderator", "")
	adminTok, _, _, _ := authMgr.SignAccessToken("admin-1", "admin", "")

	doGet := func(path, tok string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Admin endpoint RBAC.
	if rec := doGet("/api/v1/admin/shops/shop-target/violations", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("admin violations unauth: want 401, got %d", rec.Code)
	}
	if rec := doGet("/api/v1/admin/shops/shop-target/violations", buyerTok); rec.Code != http.StatusForbidden {
		t.Fatalf("admin violations buyer: want 403, got %d", rec.Code)
	}
	if rec := doGet("/api/v1/admin/shops/shop-target/violations", sellerTok); rec.Code != http.StatusForbidden {
		t.Fatalf("admin violations seller: want 403, got %d", rec.Code)
	}
	// Moderator (has shops.read) succeeds and receives created_by_service.
	rec := doGet("/api/v1/admin/shops/shop-target/violations?page=2&page_size=10", moderatorTok)
	if rec.Code != http.StatusOK {
		t.Fatalf("admin violations moderator: want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if uc.lastReq.GetShopId() != "shop-target" || uc.lastReq.GetPage() != 2 || uc.lastReq.GetPageSize() != 10 {
		t.Fatalf("admin forwarded req mismatch: %+v", uc.lastReq)
	}
	var adminBody struct {
		Items    []map[string]any `json:"items"`
		Page     int              `json:"page"`
		PageSize int              `json:"page_size"`
		Total    int64            `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &adminBody); err != nil {
		t.Fatalf("decode admin body: %v", err)
	}
	if adminBody.Total != 1 || len(adminBody.Items) != 1 || adminBody.Items[0]["created_by_service"] != "product-service" {
		t.Fatalf("unexpected admin response: %+v", adminBody)
	}

	// Seller endpoint RBAC + strict claim shop_id + omits internal created_by_service.
	if rec := doGet("/api/v1/seller/violations", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("seller violations unauth: want 401, got %d", rec.Code)
	}
	if rec := doGet("/api/v1/seller/violations", buyerTok); rec.Code != http.StatusForbidden {
		t.Fatalf("seller violations buyer: want 403, got %d", rec.Code)
	}
	if rec := doGet("/api/v1/seller/violations", adminTok); rec.Code != http.StatusForbidden {
		t.Fatalf("seller violations admin: want 403, got %d", rec.Code)
	}
	if rec := doGet("/api/v1/seller/violations", sellerNoShopTok); rec.Code != http.StatusForbidden {
		t.Fatalf("seller violations missing shop claim: want 403, got %d", rec.Code)
	}
	// Passing spoofed ?shop_id=other-shop MUST be ignored; JWT claim shop-claim-1 is forwarded.
	rec = doGet("/api/v1/seller/violations?shop_id=other-shop&page=1&page_size=15", sellerTok)
	if rec.Code != http.StatusOK {
		t.Fatalf("seller violations ok: want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if uc.lastReq.GetShopId() != "shop-claim-1" || uc.lastReq.GetPage() != 1 || uc.lastReq.GetPageSize() != 15 {
		t.Fatalf("seller forwarded req mismatch: %+v", uc.lastReq)
	}
	var sellerBody struct {
		Items []map[string]any `json:"items"`
		Total int64            `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &sellerBody); err != nil {
		t.Fatalf("decode seller body: %v", err)
	}
	if sellerBody.Total != 1 || len(sellerBody.Items) != 1 {
		t.Fatalf("unexpected seller body: %+v", sellerBody)
	}
	if _, leaked := sellerBody.Items[0]["created_by_service"]; leaked {
		t.Fatalf("seller response should omit internal created_by_service, got %+v", sellerBody.Items[0])
	}
}
