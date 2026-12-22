package grpcserver

import (
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

func TestShipmentEstimateOnlyBeforeFirstAttemptFails(t *testing.T) {
	created := time.Date(2026, 12, 22, 5, 0, 0, 0, time.UTC)
	sh := store.Shipment{ServiceCode: "STANDARD", FromProvinceCode: "01", ToProvinceCode: "79", CreatedAt: created}

	for _, st := range []string{carrier.StatusCreated, carrier.StatusPicking, carrier.StatusDelivering} {
		sh.Status = st
		if got := toProtoShipment(&sh).GetEstimatedDeliveryAt(); !got.AsTime().Equal(created.AddDate(0, 0, 4)) {
			t.Errorf("%s: estimate = %v, want 4 days after creation", st, got)
		}
	}
	for _, st := range []string{carrier.StatusFailed, carrier.StatusDelivered, carrier.StatusReturning, carrier.StatusReturned, carrier.StatusCancelled} {
		sh.Status = st
		if got := toProtoShipment(&sh).GetEstimatedDeliveryAt(); got != nil {
			t.Errorf("%s: estimate = %v, want none", st, got)
		}
	}
	sh.Status, sh.RedeliveryCount = carrier.StatusDelivering, 1
	if got := toProtoShipment(&sh).GetEstimatedDeliveryAt(); got != nil {
		t.Errorf("redelivery: estimate = %v, want none", got)
	}
	sh.RedeliveryCount, sh.Direction = 0, store.DirectionReturn
	if got := toProtoShipment(&sh).GetEstimatedDeliveryAt(); got != nil {
		t.Errorf("return parcel: estimate = %v, want none", got)
	}
}
