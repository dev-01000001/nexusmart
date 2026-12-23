package carrier

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Canonical internal shipment statuses matching docs/contracts.md & shipping.proto.
const (
	StatusCreated    = "created"
	StatusPicking    = "picking"
	StatusDelivering = "delivering"
	StatusDelivered  = "delivered"
	StatusFailed     = "failed"
	StatusReturning  = "returning"
	StatusReturned   = "returned"
	StatusCancelled  = "cancelled"
	StatusQueued     = "queued"

	// DefaultLabelBaseURL is the fallback public label base URL when SHIPPING_LABEL_BASE_URL is unset.
	DefaultLabelBaseURL = "http://localhost:8080/api/v1/shipping/labels"

	// MaxErrorBodyBytes caps sanitized upstream carrier error bodies and job failure messages.
	MaxErrorBodyBytes = 512

	// Supported carrier adapter modes.
	ModeMock    = "mock"
	ModeSandbox = "sandbox"
)

// ParseMode normalizes and validates a carrier adapter mode.
// Empty mode defaults to "mock" for local/dev callers; any unrecognized mode returns an error.
func ParseMode(raw string) (string, error) {
	mode := strings.ToLower(strings.TrimSpace(raw))
	switch mode {
	case "", ModeMock:
		return ModeMock, nil
	case ModeSandbox:
		return ModeSandbox, nil
	default:
		return "", fmt.Errorf("unsupported carrier mode %q (allowed: %s, %s)", raw, ModeMock, ModeSandbox)
	}
}

// IsProductionMode reports whether mode is supported by carrier adapters in production.
func IsProductionMode(raw string) bool {
	return strings.EqualFold(strings.TrimSpace(raw), ModeSandbox)
}

func noFollowRedirect(*http.Request, []*http.Request) error {
	return http.ErrUseLastResponse
}

func newNoRedirectHTTPClient(base *http.Client) *http.Client {
	if base == nil {
		return &http.Client{
			Timeout:       5 * time.Second,
			CheckRedirect: noFollowRedirect,
		}
	}
	cp := *base
	cp.CheckRedirect = noFollowRedirect
	return &cp
}

// SanitizeErrorText replaces ASCII control characters with spaces, trims whitespace,
// and truncates UTF-8 safely to at most maxBytes bytes.
func SanitizeErrorText(s string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	cleaned := strings.Map(func(r rune) rune {
		if r == '\r' || r == '\n' || r == '\t' || r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, s)
	cleaned = strings.TrimSpace(cleaned)
	if len(cleaned) <= maxBytes {
		return cleaned
	}
	if maxBytes <= 3 {
		return cleaned[:maxBytes]
	}
	limit := maxBytes - 3
	for limit > 0 && !utf8.RuneStart(cleaned[limit]) {
		limit--
	}
	return cleaned[:limit] + "..."
}

// ErrInvalidCarrierToken indicates a carrier rejected or could not accept the provided API token.
var ErrInvalidCarrierToken = errors.New("invalid carrier API token")

// ErrMissingGHNMapping indicates a ward has no match in GHN's address catalogue.
// Aggregator treats it as fallback-eligible in CalculateFee (not out-of-service-area),
// while CreateShipment rejects it immediately as non-retryable without calling GHN.
var ErrMissingGHNMapping = errors.New("Phường/xã này chưa hỗ trợ GHN. Vui lòng chọn đơn vị vận chuyển khác.")

// ErrRedeliveryUnsupported indicates the carrier does not expose an API endpoint for redelivery requests.
var ErrRedeliveryUnsupported = errors.New("carrier does not support redelivery API")

// ErrUpdateUnsupported indicates the carrier does not expose an API endpoint for in-place shipment updates (UC-B26).
var ErrUpdateUnsupported = errors.New("carrier does not support shipment update API")

// NonRetryableError wraps errors that should not be retried (e.g., 4xx validation errors).
type NonRetryableError struct {
	Err error
}

func (e *NonRetryableError) Error() string {
	if e == nil || e.Err == nil {
		return "non-retryable carrier error"
	}
	return e.Err.Error()
}

func (e *NonRetryableError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Err
}

// IsNonRetryable reports whether err is marked non-retryable.
func IsNonRetryable(err error) bool {
	var nr *NonRetryableError
	return errors.As(err, &nr)
}

// What the buyer may do with the parcel before paying the courier.
const (
	InspectionNotAllowed = "NOT_ALLOWED"
	InspectionViewOnly   = "VIEW_ONLY"
	InspectionTryOn      = "TRY_ON"
)

// Dimensions is the size of a packed parcel in centimetres.
type Dimensions struct {
	LengthCM int32
	WidthCM  int32
	HeightCM int32
}

// FeeRequest contains route and package parameters for shipping fee calculation.
type FeeRequest struct {
	ShopID                string
	FromProvinceCode      string
	FromProvinceName      string
	FromWardCode          string
	FromWardName          string
	FromLegacyProvince    string
	FromLegacyDistrict    string
	FromLegacyWard        string
	ToProvinceCode        string
	ToProvinceName        string
	ToWardCode            string
	ToWardName            string
	ToLegacyProvince      string
	ToLegacyDistrict      string
	ToLegacyWard          string
	WeightGrams           int32
	Size                  Dimensions
	CODAmountVND          int64
	FallbackWeightItemQty int32
	AllowedCarriers       []string
}

// Quote represents a shipping option from a carrier or fallback table.
type Quote struct {
	CarrierCode   string
	CarrierName   string
	ServiceCode   string
	ServiceName   string
	FeeVND        int64
	EstimatedDays int32
	IsFallback    bool
	CODSupported  bool
}

// Address holds sender/recipient details for creating a carrier shipment.
type Address struct {
	Name           string
	Phone          string
	ProvinceCode   string
	ProvinceName   string
	WardCode       string
	WardName       string
	LegacyProvince string
	LegacyDistrict string
	LegacyWard     string
	StreetAddress  string
	CODUnsupported bool
}

// UpdateShipmentRequest contains parameters to update a shipment's destination address and/or COD amount in-place (UC-B26).
type UpdateShipmentRequest struct {
	TrackingCode    string
	ServiceCode     string
	WeightGrams     int32
	Size            Dimensions
	FromAddress     Address
	ToAddress       Address
	CODAmountVND    int64
	HasCODAmountVND bool
}

// UpdateShipmentResult is returned by a carrier after an in-place shipment update (UC-B26).
type UpdateShipmentResult struct {
	FeeVND int64
}

// ShipmentRequest contains parameters to create a shipment with a carrier.
type ShipmentRequest struct {
	OrderID          string
	ClientOrderCode  string
	ShopID           string
	Direction        string
	ReturnRequestID  string
	ServiceCode      string
	CODAmountVND     int64
	WeightGrams      int32
	Size             Dimensions
	FromAddress      Address
	ToAddress        Address
	ItemsSummary     string
	InspectionPolicy string // one of the Inspection constants; empty means InspectionViewOnly
	PickupShift      string // title of a pickup slot; empty means the carrier's earliest
}

// ShipmentResult is returned by a carrier after creating a shipment.
type ShipmentResult struct {
	CarrierCode        string
	ServiceCode        string
	TrackingCode       string
	LabelURL           string
	FeeVND             int64
	Status             string
	ExpectedDeliveryAt time.Time // zero when the carrier gives no date
}

// TrackingStatus is returned by carrier polling.
type TrackingStatus struct {
	TrackingCode       string
	Status             string
	RawStatus          string
	Description        string
	OccurredAt         time.Time
	Changed            bool
	ExpectedDeliveryAt time.Time // zero when the carrier gives no date
}

// Carrier defines the uniform shipping provider adapter interface.
type Carrier interface {
	Code() string
	Name() string
	IsMock() bool
	CalculateFee(ctx context.Context, req FeeRequest) ([]Quote, error)
	CreateShipment(ctx context.Context, req ShipmentRequest) (*ShipmentResult, error)
	UpdateShipment(ctx context.Context, req UpdateShipmentRequest) (*UpdateShipmentResult, error)
	CancelShipment(ctx context.Context, trackingCode, reason string) error
	GetStatus(ctx context.Context, trackingCode string) (*TrackingStatus, error)
	RequestRedelivery(ctx context.Context, trackingCode, preferredDate, note string) error
	SupportsPickup(ctx context.Context, addr Address) (bool, string)
	TestConnection(ctx context.Context, token string) error
	SetToken(token string)
}

// RawPickupFailed is recorded when the carrier came for the parcel and left without it. GHN reports this
// as "ready_to_pick" with a reason, which is otherwise the status of an order nobody has come for yet.
const RawPickupFailed = "pickup_failed"

// RawWaitingToReturn is GHN's status for a parcel it no longer tries to deliver by itself.
const RawWaitingToReturn = "waiting_to_return"

// MapCarrierStatus maps raw provider statuses (GHN, GHTK, Mock Express, or canonical) to internal statuses.
// Per w2-plan §1.1 & DECISIONS: "picked", GHTK "3", and "da_lay_hang" map to delivering
// (carrier already holds parcel, no longer cancellable); "ready_to_pick", "picking", and GHTK "12"/"127"/"128"
// remain picking (cancellable). "waiting_to_return" is failed: the parcel is still at the carrier's warehouse
// and this is where GHN accepts both a new delivery attempt and a return request.
func MapCarrierStatus(raw string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "created", "new", "1", "2", "chua_tiep_nhan", "da_tiep_nhan":
		return StatusCreated, true
	case "ready_to_pick", "picking", "money_collect_picking", RawPickupFailed, "12", "127", "128", "da_dieu_phoi_lay_hang":
		return StatusPicking, true
	case "picked", "3", "da_lay_hang", "storing", "transporting", "sorting", "delivering", "money_collect_delivering", "in_transit", "out_for_delivery", "shipping", "4", "5", "123", "da_dieu_phoi_giao_hang", "dang_giao_hang":
		return StatusDelivering, true
	case "delivered", "completed", "6", "45", "da_giao_hang", "da_doi_soat":
		return StatusDelivered, true
	case "delivery_fail", "failed", "delivery_failed", RawWaitingToReturn, "exception", "damage", "lost", "scrap", "9", "10", "49", "khong_giao_duoc_hang", "delay_giao_hang":
		return StatusFailed, true
	case "return", "return_transporting", "return_sorting", "returning", "return_fail", "13", "20", "dang_tra_hang":
		return StatusReturning, true
	case "returned", "11", "21", "da_tra_hang":
		return StatusReturned, true
	case "cancel", "cancelled", "canceled", "-1", "huy", "hủy":
		return StatusCancelled, true
	default:
		return "", false
	}
}

// DisplayName returns the customer-facing Vietnamese display name for a carrier code,
// never exposing raw internal codes such as mock_express or fallback.
func DisplayName(code string) string {
	switch strings.ToLower(strings.TrimSpace(code)) {
	case CodeGHN:
		return NameGHN
	case CodeGHTK:
		return NameGHTK
	case CodeMockExpress:
		return NameMockExpress
	case CodeFallback:
		return NameFallback
	case "":
		return ""
	default:
		return "Đơn vị vận chuyển"
	}
}

// ServiceDisplayName returns the customer-facing Vietnamese label for a carrier service code.
func ServiceDisplayName(serviceCode string) string {
	switch strings.ToUpper(strings.TrimSpace(serviceCode)) {
	case "":
		return ""
	case "STANDARD", "FALLBACK_STD":
		return "Tiêu chuẩn"
	case "FAST", "XFAST", "FLY":
		return "Nhanh"
	case "EXPRESS":
		return "Hỏa tốc"
	case "ROAD":
		return "Đường bộ"
	default:
		return "Tiêu chuẩn"
	}
}

// FormatCarrierService formats a customer-facing carrier and service label for shipping labels.
func FormatCarrierService(carrierCode, serviceCode string) string {
	c := DisplayName(carrierCode)
	s := ServiceDisplayName(serviceCode)
	switch {
	case c != "" && s != "":
		return c + " / " + s
	case c != "":
		return c
	case s != "":
		return s
	default:
		return "—"
	}
}

// Parcel exceptions reported while a shipment is in StatusFailed. A parcel with one cannot be redelivered.
const (
	ExceptionLost    = "LOST"
	ExceptionDamaged = "DAMAGED"
)

// ExceptionKind tells whether a raw carrier status means the parcel is lost or damaged ("" otherwise).
// Only GHN documents such statuses by name; GHTK numeric codes are not guessed.
func ExceptionKind(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "lost":
		return ExceptionLost
	case "damage", "scrap":
		return ExceptionDamaged
	default:
		return ""
	}
}

// ExceptionDescriptionVI is the default timeline text for a parcel exception.
func ExceptionDescriptionVI(kind string) string {
	switch kind {
	case ExceptionLost:
		return "Kiện hàng bị thất lạc"
	case ExceptionDamaged:
		return "Kiện hàng bị hư hỏng"
	default:
		return ""
	}
}

// StatusDescriptionVI returns a natural Vietnamese status description for timeline events and notifications (SHP-B8).
func StatusDescriptionVI(status string) string {
	switch status {
	case StatusCreated:
		return "Đã tạo vận đơn"
	case StatusPicking:
		return "Đang lấy hàng"
	case StatusDelivering:
		return "Đang vận chuyển"
	case StatusDelivered:
		return "Giao thành công"
	case StatusFailed:
		return "Giao thất bại"
	case StatusReturning:
		return "Đang hoàn hàng"
	case StatusReturned:
		return "Đã hoàn về kho"
	case StatusCancelled:
		return "Đã hủy vận đơn"
	default:
		return "Cập nhật trạng thái vận đơn"
	}
}

// ResolveDescriptionVI replaces empty or raw English carrier status strings with Vietnamese descriptions.
func ResolveDescriptionVI(internalStatus, provided string) string {
	desc := strings.TrimSpace(provided)
	if desc == "" {
		return StatusDescriptionVI(internalStatus)
	}
	if _, isRawStatus := MapCarrierStatus(desc); isRawStatus {
		return StatusDescriptionVI(internalStatus)
	}
	if strings.EqualFold(desc, "Synced from GHN status polling") || strings.EqualFold(desc, "Synced from GHTK status polling") {
		return StatusDescriptionVI(internalStatus)
	}
	return desc
}

// IsMockTokenRejected validates obvious invalid tokens in mock mode so admin enable/test checks work deterministically.
func IsMockTokenRejected(token string, requireNonEmpty bool) bool {
	trimmed := strings.TrimSpace(token)
	if trimmed == "" {
		return requireNonEmpty
	}
	if len(trimmed) < 6 {
		return true
	}
	lower := strings.ToLower(trimmed)
	for _, bad := range []string{"invalid", "wrong", "bad"} {
		if strings.Contains(lower, bad) {
			return true
		}
	}
	return false
}

// IsAlreadyCancelledMessage reports whether a carrier error/message indicates the shipment was already cancelled.
func IsAlreadyCancelledMessage(msg string) bool {
	lower := strings.ToLower(strings.TrimSpace(msg))
	for _, needle := range []string{
		"already cancel",
		"already_cancel",
		"order is cancel",
		"order_is_cancel",
		"status is cancel",
		"status_is_cancel",
		"đã hủy",
		"đã huỷ",
		"da huy",
		"hủy rồi",
		"huỷ rồi",
	} {
		if strings.Contains(lower, needle) {
			return true
		}
	}
	return false
}

// IsDuplicateClientOrderCodeMessage reports whether a carrier error/message indicates client_order_code already exists.
func IsDuplicateClientOrderCodeMessage(msg string) bool {
	lower := strings.ToLower(strings.TrimSpace(msg))
	hasClientCode := strings.Contains(lower, "client_order_code") ||
		strings.Contains(lower, "client order code") ||
		strings.Contains(lower, "mã đơn khách hàng") ||
		strings.Contains(lower, "ma don khach hang")
	if !hasClientCode {
		return false
	}
	for _, needle := range []string{
		"exist",
		"duplicate",
		"already",
		"tồn tại",
		"ton tai",
		"trùng",
		"trung",
	} {
		if strings.Contains(lower, needle) {
			return true
		}
	}
	return false
}

// mockTrackingCode produces a deterministic 12-hex-char tracking code keyed by ClientOrderCode
// so retries or concurrent fallback calls for the same attempt never mint a second tracking code.
// Falls back to a random UUID suffix when ClientOrderCode is empty.
func mockTrackingCode(prefix, clientOrderCode string) string {
	key := strings.TrimSpace(clientOrderCode)
	if key == "" {
		return prefix + "-" + strings.ToUpper(strings.ReplaceAll(uuid.NewString(), "-", "")[:12])
	}
	sum := sha256.Sum256([]byte(prefix + ":" + key))
	return prefix + "-" + strings.ToUpper(hex.EncodeToString(sum[:6]))
}

// IsCancellableStatus reports whether a shipment in status can still be cancelled before pickup.
func IsCancellableStatus(status string) bool {
	return status == StatusCreated || status == StatusPicking
}

// IsTerminalStatus reports whether a shipment has reached a terminal state.
func IsTerminalStatus(status string) bool {
	return status == StatusDelivered || status == StatusReturned || status == StatusCancelled
}
