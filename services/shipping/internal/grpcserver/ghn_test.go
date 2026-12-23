package grpcserver

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/service"
	"github.com/nexusmart/core/services/shipping/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestGHNOperationsAreForTheSellerOrStaff(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	ghn := carrier.NewResilientCarrier(carrier.NewGHNAdapter(carrier.GHNConfig{Mode: "mock"}), carrier.DefaultResilienceConfig(log))
	srv := New(service.NewShippingService(newStubRepo(), carrier.NewAggregator(log, ghn), nil, nil, log))
	order := &shippingv1.CreateShipmentRequest{OrderId: "ord-1", ShopId: "shop-1", BuyerId: "buyer-1", CarrierCode: "ghn", WeightGrams: 500}
	if _, err := srv.CreateShipment(ctxWithService("order-service"), order); err != nil {
		t.Fatal(err)
	}

	callers := []struct {
		name                       string
		ctx                        context.Context
		options, giveBack, settled codes.Code
	}{
		{"nobody", context.Background(), codes.Unauthenticated, codes.Unauthenticated, codes.Unauthenticated},
		{"buyer", ctxWithRole("buyer-1", "buyer", ""), codes.PermissionDenied, codes.PermissionDenied, codes.PermissionDenied},
		{"seller without a shop", ctxWithRole("seller-0", "seller", ""), codes.PermissionDenied, codes.PermissionDenied, codes.PermissionDenied},
		{"seller of another shop", ctxWithRole("seller-2", "seller", "shop-2"), codes.OK, codes.PermissionDenied, codes.PermissionDenied},
		// The parcel has not failed, so the owner gets past the permission check only.
		{"owner", ctxWithRole("seller-1", "seller", "shop-1"), codes.OK, codes.FailedPrecondition, codes.PermissionDenied},
		{"service", ctxWithService("order-service"), codes.PermissionDenied, codes.PermissionDenied, codes.PermissionDenied},
		{"moderator", ctxWithRole("mod-1", "moderator", ""), codes.PermissionDenied, codes.PermissionDenied, codes.PermissionDenied},
		{"accountant", ctxWithRole("acc-1", "accountant", ""), codes.PermissionDenied, codes.PermissionDenied, codes.OK},
	}
	for _, c := range callers {
		_, options := srv.GetShipmentOptions(c.ctx, &shippingv1.GetShipmentOptionsRequest{CarrierCode: "ghn"})
		_, giveBack := srv.RequestShipmentReturn(c.ctx, &shippingv1.RequestShipmentReturnRequest{OrderId: "ord-1"})
		_, settled := srv.AdminGetCarrierSettlement(c.ctx, &shippingv1.AdminGetCarrierSettlementRequest{OrderId: "ord-1"})
		if status.Code(options) != c.options || status.Code(giveBack) != c.giveBack || status.Code(settled) != c.settled {
			t.Errorf("%s: options %v, return %v, settlement %v", c.name, options, giveBack, settled)
		}
	}
}

func TestShipmentEstimatePrefersTheCarriersDate(t *testing.T) {
	want := time.Date(2026, 12, 27, 16, 59, 59, 0, time.UTC)
	sh := store.Shipment{Status: carrier.StatusDelivering, ServiceCode: "STANDARD", CreatedAt: want.AddDate(0, 0, -9), ExpectedDeliveryAt: &want}
	if got := toProtoShipment(&sh).GetEstimatedDeliveryAt(); !got.AsTime().Equal(want) {
		t.Errorf("estimate = %v, want %v", got.AsTime(), want)
	}
	sh.Status = carrier.StatusFailed
	if got := toProtoShipment(&sh).GetEstimatedDeliveryAt(); got != nil {
		t.Errorf("failed delivery: estimate = %v, want none", got)
	}
}
