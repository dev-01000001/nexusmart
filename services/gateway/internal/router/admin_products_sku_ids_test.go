package router

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
)

type adminSKUCaptureProductClient struct {
	productv1.ProductServiceClient
	lastReq *productv1.ListProductsRequest
	calls   int
}

func (c *adminSKUCaptureProductClient) ListProducts(_ context.Context, in *productv1.ListProductsRequest, _ ...grpc.CallOption) (*productv1.ListProductsResponse, error) {
	c.calls++
	c.lastReq = in
	return &productv1.ListProductsResponse{
		Products: []*productv1.Product{
			{
				Id:     "prod-hidden",
				ShopId: "shop-bd",
				Name:   "Ao Cotton Bach Dang",
				Status: productv1.ProductStatus_PRODUCT_STATUS_HIDDEN,
				Skus: []*productv1.SKU{
					{Id: "sku-bd-1", ProductId: "prod-hidden", SkuCode: "BD-01", Name: "Xam / L"},
				},
			},
		},
		Total: 1,
	}, nil
}

func TestL07_GatewayAdminListProducts_ForwardsAndValidatesSKUIDs(t *testing.T) {
	authMgr, err := authtest.NewManager("admin-sku-ids-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	adminTok, _, _, err := authMgr.SignAccessToken("admin-1", "admin", "")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}
	prodMock := &adminSKUCaptureProductClient{}
	h := New(Dependencies{
		ServiceName: "gateway-test",
		Clients: &clients.Clients{
			Product: prodMock,
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		Logger:      logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	do := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+adminTok)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Valid comma-separated + repeated sku_ids are deduplicated and forwarded to gRPC.
	rec := do("/api/v1/admin/products?sku_ids=sku-bd-1,sku-bd-2&sku_ids=sku-bd-1&page=1&page_size=50")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/admin/products?sku_ids=... want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if prodMock.calls != 1 || prodMock.lastReq == nil {
		t.Fatalf("expected 1 ListProducts call, got %d", prodMock.calls)
	}
	gotIDs := prodMock.lastReq.GetSkuIds()
	if len(gotIDs) != 2 || gotIDs[0] != "sku-bd-1" || gotIDs[1] != "sku-bd-2" {
		t.Fatalf("forwarded sku_ids: want [sku-bd-1 sku-bd-2], got %v", gotIDs)
	}
	var body struct {
		Items []struct {
			ID     string `json:"id"`
			Status string `json:"status"`
			Name   string `json:"name"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(body.Items) != 1 || body.Items[0].Status != "HIDDEN" || body.Items[0].Name != "Ao Cotton Bach Dang" {
		t.Fatalf("expected HIDDEN product preserved in admin response, got %+v", body.Items)
	}

	// Invalid inputs mirror public route validation (empty element, invalid token, >200 IDs).
	tooMany := make([]string, 201)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("sku-%d", i+1)
	}
	for _, badPath := range []string{
		"/api/v1/admin/products?sku_ids=sku-1,",
		"/api/v1/admin/products?sku_ids=bad/id",
		"/api/v1/admin/products?sku_ids=" + strings.Join(tooMany, ","),
	} {
		callsBefore := prodMock.calls
		badRec := do(badPath)
		if badRec.Code != http.StatusBadRequest {
			t.Fatalf("%s: want 400, got %d (%s)", badPath, badRec.Code, badRec.Body.String())
		}
		if prodMock.calls != callsBefore {
			t.Fatalf("%s: invalid sku_ids must be rejected before calling gRPC", badPath)
		}
	}
}
