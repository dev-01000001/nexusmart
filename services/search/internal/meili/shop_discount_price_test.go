package meili

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestBuildFilters_AndSort_UsesEffectivePriceVND(t *testing.T) {
	filters, err := BuildFilters(SearchQuery{
		MinPriceVND: 100000,
		MaxPriceVND: 150000,
	})
	if err != nil {
		t.Fatalf("BuildFilters: %v", err)
	}
	joined := strings.Join(filters, " && ")
	wantMin := `((effective_price_vnd > 0 AND effective_price_vnd >= 100000) OR (effective_price_vnd = 0 AND max_price_vnd >= 100000))`
	wantMax := `((effective_price_vnd > 0 AND effective_price_vnd <= 150000) OR (effective_price_vnd = 0 AND min_price_vnd <= 150000))`
	if !strings.Contains(joined, wantMin) {
		t.Fatalf("missing effective min_price filter %q in %q", wantMin, joined)
	}
	if !strings.Contains(joined, wantMax) {
		t.Fatalf("missing effective max_price filter %q in %q", wantMax, joined)
	}

	// Verify DisplayPriceVND returns discounted price when active, min_price otherwise.
	if got := DisplayPriceVND(200000, 149000); got != 149000 {
		t.Fatalf("DisplayPriceVND(200000, 149000) = %d, want 149000", got)
	}
	if got := DisplayPriceVND(200000, 0); got != 200000 {
		t.Fatalf("DisplayPriceVND(200000, 0) = %d, want 200000", got)
	}

	// Verify Client configures effective_price_vnd/sort_price_vnd, populates sort_price_vnd on upsert,
	// and sends sort_price_vnd:asc / sort_price_vnd:desc for price_asc / price_desc.
	var (
		mu             sync.Mutex
		capturedFilter []string
		capturedSort   []string
		capturedDocs   []ProductDoc
		searchSortArgs [][]string
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/health":
			_, _ = w.Write([]byte(`{"status":"available"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/indexes":
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"taskUid":1,"indexUid":"products","status":"enqueued","type":"indexCreation"}`))
		case r.Method == http.MethodPatch && r.URL.Path == "/indexes/products/settings":
			body, _ := io.ReadAll(r.Body)
			var payload struct {
				FilterableAttributes []string `json:"filterableAttributes"`
				SortableAttributes   []string `json:"sortableAttributes"`
			}
			_ = json.Unmarshal(body, &payload)
			mu.Lock()
			capturedFilter = payload.FilterableAttributes
			capturedSort = payload.SortableAttributes
			mu.Unlock()
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"taskUid":2,"indexUid":"products","status":"enqueued","type":"settingsUpdate"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/indexes/products/documents":
			body, _ := io.ReadAll(r.Body)
			var docs []ProductDoc
			_ = json.Unmarshal(body, &docs)
			mu.Lock()
			capturedDocs = append(capturedDocs, docs...)
			mu.Unlock()
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"taskUid":3,"indexUid":"products","status":"enqueued","type":"documentAdditionOrUpdate"}`))
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/tasks/"):
			_, _ = w.Write([]byte(`{"uid":1,"status":"succeeded"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/indexes/products/search":
			body, _ := io.ReadAll(r.Body)
			var req struct {
				Sort []string `json:"sort"`
			}
			_ = json.Unmarshal(body, &req)
			mu.Lock()
			searchSortArgs = append(searchSortArgs, req.Sort)
			mu.Unlock()
			_, _ = w.Write([]byte(`{"hits":[{"id":"p-disc","min_price_vnd":200000,"max_price_vnd":200000,"effective_price_vnd":149000,"original_price_vnd":200000,"sort_price_vnd":149000,"status":"APPROVED","in_stock":true}],"estimatedTotalHits":1}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	cl := NewClient(Options{
		URL:      srv.URL,
		IndexUID: "products",
		Timeout:  2 * time.Second,
		Synonyms: map[string][]string{},
	})

	ctx := context.Background()
	if err := cl.UpsertProducts(ctx, []ProductDoc{
		{ID: "p-disc", MinPriceVND: 200000, MaxPriceVND: 200000, EffectivePriceVND: 149000, OriginalPriceVND: 200000, Status: "APPROVED", InStock: true},
		{ID: "p-reg", MinPriceVND: 160000, MaxPriceVND: 160000, Status: "APPROVED", InStock: true},
	}, true); err != nil {
		t.Fatalf("UpsertProducts: %v", err)
	}

	mu.Lock()
	hasFilterEff := strings.Contains(strings.Join(capturedFilter, ","), "effective_price_vnd")
	hasFilterSort := strings.Contains(strings.Join(capturedFilter, ","), "sort_price_vnd")
	hasSortPrice := strings.Contains(strings.Join(capturedSort, ","), "sort_price_vnd")
	docsCopy := append([]ProductDoc(nil), capturedDocs...)
	mu.Unlock()

	if !hasFilterEff || !hasFilterSort || !hasSortPrice {
		t.Fatalf("settings missing discount attributes: filterable=%v sortable=%v", capturedFilter, capturedSort)
	}
	if len(docsCopy) != 2 || docsCopy[0].SortPriceVND != 149000 || docsCopy[1].SortPriceVND != 160000 {
		t.Fatalf("expected normalized sort_price_vnd [149000, 160000], got %+v", docsCopy)
	}

	resAsc, err := cl.Search(ctx, SearchQuery{Query: "ao", SortBy: "price_asc", Limit: 10})
	if err != nil {
		t.Fatalf("Search price_asc: %v", err)
	}
	if len(resAsc.Hits) != 1 || resAsc.Hits[0].EffectivePriceVND != 149000 || resAsc.Hits[0].OriginalPriceVND != 200000 {
		t.Fatalf("decoded hit missing discount prices: %+v", resAsc.Hits)
	}
	if _, err := cl.Search(ctx, SearchQuery{Query: "ao", SortBy: "price_desc", Limit: 10}); err != nil {
		t.Fatalf("Search price_desc: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(searchSortArgs) != 2 ||
		len(searchSortArgs[0]) != 1 || searchSortArgs[0][0] != "sort_price_vnd:asc" ||
		len(searchSortArgs[1]) != 1 || searchSortArgs[1][0] != "sort_price_vnd:desc" {
		t.Fatalf("unexpected Meilisearch sort expressions: %+v", searchSortArgs)
	}
}
