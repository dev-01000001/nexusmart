package router

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type ghnShippingClient struct {
	shippingv1.ShippingServiceClient
	calls     []string
	options   *shippingv1.GetShipmentOptionsRequest
	settings  *shippingv1.UpdateShopShippingSettingsRequest
	returnErr error
}

func (c *ghnShippingClient) GetShipmentOptions(_ context.Context, in *shippingv1.GetShipmentOptionsRequest, _ ...grpc.CallOption) (*shippingv1.GetShipmentOptionsResponse, error) {
	c.calls = append(c.calls, "options")
	c.options = in
	return &shippingv1.GetShipmentOptionsResponse{DeliveryWarning: "Khu vực quá tải"}, nil
}

func (c *ghnShippingClient) RequestShipmentReturn(_ context.Context, in *shippingv1.RequestShipmentReturnRequest, _ ...grpc.CallOption) (*shippingv1.RequestShipmentReturnResponse, error) {
	c.calls = append(c.calls, "return "+in.GetOrderId())
	return &shippingv1.RequestShipmentReturnResponse{Shipment: &shippingv1.Shipment{
		OrderId: in.GetOrderId(), Status: shippingv1.ShipmentStatus_SHIPMENT_STATUS_RETURNING,
	}}, c.returnErr
}

func (c *ghnShippingClient) AdminGetCarrierSettlement(_ context.Context, in *shippingv1.AdminGetCarrierSettlementRequest, _ ...grpc.CallOption) (*shippingv1.AdminGetCarrierSettlementResponse, error) {
	c.calls = append(c.calls, "settlement "+in.GetOrderId())
	return &shippingv1.AdminGetCarrierSettlementResponse{
		Available: true, ActualFeeVnd: 60500, CodCollectedAt: timestamppb.New(time.Date(2026, 12, 24, 3, 0, 0, 0, time.UTC)),
	}, nil
}

func (c *ghnShippingClient) UpdateShopShippingSettings(_ context.Context, in *shippingv1.UpdateShopShippingSettingsRequest, _ ...grpc.CallOption) (*shippingv1.UpdateShopShippingSettingsResponse, error) {
	c.settings = in
	return &shippingv1.UpdateShopShippingSettingsResponse{Settings: &shippingv1.ShopShippingSettings{InspectionPolicy: in.GetInspectionPolicy()}}, nil
}

type ghnOrderClient struct {
	orderv1.OrderServiceClient
	ship *orderv1.SellerShipOrderRequest
}

func (c *ghnOrderClient) SellerShipOrder(_ context.Context, in *orderv1.SellerShipOrderRequest, _ ...grpc.CallOption) (*orderv1.SellerShipOrderResponse, error) {
	c.ship = in
	return &orderv1.SellerShipOrderResponse{Order: &orderv1.Order{Id: in.GetOrderId()}}, nil
}

func TestGHNRoutes(t *testing.T) {
	authMgr, err := authtest.NewManager("ghn-routes-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	token := func(role, shopID string) string {
		tok, _, _, _ := authMgr.SignAccessToken(role+"-1", role, shopID)
		return tok
	}
	shipping, order := &ghnShippingClient{}, &ghnOrderClient{}
	var labelPath string
	h := New(Dependencies{
		ServiceName: "ghn-routes-test",
		Clients:     &clients.Clients{Shipping: shipping, Order: order, Timeout: 5 * time.Second},
		AuthManager: authMgr,
		Logger:      logger.New("ghn-routes-test", logger.WithWriter(io.Discard)),
		ShippingLabelProxy: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			labelPath = r.URL.Path
		}),
	})
	do := func(method, path, tok, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+tok)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	const (
		options    = "/api/v1/seller/shipping/options"
		giveBack   = "/api/v1/seller/orders/ord-1/shipment/return"
		labels     = "/api/v1/shipping/labels/carrier"
		settlement = "/api/v1/admin/orders/ord-1/carrier-settlement"
	)
	for _, c := range []struct{ method, path, role, shopID string }{
		{http.MethodPost, options, "buyer", ""}, {http.MethodPost, options, "seller", ""}, {http.MethodPost, options, "ops", ""},
		{http.MethodPost, giveBack, "buyer", ""}, {http.MethodPost, giveBack, "seller", ""}, {http.MethodPost, giveBack, "ops", ""},
		{http.MethodPost, labels, "buyer", ""}, {http.MethodPost, labels, "seller", ""}, {http.MethodPost, labels, "moderator", ""},
		{http.MethodGet, settlement, "buyer", ""}, {http.MethodGet, settlement, "seller", "shop-1"}, {http.MethodGet, settlement, "moderator", ""},
	} {
		if rec := do(c.method, c.path, token(c.role, c.shopID), "{}"); rec.Code != http.StatusForbidden {
			t.Errorf("%s as %s %s: got %d, want 403", c.path, c.role, c.shopID, rec.Code)
		}
	}
	if len(shipping.calls) != 0 || labelPath != "" {
		t.Fatalf("forbidden callers reached the shipping service: %v %s", shipping.calls, labelPath)
	}

	seller := token("seller", "shop-1")
	expect := func(rec *httptest.ResponseRecorder, code int, want ...string) {
		t.Helper()
		for _, w := range want {
			if rec.Code != code || !strings.Contains(rec.Body.String(), w) {
				t.Errorf("got %d %s, want %d with %s", rec.Code, rec.Body.String(), code, w)
			}
		}
	}
	expect(do(http.MethodPost, options, seller, `{"carrier_code":"ghn","to_ward_code":"00070","to_street_address":"12 Phố Huế"}`),
		200, `"pickup_shifts":[]`, `"delivery_warning":"Khu vực quá tải"`)
	if o := shipping.options; o.GetCarrierCode() != "ghn" || o.GetToWardCode() != "00070" || o.GetToStreetAddress() != "12 Phố Huế" {
		t.Errorf("options request = %+v", o)
	}
	expect(do(http.MethodPost, giveBack, seller, ""), 200, `"status":"RETURNING"`)
	shipping.returnErr = status.Error(codes.FailedPrecondition, "SHIPMENT_RETURN_NOT_ALLOWED: Chỉ yêu cầu hoàn hàng được khi đơn đang giao thất bại.")
	expect(do(http.MethodPost, giveBack, seller, ""), 409, `"SHIPMENT_RETURN_NOT_ALLOWED"`)
	expect(do(http.MethodGet, settlement, token("accountant", ""), ""), 200,
		`"available":true`, `"actual_fee_vnd":60500`, `"cod_collected_at":"2026-12-24T03:00:00Z"`, `"cod_transferred_at":""`)
	if do(http.MethodPost, labels, seller, "{}"); labelPath != labels {
		t.Errorf("label path = %q", labelPath)
	}
	expect(do(http.MethodPost, "/api/v1/seller/orders/ord-1/ship", seller, `{"carrier_code":"ghn","pickup_shift":"Ca lấy 24-12-2026 (7h00 - 12h00)"}`), 200, `"ord-1"`)
	if got := order.ship.GetPickupShift(); got != "Ca lấy 24-12-2026 (7h00 - 12h00)" {
		t.Errorf("pickup shift = %q", got)
	}
	expect(do(http.MethodPut, "/api/v1/seller/shipping-settings", seller, `{"enabled_carrier_codes":["ghn"],"inspection_policy":"TRY_ON"}`), 200, `"inspection_policy":"TRY_ON"`)
	if got := shipping.settings.GetInspectionPolicy(); got != "TRY_ON" {
		t.Errorf("inspection policy = %q", got)
	}
}
