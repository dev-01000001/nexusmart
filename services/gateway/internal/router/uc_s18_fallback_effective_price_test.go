package router

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUC_S18_SearchFallbackAndZeroEffectivePriceUsesMinPriceVND(t *testing.T) {
	authMgr, err := authtest.NewManager("uc-s18-search-fallback-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}

	searchMock := &b1SearchClient{
		searchErr:  status.Error(codes.Unavailable, "meilisearch down"),
		suggestErr: status.Error(codes.Unavailable, "meilisearch down"),
	}
	prodMock := &b1ProductFallbackClient{
		customItems: []*productv1.Product{
			{
				Id:          "prod-s18-fb-1",
				ShopId:      "shop-1",
				CategoryId:  "cat-1",
				Name:        "Áo thun cotton",
				Slug:        "ao-thun-cotton",
				Status:      productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				MinPriceVnd: 179000,
				MaxPriceVnd: 219000,
				Skus: []*productv1.SKU{
					{Id: "sku-1", PriceVnd: 179000, Stock: 10, AvailableStock: 10, IsActive: true},
				},
			},
		},
	}

	h := New(Dependencies{
		ServiceName: "gateway-s18-fallback",
		Clients: &clients.Clients{
			Search:  searchMock,
			Product: prodMock,
			Timeout: 5 * time.Second,
		},
		AuthManager:           authMgr,
		SearchFallbackTimeout: 1500 * time.Millisecond,
		Logger:                logger.New("s18-fallback", logger.WithWriter(io.Discard)),
	})

	// 1. Search product_fallback (SearchService Unavailable): effective_price_vnd == min_price_vnd, original_price_vnd == 0.
	recSearch := httptest.NewRecorder()
	h.ServeHTTP(recSearch, httptest.NewRequest(http.MethodGet, "/api/v1/search?q=ao", nil))
	if recSearch.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/search fallback: want 200, got %d (%s)", recSearch.Code, recSearch.Body.String())
	}
	var searchBody struct {
		DegradedMode string                `json:"degraded_mode"`
		Items        []searchProductHitDTO `json:"items"`
	}
	if err := json.Unmarshal(recSearch.Body.Bytes(), &searchBody); err != nil {
		t.Fatalf("unmarshal search fallback response: %v", err)
	}
	if searchBody.DegradedMode != "product_fallback" || len(searchBody.Items) != 1 {
		t.Fatalf("expected degraded_mode=product_fallback with 1 item, got %+v", searchBody)
	}
	for _, it := range searchBody.Items {
		if it.EffectivePriceVND != it.MinPriceVND || it.EffectivePriceVND != 179000 {
			t.Fatalf("search fallback item %s: effective_price_vnd=%d, want min_price_vnd=%d",
				it.ID, it.EffectivePriceVND, it.MinPriceVND)
		}
		if it.OriginalPriceVND != 0 {
			t.Fatalf("search fallback item %s: original_price_vnd=%d, want 0", it.ID, it.OriginalPriceVND)
		}
	}

	// 2. Suggest product fallback also shares mapProductToSearchHit: effective_price_vnd == min_price_vnd, original_price_vnd == 0.
	recSug := httptest.NewRecorder()
	h.ServeHTTP(recSug, httptest.NewRequest(http.MethodGet, "/api/v1/search/suggest?q=ao", nil))
	if recSug.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/search/suggest fallback: want 200, got %d (%s)", recSug.Code, recSug.Body.String())
	}
	var sugBody struct {
		Products []searchProductHitDTO `json:"products"`
	}
	if err := json.Unmarshal(recSug.Body.Bytes(), &sugBody); err != nil {
		t.Fatalf("unmarshal suggest fallback response: %v", err)
	}
	if len(sugBody.Products) != 1 {
		t.Fatalf("expected 1 suggest fallback product, got %+v", sugBody.Products)
	}
	for _, it := range sugBody.Products {
		if it.EffectivePriceVND != it.MinPriceVND || it.EffectivePriceVND != 179000 {
			t.Fatalf("suggest fallback product %s: effective_price_vnd=%d, want min_price_vnd=%d",
				it.ID, it.EffectivePriceVND, it.MinPriceVND)
		}
		if it.OriginalPriceVND != 0 {
			t.Fatalf("suggest fallback product %s: original_price_vnd=%d, want 0", it.ID, it.OriginalPriceVND)
		}
	}

	// 3. Normal SearchService hit with EffectivePriceVnd=0 and MinPriceVnd=150000 also falls back to min_price_vnd in mapSearchProductHit.
	searchMock.mu.Lock()
	searchMock.searchErr = nil
	searchMock.mu.Unlock()

	recLive := httptest.NewRecorder()
	h.ServeHTTP(recLive, httptest.NewRequest(http.MethodGet, "/api/v1/search?q=ao", nil))
	if recLive.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/search live: want 200, got %d (%s)", recLive.Code, recLive.Body.String())
	}
	var liveBody struct {
		Items []searchProductHitDTO `json:"items"`
	}
	if err := json.Unmarshal(recLive.Body.Bytes(), &liveBody); err != nil {
		t.Fatalf("unmarshal live search response: %v", err)
	}
	if len(liveBody.Items) != 1 || liveBody.Items[0].EffectivePriceVND != 150000 || liveBody.Items[0].OriginalPriceVND != 0 {
		t.Fatalf("live search item with unset effective_price_vnd must default to min_price_vnd=150000 (orig=0), got %+v", liveBody.Items)
	}
}
