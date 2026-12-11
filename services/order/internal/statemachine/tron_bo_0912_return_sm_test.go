package statemachine

import (
	"errors"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
)

func TestTronBo_ReturnStateMachine_ExchangeStatusAndReturnType(t *testing.T) {
	// PENDING -> EXCHANGED and ESCALATED -> EXCHANGED are valid; EXCHANGED is terminal.
	for _, from := range []orderv1.ReturnStatus{
		orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
	} {
		if err := ValidateReturnTransition(from, orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED); err != nil {
			t.Fatalf("expected %s -> EXCHANGED to be valid, got %v", from, err)
		}
	}
	for _, from := range []orderv1.ReturnStatus{
		orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT,
		orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT,
		orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
		orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		orderv1.ReturnStatus_RETURN_STATUS_REJECTED,
		orderv1.ReturnStatus_RETURN_STATUS_CLOSED,
		orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED,
	} {
		if err := ValidateReturnTransition(from, orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED); !errors.Is(err, ErrInvalidReturnTransition) {
			t.Fatalf("expected %s -> EXCHANGED to be invalid, got %v", from, err)
		}
	}
	if err := ValidateReturnTransition(orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED, orderv1.ReturnStatus_RETURN_STATUS_CLOSED); !errors.Is(err, ErrInvalidReturnTransition) {
		t.Fatalf("EXCHANGED must be terminal, got %v", err)
	}
	if !IsTerminalReturnStatus(orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED) {
		t.Fatalf("IsTerminalReturnStatus(EXCHANGED) = false, want true")
	}
	if got := ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED); got != "EXCHANGED" {
		t.Fatalf("ReturnStatusToString(EXCHANGED) = %q", got)
	}
	if got := StringToReturnStatus("EXCHANGED"); got != orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED {
		t.Fatalf("StringToReturnStatus(EXCHANGED) = %v", got)
	}

	if got := ReturnTypeToString(orderv1.ReturnType_RETURN_TYPE_UNSPECIFIED); got != "REFUND" {
		t.Fatalf("UNSPECIFIED return type = %q, want REFUND", got)
	}
	if got := ReturnTypeToString(orderv1.ReturnType_RETURN_TYPE_REFUND); got != "REFUND" {
		t.Fatalf("REFUND return type = %q", got)
	}
	if got := ReturnTypeToString(orderv1.ReturnType_RETURN_TYPE_EXCHANGE); got != "EXCHANGE" {
		t.Fatalf("EXCHANGE return type = %q", got)
	}
	if got := StringToReturnType("exchange"); got != orderv1.ReturnType_RETURN_TYPE_EXCHANGE {
		t.Fatalf("StringToReturnType(exchange) = %v", got)
	}
	if got := StringToReturnType("RETURN_TYPE_EXCHANGE"); got != orderv1.ReturnType_RETURN_TYPE_EXCHANGE {
		t.Fatalf("StringToReturnType(RETURN_TYPE_EXCHANGE) = %v", got)
	}
	if got := StringToReturnType(""); got != orderv1.ReturnType_RETURN_TYPE_REFUND {
		t.Fatalf("StringToReturnType(empty) = %v, want REFUND", got)
	}
}
