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

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type pickupAddressUserClient struct {
	userv1.UserServiceClient
	calls   int
	lastReq *userv1.UpdateShopPickupAddressRequest
	resp    *userv1.UpdateShopPickupAddressResponse
	err     error
}

func (c *pickupAddressUserClient) UpdateShopPickupAddress(_ context.Context, in *userv1.UpdateShopPickupAddressRequest, _ ...grpc.CallOption) (*userv1.UpdateShopPickupAddressResponse, error) {
	c.calls++
	c.lastReq = in
	if c.err != nil {
		return nil, c.err
	}
	return c.resp, nil
}

func TestUCSHIP06_GatewayPatchSellerShopPickupAddress(t *testing.T) {
	authMgr, err := authtest.NewManager("ship06-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")
	adminTok, _, _, _ := authMgr.SignAccessToken("admin-1", "admin", "")
	sellerNoShopTok, _, _, _ := authMgr.SignAccessToken("seller-noshop", "seller", "")
	sellerTok, _, _, _ := authMgr.SignAccessToken("owner-1", "seller", "shop-active-1")

	userClient := &pickupAddressUserClient{}
	h := New(Dependencies{
		ServiceName: "gateway-ship06-test",
		AuthManager: authMgr,
		Clients: &clients.Clients{
			User:    userClient,
			Timeout: 5 * time.Second,
		},
		Logger: logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	doPatch := func(token, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/seller/shop/pickup-address", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	validAddrID := uuid.NewString()

	t.Run("unauthenticated returns 401 and non-seller returns 403", func(t *testing.T) {
		if rec := doPatch("", `{"address_id":"`+validAddrID+`"}`); rec.Code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated: want 401, got %d body=%s", rec.Code, rec.Body.String())
		}
		for name, tok := range map[string]string{
			"buyer":          buyerTok,
			"admin":          adminTok,
			"seller-no-shop": sellerNoShopTok,
		} {
			if rec := doPatch(tok, `{"address_id":"`+validAddrID+`"}`); rec.Code != http.StatusForbidden {
				t.Fatalf("%s: want 403, got %d body=%s", name, rec.Code, rec.Body.String())
			}
		}
		if userClient.calls != 0 {
			t.Fatalf("expected 0 gRPC calls for unauthorized requests, got %d", userClient.calls)
		}
	})

	t.Run("invalid request bodies return 400 without calling gRPC", func(t *testing.T) {
		badBodies := []struct {
			name string
			body string
		}{
			{"empty body", ``},
			{"malformed JSON", `{bad`},
			{"missing address_id", `{}`},
			{"blank address_id", `{"address_id":"   "}`},
			{"non-UUID address_id", `{"address_id":"not-a-uuid"}`},
		}
		for _, tc := range badBodies {
			rec := doPatch(sellerTok, tc.body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("%s: want 400, got %d body=%s", tc.name, rec.Code, rec.Body.String())
			}
		}
		if userClient.calls != 0 {
			t.Fatalf("expected 0 gRPC calls for invalid bodies, got %d", userClient.calls)
		}
	})

	t.Run("valid seller request forwards trimmed address_id and returns updated shop", func(t *testing.T) {
		userClient.err = nil
		userClient.resp = &userv1.UpdateShopPickupAddressResponse{
			Shop: &userv1.Shop{
				Id:              "shop-active-1",
				OwnerUserId:     "owner-1",
				Name:            "Shop Active",
				Slug:            "shop-active",
				PickupAddressId: validAddrID,
				Status:          userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			},
		}

		rec := doPatch(sellerTok, `{"address_id":"  `+validAddrID+`  ","shop_id":"forged-shop"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("valid update: want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if userClient.calls != 1 {
			t.Fatalf("expected 1 gRPC call, got %d", userClient.calls)
		}
		if userClient.lastReq.GetAddressId() != validAddrID {
			t.Fatalf("forwarded address_id = %q, want %q", userClient.lastReq.GetAddressId(), validAddrID)
		}

		var out struct {
			Shop struct {
				ID              string `json:"id"`
				PickupAddressID string `json:"pickup_address_id"`
				Status          string `json:"status"`
			} `json:"shop"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if out.Shop.ID != "shop-active-1" || out.Shop.PickupAddressID != validAddrID || out.Shop.Status != "ACTIVE" {
			t.Fatalf("unexpected response payload: %+v", out.Shop)
		}
	})

	t.Run("gRPC errors map to expected HTTP status codes", func(t *testing.T) {
		cases := []struct {
			name     string
			grpcErr  error
			wantCode int
		}{
			{"other user address", status.Error(codes.PermissionDenied, "pickup address does not belong to shop owner"), http.StatusForbidden},
			{"missing address", status.Error(codes.NotFound, "pickup address not found"), http.StatusNotFound},
			{"non-ACTIVE shop", status.Error(codes.FailedPrecondition, "only ACTIVE shops can update pickup address"), http.StatusConflict},
		}
		for _, tc := range cases {
			userClient.err = tc.grpcErr
			rec := doPatch(sellerTok, `{"address_id":"`+validAddrID+`"}`)
			if rec.Code != tc.wantCode {
				t.Fatalf("%s: want %d, got %d body=%s", tc.name, tc.wantCode, rec.Code, rec.Body.String())
			}
		}
	})
}
