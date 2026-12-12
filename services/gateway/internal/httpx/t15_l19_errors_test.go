package httpx

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestMapGRPCError_T15L19DomainErrorCodes(t *testing.T) {
	cases := []struct {
		name     string
		grpcCode codes.Code
		msg      string
		wantHTTP int
		wantCode string
	}{
		{
			name:     "FLASH_SALE_QUEUE_FULL_ResourceExhausted",
			grpcCode: codes.ResourceExhausted,
			msg:      "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau.",
			wantHTTP: http.StatusTooManyRequests,
			wantCode: "FLASH_SALE_QUEUE_FULL",
		},
		{
			name:     "ResourceExhausted_GenericPreserved",
			grpcCode: codes.ResourceExhausted,
			msg:      "rate limit exceeded: please retry later",
			wantHTTP: http.StatusTooManyRequests,
			wantCode: "RESOURCE_EXHAUSTED",
		},
		{
			name:     "ResourceExhausted_SuffixBoundaryNoFalseMatch",
			grpcCode: codes.ResourceExhausted,
			msg:      "FLASH_SALE_QUEUE_FULL_EXTRA: other limit",
			wantHTTP: http.StatusTooManyRequests,
			wantCode: "RESOURCE_EXHAUSTED",
		},
		{
			name:     "REFUND_EXCEEDS_PAID_FailedPrecondition",
			grpcCode: codes.FailedPrecondition,
			msg:      "REFUND_EXCEEDS_PAID: refund exceeds paid amount: remaining=50000 requested=100000",
			wantHTTP: http.StatusConflict,
			wantCode: "REFUND_EXCEEDS_PAID",
		},
		{
			name:     "CART_LIMIT_EXCEEDED_FailedPrecondition",
			grpcCode: codes.FailedPrecondition,
			msg:      "CART_LIMIT_EXCEEDED: cart cannot contain more than 100 distinct items",
			wantHTTP: http.StatusConflict,
			wantCode: "CART_LIMIT_EXCEEDED",
		},
		{
			name:     "INVALID_PRICE_FailedPrecondition",
			grpcCode: codes.FailedPrecondition,
			msg:      "INVALID_PRICE: sku sku-1 has invalid price",
			wantHTTP: http.StatusConflict,
			wantCode: "INVALID_PRICE",
		},
		{
			name:     "PROVIDER_UNSUPPORTED_FailedPrecondition",
			grpcCode: codes.FailedPrecondition,
			msg:      "PROVIDER_UNSUPPORTED: Cổng chưa có dữ liệu: payOS chưa hỗ trợ truy vấn danh sách giao dịch để đối soát.",
			wantHTTP: http.StatusConflict,
			wantCode: "PROVIDER_UNSUPPORTED",
		},
		{
			name:     "BUYER_BLOCKED_BY_SHOP_PermissionDenied",
			grpcCode: codes.PermissionDenied,
			msg:      "BUYER_BLOCKED_BY_SHOP: Cửa hàng đã chặn tin nhắn từ tài khoản của bạn.",
			wantHTTP: http.StatusForbidden,
			wantCode: "BUYER_BLOCKED_BY_SHOP",
		},
		{
			name:     "VOUCHER_NEW_USER_ONLY_FailedPrecondition",
			grpcCode: codes.FailedPrecondition,
			msg:      "VOUCHER_NEW_USER_ONLY: Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng.",
			wantHTTP: http.StatusConflict,
			wantCode: "VOUCHER_NEW_USER_ONLY",
		},
		{
			name:     "FailedPrecondition_SuffixBoundaryNoFalseMatch",
			grpcCode: codes.FailedPrecondition,
			msg:      "REFUND_EXCEEDS_PAID_EXTRA: nope",
			wantHTTP: http.StatusConflict,
			wantCode: "FAILED_PRECONDITION",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := status.Error(tc.grpcCode, tc.msg)
			gotHTTP, gotCode, gotMsg := MapGRPCError(err)
			if gotHTTP != tc.wantHTTP || gotCode != tc.wantCode || gotMsg != tc.msg {
				t.Fatalf("MapGRPCError(%v, %q): want (%d, %q, %q), got (%d, %q, %q)",
					tc.grpcCode, tc.msg, tc.wantHTTP, tc.wantCode, tc.msg, gotHTTP, gotCode, gotMsg)
			}

			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/v1/test", nil)
			WriteGRPCError(rec, req, err)
			if rec.Code != tc.wantHTTP {
				t.Fatalf("WriteGRPCError HTTP status: want %d, got %d (%s)", tc.wantHTTP, rec.Code, rec.Body.String())
			}
			var env ErrorEnvelope
			if uErr := json.Unmarshal(rec.Body.Bytes(), &env); uErr != nil {
				t.Fatalf("decode error envelope: %v", uErr)
			}
			if env.Error.Code != tc.wantCode || env.Error.Message != tc.msg {
				t.Fatalf("WriteGRPCError envelope: want code=%q msg=%q, got code=%q msg=%q",
					tc.wantCode, tc.msg, env.Error.Code, env.Error.Message)
			}
		})
	}
}
