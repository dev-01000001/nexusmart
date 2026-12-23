package httpx

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nexusmart/core/pkg/common/telemetry"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type loggerContextKey struct{}

// WithLogger attaches a structured logger to ctx for downstream error logging.
func WithLogger(ctx context.Context, log *slog.Logger) context.Context {
	if log == nil {
		return ctx
	}
	return context.WithValue(ctx, loggerContextKey{}, log)
}

func loggerFromContext(ctx context.Context) *slog.Logger {
	if ctx != nil {
		if log, ok := ctx.Value(loggerContextKey{}).(*slog.Logger); ok && log != nil {
			return log
		}
	}
	return slog.Default()
}

// ErrorBody represents the standard NexusMart JSON error envelope body.
type ErrorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	TraceID string `json:"trace_id"`
}

// AddressFeeQuote carries the refreshed shipping quote returned alongside HTTP 409 ADDRESS_FEE_CHANGED (G2).
type AddressFeeQuote struct {
	OldShippingFeeVND  int64 `json:"old_shipping_fee_vnd"`
	NewShippingFeeVND  int64 `json:"new_shipping_fee_vnd"`
	FeeDeltaVND        int64 `json:"fee_delta_vnd"`
	NewTotalPayableVND int64 `json:"new_total_payable_vnd"`
}

// ErrorEnvelope matches docs/contracts.md Section 3 error schema (with optional quote for ADDRESS_FEE_CHANGED
// and available_vnd for INSUFFICIENT_BALANCE).
type ErrorEnvelope struct {
	Error        ErrorBody        `json:"error"`
	Quote        *AddressFeeQuote `json:"quote,omitempty"`
	AvailableVND *int64           `json:"available_vnd,omitempty"`
}

// WriteJSON encodes payload as JSON with statusCode.
func WriteJSON(w http.ResponseWriter, statusCode int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(payload)
}

// WriteError writes the standard NexusMart error envelope including trace_id.
func WriteError(w http.ResponseWriter, r *http.Request, statusCode int, code, message string) {
	traceID := ""
	if r != nil {
		traceID = telemetry.TraceIDFromContext(r.Context())
	}
	WriteJSON(w, statusCode, ErrorEnvelope{
		Error: ErrorBody{
			Code:    code,
			Message: message,
			TraceID: traceID,
		},
	})
}

func extractDomainCode(msg string, allowed ...string) string {
	trimmed := strings.TrimSpace(msg)
	for _, code := range allowed {
		if !strings.HasPrefix(trimmed, code) {
			continue
		}
		if len(trimmed) == len(code) {
			return code
		}
		switch trimmed[len(code)] {
		case ':', ' ', '(':
			return code
		}
	}
	return ""
}

// MapGRPCError translates a gRPC status error to HTTP status code, canonical code, and message.
func MapGRPCError(err error) (int, string, string) {
	st, ok := status.FromError(err)
	if !ok {
		return http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error"
	}

	msg := st.Message()
	switch st.Code() {
	case codes.InvalidArgument:
		if code := extractDomainCode(msg,
			"BANNED_CONTENT",
			"PROHIBITED_CATEGORY",
			"IMPORT_INVALID_HEADER",
			"IMPORT_TOO_MANY_ROWS",
			"IMPORT_FILE_TOO_LARGE",
			"IMPORT_INVALID_UTF8",
			"SITE_PAGE_RESERVED_SLUG",
			"INVALID_CURRENT_PASSWORD",
			"INVALID_VACATION_UNTIL",
			"INVALID_DATE_OF_BIRTH",
			"HANDOFF_INVALID",
			"INVALID_IMPORT_MODE",
			"INVALID_CREDENTIAL_KEY",
			"INVALID_PUSH_ENDPOINT",
			"INVALID_PUSH_KEYS",
			"INVALID_POLICY_SLUG",
			"POLICY_BODY_TOO_LARGE",
			"INVALID_DATE_RANGE",
			"GUARDRAIL_BLOCKED",
			"INVALID_GIFT_PROGRAM",
		); code != "" {
			return http.StatusBadRequest, code, msg
		}
		return http.StatusBadRequest, "INVALID_ARGUMENT", msg
	case codes.Unauthenticated:
		return http.StatusUnauthorized, "UNAUTHENTICATED", msg
	case codes.PermissionDenied:
		if code := extractDomainCode(msg,
			"MAKER_CHECKER_CONFLICT",
			"SITE_REVIEW_SELF",
			"BUYER_BLOCKED_BY_SHOP",
			"VOUCHER_MESSAGE_SELLER_ONLY",
			"SUPPORT_TICKET_NOT_ASSIGNED",
			"OAUTH_EMAIL_UNVERIFIED",
			"OAUTH_EMAIL_REQUIRED",
			"ACCOUNT_LOCKED",
		); code != "" {
			return http.StatusForbidden, code, msg
		}
		return http.StatusForbidden, "PERMISSION_DENIED", msg
	case codes.NotFound:
		if code := extractDomainCode(msg,
			"ORDER_LOOKUP_NOT_FOUND",
			"SHOP_NOT_FOUND",
			"RECONCILIATION_RUN_NOT_FOUND",
			"POLICY_DOC_NOT_FOUND",
		); code != "" {
			return http.StatusNotFound, code, msg
		}
		return http.StatusNotFound, "NOT_FOUND", msg
	case codes.AlreadyExists:
		if code := extractDomainCode(msg,
			"COLLECTION_SLUG_TAKEN",
			"SITE_REVIEW_ALREADY_DECIDED",
			"SITE_PAGE_SLUG_TAKEN",
			"OAUTH_EMAIL_TAKEN",
			"GIFT_PROGRAM_OVERLAP",
		); code != "" {
			return http.StatusConflict, code, msg
		}
		return http.StatusConflict, "ALREADY_EXISTS", msg
	case codes.Aborted:
		return http.StatusConflict, "ABORTED", msg
	case codes.FailedPrecondition:
		if code := extractDomainCode(msg, "BANK_ACCOUNT_NOT_READY"); code != "" {
			return http.StatusPreconditionFailed, code, msg
		}
		if code := extractDomainCode(msg, "PAYOUT_BLOCKED_BY_FEE_DEBT"); code != "" {
			return http.StatusConflict, code, payoutBlockedByFeeDebtClientMessage
		}
		if code := extractDomainCode(msg,
			"OAUTH_DISABLED",
			"CREDENTIALS_ENCRYPTION_UNAVAILABLE",
		); code != "" {
			return http.StatusServiceUnavailable, code, msg
		}
		if code := extractDomainCode(msg,
			"SKU_INACTIVE",
			"COD_PHONE_NOT_VERIFIED",
			"COD_AREA_NOT_SUPPORTED",
			"COD_REJECTED_LIMIT_EXCEEDED",
			"OWNER_NAME_CHANGED",
			"SHOP_SUSPENDED",
			"SHOP_NOT_ACTIVE",
			"SHOP_ON_VACATION",
			"PAYMENT_METHOD_DISABLED",
			"DIRECT_PAYMENT_CLOSED",
			"NOT_DIRECT_PAYMENT",
			"ORDER_AMOUNT_OUT_OF_RANGE",
			"VERSION_CONFLICT",
			"ADDRESS_UPDATE_NOT_ALLOWED",
			"ADDRESS_UPDATE_SHIPMENT_IN_PROGRESS",
			"ADDRESS_UPDATE_CARRIER_PICKED_UP",
			"ADDRESS_FEE_INCREASE_PREPAID",
			"ADDRESS_FEE_CONFIRMATION_REQUIRED",
			"ADDRESS_FEE_CHANGED",
			"COD_ALREADY_COLLECTED",
			"IMPORT_JOB_NOT_READY",
			"IMPORT_JOB_IN_PROGRESS",
			"REINDEX_ALREADY_RUNNING",
			"INSUFFICIENT_BALANCE",
			"PAYOUT_PENDING_EXISTS",
			"COLLECTION_LIMIT_EXCEEDED",
			"SITE_PAGE_LIMIT_EXCEEDED",
			"SITE_PAGE_SYSTEM_PROTECTED",
			"SITE_SUSPENDED",
			"SITE_REVIEW_CLOSED",
			"NO_SELECTED_ITEMS",
			"CASE_NOT_OPEN",
			"SUPPORT_TICKET_CLOSED",
			"SUPPORT_TICKET_NO_CONVERSATION",
			"EXCHANGE_OUT_OF_STOCK",
			"EXCHANGE_PRICE_HIGHER",
			"VOUCHER_NEW_USER_ONLY",
			"GIFT_CHANGED",
			"GIFT_PROGRAM_ENDED",
			"FLASH_SALE_NOT_ACTIVE",
			"FLASH_SALE_ADMISSION_REQUIRED",
			"FLASH_SALE_ADMISSION_INVALID",
			"CHECKOUT_QUEUE_WAITING",
			"STOCK_BELOW_RESERVED",
			"NO_SUPPORTED_CARRIER_FOR_PICKUP",
			"SHIPMENT_RETURN_NOT_ALLOWED",
			"PUSH_SUBSCRIPTION_LIMIT_REACHED",
			"PUSH_DISABLED",
			"REFUND_EXCEEDS_PAID",
			"CART_LIMIT_EXCEEDED",
			"INVALID_PRICE",
			"PROVIDER_UNSUPPORTED",
			"INVOICE_NOT_AVAILABLE",
		); code != "" {
			return http.StatusConflict, code, msg
		}
		return http.StatusConflict, "FAILED_PRECONDITION", msg
	case codes.ResourceExhausted:
		if code := extractDomainCode(msg, "FLASH_SALE_QUEUE_FULL", "CHECKOUT_QUEUE_FULL", "SHOP_BUDGET_EXCEEDED", "ABUSE_LOCKED"); code != "" {
			return http.StatusTooManyRequests, code, msg
		}
		return http.StatusTooManyRequests, "RESOURCE_EXHAUSTED", msg
	case codes.DeadlineExceeded:
		return http.StatusGatewayTimeout, "DEADLINE_EXCEEDED", "upstream service timed out"
	case codes.Unavailable:
		if code := extractDomainCode(msg, "MODERATION_UNAVAILABLE"); code != "" {
			return http.StatusServiceUnavailable, code, msg
		}
		if code := extractDomainCode(msg, "PROVIDER_CIRCUIT_OPEN"); code != "" {
			return http.StatusServiceUnavailable, code, providerCircuitOpenClientMessage
		}
		return http.StatusServiceUnavailable, "UNAVAILABLE", "service temporarily unavailable"
	case codes.Unimplemented:
		if code := extractDomainCode(msg, "UNSUPPORTED"); code != "" {
			return http.StatusNotImplemented, code, msg
		}
		return http.StatusNotImplemented, "UNIMPLEMENTED", msg
	case codes.Internal, codes.Unknown, codes.DataLoss:
		return http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error"
	default:
		return http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error"
	}
}

const (
	addressFeeChangedClientMessage      = "shipping fee changed, please confirm the updated quote"
	providerCircuitOpenClientMessage    = "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút."
	payoutBlockedByFeeDebtClientMessage = "Không thể duyệt lệnh rút tiền do cửa hàng còn công nợ phí trả hàng vượt quá số dư khả dụng. Vui lòng từ chối lệnh rút để người bán gửi lại yêu cầu sau khi trừ công nợ."
)

// extractAddressFeeQuote parses the single canonical JSON payload emitted by order service
// on ADDRESS_FEE_CHANGED: `ADDRESS_FEE_CHANGED: {json}` (G2).
func extractAddressFeeQuote(msg string) *AddressFeeQuote {
	trimmed := strings.TrimSpace(msg)
	const prefix = "ADDRESS_FEE_CHANGED:"
	if !strings.HasPrefix(trimmed, prefix) {
		return nil
	}
	rawJSON := strings.TrimSpace(strings.TrimPrefix(trimmed, prefix))
	if !strings.HasPrefix(rawJSON, "{") || !strings.HasSuffix(rawJSON, "}") {
		return nil
	}
	var parsed struct {
		OldShippingFeeVND  *int64 `json:"old_shipping_fee_vnd"`
		NewShippingFeeVND  *int64 `json:"new_shipping_fee_vnd"`
		FeeDeltaVND        *int64 `json:"fee_delta_vnd"`
		NewTotalPayableVND *int64 `json:"new_total_payable_vnd"`
	}
	if err := json.Unmarshal([]byte(rawJSON), &parsed); err != nil {
		return nil
	}
	if parsed.OldShippingFeeVND == nil && parsed.NewShippingFeeVND == nil &&
		parsed.FeeDeltaVND == nil && parsed.NewTotalPayableVND == nil {
		return nil
	}
	q := &AddressFeeQuote{}
	if parsed.OldShippingFeeVND != nil {
		q.OldShippingFeeVND = *parsed.OldShippingFeeVND
	}
	if parsed.NewShippingFeeVND != nil {
		q.NewShippingFeeVND = *parsed.NewShippingFeeVND
	}
	if parsed.FeeDeltaVND != nil {
		q.FeeDeltaVND = *parsed.FeeDeltaVND
	} else if parsed.OldShippingFeeVND != nil && parsed.NewShippingFeeVND != nil {
		q.FeeDeltaVND = *parsed.NewShippingFeeVND - *parsed.OldShippingFeeVND
	}
	if parsed.NewTotalPayableVND != nil {
		q.NewTotalPayableVND = *parsed.NewTotalPayableVND
	}
	return q
}

// extractInsufficientBalanceAvailable parses `available_vnd=<int>` (or `available=<int>`)
// from a payment service INSUFFICIENT_BALANCE error message.
func extractInsufficientBalanceAvailable(msg string) (int64, bool) {
	for _, token := range []string{"available_vnd=", "available="} {
		idx := strings.Index(msg, token)
		if idx < 0 {
			continue
		}
		rest := msg[idx+len(token):]
		end := 0
		if end < len(rest) && rest[end] == '-' {
			end++
		}
		for end < len(rest) && rest[end] >= '0' && rest[end] <= '9' {
			end++
		}
		if end == 0 || (end == 1 && rest[0] == '-') {
			continue
		}
		v, err := strconv.ParseInt(rest[:end], 10, 64)
		if err == nil {
			return v, true
		}
	}
	return 0, false
}

// WriteGRPCError maps a gRPC error to the standard REST error envelope.
// Internal/Unknown/DataLoss/Unavailable/DeadlineExceeded details are logged server-side with trace_id and never leaked to clients.
func WriteGRPCError(w http.ResponseWriter, r *http.Request, err error) {
	httpStatus, code, msg := MapGRPCError(err)
	if httpStatus == http.StatusConflict && code == "INSUFFICIENT_BALANCE" {
		if avail, ok := extractInsufficientBalanceAvailable(msg); ok {
			traceID := ""
			if r != nil {
				traceID = telemetry.TraceIDFromContext(r.Context())
			}
			WriteJSON(w, httpStatus, ErrorEnvelope{
				Error: ErrorBody{
					Code:    code,
					Message: msg,
					TraceID: traceID,
				},
				AvailableVND: &avail,
			})
			return
		}
	}
	if httpStatus == http.StatusConflict && code == "ADDRESS_FEE_CHANGED" {
		if quote := extractAddressFeeQuote(msg); quote != nil {
			traceID := ""
			if r != nil {
				traceID = telemetry.TraceIDFromContext(r.Context())
			}
			WriteJSON(w, httpStatus, ErrorEnvelope{
				Error: ErrorBody{
					Code:    code,
					Message: addressFeeChangedClientMessage,
					TraceID: traceID,
				},
				Quote: quote,
			})
			return
		}
	}
	if httpStatus >= http.StatusInternalServerError && err != nil {
		ctx := context.Background()
		method := ""
		path := ""
		if r != nil {
			ctx = r.Context()
			method = r.Method
			if r.URL != nil {
				path = r.URL.Path
			}
		}
		grpcCode := "NON_GRPC"
		if st, ok := status.FromError(err); ok {
			grpcCode = st.Code().String()
		}
		loggerFromContext(ctx).ErrorContext(ctx, "upstream grpc internal error",
			slog.Int("http_status", httpStatus),
			slog.String("grpc_code", grpcCode),
			slog.String("method", method),
			slog.String("path", path),
			slog.String("error", err.Error()),
		)
	}
	WriteError(w, r, httpStatus, code, msg)
}

// MaxBodyBytes is the maximum allowed HTTP request body size (2 MiB).
const MaxBodyBytes = 2 << 20

// DecodeJSON decodes a required JSON request body (max MaxBodyBytes).
func DecodeJSON(r *http.Request, dst any) error {
	if r.Body == nil {
		return errors.New("request body is required")
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, MaxBodyBytes))
	if err := dec.Decode(dst); err != nil {
		return err
	}
	return nil
}

// DecodeOptionalJSON decodes an optional JSON request body; empty body is ignored.
func DecodeOptionalJSON(r *http.Request, dst any) error {
	if r.Body == nil {
		return nil
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, MaxBodyBytes))
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
	return nil
}

// WriteDecodeError writes 413 PAYLOAD_TOO_LARGE when err is caused by an oversized body,
// and 400 INVALID_JSON for all other JSON decode errors.
func WriteDecodeError(w http.ResponseWriter, r *http.Request, err error) {
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		WriteError(w, r, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "request body too large")
		return
	}
	WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
}

// ParsePagination parses page and page_size query params with defaults (1, 20)
// and caps page_size at 100. It rejects page values whose 0-based SQL offset
// (page-1)*page_size (or page itself) would exceed math.MaxInt32.
func ParsePagination(r *http.Request) (page int32, pageSize int32, err error) {
	pageSize = parsePageSize(r)

	rawPage := strings.TrimSpace(r.URL.Query().Get("page"))
	if rawPage == "" {
		return 1, pageSize, nil
	}
	page64, parseErr := strconv.ParseInt(rawPage, 10, 64)
	if parseErr != nil {
		if errors.Is(parseErr, strconv.ErrRange) && !strings.HasPrefix(rawPage, "-") {
			return 0, 0, errors.New("page exceeds maximum pagination offset")
		}
		return 1, pageSize, nil
	}
	if page64 <= 0 {
		return 1, pageSize, nil
	}
	if page64 > math.MaxInt32 || (page64-1)*int64(pageSize) > math.MaxInt32 {
		return 0, 0, errors.New("page exceeds maximum pagination offset")
	}
	return int32(page64), pageSize, nil
}

func parsePageSize(r *http.Request) int32 {
	raw := strings.TrimSpace(r.URL.Query().Get("page_size"))
	if raw == "" {
		return 20
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		if errors.Is(err, strconv.ErrRange) && !strings.HasPrefix(raw, "-") {
			return 100
		}
		return 20
	}
	if n <= 0 {
		return 20
	}
	if n > 100 {
		return 100
	}
	return int32(n)
}

func ParseInt32Query(r *http.Request, key string, def int32) int32 {
	v := strings.TrimSpace(r.URL.Query().Get(key))
	if v == "" {
		return def
	}
	n, err := strconv.ParseInt(v, 10, 32)
	if err != nil {
		return def
	}
	return int32(n)
}

func ParseInt64Query(r *http.Request, key string, def int64) int64 {
	v := strings.TrimSpace(r.URL.Query().Get(key))
	if v == "" {
		return def
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return def
	}
	return n
}

func ParseBoolQuery(r *http.Request, key string) bool {
	v := strings.TrimSpace(r.URL.Query().Get(key))
	if v == "" {
		return false
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return false
	}
	return b
}

// ParseTimestamp parses an RFC3339 timestamp string into protobuf Timestamp.
func ParseTimestamp(s string) (*timestamppb.Timestamp, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		t, err = time.Parse(time.RFC3339, s)
		if err != nil {
			return nil, err
		}
	}
	return timestamppb.New(t.UTC()), nil
}

// FormatTimestamp formats a protobuf Timestamp as RFC3339 UTC string.
func FormatTimestamp(ts *timestamppb.Timestamp) string {
	if ts == nil || !ts.IsValid() || ts.AsTime().IsZero() {
		return ""
	}
	return ts.AsTime().UTC().Format(time.RFC3339)
}
