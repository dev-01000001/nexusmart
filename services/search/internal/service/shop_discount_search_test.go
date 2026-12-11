package service

import (
	"context"
	"errors"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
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
	mu         sync.RWMutex
	docs       map[string]meili.ProductDoc
	failSearch atomic.Bool
}

func (m *s18MemMeili) EnsureConfigured(context.Context) error { return nil }
func (m *s18MemMeili) StartReconnectLoop(context.Context)     {}
func (m *s18MemMeili) IsConfigured() bool                     { return true }
func (m *s18MemMeili) Search(_ context.Context, req meili.SearchQuery) (*meili.SearchResult, error) {
	if m.failSearch.Load() {
		return nil, errors.New("simulated meilisearch outage")
	}
	m.mu.RLock()
	matched := make([]meili.ProductDoc, 0, len(m.docs))
	for _, d := range m.docs {
		if req.ShopID != "" && d.ShopID != req.ShopID {
			continue
		}
		if req.InStockOnly && !d.InStock {
			continue
		}
		if req.Query != "" && !strings.Contains(d.NameFolded, req.Query) {
			continue
		}
		matched = append(matched, d)
	}
	m.mu.RUnlock()

	switch req.SortBy {
	case "price_asc":
		sort.Slice(matched, func(i, j int) bool {
			if matched[i].SortPriceVND != matched[j].SortPriceVND {
				return matched[i].SortPriceVND < matched[j].SortPriceVND
			}
			return matched[i].ID < matched[j].ID
		})
	case "price_desc":
		sort.Slice(matched, func(i, j int) bool {
			if matched[i].SortPriceVND != matched[j].SortPriceVND {
				return matched[i].SortPriceVND > matched[j].SortPriceVND
			}
			return matched[i].ID < matched[j].ID
		})
	}
	return &meili.SearchResult{
		Hits:  matched,
		Total: int64(len(matched)),
	}, nil
}
func (m *s18MemMeili) UpsertProducts(_ context.Context, docs []meili.ProductDoc, _ bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, d := range docs {
		d.SortPriceVND = meili.DisplayPriceVND(d.MinPriceVND, d.EffectivePriceVND)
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
			{
				ProductID:   "p-vec-regular",
				ShopID:      "shop-1",
				Name:        "Quần tây không giảm",
				Slug:        "quan-tay-khong-giam",
				MinPriceVND: 250000,
				MaxPriceVND: 250000,
				Status:      "APPROVED",
				InStock:     true,
				Similarity:  0.88,
			},
		},
		fallbackHits: []store.VectorHit{
			{
				ProductID:         "p-fb-sale",
				ShopID:            "shop-1",
				Name:              "Áo thun giảm giá",
				Slug:              "ao-thun-giam-gia",
				MinPriceVND:       189000,
				MaxPriceVND:       189000,
				EffectivePriceVND: 166320,
				OriginalPriceVND:  189000,
				Status:            "APPROVED",
				InStock:           true,
			},
			{
				ProductID:   "p-fb-regular",
				ShopID:      "shop-1",
				Name:        "Áo thun thường",
				Slug:        "ao-thun-thuong",
				MinPriceVND: 179000,
				MaxPriceVND: 179000,
				Status:      "APPROVED",
				InStock:     true,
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
	// Undiscounted hit must expose effective_price_vnd == min_price_vnd (160000) and original_price_vnd == 0,
	// keeping price_asc strictly monotonic by effective_price_vnd (149000 <= 160000).
	if resp.Items[1].EffectivePriceVnd != 160000 || resp.Items[1].OriginalPriceVnd != 0 {
		t.Fatalf("expected undiscounted effective/original 160000/0 on regular hit, got %d/%d",
			resp.Items[1].EffectivePriceVnd, resp.Items[1].OriginalPriceVnd)
	}
	if resp.Items[1].EffectivePriceVnd < resp.Items[0].EffectivePriceVnd {
		t.Fatalf("price_asc not monotonic by effective_price_vnd: %d > %d",
			resp.Items[0].EffectivePriceVnd, resp.Items[1].EffectivePriceVnd)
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
	var foundVecSale, foundVecReg bool
	for _, hit := range hyb.Hits {
		switch hit.Id {
		case "p-vec-sale":
			foundVecSale = true
			if hit.EffectivePriceVnd != 210000 || hit.OriginalPriceVnd != 300000 {
				t.Fatalf("vector hit missing discount prices: got %d/%d", hit.EffectivePriceVnd, hit.OriginalPriceVnd)
			}
		case "p-vec-regular":
			foundVecReg = true
			if hit.EffectivePriceVnd != 250000 || hit.OriginalPriceVnd != 0 {
				t.Fatalf("regular vector hit must expose effective_price_vnd==min_price_vnd (250000/0), got %d/%d",
					hit.EffectivePriceVnd, hit.OriginalPriceVnd)
			}
		}
	}
	if !foundVecSale || !foundVecReg {
		t.Fatalf("expected p-vec-sale and p-vec-regular in HybridSearch hits, got %+v", hyb.Hits)
	}

	// PG fallback suggest path (when Meilisearch is nil) also returns effective_price_vnd == min_price_vnd when undiscounted.
	svcFallback := newWithBackends(stStub, &stubTrendingBackend{}, nil, emb, nil, Options{
		MeiliTimeout:  time.Second,
		VectorTimeout: time.Second,
	})
	sugResp, err := svcFallback.Suggest(context.Background(), &searchv1.SuggestRequest{
		Query:  "ao thun",
		ShopId: "shop-1",
		Limit:  5,
	})
	if err != nil {
		t.Fatalf("Suggest PG fallback: %v", err)
	}
	if len(sugResp.Products) != 2 ||
		sugResp.Products[0].EffectivePriceVnd != 166320 || sugResp.Products[0].OriginalPriceVnd != 189000 ||
		sugResp.Products[1].EffectivePriceVnd != 179000 || sugResp.Products[1].OriginalPriceVnd != 0 {
		t.Fatalf("Suggest PG fallback unexpected prices: %+v", sugResp.Products)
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

	suffix := strconv.FormatInt(time.Now().UTC().UnixNano(), 10)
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

	if err := st.Queries().UpsertShopMetadata(ctx, db.UpsertShopMetadataParams{
		ShopID: shopID, Name: "Shop S18", NameFolded: "shop s18", Slug: "shop-s18-" + suffix, Status: "ACTIVE",
	}); err != nil {
		t.Fatalf("UpsertShopMetadata: %v", err)
	}
	if err := st.Queries().UpsertCategory(ctx, db.UpsertCategoryParams{
		CategoryID: catID, Name: "Áo S18", NameFolded: "ao s18", Slug: "ao-s18-" + suffix, SourceUpdatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatalf("UpsertCategory: %v", err)
	}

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

// TestPG_S18_PriceAscDescMonotonicEffectivePriceAndExpiryReset exercises real Postgres + indexer + SearchService
// for the exact e2e-web 22_search_b1 regression: a 189k shirt discounted 12% to 166,320 sorts before an
// undiscounted 179k shirt under price_asc, undiscounted products return effective_price_vnd == min_price_vnd
// across both Meilisearch and PG/vector legs, a multi-SKU product with a cheaper regular SKU (150k vs discounted 210k)
// sorts at 150k, and ENDED resets sort order & effective_price_vnd back to 189k.
func TestPG_S18_PriceAscDescMonotonicEffectivePriceAndExpiryReset(t *testing.T) {
	dbURL := strings.TrimSpace(os.Getenv("TEST_SEARCH_DB_URL"))
	if dbURL == "" {
		t.Skip("TEST_SEARCH_DB_URL not set; skipping real Postgres S18 price sort test")
	}

	ctx := context.Background()
	pool, err := store.OpenPool(ctx, dbURL)
	if err != nil {
		t.Fatalf("OpenPool: %v", err)
	}
	defer pool.Close()

	st := store.New(pool)
	meiliFake := &s18MemMeili{docs: make(map[string]meili.ProductDoc)}
	emb, err := embedder.New(embedder.Config{Mode: embedder.ModeMock, Dim: 1536})
	if err != nil {
		t.Fatalf("embedder.New: %v", err)
	}
	idx := indexer.New(ctx, st, meiliFake, emb, nil, nil, nil, nil)
	defer idx.Stop()
	svc := New(st, nil, meiliFake, emb, idx, Options{
		RRFK:                60,
		MeiliTimeout:        time.Second,
		VectorTimeout:       time.Second,
		VectorMinSimilarity: 0.01,
	})

	suffix := strconv.FormatInt(time.Now().UTC().UnixNano(), 10)
	shopID := "shop-s18-sort-" + suffix
	catID := "cat-s18-sort-" + suffix
	pDisc := "prod-s18-189k-" + suffix
	pReg := "prod-s18-179k-" + suffix
	pCheaperReg := "prod-s18-150k-" + suffix

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM product_embeddings WHERE product_id IN ($1, $2, $3)`, pDisc, pReg, pCheaperReg)
		_, _ = pool.Exec(context.Background(), `DELETE FROM search_shops WHERE shop_id = $1`, shopID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM search_categories WHERE category_id = $1`, catID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM processed_events WHERE event_id LIKE $1`, "ev-s18-sort-"+suffix+"%")
	})

	if err := st.Queries().UpsertShopMetadata(ctx, db.UpsertShopMetadataParams{
		ShopID: shopID, Name: "Xưởng Bạch Đằng S18", NameFolded: "xuong bach dang s18", Slug: "xuong-bach-dang-" + suffix, Status: "ACTIVE",
	}); err != nil {
		t.Fatalf("UpsertShopMetadata: %v", err)
	}
	if err := st.Queries().UpsertCategory(ctx, db.UpsertCategoryParams{
		CategoryID: catID, Name: "Áo Thun S18", NameFolded: "ao thun s18", Slug: "ao-thun-" + suffix, SourceUpdatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatalf("UpsertCategory: %v", err)
	}

	t0 := time.Now().UTC().Truncate(time.Second)
	for i, in := range []indexer.ProductUpsertInput{
		{ProductID: pDisc, ShopID: shopID, CategoryID: catID, Name: "Áo thun Cotton Xám Đá", Slug: "ao-thun-xam-" + suffix, MinPriceVND: 189000, MaxPriceVND: 189000, Status: "APPROVED", TotalStock: 10, SKUCount: 2, UpdatedAt: t0},
		{ProductID: pReg, ShopID: shopID, CategoryID: catID, Name: "Áo thun Cotton Trắng", Slug: "ao-thun-trang-" + suffix, MinPriceVND: 179000, MaxPriceVND: 179000, Status: "APPROVED", TotalStock: 10, SKUCount: 2, UpdatedAt: t0},
		{ProductID: pCheaperReg, ShopID: shopID, CategoryID: catID, Name: "Áo thun Đa Giá", Slug: "ao-thun-da-gia-" + suffix, MinPriceVND: 150000, MaxPriceVND: 280000, Status: "APPROVED", TotalStock: 10, SKUCount: 2, UpdatedAt: t0},
	} {
		if err := idx.HandleProductUpserted(ctx, "ev-s18-sort-"+suffix+"-u-"+string(rune('0'+i)), in); err != nil {
			t.Fatalf("HandleProductUpserted(%s): %v", in.ProductID, err)
		}
	}

	// Activate 12% discount on 189k shirt (166,320) and higher-SKU-only discount on multi-SKU shirt (210k vs min 150k).
	if err := idx.HandleShopDiscountChanged(ctx, "ev-s18-sort-"+suffix+"-act", indexer.ShopDiscountChangedInput{
		ProgramID:  "prog-s18-sort-" + suffix,
		ShopID:     shopID,
		Action:     "ACTIVATED",
		Version:    1,
		OccurredAt: t0.Add(time.Minute),
		Products: []indexer.ShopDiscountProductInput{
			{ProductID: pDisc, EffectivePriceVND: 166320, OriginalPriceVND: 189000},
			{ProductID: pCheaperReg, EffectivePriceVND: 210000, OriginalPriceVND: 280000},
		},
	}); err != nil {
		t.Fatalf("HandleShopDiscountChanged ACTIVATED: %v", err)
	}

	// 1. price_asc must order [pCheaperReg (150k), pDisc (166,320), pReg (179k)] and expose effective_price_vnd on EVERY item.
	asc, err := svc.SearchProducts(ctx, &searchv1.SearchProductsRequest{
		Q: "ao thun", ShopId: shopID, SortBy: "price_asc", InStockOnly: true, Page: 1, PageSize: 20,
	})
	if err != nil {
		t.Fatalf("SearchProducts price_asc: %v", err)
	}
	if len(asc.Items) != 3 {
		t.Fatalf("want 3 hits, got %d", len(asc.Items))
	}
	wantAscIDs := []string{pCheaperReg, pDisc, pReg}
	wantAscEff := []int64{150000, 166320, 179000}
	wantAscOrig := []int64{0, 189000, 0}
	for i := range wantAscIDs {
		it := asc.Items[i]
		if it.Id != wantAscIDs[i] || it.EffectivePriceVnd != wantAscEff[i] || it.OriginalPriceVnd != wantAscOrig[i] {
			t.Fatalf("price_asc[%d]: got id=%s eff=%d orig=%d; want id=%s eff=%d orig=%d",
				i, it.Id, it.EffectivePriceVnd, it.OriginalPriceVnd, wantAscIDs[i], wantAscEff[i], wantAscOrig[i])
		}
		if i > 0 && it.EffectivePriceVnd < asc.Items[i-1].EffectivePriceVnd {
			t.Fatalf("price_asc not monotonic by effective_price_vnd at %d: %d > %d",
				i, asc.Items[i-1].EffectivePriceVnd, it.EffectivePriceVnd)
		}
	}

	// 2. price_desc reverses cleanly: [pReg (179k), pDisc (166,320), pCheaperReg (150k)].
	desc, err := svc.SearchProducts(ctx, &searchv1.SearchProductsRequest{
		Q: "ao thun", ShopId: shopID, SortBy: "price_desc", InStockOnly: true, Page: 1, PageSize: 20,
	})
	if err != nil {
		t.Fatalf("SearchProducts price_desc: %v", err)
	}
	if len(desc.Items) != 3 || desc.Items[0].Id != pReg || desc.Items[1].Id != pDisc || desc.Items[2].Id != pCheaperReg {
		t.Fatalf("price_desc order mismatch: %+v", desc.Items)
	}

	// 3. Postgres/pgvector leg (HybridSearch vector_only when Meilisearch fails + Suggest PG fallback)
	// returns identical effective_price_vnd / original_price_vnd (including effective==min_price for undiscounted & cheaper-regular).
	meiliFake.failSearch.Store(true)
	authCtx := authClaimsCtx("buyer-s18-pg", "BUYER", "")
	hyb, err := svc.HybridSearch(authCtx, &searchv1.HybridSearchRequest{
		Query: "ao thun", ShopId: shopID, Limit: 10,
	})
	if err != nil {
		t.Fatalf("HybridSearch vector_only: %v", err)
	}
	byID := make(map[string]*searchv1.SearchProductHit, len(hyb.Hits))
	for _, h := range hyb.Hits {
		byID[h.Id] = h
	}
	if byID[pDisc].GetEffectivePriceVnd() != 166320 || byID[pDisc].GetOriginalPriceVnd() != 189000 ||
		byID[pReg].GetEffectivePriceVnd() != 179000 || byID[pReg].GetOriginalPriceVnd() != 0 ||
		byID[pCheaperReg].GetEffectivePriceVnd() != 150000 || byID[pCheaperReg].GetOriginalPriceVnd() != 0 {
		t.Fatalf("vector_only hits price mismatch: pDisc=%+v pReg=%+v pCheaperReg=%+v", byID[pDisc], byID[pReg], byID[pCheaperReg])
	}

	// Vector price filter max=170k must match pCheaperReg (150k) and pDisc (166,320) and exclude pReg (179k).
	hybMax, err := svc.HybridSearch(authCtx, &searchv1.HybridSearchRequest{
		Query: "ao thun", ShopId: shopID, MaxPriceVnd: 170000, Limit: 10,
	})
	if err != nil {
		t.Fatalf("HybridSearch max=170k: %v", err)
	}
	if len(hybMax.Hits) != 2 {
		t.Fatalf("vector max=170k want 2 hits (pCheaperReg + pDisc), got %d: %+v", len(hybMax.Hits), hybMax.Hits)
	}

	// Suggest PG fallback while Meilisearch is down must also return effective_price_vnd == min_price_vnd when undiscounted.
	sug, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "ao thun", ShopId: shopID, Limit: 5})
	if err != nil {
		t.Fatalf("Suggest PG fallback: %v", err)
	}
	if len(sug.Products) != 3 {
		t.Fatalf("Suggest PG fallback want 3 products, got %d: %+v", len(sug.Products), sug.Products)
	}
	for _, p := range sug.Products {
		if p.EffectivePriceVnd <= 0 {
			t.Fatalf("Suggest PG fallback returned non-positive effective_price_vnd on %s: %+v", p.Id, p)
		}
	}
	meiliFake.failSearch.Store(false)

	// 4. Program ENDED resets pDisc back to 189k -> price_asc flips to [pCheaperReg (150k), pReg (179k), pDisc (189k)].
	if err := idx.HandleShopDiscountChanged(ctx, "ev-s18-sort-"+suffix+"-end", indexer.ShopDiscountChangedInput{
		ProgramID:  "prog-s18-sort-" + suffix,
		ShopID:     shopID,
		Action:     "ENDED",
		Version:    2,
		OccurredAt: t0.Add(2 * time.Minute),
		Products: []indexer.ShopDiscountProductInput{
			{ProductID: pDisc, EffectivePriceVND: 0, OriginalPriceVND: 0},
			{ProductID: pCheaperReg, EffectivePriceVND: 0, OriginalPriceVND: 0},
		},
	}); err != nil {
		t.Fatalf("HandleShopDiscountChanged ENDED: %v", err)
	}

	ascAfter, err := svc.SearchProducts(ctx, &searchv1.SearchProductsRequest{
		Q: "ao thun", ShopId: shopID, SortBy: "price_asc", InStockOnly: true, Page: 1, PageSize: 20,
	})
	if err != nil {
		t.Fatalf("SearchProducts price_asc after ENDED: %v", err)
	}
	if len(ascAfter.Items) != 3 ||
		ascAfter.Items[0].Id != pCheaperReg || ascAfter.Items[0].EffectivePriceVnd != 150000 ||
		ascAfter.Items[1].Id != pReg || ascAfter.Items[1].EffectivePriceVnd != 179000 ||
		ascAfter.Items[2].Id != pDisc || ascAfter.Items[2].EffectivePriceVnd != 189000 || ascAfter.Items[2].OriginalPriceVnd != 0 {
		t.Fatalf("after ENDED want [pCheaperReg(150k), pReg(179k), pDisc(189k/orig=0)], got %+v", ascAfter.Items)
	}
}
