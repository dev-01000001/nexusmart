package retriever_test

import (
	"context"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	searchv1 "github.com/nexusmart/core/gen/go/nexusmart/search/v1"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"google.golang.org/grpc"
)

func TestQABuyer12_SearchGRPCEnrichesSlugAndSKUsFromProductService(t *testing.T) {
	t.Parallel()

	const (
		shopID     = "shop-gom-men-lam"
		prodID     = "prod-am-chen-1"
		skuUUIDS   = "641e6ea6-25f9-4e3d-a445-589413332388"
		skuUUIDL   = "752f7fb7-36fa-4e3d-a445-589413332399"
		foreignSKU = "863a8ac8-47ab-4e3d-a445-589413332300"
	)

	fakeSearch := &fakeSearchServer{
		hits: []*searchv1.SearchProductHit{
			{
				Id:           prodID,
				ShopId:       shopID,
				ShopName:     "Gốm Men Lam Bát Tràng",
				Name:         "Bộ ấm chén gốm mộc pha trà xanh",
				Slug:         "bo-am-chen-gom-moc-pha-tra-xanh",
				MinPriceVnd:  520000,
				MaxPriceVnd:  680000,
				InStock:      true,
				SkuIds:       []string{skuUUIDS, skuUUIDL, foreignSKU},
				DefaultSkuId: skuUUIDS,
			},
		},
	}
	fakeProduct := &fakeProductServer{
		skus: []*productv1.SKU{
			{
				Id:             skuUUIDS,
				ProductId:      prodID,
				ShopId:         shopID,
				ProductName:    "Bộ ấm chén gốm mộc pha trà xanh",
				SkuCode:        "GML-AC01-S",
				Name:           "Size S / Men mộc",
				PriceVnd:       520000,
				AvailableStock: 10,
				IsActive:       true,
				Attributes:     map[string]string{"size": "S"},
			},
			{
				Id:             skuUUIDL,
				ProductId:      prodID,
				ShopId:         shopID,
				ProductName:    "Bộ ấm chén gốm mộc pha trà xanh",
				SkuCode:        "GML-AC01-L",
				Name:           "Size L / Men mộc",
				PriceVnd:       680000,
				AvailableStock: 0,
				IsActive:       true,
				Attributes:     map[string]string{"size": "L"},
			},
			{
				Id:             foreignSKU,
				ProductId:      "prod-foreign",
				ShopId:         "shop-other",
				ProductName:    "Cross shop SKU",
				SkuCode:        "OTHER-01",
				PriceVnd:       100000,
				AvailableStock: 5,
				IsActive:       true,
			},
		},
	}

	searchAddr := startTestGRPC(t, func(s *grpc.Server) {
		searchv1.RegisterSearchServiceServer(s, fakeSearch)
	})
	productAddr := startTestGRPC(t, func(s *grpc.Server) {
		productv1.RegisterProductServiceServer(s, fakeProduct)
	})

	ret, err := retriever.NewChainedRetriever(retriever.ChainedConfig{
		SearchGRPCAddr:  searchAddr,
		ProductGRPCAddr: productAddr,
		ServiceName:     "assistant-test",
		Timeout:         2 * time.Second,
		Guardrail:       stubGuardrail{},
	})
	if err != nil {
		t.Fatalf("NewChainedRetriever: %v", err)
	}
	defer func() { _ = ret.Close() }()

	hits, total, err := ret.Search(context.Background(), retriever.SearchQuery{
		Query:    "bo am chen gom moc",
		ShopID:   shopID,
		Page:     1,
		PageSize: 6,
	})
	if err != nil {
		t.Fatalf("Search error: %v", err)
	}
	if len(hits) != 1 || total != 1 {
		t.Fatalf("expected 1 hit, got len=%d total=%d", len(hits), total)
	}

	h := hits[0]
	if h.Slug != "bo-am-chen-gom-moc-pha-tra-xanh" {
		t.Errorf("expected Slug preserved from SearchProductHit, got %q", h.Slug)
	}
	if h.DefaultSKUID != skuUUIDS {
		t.Errorf("expected DefaultSKUID=%q, got %q", skuUUIDS, h.DefaultSKUID)
	}
	if len(h.SKUs) != 2 {
		t.Fatalf("expected 2 own-shop enriched SKUs (foreign SKU dropped), got %d: %+v", len(h.SKUs), h.SKUs)
	}
	if h.SKUs[0].ID != skuUUIDS || h.SKUs[0].SKUCode != "GML-AC01-S" || h.SKUs[0].AvailableStock != 10 {
		t.Errorf("unexpected first SKU: %+v", h.SKUs[0])
	}
	if h.SKUs[1].ID != skuUUIDL || h.SKUs[1].SKUCode != "GML-AC01-L" || h.SKUs[1].AvailableStock != 0 {
		t.Errorf("unexpected second SKU: %+v", h.SKUs[1])
	}

	skuInfo, err := ret.GetSKU(context.Background(), skuUUIDS)
	if err != nil {
		t.Fatalf("GetSKU: %v", err)
	}
	if skuInfo.SKUCode != "GML-AC01-S" {
		t.Errorf("expected SKUInfo.SKUCode=GML-AC01-S, got %q", skuInfo.SKUCode)
	}
}
