package grpcserver

import (
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/service"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// R4-ai-09: gRPC error mapping must preserve SHOP_BUDGET_EXCEEDED and GUARDRAIL_BLOCKED domain prefixes.
func TestRV1412_A1_09_MapErrorPrefixesShopBudgetAndGuardrailBlocked(t *testing.T) {
	t.Parallel()

	shopBudgetErr := &service.DomainError{
		Kind:    service.ErrBudgetExceeded,
		Code:    "SHOP_BUDGET_EXCEEDED",
		Message: "Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.",
	}
	grpcBudgetErr := mapError(shopBudgetErr)
	stBudget, _ := status.FromError(grpcBudgetErr)
	if stBudget.Code() != codes.ResourceExhausted || !strings.HasPrefix(stBudget.Message(), "SHOP_BUDGET_EXCEEDED: ") {
		t.Fatalf("SHOP_BUDGET_EXCEEDED mapError = (%v, %q), want (ResourceExhausted, prefix SHOP_BUDGET_EXCEEDED: )",
			stBudget.Code(), stBudget.Message())
	}

	guardErr := &service.DomainError{
		Kind:    service.ErrInvalidArgument,
		Code:    "GUARDRAIL_BLOCKED",
		Message: "Nội dung không hợp lệ.",
	}
	grpcGuardErr := mapError(guardErr)
	stGuard, _ := status.FromError(grpcGuardErr)
	if stGuard.Code() != codes.InvalidArgument || !strings.HasPrefix(stGuard.Message(), "GUARDRAIL_BLOCKED: ") {
		t.Fatalf("GUARDRAIL_BLOCKED mapError = (%v, %q), want (InvalidArgument, prefix GUARDRAIL_BLOCKED: )",
			stGuard.Code(), stGuard.Message())
	}
}
