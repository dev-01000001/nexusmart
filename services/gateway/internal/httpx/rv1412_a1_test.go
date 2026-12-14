package httpx

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// R4-ai-09: Gateway MapGRPCError must preserve GUARDRAIL_BLOCKED (400) and SHOP_BUDGET_EXCEEDED (429).
func TestRV1412_A1_09_MapGRPCErrorPreservesGuardrailAndShopBudgetCodes(t *testing.T) {
	t.Parallel()

	st1, code1, msg1 := MapGRPCError(status.Error(codes.InvalidArgument, "GUARDRAIL_BLOCKED: Yêu cầu không hợp lệ."))
	if st1 != http.StatusBadRequest || code1 != "GUARDRAIL_BLOCKED" || msg1 == "" {
		t.Fatalf("GUARDRAIL_BLOCKED: got (%d, %q, %q), want (400, GUARDRAIL_BLOCKED, non-empty)", st1, code1, msg1)
	}

	st2, code2, msg2 := MapGRPCError(status.Error(codes.ResourceExhausted, "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay."))
	if st2 != http.StatusTooManyRequests || code2 != "SHOP_BUDGET_EXCEEDED" || msg2 == "" {
		t.Fatalf("SHOP_BUDGET_EXCEEDED: got (%d, %q, %q), want (429, SHOP_BUDGET_EXCEEDED, non-empty)", st2, code2, msg2)
	}
}

// R1-pay-04 (Round 2): Gateway MapGRPCError must preserve PROVIDER_CIRCUIT_OPEN (HTTP 503)
// with user-friendly Vietnamese glossary copy (never leaking raw English "circuit open" or falling back to UNAVAILABLE).
func TestRV1412_R1Pay04_MapGRPCErrorPreservesProviderCircuitOpen(t *testing.T) {
	t.Parallel()

	const wantMsg = "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút."

	err := status.Error(codes.Unavailable, "PROVIDER_CIRCUIT_OPEN: payment provider circuit open")
	gotHTTP, gotCode, gotMsg := MapGRPCError(err)
	if gotHTTP != http.StatusServiceUnavailable || gotCode != "PROVIDER_CIRCUIT_OPEN" || gotMsg != wantMsg {
		t.Fatalf("MapGRPCError(PROVIDER_CIRCUIT_OPEN): got (%d, %q, %q), want (503, %q, %q)",
			gotHTTP, gotCode, gotMsg, "PROVIDER_CIRCUIT_OPEN", wantMsg)
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/payments/retry", nil)
	WriteGRPCError(rec, req, err)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("WriteGRPCError HTTP status = %d, want 503 (body=%s)", rec.Code, rec.Body.String())
	}
	var env ErrorEnvelope
	if uErr := json.Unmarshal(rec.Body.Bytes(), &env); uErr != nil {
		t.Fatalf("unmarshal envelope: %v", uErr)
	}
	if env.Error.Code != "PROVIDER_CIRCUIT_OPEN" || env.Error.Message != wantMsg {
		t.Fatalf("WriteGRPCError envelope = (%q, %q), want (%q, %q)",
			env.Error.Code, env.Error.Message, "PROVIDER_CIRCUIT_OPEN", wantMsg)
	}
	if strings.Contains(strings.ToLower(env.Error.Message), "circuit") {
		t.Fatalf("error message must not leak internal technical term 'circuit': %q", env.Error.Message)
	}

	// Suffix boundary must not false-match.
	extraHTTP, extraCode, extraMsg := MapGRPCError(status.Error(codes.Unavailable, "PROVIDER_CIRCUIT_OPEN_EXTRA: other"))
	if extraHTTP != http.StatusServiceUnavailable || extraCode != "UNAVAILABLE" || extraMsg != "service temporarily unavailable" {
		t.Fatalf("suffix boundary: got (%d, %q, %q), want (503, UNAVAILABLE, service temporarily unavailable)",
			extraHTTP, extraCode, extraMsg)
	}
}

// R1-pay-01 (Round 3): Gateway MapGRPCError must preserve PAYOUT_BLOCKED_BY_FEE_DEBT (HTTP 409)
// with admin-facing Vietnamese copy (no "bạn", instructs accountant to reject payout so seller
// can re-request net of fee debt, and never leaks internal key=value figures).
func TestRV1412_R1Pay01_MapGRPCErrorPreservesPayoutBlockedByFeeDebt(t *testing.T) {
	t.Parallel()

	const wantMsg = "Không thể duyệt lệnh rút tiền do cửa hàng còn công nợ phí trả hàng vượt quá số dư khả dụng. Vui lòng từ chối lệnh rút để người bán gửi lại yêu cầu sau khi trừ công nợ."

	err := status.Error(
		codes.FailedPrecondition,
		"PAYOUT_BLOCKED_BY_FEE_DEBT: available_vnd=0 fee_receivable_vnd=35000; reject payout so seller can re-request net of outstanding fee debt",
	)
	gotHTTP, gotCode, gotMsg := MapGRPCError(err)
	if gotHTTP != http.StatusConflict || gotCode != "PAYOUT_BLOCKED_BY_FEE_DEBT" || gotMsg != wantMsg {
		t.Fatalf("MapGRPCError(PAYOUT_BLOCKED_BY_FEE_DEBT): got (%d, %q, %q), want (409, %q, %q)",
			gotHTTP, gotCode, gotMsg, "PAYOUT_BLOCKED_BY_FEE_DEBT", wantMsg)
	}

	// Bare domain code without suffix also maps cleanly.
	bareHTTP, bareCode, bareMsg := MapGRPCError(status.Error(codes.FailedPrecondition, "PAYOUT_BLOCKED_BY_FEE_DEBT"))
	if bareHTTP != http.StatusConflict || bareCode != "PAYOUT_BLOCKED_BY_FEE_DEBT" || bareMsg != wantMsg {
		t.Fatalf("MapGRPCError(bare PAYOUT_BLOCKED_BY_FEE_DEBT): got (%d, %q, %q), want (409, %q, %q)",
			bareHTTP, bareCode, bareMsg, "PAYOUT_BLOCKED_BY_FEE_DEBT", wantMsg)
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/payouts/po-111/decision", nil)
	WriteGRPCError(rec, req, err)
	if rec.Code != http.StatusConflict {
		t.Fatalf("WriteGRPCError HTTP status = %d, want 409 (body=%s)", rec.Code, rec.Body.String())
	}
	var env ErrorEnvelope
	if uErr := json.Unmarshal(rec.Body.Bytes(), &env); uErr != nil {
		t.Fatalf("unmarshal envelope: %v", uErr)
	}
	if env.Error.Code != "PAYOUT_BLOCKED_BY_FEE_DEBT" || env.Error.Message != wantMsg {
		t.Fatalf("WriteGRPCError envelope = (%q, %q), want (%q, %q)",
			env.Error.Code, env.Error.Message, "PAYOUT_BLOCKED_BY_FEE_DEBT", wantMsg)
	}
	if env.AvailableVND != nil {
		t.Fatalf("WriteGRPCError must not populate available_vnd for PAYOUT_BLOCKED_BY_FEE_DEBT: got %d", *env.AvailableVND)
	}
	lowerMsg := strings.ToLower(env.Error.Message)
	for _, forbidden := range []string{"available_vnd", "fee_receivable_vnd", "=", "bạn", "reject payout"} {
		if strings.Contains(lowerMsg, forbidden) {
			t.Fatalf("error message must not contain %q: %q", forbidden, env.Error.Message)
		}
	}

	// Suffix boundary must not false-match.
	extraHTTP, extraCode, extraMsg := MapGRPCError(status.Error(codes.FailedPrecondition, "PAYOUT_BLOCKED_BY_FEE_DEBT_EXTRA: other"))
	if extraHTTP != http.StatusConflict || extraCode != "FAILED_PRECONDITION" || extraMsg != "PAYOUT_BLOCKED_BY_FEE_DEBT_EXTRA: other" {
		t.Fatalf("suffix boundary: got (%d, %q, %q), want (409, FAILED_PRECONDITION, PAYOUT_BLOCKED_BY_FEE_DEBT_EXTRA: other)",
			extraHTTP, extraCode, extraMsg)
	}
}
