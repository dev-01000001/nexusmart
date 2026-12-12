package retriever_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	searchv1 "github.com/nexusmart/core/gen/go/nexusmart/search/v1"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"google.golang.org/grpc"
)

func TestChainedRetrieverFlashSaleEnrichment_OneSaleAndOneRegularSKU(t *testing.T) {
	t.Parallel()

	const (
		shopID     = "shop-bach-dang"
		prodID     = "prod-fs-1"
		skuSale    = "sku-fs-sale"
		skuRegular = "sku-fs-regular"
		skuOOS     = "sku-fs-oos"
	)

	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	var currentNow atomic.Int64
	currentNow.Store(now.UnixNano())
	clockFn := func() time.Time { return time.Unix(0, currentNow.Load()).UTC() }

	fakeSearch := &fakeSearchServer{
		hits: []*searchv1.SearchProductHit{
			{
				Id:           prodID,
				ShopId:       shopID,
				ShopName:     "Xưởng Dệt Bạch Đằng",
				Name:         "Áo thun Cotton Compact",
				Slug:         "ao-thun-cotton-compact",
				MinPriceVnd:  199000,
				MaxPriceVnd:  229000,
				InStock:      true,
				SkuIds:       []string{skuSale, skuRegular, skuOOS},
				DefaultSkuId: skuSale,
			},
		},
	}
	fakeProduct := &fakeProductServer{
		skus: []*productv1.SKU{
			{
				Id:             skuSale,
				ProductId:      prodID,
				ShopId:         shopID,
				ProductName:    "Áo thun Cotton Compact",
				SkuCode:        "BD-AT-DEN-M",
				Name:           "Đen / M",
				PriceVnd:       199000,
				AvailableStock: 10,
				IsActive:       true,
			},
			{
				Id:             skuRegular,
				ProductId:      prodID,
				ShopId:         shopID,
				ProductName:    "Áo thun Cotton Compact",
				SkuCode:        "BD-AT-TRANG-L",
				Name:           "Trắng / L",
				PriceVnd:       229000,
				AvailableStock: 8,
				IsActive:       true,
			},
			{
				Id:             skuOOS,
				ProductId:      prodID,
				ShopId:         shopID,
				ProductName:    "Áo thun Cotton Compact",
				SkuCode:        "BD-AT-XAM-XL",
				Name:           "Xám / XL",
				PriceVnd:       229000,
				AvailableStock: 0,
				IsActive:       true,
			},
		},
	}

	var flashReqCount atomic.Int32
	var gotIncludeUpcoming atomic.Value
	var gotAuthHeader atomic.Value
	gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/flash-sales" {
			http.NotFound(w, r)
			return
		}
		flashReqCount.Add(1)
		gotIncludeUpcoming.Store(r.URL.Query().Get("include_upcoming"))
		gotAuthHeader.Store(r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"flash_sales": []map[string]any{
				{
					"id":        "fs-active",
					"name":      "Flash Sale 12.12",
					"starts_at": "2026-12-12T00:00:00Z",
					"ends_at":   "2026-12-12T16:59:59Z",
					"status":    "ACTIVE",
					"items": []map[string]any{
						{
							"id":                 "fsi-1",
							"flash_sale_id":      "fs-active",
							"shop_id":            shopID,
							"sku_id":             skuSale,
							"flash_price_vnd":    149000,
							"original_price_vnd": 199000,
							"total_slots":        50,
							"remaining_slots":    28,
							"status":             "APPROVED",
						},
						{
							// Pending item for skuRegular must NOT apply.
							"id":                 "fsi-pending",
							"flash_sale_id":      "fs-active",
							"shop_id":            shopID,
							"sku_id":             skuRegular,
							"flash_price_vnd":    159000,
							"original_price_vnd": 229000,
							"total_slots":        20,
							"remaining_slots":    20,
							"status":             "PENDING",
						},
						{
							// Foreign shop item targeting skuRegular must NOT apply (fail-closed tenant isolation).
							"id":                 "fsi-foreign",
							"flash_sale_id":      "fs-active",
							"shop_id":            "shop-other",
							"sku_id":             skuRegular,
							"flash_price_vnd":    139000,
							"original_price_vnd": 229000,
							"total_slots":        20,
							"remaining_slots":    20,
							"status":             "APPROVED",
						},
						{
							// Out-of-stock SKU must NOT receive Flash Sale price.
							"id":                 "fsi-oos",
							"flash_sale_id":      "fs-active",
							"shop_id":            shopID,
							"sku_id":             skuOOS,
							"flash_price_vnd":    159000,
							"original_price_vnd": 229000,
							"total_slots":        20,
							"remaining_slots":    5,
							"status":             "APPROVED",
						},
					},
				},
				{
					// Upcoming window must NOT apply.
					"id":        "fs-upcoming",
					"name":      "Flash Sale Future",
					"starts_at": "2026-12-12T18:00:00Z",
					"ends_at":   "2026-12-12T23:59:59Z",
					"status":    "ACTIVE",
					"items": []map[string]any{
						{
							"id":                 "fsi-up",
							"flash_sale_id":      "fs-upcoming",
							"shop_id":            shopID,
							"sku_id":             skuRegular,
							"flash_price_vnd":    129000,
							"original_price_vnd": 229000,
							"total_slots":        10,
							"remaining_slots":    10,
							"status":             "APPROVED",
						},
					},
				},
				{
					// Ended window must NOT apply.
					"id":        "fs-ended",
					"name":      "Flash Sale Old",
					"starts_at": "2026-12-11T00:00:00Z",
					"ends_at":   "2026-12-11T23:59:59Z",
					"status":    "ENDED",
					"items": []map[string]any{
						{
							"id":                 "fsi-old",
							"flash_sale_id":      "fs-ended",
							"shop_id":            shopID,
							"sku_id":             skuRegular,
							"flash_price_vnd":    119000,
							"original_price_vnd": 229000,
							"total_slots":        10,
							"remaining_slots":    10,
							"status":             "APPROVED",
						},
					},
				},
			},
		})
	}))
	defer gw.Close()

	searchAddr := startTestGRPC(t, func(s *grpc.Server) {
		searchv1.RegisterSearchServiceServer(s, fakeSearch)
	})
	productAddr := startTestGRPC(t, func(s *grpc.Server) {
		productv1.RegisterProductServiceServer(s, fakeProduct)
	})

	ret, err := retriever.NewChainedRetriever(retriever.ChainedConfig{
		SearchGRPCAddr:    searchAddr,
		ProductGRPCAddr:   productAddr,
		GatewayURL:        gw.URL,
		ServiceName:       "assistant-test",
		Timeout:           2 * time.Second,
		FlashSaleCacheTTL: 30 * time.Second,
		Now:               clockFn,
		Guardrail:         stubGuardrail{},
	})
	if err != nil {
		t.Fatalf("NewChainedRetriever: %v", err)
	}
	defer func() { _ = ret.Close() }()

	hits, total, err := ret.Search(context.Background(), retriever.SearchQuery{
		Query:  "ao thun",
		ShopID: shopID,
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(hits) != 1 || total != 1 {
		t.Fatalf("expected 1 hit, got len=%d total=%d", len(hits), total)
	}
	if got := gotIncludeUpcoming.Load(); got != "false" {
		t.Errorf("expected include_upcoming=false, got %v", got)
	}
	if got := gotAuthHeader.Load(); got != "" {
		t.Errorf("expected no Authorization header on public flash-sales call, got %v", got)
	}

	h := hits[0]
	if h.MinPriceVND != 199000 || h.MaxPriceVND != 229000 {
		t.Errorf("regular min/max prices must remain unchanged, got min=%d max=%d", h.MinPriceVND, h.MaxPriceVND)
	}
	if h.FlashSaleEndsAt != "2026-12-12T16:59:59Z" {
		t.Errorf("expected FlashSaleEndsAt=2026-12-12T16:59:59Z, got %q", h.FlashSaleEndsAt)
	}
	if len(h.SKUs) != 3 {
		t.Fatalf("expected 3 SKUs, got %d", len(h.SKUs))
	}

	byID := make(map[string]retriever.SKUHit, len(h.SKUs))
	for _, sk := range h.SKUs {
		byID[sk.ID] = sk
	}

	sale := byID[skuSale]
	if sale.PriceVND != 199000 {
		t.Errorf("sale SKU PriceVND must stay 199000, got %d", sale.PriceVND)
	}
	if sale.FlashPriceVND != 149000 || sale.OriginalPriceVND != 199000 {
		t.Errorf("expected sale SKU flash=149000 orig=199000, got flash=%d orig=%d", sale.FlashPriceVND, sale.OriginalPriceVND)
	}

	reg := byID[skuRegular]
	if reg.PriceVND != 229000 || reg.FlashPriceVND != 0 || reg.OriginalPriceVND != 0 {
		t.Errorf("regular SKU must have no flash price, got %+v", reg)
	}

	oos := byID[skuOOS]
	if oos.FlashPriceVND != 0 || oos.OriginalPriceVND != 0 {
		t.Errorf("out-of-stock SKU must not receive flash price, got %+v", oos)
	}

	// Second Search within cache TTL reuses cached flash sales without extra HTTP request.
	if _, _, err := ret.Search(context.Background(), retriever.SearchQuery{Query: "ao thun", ShopID: shopID}); err != nil {
		t.Fatalf("second Search: %v", err)
	}
	if got := flashReqCount.Load(); got != 1 {
		t.Errorf("expected 1 cached flash-sales request, got %d", got)
	}

	// Advancing clock past ends_at stops applying expired flash sale immediately.
	currentNow.Store(time.Date(2026, 12, 12, 17, 0, 1, 0, time.UTC).UnixNano())
	hitsAfterEnd, _, err := ret.Search(context.Background(), retriever.SearchQuery{Query: "ao thun", ShopID: shopID})
	if err != nil {
		t.Fatalf("Search after end: %v", err)
	}
	if hitsAfterEnd[0].FlashSaleEndsAt != "" || hitsAfterEnd[0].SKUs[0].FlashPriceVND != 0 {
		t.Errorf("expired flash sale must not apply after ends_at, got %+v", hitsAfterEnd[0])
	}
}

func TestChainedRetrieverFlashSaleEnrichment_BestEffortOnGatewayError(t *testing.T) {
	t.Parallel()

	fakeSearch := &fakeSearchServer{
		hits: []*searchv1.SearchProductHit{
			{
				Id:          "prod-1",
				ShopId:      "shop-a",
				Name:        "Áo sơ mi",
				MinPriceVnd: 250000,
				MaxPriceVnd: 250000,
				InStock:     true,
				SkuIds:      []string{"sku-1"},
			},
		},
	}
	fakeProduct := &fakeProductServer{
		skus: []*productv1.SKU{
			{Id: "sku-1", ProductId: "prod-1", ShopId: "shop-a", Name: "Trắng / M", PriceVnd: 250000, AvailableStock: 5, IsActive: true},
		},
	}

	failingGW := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer failingGW.Close()

	searchAddr := startTestGRPC(t, func(s *grpc.Server) {
		searchv1.RegisterSearchServiceServer(s, fakeSearch)
	})
	productAddr := startTestGRPC(t, func(s *grpc.Server) {
		productv1.RegisterProductServiceServer(s, fakeProduct)
	})

	ret, err := retriever.NewChainedRetriever(retriever.ChainedConfig{
		SearchGRPCAddr:  searchAddr,
		ProductGRPCAddr: productAddr,
		GatewayURL:      failingGW.URL,
		Timeout:         time.Second,
		Guardrail:       stubGuardrail{},
	})
	if err != nil {
		t.Fatalf("NewChainedRetriever: %v", err)
	}
	defer func() { _ = ret.Close() }()

	hits, _, err := ret.Search(context.Background(), retriever.SearchQuery{Query: "ao so mi", ShopID: "shop-a"})
	if err != nil {
		t.Fatalf("Search must succeed gracefully when flash-sales endpoint returns 503: %v", err)
	}
	if len(hits) != 1 || len(hits[0].SKUs) != 1 || hits[0].SKUs[0].PriceVND != 250000 || hits[0].SKUs[0].FlashPriceVND != 0 {
		t.Fatalf("expected regular SKU preserved on flash-sales 503, got %+v", hits)
	}
}
