package carrier

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/sony/gobreaker/v2"
)

const (
	CodeGHN = "ghn"
	NameGHN = "Giao Hàng Nhanh (GHN)"
)

// GHNConfig configures the GHN carrier adapter.
type GHNConfig struct {
	Mode                 string // "mock" or "sandbox"
	BaseURL              string
	Token                string
	ShopID               int
	LabelBaseURL         string
	HTTPClient           *http.Client
	MasterDataCacheTTL   time.Duration
	MasterDataResilience *ResilienceConfig
}

// GHNAdapter implements Carrier for Giao Hang Nhanh (sandbox HTTP + deterministic mock mode).
type GHNAdapter struct {
	mu           sync.RWMutex
	mode         string
	baseURL      string
	token        string
	shopID       int
	labelBaseURL string
	client       *http.Client
	faults       mockFaultInjector
	mdCache      *ghnMasterDataCache
	mdResCfg     ResilienceConfig
	mdCB         *gobreaker.CircuitBreaker[any]
}

// SetTestFaultInjectionEnabled toggles test-only fault injection in mock mode (never active in sandbox mode).
func (g *GHNAdapter) SetTestFaultInjectionEnabled(enabled bool) {
	if g.mode == "sandbox" {
		g.faults.setEnabled(false)
		return
	}
	g.faults.setEnabled(enabled)
}

// InjectCreateFault schedules count simulated HTTP error responses in mock mode for orderID ("" = any order).
func (g *GHNAdapter) InjectCreateFault(orderID string, statusCode, count int) error {
	if g.mode == "sandbox" {
		return errors.New("fault injection unavailable in ghn sandbox mode")
	}
	return g.faults.inject(orderID, statusCode, count)
}

// NewGHNAdapterStrict creates a GHN adapter in mock or sandbox mode, returning an error
// for unrecognized modes instead of silently falling back to mock.
func NewGHNAdapterStrict(cfg GHNConfig) (*GHNAdapter, error) {
	mode, err := ParseMode(cfg.Mode)
	if err != nil {
		return nil, fmt.Errorf("ghn adapter: %w", err)
	}
	httpClient := newNoRedirectHTTPClient(cfg.HTTPClient)
	labelBase := strings.TrimRight(strings.TrimSpace(cfg.LabelBaseURL), "/")
	if labelBase == "" {
		labelBase = DefaultLabelBaseURL
	}
	mdResCfg := normalizeMasterDataResilience(cfg.MasterDataResilience)
	return &GHNAdapter{
		mode:         mode,
		baseURL:      strings.TrimRight(cfg.BaseURL, "/"),
		token:        cfg.Token,
		shopID:       cfg.ShopID,
		labelBaseURL: labelBase,
		client:       httpClient,
		mdCache:      newGHNMasterDataCache(cfg.MasterDataCacheTTL),
		mdResCfg:     mdResCfg,
		mdCB:         newGHNMasterDataBreaker(mdResCfg),
	}, nil
}

// NewGHNAdapter creates a GHN adapter in mock or sandbox mode.
// It panics on unrecognized modes so callers never silently run mock; startup code should use NewGHNAdapterStrict.
func NewGHNAdapter(cfg GHNConfig) *GHNAdapter {
	adapter, err := NewGHNAdapterStrict(cfg)
	if err != nil {
		panic(err)
	}
	return adapter
}

func (g *GHNAdapter) Code() string { return CodeGHN }
func (g *GHNAdapter) Name() string { return NameGHN }
func (g *GHNAdapter) IsMock() bool { return g.mode != "sandbox" }

func (g *GHNAdapter) SetToken(token string) {
	trimmed := strings.TrimSpace(token)
	g.mu.Lock()
	changed := g.token != trimmed
	g.token = trimmed
	g.mu.Unlock()
	if changed && g.mdCache != nil {
		g.mdCache.clear()
	}
}

func (g *GHNAdapter) getToken() string {
	g.mu.RLock()
	tok := g.token
	g.mu.RUnlock()
	return tok
}

func (g *GHNAdapter) RequestRedelivery(ctx context.Context, trackingCode, _, _ string) error {
	if g.mode != "sandbox" {
		return nil
	}
	return g.switchStatus(ctx, "storing", ghnSwitchPayload{OrderCodes: []string{trackingCode}})
}

func (g *GHNAdapter) TestConnection(ctx context.Context, token string) error {
	tok := strings.TrimSpace(token)
	if tok == "" {
		tok = g.getToken()
	}
	if g.mode != "sandbox" {
		if IsMockTokenRejected(tok, true) {
			return &NonRetryableError{Err: fmt.Errorf("%w: ghn rejected API token", ErrInvalidCarrierToken)}
		}
		return nil
	}
	if tok == "" {
		return &NonRetryableError{Err: fmt.Errorf("%w: ghn API token is required", ErrInvalidCarrierToken)}
	}
	var resp ghnBasicResponse
	if err := g.doJSONWithToken(ctx, http.MethodGet, "/master-data/province", nil, &resp, tok); err != nil {
		if errors.Is(err, ErrInvalidCarrierToken) {
			return err
		}
		if IsNonRetryable(err) {
			return &NonRetryableError{Err: fmt.Errorf("%w: ghn authentication failed", ErrInvalidCarrierToken)}
		}
		return err
	}
	if resp.Code != 200 {
		if resp.Code == http.StatusRequestTimeout || resp.Code == http.StatusTooManyRequests || resp.Code >= 500 {
			return fmt.Errorf("ghn test connection transient error code=%d", resp.Code)
		}
		return &NonRetryableError{Err: fmt.Errorf("%w: ghn test connection returned code=%d", ErrInvalidCarrierToken, resp.Code)}
	}
	return nil
}

func (g *GHNAdapter) CalculateFee(ctx context.Context, req FeeRequest) ([]Quote, error) {
	if g.mode != "sandbox" {
		return g.mockQuotes(req), nil
	}
	return g.sandboxCalculateFee(ctx, req)
}

func (g *GHNAdapter) CreateShipment(ctx context.Context, req ShipmentRequest) (*ShipmentResult, error) {
	if g.mode != "sandbox" {
		if err := g.faults.consume(CodeGHN, req.OrderID); err != nil {
			return nil, err
		}
		return g.mockCreateShipment(req), nil
	}
	return g.sandboxCreateShipment(ctx, req)
}

func (g *GHNAdapter) UpdateShipment(ctx context.Context, req UpdateShipmentRequest) (*UpdateShipmentResult, error) {
	if strings.TrimSpace(req.TrackingCode) == "" {
		return nil, &NonRetryableError{Err: errors.New("ghn update shipment requires tracking code")}
	}
	if g.mode != "sandbox" {
		return g.mockUpdateShipment(req), nil
	}
	return g.sandboxUpdateShipment(ctx, req)
}

func (g *GHNAdapter) SupportsPickup(ctx context.Context, addr Address) (bool, string) {
	if ok, reason := checkBasePickupArea(addr); !ok {
		return false, reason
	}
	if isGHNUnsupportedOffshoreWard(addr.WardCode) {
		return false, "khu vực hải đảo xa chưa nằm trong vùng lấy hàng của GHN"
	}
	if g.mode == "sandbox" {
		// Saving the shop's settings turns off a carrier that cannot pick up there, so GHN being down must not count.
		if err := g.CheckGHNWard(ctx, addr.WardCode); errors.Is(err, ErrMissingGHNMapping) {
			return false, "phường/xã lấy hàng chưa có mã kết nối GHN"
		}
	}
	return true, ""
}

func (g *GHNAdapter) CancelShipment(ctx context.Context, trackingCode, reason string) error {
	if g.mode != "sandbox" {
		return nil
	}
	code, text := ghnCancelReason(reason)
	err := g.switchStatus(ctx, "cancel", ghnSwitchPayload{OrderCodes: []string{trackingCode}, ReasonCode: code, Reason: text})
	if err != nil && IsAlreadyCancelledMessage(err.Error()) {
		return nil
	}
	return err
}

func (g *GHNAdapter) GetStatus(ctx context.Context, trackingCode string) (*TrackingStatus, error) {
	if g.mode != "sandbox" {
		return &TrackingStatus{
			TrackingCode: trackingCode,
			Changed:      false,
		}, nil
	}
	return g.sandboxGetStatus(ctx, trackingCode)
}

func (g *GHNAdapter) mockQuotes(req FeeRequest) []Quote {
	baseFee := routeZoneFee(req.FromProvinceCode, req.ToProvinceCode, 22000, 30000, 38000)
	weightSurcharge := weightFeeVND(req.WeightGrams, 1000, 500, 5000)
	codFee := int64(0)
	if req.CODAmountVND > 0 {
		codFee = 2000
	}
	stdTotal := baseFee + weightSurcharge + codFee

	return []Quote{
		{
			CarrierCode:   CodeGHN,
			CarrierName:   NameGHN,
			ServiceCode:   "STANDARD",
			ServiceName:   "GHN Chuẩn",
			FeeVND:        stdTotal,
			EstimatedDays: EstimatedDeliveryDays("STANDARD", req.FromProvinceCode, req.ToProvinceCode),
			IsFallback:    false,
		},
		{
			CarrierCode:   CodeGHN,
			CarrierName:   NameGHN,
			ServiceCode:   "EXPRESS",
			ServiceName:   "GHN Nhanh",
			FeeVND:        stdTotal + 12000,
			EstimatedDays: EstimatedDeliveryDays("EXPRESS", req.FromProvinceCode, req.ToProvinceCode),
			IsFallback:    false,
		},
	}
}

func (g *GHNAdapter) mockCreateShipment(req ShipmentRequest) *ShipmentResult {
	svc := strings.ToUpper(strings.TrimSpace(req.ServiceCode))
	if svc == "" {
		svc = "STANDARD"
	}
	quotes := g.mockQuotes(FeeRequest{
		FromProvinceCode: req.FromAddress.ProvinceCode,
		ToProvinceCode:   req.ToAddress.ProvinceCode,
		WeightGrams:      req.WeightGrams,
		CODAmountVND:     req.CODAmountVND,
	})
	fee := quotes[0].FeeVND
	for _, q := range quotes {
		if strings.EqualFold(q.ServiceCode, svc) {
			fee = q.FeeVND
			break
		}
	}
	tracking := mockTrackingCode("GHN", req.ClientOrderCode)
	return &ShipmentResult{
		CarrierCode:  CodeGHN,
		ServiceCode:  svc,
		TrackingCode: tracking,
		LabelURL:     fmt.Sprintf("%s/%s", g.labelBaseURL, tracking),
		FeeVND:       fee,
		Status:       StatusCreated,
	}
}

func (g *GHNAdapter) mockUpdateShipment(req UpdateShipmentRequest) *UpdateShipmentResult {
	svc := strings.ToUpper(strings.TrimSpace(req.ServiceCode))
	if svc == "" {
		svc = "STANDARD"
	}
	quotes := g.mockQuotes(FeeRequest{
		FromProvinceCode: req.FromAddress.ProvinceCode,
		ToProvinceCode:   req.ToAddress.ProvinceCode,
		WeightGrams:      req.WeightGrams,
		CODAmountVND:     req.CODAmountVND,
	})
	fee := quotes[0].FeeVND
	for _, q := range quotes {
		if strings.EqualFold(q.ServiceCode, svc) {
			fee = q.FeeVND
			break
		}
	}
	return &UpdateShipmentResult{FeeVND: fee}
}

type ghnUpdatePayload struct {
	OrderCode      string `json:"order_code"`
	ToName         string `json:"to_name,omitempty"`
	ToPhone        string `json:"to_phone,omitempty"`
	ToAddress      string `json:"to_address"`
	ToWardName     string `json:"to_ward_name"`
	ToProvinceName string `json:"to_province_name"`
	IsNewToAddress bool   `json:"is_new_to_address"`
	Note           string `json:"note"`
}

type ghnUpdateCODPayload struct {
	OrderCode string `json:"order_code"`
	CODAmount int64  `json:"cod_amount"`
}

// ghnMaxUpdateCOD is the most GHN accepts when the COD amount of an existing order changes.
const ghnMaxUpdateCOD = 5_000_000

func (g *GHNAdapter) sandboxUpdateShipment(ctx context.Context, req UpdateShipmentRequest) (*UpdateShipmentResult, error) {
	to, err := g.resolveWard(ctx, req.ToAddress.WardCode)
	if err != nil {
		return nil, err
	}
	from, err := g.resolveWard(ctx, req.FromAddress.WardCode)
	if err != nil {
		return nil, err
	}
	if req.HasCODAmountVND && req.CODAmountVND > ghnMaxUpdateCOD {
		return nil, &NonRetryableError{Err: fmt.Errorf("%w: ghn cannot change cod to %d", ErrUpdateUnsupported, req.CODAmountVND)}
	}
	orderCode := strings.TrimSpace(req.TrackingCode)
	if err := g.postUpdate(ctx, "/v2/shipping-order/update", ghnUpdatePayload{
		OrderCode:      orderCode,
		ToName:         strings.TrimSpace(req.ToAddress.Name),
		ToPhone:        strings.TrimSpace(req.ToAddress.Phone),
		ToAddress:      to.fullAddress(req.ToAddress.StreetAddress),
		ToWardName:     to.Name,
		ToProvinceName: to.ProvinceName,
		IsNewToAddress: true,
		Note:           ghnNote(from.fullAddress(req.FromAddress.StreetAddress), to.fullAddress(req.ToAddress.StreetAddress)),
	}); err != nil {
		return nil, err
	}
	// COD has its own endpoint: changing it through /update needs an OTP sent to the account owner.
	// If this call fails, the caller retries both; GHN accepts unchanged values.
	if req.HasCODAmountVND {
		if err := g.postUpdate(ctx, "/v2/shipping-order/updateCOD", ghnUpdateCODPayload{
			OrderCode: orderCode,
			CODAmount: req.CODAmountVND,
		}); err != nil {
			return nil, err
		}
	}

	// Best-effort fee recalculation after the carrier accepted the in-place update.
	// If fee lookup fails, FeeVND stays 0 and the service layer falls back cleanly without losing the committed update.
	var feeVND int64
	if fee, err := g.sandboxFee(ctx, newGHNFeePayload(from, to, req.WeightGrams, req.Size, req.CODAmountVND)); err == nil {
		feeVND = fee
	}
	return &UpdateShipmentResult{FeeVND: feeVND}, nil
}

func (g *GHNAdapter) postUpdate(ctx context.Context, path string, payload any) error {
	var resp ghnBasicResponse
	if err := g.doJSON(ctx, http.MethodPost, path, payload, &resp); err != nil {
		return err
	}
	if resp.Code != 200 {
		return classifyGHNAPIError("update", resp.Code, resp.Message)
	}
	return nil
}

// GHNHeavyGrams is the weight from which GHN requires its heavy goods service, priced by weight and size.
const GHNHeavyGrams = 20_000

// ghnParcel tells GHN what it carries. Fee, create and update must send the same one, or the buyer pays
// another price than the shipment costs.
type ghnParcel struct {
	ServiceTypeID int       `json:"service_type_id"`
	Weight        int32     `json:"weight"`
	Items         []ghnItem `json:"items,omitempty"`
}

type ghnItem struct {
	Name     string `json:"name"`
	Quantity int    `json:"quantity"`
	Length   int32  `json:"length"`
	Width    int32  `json:"width"`
	Height   int32  `json:"height"`
	Weight   int32  `json:"weight"`
}

// newGHNParcel sends the size only for heavy goods, where GHN requires it. GHN would also price light parcels
// by size, which can raise their fee several times.
func newGHNParcel(weightGrams int32, size Dimensions, name string) ghnParcel {
	weight := ghnWeight(weightGrams)
	if weight < GHNHeavyGrams {
		return ghnParcel{ServiceTypeID: 2, Weight: weight}
	}
	return ghnParcel{ServiceTypeID: 5, Weight: weight, Items: []ghnItem{{
		Name:     name,
		Quantity: 1,
		Length:   size.LengthCM,
		Width:    size.WidthCM,
		Height:   size.HeightCM,
		Weight:   weight,
	}}}
}

type ghnFeePayload struct {
	ghnParcel
	FromWardID       int    `json:"from_ward_id_v2"`
	FromAddress      string `json:"from_address_v2"`
	IsNewFromAddress bool   `json:"is_new_from_address"`
	ToWardID         int    `json:"to_ward_id_v2"`
	ToAddress        string `json:"to_address_v2"`
	IsNewToAddress   bool   `json:"is_new_to_address"`
	InsuranceValue   int64  `json:"insurance_value"`
	CODValue         int64  `json:"cod_value"`
}

func newGHNFeePayload(from, to ghnWard, weightGrams int32, size Dimensions, codAmountVND int64) ghnFeePayload {
	return ghnFeePayload{
		ghnParcel:        newGHNParcel(weightGrams, size, ghnDefaultContent),
		FromWardID:       from.ID,
		FromAddress:      from.fullAddress(""),
		IsNewFromAddress: true,
		ToWardID:         to.ID,
		ToAddress:        to.fullAddress(""),
		IsNewToAddress:   true,
		InsuranceValue:   ghnInsuranceValue(codAmountVND),
		CODValue:         codAmountVND,
	}
}

type ghnFeeResponse struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    struct {
		Total int64 `json:"total"`
	} `json:"data"`
}

// ghnInsuranceValue insures the COD amount, up to GHN's limit, so the quoted fee matches the created order.
func ghnInsuranceValue(codAmountVND int64) int64 {
	return min(codAmountVND, 5_000_000)
}

func ghnWeight(weightGrams int32) int32 {
	if weightGrams <= 0 {
		return 500
	}
	return weightGrams
}

const (
	ghnDefaultContent = "Hàng hóa"
	// ghnMaxText is the longest text GHN accepts; a longer one fails the whole request.
	ghnMaxText = 512
)

func ghnText(s string) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > ghnMaxText {
		return string(r[:ghnMaxText])
	}
	return s
}

func (g *GHNAdapter) sandboxCalculateFee(ctx context.Context, req FeeRequest) ([]Quote, error) {
	from, err := g.resolveWard(ctx, req.FromWardCode)
	if err != nil {
		return nil, err
	}
	to, err := g.resolveWard(ctx, req.ToWardCode)
	if err != nil {
		return nil, err
	}
	payload := newGHNFeePayload(from, to, req.WeightGrams, req.Size, req.CODAmountVND)
	days := make(chan int32, 1)
	go func() {
		days <- g.quotedDays(ctx, payload, EstimatedDeliveryDays("STANDARD", req.FromProvinceCode, req.ToProvinceCode))
	}()
	fee, err := g.sandboxFee(ctx, payload)
	if err != nil {
		return nil, err
	}
	return []Quote{
		{
			CarrierCode:   CodeGHN,
			CarrierName:   NameGHN,
			ServiceCode:   "STANDARD",
			ServiceName:   "GHN Chuẩn",
			FeeVND:        fee,
			EstimatedDays: <-days,
			IsFallback:    false,
		},
	}, nil
}

// quotedDays is how many calendar days from today GHN expects the delivery to take. Checkout does not wait
// long for it: without a quick answer it shows the fallback.
func (g *GHNAdapter) quotedDays(ctx context.Context, payload ghnFeePayload, fallback int32) int32 {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	var resp struct {
		Data struct {
			Leadtime int64 `json:"leadtime"`
		} `json:"data"`
	}
	if err := g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/leadtime", payload, &resp); err != nil || resp.Data.Leadtime <= 0 {
		return fallback
	}
	return max(1, daysBetween(time.Now(), time.Unix(resp.Data.Leadtime, 0)))
}

// daysBetween counts calendar days in Vietnam.
func daysBetween(from, to time.Time) int32 {
	day := func(t time.Time) time.Time {
		y, m, d := t.In(vietnamLocation).Date()
		return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	}
	return int32(day(to).Sub(day(from)) / (24 * time.Hour))
}

func (g *GHNAdapter) sandboxFee(ctx context.Context, payload ghnFeePayload) (int64, error) {
	var resp ghnFeeResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/fee", payload, &resp); err != nil {
		return 0, err
	}
	if resp.Code != 200 {
		return 0, classifyGHNAPIError("fee", resp.Code, resp.Message)
	}
	if resp.Data.Total <= 0 {
		return 0, fmt.Errorf("ghn fee api returned non-positive total=%d", resp.Data.Total)
	}
	return resp.Data.Total, nil
}

type ghnCreatePayload struct {
	ghnParcel
	ClientOrderCode    string `json:"client_order_code"`
	FromName           string `json:"from_name,omitempty"`
	FromPhone          string `json:"from_phone,omitempty"`
	FromAddress        string `json:"from_address"`
	FromWardName       string `json:"from_ward_name"`
	FromProvinceName   string `json:"from_province_name"`
	IsNewFromAddress   bool   `json:"is_new_from_address"`
	ReturnName         string `json:"return_name,omitempty"`
	ReturnPhone        string `json:"return_phone,omitempty"`
	ReturnAddress      string `json:"return_address"`
	ReturnWardName     string `json:"return_ward_name"`
	ReturnProvinceName string `json:"return_province_name"`
	IsNewReturnAddress bool   `json:"is_new_return_address"`
	ToName             string `json:"to_name"`
	ToPhone            string `json:"to_phone"`
	ToAddress          string `json:"to_address"`
	ToWardName         string `json:"to_ward_name"`
	ToProvinceName     string `json:"to_province_name"`
	IsNewToAddress     bool   `json:"is_new_to_address"`
	CODAmount          int64  `json:"cod_amount"`
	InsuranceValue     int64  `json:"insurance_value"`
	PaymentTypeID      int    `json:"payment_type_id"`
	RequiredNote       string `json:"required_note"`
	Note               string `json:"note"`
	Content            string `json:"content"`
	PickShift          []int  `json:"pick_shift,omitempty"`
}

// ghnRequiredNote is GHN's code for what the buyer may do before paying.
func ghnRequiredNote(inspectionPolicy string) string {
	switch inspectionPolicy {
	case InspectionNotAllowed:
		return "KHONGCHOXEMHANG"
	case InspectionTryOn:
		return "CHOTHUHANG"
	default:
		return "CHOXEMHANGKHONGTHU"
	}
}

// ghnNote repeats both addresses for the shipper, because GHN may keep only the ward (see dropRejectedStreet).
func ghnNote(from, to string) string {
	return "Lấy hàng: " + from + ". Giao hàng: " + to + "."
}

// dropRejectedStreet leaves only the ward in the address GHN refused and reports whether to send again.
// GHN looks the street up to find the ward it had before 07/2025 and rejects real streets that cross
// several old wards or are missing from its map; it accepts the ward alone.
func (p *ghnCreatePayload) dropRejectedStreet(err error, from, to ghnWard) bool {
	msg := err.Error()
	sender := strings.Contains(msg, "FROM_ADDRESS_CONFLICT") || strings.Contains(msg, "RETURN_ADDRESS_CONFLICT") ||
		strings.Contains(msg, "SEND_WARD_IS_INVALID")
	recipient := strings.Contains(msg, "TO_ADDRESS_CONFLICT") || (!sender && strings.Contains(msg, "WARD_IS_INVALID"))
	before := [2]string{p.FromAddress, p.ToAddress}
	if sender {
		p.FromAddress, p.ReturnAddress = from.fullAddress(""), from.fullAddress("")
	}
	if recipient {
		p.ToAddress = to.fullAddress("")
	}
	return before != [2]string{p.FromAddress, p.ToAddress}
}

type ghnCreateResponse struct {
	Code        int    `json:"code"`
	CodeMessage string `json:"code_message"`
	Message     string `json:"message"`
	Data        struct {
		OrderCode            string  `json:"order_code"`
		TotalFee             int64   `json:"total_fee"`
		ExpectedDeliveryTime ghnTime `json:"expected_delivery_time"`
	} `json:"data"`
}

// ghnTime reads GHN's timestamps and stays zero for anything else: a date is never worth failing a call for,
// least of all one that already created an order.
type ghnTime struct{ time.Time }

func (t *ghnTime) UnmarshalJSON(raw []byte) error {
	if err := t.Time.UnmarshalJSON(raw); err != nil {
		t.Time = time.Time{}
	}
	return nil
}

func (g *GHNAdapter) sandboxCreateShipment(ctx context.Context, req ShipmentRequest) (*ShipmentResult, error) {
	from, err := g.resolveWard(ctx, req.FromAddress.WardCode)
	if err != nil {
		return nil, err
	}
	to, err := g.resolveWard(ctx, req.ToAddress.WardCode)
	if err != nil {
		return nil, err
	}
	clientOrderCode := strings.TrimSpace(req.ClientOrderCode)
	if clientOrderCode == "" {
		clientOrderCode = req.OrderID
	}
	var pickShift []int
	if req.PickupShift != "" {
		shifts, err := g.pickupShifts(ctx)
		if err != nil {
			return nil, err
		}
		for _, sh := range shifts {
			if sh.Title == req.PickupShift {
				pickShift = []int{sh.ID}
			}
		}
	}
	content := ghnText(req.ItemsSummary)
	if content == "" {
		content = ghnDefaultContent
	}
	fromName, fromPhone := strings.TrimSpace(req.FromAddress.Name), strings.TrimSpace(req.FromAddress.Phone)
	fromAddress, toAddress := from.fullAddress(req.FromAddress.StreetAddress), to.fullAddress(req.ToAddress.StreetAddress)
	payload := ghnCreatePayload{
		ghnParcel:        newGHNParcel(req.WeightGrams, req.Size, content),
		ClientOrderCode:  clientOrderCode,
		FromName:         fromName,
		FromPhone:        fromPhone,
		FromAddress:      fromAddress,
		FromWardName:     from.Name,
		FromProvinceName: from.ProvinceName,
		IsNewFromAddress: true,
		// All sellers share one GHN shop, so an undelivered parcel must name where to go back to.
		ReturnName:         fromName,
		ReturnPhone:        fromPhone,
		ReturnAddress:      fromAddress,
		ReturnWardName:     from.Name,
		ReturnProvinceName: from.ProvinceName,
		IsNewReturnAddress: true,
		ToName:             req.ToAddress.Name,
		ToPhone:            req.ToAddress.Phone,
		ToAddress:          toAddress,
		ToWardName:         to.Name,
		ToProvinceName:     to.ProvinceName,
		IsNewToAddress:     true,
		CODAmount:          req.CODAmountVND,
		InsuranceValue:     ghnInsuranceValue(req.CODAmountVND),
		PaymentTypeID:      1,
		RequiredNote:       ghnRequiredNote(req.InspectionPolicy),
		Note:               ghnNote(fromAddress, toAddress),
		Content:            content,
		PickShift:          pickShift,
	}

	var resp ghnCreateResponse
	err = g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/create", payload, &resp)
	for err != nil && payload.dropRejectedStreet(err, from, to) {
		err = g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/create", payload, &resp)
	}
	if err != nil {
		if IsDuplicateClientOrderCodeMessage(err.Error()) {
			return g.sandboxGetByClientOrderCode(ctx, clientOrderCode, req.ServiceCode)
		}
		return nil, err
	}
	if resp.Code != 200 {
		if IsDuplicateClientOrderCodeMessage(resp.Message) || IsDuplicateClientOrderCodeMessage(resp.CodeMessage) {
			return g.sandboxGetByClientOrderCode(ctx, clientOrderCode, req.ServiceCode)
		}
		return nil, classifyGHNAPIError("create", resp.Code, resp.Message)
	}
	if resp.Data.OrderCode == "" {
		return nil, fmt.Errorf("ghn create api returned empty order_code message=%s", SanitizeErrorText(resp.Message, MaxErrorBodyBytes))
	}
	svc := req.ServiceCode
	if svc == "" {
		svc = "STANDARD"
	}
	return &ShipmentResult{
		CarrierCode:  CodeGHN,
		ServiceCode:  svc,
		TrackingCode: resp.Data.OrderCode,
		LabelURL:     fmt.Sprintf("%s/%s", g.labelBaseURL, resp.Data.OrderCode),
		FeeVND:       resp.Data.TotalFee,
		Status:       StatusCreated,

		ExpectedDeliveryAt: resp.Data.ExpectedDeliveryTime.UTC(),
	}, nil
}

type ghnDetailByClientCodePayload struct {
	ClientOrderCode string `json:"client_order_code"`
}

type ghnDetailByClientCodeResponse struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    struct {
		OrderCode string  `json:"order_code"`
		Status    string  `json:"status"`
		Leadtime  ghnTime `json:"leadtime"`
		TotalFee  int64   `json:"total_fee"`
		Fee       struct {
			MainService int64 `json:"main_service"`
		} `json:"fee"`
	} `json:"data"`
}

// sandboxGetByClientOrderCode recovers an existing GHN order after a duplicate client_order_code 400.
// Lookup errors are intentionally returned as retryable (never NonRetryable, except auth errors) so callers
// retry or return Unavailable instead of falling back to another carrier and creating a duplicate shipment.
func (g *GHNAdapter) sandboxGetByClientOrderCode(ctx context.Context, clientOrderCode, serviceCode string) (*ShipmentResult, error) {
	var resp ghnDetailByClientCodeResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/detail-by-client-code", ghnDetailByClientCodePayload{
		ClientOrderCode: clientOrderCode,
	}, &resp); err != nil {
		if errors.Is(err, ErrInvalidCarrierToken) {
			return nil, err
		}
		var nr *NonRetryableError
		if errors.As(err, &nr) {
			return nil, fmt.Errorf("ghn lookup duplicate client_order_code %s failed: %w", clientOrderCode, nr.Err)
		}
		return nil, fmt.Errorf("ghn lookup duplicate client_order_code %s failed: %w", clientOrderCode, err)
	}
	if resp.Code != 200 || resp.Data.OrderCode == "" {
		if resp.Code == http.StatusUnauthorized || resp.Code == http.StatusForbidden {
			return nil, classifyGHNAPIError("detail-by-client-code", resp.Code, resp.Message)
		}
		return nil, fmt.Errorf("ghn lookup duplicate client_order_code %s error code=%d message=%s", clientOrderCode, resp.Code, SanitizeErrorText(resp.Message, MaxErrorBodyBytes))
	}
	svc := serviceCode
	if svc == "" {
		svc = "STANDARD"
	}
	fee := resp.Data.TotalFee
	if fee <= 0 {
		fee = resp.Data.Fee.MainService
	}
	st := StatusCreated
	if mapped, ok := MapCarrierStatus(resp.Data.Status); ok && mapped != "" {
		st = mapped
	}
	return &ShipmentResult{
		CarrierCode:  CodeGHN,
		ServiceCode:  svc,
		TrackingCode: resp.Data.OrderCode,
		LabelURL:     fmt.Sprintf("%s/%s", g.labelBaseURL, resp.Data.OrderCode),
		FeeVND:       fee,
		Status:       st,

		ExpectedDeliveryAt: resp.Data.Leadtime.UTC(),
	}, nil
}

type ghnBasicResponse struct {
	Code        int    `json:"code"`
	CodeMessage string `json:"code_message"`
	Message     string `json:"message"`
}

type ghnSwitchPayload struct {
	OrderCodes []string `json:"order_codes"`
	ReasonCode string   `json:"reason_code,omitempty"`
	Reason     string   `json:"reason,omitempty"`
}

type ghnSwitchResponse struct {
	ghnBasicResponse
	Data []struct {
		Result  bool   `json:"result"`
		Message string `json:"message"`
	} `json:"data"`
}

// switchStatus asks GHN to cancel, return or store (deliver again) an order. GHN answers 200 even when it
// refuses, e.g. because the parcel was already picked up, so the result of the order itself decides.
func (g *GHNAdapter) switchStatus(ctx context.Context, op string, payload ghnSwitchPayload) error {
	var resp ghnSwitchResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/switch-status/"+op, payload, &resp); err != nil {
		return err
	}
	if resp.Code != 200 {
		return classifyGHNAPIError(op, resp.Code, strings.TrimSpace(resp.CodeMessage+" "+resp.Message))
	}
	for _, d := range resp.Data {
		if !d.Result {
			return &NonRetryableError{Err: fmt.Errorf("ghn refused %s: %s", op, SanitizeErrorText(d.Message, MaxErrorBodyBytes))}
		}
	}
	return nil
}

// ghnCancelReasons maps what a cancellation carries, a role code or the text a buyer or seller chose, to GHN's
// reason codes. Role codes also get words GHN's staff can read.
var ghnCancelReasons = []struct{ prefix, code, text string }{
	{"buyer_cancelled", "GHN-CO003", "Người mua hủy đơn"},
	{"Không còn nhu cầu mua", "GHN-CO003", ""},
	{"Khách hàng yêu cầu hủy", "GHN-CO003", ""},
	{"Hết hàng", "GHN-CO002", ""},
	{"seller_cancelled", "GHN-CANCEL-OTHER", "Cửa hàng hủy đơn"},
	{"admin_cancelled", "GHN-CANCEL-OTHER", "Quản trị viên hủy đơn"},
	{"buyer updated shipping address", "GHN-CANCEL-OTHER", "Người mua đổi địa chỉ nhận hàng"},
}

func ghnCancelReason(reason string) (code, text string) {
	reason = ghnText(reason)
	for _, r := range ghnCancelReasons {
		if strings.HasPrefix(reason, r.prefix) {
			if r.text != "" {
				return r.code, r.text
			}
			return r.code, reason
		}
	}
	return "GHN-CANCEL-OTHER", reason
}

type ghnDetailPayload struct {
	OrderCode string `json:"order_code"`
}

type ghnDetailResponse struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    struct {
		OrderCode        string  `json:"order_code"`
		Status           string  `json:"status"`
		UpdatedDate      ghnTime `json:"updated_date"`
		Leadtime         ghnTime `json:"leadtime"`
		IsCODCollected   bool    `json:"is_cod_collected"`
		CODCollectDate   ghnTime `json:"cod_collect_date"`
		IsCODTransferred bool    `json:"is_cod_transferred"`
		CODTransferDate  ghnTime `json:"cod_transfer_date"`
	} `json:"data"`
}

func (g *GHNAdapter) detail(ctx context.Context, trackingCode string) (*ghnDetailResponse, error) {
	var resp ghnDetailResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/detail", ghnDetailPayload{
		OrderCode: trackingCode,
	}, &resp); err != nil {
		return nil, err
	}
	if resp.Code != 200 {
		return nil, classifyGHNAPIError("detail", resp.Code, resp.Message)
	}
	return &resp, nil
}

func (g *GHNAdapter) sandboxGetStatus(ctx context.Context, trackingCode string) (*TrackingStatus, error) {
	resp, err := g.detail(ctx, trackingCode)
	if err != nil {
		return nil, err
	}
	mapped, ok := MapCarrierStatus(resp.Data.Status)
	if !ok {
		return &TrackingStatus{TrackingCode: trackingCode, RawStatus: resp.Data.Status, Changed: false}, nil
	}
	ts := resp.Data.UpdatedDate.Time
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	return &TrackingStatus{
		TrackingCode:       trackingCode,
		Status:             mapped,
		RawStatus:          resp.Data.Status,
		Description:        StatusDescriptionVI(mapped),
		OccurredAt:         ts,
		Changed:            true,
		ExpectedDeliveryAt: resp.Data.Leadtime.UTC(),
	}, nil
}

func (g *GHNAdapter) doJSON(ctx context.Context, method, path string, body any, dst any) error {
	return g.doJSONWithToken(ctx, method, path, body, dst, g.getToken())
}

func (g *GHNAdapter) doJSONWithToken(ctx context.Context, method, path string, body any, dst any, token string) error {
	var bodyReader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return &NonRetryableError{Err: fmt.Errorf("marshal ghn request: %w", err)}
		}
		bodyReader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, g.baseURL+path, bodyReader)
	if err != nil {
		return &NonRetryableError{Err: fmt.Errorf("build ghn http request: %w", err)}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Token", token)
	if g.shopID > 0 {
		req.Header.Set("ShopId", strconv.Itoa(g.shopID))
	}

	resp, err := g.client.Do(req)
	if err != nil {
		return fmt.Errorf("ghn http request failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("read ghn response: %w", err)
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return &NonRetryableError{Err: fmt.Errorf("%w: ghn auth/config rejected status=%d", ErrInvalidCarrierToken, resp.StatusCode)}
	}
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return &NonRetryableError{Err: fmt.Errorf("ghn unexpected redirect status=%d", resp.StatusCode)}
	}
	if resp.StatusCode >= 500 || resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode == http.StatusRequestTimeout {
		return fmt.Errorf("ghn transient error status=%d", resp.StatusCode)
	}
	if resp.StatusCode >= 400 && resp.StatusCode < 500 {
		return &NonRetryableError{Err: fmt.Errorf("ghn rejected request status=%d body=%s", resp.StatusCode, SanitizeErrorText(string(respBody), MaxErrorBodyBytes))}
	}
	if err := json.Unmarshal(respBody, dst); err != nil {
		return fmt.Errorf("decode ghn response: %w", err)
	}
	return nil
}

func classifyGHNAPIError(op string, code int, message string) error {
	cleanMsg := SanitizeErrorText(message, MaxErrorBodyBytes)
	switch {
	case code == http.StatusUnauthorized || code == http.StatusForbidden:
		return &NonRetryableError{Err: fmt.Errorf("%w: ghn %s auth/config error code=%d", ErrInvalidCarrierToken, op, code)}
	case code == http.StatusRequestTimeout || code == http.StatusTooManyRequests || code >= 500:
		return fmt.Errorf("ghn %s transient error code=%d message=%s", op, code, cleanMsg)
	case code >= 400 && code < 500:
		return &NonRetryableError{Err: fmt.Errorf("ghn %s api rejected code=%d message=%s", op, code, cleanMsg)}
	default:
		return fmt.Errorf("ghn %s api error code=%d message=%s", op, code, cleanMsg)
	}
}

func routeZoneFee(fromProv, toProv string, intraProv, intraRegion, interRegion int64) int64 {
	switch region, _ := routeRegionAndDays(fromProv, toProv); region {
	case RegionSameProvince:
		return intraProv
	case RegionSameRegion:
		return intraRegion
	default:
		return interRegion
	}
}

func weightFeeVND(weightGrams, includedGrams, stepGrams int32, stepFeeVND int64) int64 {
	if weightGrams <= includedGrams || stepGrams <= 0 || stepFeeVND <= 0 {
		return 0
	}
	extra := int64(weightGrams) - int64(includedGrams)
	step := int64(stepGrams)
	steps := (extra + step - 1) / step
	if steps > math.MaxInt64/stepFeeVND {
		return math.MaxInt64
	}
	return steps * stepFeeVND
}
