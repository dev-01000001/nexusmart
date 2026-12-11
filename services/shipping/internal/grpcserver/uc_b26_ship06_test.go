package grpcserver

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"

	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/service"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type grpcPickupResolver struct {
	prov string
	ward string
}

func (r grpcPickupResolver) GetShopPickupCodes(_ context.Context, _ string) (string, string, error) {
	return r.prov, r.ward, nil
}

func TestUCB26_GRPCUpdateShipment_RBACAndErrorCodes(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := newStubRepo()
	agg := carrier.NewAggregator(
		logger,
		carrier.NewGHNAdapter(carrier.GHNConfig{Mode: carrier.ModeMock}),
		carrier.NewGHTKAdapter(carrier.GHTKConfig{Mode: carrier.ModeMock}),
		carrier.NewMockExpressAdapter(),
	)
	svc := service.NewShippingService(repo, agg, nil, nil, logger)
	srv := New(svc)

	orderSvcCtx := auth.WithClaims(context.Background(), &auth.Claims{Role: auth.ServiceRole, Service: "order-service"})
	otherSvcCtx := auth.WithClaims(context.Background(), &auth.Claims{Role: auth.ServiceRole, Service: "payment-service"})
	buyerCtx := auth.WithClaims(context.Background(), &auth.Claims{Role: auth.RoleBuyer})
	sellerCtx := auth.WithClaims(context.Background(), &auth.Claims{Role: auth.RoleSeller, ShopID: "shop-1"})
	adminCtx := auth.WithClaims(context.Background(), &auth.Claims{Role: auth.RoleAdmin})

	// Create one GHN shipment and one GHTK shipment via order-service.
	ghnResp, err := srv.CreateShipment(orderSvcCtx, &shippingv1.CreateShipmentRequest{
		OrderId:      "ord-grpc-b26-ghn",
		ShopId:       "shop-1",
		BuyerId:      "buyer-1",
		CarrierCode:  "ghn",
		ServiceCode:  "STANDARD",
		WeightGrams:  1000,
		CodAmountVnd: 100000,
		FromAddress:  &shippingv1.ShipmentAddress{Name: "Shop", Phone: "0901111111", ProvinceCode: "79", WardCode: "26740", StreetAddress: "1 Le Loi"},
		ToAddress:    &shippingv1.ShipmentAddress{Name: "Buyer", Phone: "0902222222", ProvinceCode: "79", WardCode: "26740", StreetAddress: "2 Nguyen Hue"},
	})
	if err != nil {
		t.Fatalf("CreateShipment(ghn): %v", err)
	}
	ghtkResp, err := srv.CreateShipment(orderSvcCtx, &shippingv1.CreateShipmentRequest{
		OrderId:     "ord-grpc-b26-ghtk",
		ShopId:      "shop-1",
		BuyerId:     "buyer-1",
		CarrierCode: "ghtk",
		ServiceCode: "ROAD",
		WeightGrams: 1000,
		FromAddress: &shippingv1.ShipmentAddress{Name: "Shop", Phone: "0901111111", ProvinceCode: "79", WardCode: "26740", StreetAddress: "1 Le Loi"},
		ToAddress:   &shippingv1.ShipmentAddress{Name: "Buyer", Phone: "0902222222", ProvinceCode: "79", WardCode: "26740", StreetAddress: "2 Nguyen Hue"},
	})
	if err != nil {
		t.Fatalf("CreateShipment(ghtk): %v", err)
	}

	updReq := &shippingv1.UpdateShipmentRequest{
		OrderId: "ord-grpc-b26-ghn",
		NewAddress: &shippingv1.ShipmentAddress{
			Name:          "Buyer Updated",
			Phone:         "0903333333",
			ProvinceCode:  "01",
			WardCode:      "00004",
			StreetAddress: "10 Trang Tien",
		},
		CodAmountVnd:    116000,
		HasCodAmountVnd: true,
	}

	// RBAC checks.
	if _, err := srv.UpdateShipment(context.Background(), updReq); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous UpdateShipment: want Unauthenticated, got %v", err)
	}
	for name, ctx := range map[string]context.Context{
		"buyer":         buyerCtx,
		"seller":        sellerCtx,
		"other_service": otherSvcCtx,
	} {
		if _, err := srv.UpdateShipment(ctx, updReq); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s UpdateShipment: want PermissionDenied, got %v", name, err)
		}
	}

	// order-service succeeds and recalculates cross-region fee.
	resp, err := srv.UpdateShipment(orderSvcCtx, updReq)
	if err != nil {
		t.Fatalf("order-service UpdateShipment(ghn): %v", err)
	}
	if !resp.GetUpdated() || resp.GetShipment().GetFeeVnd() <= ghnResp.GetShipment().GetFeeVnd() || resp.GetShipment().GetCodAmountVnd() != 116000 {
		t.Fatalf("unexpected UpdateShipment response: %+v (old fee=%d)", resp, ghnResp.GetShipment().GetFeeVnd())
	}

	// admin JWT is also permitted (idempotent replay).
	adminResp, err := srv.UpdateShipment(adminCtx, updReq)
	if err != nil || !adminResp.GetUpdated() {
		t.Fatalf("admin UpdateShipment replay failed: resp=%+v err=%v", adminResp, err)
	}

	// GHTK returns Unimplemented with UNSUPPORTED prefix.
	_, err = srv.UpdateShipment(orderSvcCtx, &shippingv1.UpdateShipmentRequest{
		ShipmentId: ghtkResp.GetShipment().GetShipmentId(),
		NewAddress: updReq.GetNewAddress(),
	})
	if status.Code(err) != codes.Unimplemented || !strings.Contains(err.Error(), "UNSUPPORTED:") {
		t.Fatalf("GHTK UpdateShipment: want Unimplemented/UNSUPPORTED, got %v", err)
	}
}

func TestUCSHIP06_GRPCUpdateShopShippingSettings_WarningsAndReject(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := newStubRepo()
	agg := carrier.NewAggregator(
		logger,
		carrier.NewGHNAdapter(carrier.GHNConfig{Mode: carrier.ModeMock}),
		carrier.NewGHTKAdapter(carrier.GHTKConfig{Mode: carrier.ModeMock}),
		carrier.NewMockExpressAdapter(),
	)
	svc := service.NewShippingService(repo, agg, nil, nil, logger)
	srv := New(svc)
	sellerCtx := auth.WithClaims(context.Background(), &auth.Claims{Role: auth.RoleSeller, ShopID: "shop-ship06"})

	// Con Dao -> GHN auto-disabled with warning.
	svc.SetShopPickupResolver(grpcPickupResolver{prov: "79", ward: "26732"})
	resp, err := srv.UpdateShopShippingSettings(sellerCtx, &shippingv1.UpdateShopShippingSettingsRequest{
		EnabledCarrierCodes: []string{"ghn", "ghtk"},
		DefaultWeightGrams:  500,
	})
	if err != nil {
		t.Fatalf("UpdateShopShippingSettings(Con Dao): %v", err)
	}
	if len(resp.GetDisabledCarrierCodes()) != 1 || resp.GetDisabledCarrierCodes()[0] != "ghn" {
		t.Fatalf("expected disabled_carrier_codes=[ghn], got %v", resp.GetDisabledCarrierCodes())
	}
	if len(resp.GetWarnings()) != 1 {
		t.Fatalf("expected 1 warning, got %v", resp.GetWarnings())
	}
	if len(resp.GetSettings().GetEnabledCarrierCodes()) != 1 || resp.GetSettings().GetEnabledCarrierCodes()[0] != "ghtk" {
		t.Fatalf("expected enabled_carrier_codes=[ghtk], got %v", resp.GetSettings().GetEnabledCarrierCodes())
	}

	// Hoang Sa -> 0 supported carriers -> FailedPrecondition NO_SUPPORTED_CARRIER_FOR_PICKUP.
	svc.SetShopPickupResolver(grpcPickupResolver{prov: "48", ward: "20333"})
	_, err = srv.UpdateShopShippingSettings(sellerCtx, &shippingv1.UpdateShopShippingSettingsRequest{
		EnabledCarrierCodes: []string{"ghn", "ghtk", "mock_express"},
		DefaultWeightGrams:  500,
	})
	if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "NO_SUPPORTED_CARRIER_FOR_PICKUP:") {
		t.Fatalf("Hoang Sa UpdateShopShippingSettings: want FailedPrecondition/NO_SUPPORTED_CARRIER_FOR_PICKUP, got %v", err)
	}
}
