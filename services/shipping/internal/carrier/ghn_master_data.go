package carrier

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/address"
	"github.com/sony/gobreaker/v2"
)

const defaultGHNMasterDataTTL = 6 * time.Hour

type ghnProvinceItem struct {
	ProvinceID    int      `json:"ProvinceID"`
	ProvinceName  string   `json:"ProvinceName"`
	NameExtension []string `json:"NameExtension"`
}

type ghnProvinceListResponse struct {
	Code    int               `json:"code"`
	Message string            `json:"message"`
	Data    []ghnProvinceItem `json:"data"`
}

type ghnDistrictItem struct {
	DistrictID    int      `json:"DistrictID"`
	ProvinceID    int      `json:"ProvinceID"`
	DistrictName  string   `json:"DistrictName"`
	NameExtension []string `json:"NameExtension"`
}

type ghnDistrictListResponse struct {
	Code    int               `json:"code"`
	Message string            `json:"message"`
	Data    []ghnDistrictItem `json:"data"`
}

type ghnWardItem struct {
	WardCode      string   `json:"WardCode"`
	DistrictID    int      `json:"DistrictID"`
	WardName      string   `json:"WardName"`
	NameExtension []string `json:"NameExtension"`
}

type ghnWardListResponse struct {
	Code    int           `json:"code"`
	Message string        `json:"message"`
	Data    []ghnWardItem `json:"data"`
}

type ghnCachedDistricts struct {
	items     []ghnDistrictItem
	expiresAt time.Time
}

type ghnCachedWards struct {
	items     []ghnWardItem
	expiresAt time.Time
}

type ghnCachedMapping struct {
	districtID int
	wardCode   string
	expiresAt  time.Time
}

type ghnMasterDataCache struct {
	mu                 sync.RWMutex
	ttl                time.Duration
	nowFn              func() time.Time
	provinces          []ghnProvinceItem
	provincesExpiresAt time.Time
	districts          map[int]ghnCachedDistricts
	wards              map[int]ghnCachedWards
	resolved           map[string]ghnCachedMapping
}

func newGHNMasterDataCache(ttl time.Duration) *ghnMasterDataCache {
	if ttl <= 0 {
		ttl = defaultGHNMasterDataTTL
	}
	return &ghnMasterDataCache{
		ttl:       ttl,
		nowFn:     time.Now,
		districts: make(map[int]ghnCachedDistricts),
		wards:     make(map[int]ghnCachedWards),
		resolved:  make(map[string]ghnCachedMapping),
	}
}

func (c *ghnMasterDataCache) clear() {
	c.mu.Lock()
	c.provinces = nil
	c.provincesExpiresAt = time.Time{}
	c.districts = make(map[int]ghnCachedDistricts)
	c.wards = make(map[int]ghnCachedWards)
	c.resolved = make(map[string]ghnCachedMapping)
	c.mu.Unlock()
}

func (c *ghnMasterDataCache) getProvinces() ([]ghnProvinceItem, bool) {
	now := c.nowFn()
	c.mu.RLock()
	defer c.mu.RUnlock()
	if len(c.provinces) == 0 || !now.Before(c.provincesExpiresAt) {
		return nil, false
	}
	return c.provinces, true
}

func (c *ghnMasterDataCache) setProvinces(items []ghnProvinceItem) {
	exp := c.nowFn().Add(c.ttl)
	cp := append([]ghnProvinceItem(nil), items...)
	c.mu.Lock()
	c.provinces = cp
	c.provincesExpiresAt = exp
	c.mu.Unlock()
}

func (c *ghnMasterDataCache) getDistricts(provinceID int) ([]ghnDistrictItem, bool) {
	now := c.nowFn()
	c.mu.RLock()
	defer c.mu.RUnlock()
	entry, ok := c.districts[provinceID]
	if !ok || !now.Before(entry.expiresAt) {
		return nil, false
	}
	return entry.items, true
}

func (c *ghnMasterDataCache) setDistricts(provinceID int, items []ghnDistrictItem) {
	exp := c.nowFn().Add(c.ttl)
	cp := append([]ghnDistrictItem(nil), items...)
	c.mu.Lock()
	c.districts[provinceID] = ghnCachedDistricts{items: cp, expiresAt: exp}
	c.mu.Unlock()
}

func (c *ghnMasterDataCache) getWards(districtID int) ([]ghnWardItem, bool) {
	now := c.nowFn()
	c.mu.RLock()
	defer c.mu.RUnlock()
	entry, ok := c.wards[districtID]
	if !ok || !now.Before(entry.expiresAt) {
		return nil, false
	}
	return entry.items, true
}

func (c *ghnMasterDataCache) setWards(districtID int, items []ghnWardItem) {
	exp := c.nowFn().Add(c.ttl)
	cp := append([]ghnWardItem(nil), items...)
	c.mu.Lock()
	c.wards[districtID] = ghnCachedWards{items: cp, expiresAt: exp}
	c.mu.Unlock()
}

func (c *ghnMasterDataCache) getResolved(key string) (int, string, bool) {
	now := c.nowFn()
	c.mu.RLock()
	defer c.mu.RUnlock()
	entry, ok := c.resolved[key]
	if !ok || !now.Before(entry.expiresAt) {
		return 0, "", false
	}
	return entry.districtID, entry.wardCode, true
}

func (c *ghnMasterDataCache) setResolved(key string, districtID int, wardCode string) {
	exp := c.nowFn().Add(c.ttl)
	c.mu.Lock()
	c.resolved[key] = ghnCachedMapping{
		districtID: districtID,
		wardCode:   wardCode,
		expiresAt:  exp,
	}
	c.mu.Unlock()
}

type ghnLocationQuery struct {
	ProvinceCode   string
	ProvinceName   string
	WardCode       string
	WardName       string
	LegacyProvince string
	LegacyDistrict string
	LegacyWard     string
}

func normalizeMasterDataResilience(cfg *ResilienceConfig) ResilienceConfig {
	res := DefaultResilienceConfig(slog.Default())
	if cfg == nil {
		return res
	}
	if cfg.AttemptTimeout > 0 {
		res.AttemptTimeout = cfg.AttemptTimeout
	}
	if cfg.MaxAttempts > 0 {
		res.MaxAttempts = cfg.MaxAttempts
	}
	if cfg.BaseBackoff > 0 {
		res.BaseBackoff = cfg.BaseBackoff
	}
	if cfg.MaxBackoff > 0 {
		res.MaxBackoff = cfg.MaxBackoff
	}
	if cfg.CBMaxFailures > 0 {
		res.CBMaxFailures = cfg.CBMaxFailures
	}
	if cfg.CBOpenTimeout > 0 {
		res.CBOpenTimeout = cfg.CBOpenTimeout
	}
	if cfg.CBHalfOpenLimit > 0 {
		res.CBHalfOpenLimit = cfg.CBHalfOpenLimit
	}
	if cfg.Logger != nil {
		res.Logger = cfg.Logger
	}
	return res
}

func newGHNMasterDataBreaker(cfg ResilienceConfig) *gobreaker.CircuitBreaker[any] {
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return gobreaker.NewCircuitBreaker[any](gobreaker.Settings{
		Name:        "carrier-ghn-master-data",
		MaxRequests: cfg.CBHalfOpenLimit,
		Interval:    60 * time.Second,
		Timeout:     cfg.CBOpenTimeout,
		ReadyToTrip: func(counts gobreaker.Counts) bool {
			return counts.ConsecutiveFailures >= cfg.CBMaxFailures
		},
		IsSuccessful: func(err error) bool {
			return err == nil || IsNonRetryable(err)
		},
		OnStateChange: func(name string, from, to gobreaker.State) {
			logger.Warn("ghn master-data circuit breaker state changed",
				slog.String("breaker", name),
				slog.String("from", from.String()),
				slog.String("to", to.String()),
			)
		},
	})
}

// ResolveGHNMapping returns the GHN (districtID, wardCode) for addr, checking explicit fields,
// embedded overrides, and (in sandbox mode with token and legacy address fields) GHN Master Data (UC-SHIP01).
func (g *GHNAdapter) ResolveGHNMapping(ctx context.Context, addr Address) (int, string, error) {
	distID := addr.GHNDistrictID
	wardCode := strings.TrimSpace(addr.GHNWardCode)
	if (distID <= 0 || wardCode == "") && strings.TrimSpace(addr.WardCode) != "" {
		if w, ok := address.WardByCode(addr.WardCode); ok {
			if distID <= 0 {
				distID = w.GHNDistrictID
			}
			if wardCode == "" {
				wardCode = strings.TrimSpace(w.GHNWardCode)
			}
		}
	}
	if distID > 0 && wardCode != "" {
		return distID, wardCode, nil
	}
	return g.resolveMasterDataLocation(ctx, ghnLocationQuery{
		ProvinceCode:   addr.ProvinceCode,
		ProvinceName:   addr.ProvinceName,
		WardCode:       addr.WardCode,
		WardName:       addr.WardName,
		LegacyProvince: addr.LegacyProvince,
		LegacyDistrict: addr.LegacyDistrict,
		LegacyWard:     addr.LegacyWard,
	}, true)
}

func (g *GHNAdapter) resolveMasterDataLocation(ctx context.Context, loc ghnLocationQuery, requireWard bool) (int, string, error) {
	wardCodeKey := strings.TrimSpace(loc.WardCode)
	missingErr := func() error {
		return &NonRetryableError{Err: fmt.Errorf("%w (ward_code=%s)", ErrMissingGHNMapping, wardCodeKey)}
	}

	if g.mode != ModeSandbox || strings.TrimSpace(g.baseURL) == "" || strings.TrimSpace(g.getToken()) == "" {
		return 0, "", missingErr()
	}
	if isGHNUnsupportedOffshoreWard(wardCodeKey) || extremeOffshoreWardCodes[wardCodeKey] {
		return 0, "", missingErr()
	}

	legacyProv := strings.TrimSpace(loc.LegacyProvince)
	legacyDist := strings.TrimSpace(loc.LegacyDistrict)
	if legacyProv == "" && legacyDist == "" {
		return 0, "", missingErr()
	}

	fb := address.LookupLegacyFallback(wardCodeKey)
	if legacyProv == "" && fb.Found {
		legacyProv = strings.TrimSpace(fb.LegacyProvince)
	}
	if legacyDist == "" && fb.Found {
		legacyDist = strings.TrimSpace(fb.LegacyDistrict)
	}
	provName := strings.TrimSpace(loc.ProvinceName)
	if provName == "" && fb.Found {
		provName = strings.TrimSpace(fb.ProvinceName)
	}
	if provName == "" && strings.TrimSpace(loc.ProvinceCode) != "" {
		provName = address.ProvinceName(loc.ProvinceCode)
	}

	wardCandidates := collectWardCandidates(loc.LegacyWard, fb.LegacyWard, loc.WardName, fb.WardName)
	cacheKey := strings.Join([]string{
		wardCodeKey,
		address.NormalizeProvinceName(legacyProv),
		address.NormalizeDistrictName(legacyDist),
		strings.Join(wardCandidates, ","),
	}, "|")

	if cachedDist, cachedWard, ok := g.mdCache.getResolved(cacheKey); ok {
		if cachedDist > 0 && (!requireWard || cachedWard != "") {
			return cachedDist, cachedWard, nil
		}
	}

	ghnProvID, err := g.resolveGHNProvinceID(ctx, loc.ProvinceCode, legacyProv, provName)
	if err != nil {
		return 0, "", err
	}
	if ghnProvID <= 0 {
		return 0, "", missingErr()
	}

	districts, err := g.fetchGHNDistricts(ctx, ghnProvID)
	if err != nil {
		return 0, "", err
	}
	districtID := matchGHNDistrict(districts, legacyDist)
	if districtID <= 0 {
		return 0, "", missingErr()
	}

	if !requireWard && len(wardCandidates) == 0 {
		g.mdCache.setResolved(cacheKey, districtID, "")
		return districtID, "", nil
	}

	wards, err := g.fetchGHNWards(ctx, districtID)
	if err != nil {
		return 0, "", err
	}
	ghnWardCode := matchGHNWard(wards, wardCandidates)
	if ghnWardCode == "" {
		if !requireWard {
			g.mdCache.setResolved(cacheKey, districtID, "")
			return districtID, "", nil
		}
		return 0, "", missingErr()
	}

	g.mdCache.setResolved(cacheKey, districtID, ghnWardCode)
	return districtID, ghnWardCode, nil
}

func (g *GHNAdapter) resolveGHNProvinceID(ctx context.Context, provinceCode, legacyProv, provName string) (int, error) {
	provinces, err := g.fetchGHNProvinces(ctx)
	if err != nil {
		return 0, err
	}
	if id := matchGHNProvince(provinces, legacyProv); id > 0 {
		return id, nil
	}
	if id := matchGHNProvince(provinces, provName); id > 0 {
		return id, nil
	}
	if p, ok := address.ProvinceByCode(provinceCode); ok && p.GHNProvinceID > 0 {
		if legacyProv == "" || address.NormalizeProvinceName(legacyProv) == address.NormalizeProvinceName(p.Name) {
			return p.GHNProvinceID, nil
		}
	}
	return 0, nil
}

func (g *GHNAdapter) fetchGHNProvinces(ctx context.Context) ([]ghnProvinceItem, error) {
	if items, ok := g.mdCache.getProvinces(); ok {
		return items, nil
	}
	var resp ghnProvinceListResponse
	if err := g.doMasterDataJSON(ctx, "/master-data/province", &resp, func() (int, string) {
		return resp.Code, resp.Message
	}); err != nil {
		return nil, err
	}
	g.mdCache.setProvinces(resp.Data)
	return resp.Data, nil
}

func (g *GHNAdapter) fetchGHNDistricts(ctx context.Context, provinceID int) ([]ghnDistrictItem, error) {
	if items, ok := g.mdCache.getDistricts(provinceID); ok {
		return items, nil
	}
	path := "/master-data/district?province_id=" + url.QueryEscape(strconv.Itoa(provinceID))
	var resp ghnDistrictListResponse
	if err := g.doMasterDataJSON(ctx, path, &resp, func() (int, string) {
		return resp.Code, resp.Message
	}); err != nil {
		return nil, err
	}
	g.mdCache.setDistricts(provinceID, resp.Data)
	return resp.Data, nil
}

func (g *GHNAdapter) fetchGHNWards(ctx context.Context, districtID int) ([]ghnWardItem, error) {
	if items, ok := g.mdCache.getWards(districtID); ok {
		return items, nil
	}
	path := "/master-data/ward?district_id=" + url.QueryEscape(strconv.Itoa(districtID))
	var resp ghnWardListResponse
	if err := g.doMasterDataJSON(ctx, path, &resp, func() (int, string) {
		return resp.Code, resp.Message
	}); err != nil {
		return nil, err
	}
	g.mdCache.setWards(districtID, resp.Data)
	return resp.Data, nil
}

func (g *GHNAdapter) doMasterDataJSON(ctx context.Context, path string, dst any, checkCode func() (int, string)) error {
	var lastErr error
	maxAttempts := g.mdResCfg.MaxAttempts
	if maxAttempts <= 0 {
		maxAttempts = 1
	}

	for attempt := 0; attempt < maxAttempts; attempt++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		_, err := g.mdCB.Execute(func() (any, error) {
			attemptCtx, cancel := context.WithTimeout(ctx, g.mdResCfg.AttemptTimeout)
			defer cancel()
			if reqErr := g.doJSON(attemptCtx, http.MethodGet, path, nil, dst); reqErr != nil {
				return nil, reqErr
			}
			if checkCode != nil {
				if code, msg := checkCode(); code != 200 {
					return nil, classifyGHNAPIError("master-data", code, msg)
				}
			}
			return nil, nil
		})
		if err == nil {
			return nil
		}
		lastErr = err

		if errors.Is(err, gobreaker.ErrOpenState) || errors.Is(err, gobreaker.ErrTooManyRequests) {
			return fmt.Errorf("carrier ghn master-data rejected by circuit breaker: %w", err)
		}
		if IsNonRetryable(err) || ctx.Err() != nil {
			return err
		}

		if attempt+1 < maxAttempts {
			delay := g.masterDataBackoff(attempt)
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
		}
	}
	return fmt.Errorf("ghn master-data %s failed after %d attempts: %w", path, maxAttempts, lastErr)
}

func (g *GHNAdapter) masterDataBackoff(attempt int) time.Duration {
	delay := g.mdResCfg.BaseBackoff
	if delay <= 0 {
		delay = 50 * time.Millisecond
	}
	maxDelay := g.mdResCfg.MaxBackoff
	if maxDelay <= 0 {
		maxDelay = 2 * time.Second
	}
	for i := 0; i < attempt; i++ {
		delay *= 2
		if delay >= maxDelay {
			delay = maxDelay
			break
		}
	}
	half := delay / 2
	if half <= 0 {
		return delay
	}
	return half + time.Duration(rand.Int64N(int64(half)+1))
}

func collectWardCandidates(raws ...string) []string {
	out := make([]string, 0, len(raws))
	seen := make(map[string]struct{}, len(raws))
	for _, r := range raws {
		trimmed := strings.TrimSpace(r)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func matchGHNProvince(items []ghnProvinceItem, rawName string) int {
	want := address.NormalizeProvinceName(rawName)
	if want == "" {
		return 0
	}
	for _, p := range items {
		if address.NormalizeProvinceName(p.ProvinceName) == want {
			return p.ProvinceID
		}
		for _, ext := range p.NameExtension {
			if address.NormalizeProvinceName(ext) == want {
				return p.ProvinceID
			}
		}
	}
	return 0
}

func matchGHNDistrict(items []ghnDistrictItem, rawName string) int {
	wantNorm := address.NormalizeDistrictName(rawName)
	if wantNorm == "" {
		return 0
	}
	wantFull := address.StripDiacritics(rawName)
	var fallbackID int
	for _, d := range items {
		if address.StripDiacritics(d.DistrictName) == wantFull {
			return d.DistrictID
		}
		for _, ext := range d.NameExtension {
			if address.StripDiacritics(ext) == wantFull {
				return d.DistrictID
			}
		}
		if fallbackID == 0 {
			if address.NormalizeDistrictName(d.DistrictName) == wantNorm {
				fallbackID = d.DistrictID
				continue
			}
			for _, ext := range d.NameExtension {
				if address.NormalizeDistrictName(ext) == wantNorm {
					fallbackID = d.DistrictID
					break
				}
			}
		}
	}
	return fallbackID
}

func matchGHNWard(items []ghnWardItem, candidates []string) string {
	for _, cand := range candidates {
		wantNorm := address.NormalizeWardName(cand)
		if wantNorm == "" {
			continue
		}
		wantFull := address.StripDiacritics(cand)
		var fallbackCode string
		for _, w := range items {
			code := strings.TrimSpace(w.WardCode)
			if code == "" {
				continue
			}
			if address.StripDiacritics(w.WardName) == wantFull {
				return code
			}
			for _, ext := range w.NameExtension {
				if address.StripDiacritics(ext) == wantFull {
					return code
				}
			}
			if fallbackCode == "" {
				if address.NormalizeWardName(w.WardName) == wantNorm {
					fallbackCode = code
					continue
				}
				for _, ext := range w.NameExtension {
					if address.NormalizeWardName(ext) == wantNorm {
						fallbackCode = code
						break
					}
				}
			}
		}
		if fallbackCode != "" {
			return fallbackCode
		}
	}
	return ""
}
