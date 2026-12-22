package carrier

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/address"
	"github.com/sony/gobreaker/v2"
	"golang.org/x/text/unicode/norm"
)

const defaultGHNMasterDataTTL = 6 * time.Hour

// ghnUnit is a province or ward of GHN's 2-level address catalogue (after 01/07/2025).
type ghnUnit struct {
	ID   int    `json:"_id"`
	Name string `json:"name"`
}

type ghnUnitListResponse struct {
	Code    int       `json:"code"`
	Message string    `json:"message"`
	Data    []ghnUnit `json:"data"`
}

// ghnWard identifies a ward the way GHN expects it: fee requests take the ID, orders take GHN's own names.
type ghnWard struct {
	ID           int
	Name         string
	ProvinceName string
}

// fullAddress is "street, ward, province".
func (w ghnWard) fullAddress(street string) string {
	full := w.Name + ", " + w.ProvinceName
	if street = strings.TrimSpace(street); street != "" {
		full = street + ", " + full
	}
	return full
}

type ghnCachedUnits struct {
	items     []ghnUnit
	expiresAt time.Time
}

// ghnMasterDataCache holds the unit lists by request path.
type ghnMasterDataCache struct {
	mu    sync.RWMutex
	ttl   time.Duration
	nowFn func() time.Time
	units map[string]ghnCachedUnits
}

func newGHNMasterDataCache(ttl time.Duration) *ghnMasterDataCache {
	if ttl <= 0 {
		ttl = defaultGHNMasterDataTTL
	}
	return &ghnMasterDataCache{ttl: ttl, nowFn: time.Now, units: make(map[string]ghnCachedUnits)}
}

func (c *ghnMasterDataCache) clear() {
	c.mu.Lock()
	c.units = make(map[string]ghnCachedUnits)
	c.mu.Unlock()
}

func (c *ghnMasterDataCache) get(path string) ([]ghnUnit, bool) {
	now := c.nowFn()
	c.mu.RLock()
	defer c.mu.RUnlock()
	entry, ok := c.units[path]
	if !ok || !now.Before(entry.expiresAt) {
		return nil, false
	}
	return entry.items, true
}

func (c *ghnMasterDataCache) set(path string, items []ghnUnit) {
	exp := c.nowFn().Add(c.ttl)
	c.mu.Lock()
	c.units[path] = ghnCachedUnits{items: items, expiresAt: exp}
	c.mu.Unlock()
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

// GHNWardChecker reports whether GHN serves a ward. Callers must assert to this named type.
type GHNWardChecker interface {
	CheckGHNWard(ctx context.Context, wardCode string) error
}

var (
	_ GHNWardChecker = (*GHNAdapter)(nil)
	_ GHNWardChecker = (*ResilientCarrier)(nil)
)

// CheckGHNWard returns ErrMissingGHNMapping when GHN has no such ward, or a retryable error when GHN is down.
func (g *GHNAdapter) CheckGHNWard(ctx context.Context, wardCode string) error {
	_, err := g.resolveWard(ctx, wardCode)
	return err
}

// resolveWard finds the GHN ward for a national ward code by name inside its province (UC-SHIP01).
// IDs are read at runtime because GHN calls them internal and staging and production are separate.
func (g *GHNAdapter) resolveWard(ctx context.Context, wardCode string) (ghnWard, error) {
	wardCode = strings.TrimSpace(wardCode)
	missing := &NonRetryableError{Err: fmt.Errorf("%w (ward_code=%s)", ErrMissingGHNMapping, wardCode)}

	ward, ok := address.WardByCode(wardCode)
	if !ok || g.mode != ModeSandbox || g.baseURL == "" || g.getToken() == "" ||
		isGHNUnsupportedOffshoreWard(wardCode) || extremeOffshoreWardCodes[wardCode] {
		return ghnWard{}, missing
	}

	provinces, err := g.fetchGHNUnits(ctx, "/v3/master-data/province/all?offset=0&limit=200")
	if err != nil {
		return ghnWard{}, err
	}
	province, ok := matchGHNUnit(provinces, address.ProvinceName(ward.ProvinceCode), address.NormalizeProvinceName)
	if !ok {
		return ghnWard{}, missing
	}
	wards, err := g.fetchGHNUnits(ctx, fmt.Sprintf("/v3/master-data/ward/all-by-province-id?province_id=%d&offset=0&limit=200", province.ID))
	if err != nil {
		return ghnWard{}, err
	}
	name := ward.Name
	if spelling, ok := ghnWardSpellings[wardCode]; ok {
		name = spelling
	}
	unit, ok := matchGHNUnit(wards, name, address.StripDiacritics, address.NormalizeWardName)
	if !ok {
		return ghnWard{}, missing
	}
	return ghnWard{ID: unit.ID, Name: unit.Name, ProvinceName: province.Name}, nil
}

// ghnWardSpellings lists wards GHN spells differently from the national catalogue.
var ghnWardSpellings = map[string]string{
	"04603": "Xã Tà Si Láng",
	"24100": "Xã Ia HDreh",
	"29857": "Xã Lục Sỹ Thành",
}

func (g *GHNAdapter) fetchGHNUnits(ctx context.Context, path string) ([]ghnUnit, error) {
	if items, ok := g.mdCache.get(path); ok {
		return items, nil
	}
	var resp ghnUnitListResponse
	if err := g.doMasterDataJSON(ctx, path, &resp, func() (int, string) {
		return resp.Code, resp.Message
	}); err != nil {
		return nil, err
	}
	// GHN answers 200 with null data for an unknown province.
	if len(resp.Data) == 0 {
		return nil, fmt.Errorf("ghn master-data %s returned no data", path)
	}
	g.mdCache.set(path, resp.Data)
	return resp.Data, nil
}

// matchGHNUnit compares names exactly, then with each looser normalization, and accepts only a single hit.
func matchGHNUnit(items []ghnUnit, name string, looser ...func(string) string) (ghnUnit, bool) {
	// The national catalogue writes H’Leo, GHN writes H'Leo.
	plain := func(s string) string { return strings.ReplaceAll(strings.TrimSpace(s), "’", "'") }
	exact := func(s string) string { return strings.ToLower(norm.NFC.String(s)) }
	for _, normalize := range append([]func(string) string{exact}, looser...) {
		want := normalize(plain(name))
		var hit ghnUnit
		hits := 0
		for _, it := range items {
			if normalize(plain(it.Name)) == want {
				hit = it
				hits++
			}
		}
		if hits > 0 {
			return hit, hits == 1 && want != ""
		}
	}
	return ghnUnit{}, false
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
