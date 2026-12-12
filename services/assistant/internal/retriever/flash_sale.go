package retriever

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/propagation"
)

const (
	defaultFlashSaleCacheTTL = 15 * time.Second
	maxFlashSaleFetchTimeout = 2 * time.Second
	maxFlashSaleBodyBytes    = 2 << 20
)

type gatewayFlashSaleItem struct {
	ID               string `json:"id"`
	FlashSaleID      string `json:"flash_sale_id"`
	ShopID           string `json:"shop_id"`
	SKUID            string `json:"sku_id"`
	FlashPriceVND    int64  `json:"flash_price_vnd"`
	OriginalPriceVND int64  `json:"original_price_vnd"`
	TotalSlots       int32  `json:"total_slots"`
	RemainingSlots   int32  `json:"remaining_slots"`
	Status           string `json:"status"`
}

type gatewayFlashSaleWindow struct {
	ID       string                 `json:"id"`
	Name     string                 `json:"name"`
	StartsAt string                 `json:"starts_at"`
	EndsAt   string                 `json:"ends_at"`
	Status   string                 `json:"status"`
	Items    []gatewayFlashSaleItem `json:"items"`
}

type cachedFlashSaleItem struct {
	shopID           string
	skuID            string
	flashPriceVND    int64
	originalPriceVND int64
	remainingSlots   int32
}

type cachedFlashSaleWindow struct {
	startsAt      time.Time
	endsAt        time.Time
	endsAtRFC3339 string
	items         []cachedFlashSaleItem
}

type flashSKUKey struct {
	shopID string
	skuID  string
}

type activeFlashOffer struct {
	flashPriceVND    int64
	originalPriceVND int64
	endsAt           time.Time
	endsAtRFC3339    string
}

func (r *ChainedRetriever) nowTime() time.Time {
	if r != nil && r.now != nil {
		return r.now()
	}
	return time.Now()
}

func hitsHaveAnySKU(hits []ProductHit) bool {
	for i := range hits {
		if len(hits[i].SKUs) > 0 {
			return true
		}
	}
	return false
}

// enrichHitsWithFlashSales best-effort overlays active approved Flash Sale pricing from
// Gateway GET /api/v1/flash-sales?include_upcoming=false onto matching own-shop in-stock SKUs.
// Existing regular price fields (price_vnd, min_price_vnd, max_price_vnd) are never overwritten.
func (r *ChainedRetriever) enrichHitsWithFlashSales(ctx context.Context, hits []ProductHit) []ProductHit {
	if r.gatewayURL == "" || len(hits) == 0 || !hitsHaveAnySKU(hits) {
		return hits
	}

	windows, err := r.loadActiveFlashSales(ctx)
	if err != nil {
		r.log.Warn("best-effort flash sale enrichment failed", slog.String("error", err.Error()))
		return hits
	}
	if len(windows) == 0 {
		return hits
	}

	now := r.nowTime()
	offers := buildActiveFlashOfferMap(windows, now)
	if len(offers) == 0 {
		return hits
	}

	for i := range hits {
		shopID := strings.TrimSpace(hits[i].ShopID)
		if shopID == "" || len(hits[i].SKUs) == 0 {
			continue
		}
		var (
			hasFlash       bool
			bestFlashPrice int64
			bestEndsAt     time.Time
			bestEndsAtStr  string
		)
		for j := range hits[i].SKUs {
			sk := &hits[i].SKUs[j]
			if sk.Inactive || sk.AvailableStock <= 0 {
				continue
			}
			skuID := strings.TrimSpace(sk.ID)
			if skuID == "" {
				continue
			}
			offer, ok := offers[flashSKUKey{shopID: shopID, skuID: skuID}]
			if !ok {
				continue
			}
			origPrice := sk.PriceVND
			if origPrice <= 0 {
				origPrice = offer.originalPriceVND
			}
			if origPrice <= 0 {
				origPrice = hits[i].MinPriceVND
			}
			if origPrice <= offer.flashPriceVND {
				continue
			}
			sk.FlashPriceVND = offer.flashPriceVND
			sk.OriginalPriceVND = origPrice
			if !hasFlash ||
				offer.flashPriceVND < bestFlashPrice ||
				(offer.flashPriceVND == bestFlashPrice && offer.endsAt.Before(bestEndsAt)) {
				hasFlash = true
				bestFlashPrice = offer.flashPriceVND
				bestEndsAt = offer.endsAt
				bestEndsAtStr = offer.endsAtRFC3339
			}
		}
		if hasFlash {
			hits[i].FlashSaleEndsAt = bestEndsAtStr
		}
	}
	return hits
}

func (r *ChainedRetriever) loadActiveFlashSales(ctx context.Context) ([]cachedFlashSaleWindow, error) {
	now := r.nowTime()
	if r.flashCacheTTL > 0 {
		r.flashCacheMu.RLock()
		if r.flashCacheHasData && now.Sub(r.flashCacheFetchedAt) < r.flashCacheTTL {
			cached := r.flashCacheWindows
			r.flashCacheMu.RUnlock()
			return cached, nil
		}
		r.flashCacheMu.RUnlock()
	}

	fetchTimeout := r.timeout
	if fetchTimeout <= 0 || fetchTimeout > maxFlashSaleFetchTimeout {
		fetchTimeout = maxFlashSaleFetchTimeout
	}
	windows, err := resilience.CallWithRetry(
		ctx,
		r.flashSaleCB,
		2,
		50*time.Millisecond,
		fetchTimeout,
		resilience.IsTransientHTTPError,
		func(attemptCtx context.Context) ([]cachedFlashSaleWindow, error) {
			return r.fetchActiveFlashSalesViaGatewayREST(attemptCtx)
		},
	)
	if err != nil {
		return nil, err
	}

	if r.flashCacheTTL > 0 {
		r.flashCacheMu.Lock()
		r.flashCacheWindows = windows
		r.flashCacheFetchedAt = r.nowTime()
		r.flashCacheHasData = true
		r.flashCacheMu.Unlock()
	}
	return windows, nil
}

func (r *ChainedRetriever) fetchActiveFlashSalesViaGatewayREST(ctx context.Context) ([]cachedFlashSaleWindow, error) {
	endpoint := r.gatewayURL + "/api/v1/flash-sales?include_upcoming=false"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	otel.GetTextMapPropagator().Inject(ctx, propagation.HeaderCarrier(req.Header))

	resp, err := r.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxFlashSaleBodyBytes))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, &resilience.HTTPStatusError{StatusCode: resp.StatusCode, Body: string(body)}
	}

	var payload struct {
		FlashSales []gatewayFlashSaleWindow `json:"flash_sales"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("decode gateway flash sales response: %w", err)
	}

	return parseFlashSaleWindows(payload.FlashSales), nil
}

func parseFlashSaleWindows(raw []gatewayFlashSaleWindow) []cachedFlashSaleWindow {
	if len(raw) == 0 {
		return nil
	}
	out := make([]cachedFlashSaleWindow, 0, len(raw))
	for _, w := range raw {
		st := strings.ToUpper(strings.TrimSpace(w.Status))
		if st == "ENDED" || st == "UPCOMING" {
			continue
		}
		endsAt, ok := parseRFC3339Time(w.EndsAt)
		if !ok {
			continue
		}
		var startsAt time.Time
		if rawStart := strings.TrimSpace(w.StartsAt); rawStart != "" {
			parsedStart, startOK := parseRFC3339Time(rawStart)
			if !startOK {
				continue
			}
			startsAt = parsedStart
		}
		items := make([]cachedFlashSaleItem, 0, len(w.Items))
		for _, it := range w.Items {
			itStatus := strings.ToUpper(strings.TrimSpace(it.Status))
			if itStatus != "" && itStatus != "APPROVED" {
				continue
			}
			shopID := strings.TrimSpace(it.ShopID)
			skuID := strings.TrimSpace(it.SKUID)
			if shopID == "" || skuID == "" || it.FlashPriceVND <= 0 || it.RemainingSlots <= 0 {
				continue
			}
			items = append(items, cachedFlashSaleItem{
				shopID:           shopID,
				skuID:            skuID,
				flashPriceVND:    it.FlashPriceVND,
				originalPriceVND: it.OriginalPriceVND,
				remainingSlots:   it.RemainingSlots,
			})
		}
		if len(items) == 0 {
			continue
		}
		out = append(out, cachedFlashSaleWindow{
			startsAt:      startsAt,
			endsAt:        endsAt,
			endsAtRFC3339: endsAt.UTC().Format(time.RFC3339),
			items:         items,
		})
	}
	return out
}

func buildActiveFlashOfferMap(windows []cachedFlashSaleWindow, now time.Time) map[flashSKUKey]activeFlashOffer {
	offers := make(map[flashSKUKey]activeFlashOffer)
	for _, w := range windows {
		if !w.startsAt.IsZero() && now.Before(w.startsAt) {
			continue
		}
		if !w.endsAt.After(now) {
			continue
		}
		for _, it := range w.items {
			key := flashSKUKey{shopID: it.shopID, skuID: it.skuID}
			cand := activeFlashOffer{
				flashPriceVND:    it.flashPriceVND,
				originalPriceVND: it.originalPriceVND,
				endsAt:           w.endsAt,
				endsAtRFC3339:    w.endsAtRFC3339,
			}
			if prev, exists := offers[key]; !exists ||
				cand.flashPriceVND < prev.flashPriceVND ||
				(cand.flashPriceVND == prev.flashPriceVND && cand.endsAt.Before(prev.endsAt)) {
				offers[key] = cand
			}
		}
	}
	return offers
}

func parseRFC3339Time(raw string) (time.Time, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}, false
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t, true
	}
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t, true
	}
	return time.Time{}, false
}
