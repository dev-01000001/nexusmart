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
	var resp ghnBasicResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/switch-status/storing", ghnCancelPayload{
		OrderCodes: []string{trackingCode},
	}, &resp); err != nil {
		return err
	}
	if resp.Code != 200 {
		return classifyGHNAPIError("redelivery", resp.Code, resp.Message)
	}
	return nil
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
		if err := g.CheckGHNWard(ctx, addr.WardCode); err != nil {
			return false, "phường/xã lấy hàng chưa có mã kết nối GHN"
		}
	}
	return true, ""
}

func (g *GHNAdapter) CancelShipment(ctx context.Context, trackingCode string) error {
	if g.mode != "sandbox" {
		return nil
	}
	return g.sandboxCancelShipment(ctx, trackingCode)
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

func (g *GHNAdapter) sandboxUpdateShipment(ctx context.Context, req UpdateShipmentRequest) (*UpdateShipmentResult, error) {
	to, err := g.resolveWard(ctx, req.ToAddress.WardCode)
	if err != nil {
		return nil, err
	}
	from, err := g.resolveWard(ctx, req.FromAddress.WardCode)
	if err != nil {
		return nil, err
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
	if fee, err := g.sandboxFee(ctx, from, to, req.WeightGrams, req.CODAmountVND); err == nil {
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

type ghnFeePayload struct {
	ServiceTypeID    int    `json:"service_type_id"`
	FromWardID       int    `json:"from_ward_id_v2"`
	FromAddress      string `json:"from_address_v2"`
	IsNewFromAddress bool   `json:"is_new_from_address"`
	ToWardID         int    `json:"to_ward_id_v2"`
	ToAddress        string `json:"to_address_v2"`
	IsNewToAddress   bool   `json:"is_new_to_address"`
	Weight           int32  `json:"weight"`
	InsuranceValue   int64  `json:"insurance_value"`
	CODValue         int64  `json:"cod_value"`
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

func (g *GHNAdapter) sandboxCalculateFee(ctx context.Context, req FeeRequest) ([]Quote, error) {
	from, err := g.resolveWard(ctx, req.FromWardCode)
	if err != nil {
		return nil, err
	}
	to, err := g.resolveWard(ctx, req.ToWardCode)
	if err != nil {
		return nil, err
	}
	fee, err := g.sandboxFee(ctx, from, to, req.WeightGrams, req.CODAmountVND)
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
			EstimatedDays: EstimatedDeliveryDays("STANDARD", req.FromProvinceCode, req.ToProvinceCode),
			IsFallback:    false,
		},
	}, nil
}

func (g *GHNAdapter) sandboxFee(ctx context.Context, from, to ghnWard, weightGrams int32, codAmountVND int64) (int64, error) {
	var resp ghnFeeResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/fee", ghnFeePayload{
		ServiceTypeID:    2, // Standard GHN e-commerce service
		FromWardID:       from.ID,
		FromAddress:      from.fullAddress(""),
		IsNewFromAddress: true,
		ToWardID:         to.ID,
		ToAddress:        to.fullAddress(""),
		IsNewToAddress:   true,
		Weight:           ghnWeight(weightGrams),
		InsuranceValue:   ghnInsuranceValue(codAmountVND),
		CODValue:         codAmountVND,
	}, &resp); err != nil {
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
	Weight             int32  `json:"weight"`
	ServiceTypeID      int    `json:"service_type_id"`
	PaymentTypeID      int    `json:"payment_type_id"`
	RequiredNote       string `json:"required_note"`
	Note               string `json:"note"`
	Content            string `json:"content"`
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
	before := *p
	if sender {
		p.FromAddress, p.ReturnAddress = from.fullAddress(""), from.fullAddress("")
	}
	if recipient {
		p.ToAddress = to.fullAddress("")
	}
	return *p != before
}

type ghnCreateResponse struct {
	Code        int    `json:"code"`
	CodeMessage string `json:"code_message"`
	Message     string `json:"message"`
	Data        struct {
		OrderCode string `json:"order_code"`
		TotalFee  int64  `json:"total_fee"`
	} `json:"data"`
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
	fromName, fromPhone := strings.TrimSpace(req.FromAddress.Name), strings.TrimSpace(req.FromAddress.Phone)
	fromAddress, toAddress := from.fullAddress(req.FromAddress.StreetAddress), to.fullAddress(req.ToAddress.StreetAddress)
	payload := ghnCreatePayload{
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
		Weight:             ghnWeight(req.WeightGrams),
		ServiceTypeID:      2,
		PaymentTypeID:      1,
		RequiredNote:       "CHOXEMHANGKHONGTHU",
		Note:               ghnNote(fromAddress, toAddress),
		Content:            req.ItemsSummary,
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
	}, nil
}

type ghnDetailByClientCodePayload struct {
	ClientOrderCode string `json:"client_order_code"`
}

type ghnDetailByClientCodeResponse struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    struct {
		OrderCode string `json:"order_code"`
		Status    string `json:"status"`
		TotalFee  int64  `json:"total_fee"`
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
	}, nil
}

type ghnCancelPayload struct {
	OrderCodes []string `json:"order_codes"`
}

type ghnCancelResponse struct {
	ghnBasicResponse
	Data []struct {
		Result  bool   `json:"result"`
		Message string `json:"message"`
	} `json:"data"`
}

type ghnBasicResponse struct {
	Code        int    `json:"code"`
	CodeMessage string `json:"code_message"`
	Message     string `json:"message"`
}

func (g *GHNAdapter) sandboxCancelShipment(ctx context.Context, trackingCode string) error {
	var resp ghnCancelResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/switch-status/cancel", ghnCancelPayload{
		OrderCodes: []string{trackingCode},
	}, &resp); err != nil {
		if IsAlreadyCancelledMessage(err.Error()) {
			return nil
		}
		return err
	}
	if resp.Code != 200 {
		if IsAlreadyCancelledMessage(resp.Message) || IsAlreadyCancelledMessage(resp.CodeMessage) {
			return nil
		}
		return classifyGHNAPIError("cancel", resp.Code, resp.Message)
	}
	// GHN answers 200 even when it refuses, e.g. because the parcel was already picked up.
	for _, d := range resp.Data {
		if !d.Result && !IsAlreadyCancelledMessage(d.Message) {
			return &NonRetryableError{Err: fmt.Errorf("ghn refused to cancel: %s", SanitizeErrorText(d.Message, MaxErrorBodyBytes))}
		}
	}
	return nil
}

type ghnDetailPayload struct {
	OrderCode string `json:"order_code"`
}

type ghnDetailResponse struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    struct {
		OrderCode   string `json:"order_code"`
		Status      string `json:"status"`
		UpdatedDate string `json:"updated_date"`
	} `json:"data"`
}

func (g *GHNAdapter) sandboxGetStatus(ctx context.Context, trackingCode string) (*TrackingStatus, error) {
	var resp ghnDetailResponse
	if err := g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/detail", ghnDetailPayload{
		OrderCode: trackingCode,
	}, &resp); err != nil {
		return nil, err
	}
	if resp.Code != 200 {
		return nil, classifyGHNAPIError("detail", resp.Code, resp.Message)
	}
	mapped, ok := MapCarrierStatus(resp.Data.Status)
	if !ok {
		return &TrackingStatus{TrackingCode: trackingCode, Changed: false}, nil
	}
	ts, err := time.Parse(time.RFC3339, resp.Data.UpdatedDate)
	if err != nil {
		ts = time.Now().UTC()
	}
	return &TrackingStatus{
		TrackingCode: trackingCode,
		Status:       mapped,
		RawStatus:    resp.Data.Status,
		Description:  StatusDescriptionVI(mapped),
		OccurredAt:   ts,
		Changed:      true,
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
