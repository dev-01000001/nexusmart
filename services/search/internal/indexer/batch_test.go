package indexer

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/embedder"
	"github.com/nexusmart/core/services/search/internal/meili"
)

type memProductRow struct {
	productID       string
	shopID          string
	name            string
	status          string
	deleted         bool
	textHash        string
	hasEmbedding    bool
	sourceUpdatedAt time.Time
}

type memBatchState struct {
	processed  map[string]string
	products   map[string]memProductRow
	categories map[string]db.SearchCategory
	shops      map[string]db.SearchShop
}

func (s *memBatchState) clone() *memBatchState {
	cp := &memBatchState{
		processed:  make(map[string]string, len(s.processed)),
		products:   make(map[string]memProductRow, len(s.products)),
		categories: make(map[string]db.SearchCategory, len(s.categories)),
		shops:      make(map[string]db.SearchShop, len(s.shops)),
	}
	for k, v := range s.processed {
		cp.processed[k] = v
	}
	for k, v := range s.products {
		cp.products[k] = v
	}
	for k, v := range s.categories {
		cp.categories[k] = v
	}
	for k, v := range s.shops {
		cp.shops[k] = v
	}
	return cp
}

type memProductBatchRepo struct {
	mu    sync.Mutex
	state *memBatchState
}

func newMemProductBatchRepo() *memProductBatchRepo {
	return &memProductBatchRepo{
		state: &memBatchState{
			processed:  make(map[string]string),
			products:   make(map[string]memProductRow),
			categories: make(map[string]db.SearchCategory),
			shops:      make(map[string]db.SearchShop),
		},
	}
}

func (r *memProductBatchRepo) ListProcessedEventIDs(_ context.Context, eventIDs []string) (map[string]struct{}, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make(map[string]struct{})
	for _, id := range eventIDs {
		if _, ok := r.state.processed[id]; ok {
			out[id] = struct{}{}
		}
	}
	return out, nil
}

func (r *memProductBatchRepo) GetProductEmbeddingStatesBatch(_ context.Context, productIDs []string) ([]db.GetProductEmbeddingStatesBatchRow, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var rows []db.GetProductEmbeddingStatesBatchRow
	for _, id := range productIDs {
		if p, ok := r.state.products[id]; ok {
			rows = append(rows, db.GetProductEmbeddingStatesBatchRow{
				ProductID:       p.productID,
				TextHash:        p.textHash,
				Deleted:         p.deleted,
				SourceUpdatedAt: p.sourceUpdatedAt,
				HasEmbedding:    p.hasEmbedding,
			})
		}
	}
	return rows, nil
}

func (r *memProductBatchRepo) ListAllCategories(_ context.Context) ([]db.SearchCategory, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]db.SearchCategory, 0, len(r.state.categories))
	for _, c := range r.state.categories {
		out = append(out, c)
	}
	return out, nil
}

func (r *memProductBatchRepo) ListShopsByIDs(_ context.Context, shopIDs []string) ([]db.SearchShop, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []db.SearchShop
	for _, id := range shopIDs {
		if sh, ok := r.state.shops[id]; ok {
			out = append(out, sh)
		}
	}
	return out, nil
}

func (r *memProductBatchRepo) WithTx(_ context.Context, fn func(tx productBatchTx) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	draft := r.state.clone()
	if err := fn(&memProductBatchTx{state: draft}); err != nil {
		return err
	}
	r.state = draft
	return nil
}

type memProductBatchTx struct {
	state *memBatchState
}

func (tx *memProductBatchTx) ListProcessedEventIDs(_ context.Context, eventIDs []string) (map[string]struct{}, error) {
	out := make(map[string]struct{})
	for _, id := range eventIDs {
		if _, ok := tx.state.processed[id]; ok {
			out[id] = struct{}{}
		}
	}
	return out, nil
}

func (tx *memProductBatchTx) TryInsertProcessedEvent(_ context.Context, arg db.TryInsertProcessedEventParams) (int64, error) {
	if _, exists := tx.state.processed[arg.EventID]; exists {
		return 0, nil
	}
	tx.state.processed[arg.EventID] = arg.Subject
	return 1, nil
}

func (tx *memProductBatchTx) UpsertShopMetadata(_ context.Context, arg db.UpsertShopMetadataParams) error {
	existing, ok := tx.state.shops[arg.ShopID]
	if !ok {
		tx.state.shops[arg.ShopID] = db.SearchShop{
			ShopID:        arg.ShopID,
			Name:          arg.Name,
			NameFolded:    arg.NameFolded,
			Slug:          arg.Slug,
			Status:        arg.Status,
			StatusVersion: arg.StatusVersion,
		}
		return nil
	}
	if arg.Name != "" {
		existing.Name = arg.Name
	}
	if arg.NameFolded != "" {
		existing.NameFolded = arg.NameFolded
	}
	if arg.Slug != "" {
		existing.Slug = arg.Slug
	}
	if arg.StatusVersion > existing.StatusVersion ||
		(arg.StatusVersion == existing.StatusVersion && arg.Status == "SUSPENDED") ||
		(existing.StatusVersion == 0 && arg.StatusVersion == 0) {
		existing.Status = arg.Status
	}
	if arg.StatusVersion > existing.StatusVersion {
		existing.StatusVersion = arg.StatusVersion
	}
	tx.state.shops[arg.ShopID] = existing
	return nil
}

func (tx *memProductBatchTx) UpsertSuspendedShop(_ context.Context, shopID string) error {
	existing, ok := tx.state.shops[shopID]
	if !ok {
		tx.state.shops[shopID] = db.SearchShop{ShopID: shopID, Status: "SUSPENDED"}
		return nil
	}
	if existing.StatusVersion == 0 {
		existing.Status = "SUSPENDED"
		tx.state.shops[shopID] = existing
	}
	return nil
}

func (tx *memProductBatchTx) UpsertProductFromEvent(_ context.Context, arg db.UpsertProductFromEventParams) (int64, error) {
	hasEmb := arg.Embedding != nil && len(arg.Embedding.Slice()) > 0
	if existing, ok := tx.state.products[arg.ProductID]; ok {
		canUpdate := (!existing.deleted && !arg.SourceUpdatedAt.Before(existing.sourceUpdatedAt)) ||
			(existing.deleted && arg.SourceUpdatedAt.After(existing.sourceUpdatedAt))
		if !canUpdate {
			return 0, nil
		}
		textHash := existing.textHash
		finalHasEmb := existing.hasEmbedding
		if hasEmb {
			textHash = arg.Column26
			finalHasEmb = true
		}
		tx.state.products[arg.ProductID] = memProductRow{
			productID:       arg.ProductID,
			shopID:          arg.ShopID,
			name:            arg.Name,
			status:          arg.Status,
			deleted:         false,
			textHash:        textHash,
			hasEmbedding:    finalHasEmb,
			sourceUpdatedAt: arg.SourceUpdatedAt,
		}
		return 1, nil
	}
	textHash := ""
	if hasEmb {
		textHash = arg.Column26
	}
	tx.state.products[arg.ProductID] = memProductRow{
		productID:       arg.ProductID,
		shopID:          arg.ShopID,
		name:            arg.Name,
		status:          arg.Status,
		deleted:         false,
		textHash:        textHash,
		hasEmbedding:    hasEmb,
		sourceUpdatedAt: arg.SourceUpdatedAt,
	}
	return 1, nil
}

func (tx *memProductBatchTx) TombstoneProduct(_ context.Context, arg db.TombstoneProductParams) (int64, error) {
	if existing, ok := tx.state.products[arg.ProductID]; ok {
		if arg.SourceUpdatedAt.Before(existing.sourceUpdatedAt) {
			return 0, nil
		}
		existing.deleted = true
		if arg.SourceUpdatedAt.After(existing.sourceUpdatedAt) {
			existing.sourceUpdatedAt = arg.SourceUpdatedAt
		}
		tx.state.products[arg.ProductID] = existing
		return 1, nil
	}
	tx.state.products[arg.ProductID] = memProductRow{
		productID:       arg.ProductID,
		shopID:          arg.ShopID,
		deleted:         true,
		sourceUpdatedAt: arg.SourceUpdatedAt,
	}
	return 1, nil
}

type stubBatchMeili struct {
	mu           sync.Mutex
	docs         map[string]meili.ProductDoc
	batchCalls   int
	lastUpserts  []meili.ProductDoc
	lastDeletes  []string
	failBatch    atomic.Bool
	failBatchErr error
}

func newStubBatchMeili() *stubBatchMeili {
	return &stubBatchMeili{docs: make(map[string]meili.ProductDoc)}
}

func (m *stubBatchMeili) EnsureConfigured(context.Context) error { return nil }
func (m *stubBatchMeili) StartReconnectLoop(context.Context)     {}
func (m *stubBatchMeili) IsConfigured() bool                     { return true }
func (m *stubBatchMeili) Search(context.Context, meili.SearchQuery) (*meili.SearchResult, error) {
	return &meili.SearchResult{}, nil
}

func (m *stubBatchMeili) UpsertProducts(_ context.Context, docs []meili.ProductDoc, _ bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, d := range docs {
		m.docs[d.ID] = d
	}
	return nil
}

func (m *stubBatchMeili) DeleteProduct(_ context.Context, productID string, _ bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.docs, productID)
	return nil
}

func (m *stubBatchMeili) DeleteProducts(_ context.Context, productIDs []string, _ bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, id := range productIDs {
		delete(m.docs, id)
	}
	return nil
}

func (m *stubBatchMeili) SyncProductsBatch(_ context.Context, upserts []meili.ProductDoc, deletes []string, wait bool) error {
	if !wait {
		return errors.New("expected wait=true")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.batchCalls++
	m.lastUpserts = append([]meili.ProductDoc(nil), upserts...)
	m.lastDeletes = append([]string(nil), deletes...)
	if m.failBatch.Load() {
		if m.failBatchErr != nil {
			return m.failBatchErr
		}
		return errors.New("meilisearch batch task failed")
	}
	for _, d := range upserts {
		m.docs[d.ID] = d
	}
	for _, id := range deletes {
		delete(m.docs, id)
	}
	return nil
}

type stubBatchEmbedder struct {
	mu         sync.Mutex
	batchCalls int
	fail       bool
}

func (e *stubBatchEmbedder) Dim() int     { return 4 }
func (e *stubBatchEmbedder) Mode() string { return embedder.ModeMock }
func (e *stubBatchEmbedder) Embed(_ context.Context, _ string) ([]float32, error) {
	if e.fail {
		return nil, errors.New("embedder offline")
	}
	return []float32{1, 0, 0, 0}, nil
}
func (e *stubBatchEmbedder) EmbedBatch(_ context.Context, texts []string) ([][]float32, error) {
	e.mu.Lock()
	e.batchCalls++
	fail := e.fail
	e.mu.Unlock()
	if fail {
		return nil, errors.New("embedder batch offline")
	}
	out := make([][]float32, len(texts))
	for i := range texts {
		out[i] = []float32{1, 0, 0, 0}
	}
	return out, nil
}

func newTestBatchIndexer(repo productBatchRepo, m meili.Engine, emb embedder.Embedder) *Indexer {
	idx := New(context.Background(), nil, m, emb, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	idx.batchRepo = repo
	return idx
}

func TestHandleProductBatch_CoalescesByProductIDKeepingLastStreamEvent(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	repo := newMemProductBatchRepo()
	repo.state.categories["cat-1"] = db.SearchCategory{CategoryID: "cat-1", Name: "Áo", Slug: "ao"}
	repo.state.shops["shop-1"] = db.SearchShop{ShopID: "shop-1", Name: "Shop 1", Slug: "shop-1", Status: "ACTIVE"}
	meiliStub := newStubBatchMeili()
	embStub := &stubBatchEmbedder{}
	idx := newTestBatchIndexer(repo, meiliStub, embStub)
	defer idx.Stop()

	// Pre-seed p-del-only in Meili so we verify delete removes it.
	meiliStub.docs["p-up-then-del"] = meili.ProductDoc{ID: "p-up-then-del", Name: "Old"}
	meiliStub.docs["p-multi-del"] = meili.ProductDoc{ID: "p-multi-del", Name: "Old"}

	batch := []ProductBatchEvent{
		// Example 1: delete(P1) then upsert(P1) -> P1 MUST remain indexed!
		{
			EventID: "ev-1", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-del-then-up", ShopID: "shop-1", UpdatedAt: now,
		},
		{
			EventID: "ev-2", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-del-then-up", ShopID: "shop-1", CategoryID: "cat-1",
				Name: "Áo sống lại", Slug: "ao-song-lai",
				MinPriceVND: 200000, MaxPriceVND: 200000, Status: "APPROVED", TotalStock: 5, UpdatedAt: now.Add(time.Second),
			},
		},
		// Example 2: upsert(P2) then delete(P2) -> P2 MUST be deleted!
		{
			EventID: "ev-3", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-up-then-del", ShopID: "shop-1", CategoryID: "cat-1",
				Name: "Áo sắp xoá", Slug: "ao-sap-xoa",
				MinPriceVND: 150000, MaxPriceVND: 150000, Status: "APPROVED", TotalStock: 5, UpdatedAt: now,
			},
		},
		{
			EventID: "ev-4", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-up-then-del", ShopID: "shop-1", UpdatedAt: now.Add(time.Second),
		},
		// Multiple events same ID ending in upsert v3:
		{
			EventID: "ev-5", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-multi-up", ShopID: "shop-1", CategoryID: "cat-1",
				Name: "Version 1", Slug: "v1", MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 3, UpdatedAt: now,
			},
		},
		{
			EventID: "ev-6", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-multi-up", ShopID: "shop-1", UpdatedAt: now.Add(time.Second),
		},
		{
			EventID: "ev-7", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-multi-up", ShopID: "shop-1", CategoryID: "cat-1",
				Name: "Version 3 Final", Slug: "v3", MinPriceVND: 333000, MaxPriceVND: 333000, Status: "APPROVED", TotalStock: 9, UpdatedAt: now.Add(2 * time.Second),
			},
		},
		// Multiple events same ID ending in non-public status (HIDDEN -> treated as delete):
		{
			EventID: "ev-8", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-multi-del", ShopID: "shop-1", CategoryID: "cat-1",
				Name: "Công khai", Slug: "pub", MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 2, UpdatedAt: now,
			},
		},
		{
			EventID: "ev-9", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-multi-del", ShopID: "shop-1", CategoryID: "cat-1",
				Name: "Đã ẩn", Slug: "hidden", MinPriceVND: 100000, MaxPriceVND: 100000, Status: "HIDDEN", TotalStock: 2, UpdatedAt: now.Add(time.Second),
			},
		},
	}

	if err := idx.HandleProductBatch(ctx, batch); err != nil {
		t.Fatalf("HandleProductBatch failed: %v", err)
	}

	// Single Meili batch sync call for the entire batch!
	if meiliStub.batchCalls != 1 {
		t.Fatalf("SyncProductsBatch calls = %d, want 1", meiliStub.batchCalls)
	}

	// Upsert set and delete set must be strictly disjoint and match final coalesced state.
	gotUpsertIDs := make([]string, 0, len(meiliStub.lastUpserts))
	for _, d := range meiliStub.lastUpserts {
		gotUpsertIDs = append(gotUpsertIDs, d.ID)
	}
	sort.Strings(gotUpsertIDs)
	gotDeleteIDs := append([]string(nil), meiliStub.lastDeletes...)
	sort.Strings(gotDeleteIDs)

	if !slices.Equal(gotUpsertIDs, []string{"p-del-then-up", "p-multi-up"}) {
		t.Fatalf("upserted IDs = %v, want [p-del-then-up p-multi-up]", gotUpsertIDs)
	}
	if !slices.Equal(gotDeleteIDs, []string{"p-multi-del", "p-up-then-del"}) {
		t.Fatalf("deleted IDs = %v, want [p-multi-del p-up-then-del]", gotDeleteIDs)
	}

	// Verify final docs in Meili.
	if d, ok := meiliStub.docs["p-del-then-up"]; !ok || d.Name != "Áo sống lại" {
		t.Fatalf("p-del-then-up should exist in Meili with final state, got ok=%v doc=%+v", ok, d)
	}
	if d, ok := meiliStub.docs["p-multi-up"]; !ok || d.Name != "Version 3 Final" || d.MinPriceVND != 333000 {
		t.Fatalf("p-multi-up should exist in Meili with v3 state, got ok=%v doc=%+v", ok, d)
	}
	if _, ok := meiliStub.docs["p-up-then-del"]; ok {
		t.Fatalf("p-up-then-del must be removed from Meili")
	}
	if _, ok := meiliStub.docs["p-multi-del"]; ok {
		t.Fatalf("p-multi-del (HIDDEN) must be removed from Meili")
	}

	// Verify processed_events recorded EVERY single event in the batch (ev-1..ev-9)!
	for _, wantID := range []string{"ev-1", "ev-2", "ev-3", "ev-4", "ev-5", "ev-6", "ev-7", "ev-8", "ev-9"} {
		if _, ok := repo.state.processed[wantID]; !ok {
			t.Fatalf("expected processed_events to contain %s", wantID)
		}
	}

	// Verify embedder was called in batch mode once (for 2 coalesced upserts) and embeddings saved in PG.
	if embStub.batchCalls != 1 {
		t.Fatalf("EmbedBatch calls = %d, want 1", embStub.batchCalls)
	}
	if !repo.state.products["p-del-then-up"].hasEmbedding || !repo.state.products["p-multi-up"].hasEmbedding {
		t.Fatalf("expected embeddings persisted for coalesced upserts")
	}
	if !repo.state.products["p-up-then-del"].deleted || !repo.state.products["p-multi-del"].deleted {
		t.Fatalf("expected tombstones persisted for coalesced deletes")
	}
}

func TestHandleProductBatch_SkipsDuplicateEventIDsBeforeCoalescing(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	repo := newMemProductBatchRepo()
	repo.state.processed["ev-already-done"] = "product.deleted"
	meiliStub := newStubBatchMeili()
	idx := newTestBatchIndexer(repo, meiliStub, &stubBatchEmbedder{})
	defer idx.Stop()

	// Batch has a NEW upsert(P) followed by an ALREADY-PROCESSED delete(P):
	// the duplicate delete(P) must be ignored BEFORE coalescing so it never shadows the new upsert!
	err := idx.HandleProductBatch(ctx, []ProductBatchEvent{
		{
			EventID: "ev-new-up", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-1", ShopID: "shop-1", Name: "Áo mới", Slug: "ao-moi",
				MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 5, UpdatedAt: now,
			},
		},
		{
			EventID: "ev-already-done", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-1", ShopID: "shop-1", UpdatedAt: now.Add(time.Second),
		},
	})
	if err != nil {
		t.Fatalf("HandleProductBatch failed: %v", err)
	}
	if _, ok := meiliStub.docs["p-1"]; !ok {
		t.Fatalf("duplicate event_id shadowed new upsert for p-1")
	}
	if _, ok := repo.state.processed["ev-new-up"]; !ok {
		t.Fatalf("ev-new-up should be recorded in processed_events")
	}

	// Replaying all already-processed event_ids must make 0 Meili calls.
	callsBefore := meiliStub.batchCalls
	err = idx.HandleProductBatch(ctx, []ProductBatchEvent{
		{
			EventID: "ev-new-up", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-1", ShopID: "shop-1", Name: "Changed", Slug: "changed",
				MinPriceVND: 999000, MaxPriceVND: 999000, Status: "APPROVED", TotalStock: 5, UpdatedAt: now.Add(5 * time.Second),
			},
		},
		{
			EventID: "ev-already-done", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-1", ShopID: "shop-1", UpdatedAt: now.Add(5 * time.Second),
		},
	})
	if err != nil {
		t.Fatalf("replay HandleProductBatch failed: %v", err)
	}
	if meiliStub.batchCalls != callsBefore {
		t.Fatalf("all-duplicate batch must make 0 Meili calls, got delta=%d", meiliStub.batchCalls-callsBefore)
	}
	if meiliStub.docs["p-1"].Name != "Áo mới" {
		t.Fatalf("duplicate event_id overwrote p-1 doc: %+v", meiliStub.docs["p-1"])
	}
}

func TestHandleProductBatch_MeiliFailureRollsBackDBAndProcessedEvents(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	repo := newMemProductBatchRepo()
	meiliStub := newStubBatchMeili()
	meiliStub.failBatch.Store(true)
	idx := newTestBatchIndexer(repo, meiliStub, &stubBatchEmbedder{})
	defer idx.Stop()

	err := idx.HandleProductBatch(ctx, []ProductBatchEvent{
		{
			EventID: "ev-fail-1", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-f1", ShopID: "shop-1", Name: "Áo 1", Slug: "ao-1",
				MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 5, UpdatedAt: now,
			},
		},
		{
			EventID: "ev-fail-2", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-f2", ShopID: "shop-1", UpdatedAt: now,
		},
	})
	if err == nil {
		t.Fatalf("expected error when Meili batch sync fails")
	}
	if len(repo.state.processed) != 0 {
		t.Fatalf("processed_events must roll back on Meili failure, got %+v", repo.state.processed)
	}
	if len(repo.state.products) != 0 {
		t.Fatalf("product_embeddings must roll back on Meili failure, got %+v", repo.state.products)
	}
}

func TestHandleProductBatch_EmbedderFailureContinuesKeywordSyncS3(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	repo := newMemProductBatchRepo()
	meiliStub := newStubBatchMeili()
	embStub := &stubBatchEmbedder{fail: true}
	idx := newTestBatchIndexer(repo, meiliStub, embStub)
	defer idx.Stop()

	err := idx.HandleProductBatch(ctx, []ProductBatchEvent{
		{
			EventID: "ev-s3-batch", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-s3", ShopID: "shop-1", Name: "Áo S3", Slug: "ao-s3",
				MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 5, UpdatedAt: now,
			},
		},
	})
	if err != nil {
		t.Fatalf("embedder failure must not fail keyword batch sync (S3): %v", err)
	}
	if _, ok := meiliStub.docs["p-s3"]; !ok {
		t.Fatalf("expected p-s3 indexed in Meili even when embedder failed")
	}
	row := repo.state.products["p-s3"]
	if row.hasEmbedding || row.textHash != "" {
		t.Fatalf("S3: expected empty text_hash and no embedding when embedder fails, got %+v", row)
	}
	if _, ok := repo.state.processed["ev-s3-batch"]; !ok {
		t.Fatalf("expected ev-s3-batch in processed_events")
	}
}

func TestHandleProductBatch_StaleEventsIntraBatchDuplicatesAndRealMeiliClient(t *testing.T) {
	ctx := context.Background()
	t1 := time.Now().UTC().Truncate(time.Second)
	t2 := t1.Add(10 * time.Second)

	var (
		mu             sync.Mutex
		upsertReqCount int
		deleteReqCount int
		sentUpsertIDs  []string
		sentDeleteIDs  []string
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
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"taskUid":2,"indexUid":"products","status":"enqueued","type":"settingsUpdate"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/indexes/products/documents":
			var docs []meili.ProductDoc
			_ = json.NewDecoder(r.Body).Decode(&docs)
			mu.Lock()
			upsertReqCount++
			for _, d := range docs {
				sentUpsertIDs = append(sentUpsertIDs, d.ID)
			}
			mu.Unlock()
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"taskUid":10,"indexUid":"products","status":"enqueued","type":"documentAdditionOrUpdate"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/indexes/products/documents/delete-batch":
			var ids []string
			_ = json.NewDecoder(r.Body).Decode(&ids)
			mu.Lock()
			deleteReqCount++
			sentDeleteIDs = append(sentDeleteIDs, ids...)
			mu.Unlock()
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"taskUid":11,"indexUid":"products","status":"enqueued","type":"documentDeletion"}`))
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/tasks/"):
			_, _ = w.Write([]byte(`{"uid":1,"indexUid":"products","status":"succeeded","type":"documentAdditionOrUpdate"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	realMeili := meili.NewClient(meili.Options{URL: srv.URL, Timeout: 500 * time.Millisecond})
	if err := realMeili.EnsureConfigured(ctx); err != nil {
		t.Fatalf("EnsureConfigured: %v", err)
	}

	repo := newMemProductBatchRepo()
	// Pre-existing newer row for p-stale at t2.
	repo.state.products["p-stale"] = memProductRow{
		productID: "p-stale", shopID: "shop-1", name: "Newer DB Name",
		status: "APPROVED", deleted: false, sourceUpdatedAt: t2,
	}
	idx := newTestBatchIndexer(repo, realMeili, &stubBatchEmbedder{})
	defer idx.Stop()

	// Permanent payload validation error rejects batch before touching DB or Meili.
	err := idx.HandleProductBatch(ctx, []ProductBatchEvent{
		{
			EventID: "ev-bad-price", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{ProductID: "p-bad", MinPriceVND: -10, Status: "APPROVED", UpdatedAt: t1},
		},
	})
	if !errors.Is(err, ErrPermanentPayload) {
		t.Fatalf("expected ErrPermanentPayload for negative price, got %v", err)
	}

	// Real Meili batch: stale event (t1 < t2) skipped from Meili, intra-batch duplicate event_id ignored,
	// delete(p-live) -> upsert(p-live) stays in upserts, upsert(p-gone) -> delete(p-gone) stays in deletes.
	err = idx.HandleProductBatch(ctx, []ProductBatchEvent{
		{
			EventID: "ev-stale", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-stale", ShopID: "shop-1", Name: "Stale Name", Slug: "stale",
				MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 5, UpdatedAt: t1,
			},
		},
		{
			EventID: "ev-dup-same-batch", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-live", ShopID: "shop-1", UpdatedAt: t1,
		},
		{
			EventID: "ev-live-up", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-live", ShopID: "shop-1", Name: "Live Product", Slug: "live",
				MinPriceVND: 200000, MaxPriceVND: 200000, Status: "APPROVED", TotalStock: 5, UpdatedAt: t2,
			},
		},
		// Redelivered duplicate of ev-dup-same-batch later in the SAME batch must NOT undo ev-live-up!
		{
			EventID: "ev-dup-same-batch", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-live", ShopID: "shop-1", UpdatedAt: t2,
		},
		{
			EventID: "ev-gone-up", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-gone", ShopID: "shop-1", Name: "Gone Product", Slug: "gone",
				MinPriceVND: 150000, MaxPriceVND: 150000, Status: "APPROVED", TotalStock: 5, UpdatedAt: t1,
			},
		},
		{
			EventID: "ev-gone-del", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-gone", ShopID: "shop-1", UpdatedAt: t2,
		},
	})
	if err != nil {
		t.Fatalf("HandleProductBatch real meili failed: %v", err)
	}

	mu.Lock()
	uCnt, dCnt := upsertReqCount, deleteReqCount
	uIDs := append([]string(nil), sentUpsertIDs...)
	dIDs := append([]string(nil), sentDeleteIDs...)
	mu.Unlock()

	if uCnt != 1 || dCnt != 1 {
		t.Fatalf("expected 1 AddDocuments + 1 DeleteDocuments HTTP call, got upsert=%d delete=%d", uCnt, dCnt)
	}
	if !slices.Equal(uIDs, []string{"p-live"}) {
		t.Fatalf("sent upsert IDs = %v, want [p-live] (p-stale must be excluded)", uIDs)
	}
	if !slices.Equal(dIDs, []string{"p-gone"}) {
		t.Fatalf("sent delete IDs = %v, want [p-gone]", dIDs)
	}
	for _, wantEV := range []string{"ev-stale", "ev-dup-same-batch", "ev-live-up", "ev-gone-up", "ev-gone-del"} {
		if _, ok := repo.state.processed[wantEV]; !ok {
			t.Fatalf("processed_events missing %s", wantEV)
		}
	}
}

func TestHandleProductBatch_OutOfOrderCoalescingKeepsNewerAndPrefersDeleteOnTie(t *testing.T) {
	ctx := context.Background()
	t1 := time.Now().UTC().Truncate(time.Second)
	t2 := t1.Add(10 * time.Second)

	repo := newMemProductBatchRepo()
	meiliStub := newStubBatchMeili()
	meiliStub.docs["p-ooo-del"] = meili.ProductDoc{ID: "p-ooo-del", Name: "Old"}
	meiliStub.docs["p-tie-del"] = meili.ProductDoc{ID: "p-tie-del", Name: "Old"}
	idx := newTestBatchIndexer(repo, meiliStub, &stubBatchEmbedder{})
	defer idx.Stop()

	batch := []ProductBatchEvent{
		// Newer delete(t2) followed by older upsert(t1) -> MUST keep delete!
		{
			EventID: "ev-ooo-del", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-ooo-del", ShopID: "shop-1", UpdatedAt: t2,
		},
		{
			EventID: "ev-ooo-old-up", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-ooo-del", ShopID: "shop-1", Name: "Stale Resurrection", Slug: "stale",
				MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 5, UpdatedAt: t1,
			},
		},
		// Equal timestamp delete(t1) followed by upsert(t1) -> MUST prefer delete!
		{
			EventID: "ev-tie-del", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-tie-del", ShopID: "shop-1", UpdatedAt: t1,
		},
		{
			EventID: "ev-tie-up", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-tie-del", ShopID: "shop-1", Name: "Tie Upsert", Slug: "tie",
				MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 5, UpdatedAt: t1,
			},
		},
		// Newer upsert(t2) followed by older delete(t1) -> MUST keep newer upsert!
		{
			EventID: "ev-ooo-new-up", Subject: "product.upserted", Kind: ProductBatchUpsert,
			Upsert: ProductUpsertInput{
				ProductID: "p-ooo-up", ShopID: "shop-1", Name: "Newer Upsert", Slug: "newer",
				MinPriceVND: 250000, MaxPriceVND: 250000, Status: "APPROVED", TotalStock: 3, UpdatedAt: t2,
			},
		},
		{
			EventID: "ev-ooo-old-del", Subject: "product.deleted", Kind: ProductBatchDelete,
			ProductID: "p-ooo-up", ShopID: "shop-1", UpdatedAt: t1,
		},
	}

	if err := idx.HandleProductBatch(ctx, batch); err != nil {
		t.Fatalf("HandleProductBatch failed: %v", err)
	}

	if !repo.state.products["p-ooo-del"].deleted {
		t.Fatalf("H-16: newer delete followed by older upsert must stay deleted")
	}
	if _, ok := meiliStub.docs["p-ooo-del"]; ok {
		t.Fatalf("H-16: p-ooo-del must be removed from Meilisearch")
	}

	if !repo.state.products["p-tie-del"].deleted {
		t.Fatalf("H-16: equal-timestamp delete vs upsert must prefer delete")
	}
	if _, ok := meiliStub.docs["p-tie-del"]; ok {
		t.Fatalf("H-16: p-tie-del must be removed from Meilisearch")
	}

	if repo.state.products["p-ooo-up"].deleted || repo.state.products["p-ooo-up"].name != "Newer Upsert" {
		t.Fatalf("H-16: newer upsert followed by older delete must stay upserted, got %+v", repo.state.products["p-ooo-up"])
	}
	if _, ok := meiliStub.docs["p-ooo-up"]; !ok {
		t.Fatalf("H-16: p-ooo-up must be present in Meilisearch")
	}
}

func TestHandleProductBatch_ReconcilesSuspendedShopAlreadyCachedAsActive(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	t.Run("updates unversioned cached ACTIVE shop to SUSPENDED without GetShopInternal", func(t *testing.T) {
		repo := newMemProductBatchRepo()
		repo.state.shops["shop-existing"] = db.SearchShop{
			ShopID: "shop-existing", Name: "Shop Existing", Slug: "shop-existing", Status: "ACTIVE", StatusVersion: 0,
		}
		meiliStub := newStubBatchMeili()
		idx := newTestBatchIndexer(repo, meiliStub, &stubBatchEmbedder{})
		defer idx.Stop()

		err := idx.HandleProductBatch(ctx, []ProductBatchEvent{
			{
				EventID: "ev-susp-1", Subject: "product.upserted", Kind: ProductBatchUpsert,
				Upsert: ProductUpsertInput{
					ProductID: "p-susp-1", ShopID: "shop-existing", Name: "Item", Slug: "item",
					MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 2,
					ShopSuspended: true, UpdatedAt: now,
				},
			},
		})
		if err != nil {
			t.Fatalf("HandleProductBatch failed: %v", err)
		}
		if got := repo.state.shops["shop-existing"].Status; got != "SUSPENDED" {
			t.Fatalf("M-21: expected shop-existing status SUSPENDED, got %q", got)
		}
	})

	t.Run("refreshes authoritative status via GetShopInternal when available", func(t *testing.T) {
		repo := newMemProductBatchRepo()
		repo.state.shops["shop-auth"] = db.SearchShop{
			ShopID: "shop-auth", Name: "Old Name", Slug: "old", Status: "ACTIVE", StatusVersion: 2,
		}
		meiliStub := newStubBatchMeili()
		svcMgr, err := authtest.NewServiceManager("search-service", "test-secret", auth.ServiceTokenTTL)
		if err != nil {
			t.Fatalf("NewServiceManager: %v", err)
		}
		userClient := &pagedUserClient{
			internalByID: map[string]*userv1.Shop{
				"shop-auth": {
					Id:            "shop-auth",
					Name:          "Suspended Shop Auth",
					Slug:          "suspended-shop-auth",
					Status:        userv1.ShopStatus_SHOP_STATUS_SUSPENDED,
					StatusVersion: 9,
				},
			},
		}
		idx := New(context.Background(), nil, meiliStub, &stubBatchEmbedder{}, nil, userClient, svcMgr, slog.New(slog.NewTextHandler(io.Discard, nil)))
		idx.batchRepo = repo
		defer idx.Stop()

		err = idx.HandleProductBatch(ctx, []ProductBatchEvent{
			{
				EventID: "ev-susp-auth", Subject: "product.upserted", Kind: ProductBatchUpsert,
				Upsert: ProductUpsertInput{
					ProductID: "p-susp-auth", ShopID: "shop-auth", Name: "Item", Slug: "item",
					MinPriceVND: 100000, MaxPriceVND: 100000, Status: "APPROVED", TotalStock: 2,
					ShopSuspended: true, UpdatedAt: now,
				},
			},
		})
		if err != nil {
			t.Fatalf("HandleProductBatch failed: %v", err)
		}
		got := repo.state.shops["shop-auth"]
		if got.Status != "SUSPENDED" || got.StatusVersion != 9 || got.Name != "Suspended Shop Auth" {
			t.Fatalf("M-21: expected authoritative GetShopInternal update, got %+v", got)
		}
		if userClient.getShopInternalCalls != 1 {
			t.Fatalf("expected 1 GetShopInternal call, got %d", userClient.getShopInternalCalls)
		}
	})
}
