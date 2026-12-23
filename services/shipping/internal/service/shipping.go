package service

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/secretbox"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/shipping/internal/address"
	"github.com/nexusmart/core/services/shipping/internal/cache"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/events"
	"github.com/nexusmart/core/services/shipping/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	defaultMaxRedelivery        = int32(3)
	defaultConfigCacheTTL       = 30 * time.Second
	defaultWeightGrams          = int32(500)
	defaultLengthCM             = int32(20)
	defaultWidthCM              = int32(15)
	defaultHeightCM             = int32(10)
	defaultCreateRetryMax       = int32(8)
	defaultCreateRetryBase      = 2 * time.Second
	defaultCreateRetryMaxBackof = 5 * time.Minute
	defaultCreateJobLease       = 30 * time.Second
	defaultCreateJobExecTimeout = 15 * time.Second
	defaultPollWorkers          = 4
	defaultPollShipmentTimeout  = 6 * time.Second
	defaultPollLease            = 30 * time.Second

	// MaxParcelWeightGrams caps parcel weights at 500 kg to prevent extreme fee/overflow inputs (M-15).
	MaxParcelWeightGrams = int32(500_000)
)

var (
	ErrInvalidArgument             = errors.New("invalid argument")
	ErrOutOfServiceArea            = errors.New("address or route outside service area")
	ErrNotCancellable              = errors.New("shipment cannot be cancelled after pickup")
	ErrUnknownCarrier              = errors.New("unknown carrier")
	ErrCarrierDisabled             = errors.New("carrier is disabled")
	ErrNoEnabledCarriers           = errors.New("no shipping carriers enabled")
	ErrCarrierAuthFailed           = errors.New("carrier authentication failed")
	ErrCarrierRejected             = errors.New("đơn vị vận chuyển từ chối tạo vận đơn")
	ErrCarrierUnavailable          = errors.New("carrier temporarily unavailable")
	ErrReturnShipmentFailed        = errors.New("Vận đơn trả hàng hiện tại đang giao thất bại. Vui lòng xử lý hoàn hàng hoặc hủy trước khi tạo vận đơn trả hàng mới.")
	ErrUnknownStatus               = errors.New("unsupported carrier status")
	ErrPermissionDenied            = errors.New("permission denied")
	ErrLegacyShipmentNoBuyer       = errors.New("legacy shipment has no recorded buyer_id")
	ErrRedeliveryNotAllowed        = errors.New("shipment is not in failed status for redelivery")
	ErrRedeliveryUnsupported       = errors.New("Đơn vị vận chuyển không hỗ trợ yêu cầu giao lại trực tuyến.")
	ErrRedeliveryAlreadyRequested  = errors.New("Đã có yêu cầu giao lại cho lần giao thất bại hiện tại.")
	ErrReturnRequestNotAllowed     = errors.New("SHIPMENT_RETURN_NOT_ALLOWED")
	ErrMaxRedeliveryExceeded       = errors.New("maximum redelivery attempts reached")
	ErrUpdateUnsupported           = errors.New("UNSUPPORTED: Đơn vị vận chuyển không hỗ trợ cập nhật vận đơn trực tiếp.")
	ErrShipmentPickedUp            = errors.New("ADDRESS_UPDATE_CARRIER_PICKED_UP: Đơn hàng đã được đơn vị vận chuyển lấy hàng, không thể cập nhật vận đơn trực tiếp.")
	ErrCODAreaNotSupported         = errors.New("COD_AREA_NOT_SUPPORTED: Khu vực giao hàng mới không hỗ trợ thu hộ COD.")
	ErrNoSupportedCarrierForPickup = errors.New("NO_SUPPORTED_CARRIER_FOR_PICKUP: Không có đơn vị vận chuyển nào hỗ trợ lấy hàng tại địa chỉ kho của cửa hàng.")
)

// OutboxNotifier wakes the outbox relay immediately after a webhook transaction commits.
type OutboxNotifier interface {
	Wake()
}

// ShopPickupResolver resolves a shop's pickup (province_code, ward_code) from UserService.
type ShopPickupResolver interface {
	GetShopPickupCodes(ctx context.Context, shopID string) (provinceCode string, wardCode string, err error)
}

// CarrierConfigView is the admin-facing view of a carrier config (token is never exposed).
type CarrierConfigView struct {
	CarrierCode     string
	Name            string
	Enabled         bool
	TokenConfigured bool
	FallbackRates   []carrier.FallbackRate
	UpdatedAt       time.Time
}

// AdminUpdateCarrierInput carries admin carrier configuration updates (UC-A12).
type AdminUpdateCarrierInput struct {
	CarrierCode   string
	Enabled       bool
	APIToken      string
	FallbackRates []carrier.FallbackRate
}

// ShippingService orchestrates address lookup, carrier quoting, shipment lifecycle, returns, redelivery, settings, and webhooks.
type ShippingService struct {
	repo                  store.Repository
	aggregator            *carrier.Aggregator
	quoteCache            cache.QuoteCache
	outboxWake            OutboxNotifier
	shopPickup            ShopPickupResolver
	tokenCipher           *secretbox.Box
	maxRedelivery         int32
	createRetryMax        int32
	createRetryBase       time.Duration
	createRetryMaxBackoff time.Duration
	jobLease              time.Duration
	jobExecTimeout        time.Duration
	pollWorkers           int
	pollShipmentTimeout   time.Duration
	pollLease             time.Duration
	ghnCallbacks          bool // GHN's webhook is registered and tells why a delivery failed
	logger                *slog.Logger
	nowFn                 func() time.Time

	pollMu            sync.Mutex
	lastPollStartedAt time.Time

	cfgMu          sync.RWMutex
	cfgTTL         time.Duration
	cfgExpiresAt   time.Time
	cachedCarriers []store.CarrierConfig
	cachedRates    []store.FallbackRate
}

// SetCreateRetryPolicy configures async shipment creation retry limits and backoff bounds (E18).
func (s *ShippingService) SetCreateRetryPolicy(maxAttempts int32, baseBackoff, maxBackoff time.Duration) {
	if maxAttempts > 0 {
		s.createRetryMax = maxAttempts
	}
	if baseBackoff > 0 {
		s.createRetryBase = baseBackoff
	}
	if maxBackoff > 0 {
		s.createRetryMaxBackoff = maxBackoff
	}
	if s.createRetryMaxBackoff < s.createRetryBase {
		s.createRetryMaxBackoff = s.createRetryBase
	}
}

// SetJobLease configures the processing lease duration for shipment_create_jobs workers (E18).
func (s *ShippingService) SetJobLease(d time.Duration) {
	if d > 0 {
		s.jobLease = d
	}
}

// SetJobExecTimeout configures the per-job execution timeout (always clamped strictly below jobLease).
func (s *ShippingService) SetJobExecTimeout(d time.Duration) {
	if d > 0 {
		s.jobExecTimeout = d
	}
}

func (s *ShippingService) effectiveJobExecTimeout() time.Duration {
	lease := s.jobLease
	if lease <= 0 {
		lease = defaultCreateJobLease
	}
	t := s.jobExecTimeout
	if t <= 0 {
		t = defaultCreateJobExecTimeout
	}
	if t >= lease {
		t = lease / 2
		if t <= 0 {
			t = time.Millisecond
		}
	}
	return t
}

// SetShopPickupResolver configures the resolver used when CalculateFee receives shop_id without origin codes.
func (s *ShippingService) SetShopPickupResolver(r ShopPickupResolver) {
	s.shopPickup = r
}

// SetTokenCipher configures the AES-256-GCM cipher used to encrypt/decrypt carrier API tokens.
func (s *ShippingService) SetTokenCipher(c *secretbox.Box) {
	s.tokenCipher = c
}

// SetMaxRedelivery sets the maximum buyer redelivery attempts per shipment (default 3).
func (s *ShippingService) SetMaxRedelivery(n int32) {
	if n > 0 {
		s.maxRedelivery = n
	}
}

// SetConfigCacheTTL overrides the short TTL cache duration for DB carrier configs and fallback rates.
func (s *ShippingService) SetConfigCacheTTL(d time.Duration) {
	s.cfgMu.Lock()
	s.cfgTTL = d
	s.cfgExpiresAt = time.Time{}
	s.cfgMu.Unlock()
}

// SetPollConfig overrides the worker concurrency and per-shipment timeout used by PollActiveShipments (M-17).
func (s *ShippingService) SetPollConfig(workers int, perShipmentTimeout time.Duration) {
	s.pollMu.Lock()
	if workers > 0 {
		s.pollWorkers = workers
	}
	if perShipmentTimeout > 0 {
		s.pollShipmentTimeout = perShipmentTimeout
	}
	s.pollMu.Unlock()
}

// SetPollLease overrides the lease duration that prevents another replica from re-claiming an in-flight shipment.
func (s *ShippingService) SetPollLease(lease time.Duration) {
	if lease <= 0 {
		return
	}
	s.pollMu.Lock()
	s.pollLease = lease
	s.pollMu.Unlock()
}

// NewShippingService constructs a ShippingService.
func NewShippingService(
	repo store.Repository,
	aggregator *carrier.Aggregator,
	quoteCache cache.QuoteCache,
	outboxWake OutboxNotifier,
	logger *slog.Logger,
) *ShippingService {
	if logger == nil {
		logger = slog.Default()
	}
	return &ShippingService{
		repo:                  repo,
		aggregator:            aggregator,
		quoteCache:            quoteCache,
		outboxWake:            outboxWake,
		maxRedelivery:         defaultMaxRedelivery,
		createRetryMax:        defaultCreateRetryMax,
		createRetryBase:       defaultCreateRetryBase,
		createRetryMaxBackoff: defaultCreateRetryMaxBackof,
		jobLease:              defaultCreateJobLease,
		jobExecTimeout:        defaultCreateJobExecTimeout,
		pollWorkers:           defaultPollWorkers,
		pollShipmentTimeout:   defaultPollShipmentTimeout,
		pollLease:             defaultPollLease,
		cfgTTL:                defaultConfigCacheTTL,
		logger:                logger,
		nowFn:                 func() time.Time { return time.Now().UTC() },
	}
}

// InitCarrierConfigs seeds initial encrypted env tokens when DB has none and syncs stored tokens onto adapters.
func (s *ShippingService) InitCarrierConfigs(ctx context.Context, initialTokens map[string]string) error {
	for code, tok := range initialTokens {
		tok = strings.TrimSpace(tok)
		if tok == "" || s.tokenCipher == nil {
			continue
		}
		enc, err := s.tokenCipher.Encrypt(tok)
		if err != nil {
			return fmt.Errorf("encrypt initial token for %s: %w", code, err)
		}
		if err := s.repo.SeedCarrierTokenIfEmpty(ctx, code, enc); err != nil {
			return fmt.Errorf("seed initial token for %s: %w", code, err)
		}
	}

	cfgs, err := s.repo.ListCarrierConfigs(ctx)
	if err != nil {
		return err
	}
	s.applyTokensFromConfigs(ctx, cfgs)
	s.invalidateConfigCache()
	return nil
}

func (s *ShippingService) invalidateConfigCache() {
	s.cfgMu.Lock()
	s.cfgExpiresAt = time.Time{}
	s.cfgMu.Unlock()
}

// ponytail: carrier tokens and enabled flags refresh across replicas via this in-memory TTL cache
// (default 30s), giving bounded eventual consistency without adding pub/sub invalidation.
// Upgrade path: broadcast config-changed notifications over NATS/Redis if instant multi-replica rotation is needed.
func (s *ShippingService) loadCachedConfigs(ctx context.Context) ([]store.CarrierConfig, []store.FallbackRate, error) {
	now := s.nowFn()
	s.cfgMu.RLock()
	if !s.cfgExpiresAt.IsZero() && now.Before(s.cfgExpiresAt) {
		cfgs := append([]store.CarrierConfig(nil), s.cachedCarriers...)
		rates := append([]store.FallbackRate(nil), s.cachedRates...)
		s.cfgMu.RUnlock()
		return cfgs, rates, nil
	}
	s.cfgMu.RUnlock()

	cfgs, err := s.repo.ListCarrierConfigs(ctx)
	if err != nil {
		return nil, nil, err
	}
	rates, err := s.repo.ListFallbackRates(ctx, "")
	if err != nil {
		return nil, nil, err
	}

	s.applyTokensFromConfigs(ctx, cfgs)

	s.cfgMu.Lock()
	s.cachedCarriers = append([]store.CarrierConfig(nil), cfgs...)
	s.cachedRates = append([]store.FallbackRate(nil), rates...)
	if s.cfgTTL > 0 {
		s.cfgExpiresAt = now.Add(s.cfgTTL)
	}
	s.cfgMu.Unlock()
	return cfgs, rates, nil
}

func (s *ShippingService) applyTokensFromConfigs(ctx context.Context, cfgs []store.CarrierConfig) {
	if s.tokenCipher == nil {
		return
	}
	for _, cfg := range cfgs {
		if len(cfg.EncryptedToken) == 0 {
			continue
		}
		plain, decErr := s.tokenCipher.Decrypt(cfg.EncryptedToken)
		if decErr != nil {
			s.logger.WarnContext(ctx, "stored carrier token could not be decrypted during config refresh",
				slog.String("carrier", cfg.CarrierCode),
			)
			continue
		}
		if provider, ok := s.aggregator.Get(cfg.CarrierCode); ok {
			provider.SetToken(plain)
		}
	}
}

// platformEnabledCarriers returns registered carriers that are enabled at the platform level.
// If carrier_configs has no rows (e.g. minimal test repo), all registered aggregator carriers are considered enabled.
func (s *ShippingService) platformEnabledCarriers(ctx context.Context) ([]string, map[string]bool, error) {
	cfgs, _, err := s.loadCachedConfigs(ctx)
	if err != nil {
		return nil, nil, err
	}
	registered := s.aggregator.ListCodes()
	if len(cfgs) == 0 {
		enabledMap := make(map[string]bool, len(registered))
		for _, c := range registered {
			enabledMap[c] = true
		}
		return registered, enabledMap, nil
	}

	cfgByCode := make(map[string]store.CarrierConfig, len(cfgs))
	for _, c := range cfgs {
		cfgByCode[strings.ToLower(c.CarrierCode)] = c
	}

	enabledList := make([]string, 0, len(registered))
	enabledMap := make(map[string]bool, len(registered))
	for _, code := range registered {
		c, ok := cfgByCode[code]
		if !ok || c.Enabled {
			enabledList = append(enabledList, code)
			enabledMap[code] = true
		}
	}
	return enabledList, enabledMap, nil
}

// selectFallbackRates returns DB fallback rates for the given carriers, preferring the most recently updated rate per region.
func (s *ShippingService) selectFallbackRates(ctx context.Context, carrierCodes []string) []carrier.FallbackRate {
	_, allRates, err := s.loadCachedConfigs(ctx)
	if err != nil || len(allRates) == 0 {
		return carrier.DefaultFallbackRates()
	}

	allowed := make(map[string]bool, len(carrierCodes))
	for _, c := range carrierCodes {
		allowed[strings.ToLower(strings.TrimSpace(c))] = true
	}

	bestByRegion := make(map[string]store.FallbackRate, 3)
	// First load platform-wide 'fallback' rows as baseline.
	for _, r := range allRates {
		if strings.EqualFold(r.CarrierCode, carrier.CodeFallback) {
			bestByRegion[r.Region] = r
		}
	}
	// Overlay carrier-specific rows for queried carriers (newest updated_at wins so admin updates take effect immediately).
	hasCarrierOverride := make(map[string]bool, 3)
	for _, r := range allRates {
		if len(allowed) > 0 && !allowed[strings.ToLower(r.CarrierCode)] {
			continue
		}
		if strings.EqualFold(r.CarrierCode, carrier.CodeFallback) {
			continue
		}
		prev, exists := bestByRegion[r.Region]
		if !exists || !hasCarrierOverride[r.Region] || r.UpdatedAt.After(prev.UpdatedAt) {
			bestByRegion[r.Region] = r
			hasCarrierOverride[r.Region] = true
		}
	}

	defaults := carrier.DefaultFallbackRates()
	out := make([]carrier.FallbackRate, 0, len(defaults))
	for _, d := range defaults {
		if r, ok := bestByRegion[d.Region]; ok {
			out = append(out, carrier.FallbackRate{
				Region:             r.Region,
				BaseFeeVND:         r.BaseFeeVND,
				BaseWeightGrams:    r.BaseWeightGrams,
				ExtraFeeVNDPer500g: r.ExtraFeeVNDPer500g,
			})
		} else {
			out = append(out, d)
		}
	}
	return out
}

func (s *ShippingService) ListProvinces(ctx context.Context, query string) ([]address.Province, error) {
	return s.repo.ListProvinces(ctx, query)
}

func (s *ShippingService) ListWards(ctx context.Context, provinceCode, query string) ([]address.Ward, error) {
	if strings.TrimSpace(provinceCode) == "" {
		return nil, fmt.Errorf("%w: province_code is required", ErrInvalidArgument)
	}
	return s.repo.ListWards(ctx, provinceCode, query)
}

func (s *ShippingService) MapLegacyAddress(ctx context.Context, legacyProv, legacyDist, legacyWard string) (*address.LegacyMatch, error) {
	if strings.TrimSpace(legacyProv) == "" {
		return nil, fmt.Errorf("%w: legacy_province is required", ErrInvalidArgument)
	}
	return s.repo.MapLegacyAddress(ctx, legacyProv, legacyDist, legacyWard)
}

// CalculateFee validates input and service area and returns raw pre-freeship carrier quotes.
func (s *ShippingService) CalculateFee(ctx context.Context, req carrier.FeeRequest) ([]carrier.Quote, error) {
	quotes, _, err := s.CalculateFeeWithEstimate(ctx, req)
	return quotes, err
}

// CalculateFeeWithEstimate validates input and service area, applies shop default weight (including
// fallback_weight_item_qty for anonymous PDP requests) and platform ∩ shop enabled carrier filtering,
// resolves shop pickup internally without exposing warehouse codes, picks a representative active ward
// when to_ward_code is omitted (setting isEstimated=true), stamps ward cod_supported on every quote
// (including cache hits and fallback quotes), and caches live quotes briefly by route + weight (E16/E17).
func (s *ShippingService) CalculateFeeWithEstimate(ctx context.Context, req carrier.FeeRequest) ([]carrier.Quote, bool, error) {
	req.ShopID = strings.TrimSpace(req.ShopID)
	req.FromProvinceCode = strings.TrimSpace(req.FromProvinceCode)
	req.FromWardCode = strings.TrimSpace(req.FromWardCode)
	req.ToProvinceCode = strings.TrimSpace(req.ToProvinceCode)
	req.ToWardCode = strings.TrimSpace(req.ToWardCode)

	if req.WeightGrams < 0 {
		return nil, false, fmt.Errorf("%w: weight_grams must be > 0", ErrInvalidArgument)
	}
	if req.WeightGrams > MaxParcelWeightGrams {
		return nil, false, fmt.Errorf("%w: weight_grams must be <= %d", ErrInvalidArgument, MaxParcelWeightGrams)
	}
	if req.FallbackWeightItemQty < 0 {
		return nil, false, fmt.Errorf("%w: fallback_weight_item_qty must be >= 0", ErrInvalidArgument)
	}
	if req.CODAmountVND < 0 {
		return nil, false, fmt.Errorf("%w: cod_amount_vnd must be >= 0", ErrInvalidArgument)
	}

	// Load shop shipping settings once if shop_id is provided (UC-SHIP06 / E17).
	var shopSettings *store.ShopShippingSettings
	if req.ShopID != "" {
		st, err := s.repo.GetShopShippingSettings(ctx, req.ShopID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return nil, false, fmt.Errorf("load shop shipping settings: %w", err)
		}
		shopSettings = st
	}

	// Apply shop default_weight_grams internally for fallback_weight_item_qty (anonymous PDP) or omitted weight_grams.
	shopDefWeight := defaultWeightGrams
	if shopSettings != nil && shopSettings.DefaultWeightGrams > 0 {
		shopDefWeight = shopSettings.DefaultWeightGrams
	}
	if req.FallbackWeightItemQty > 0 {
		extra := int64(shopDefWeight) * int64(req.FallbackWeightItemQty)
		total := int64(req.WeightGrams) + extra
		if total <= 0 || total > int64(MaxParcelWeightGrams) {
			return nil, false, fmt.Errorf("%w: total weight exceeds maximum supported value (%d grams)", ErrInvalidArgument, MaxParcelWeightGrams)
		}
		req.WeightGrams = int32(total)
	} else if req.WeightGrams == 0 {
		if shopSettings != nil && shopSettings.DefaultWeightGrams > 0 {
			req.WeightGrams = shopSettings.DefaultWeightGrams
		} else {
			return nil, false, fmt.Errorf("%w: weight_grams must be > 0", ErrInvalidArgument)
		}
	}
	if req.WeightGrams > MaxParcelWeightGrams {
		return nil, false, fmt.Errorf("%w: weight_grams must be <= %d", ErrInvalidArgument, MaxParcelWeightGrams)
	}
	req.Size = parcelSize(shopSettings)

	// Resolve origin from ward or shop pickup address when from_province_code is omitted (SHP-B1).
	originFromShop := false
	if req.FromProvinceCode == "" {
		if req.FromWardCode != "" {
			w, err := s.repo.GetWard(ctx, req.FromWardCode)
			if err != nil {
				if errors.Is(err, store.ErrNotFound) {
					return nil, false, fmt.Errorf("%w: unsupported origin ward_code %q", ErrOutOfServiceArea, req.FromWardCode)
				}
				return nil, false, err
			}
			req.FromProvinceCode = w.ProvinceCode
		} else if req.ShopID != "" {
			if s.shopPickup == nil {
				return nil, false, fmt.Errorf("shop pickup resolver not configured")
			}
			prov, ward, err := s.shopPickup.GetShopPickupCodes(ctx, req.ShopID)
			if err != nil {
				switch status.Code(err) {
				case codes.NotFound:
					return nil, false, fmt.Errorf("%w: shop %s not found", store.ErrNotFound, req.ShopID)
				case codes.InvalidArgument:
					return nil, false, fmt.Errorf("%w: %w", ErrInvalidArgument, err)
				default:
					return nil, false, fmt.Errorf("resolve shop pickup address: %w", err)
				}
			}
			if strings.TrimSpace(prov) == "" {
				return nil, false, fmt.Errorf("%w: shop %s has no pickup address configured", ErrInvalidArgument, req.ShopID)
			}
			req.FromProvinceCode = strings.TrimSpace(prov)
			req.FromWardCode = strings.TrimSpace(ward)
			originFromShop = true
		} else {
			return nil, false, fmt.Errorf("%w: from_province_code or shop_id is required", ErrInvalidArgument)
		}
	}

	// Validate origin province & ward against 34-province catalog (SHP-B7).
	// Never echo shop pickup province/ward codes back to callers when origin came from shop settings (E17).
	_, err := s.validateAddress(ctx, "origin", req.FromProvinceCode, req.FromWardCode)
	if err != nil {
		if originFromShop {
			if errors.Is(err, ErrOutOfServiceArea) {
				return nil, false, fmt.Errorf("%w: shop pickup address is outside service area", ErrOutOfServiceArea)
			}
			if errors.Is(err, ErrInvalidArgument) {
				return nil, false, fmt.Errorf("%w: shop pickup address configuration is invalid", ErrInvalidArgument)
			}
		}
		return nil, false, err
	}

	// Resolve destination province from ward when omitted, then validate against 34-province catalog.
	if req.ToProvinceCode == "" && req.ToWardCode != "" {
		w, wErr := s.repo.GetWard(ctx, req.ToWardCode)
		if wErr != nil {
			if errors.Is(wErr, store.ErrNotFound) {
				return nil, false, fmt.Errorf("%w: unsupported destination ward_code %q", ErrOutOfServiceArea, req.ToWardCode)
			}
			return nil, false, wErr
		}
		req.ToProvinceCode = w.ProvinceCode
	}
	if req.ToProvinceCode == "" {
		return nil, false, fmt.Errorf("%w: to_province_code is required", ErrInvalidArgument)
	}

	isEstimated := false
	var toCODSupported bool
	if req.ToWardCode == "" {
		// E17: Public province-only estimate picks a deterministic active representative ward
		// (preferring COD-supported mainland wards) and flags is_estimated=true.
		if _, err := s.validateAddress(ctx, "destination", req.ToProvinceCode, ""); err != nil {
			return nil, false, err
		}
		repWard, repErr := s.repo.GetRepresentativeWard(ctx, req.ToProvinceCode)
		if repErr != nil {
			if errors.Is(repErr, store.ErrNotFound) {
				return nil, false, fmt.Errorf("%w: no active wards found for destination province %q", ErrOutOfServiceArea, req.ToProvinceCode)
			}
			return nil, false, repErr
		}
		req.ToWardCode = repWard.Code
		toCODSupported = repWard.CODSupported
		isEstimated = true
	} else {
		codSupported, err := s.validateAddress(ctx, "destination", req.ToProvinceCode, req.ToWardCode)
		if err != nil {
			return nil, false, err
		}
		toCODSupported = codSupported
	}

	// Determine eligible carriers: platform-enabled ∩ shop-enabled (UC-SHIP06, UC-A12).
	platformEnabled, platformMap, err := s.platformEnabledCarriers(ctx)
	if err != nil {
		return nil, false, fmt.Errorf("load platform carrier configs: %w", err)
	}
	eligible := platformEnabled
	if shopSettings != nil {
		filtered := make([]string, 0, len(shopSettings.EnabledCarrierCodes))
		seen := make(map[string]bool, len(shopSettings.EnabledCarrierCodes))
		for _, code := range shopSettings.EnabledCarrierCodes {
			norm := strings.ToLower(strings.TrimSpace(code))
			if norm != "" && platformMap[norm] && !seen[norm] {
				filtered = append(filtered, norm)
				seen[norm] = true
			}
		}
		eligible = filtered
	}
	if len(eligible) == 0 {
		return nil, false, fmt.Errorf("%w: no shipping carriers available for this shop", ErrNoEnabledCarriers)
	}
	req.AllowedCarriers = eligible

	// Check cache ONLY after resolving real origin/destination (incl. representative ward) and eligible carriers.
	if s.quoteCache != nil {
		if cached, ok := s.quoteCache.Get(ctx, req); ok {
			out := make([]carrier.Quote, len(cached))
			copy(out, cached)
			for i := range out {
				out[i].CODSupported = toCODSupported
			}
			return out, isEstimated, nil
		}
	}

	// Enrich Vietnamese display names and legacy 3-level fallback fields for carriers like GHTK.
	fromEnriched := s.enrichAddress(ctx, carrier.Address{
		ProvinceCode: req.FromProvinceCode,
		WardCode:     req.FromWardCode,
	})
	req.FromProvinceName = fromEnriched.ProvinceName
	req.FromWardName = fromEnriched.WardName
	req.FromLegacyProvince = fromEnriched.LegacyProvince
	req.FromLegacyDistrict = fromEnriched.LegacyDistrict
	req.FromLegacyWard = fromEnriched.LegacyWard

	toEnriched := s.enrichAddress(ctx, carrier.Address{
		ProvinceCode: req.ToProvinceCode,
		WardCode:     req.ToWardCode,
	})
	req.ToProvinceName = toEnriched.ProvinceName
	req.ToWardName = toEnriched.WardName
	req.ToLegacyProvince = toEnriched.LegacyProvince
	req.ToLegacyDistrict = toEnriched.LegacyDistrict
	req.ToLegacyWard = toEnriched.LegacyWard

	fallbackRates := s.selectFallbackRates(ctx, eligible)
	quotes, isFallback, err := s.aggregator.CalculateFeeForCarriers(ctx, req, eligible, fallbackRates)
	if err != nil {
		if errors.Is(err, carrier.ErrRouteOutOfServiceArea) {
			return nil, false, fmt.Errorf("%w: %w", ErrOutOfServiceArea, err)
		}
		if errors.Is(err, carrier.ErrNoEnabledCarriers) {
			return nil, false, fmt.Errorf("%w: %w", ErrNoEnabledCarriers, err)
		}
		return nil, false, err
	}
	for i := range quotes {
		quotes[i].CODSupported = toCODSupported
	}
	if !isFallback && s.quoteCache != nil {
		s.quoteCache.Set(ctx, req, quotes)
	}
	return quotes, isEstimated, nil
}

// validateAddress checks the province and ward against the catalogue and tells whether COD is supported there.
func (s *ShippingService) validateAddress(ctx context.Context, role, provinceCode, wardCode string) (bool, error) {
	prov, err := s.repo.GetProvince(ctx, provinceCode)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return false, fmt.Errorf("%w: unsupported %s province_code %q", ErrOutOfServiceArea, role, provinceCode)
		}
		return false, err
	}
	if !isSupportedRegion(prov.Region) {
		return false, fmt.Errorf("%w: %s province %q is outside service area", ErrOutOfServiceArea, role, provinceCode)
	}
	if wardCode == "" {
		return true, nil
	}
	w, err := s.repo.GetWard(ctx, wardCode)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return false, fmt.Errorf("%w: unsupported %s ward_code %q", ErrOutOfServiceArea, role, wardCode)
		}
		return false, err
	}
	if w.ProvinceCode != provinceCode {
		return false, fmt.Errorf("%w: %s ward_code %q does not belong to province_code %q", ErrInvalidArgument, role, wardCode, provinceCode)
	}
	return w.CODSupported, nil
}

func isSupportedRegion(region string) bool {
	return region == address.RegionNorth || region == address.RegionCentral || region == address.RegionSouth
}

// CreateShipmentInput represents a forward shipment creation request.
type CreateShipmentInput struct {
	OrderID      string
	OrderCode    string
	ShopID       string
	BuyerID      string
	CarrierCode  string
	ServiceCode  string
	CODAmountVND int64
	WeightGrams  int32
	FromAddress  carrier.Address
	ToAddress    carrier.Address
	ItemsSummary string
	PickupShift  string // title of a GHN pickup slot; empty means the earliest
	EnqueueOnly  bool   `json:"-"`
}

// CreateShipment creates a FORWARD carrier shipment idempotently keyed by active (order_id, FORWARD) (UC-SHIP03).
// For gRPC/API callers that support async retry queueing on transient 5xx/timeout/circuit-open errors (E18),
// use CreateShipmentWithQueue.
func (s *ShippingService) CreateShipment(ctx context.Context, in CreateShipmentInput) (*store.Shipment, bool, error) {
	out, err := s.createForwardShipment(ctx, in, false)
	if err != nil {
		return nil, false, err
	}
	return out.Shipment, out.AlreadyExisted, nil
}

// CreateReturnShipmentInput represents a RETURN shipment creation request (UC-SHIP08, SHP-B4).
type CreateReturnShipmentInput struct {
	OrderID         string
	OrderCode       string
	ReturnRequestID string
	ShopID          string
	BuyerID         string
	CarrierCode     string
	ServiceCode     string
	WeightGrams     int32
	FromAddress     carrier.Address // Buyer pickup address
	ToAddress       carrier.Address // Shop warehouse return address
	ItemsSummary    string
}

// CreateReturnShipment creates a RETURN shipment idempotently keyed by active (order_id, RETURN).
// Fee is calculated via the multi-carrier aggregator using platform-enabled carriers and DB fallback rates.
func (s *ShippingService) CreateReturnShipment(ctx context.Context, in CreateReturnShipmentInput) (*store.Shipment, bool, error) {
	in.OrderID = strings.TrimSpace(in.OrderID)
	in.OrderCode = strings.TrimSpace(in.OrderCode)
	in.ReturnRequestID = strings.TrimSpace(in.ReturnRequestID)
	in.ShopID = strings.TrimSpace(in.ShopID)
	in.BuyerID = strings.TrimSpace(in.BuyerID)
	in.CarrierCode = strings.ToLower(strings.TrimSpace(in.CarrierCode))
	in.ServiceCode = strings.TrimSpace(in.ServiceCode)

	if in.OrderID == "" {
		return nil, false, fmt.Errorf("%w: order_id is required", ErrInvalidArgument)
	}
	if in.ReturnRequestID == "" {
		return nil, false, fmt.Errorf("%w: return_request_id is required", ErrInvalidArgument)
	}
	if in.ShopID == "" {
		return nil, false, fmt.Errorf("%w: shop_id is required", ErrInvalidArgument)
	}
	if in.WeightGrams < 0 {
		return nil, false, fmt.Errorf("%w: weight_grams must be >= 0", ErrInvalidArgument)
	}
	if in.WeightGrams == 0 {
		in.WeightGrams = s.resolveDefaultWeight(ctx, in.ShopID)
	}
	if in.WeightGrams > MaxParcelWeightGrams {
		return nil, false, fmt.Errorf("%w: weight_grams must be <= %d", ErrInvalidArgument, MaxParcelWeightGrams)
	}

	// Fast-path check on active (order_id, RETURN): failed requires intervention; other active states replay idempotently;
	// cancelled or returned RETURN shipments are inactive and allow creating a new RETURN shipment.
	if existing, err := s.repo.GetActiveShipmentByOrderID(ctx, in.OrderID, store.DirectionReturn); err == nil && existing != nil {
		if existing.Status == carrier.StatusFailed {
			return nil, false, ErrReturnShipmentFailed
		}
		return existing, true, nil
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return nil, false, fmt.Errorf("check existing return shipment: %w", err)
	}

	// Serialize check -> carrier create -> DB insert per (order_id, RETURN) across replicas
	// without holding a DB transaction during external carrier calls.
	unlock, err := s.repo.AcquireOrderDirectionLock(ctx, in.OrderID, store.DirectionReturn)
	if err != nil {
		return nil, false, fmt.Errorf("%w: lock return shipment creation: %w", ErrCarrierUnavailable, err)
	}
	defer unlock()

	// Re-check under advisory lock so a concurrent caller returns the shipment created by the first caller.
	if existing, err := s.repo.GetActiveShipmentByOrderID(ctx, in.OrderID, store.DirectionReturn); err == nil && existing != nil {
		if existing.Status == carrier.StatusFailed {
			return nil, false, ErrReturnShipmentFailed
		}
		return existing, true, nil
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return nil, false, fmt.Errorf("recheck existing return shipment: %w", err)
	}

	s.enrichGHNAddress(ctx, &in.FromAddress)
	s.enrichGHNAddress(ctx, &in.ToAddress)
	shopSettings, err := s.GetShopShippingSettings(ctx, in.ShopID)
	if err != nil {
		return nil, false, fmt.Errorf("load shop shipping settings: %w", err)
	}
	size := parcelSize(shopSettings)

	platformEnabled, platformMap, err := s.platformEnabledCarriers(ctx)
	if err != nil {
		return nil, false, fmt.Errorf("load platform carrier configs: %w", err)
	}

	var quoteCarriers []string
	if in.CarrierCode != "" && in.CarrierCode != carrier.CodeFallback {
		if _, registered := s.aggregator.Get(in.CarrierCode); !registered {
			return nil, false, fmt.Errorf("%w: %s", ErrUnknownCarrier, in.CarrierCode)
		}
		if !platformMap[in.CarrierCode] {
			return nil, false, fmt.Errorf("%w: đơn vị vận chuyển %s hiện đang tắt trên toàn nền tảng", ErrCarrierDisabled, in.CarrierCode)
		}
		quoteCarriers = []string{in.CarrierCode}
	} else {
		if len(platformEnabled) == 0 {
			return nil, false, fmt.Errorf("%w: hiện không có đơn vị vận chuyển nào đang bật", ErrCarrierDisabled)
		}
		quoteCarriers = platformEnabled
	}

	feeReq := carrier.FeeRequest{
		ShopID:             in.ShopID,
		FromProvinceCode:   in.FromAddress.ProvinceCode,
		FromProvinceName:   in.FromAddress.ProvinceName,
		FromWardCode:       in.FromAddress.WardCode,
		FromWardName:       in.FromAddress.WardName,
		FromLegacyProvince: in.FromAddress.LegacyProvince,
		FromLegacyDistrict: in.FromAddress.LegacyDistrict,
		FromLegacyWard:     in.FromAddress.LegacyWard,
		ToProvinceCode:     in.ToAddress.ProvinceCode,
		ToProvinceName:     in.ToAddress.ProvinceName,
		ToWardCode:         in.ToAddress.WardCode,
		ToWardName:         in.ToAddress.WardName,
		ToLegacyProvince:   in.ToAddress.LegacyProvince,
		ToLegacyDistrict:   in.ToAddress.LegacyDistrict,
		ToLegacyWard:       in.ToAddress.LegacyWard,
		WeightGrams:        in.WeightGrams,
		Size:               size,
		CODAmountVND:       0,
		AllowedCarriers:    quoteCarriers,
	}
	fallbackRates := s.selectFallbackRates(ctx, quoteCarriers)
	quotes, _, quoteErr := s.aggregator.CalculateFeeForCarriers(ctx, feeReq, quoteCarriers, fallbackRates)
	if quoteErr != nil {
		if errors.Is(quoteErr, carrier.ErrRouteOutOfServiceArea) {
			return nil, false, fmt.Errorf("%w: đơn vị vận chuyển không phục vụ tuyến địa chỉ trả hàng này", ErrCarrierRejected)
		}
		return nil, false, quoteErr
	}

	type returnCandidate struct {
		carrierCode string
		serviceCode string
		feeVND      int64
	}
	var candidates []returnCandidate
	seenCandidate := make(map[string]bool)

	if in.CarrierCode != "" && in.CarrierCode != carrier.CodeFallback {
		var matchedFee int64
		chosenSvc := in.ServiceCode
		for _, q := range quotes {
			if strings.EqualFold(q.CarrierCode, in.CarrierCode) &&
				(chosenSvc == "" || strings.EqualFold(q.ServiceCode, chosenSvc)) {
				matchedFee = q.FeeVND
				if chosenSvc == "" {
					chosenSvc = q.ServiceCode
				}
				break
			}
		}
		if matchedFee == 0 && len(quotes) > 0 {
			matchedFee = quotes[0].FeeVND
		}
		candidates = append(candidates, returnCandidate{
			carrierCode: in.CarrierCode,
			serviceCode: chosenSvc,
			feeVND:      matchedFee,
		})
	} else {
		var fallbackFee int64
		for _, q := range quotes {
			if q.CarrierCode == carrier.CodeFallback {
				fallbackFee = q.FeeVND
				continue
			}
			code := strings.ToLower(strings.TrimSpace(q.CarrierCode))
			if code == "" || seenCandidate[code] || !platformMap[code] {
				continue
			}
			svcCode := in.ServiceCode
			if svcCode == "" {
				svcCode = q.ServiceCode
			}
			seenCandidate[code] = true
			candidates = append(candidates, returnCandidate{
				carrierCode: code,
				serviceCode: svcCode,
				feeVND:      q.FeeVND,
			})
		}
		for _, code := range platformEnabled {
			if seenCandidate[code] {
				continue
			}
			seenCandidate[code] = true
			candidates = append(candidates, returnCandidate{
				carrierCode: code,
				serviceCode: in.ServiceCode,
				feeVND:      fallbackFee,
			})
		}
	}

	if len(candidates) == 0 {
		return nil, false, fmt.Errorf("%w: hiện không có đơn vị vận chuyển nào đang bật", ErrCarrierDisabled)
	}

	inactiveCount, err := s.repo.CountInactiveShipmentsByOrder(ctx, in.OrderID, store.DirectionReturn)
	if err != nil {
		return nil, false, fmt.Errorf("count inactive return shipments: %w", err)
	}
	clientOrderCode := fmt.Sprintf("RET-%s", in.ReturnRequestID)
	if inactiveCount > 0 {
		clientOrderCode = fmt.Sprintf("RET-%s-R%d", in.ReturnRequestID, inactiveCount)
	}

	var (
		res          *carrier.ShipmentResult
		quotedFeeVND int64
		lastErr      error
		lastCarrier  string
	)
	for _, cand := range candidates {
		provider, ok := s.aggregator.Get(cand.carrierCode)
		if !ok {
			continue
		}
		created, createErr := provider.CreateShipment(ctx, carrier.ShipmentRequest{
			OrderID:         in.OrderID,
			ClientOrderCode: clientOrderCode,
			ShopID:          in.ShopID,
			Direction:       store.DirectionReturn,
			ReturnRequestID: in.ReturnRequestID,
			ServiceCode:     cand.serviceCode,
			CODAmountVND:    0,
			WeightGrams:     in.WeightGrams,
			Size:            size,
			FromAddress:     in.FromAddress,
			ToAddress:       in.ToAddress,
			ItemsSummary:    in.ItemsSummary,
		})
		if createErr == nil {
			res = created
			quotedFeeVND = cand.feeVND
			break
		}
		lastErr = createErr
		lastCarrier = provider.Code()
		if (!carrier.IsNonRetryable(createErr) && !carrier.IsCircuitBreakerOpen(createErr)) || len(candidates) == 1 {
			break
		}
	}
	if res == nil {
		return nil, false, s.classifyCarrierCreateError(ctx, lastCarrier, lastErr)
	}

	feeVND := quotedFeeVND
	if feeVND <= 0 {
		feeVND = res.FeeVND
	}
	now := s.nowFn()
	sh := &store.Shipment{
		ID:                uuid.NewString(),
		OrderID:           in.OrderID,
		OrderCode:         in.OrderCode,
		ShopID:            in.ShopID,
		BuyerID:           in.BuyerID,
		Direction:         store.DirectionReturn,
		ReturnRequestID:   in.ReturnRequestID,
		CarrierCode:       res.CarrierCode,
		ServiceCode:       res.ServiceCode,
		TrackingCode:      res.TrackingCode,
		LabelURL:          res.LabelURL,
		Status:            carrier.StatusCreated,
		FeeVND:            feeVND,
		CODAmountVND:      0,
		WeightGrams:       in.WeightGrams,
		FromName:          strings.TrimSpace(in.FromAddress.Name),
		FromPhone:         strings.TrimSpace(in.FromAddress.Phone),
		FromStreetAddress: strings.TrimSpace(in.FromAddress.StreetAddress),
		FromProvinceCode:  in.FromAddress.ProvinceCode,
		FromWardCode:      in.FromAddress.WardCode,
		ToName:            strings.TrimSpace(in.ToAddress.Name),
		ToPhone:           strings.TrimSpace(in.ToAddress.Phone),
		ToStreetAddress:   strings.TrimSpace(in.ToAddress.StreetAddress),
		ToProvinceCode:    in.ToAddress.ProvinceCode,
		ToWardCode:        in.ToAddress.WardCode,

		ExpectedDeliveryAt: timeOrNil(res.ExpectedDeliveryAt),
		CreatedAt:          now,
		UpdatedAt:          now,
	}
	initEv := &store.ShipmentEvent{
		ID:          uuid.NewString(),
		ShipmentID:  sh.ID,
		Status:      carrier.StatusCreated,
		RawStatus:   carrier.StatusCreated,
		Description: "Đã tạo vận đơn trả hàng",
		OccurredAt:  now.Truncate(time.Second),
	}

	saved, alreadyExisted, err := s.repo.CreateShipment(ctx, sh, initEv)
	if err != nil {
		return nil, false, fmt.Errorf("persist return shipment: %w", err)
	}
	if alreadyExisted && saved.Status == carrier.StatusFailed {
		return nil, false, ErrReturnShipmentFailed
	}
	return saved, alreadyExisted, nil
}

// UpdateShipmentInput represents an in-place destination address / COD update for an active forward shipment (UC-B26).
type UpdateShipmentInput struct {
	ShipmentID      string
	OrderID         string
	NewAddress      carrier.Address
	CODAmountVND    int64
	HasCODAmountVND bool
}

// UpdateShipment updates an active pre-pickup FORWARD shipment in-place via the carrier adapter,
// recalculating shipping fee and persisting the new destination address idempotently (UC-B26).
// Returns ErrUpdateUnsupported (gRPC Unimplemented) when the carrier does not support in-place updates
// so the caller (order-service) can fall back to CancelShipment + CreateShipment.
func (s *ShippingService) UpdateShipment(ctx context.Context, in UpdateShipmentInput) (*store.Shipment, bool, error) {
	in.ShipmentID = strings.TrimSpace(in.ShipmentID)
	in.OrderID = strings.TrimSpace(in.OrderID)
	in.NewAddress.Name = strings.TrimSpace(in.NewAddress.Name)
	in.NewAddress.Phone = strings.TrimSpace(in.NewAddress.Phone)
	in.NewAddress.ProvinceCode = strings.TrimSpace(in.NewAddress.ProvinceCode)
	in.NewAddress.WardCode = strings.TrimSpace(in.NewAddress.WardCode)
	in.NewAddress.StreetAddress = strings.TrimSpace(in.NewAddress.StreetAddress)

	if in.ShipmentID == "" && in.OrderID == "" {
		return nil, false, fmt.Errorf("%w: shipment_id or order_id is required", ErrInvalidArgument)
	}
	if in.NewAddress.Name == "" || in.NewAddress.Phone == "" ||
		in.NewAddress.ProvinceCode == "" || in.NewAddress.WardCode == "" || in.NewAddress.StreetAddress == "" {
		return nil, false, fmt.Errorf("%w: new_address requires name, phone, province_code, ward_code, and street_address", ErrInvalidArgument)
	}
	if in.HasCODAmountVND && in.CODAmountVND < 0 {
		return nil, false, fmt.Errorf("%w: cod_amount_vnd must be >= 0", ErrInvalidArgument)
	}

	codSupported, err := s.validateAddress(ctx, "destination", in.NewAddress.ProvinceCode, in.NewAddress.WardCode)
	if err != nil {
		return nil, false, err
	}

	lookupShipment := func() (*store.Shipment, error) {
		if in.ShipmentID != "" {
			sh, getErr := s.repo.GetShipmentByID(ctx, in.ShipmentID)
			if getErr != nil {
				return nil, getErr
			}
			if in.OrderID != "" && sh.OrderID != in.OrderID {
				return nil, fmt.Errorf("%w: shipment_id does not belong to order_id", ErrInvalidArgument)
			}
			return sh, nil
		}
		return s.repo.GetActiveShipmentByOrderID(ctx, in.OrderID, store.DirectionForward)
	}

	sh, err := lookupShipment()
	if err != nil {
		return nil, false, err
	}
	if store.NormalizeDirection(sh.Direction) != store.DirectionForward {
		return nil, false, fmt.Errorf("%w: only forward shipments support address update", ErrInvalidArgument)
	}

	unlock, lockErr := s.repo.AcquireOrderDirectionLock(ctx, sh.OrderID, store.DirectionForward)
	if lockErr != nil {
		return nil, false, fmt.Errorf("%w: lock forward shipment update: %w", ErrCarrierUnavailable, lockErr)
	}
	defer unlock()

	// Re-fetch under lock so concurrent cancel/webhook/update transitions cannot race.
	sh, err = lookupShipment()
	if err != nil {
		return nil, false, err
	}
	if !carrier.IsCancellableStatus(sh.Status) {
		return nil, false, fmt.Errorf("%w (trạng thái hiện tại: %s)", ErrShipmentPickedUp, sh.Status)
	}

	effectiveCOD := sh.CODAmountVND
	if in.HasCODAmountVND {
		effectiveCOD = in.CODAmountVND
	}
	if effectiveCOD > 0 && !codSupported {
		return nil, false, ErrCODAreaNotSupported
	}

	// Idempotent replay: destination address and requested COD already match stored shipment.
	// Returns updated=true with zero carrier calls so crash-recovery retries in order-service
	// treat the shipment as updated in-place instead of cancelling and recreating it.
	if sh.ToName == in.NewAddress.Name &&
		sh.ToPhone == in.NewAddress.Phone &&
		sh.ToStreetAddress == in.NewAddress.StreetAddress &&
		sh.ToProvinceCode == in.NewAddress.ProvinceCode &&
		sh.ToWardCode == in.NewAddress.WardCode &&
		(!in.HasCODAmountVND || sh.CODAmountVND == in.CODAmountVND) {
		return sh, true, nil
	}

	_, _, _ = s.loadCachedConfigs(ctx)

	provider, ok := s.aggregator.Get(sh.CarrierCode)
	if !ok {
		return nil, false, ErrUpdateUnsupported
	}

	fromAddr := s.enrichAddress(ctx, carrier.Address{
		Name:          sh.FromName,
		Phone:         sh.FromPhone,
		StreetAddress: sh.FromStreetAddress,
		ProvinceCode:  sh.FromProvinceCode,
		WardCode:      sh.FromWardCode,
	})
	toAddr := s.enrichAddress(ctx, carrier.Address{
		Name:          in.NewAddress.Name,
		Phone:         in.NewAddress.Phone,
		StreetAddress: in.NewAddress.StreetAddress,
		ProvinceCode:  in.NewAddress.ProvinceCode,
		WardCode:      in.NewAddress.WardCode,
	})
	shopSettings, err := s.GetShopShippingSettings(ctx, sh.ShopID)
	if err != nil {
		return nil, false, fmt.Errorf("load shop shipping settings: %w", err)
	}
	size := parcelSize(shopSettings)
	weightGrams := sh.WeightGrams
	if weightGrams <= 0 {
		weightGrams = cmp.Or(shopSettings.DefaultWeightGrams, defaultWeightGrams)
	}

	updRes, updErr := provider.UpdateShipment(ctx, carrier.UpdateShipmentRequest{
		TrackingCode: sh.TrackingCode,
		ServiceCode:  sh.ServiceCode,
		WeightGrams:  weightGrams,
		Size:         size,
		FromAddress:  fromAddr,
		ToAddress:    toAddr,
		CODAmountVND: effectiveCOD,
		// Carriers limit COD changes, so an unchanged amount must not count as one.
		HasCODAmountVND: effectiveCOD != sh.CODAmountVND,
	})
	if updErr != nil {
		switch {
		case errors.Is(updErr, carrier.ErrUpdateUnsupported):
			return nil, false, ErrUpdateUnsupported
		case errors.Is(updErr, carrier.ErrMissingGHNMapping):
			return nil, false, ErrUpdateUnsupported
		case errors.Is(updErr, carrier.ErrInvalidCarrierToken):
			return nil, false, fmt.Errorf("%w: carrier authentication failed during update", ErrCarrierUnavailable)
		case carrier.IsNonRetryable(updErr):
			return nil, false, fmt.Errorf("%w: đơn vị vận chuyển từ chối cập nhật vận đơn", ErrShipmentPickedUp)
		default:
			return nil, false, fmt.Errorf("%w: carrier update shipment: %w", ErrCarrierUnavailable, updErr)
		}
	}

	newFeeVND := int64(0)
	if updRes != nil && updRes.FeeVND > 0 {
		newFeeVND = updRes.FeeVND
	}
	if newFeeVND <= 0 {
		feeReq := carrier.FeeRequest{
			ShopID:             sh.ShopID,
			FromProvinceCode:   fromAddr.ProvinceCode,
			FromProvinceName:   fromAddr.ProvinceName,
			FromWardCode:       fromAddr.WardCode,
			FromWardName:       fromAddr.WardName,
			FromLegacyProvince: fromAddr.LegacyProvince,
			FromLegacyDistrict: fromAddr.LegacyDistrict,
			FromLegacyWard:     fromAddr.LegacyWard,
			ToProvinceCode:     toAddr.ProvinceCode,
			ToProvinceName:     toAddr.ProvinceName,
			ToWardCode:         toAddr.WardCode,
			ToWardName:         toAddr.WardName,
			ToLegacyProvince:   toAddr.LegacyProvince,
			ToLegacyDistrict:   toAddr.LegacyDistrict,
			ToLegacyWard:       toAddr.LegacyWard,
			WeightGrams:        weightGrams,
			Size:               size,
			CODAmountVND:       effectiveCOD,
		}
		if quotes, feeErr := provider.CalculateFee(ctx, feeReq); feeErr == nil && len(quotes) > 0 {
			newFeeVND = quotes[0].FeeVND
			for _, q := range quotes {
				if strings.EqualFold(q.ServiceCode, sh.ServiceCode) {
					newFeeVND = q.FeeVND
					break
				}
			}
		} else {
			fbQuotes := carrier.FallbackQuotesWithRates(feeReq, s.selectFallbackRates(ctx, []string{sh.CarrierCode}))
			if len(fbQuotes) > 0 {
				newFeeVND = fbQuotes[0].FeeVND
			}
		}
	}
	if newFeeVND <= 0 {
		newFeeVND = sh.FeeVND
	}

	now := s.nowFn()
	saved, saveErr := s.repo.UpdateShipmentAddress(ctx, store.UpdateShipmentParams{
		ShipmentID:      sh.ID,
		ToName:          in.NewAddress.Name,
		ToPhone:         in.NewAddress.Phone,
		ToStreetAddress: in.NewAddress.StreetAddress,
		ToProvinceCode:  in.NewAddress.ProvinceCode,
		ToWardCode:      in.NewAddress.WardCode,
		FeeVND:          newFeeVND,
		CODAmountVND:    effectiveCOD,
		HasCODAmountVND: in.HasCODAmountVND,
		Event: &store.ShipmentEvent{
			ID:          uuid.NewString(),
			ShipmentID:  sh.ID,
			Status:      sh.Status,
			RawStatus:   "address_updated",
			Description: "Đã cập nhật địa chỉ nhận hàng",
			OccurredAt:  now.Truncate(time.Second),
		},
	})
	if saveErr != nil {
		if errors.Is(saveErr, store.ErrCannotCancel) {
			return nil, false, ErrShipmentPickedUp
		}
		return nil, false, saveErr
	}
	return saved, true, nil
}

// CancelShipment cancels a shipment for (orderID, direction) if not yet picked up (created|picking).
// Carrier errors return ErrCarrierUnavailable (gRPC Unavailable); concurrent pickup races return ErrCannotCancel (409).
func (s *ShippingService) CancelShipment(ctx context.Context, orderID, direction, reason string) (*store.Shipment, error) {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return nil, fmt.Errorf("%w: order_id is required", ErrInvalidArgument)
	}
	dir, err := parseDirection(direction)
	if err != nil {
		return nil, err
	}

	// E18/G4: For FORWARD cancellations (including order compensation RPC when order.cancelled raced
	// ahead of job enqueue), cancel any active shipment_create_jobs FIRST without locking so an in-flight
	// worker holding the advisory lock is immediately marked cancelled; if 0 jobs were cancelled, acquire
	// the advisory lock to serialize against a concurrent CreateShipment(enqueue_only=true) insert and
	// re-cancel before looking up the shipment, preserving store.ErrNotFound when no shipment exists yet.
	if dir == store.DirectionForward {
		cancelledJobs, cancelJobErr := s.repo.CancelActiveShipmentCreateJobs(ctx, orderID, store.DirectionForward, reason)
		if cancelJobErr != nil {
			return nil, fmt.Errorf("cancel active shipment create jobs: %w", cancelJobErr)
		}
		if cancelledJobs == 0 {
			unlock, lockErr := s.repo.AcquireOrderDirectionLock(ctx, orderID, store.DirectionForward)
			if lockErr != nil {
				return nil, fmt.Errorf("%w: lock forward shipment cancel: %w", ErrCarrierUnavailable, lockErr)
			}
			defer unlock()
			if _, reCancelErr := s.repo.CancelActiveShipmentCreateJobs(ctx, orderID, store.DirectionForward, reason); reCancelErr != nil {
				return nil, fmt.Errorf("recheck cancel active shipment create jobs: %w", reCancelErr)
			}
		}
	} else {
		// syncShipment takes this lock to tell our own cancellation from the carrier's.
		unlock, lockErr := s.repo.AcquireOrderDirectionLock(ctx, orderID, dir)
		if lockErr != nil {
			return nil, fmt.Errorf("%w: lock return shipment cancel: %w", ErrCarrierUnavailable, lockErr)
		}
		defer unlock()
	}

	sh, err := s.repo.GetShipmentByOrderID(ctx, orderID, dir)
	if err != nil {
		return nil, err
	}
	if sh.Status == carrier.StatusCancelled {
		return sh, nil
	}
	if !carrier.IsCancellableStatus(sh.Status) {
		return nil, fmt.Errorf("%w: current status is %s", ErrNotCancellable, sh.Status)
	}

	_, _, _ = s.loadCachedConfigs(ctx)

	if provider, ok := s.aggregator.Get(sh.CarrierCode); ok {
		if err := provider.CancelShipment(ctx, sh.TrackingCode, reason); err != nil {
			if !errors.Is(err, carrier.ErrInvalidCarrierToken) && carrier.IsNonRetryable(err) {
				return nil, fmt.Errorf("%w: đơn vị vận chuyển từ chối hủy vận đơn này (kiện hàng có thể đã được lấy)", ErrNotCancellable)
			}
			return nil, fmt.Errorf("%w: carrier cancel shipment: %w", ErrCarrierUnavailable, err)
		}
	}

	// Lock row FOR UPDATE and re-check status inside DB tx before writing cancelled.
	return s.repo.CancelShipmentByID(ctx, sh.ID, reason)
}

// latestFailedRawStatus returns the raw carrier status of the newest failed event.
// It compares CreatedAt (matching PGStore ORDER BY created_at DESC) so carrier clock skew cannot invert order.
func latestFailedRawStatus(events []store.ShipmentEvent) (raw string, found bool) {
	var latestCreated time.Time
	for _, ev := range events {
		if ev.Status == carrier.StatusFailed && (!found || !ev.CreatedAt.Before(latestCreated)) {
			raw, latestCreated, found = ev.RawStatus, ev.CreatedAt, true
		}
	}
	return raw, found
}

// ShipmentExceptionKind returns carrier.ExceptionLost or carrier.ExceptionDamaged while the shipment is failed for that reason.
func ShipmentExceptionKind(sh *store.Shipment, events []store.ShipmentEvent) string {
	if sh == nil || sh.Status != carrier.StatusFailed {
		return ""
	}
	raw, _ := latestFailedRawStatus(events)
	return carrier.ExceptionKind(raw)
}

// RequestRedelivery lets the buyer who owns a failed FORWARD shipment request redelivery up to SHIPPING_MAX_REDELIVERY times (§1.3).
func (s *ShippingService) RequestRedelivery(ctx context.Context, buyerID, orderID, preferredDate, note string) (*store.Shipment, error) {
	buyerID = strings.TrimSpace(buyerID)
	orderID = strings.TrimSpace(orderID)
	preferredDate = strings.TrimSpace(preferredDate)
	note = strings.TrimSpace(note)

	if buyerID == "" {
		return nil, fmt.Errorf("%w: buyer identity required", ErrPermissionDenied)
	}
	if orderID == "" {
		return nil, fmt.Errorf("%w: order_id is required", ErrInvalidArgument)
	}
	if preferredDate != "" {
		if _, err := time.Parse("2006-01-02", preferredDate); err != nil {
			return nil, fmt.Errorf("%w: preferred_date must be YYYY-MM-DD", ErrInvalidArgument)
		}
	}
	if len([]rune(note)) > 500 {
		return nil, fmt.Errorf("%w: note must be <= 500 characters", ErrInvalidArgument)
	}

	sh, err := s.repo.GetActiveShipmentByOrderID(ctx, orderID, store.DirectionForward)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(sh.BuyerID) == "" {
		return nil, ErrLegacyShipmentNoBuyer
	}
	if sh.BuyerID != buyerID {
		return nil, fmt.Errorf("%w: shipment belongs to another buyer", ErrPermissionDenied)
	}
	if sh.Status != carrier.StatusFailed {
		return nil, fmt.Errorf("%w: current status is %s", ErrRedeliveryNotAllowed, sh.Status)
	}
	if sh.RedeliveryCount >= s.maxRedelivery {
		return nil, fmt.Errorf("%w: limit is %d", ErrMaxRedeliveryExceeded, s.maxRedelivery)
	}

	// Pre-check before calling carrier API: only one redelivery request is permitted per failed delivery event.
	if evList, evErr := s.repo.ListShipmentEvents(ctx, sh.ID); evErr == nil {
		latestFailedRaw, foundFailed := latestFailedRawStatus(evList)
		if carrier.ExceptionKind(latestFailedRaw) != "" {
			return nil, fmt.Errorf("%w: Kiện hàng bị thất lạc hoặc hư hỏng nên không thể giao lại. Vui lòng liên hệ cửa hàng.", ErrRedeliveryNotAllowed)
		}
		if (foundFailed && latestFailedRaw == "redelivery_requested") || (!foundFailed && sh.RedeliveryCount > 0) {
			return nil, ErrRedeliveryAlreadyRequested
		}
	}

	_, _, _ = s.loadCachedConfigs(ctx)

	if provider, ok := s.aggregator.Get(sh.CarrierCode); ok {
		if err := provider.RequestRedelivery(ctx, sh.TrackingCode, preferredDate, note); err != nil {
			if errors.Is(err, carrier.ErrRedeliveryUnsupported) {
				return nil, fmt.Errorf("%w (%s)", ErrRedeliveryUnsupported, strings.ToUpper(sh.CarrierCode))
			}
			if !errors.Is(err, carrier.ErrInvalidCarrierToken) && carrier.IsNonRetryable(err) {
				return nil, fmt.Errorf("%w: đơn vị vận chuyển không cho phép yêu cầu giao lại cho vận đơn này", ErrRedeliveryNotAllowed)
			}
			return nil, fmt.Errorf("%w: carrier redelivery request: %w", ErrCarrierUnavailable, err)
		}
	}

	updated, err := s.repo.RecordRedelivery(ctx, sh.ID, buyerID, s.maxRedelivery, preferredDate, note)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrLegacyNoBuyer):
			return nil, ErrLegacyShipmentNoBuyer
		case errors.Is(err, store.ErrBuyerMismatch):
			return nil, ErrPermissionDenied
		case errors.Is(err, store.ErrRedeliveryNotAllowed):
			return nil, ErrRedeliveryNotAllowed
		case errors.Is(err, store.ErrRedeliveryAlreadyRequested):
			return nil, ErrRedeliveryAlreadyRequested
		case errors.Is(err, store.ErrMaxRedeliveryExceeded):
			return nil, ErrMaxRedeliveryExceeded
		default:
			return nil, err
		}
	}
	return updated, nil
}

// GetShipment retrieves a shipment and its timeline events by order_id (+ direction) or tracking_code.
func (s *ShippingService) GetShipment(ctx context.Context, orderID, trackingCode, direction string) (*store.Shipment, []store.ShipmentEvent, error) {
	orderID = strings.TrimSpace(orderID)
	trackingCode = strings.TrimSpace(trackingCode)
	if orderID == "" && trackingCode == "" {
		return nil, nil, fmt.Errorf("%w: order_id or tracking_code is required", ErrInvalidArgument)
	}

	rawDir := strings.TrimSpace(direction)
	var dirFilter string
	if rawDir != "" {
		parsed, dirErr := parseDirection(rawDir)
		if dirErr != nil {
			return nil, nil, dirErr
		}
		dirFilter = parsed
	}

	var (
		sh  *store.Shipment
		err error
	)
	if trackingCode != "" {
		sh, err = s.repo.GetShipmentByTrackingCode(ctx, trackingCode)
		if err == nil && sh != nil && dirFilter != "" && store.NormalizeDirection(sh.Direction) != dirFilter {
			return nil, nil, store.ErrNotFound
		}
	} else {
		dir := store.DirectionForward
		if dirFilter != "" {
			dir = dirFilter
		}
		sh, err = s.repo.GetShipmentByOrderID(ctx, orderID, dir)
	}
	if err != nil {
		return nil, nil, err
	}

	evList, err := s.repo.ListShipmentEvents(ctx, sh.ID)
	if err != nil {
		return nil, nil, fmt.Errorf("list shipment events: %w", err)
	}
	return sh, evList, nil
}

// GetShipmentsByTrackingCodes fetches shipments matching trackingCodes in a single repository lookup (G5).
func (s *ShippingService) GetShipmentsByTrackingCodes(ctx context.Context, trackingCodes []string) ([]store.Shipment, error) {
	if len(trackingCodes) == 0 {
		return nil, nil
	}
	return s.repo.GetShipmentsByTrackingCodes(ctx, trackingCodes)
}

// ResolveLocationNames resolves Vietnamese province and ward display names from DB, falling back
// to the embedded official catalog and then to raw codes when unknown (G5).
func (s *ShippingService) ResolveLocationNames(ctx context.Context, provinceCode, wardCode string) (string, string) {
	pCode := strings.TrimSpace(provinceCode)
	wCode := strings.TrimSpace(wardCode)

	var pName, wName string
	if pCode != "" {
		if p, err := s.repo.GetProvince(ctx, pCode); err == nil && p != nil && p.Name != "" {
			pName = p.Name
		} else if name := address.LookupProvinceName(pCode); name != "" {
			pName = name
		} else {
			pName = pCode
		}
	}
	if wCode != "" {
		if w, err := s.repo.GetWard(ctx, wCode); err == nil && w != nil && w.Name != "" {
			wName = w.Name
		} else if name := address.LookupWardName(wCode); name != "" {
			wName = name
		} else {
			wName = wCode
		}
	}
	return pName, wName
}

// GetShopShippingSettings returns a shop's persisted shipping settings or platform defaults when unconfigured (UC-SHIP06).
func (s *ShippingService) GetShopShippingSettings(ctx context.Context, shopID string) (*store.ShopShippingSettings, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return nil, fmt.Errorf("%w: shop_id is required", ErrInvalidArgument)
	}
	st, err := s.repo.GetShopShippingSettings(ctx, shopID)
	if err == nil && st != nil {
		return st, nil
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return nil, err
	}

	enabled, _, pErr := s.platformEnabledCarriers(ctx)
	if pErr != nil {
		return nil, pErr
	}
	return &store.ShopShippingSettings{
		ShopID:              shopID,
		EnabledCarrierCodes: enabled,
		DefaultWeightGrams:  defaultWeightGrams,
		DefaultLengthCM:     defaultLengthCM,
		DefaultWidthCM:      defaultWidthCM,
		DefaultHeightCM:     defaultHeightCM,
		FreeShipEnabled:     false,
		FreeShipMinOrderVND: 0,
		FreeShipMaxVND:      0,
		InspectionPolicy:    carrier.InspectionViewOnly,
	}, nil
}

// parcelSize is the shop's default parcel size, or the platform's for a shop without one.
func parcelSize(st *store.ShopShippingSettings) carrier.Dimensions {
	if st == nil {
		st = &store.ShopShippingSettings{}
	}
	return carrier.Dimensions{
		LengthCM: cmp.Or(st.DefaultLengthCM, defaultLengthCM),
		WidthCM:  cmp.Or(st.DefaultWidthCM, defaultWidthCM),
		HeightCM: cmp.Or(st.DefaultHeightCM, defaultHeightCM),
	}
}

func timeOrNil(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

// UpdateShopShippingSettingsResult carries saved settings plus any pickup-area auto-disable warnings (UC-SHIP06).
type UpdateShopShippingSettingsResult struct {
	Settings             *store.ShopShippingSettings
	Warnings             []string
	DisabledCarrierCodes []string
}

// UpdateShopShippingSettings validates and persists a shop's shipping configuration (UC-SHIP06).
// Disabling all carriers or configuring invalid freeship amounts is rejected with ErrInvalidArgument (HTTP 400).
func (s *ShippingService) UpdateShopShippingSettings(ctx context.Context, in *store.ShopShippingSettings) (*store.ShopShippingSettings, error) {
	res, err := s.UpdateShopShippingSettingsWithResult(ctx, in)
	if err != nil {
		return nil, err
	}
	return res.Settings, nil
}

// UpdateShopShippingSettingsWithResult validates shop settings, checks every requested carrier against
// the shop's authoritative warehouse pickup address (via UserService), auto-disables unsupported carriers
// with Vietnamese warnings, and rejects with ErrNoSupportedCarrierForPickup if 0 supported carriers remain (UC-SHIP06).
func (s *ShippingService) UpdateShopShippingSettingsWithResult(ctx context.Context, in *store.ShopShippingSettings) (*UpdateShopShippingSettingsResult, error) {
	if in == nil || strings.TrimSpace(in.ShopID) == "" {
		return nil, fmt.Errorf("%w: shop_id is required", ErrInvalidArgument)
	}
	if in.DefaultWeightGrams < 0 || in.DefaultLengthCM < 0 || in.DefaultWidthCM < 0 || in.DefaultHeightCM < 0 {
		return nil, fmt.Errorf("%w: parcel weight and dimensions must be >= 0", ErrInvalidArgument)
	}
	if in.DefaultWeightGrams > MaxParcelWeightGrams {
		return nil, fmt.Errorf("%w: default_weight_grams must be <= %d", ErrInvalidArgument, MaxParcelWeightGrams)
	}
	if in.FreeShipMinOrderVND < 0 || in.FreeShipMaxVND < 0 {
		return nil, fmt.Errorf("%w: free_ship_min_order_vnd and free_ship_max_vnd must be >= 0", ErrInvalidArgument)
	}
	if in.FreeShipEnabled && in.FreeShipMaxVND <= 0 {
		return nil, fmt.Errorf("%w: free_ship_max_vnd must be > 0 when free_ship_enabled is true", ErrInvalidArgument)
	}
	switch in.InspectionPolicy {
	case "", carrier.InspectionNotAllowed, carrier.InspectionViewOnly, carrier.InspectionTryOn:
	default:
		return nil, fmt.Errorf("%w: inspection_policy must be NOT_ALLOWED, VIEW_ONLY or TRY_ON", ErrInvalidArgument)
	}

	cleaned := make([]string, 0, len(in.EnabledCarrierCodes))
	seen := make(map[string]bool, len(in.EnabledCarrierCodes))
	for _, raw := range in.EnabledCarrierCodes {
		code := strings.ToLower(strings.TrimSpace(raw))
		if code == "" || seen[code] {
			continue
		}
		if _, ok := s.aggregator.Get(code); !ok {
			return nil, fmt.Errorf("%w: %s", ErrUnknownCarrier, code)
		}
		seen[code] = true
		cleaned = append(cleaned, code)
	}
	if len(cleaned) == 0 {
		return nil, fmt.Errorf("%w: at least one shipping carrier must be enabled", ErrInvalidArgument)
	}
	_, platformMap, err := s.platformEnabledCarriers(ctx)
	if err != nil {
		return nil, fmt.Errorf("load platform carrier configs: %w", err)
	}
	hasPlatformEnabled := false
	for _, code := range cleaned {
		if platformMap[code] {
			hasPlatformEnabled = true
			break
		}
	}
	if !hasPlatformEnabled {
		return nil, fmt.Errorf("%w: cần chọn ít nhất một đơn vị vận chuyển đang hoạt động trên nền tảng", ErrInvalidArgument)
	}

	shopID := strings.TrimSpace(in.ShopID)
	var (
		warnings         []string
		disabledCarriers []string
	)
	if s.shopPickup != nil {
		provCode, wardCode, pErr := s.shopPickup.GetShopPickupCodes(ctx, shopID)
		if pErr != nil {
			if status.Code(pErr) != codes.NotFound {
				s.logger.WarnContext(ctx, "failed to resolve shop pickup address for carrier coverage check",
					slog.String("shop_id", shopID),
					slog.String("error", pErr.Error()),
				)
			}
		} else if strings.TrimSpace(provCode) != "" {
			pickupAddr := s.enrichAddress(ctx, carrier.Address{
				ProvinceCode: strings.TrimSpace(provCode),
				WardCode:     strings.TrimSpace(wardCode),
			})
			supported := make([]string, 0, len(cleaned))
			for _, code := range cleaned {
				provider, ok := s.aggregator.Get(code)
				if !ok {
					continue
				}
				canPick, reason := provider.SupportsPickup(ctx, pickupAddr)
				if !canPick {
					disabledCarriers = append(disabledCarriers, code)
					if reason != "" {
						warnings = append(warnings, fmt.Sprintf("Đã tự động tắt đơn vị vận chuyển %s: %s.", provider.Name(), reason))
					} else {
						warnings = append(warnings, fmt.Sprintf("Đã tự động tắt đơn vị vận chuyển %s do không hỗ trợ lấy hàng tại địa chỉ kho của cửa hàng.", provider.Name()))
					}
					continue
				}
				supported = append(supported, code)
			}
			hasSupportedPlatform := false
			for _, code := range supported {
				if platformMap[code] {
					hasSupportedPlatform = true
					break
				}
			}
			if len(supported) == 0 || !hasSupportedPlatform {
				return nil, ErrNoSupportedCarrierForPickup
			}
			cleaned = supported
		}
	}

	weight := in.DefaultWeightGrams
	length := in.DefaultLengthCM
	width := in.DefaultWidthCM
	height := in.DefaultHeightCM
	if weight == 0 || length == 0 || width == 0 || height == 0 {
		var existing *store.ShopShippingSettings
		if st, err := s.repo.GetShopShippingSettings(ctx, shopID); err == nil {
			existing = st
		} else if !errors.Is(err, store.ErrNotFound) {
			return nil, fmt.Errorf("load existing shop shipping settings: %w", err)
		}
		if weight == 0 {
			if existing != nil && existing.DefaultWeightGrams > 0 {
				weight = existing.DefaultWeightGrams
			} else {
				weight = defaultWeightGrams
			}
		}
		if length == 0 {
			if existing != nil && existing.DefaultLengthCM > 0 {
				length = existing.DefaultLengthCM
			} else {
				length = defaultLengthCM
			}
		}
		if width == 0 {
			if existing != nil && existing.DefaultWidthCM > 0 {
				width = existing.DefaultWidthCM
			} else {
				width = defaultWidthCM
			}
		}
		if height == 0 {
			if existing != nil && existing.DefaultHeightCM > 0 {
				height = existing.DefaultHeightCM
			} else {
				height = defaultHeightCM
			}
		}
	}

	saved, err := s.repo.UpsertShopShippingSettings(ctx, &store.ShopShippingSettings{
		ShopID:              shopID,
		EnabledCarrierCodes: cleaned,
		DefaultWeightGrams:  weight,
		DefaultLengthCM:     length,
		DefaultWidthCM:      width,
		DefaultHeightCM:     height,
		FreeShipEnabled:     in.FreeShipEnabled,
		FreeShipMinOrderVND: in.FreeShipMinOrderVND,
		FreeShipMaxVND:      in.FreeShipMaxVND,
		InspectionPolicy:    in.InspectionPolicy,
	})
	if err != nil {
		return nil, err
	}
	return &UpdateShopShippingSettingsResult{
		Settings:             saved,
		Warnings:             warnings,
		DisabledCarrierCodes: disabledCarriers,
	}, nil
}

// AdminListCarriers returns all platform carrier configs with token_configured flag and DB fallback rates (UC-A12).
// Encrypted or plaintext tokens are NEVER returned.
func (s *ShippingService) AdminListCarriers(ctx context.Context) ([]CarrierConfigView, error) {
	cfgs, err := s.repo.ListCarrierConfigs(ctx)
	if err != nil {
		return nil, err
	}
	allRates, err := s.repo.ListFallbackRates(ctx, "")
	if err != nil {
		return nil, err
	}

	cfgByCode := make(map[string]store.CarrierConfig, len(cfgs))
	for _, c := range cfgs {
		cfgByCode[strings.ToLower(c.CarrierCode)] = c
	}

	ratesByCarrier := make(map[string][]carrier.FallbackRate)
	for _, r := range allRates {
		code := strings.ToLower(r.CarrierCode)
		ratesByCarrier[code] = append(ratesByCarrier[code], carrier.FallbackRate{
			Region:             r.Region,
			BaseFeeVND:         r.BaseFeeVND,
			BaseWeightGrams:    r.BaseWeightGrams,
			ExtraFeeVNDPer500g: r.ExtraFeeVNDPer500g,
		})
	}

	codes := s.aggregator.ListCodes()
	out := make([]CarrierConfigView, 0, len(codes))
	for _, code := range codes {
		provider, _ := s.aggregator.Get(code)
		c, hasRow := cfgByCode[code]
		view := CarrierConfigView{
			CarrierCode:     code,
			Name:            provider.Name(),
			Enabled:         true,
			TokenConfigured: false,
			FallbackRates:   mergeWithDefaultRates(ratesByCarrier[code]),
		}
		if hasRow {
			if c.Name != "" {
				view.Name = c.Name
			}
			view.Enabled = c.Enabled
			view.TokenConfigured = len(c.EncryptedToken) > 0
			view.UpdatedAt = c.UpdatedAt
		}
		out = append(out, view)
	}
	return out, nil
}

// AdminUpdateCarrier updates a carrier's enabled status, encrypted API token, and/or fallback rates (UC-A12).
// Enabling a carrier tests connectivity with the effective token first; invalid tokens prevent enabling.
func (s *ShippingService) AdminUpdateCarrier(ctx context.Context, in AdminUpdateCarrierInput) (*CarrierConfigView, error) {
	code := strings.ToLower(strings.TrimSpace(in.CarrierCode))
	if code == "" {
		return nil, fmt.Errorf("%w: carrier_code is required", ErrInvalidArgument)
	}
	provider, ok := s.aggregator.Get(code)
	if !ok {
		return nil, fmt.Errorf("%w: carrier %s", store.ErrNotFound, code)
	}

	validatedRates, err := validateFallbackRates(code, in.FallbackRates)
	if err != nil {
		return nil, err
	}

	existing, getErr := s.repo.GetCarrierConfig(ctx, code)
	if getErr != nil && !errors.Is(getErr, store.ErrNotFound) {
		return nil, getErr
	}

	newToken := strings.TrimSpace(in.APIToken)
	var encryptedToken []byte
	var effectiveToken string

	if newToken != "" {
		if s.tokenCipher == nil {
			return nil, fmt.Errorf("carrier token encryption key (SHIPPING_CONFIG_KEY) not configured")
		}
		enc, encErr := s.tokenCipher.Encrypt(newToken)
		if encErr != nil {
			return nil, fmt.Errorf("encrypt carrier token: %w", encErr)
		}
		encryptedToken = enc
		effectiveToken = newToken
	} else if existing != nil && len(existing.EncryptedToken) > 0 {
		encryptedToken = existing.EncryptedToken
		if s.tokenCipher == nil {
			return nil, fmt.Errorf("carrier token encryption key (SHIPPING_CONFIG_KEY) not configured")
		}
		plain, decErr := s.tokenCipher.Decrypt(existing.EncryptedToken)
		if decErr != nil {
			return nil, fmt.Errorf("decrypt stored carrier token for %s: %w", code, decErr)
		}
		effectiveToken = plain
	}

	// UC-A12: enabling a carrier requires passing adapter connection/token check first.
	if in.Enabled {
		if testErr := provider.TestConnection(ctx, effectiveToken); testErr != nil {
			if errors.Is(testErr, carrier.ErrInvalidCarrierToken) || carrier.IsNonRetryable(testErr) {
				return nil, fmt.Errorf("%w: cannot enable carrier %s with invalid token", ErrCarrierAuthFailed, code)
			}
			return nil, fmt.Errorf("%w: carrier %s connection check failed", ErrCarrierUnavailable, code)
		}
	}

	saved, err := s.repo.UpdateCarrierConfig(ctx, &store.CarrierConfig{
		CarrierCode:    code,
		Name:           provider.Name(),
		Enabled:        in.Enabled,
		EncryptedToken: encryptedToken,
	}, validatedRates)
	if err != nil {
		return nil, err
	}

	if newToken != "" {
		provider.SetToken(newToken)
	}
	s.invalidateConfigCache()

	rates, err := s.repo.ListFallbackRates(ctx, code)
	if err != nil {
		return nil, err
	}
	carrierRates := make([]carrier.FallbackRate, 0, len(rates))
	for _, r := range rates {
		carrierRates = append(carrierRates, carrier.FallbackRate{
			Region:             r.Region,
			BaseFeeVND:         r.BaseFeeVND,
			BaseWeightGrams:    r.BaseWeightGrams,
			ExtraFeeVNDPer500g: r.ExtraFeeVNDPer500g,
		})
	}
	return &CarrierConfigView{
		CarrierCode:     saved.CarrierCode,
		Name:            saved.Name,
		Enabled:         saved.Enabled,
		TokenConfigured: len(saved.EncryptedToken) > 0,
		FallbackRates:   mergeWithDefaultRates(carrierRates),
		UpdatedAt:       saved.UpdatedAt,
	}, nil
}

// AdminTestCarrier tests connectivity against the carrier adapter using the stored decrypted token (UC-A12).
func (s *ShippingService) AdminTestCarrier(ctx context.Context, carrierCode string) (bool, string, error) {
	code := strings.ToLower(strings.TrimSpace(carrierCode))
	if code == "" {
		return false, "", fmt.Errorf("%w: carrier_code is required", ErrInvalidArgument)
	}
	provider, ok := s.aggregator.Get(code)
	if !ok {
		return false, "", fmt.Errorf("%w: carrier %s", store.ErrNotFound, code)
	}

	var token string
	if cfg, err := s.repo.GetCarrierConfig(ctx, code); err == nil && cfg != nil && len(cfg.EncryptedToken) > 0 {
		if s.tokenCipher == nil {
			return false, "Chưa thiết lập khóa mã hóa cấu hình đơn vị vận chuyển.", nil
		}
		plain, decErr := s.tokenCipher.Decrypt(cfg.EncryptedToken)
		if decErr != nil {
			return false, "Không thể giải mã mã kết nối đã lưu.", nil
		}
		token = plain
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return false, "", err
	}

	if err := provider.TestConnection(ctx, token); err != nil {
		if errors.Is(err, carrier.ErrInvalidCarrierToken) {
			return false, "Mã kết nối không hợp lệ hoặc bị đơn vị vận chuyển từ chối.", nil
		}
		return false, "Không thể kết nối tới đơn vị vận chuyển. Vui lòng thử lại.", nil
	}
	return true, "Kết nối đơn vị vận chuyển thành công.", nil
}

// WebhookInput represents a normalized incoming carrier webhook payload.
type WebhookInput struct {
	EventID      string
	CarrierCode  string
	TrackingCode string
	OrderID      string
	RawStatus    string
	Description  string
	OccurredAt   time.Time
}

// HandleWebhook validates, maps status, deduplicates, rejects stale out-of-order updates,
// and atomically persists the status + Vietnamese description + outbox shipment.updated event (UC-SHIP04).
// Works for both active and platform-disabled carriers so in-flight shipments continue tracking (UC-A12).
func (s *ShippingService) HandleWebhook(ctx context.Context, in WebhookInput) (*store.Shipment, store.WebhookUpdateOutcome, error) {
	if strings.TrimSpace(in.EventID) == "" {
		return nil, "", fmt.Errorf("%w: event_id is required", ErrInvalidArgument)
	}
	carrierCode := strings.ToLower(strings.TrimSpace(in.CarrierCode))
	if carrierCode == "" {
		return nil, "", fmt.Errorf("%w: carrier is required", ErrInvalidArgument)
	}
	trackingCode := strings.TrimSpace(in.TrackingCode)
	orderID := strings.TrimSpace(in.OrderID)
	if trackingCode == "" && orderID == "" {
		return nil, "", fmt.Errorf("%w: tracking_code or order_id is required", ErrInvalidArgument)
	}

	internalStatus, ok := carrier.MapCarrierStatus(in.RawStatus)
	if !ok {
		return nil, "", fmt.Errorf("%w: %s", ErrUnknownStatus, in.RawStatus)
	}

	// Verify the webhook path carrier matches the shipment's carrier_code before applying (SHP-B6).
	// When tracking_code is omitted, only look up FORWARD shipment (never accidentally hit RETURN).
	var (
		existing *store.Shipment
		findErr  error
	)
	if trackingCode != "" {
		existing, findErr = s.repo.GetShipmentByTrackingCode(ctx, trackingCode)
	} else {
		existing, findErr = s.repo.GetShipmentByOrderID(ctx, orderID, store.DirectionForward)
	}
	if findErr != nil {
		return nil, "", findErr
	}
	if !strings.EqualFold(carrierCode, existing.CarrierCode) {
		return nil, "", fmt.Errorf("%w: webhook carrier %q does not match shipment carrier %q", store.ErrCarrierMismatch, carrierCode, existing.CarrierCode)
	}

	occurredAt := in.OccurredAt.UTC()
	if occurredAt.IsZero() {
		occurredAt = s.nowFn()
	}
	descVI := carrier.ResolveDescriptionVI(internalStatus, in.Description)
	exceptionKind := carrier.ExceptionKind(in.RawStatus)
	if exceptionKind != "" && descVI == carrier.StatusDescriptionVI(internalStatus) {
		descVI = carrier.ExceptionDescriptionVI(exceptionKind)
	}

	traceHeaders := map[string]string{}
	telemetry.InjectTraceHeaders(ctx, traceHeaders)
	traceparent := traceHeaders["traceparent"]
	traceID := telemetry.TraceIDFromContext(ctx)

	outboxEventID := uuid.NewString()
	params := store.WebhookUpdateParams{
		EventID:        in.EventID,
		CarrierCode:    carrierCode,
		TrackingCode:   trackingCode,
		OrderID:        orderID,
		InternalStatus: internalStatus,
		RawStatus:      strings.TrimSpace(in.RawStatus),
		Description:    descVI,
		OccurredAt:     occurredAt,
		OutboxEventID:  outboxEventID,
		OutboxSubject:  events.SubjectShipmentUpdated,
		Traceparent:    traceparent,
		TraceID:        traceID,
		BuildOutboxPayload: func(sh *store.Shipment) ([]byte, error) {
			dir := store.NormalizeDirection(sh.Direction)
			return json.Marshal(events.ShipmentUpdatedPayload{
				ShipmentID:      sh.ID,
				OrderID:         sh.OrderID,
				ShopID:          sh.ShopID,
				CarrierCode:     sh.CarrierCode,
				ServiceCode:     sh.ServiceCode,
				TrackingCode:    sh.TrackingCode,
				LabelURL:        sh.LabelURL,
				Status:          internalStatus,
				RawStatus:       strings.TrimSpace(in.RawStatus),
				Description:     descVI,
				OccurredAt:      occurredAt.Format(time.RFC3339),
				Direction:       dir,
				ReturnRequestID: sh.ReturnRequestID,
				RedeliveryCount: sh.RedeliveryCount,
				FailedAttempts:  sh.FailedAttempts,
				ExceptionKind:   exceptionKind,
			})
		},
	}

	updated, outcome, err := s.repo.ApplyWebhookEvent(ctx, params)
	if err != nil {
		return nil, "", err
	}
	if outcome == store.WebhookOutcomeApplied && s.outboxWake != nil {
		s.outboxWake.Wake()
	}
	return updated, outcome, nil
}

// HandleOrderCancelled handles an async order.cancelled NATS event idempotently for the active FORWARD shipment
// and cancels any pending/processing async shipment creation retry job (UC-SHIP07, E18, G4).
func (s *ShippingService) HandleOrderCancelled(ctx context.Context, eventID, orderID, reason string) error {
	// Cancel active shipment_create_jobs FIRST so any concurrent retry worker finishing a carrier call
	// observes status='cancelled' inside CompleteShipmentCreateJob and runs compensating CancelShipment.
	// If 0 jobs were cancelled, serialize under the order advisory lock against a concurrent
	// CreateShipment(enqueue_only=true) insert and re-cancel before checking shipments.
	cancelledJobs, err := s.repo.CancelActiveShipmentCreateJobs(ctx, orderID, store.DirectionForward, reason)
	if err != nil {
		return fmt.Errorf("cancel active shipment create jobs: %w", err)
	}
	if cancelledJobs == 0 {
		unlock, lockErr := s.repo.AcquireOrderDirectionLock(ctx, orderID, store.DirectionForward)
		if lockErr != nil {
			return fmt.Errorf("lock order cancel for %s: %w", orderID, lockErr)
		}
		defer unlock()
		if _, reCancelErr := s.repo.CancelActiveShipmentCreateJobs(ctx, orderID, store.DirectionForward, reason); reCancelErr != nil {
			return fmt.Errorf("recheck cancel active shipment create jobs: %w", reCancelErr)
		}
	}

	sh, err := s.repo.GetActiveShipmentByOrderID(ctx, orderID, store.DirectionForward)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			// Order cancelled before shipment creation or already cancelled synchronously.
			_, markErr := s.repo.MarkEventProcessed(ctx, eventID, events.SubjectOrderCancelled)
			return markErr
		}
		return err
	}

	if sh.Status != carrier.StatusCancelled && carrier.IsCancellableStatus(sh.Status) {
		_, _, _ = s.loadCachedConfigs(ctx)
		if provider, ok := s.aggregator.Get(sh.CarrierCode); ok {
			if cancelErr := provider.CancelShipment(ctx, sh.TrackingCode, reason); cancelErr != nil {
				return fmt.Errorf("carrier cancel shipment: %w", cancelErr)
			}
		}
		_, _, txErr := s.repo.CancelShipmentWithEvent(ctx, eventID, events.SubjectOrderCancelled, orderID, reason)
		return txErr
	}

	if !carrier.IsCancellableStatus(sh.Status) && sh.Status != carrier.StatusCancelled {
		s.logger.InfoContext(ctx, "shipment already past pickup on order.cancelled; skipping cancel",
			slog.String("order_id", orderID),
			slog.String("status", sh.Status),
		)
	}

	_, err = s.repo.MarkEventProcessed(ctx, eventID, events.SubjectOrderCancelled)
	return err
}

// PollActiveShipments polls active non-terminal shipments (FORWARD and RETURN) for live/sandbox or
// pollable carriers using oldest-polled-first lease claims, bounded worker concurrency, and per-shipment
// timeouts so slow carriers or timed-out ticks never starve remaining shipments (UC-SHIP04, M-17).
func (s *ShippingService) PollActiveShipments(ctx context.Context) error {
	_, _, _ = s.loadCachedConfigs(ctx)

	pollable := s.pollableCarrierCodes()
	if len(pollable) == 0 {
		return nil
	}

	s.pollMu.Lock()
	workers := s.pollWorkers
	perShipmentTimeout := s.pollShipmentTimeout
	lease := s.pollLease
	pollStart := s.nowFn().UTC()
	if !pollStart.After(s.lastPollStartedAt) {
		pollStart = s.lastPollStartedAt.Add(time.Microsecond)
	}
	s.lastPollStartedAt = pollStart
	s.pollMu.Unlock()

	if workers <= 0 {
		workers = defaultPollWorkers
	}
	if perShipmentTimeout <= 0 {
		perShipmentTimeout = defaultPollShipmentTimeout
	}
	if lease <= 0 {
		lease = defaultPollLease
	}
	staleBefore := pollStart.Add(-lease)

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		claimAt := s.nowFn().UTC()
		if claimAt.Before(pollStart) {
			claimAt = pollStart
		}
		batch, err := s.repo.ClaimActiveShipmentsForPoll(ctx, pollable, workers, staleBefore, claimAt)
		if err != nil {
			return err
		}
		if len(batch) == 0 {
			return nil
		}
		s.pollShipmentBatch(ctx, batch, workers, perShipmentTimeout)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if len(batch) < workers {
			return nil
		}
	}
}

func (s *ShippingService) pollableCarrierCodes() []string {
	codes := s.aggregator.ListCodes()
	pollable := make([]string, 0, len(codes))
	for _, code := range codes {
		provider, ok := s.aggregator.Get(code)
		if !ok {
			continue
		}
		shouldPoll := !provider.IsMock()
		if p, ok := provider.(interface{ CanPoll() bool }); ok {
			shouldPoll = p.CanPoll()
		}
		if shouldPoll {
			pollable = append(pollable, code)
		}
	}
	return pollable
}

func (s *ShippingService) pollShipmentBatch(ctx context.Context, batch []store.Shipment, maxWorkers int, perShipmentTimeout time.Duration) {
	if len(batch) == 0 {
		return
	}
	workerCount := maxWorkers
	if workerCount <= 0 {
		workerCount = defaultPollWorkers
	}
	if len(batch) < workerCount {
		workerCount = len(batch)
	}

	jobs := make(chan store.Shipment, len(batch))
	for _, sh := range batch {
		jobs <- sh
	}
	close(jobs)

	var wg sync.WaitGroup
	wg.Add(workerCount)
	for i := 0; i < workerCount; i++ {
		go func() {
			defer wg.Done()
			for sh := range jobs {
				if ctx.Err() != nil {
					return
				}
				s.pollSingleShipment(ctx, sh, perShipmentTimeout)
			}
		}()
	}
	wg.Wait()
}

func (s *ShippingService) pollSingleShipment(ctx context.Context, sh store.Shipment, perShipmentTimeout time.Duration) {
	provider, ok := s.aggregator.Get(sh.CarrierCode)
	if !ok {
		return
	}
	shouldPoll := !provider.IsMock()
	if p, ok := provider.(interface{ CanPoll() bool }); ok {
		shouldPoll = p.CanPoll()
	}
	if !shouldPoll {
		return
	}
	if sh.CarrierCode == carrier.CodeGHN && strings.HasPrefix(sh.TrackingCode, "GHN-") {
		return // made in mock mode: GHN does not know it, and asking about many of them uses up its rate limit
	}

	shipCtx, cancel := context.WithTimeout(ctx, perShipmentTimeout)
	defer cancel()
	if err := s.syncShipment(shipCtx, provider, sh, "", ""); err != nil {
		s.logger.WarnContext(shipCtx, "shipment status poll failed",
			slog.String("tracking_code", sh.TrackingCode),
			slog.String("carrier", sh.CarrierCode),
			slog.String("error", err.Error()),
		)
	}
}

// ghnCallbackGrace is how long a poll leaves a failure to the GHN callback, which also says why it happened.
const ghnCallbackGrace = 2 * time.Minute

// syncShipment records what changed since the carrier was last asked. A GHN callback passes the status it reports
// and the reason; the reason counts only while GHN still reports that status.
func (s *ShippingService) syncShipment(ctx context.Context, provider carrier.Carrier, sh store.Shipment, claimedRaw, reason string) error {
	st, err := provider.GetStatus(ctx, sh.TrackingCode)
	if err != nil {
		return fmt.Errorf("read carrier status: %w", err)
	}
	if st == nil || !st.Changed || st.Status == "" {
		if st != nil && st.RawStatus != "" {
			s.logger.WarnContext(ctx, "carrier reports a status this service does not know",
				slog.String("tracking_code", sh.TrackingCode),
				slog.String("raw_status", st.RawStatus),
			)
		}
		return nil
	}
	if at := timeOrNil(st.ExpectedDeliveryAt); at != nil && (sh.ExpectedDeliveryAt == nil || !at.Equal(*sh.ExpectedDeliveryAt)) {
		if err := s.repo.SetExpectedDelivery(ctx, sh.ID, *at); err != nil {
			return fmt.Errorf("save expected delivery date: %w", err)
		}
	}

	raw := cmp.Or(strings.TrimSpace(st.RawStatus), st.Status)
	if !strings.EqualFold(claimedRaw, raw) {
		reason = ""
	}
	if raw == "ready_to_pick" && reason != "" {
		raw = carrier.RawPickupFailed
	}
	exceptionKind := carrier.ExceptionKind(raw)
	if st.Status == sh.Status {
		switch {
		case exceptionKind != "":
			// The parcel had already failed and is now lost or damaged: record that once.
			evs, evErr := s.repo.ListShipmentEvents(ctx, sh.ID)
			if evErr != nil || ShipmentExceptionKind(&sh, evs) == exceptionKind {
				return evErr
			}
		case raw == carrier.RawWaitingToReturn:
			// GHN has stopped trying by itself, so from now on the buyer may ask for another attempt.
			evs, evErr := s.repo.ListShipmentEvents(ctx, sh.ID)
			if last, _ := latestFailedRawStatus(evs); evErr != nil || last != "delivery_fail" {
				return evErr
			}
		case reason != "" && (raw == carrier.RawPickupFailed || raw == "return_fail"):
			// Another failed attempt, after which the parcel waits in the same status for the next one.
		default:
			return nil
		}
	}
	occurredAt := st.OccurredAt.UTC()
	if occurredAt.IsZero() {
		occurredAt = s.nowFn()
	}
	if reason == "" && s.ghnCallbacks && sh.CarrierCode == carrier.CodeGHN &&
		(st.Status == carrier.StatusFailed || st.Status == carrier.StatusCancelled) &&
		s.nowFn().Sub(occurredAt) < ghnCallbackGrace {
		return nil
	}
	if st.Status == carrier.StatusCancelled {
		// Our own cancellation keeps this lock until the shipment is saved as cancelled. One that is still active
		// after that was cancelled by the carrier.
		unlock, lockErr := s.repo.AcquireOrderDirectionLock(ctx, sh.OrderID, sh.Direction)
		if lockErr != nil {
			return lockErr
		}
		defer unlock()
		fresh, getErr := s.repo.GetShipmentByID(ctx, sh.ID)
		if getErr != nil {
			return getErr
		}
		if fresh.Status == carrier.StatusCancelled {
			return nil
		}
	}

	// A poll and a callback that see the same change make the same ID, so it is recorded once.
	eventID := fmt.Sprintf("poll:%s:%s:%d", sh.TrackingCode, st.Status, occurredAt.Unix())
	if exceptionKind != "" {
		eventID += ":" + exceptionKind
	} else if raw == carrier.RawPickupFailed || raw == carrier.RawWaitingToReturn || raw == "return_fail" {
		eventID += ":" + raw
	}
	_, _, err = s.HandleWebhook(ctx, WebhookInput{
		EventID:      eventID,
		CarrierCode:  sh.CarrierCode,
		TrackingCode: sh.TrackingCode,
		OrderID:      sh.OrderID,
		RawStatus:    raw,
		Description:  syncDescription(raw, st, reason),
		OccurredAt:   occurredAt,
	})
	return err
}

// syncDescription is the timeline text of a status read from the carrier.
func syncDescription(raw string, st *carrier.TrackingStatus, reason string) string {
	text := st.Description
	switch {
	case raw == carrier.RawPickupFailed:
		text = "Lấy hàng chưa thành công"
	case raw == "return_fail":
		text = "Trả hàng về cửa hàng chưa thành công"
	case raw == carrier.RawWaitingToReturn:
		text = "Đơn vị vận chuyển đã ngừng giao, kiện hàng đang chờ hoàn về cửa hàng"
	case st.Status == carrier.StatusCancelled:
		text = "Đơn vị vận chuyển đã hủy vận đơn"
	case carrier.ExceptionKind(raw) != "":
		text = carrier.ExceptionDescriptionVI(carrier.ExceptionKind(raw))
	}
	if reason != "" {
		text += ": " + reason
	}
	return text
}

func (s *ShippingService) classifyCarrierCreateError(ctx context.Context, carrierCode string, err error) error {
	if errors.Is(err, carrier.ErrInvalidCarrierToken) {
		s.logger.ErrorContext(ctx, "carrier authentication or configuration error during shipment creation",
			slog.String("carrier", carrierCode),
			slog.String("error", err.Error()),
		)
		return fmt.Errorf("%w: Lỗi cấu hình kết nối đơn vị vận chuyển. Vui lòng liên hệ quản trị viên.", ErrCarrierUnavailable)
	}
	if errors.Is(err, carrier.ErrMissingGHNMapping) {
		s.logger.WarnContext(ctx, "ghn sandbox ward missing GHN mapping during shipment creation",
			slog.String("carrier", carrierCode),
			slog.String("error", err.Error()),
		)
		return fmt.Errorf("%w: Phường/xã này chưa hỗ trợ GHN. Vui lòng chọn đơn vị vận chuyển khác.", ErrCarrierRejected)
	}
	if carrier.IsNonRetryable(err) {
		s.logger.WarnContext(ctx, "carrier rejected shipment creation (non-retryable)",
			slog.String("carrier", carrierCode),
			slog.String("error", err.Error()),
		)
		return fmt.Errorf("%w: Đơn vị vận chuyển từ chối địa chỉ hoặc thông tin kiện hàng. Vui lòng kiểm tra lại địa chỉ giao/nhận.", ErrCarrierRejected)
	}
	s.logger.WarnContext(ctx, "carrier temporarily unavailable during shipment creation",
		slog.String("carrier", carrierCode),
		slog.String("error", err.Error()),
	)
	return fmt.Errorf("%w: Đơn vị vận chuyển tạm thời không phản hồi. Vui lòng thử lại sau.", ErrCarrierUnavailable)
}

func (s *ShippingService) defaultEnabledCarrier(ctx context.Context) (carrier.Carrier, error) {
	enabledList, _, err := s.platformEnabledCarriers(ctx)
	if err != nil {
		return nil, fmt.Errorf("load platform carrier configs: %w", err)
	}
	if len(enabledList) == 0 {
		return nil, fmt.Errorf("%w: no carriers enabled", ErrNoEnabledCarriers)
	}
	c, ok := s.aggregator.Get(enabledList[0])
	if !ok {
		return nil, fmt.Errorf("%w: no carriers enabled", ErrNoEnabledCarriers)
	}
	return c, nil
}

func (s *ShippingService) resolveDefaultWeight(ctx context.Context, shopID string) int32 {
	if shopID != "" {
		if st, err := s.repo.GetShopShippingSettings(ctx, shopID); err == nil && st != nil && st.DefaultWeightGrams > 0 {
			return st.DefaultWeightGrams
		}
	}
	return defaultWeightGrams
}

func (s *ShippingService) enrichGHNAddress(ctx context.Context, addr *carrier.Address) {
	if addr == nil {
		return
	}
	*addr = s.enrichAddress(ctx, *addr)
}

func (s *ShippingService) enrichAddress(ctx context.Context, addr carrier.Address) carrier.Address {
	if strings.TrimSpace(addr.WardCode) != "" {
		if w, err := s.repo.GetWard(ctx, addr.WardCode); err == nil && w != nil {
			if addr.WardName == "" {
				addr.WardName = w.Name
			}
			if addr.ProvinceCode == "" {
				addr.ProvinceCode = w.ProvinceCode
			}
			if !w.CODSupported {
				addr.CODUnsupported = true
			}
		}
		if fb := address.LookupLegacyFallback(addr.WardCode); fb.Found {
			if addr.ProvinceCode == "" {
				addr.ProvinceCode = fb.ProvinceCode
			}
			if addr.ProvinceName == "" {
				addr.ProvinceName = fb.ProvinceName
			}
			if addr.WardName == "" {
				addr.WardName = fb.WardName
			}
			if addr.LegacyProvince == "" {
				addr.LegacyProvince = fb.LegacyProvince
			}
			if addr.LegacyDistrict == "" {
				addr.LegacyDistrict = fb.LegacyDistrict
			}
			if addr.LegacyWard == "" {
				addr.LegacyWard = fb.LegacyWard
			}
		}
	}
	if addr.ProvinceName == "" && addr.ProvinceCode != "" {
		addr.ProvinceName = address.ProvinceName(addr.ProvinceCode)
	}
	return addr
}

func parseDirection(raw string) (string, error) {
	dir := store.NormalizeDirection(raw)
	if dir != store.DirectionForward && dir != store.DirectionReturn {
		return "", fmt.Errorf("%w: invalid shipment direction %q", ErrInvalidArgument, raw)
	}
	return dir, nil
}

func validateFallbackRates(carrierCode string, in []carrier.FallbackRate) ([]store.FallbackRate, error) {
	if len(in) == 0 {
		return nil, nil
	}
	seen := make(map[string]bool, len(in))
	out := make([]store.FallbackRate, 0, len(in))
	for _, r := range in {
		region := strings.ToUpper(strings.TrimSpace(r.Region))
		switch region {
		case carrier.RegionSameProvince, carrier.RegionSameRegion, carrier.RegionCrossRegion:
		default:
			return nil, fmt.Errorf("%w: invalid fallback rate region %q", ErrInvalidArgument, r.Region)
		}
		if seen[region] {
			return nil, fmt.Errorf("%w: duplicate fallback rate for region %s", ErrInvalidArgument, region)
		}
		seen[region] = true
		if r.BaseFeeVND < 0 || r.ExtraFeeVNDPer500g < 0 {
			return nil, fmt.Errorf("%w: fallback fees must be >= 0", ErrInvalidArgument)
		}
		if r.BaseWeightGrams <= 0 {
			return nil, fmt.Errorf("%w: base_weight_grams must be > 0", ErrInvalidArgument)
		}
		out = append(out, store.FallbackRate{
			CarrierCode:        carrierCode,
			Region:             region,
			BaseFeeVND:         r.BaseFeeVND,
			BaseWeightGrams:    r.BaseWeightGrams,
			ExtraFeeVNDPer500g: r.ExtraFeeVNDPer500g,
		})
	}
	return out, nil
}

func mergeWithDefaultRates(existing []carrier.FallbackRate) []carrier.FallbackRate {
	byRegion := make(map[string]carrier.FallbackRate, 3)
	for _, d := range carrier.DefaultFallbackRates() {
		byRegion[d.Region] = d
	}
	for _, r := range existing {
		byRegion[strings.ToUpper(strings.TrimSpace(r.Region))] = r
	}
	order := []string{carrier.RegionSameProvince, carrier.RegionSameRegion, carrier.RegionCrossRegion}
	out := make([]carrier.FallbackRate, 0, 3)
	for _, region := range order {
		if r, ok := byRegion[region]; ok {
			out = append(out, r)
		}
	}
	return out
}
