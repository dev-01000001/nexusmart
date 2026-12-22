package router

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

func testGiftProgram(id, shopID string) *promotionv1.GiftProgram {
	return &promotionv1.GiftProgram{
		Id: id, ShopId: shopID, Name: "Mua 2 tặng 1",
		Status:      promotionv1.ShopDiscountProgramStatus_SHOP_DISCOUNT_PROGRAM_STATUS_ACTIVE,
		Skus:        []*promotionv1.GiftProgramSKU{{SkuId: "sku-a1", ProductId: "prod-1"}},
		BuyQuantity: 2, GiftQuantity: 1, GiftSkuId: "sku-gift", GiftedCount: 4, TotalLimit: 10,
		Gift: &promotionv1.GiftItem{SkuId: "sku-gift", ProductId: "prod-9", ProductName: "Túi vải", SkuName: "Trắng", UnitPriceVnd: 59000},
	}
}

func (p *w2bPromotionClient) CreateGiftProgram(_ context.Context, in *promotionv1.CreateGiftProgramRequest, _ ...grpc.CallOption) (*promotionv1.CreateGiftProgramResponse, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.lastGiftInput = in.GetProgram()
	return &promotionv1.CreateGiftProgramResponse{Program: testGiftProgram("gp-1", "shop-a")}, nil
}

func (p *w2bPromotionClient) UpdateGiftProgram(_ context.Context, in *promotionv1.UpdateGiftProgramRequest, _ ...grpc.CallOption) (*promotionv1.UpdateGiftProgramResponse, error) {
	if in.GetProgramId() == "gp-ended" {
		return nil, status.Error(codes.FailedPrecondition, "GIFT_PROGRAM_ENDED: chương trình đã kết thúc")
	}
	return &promotionv1.UpdateGiftProgramResponse{Program: testGiftProgram(in.GetProgramId(), "shop-a"), Warnings: []string{"SKU đang có giá giảm"}}, nil
}

func (p *w2bPromotionClient) EndGiftProgram(_ context.Context, in *promotionv1.EndGiftProgramRequest, _ ...grpc.CallOption) (*promotionv1.EndGiftProgramResponse, error) {
	return &promotionv1.EndGiftProgramResponse{Program: testGiftProgram(in.GetProgramId(), "shop-a")}, nil
}

func (p *w2bPromotionClient) ListGiftPrograms(_ context.Context, in *promotionv1.ListGiftProgramsRequest, _ ...grpc.CallOption) (*promotionv1.ListGiftProgramsResponse, error) {
	return &promotionv1.ListGiftProgramsResponse{Programs: []*promotionv1.GiftProgram{testGiftProgram("gp-1", in.GetShopId())}, Total: 1}, nil
}

func (p *w2bPromotionClient) ListActiveGiftPrograms(_ context.Context, in *promotionv1.ListActiveGiftProgramsRequest, _ ...grpc.CallOption) (*promotionv1.ListActiveGiftProgramsResponse, error) {
	return &promotionv1.ListActiveGiftProgramsResponse{Programs: []*promotionv1.GiftProgram{testGiftProgram("gp-1", in.GetShopId())}}, nil
}

func TestGiftProgramRoutes(t *testing.T) {
	h, authMgr, _, _, promoMock, orderMock, _, _ := newW2BTestHarness(t)
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")
	sellerTok, _, _, _ := authMgr.SignAccessToken("seller-a", "seller", "shop-a")
	do := func(method, path, token, body string) (int, string) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", "idem-"+t.Name()+method+path)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}

	const valid = `{"name":"Mua 2 tặng 1","starts_at":"2026-12-24T00:00:00Z","ends_at":"2026-12-31T00:00:00Z","sku_ids":["sku-a1"],"buy_quantity":2,"gift_quantity":1,"gift_sku_id":"sku-gift","min_order_vnd":100000,"max_gifts_per_order":3,"per_user_limit":5,"total_limit":10}`
	code, body := do(http.MethodPost, "/api/v1/seller/gift-programs", sellerTok, valid)
	if code != http.StatusCreated {
		t.Fatalf("create: want 201, got %d (%s)", code, body)
	}
	for _, want := range []string{`"warnings":[]`, `"status":"ACTIVE"`, `"skus":[{"sku_id":"sku-a1","product_id":"prod-1"}]`, `"product_name":"Túi vải"`, `"unit_price_vnd":59000`, `"gifted_count":4`} {
		if !strings.Contains(body, want) {
			t.Errorf("create response misses %s: %s", want, body)
		}
	}
	in := promoMock.lastGiftInput
	if in.GetBuyQuantity() != 2 || in.GetGiftQuantity() != 1 || in.GetGiftSkuId() != "sku-gift" || in.GetMinOrderVnd() != 100000 ||
		in.GetMaxGiftsPerOrder() != 3 || in.GetPerUserLimit() != 5 || in.GetTotalLimit() != 10 || len(in.GetSkuIds()) != 1 || in.GetStartsAt() == nil || in.GetEndsAt() == nil {
		t.Errorf("create body was not forwarded in full: %+v", in)
	}
	if code, body := do(http.MethodPost, "/api/v1/seller/gift-programs", sellerTok, `{"starts_at":"hôm nay"}`); code != http.StatusBadRequest {
		t.Errorf("bad timestamp: want 400, got %d (%s)", code, body)
	}
	if code, body := do(http.MethodGet, "/api/v1/seller/gift-programs?status=NOPE", sellerTok, ""); code != http.StatusBadRequest {
		t.Errorf("bad status filter: want 400, got %d (%s)", code, body)
	}
	if code, body := do(http.MethodPut, "/api/v1/seller/gift-programs/gp-ended", sellerTok, valid); code != http.StatusConflict || !strings.Contains(body, `"GIFT_PROGRAM_ENDED"`) {
		t.Errorf("update ended: want 409 GIFT_PROGRAM_ENDED, got %d (%s)", code, body)
	}
	if code, body := do(http.MethodGet, "/api/v1/gift-programs/active", "", ""); code != http.StatusBadRequest {
		t.Errorf("active list without filter: want 400, got %d (%s)", code, body)
	}

	// The gifts the buyer saw reach the order service unchanged.
	code, body = do(http.MethodPost, "/api/v1/checkout", buyerTok,
		`{"address_id":"a1","payment_method":"COD","sales_channel":"MARKETPLACE","items":[{"sku_id":"sku-a1","quantity":2}],"expected_gifts":[{"gift_program_id":"gp-1","sku_id":"sku-gift","quantity":1}]}`)
	if code != http.StatusCreated {
		t.Fatalf("checkout: want 201, got %d (%s)", code, body)
	}
	if g := orderMock.lastCheckoutReq.GetExpectedGifts(); len(g) != 1 || g[0].GetGiftProgramId() != "gp-1" || g[0].GetSkuId() != "sku-gift" || g[0].GetQuantity() != 1 {
		t.Errorf("expected_gifts not forwarded: %+v", g)
	}
}

func TestGiftFieldsInResponses(t *testing.T) {
	bd := mapDiscountBreakdown(&promotionv1.DiscountBreakdown{Shops: []*promotionv1.ShopDiscountBreakdown{
		{ShopId: "shop-a", Gifts: []*promotionv1.GiftItem{{GiftProgramId: "gp-1", SkuId: "sku-gift", Quantity: 1, EntitledQuantity: 2, ShortageReason: "OUT_OF_GIFTS"}}},
		{ShopId: "shop-b"},
	}})
	raw, err := json.Marshal(bd)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"entitled_quantity":2`, `"shortage_reason":"OUT_OF_GIFTS"`, `"gifts":[]`} {
		if !strings.Contains(string(raw), want) {
			t.Errorf("breakdown misses %s: %s", want, raw)
		}
	}
	if it := mapOrderView(&orderv1.Order{Items: []*orderv1.OrderItem{{GiftProgramId: "gp-1"}}}, false, false).Items[0]; it.GiftProgramID != "gp-1" {
		t.Errorf("order item loses gift_program_id: %+v", it)
	}
	pub := mapPublicOrderSummary(&orderv1.PublicOrderSummary{Items: []*orderv1.PublicOrderItem{{IsGift: true}, {}}})
	if !pub.Items[0].IsGift || pub.Items[1].IsGift {
		t.Errorf("public lookup must mark only the gift row: %+v", pub.Items)
	}
}

func TestGiftErrorCodes(t *testing.T) {
	for _, tc := range []struct {
		grpc     codes.Code
		wantHTTP int
		wantCode string
	}{
		{codes.InvalidArgument, http.StatusBadRequest, "INVALID_GIFT_PROGRAM"},
		{codes.AlreadyExists, http.StatusConflict, "GIFT_PROGRAM_OVERLAP"},
		{codes.FailedPrecondition, http.StatusConflict, "GIFT_CHANGED"},
		{codes.FailedPrecondition, http.StatusConflict, "GIFT_PROGRAM_ENDED"},
	} {
		if gotHTTP, gotCode, _ := httpx.MapGRPCError(status.Error(tc.grpc, tc.wantCode+": chi tiết")); gotHTTP != tc.wantHTTP || gotCode != tc.wantCode {
			t.Errorf("%s: got (%d, %s)", tc.wantCode, gotHTTP, gotCode)
		}
	}
}
