package router

import (
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestActionDeadlineIsHiddenFromBuyers(t *testing.T) {
	o := &orderv1.Order{Id: "ord-1", ActionDeadlineAt: timestamppb.New(time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC))}
	if got := mapOrderForBuyer(o).ActionDeadlineAt; got != "" {
		t.Errorf("buyer sees %q", got)
	}
	for who, dto := range map[string]*orderDTO{"seller": mapOrderForSeller(o), "admin": mapOrderForAdmin(o)} {
		if dto.ActionDeadlineAt == "" {
			t.Errorf("%s does not see the deadline", who)
		}
	}
}

func TestShipmentExceptionKindIsExposed(t *testing.T) {
	if got := mapShipment(&shippingv1.Shipment{ExceptionKind: "LOST"}).ExceptionKind; got != "LOST" {
		t.Fatalf("exception_kind = %q", got)
	}
}
