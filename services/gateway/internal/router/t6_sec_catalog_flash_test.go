package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/protobuf/types/known/timestamppb"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
)

type t6ProductStub struct {
	productv1.ProductServiceClient
	mu          sync.Mutex
	categories  map[string]*productv1.Category
	createCalls int
	updateCalls int
	lastCreate  *productv1.CreateCategoryRequest
	lastUpdate  *productv1.UpdateCategoryRequest
}

func (p *t6ProductStub) ListCategories(_ context.Context, _ *productv1.ListCategoriesRequest, _ ...grpc.CallOption) (*productv1.ListCategoriesResponse, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]*productv1.Category, 0, len(p.categories))
	for _, c := range p.categories {
		out = append(out, c)
	}
	return &productv1.ListCategoriesResponse{Categories: out}, nil
}

func (p *t6ProductStub) CreateCategory(_ context.Context, in *productv1.CreateCategoryRequest, _ ...grpc.CallOption) (*productv1.CreateCategoryResponse, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.createCalls++
	p.lastCreate = in
	cat := &productv1.Category{
		Id:                "cat-created",
		Name:              in.GetName(),
		Slug:              in.GetSlug(),
		CommissionRateBps: in.GetCommissionRateBps(),
	}
	p.categories[cat.Id] = cat
	return &productv1.CreateCategoryResponse{Category: cat}, nil
}

func (p *t6ProductStub) UpdateCategory(_ context.Context, in *productv1.UpdateCategoryRequest, _ ...grpc.CallOption) (*productv1.UpdateCategoryResponse, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.updateCalls++
	p.lastUpdate = in
	cur := p.categories[in.GetId()]
	bps := int32(500)
	if cur != nil {
		bps = cur.GetCommissionRateBps()
	}
	if in.GetHasCommissionRateBps() {
		bps = in.GetCommissionRateBps()
	}
	cat := &productv1.Category{
		Id:                in.GetId(),
		Name:              in.GetName(),
		Slug:              in.GetSlug(),
		CommissionRateBps: bps,
	}
	p.categories[cat.Id] = cat
	return &productv1.UpdateCategoryResponse{Category: cat}, nil
}

func (p *t6ProductStub) SetCategoryFeeSchedule(_ context.Context, in *productv1.SetCategoryFeeScheduleRequest, _ ...grpc.CallOption) (*productv1.SetCategoryFeeScheduleResponse, error) {
	return &productv1.SetCategoryFeeScheduleResponse{
		Schedule: &productv1.CategoryFeeSchedule{
			Id:                "sched-1",
			CategoryId:        in.GetCategoryId(),
			CommissionRateBps: in.GetCommissionRateBps(),
			EffectiveFrom:     timestamppb.Now(),
		},
	}, nil
}

type t6PromotionStub struct {
	promotionv1.PromotionServiceClient
	flashSales []*promotionv1.FlashSale
}

func (p *t6PromotionStub) ListAllFlashSales(_ context.Context, _ *promotionv1.ListAllFlashSalesRequest, _ ...grpc.CallOption) (*promotionv1.ListAllFlashSalesResponse, error) {
	return &promotionv1.ListAllFlashSalesResponse{
		FlashSales: p.flashSales,
		Total:      int64(len(p.flashSales)),
	}, nil
}

func TestV01_GatewayCategoryCommissionRateRBAC(t *testing.T) {
	authMgr, err := authtest.NewManager("t6-v01-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	prodStub := &t6ProductStub{
		categories: map[string]*productv1.Category{
			"cat-1": {Id: "cat-1", Name: "Gốm sứ", Slug: "gom-su", CommissionRateBps: 500},
		},
	}
	h := New(Dependencies{
		Clients:     &clients.Clients{Product: prodStub, Timeout: 2 * time.Second},
		AuthManager: authMgr,
		Logger:      logger.New("gw-v01-test", logger.WithWriter(io.Discard)),
	})

	tok := func(role string) string {
		s, _, _, signErr := authMgr.SignAccessToken("user-"+role, role, "")
		if signErr != nil {
			t.Fatalf("sign %s: %v", role, signErr)
		}
		return s
	}
	doReq := func(method, path, token, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	modTok := tok(auth.RoleModerator)
	opsTok := tok(auth.RoleOps)
	adminTok := tok(auth.RoleAdmin)
	accTok := tok(auth.RoleAccountant)

	// 1. Moderator & ops cannot create a category with non-default commission_rate_bps (0 or custom).
	for _, tc := range []struct {
		name string
		tok  string
		body string
	}{
		{"mod_create_zero_bps", modTok, `{"name":"Cat A","slug":"cat-a","commission_rate_bps":0}`},
		{"mod_create_custom_bps", modTok, `{"name":"Cat B","slug":"cat-b","commission_rate_bps":800}`},
		{"ops_create_zero_bps", opsTok, `{"name":"Cat C","slug":"cat-c","commission_rate_bps":0}`},
		{"ops_create_custom_bps", opsTok, `{"name":"Cat D","slug":"cat-d","commission_rate_bps":10000}`},
	} {
		before := prodStub.createCalls
		rec := doReq(http.MethodPost, "/api/v1/admin/categories", tc.tok, tc.body)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s: want 403, got %d (%s)", tc.name, rec.Code, rec.Body.String())
		}
		if prodStub.createCalls != before {
			t.Fatalf("%s: gateway must reject before calling Product.CreateCategory", tc.name)
		}
	}

	// 2. Moderator & ops CAN create a category when commission_rate_bps is omitted (defaults to 500) or 500.
	recModOmit := doReq(http.MethodPost, "/api/v1/admin/categories", modTok, `{"name":"Cat Default","slug":"cat-default"}`)
	if recModOmit.Code != http.StatusCreated {
		t.Fatalf("mod create omitted bps: want 201, got %d (%s)", recModOmit.Code, recModOmit.Body.String())
	}
	if prodStub.lastCreate.GetCommissionRateBps() != 500 {
		t.Fatalf("omitted commission_rate_bps must default to 500, got %d", prodStub.lastCreate.GetCommissionRateBps())
	}
	recOpsDefault := doReq(http.MethodPost, "/api/v1/admin/categories", opsTok, `{"name":"Cat 500","slug":"cat-500","commission_rate_bps":500}`)
	if recOpsDefault.Code != http.StatusCreated {
		t.Fatalf("ops create 500 bps: want 201, got %d (%s)", recOpsDefault.Code, recOpsDefault.Body.String())
	}

	// 3. Moderator & ops CANNOT change commission_rate_bps via PUT /api/v1/admin/categories/{id}.
	for _, tc := range []struct {
		name string
		tok  string
		body string
	}{
		{"mod_update_zero", modTok, `{"commission_rate_bps":0}`},
		{"mod_update_custom", modTok, `{"name":"Renamed","commission_rate_bps":900}`},
		{"ops_update_custom", opsTok, `{"commission_rate_bps":10000}`},
	} {
		before := prodStub.updateCalls
		rec := doReq(http.MethodPut, "/api/v1/admin/categories/cat-1", tc.tok, tc.body)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s: want 403, got %d (%s)", tc.name, rec.Code, rec.Body.String())
		}
		if prodStub.updateCalls != before {
			t.Fatalf("%s: gateway must reject before calling Product.UpdateCategory", tc.name)
		}
	}

	// 4. Moderator & ops CAN rename a category when commission_rate_bps is omitted or unchanged (500).
	if rec := doReq(http.MethodPut, "/api/v1/admin/categories/cat-1", modTok, `{"name":"Gốm sứ mới"}`); rec.Code != http.StatusOK {
		t.Fatalf("mod rename omitted bps: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPut, "/api/v1/admin/categories/cat-1", opsTok, `{"name":"Gốm sứ vận hành","commission_rate_bps":500}`); rec.Code != http.StatusOK {
		t.Fatalf("ops rename unchanged bps: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 5. Admin can create/update with custom commission_rate_bps; accountant uses dedicated fee endpoint.
	if rec := doReq(http.MethodPost, "/api/v1/admin/categories", adminTok, `{"name":"Admin Zero","slug":"admin-zero","commission_rate_bps":0}`); rec.Code != http.StatusCreated {
		t.Fatalf("admin create 0 bps: want 201, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPut, "/api/v1/admin/categories/cat-1", adminTok, `{"name":"Gốm sứ Admin","commission_rate_bps":750}`); rec.Code != http.StatusOK {
		t.Fatalf("admin update 750 bps: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPut, "/api/v1/admin/categories/cat-1", accTok, `{"commission_rate_bps":650}`); rec.Code != http.StatusForbidden {
		t.Fatalf("accountant PUT /admin/categories/cat-1: want 403, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/v1/admin/fees/categories/cat-1", accTok, `{"commission_rate_bps":650}`); rec.Code != http.StatusCreated {
		t.Fatalf("accountant POST /admin/fees/categories/cat-1: want 201, got %d (%s)", rec.Code, rec.Body.String())
	}
}

func TestV26_GatewaySellerFlashSalesFiltersByClaimShopID(t *testing.T) {
	authMgr, err := authtest.NewManager("t6-v26-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	promoStub := &t6PromotionStub{
		flashSales: []*promotionv1.FlashSale{
			{
				Id:       "fs-active",
				Name:     "Flash Active",
				Status:   "ACTIVE",
				StartsAt: timestamppb.New(now.Add(-time.Hour)),
				EndsAt:   timestamppb.New(now.Add(time.Hour)),
				Items: []*promotionv1.FlashSaleItem{
					{Id: "item-a-1", FlashSaleId: "fs-active", ShopId: "shop-a", SkuId: "sku-a", TotalSlots: 10, RemainingSlots: 8},
					{Id: "item-b-1", FlashSaleId: "fs-active", ShopId: "shop-b", SkuId: "sku-b", TotalSlots: 20, RemainingSlots: 12},
					{Id: "item-c-susp", FlashSaleId: "fs-active", ShopId: "shop-c-suspended", SkuId: "sku-c", TotalSlots: 15, RemainingSlots: 5},
				},
			},
			{
				Id:       "fs-ended",
				Name:     "Flash Ended",
				Status:   "ENDED",
				StartsAt: timestamppb.New(now.Add(-4 * time.Hour)),
				EndsAt:   timestamppb.New(now.Add(-2 * time.Hour)),
				Items: []*promotionv1.FlashSaleItem{
					{Id: "item-b-ended", FlashSaleId: "fs-ended", ShopId: "shop-b", SkuId: "sku-b-old", TotalSlots: 10, RemainingSlots: 7},
				},
			},
		},
	}

	h := New(Dependencies{
		Clients:     &clients.Clients{Promotion: promoStub, Timeout: 2 * time.Second},
		AuthManager: authMgr,
		Logger:      logger.New("gw-v26-test", logger.WithWriter(io.Discard)),
	})

	sellerATok, _, _, _ := authMgr.SignAccessToken("seller-a", auth.RoleSeller, "shop-a")
	sellerEmptyTok, _, _, _ := authMgr.SignAccessToken("seller-empty", auth.RoleSeller, "")
	adminTok, _, _, _ := authMgr.SignAccessToken("admin-1", auth.RoleAdmin, "")

	doGet := func(path, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// 1. Seller A sees shared campaign windows, but ONLY shop-a items (never shop-b or suspended shop-c).
	recSeller := doGet("/api/v1/seller/flash-sales", sellerATok)
	if recSeller.Code != http.StatusOK {
		t.Fatalf("seller GET /api/v1/seller/flash-sales: want 200, got %d (%s)", recSeller.Code, recSeller.Body.String())
	}
	var sellerBody struct {
		Items []struct {
			ID     string `json:"id"`
			Status string `json:"status"`
			Items  []struct {
				ID     string `json:"id"`
				ShopID string `json:"shop_id"`
			} `json:"items"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recSeller.Body.Bytes(), &sellerBody); err != nil {
		t.Fatalf("decode seller response: %v", err)
	}
	if len(sellerBody.Items) != 2 {
		t.Fatalf("expected both shared campaign windows to be returned, got %d", len(sellerBody.Items))
	}
	for _, fs := range sellerBody.Items {
		for _, it := range fs.Items {
			if it.ShopID != "shop-a" {
				t.Fatalf("seller A leaked item from another shop in %s: %+v", fs.ID, it)
			}
		}
	}
	if len(sellerBody.Items[0].Items) != 1 || sellerBody.Items[0].Items[0].ID != "item-a-1" {
		t.Fatalf("expected only item-a-1 in fs-active, got %+v", sellerBody.Items[0].Items)
	}
	if len(sellerBody.Items[1].Items) != 0 {
		t.Fatalf("expected 0 items for shop-a in fs-ended, got %+v", sellerBody.Items[1].Items)
	}

	// 2. Seller without shop_id claim must receive 403.
	if recEmpty := doGet("/api/v1/seller/flash-sales", sellerEmptyTok); recEmpty.Code != http.StatusForbidden {
		t.Fatalf("seller without shop_id: want 403, got %d (%s)", recEmpty.Code, recEmpty.Body.String())
	}

	// 3. Admin retains full cross-shop item visibility on /api/v1/admin/flash-sales.
	recAdmin := doGet("/api/v1/admin/flash-sales", adminTok)
	if recAdmin.Code != http.StatusOK {
		t.Fatalf("admin GET /api/v1/admin/flash-sales: want 200, got %d (%s)", recAdmin.Code, recAdmin.Body.String())
	}
	var adminBody struct {
		Items []struct {
			ID    string `json:"id"`
			Items []struct {
				ShopID string `json:"shop_id"`
			} `json:"items"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recAdmin.Body.Bytes(), &adminBody); err != nil {
		t.Fatalf("decode admin response: %v", err)
	}
	if len(adminBody.Items) != 2 || len(adminBody.Items[0].Items) != 3 || len(adminBody.Items[1].Items) != 1 {
		t.Fatalf("admin should retain all approved items across shops, got %+v", adminBody.Items)
	}
}
