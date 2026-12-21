package httpx

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestMapGRPCError_TronBo0912CanonicalCodes(t *testing.T) {
	cases := []struct {
		grpcCode codes.Code
		code     string
		wantHTTP int
	}{
		// InvalidArgument -> 400
		{codes.InvalidArgument, "INVALID_VACATION_UNTIL", http.StatusBadRequest},
		{codes.InvalidArgument, "INVALID_DATE_OF_BIRTH", http.StatusBadRequest},
		{codes.InvalidArgument, "HANDOFF_INVALID", http.StatusBadRequest},
		{codes.InvalidArgument, "INVALID_IMPORT_MODE", http.StatusBadRequest},
		{codes.InvalidArgument, "INVALID_CREDENTIAL_KEY", http.StatusBadRequest},
		{codes.InvalidArgument, "INVALID_PUSH_ENDPOINT", http.StatusBadRequest},
		{codes.InvalidArgument, "INVALID_PUSH_KEYS", http.StatusBadRequest},
		{codes.InvalidArgument, "INVALID_POLICY_SLUG", http.StatusBadRequest},
		{codes.InvalidArgument, "POLICY_BODY_TOO_LARGE", http.StatusBadRequest},
		{codes.InvalidArgument, "INVALID_DATE_RANGE", http.StatusBadRequest},

		// PermissionDenied -> 403
		{codes.PermissionDenied, "BUYER_BLOCKED_BY_SHOP", http.StatusForbidden},
		{codes.PermissionDenied, "VOUCHER_MESSAGE_SELLER_ONLY", http.StatusForbidden},
		{codes.PermissionDenied, "SUPPORT_TICKET_NOT_ASSIGNED", http.StatusForbidden},
		{codes.PermissionDenied, "OAUTH_EMAIL_UNVERIFIED", http.StatusForbidden},
		{codes.PermissionDenied, "OAUTH_EMAIL_REQUIRED", http.StatusForbidden},
		{codes.AlreadyExists, "OAUTH_EMAIL_TAKEN", http.StatusConflict},
		{codes.PermissionDenied, "ACCOUNT_LOCKED", http.StatusForbidden},

		// NotFound -> 404
		{codes.NotFound, "SHOP_NOT_FOUND", http.StatusNotFound},
		{codes.NotFound, "RECONCILIATION_RUN_NOT_FOUND", http.StatusNotFound},
		{codes.NotFound, "POLICY_DOC_NOT_FOUND", http.StatusNotFound},

		// FailedPrecondition -> 503
		{codes.FailedPrecondition, "OAUTH_DISABLED", http.StatusServiceUnavailable},
		{codes.FailedPrecondition, "CREDENTIALS_ENCRYPTION_UNAVAILABLE", http.StatusServiceUnavailable},

		// FailedPrecondition -> 409
		{codes.FailedPrecondition, "CASE_NOT_OPEN", http.StatusConflict},
		{codes.FailedPrecondition, "SUPPORT_TICKET_CLOSED", http.StatusConflict},
		{codes.FailedPrecondition, "SUPPORT_TICKET_NO_CONVERSATION", http.StatusConflict},
		{codes.FailedPrecondition, "SHOP_ON_VACATION", http.StatusConflict},
		{codes.FailedPrecondition, "SHOP_NOT_ACTIVE", http.StatusConflict},
		{codes.FailedPrecondition, "EXCHANGE_OUT_OF_STOCK", http.StatusConflict},
		{codes.FailedPrecondition, "EXCHANGE_PRICE_HIGHER", http.StatusConflict},
		{codes.FailedPrecondition, "VOUCHER_NEW_USER_ONLY", http.StatusConflict},
		{codes.FailedPrecondition, "FLASH_SALE_NOT_ACTIVE", http.StatusConflict},
		{codes.FailedPrecondition, "FLASH_SALE_ADMISSION_REQUIRED", http.StatusConflict},
		{codes.FailedPrecondition, "FLASH_SALE_ADMISSION_INVALID", http.StatusConflict},
		{codes.FailedPrecondition, "STOCK_BELOW_RESERVED", http.StatusConflict},
		{codes.FailedPrecondition, "NO_SUPPORTED_CARRIER_FOR_PICKUP", http.StatusConflict},
		{codes.FailedPrecondition, "PUSH_SUBSCRIPTION_LIMIT_REACHED", http.StatusConflict},
		{codes.FailedPrecondition, "PUSH_DISABLED", http.StatusConflict},

		// Unimplemented -> 501
		{codes.Unimplemented, "UNSUPPORTED", http.StatusNotImplemented},

		// Unavailable -> 503 (whitelisted safe domain code only)
		{codes.Unavailable, "MODERATION_UNAVAILABLE", http.StatusServiceUnavailable},
	}

	for _, tc := range cases {
		t.Run(tc.code, func(t *testing.T) {
			msg := tc.code + ": Thông báo lỗi tiếng Việt."
			gotHTTP, gotCode, gotMsg := MapGRPCError(status.Error(tc.grpcCode, msg))
			if gotHTTP != tc.wantHTTP || gotCode != tc.code || gotMsg != msg {
				t.Fatalf("MapGRPCError(%v, %q): want (%d, %q, %q), got (%d, %q, %q)",
					tc.grpcCode, msg, tc.wantHTTP, tc.code, msg, gotHTTP, gotCode, gotMsg)
			}

			// Verify WriteGRPCError preserves canonical code & message (including for 503 FailedPrecondition).
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/v1/test", nil)
			WriteGRPCError(rec, req, status.Error(tc.grpcCode, msg))
			if rec.Code != tc.wantHTTP {
				t.Fatalf("WriteGRPCError HTTP status: want %d, got %d (%s)", tc.wantHTTP, rec.Code, rec.Body.String())
			}
			var env ErrorEnvelope
			if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
				t.Fatalf("decode error envelope: %v", err)
			}
			if env.Error.Code != tc.code || env.Error.Message != msg {
				t.Fatalf("WriteGRPCError envelope: want code=%q msg=%q, got code=%q msg=%q",
					tc.code, msg, env.Error.Code, env.Error.Message)
			}
		})
	}

	// Negative boundary: suffix word must not false-match prefix code.
	gotHTTP, gotCode, _ := MapGRPCError(status.Error(codes.FailedPrecondition, "OAUTH_DISABLED_EXTRA: nope"))
	if gotHTTP != http.StatusConflict || gotCode != "FAILED_PRECONDITION" {
		t.Fatalf("unexpected prefix false-match: got (%d, %q)", gotHTTP, gotCode)
	}
	gotHTTP2, gotCode2, gotMsg2 := MapGRPCError(status.Error(codes.Unavailable, "MODERATION_UNAVAILABLE_EXTRA: dial tcp 10.0.0.5:50052"))
	if gotHTTP2 != http.StatusServiceUnavailable || gotCode2 != "UNAVAILABLE" || gotMsg2 != "service temporarily unavailable" {
		t.Fatalf("unexpected Unavailable false-match: got (%d, %q, %q)", gotHTTP2, gotCode2, gotMsg2)
	}
}
