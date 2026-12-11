package service

import (
	"context"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	searchv1 "github.com/nexusmart/core/gen/go/nexusmart/search/v1"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/embedder"
	"github.com/nexusmart/core/services/search/internal/indexer"
	"github.com/nexusmart/core/services/search/internal/meili"
	"github.com/nexusmart/core/services/search/internal/store"
)

type s18MemMeili struct {
	mu   sync.RWMutex
	docs map[string]meili.ProductDoc
}

func (m *s18MemMeili) EnsureConfigured(context.Context) error { return nil }
func (m *s18MemMeili) StartReconnectLoop(context.Context)     {}
func (m *s18MemMeili) IsConfigured() bool                     { return true }
func (m *s18MemMeili) Search(context.Context, meili.SearchQuery) (*meili.SearchResult, error) {
	return &meili.SearchResult{}, nil
}
func (m *s18MemMeili) UpsertProducts(_ context.Context, docs []meili.ProductDoc, _ bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, d := range docs {
		if d.SortPriceVND <= 0 {
			d.SortPriceVND = meili.DisplayPriceVND(d.MinPriceVND, d.EffectivePriceVND)
		}
		m.docs[d.ID] = d
	}
	return nil
}
func (m *s18MemMeili) DeleteProduct(_ context.Context, productID string, _ bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.docs, productID)
	return nil
}
func (m *s18MemMeili) DeleteProducts(_ context.Context, productIDs []string, _ bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, id := range productIDs {
		delete(m.docs, id)
	}
	return nil
}

func TestSearchProducts_AndHybridSearch_ReturnsEffectiveAndOriginalPrices(t *testing.T) {
	meiliStub := &unitMeiliEngine{
		docs: []meili.ProductDoc{
			{
				ID:                "p-sale",
				ShopID:            "shop-1",
				Name:              "Áo sơ mi linen",
				NameFolded:        "ao so mi linen",
				Slug:              "ao-so-mi-linen",
				MinPriceVND:       200000,
				MaxPriceVND:       200000,
				EffectivePriceVND: 149000,
				OriginalPriceVND:  200000,
				SortPriceVND:      149000,
				Status:            "APPROVED",
				InStock:           true,
			},
			{
				ID:          "p-regular",
				ShopID:      "shop-1",
				Name:        "Áo sơ mi cotton",
				NameFolded:  "ao so mi cotton",
				Slug:        "ao-so-mi-cotton",
				MinPriceVND: 160000,
				MaxPriceVND: 160000,
				Status:      "APPROVED",
				InStock:     true,
			},
		},
	}
	stStub := &stubSearchBackend{
		vectorHits: []store.VectorHit{
			{
				ProductID:         "p-vec-sale",
				ShopID:            "shop-1",
				Name:              "Quần tây công sở",
				Slug:              "quan-tay-cong-so",
				MinPriceVND:       300000,
				MaxPriceVND:       300000,
				EffectivePriceVND: 210000,
				OriginalPriceVND:  300000,
				Status:            "APPROVED",
				InStock:           true,
				Similarity:        0.92,
			},
		},
	}
	emb, err := embedder.New(embedder.Config{Mode: embedder.ModeMock, Dim: 16})
	if err != nil {
		t.Fatalf("embedder.New: %v", err)
	}
	svc := newWithBackends(stStub, &stubTrendingBackend{}, meiliStub, emb, nil, Options{
		RRFK:                60,
		MeiliTimeout:        time.Second,
		VectorTimeout:       time.Second,
		VectorMinSimilarity: 0.25,
	})

	resp, err := svc.SearchProducts(context.Background(), &searchv1.SearchProductsRequest{
		Q:      "áo sơ mi",
		ShopId: "shop-1",
		SortBy: "price_asc",
	})
	if err != nil {
		t.Fatalf("SearchProducts: %v", err)
	}
	if len(resp.Items) != 2 {
		t.Fatalf("expected 2 search hits, got %d", len(resp.Items))
	}
	if resp.Items[0].EffectivePriceVnd != 149000 || resp.Items[0].OriginalPriceVnd != 200000 {
		t.Fatalf("expected discounted prices 149000/200000 on first hit, got %d/%d",
			resp.Items[0].EffectivePriceVnd, resp.Items[0].OriginalPriceVnd)
	}
	if resp.Items[1].EffectivePriceVnd != 0 || resp.Items[1].OriginalPriceVnd != 0 {
		t.Fatalf("expected 0/0 discount prices on regular hit, got %d/%d",
			resp.Items[1].EffectivePriceVnd, resp.Items[1].OriginalPriceVnd)
	}

	authCtx := authClaimsCtx("buyer-s18", "BUYER", "")
	hyb, err := svc.HybridSearch(authCtx, &searchv1.HybridSearchRequest{
		Query:  "quần tây công sở",
		ShopId: "shop-1",
		Limit:  5,
	})
	if err != nil {
		t.Fatalf("HybridSearch: %v", err)
	}
	foundVec := false
	for _, hit := range hyb.Hits {
		if hit.Id == "p-vec-sale" {
			foundVec = true
			if hit.EffectivePriceVnd != 210000 || hit.OriginalPriceVnd != 300000 {
				t.Fatalf("vector hit missing discount prices: got %d/%d", hit.EffectivePriceVnd, hit.OriginalPriceVnd)
			}
		}
	}
	if !foundVec {
		t.Fatalf("expected p-vec-sale in HybridSearch hits, got %+v", hyb.Hits)
	}
}

func TestPG_S18_ShopDiscountChanged_IndexingFilterSortAndIdempotency(t *testing.T) {
	dbURL := strings.TrimSpace(os.Getenv("TEST_SEARCH_DB_URL"))
	if dbURL == "" {
		t.Skip("TEST_SEARCH_DB_URL not set; skipping real Postgres S18 search test")
	}

	ctx := context.Background()
	pool, err := store.OpenPool(ctx, dbURL)
	if err != nil {
		t.Fatalf("OpenPool: %v", err)
	}
	defer pool.Close()

	st := store.New(pool)
	mockMeili := &s18MemMeili{docs: make(map[string]meili.ProductDoc)}
	emb, err := embedder.New(embedder.Config{Mode: embedder.ModeMock, Dim: 1536})
	if err != nil {
		t.Fatalf("embedder.New: %v", err)
	}
	idx := indexer.New(ctx, st, mockMeili, emb, nil, nil, nil, nil)
	defer idx.Stop()

	suffix := time.Now().UTC().Format("20060102150405.000000000")
	shopID := "shop-s18-" + suffix
	catID := "cat-s18-" + suffix
	pSale := "prod-s18-sale-" + suffix
	pReg := "prod-s18-reg-" + suffix

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM product_embeddings WHERE product_id IN ($1, $2)`, pSale, pReg)
		_, _ = pool.Exec(context.Background(), `DELETE FROM search_shops WHERE shop_id = $1`, shopID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM search_categories WHERE category_id = $1`, catID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM processed_events WHERE event_id LIKE $1`, "ev-s18-"+suffix+"%")
	})

	_ = st.Queries().UpsertShopMetadata(ctx, db.UpsertShopMetadataParams{
		ShopID: shopID, Name: "Shop S18", NameFolded: "shop s18", Slug: "shop-s18", Status: "ACTIVE",
	})
	_ = st.Queries().UpsertCategory(ctx, db.UpsertCategoryParams{
		CategoryID: catID, Name: "Áo S18", NameFolded: "ao s18", Slug: "ao-s18", SourceUpdatedAt: time.Now().UTC(),
	})

	t0 := time.Now().UTC().Truncate(time.Second)
	if err := idx.HandleProductUpserted(ctx, "ev-s18-"+suffix+"-u1", indexer.ProductUpsertInput{
		ProductID: pSale, ShopID: shopID, CategoryID: catID, Name: "Áo khoác gió S18", Slug: "ao-khoac-gio-s18-" + suffix,
		MinPriceVND: 200000, MaxPriceVND: 200000, Status: "APPROVED", TotalStock: 10, SKUCount: 1, UpdatedAt: t0,
	}); err != nil {
		t.Fatalf("HandleProductUpserted pSale: %v", err)
	}
	if err := idx.HandleProductUpserted(ctx, "ev-s18-"+suffix+"-u2", indexer.ProductUpsertInput{
		ProductID: pReg, ShopID: shopID, CategoryID: catID, Name: "Áo khoác nỉ S18", Slug: "ao-khoac-ni-s18-" + suffix,
		MinPriceVND: 160000, MaxPriceVND: 160000, Status: "APPROVED", TotalStock: 10, SKUCount: 1, UpdatedAt: t0,
	}); err != nil {
		t.Fatalf("HandleProductUpserted pReg: %v", err)
	}

	// 1. Activate shop discount: pSale 200k -> 149k.
	if err := idx.HandleShopDiscountChanged(ctx, "ev-s18-"+suffix+"-sd1", indexer.ShopDiscountChangedInput{
		ProgramID:  "prog-s18-" + suffix,
		ShopID:     shopID,
		Action:     "ACTIVATED",
		Version:    1,
		OccurredAt: t0.Add(time.Minute),
		Products: []indexer.ShopDiscountProductInput{
			{ProductID: pSale, EffectivePriceVND: 149000, OriginalPriceVND: 200000},
		},
	}); err != nil {
		t.Fatalf("HandleShopDiscountChanged ACTIVATED: %v", err)
	}

	mockMeili.mu.RLock()
	docSale := mockMeili.docs[pSale]
	mockMeili.mu.RUnlock()
	if docSale.EffectivePriceVND != 149000 || docSale.OriginalPriceVND != 200000 || docSale.SortPriceVND != 149000 {
		t.Fatalf("Meilisearch doc after ACTIVATED: want 149000/200000/149000, got %d/%d/%d",
			docSale.EffectivePriceVND, docSale.OriginalPriceVND, docSale.SortPriceVND)
	}

	// 2. Subsequent product.upserted must PRESERVE active effective_price_vnd=149000 in PG and Meilisearch.
	if err := idx.HandleProductUpserted(ctx, "ev-s18-"+suffix+"-u3", indexer.ProductUpsertInput{
		ProductID: pSale, ShopID: shopID, CategoryID: catID, Name: "Áo khoác gió S18", Slug: "ao-khoac-gio-s18-" + suffix,
		MinPriceVND: 200000, MaxPriceVND: 200000, Status: "APPROVED", TotalStock: 9, SKUCount: 1, ReviewCount: 3, RatingAvgX100: 480, UpdatedAt: t0.Add(2 * time.Minute),
	}); err != nil {
		t.Fatalf("HandleProductUpserted preserve discount: %v", err)
	}
	mockMeili.mu.RLock()
	docSale = mockMeili.docs[pSale]
	mockMeili.mu.RUnlock()
	if docSale.EffectivePriceVND != 149000 || docSale.SortPriceVND != 149000 {
		t.Fatalf("product.upserted must preserve active discount, got %+v", docSale)
	}

	// 3. Vector search price filter max_price_vnd=150000 matches discounted pSale (149k) and excludes pReg (160k).
	vec, err := emb.Embed(ctx, "áo khoác S18")
	if err != nil {
		t.Fatalf("Embed: %v", err)
	}
	hitsMax150, err := st.SearchVector(ctx, store.VectorSearchParams{
		Embedding:   vec,
		ShopID:      shopID,
		MaxPriceVND: 150000,
		Limit:       10,
	})
	if err != nil {
		t.Fatalf("SearchVector max=150000: %v", err)
	}
	if len(hitsMax150) != 1 || hitsMax150[0].ProductID != pSale || hitsMax150[0].EffectivePriceVND != 149000 {
		t.Fatalf("expected only discounted pSale under max=150000, got %+v", hitsMax150)
	}

	// 4. Stale older discount event is ignored; ENDED clears discount back to 0/0.
	if err := idx.HandleShopDiscountChanged(ctx, "ev-s18-"+suffix+"-sd-stale", indexer.ShopDiscountChangedInput{
		ProgramID:  "prog-s18-" + suffix,
		ShopID:     shopID,
		Action:     "ENDED",
		Version:    0,
		OccurredAt: t0,
		Products:   []indexer.ShopDiscountProductInput{{ProductID: pSale, EffectivePriceVND: 0, OriginalPriceVND: 0}},
	}); err != nil {
		t.Fatalf("stale HandleShopDiscountChanged: %v", err)
	}
	mockMeili.mu.RLock()
	docSale = mockMeili.docs[pSale]
	mockMeili.mu.RUnlock()
	if docSale.EffectivePriceVND != 149000 {
		t.Fatalf("stale discount event must not overwrite newer discount, got %d", docSale.EffectivePriceVND)
	}

	if err := idx.HandleShopDiscountChanged(ctx, "ev-s18-"+suffix+"-sd-end", indexer.ShopDiscountChangedInput{
		ProgramID:  "prog-s18-" + suffix,
		ShopID:     shopID,
		Action:     "ENDED",
		Version:    2,
		OccurredAt: t0.Add(3 * time.Minute),
		Products:   []indexer.ShopDiscountProductInput{{ProductID: pSale, EffectivePriceVND: 0, OriginalPriceVND: 0}},
	}); err != nil {
		t.Fatalf("ENDED HandleShopDiscountChanged: %v", err)
	}
	mockMeili.mu.RLock()
	docSale = mockMeili.docs[pSale]
	mockMeili.mu.RUnlock()
	if docSale.EffectivePriceVND != 0 || docSale.OriginalPriceVND != 0 || docSale.SortPriceVND != 200000 {
		t.Fatalf("ENDED must reset effective/original to 0 and sort_price_vnd to 200000, got %d/%d/%d",
			docSale.EffectivePriceVND, docSale.OriginalPriceVND, docSale.SortPriceVND)
	}
}
