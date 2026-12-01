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

	cartv1 "github.com/nexusmart/core/gen/go/nexusmart/cart/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
)

type fakeCartClientForSelection struct {
	cartv1.CartServiceClient
	calls   int
	lastReq *cartv1.SetItemsSelectedRequest
}

func (f *fakeCartClientForSelection) SetItemsSelected(_ context.Context, in *cartv1.SetItemsSelectedRequest, _ ...grpc.CallOption) (*cartv1.SetItemsSelectedResponse, error) {
	f.calls++
	f.lastReq = in
	return &cartv1.SetItemsSelectedResponse{
		Cart: &cartv1.Cart{
			UserId: in.GetUserId(),
			ShopGroups: []*cartv1.CartShopGroup{
				{
					ShopId:      in.GetShopId(),
					SubtotalVnd: 240000,
					Items: []*cartv1.CartItem{
						{
							SkuId:    "sku-a1",
							ShopId:   in.GetShopId(),
							PriceVnd: 120000,
							Quantity: 2,
							Selected: in.GetSelected(),
						},
					},
				},
			},
			TotalItems:          2,
			TotalVnd:            240000,
			SelectedTotalItems:  2,
			SelectedSubtotalVnd: 240000,
		},
	}, nil
}

func TestGatewayPatchCartSelection(t *testing.T) {
	authMgr, err := authtest.NewManager("cart-selection-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", auth.RoleBuyer, "")

	cartMock := &fakeCartClientForSelection{}
	h := New(Dependencies{
		ServiceName: "gateway-cart-selection-test",
		Clients: &clients.Clients{
			Cart:    cartMock,
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		Logger:      logger.New("gateway-cart-selection-test", logger.WithWriter(io.Discard)),
	})

	doPatch := func(tok, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/cart/selection", strings.NewReader(body))
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		req.Header.Set("Content-Type", "application/json")
		h.ServeHTTP(rec, req)
		return rec
	}

	// 1. Unauthenticated -> 401.
	if rec := doPatch("", `{"sku_ids":["sku-a1"],"selected":false}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated: want 401, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 2. Malformed JSON -> 400.
	if rec := doPatch(buyerTok, `{bad json`); rec.Code != http.StatusBadRequest {
		t.Fatalf("malformed JSON: want 400, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 3. Missing required "selected" boolean -> 400 INVALID_ARGUMENT.
	if rec := doPatch(buyerTok, `{"sku_ids":["sku-a1"]}`); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"INVALID_ARGUMENT"`) {
		t.Fatalf("missing selected: want 400 INVALID_ARGUMENT, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 4. >200 sku_ids -> 400 INVALID_ARGUMENT without calling gRPC.
	ids := make([]string, 201)
	for i := range ids {
		ids[i] = fmt.Sprintf("sku-%d", i)
	}
	overBody, _ := json.Marshal(map[string]any{"sku_ids": ids, "selected": true})
	if rec := doPatch(buyerTok, string(overBody)); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"INVALID_ARGUMENT"`) {
		t.Fatalf(">200 sku_ids: want 400 INVALID_ARGUMENT, got %d (%s)", rec.Code, rec.Body.String())
	}
	if cartMock.calls != 0 {
		t.Fatalf("invalid requests must not call CartService.SetItemsSelected, got %d calls", cartMock.calls)
	}

	// 5. Client-supplied user_id in body MUST be ignored; claims user_id is forwarded; response includes selected totals.
	rec := doPatch(buyerTok, `{"user_id":"victim-other","sku_ids":["sku-a1"],"selected":true,"shop_id":"shop-a"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("valid PATCH /cart/selection: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if cartMock.calls != 1 || cartMock.lastReq == nil {
		t.Fatalf("expected 1 SetItemsSelected gRPC call, got %d", cartMock.calls)
	}
	if cartMock.lastReq.GetUserId() != "buyer-1" {
		t.Fatalf("user_id in body must be ignored: want buyer-1 from claims, got %q", cartMock.lastReq.GetUserId())
	}
	if cartMock.lastReq.GetShopId() != "shop-a" || !cartMock.lastReq.GetSelected() || len(cartMock.lastReq.GetSkuIds()) != 1 || cartMock.lastReq.GetSkuIds()[0] != "sku-a1" {
		t.Fatalf("unexpected gRPC request: %+v", cartMock.lastReq)
	}

	var resp struct {
		Cart cartDTO `json:"cart"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response JSON: %v", err)
	}
	if resp.Cart.UserID != "buyer-1" || resp.Cart.TotalItems != 2 || resp.Cart.TotalVND != 240000 ||
		resp.Cart.SelectedTotalItems != 2 || resp.Cart.SelectedSubtotalVND != 240000 {
		t.Fatalf("unexpected cart DTO: %+v", resp.Cart)
	}
}
