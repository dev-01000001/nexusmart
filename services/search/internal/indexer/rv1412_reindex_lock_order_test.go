package indexer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/store"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type rv1412LockTrackingTx struct {
	products  map[string]memReindexRow
	lockOrder *[]string
	lockCalls *int
}

func (tx *rv1412LockTrackingTx) UpsertShopMetadata(context.Context, db.UpsertShopMetadataParams) error {
	return nil
}

func (tx *rv1412LockTrackingTx) UpsertSuspendedShop(context.Context, string) error {
	return nil
}

func (tx *rv1412LockTrackingTx) LockLiveProductsForMeiliRefresh(_ context.Context, productIDs []string) ([]db.LockLiveProductsForMeiliRefreshRow, error) {
	if tx.lockCalls != nil {
		*tx.lockCalls++
	}
	// Mirror PostgreSQL LockLiveProductsForMeiliRefresh:
	// WHERE product_id = ANY($1) AND deleted = FALSE AND status IN ('APPROVED', 'OUT_OF_STOCK')
	// ORDER BY product_id ASC FOR UPDATE.
	sorted := append([]string(nil), productIDs...)
	sort.Strings(sorted)
	seen := make(map[string]struct{}, len(sorted))
	out := make([]db.LockLiveProductsForMeiliRefreshRow, 0, len(sorted))
	for _, id := range sorted {
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		p, ok := tx.products[id]
		if !ok || p.deleted || (p.status != "APPROVED" && p.status != "OUT_OF_STOCK") {
			continue
		}
		*tx.lockOrder = append(*tx.lockOrder, "LOCK:"+p.productID)
		out = append(out, db.LockLiveProductsForMeiliRefreshRow{
			ProductID:           p.productID,
			ShopID:              p.shopID,
			CategoryID:          p.categoryID,
			CategoryAncestorIDs: p.categoryAncestorIDs,
			Name:                p.name,
			NameFolded:          p.nameFolded,
			Slug:                p.slug,
			Description:         p.description,
			ThumbnailURL:        p.thumbnailURL,
			MinPriceVND:         p.minPriceVND,
			MaxPriceVND:         p.maxPriceVND,
			EffectivePriceVnd:   p.effectivePriceVND,
			OriginalPriceVnd:    p.originalPriceVND,
			Status:              p.status,
			RatingAvgX100:       p.ratingAvgX100,
			ReviewCount:         p.reviewCount,
			InStock:             p.inStock,
			SKUCount:            p.skuCount,
			SKUCodes:            p.skuCodes,
			SKUAttributesText:   p.skuAttributesText,
			SKUIDs:              p.skuIDs,
			DefaultSKUID:        p.defaultSKUID,
			Colors:              p.colors,
			ColorsFolded:        p.colorsFolded,
			ColorCodes:          p.colorCodes,
			Sizes:               p.sizes,
			SizesFolded:         p.sizesFolded,
			Deleted:             p.deleted,
			TextHash:            p.textHash,
			SourceUpdatedAt:     p.sourceUpdatedAt,
			UpdatedAt:           p.sourceUpdatedAt,
		})
	}
	return out, nil
}

func (tx *rv1412LockTrackingTx) UpsertProductFromReindex(_ context.Context, arg db.UpsertProductFromReindexParams) (int64, error) {
	*tx.lockOrder = append(*tx.lockOrder, "UPSERT_LOCK:"+arg.ProductID)
	cur, ok := tx.products[arg.ProductID]
	if ok {
		canUpdate := (!cur.deleted && !arg.SourceUpdatedAt.Before(cur.sourceUpdatedAt)) ||
			(cur.deleted && arg.SourceUpdatedAt.After(cur.sourceUpdatedAt))
		if !canUpdate {
			return 0, nil
		}
	}
	tx.products[arg.ProductID] = memReindexRow{
		productID:           arg.ProductID,
		shopID:              arg.ShopID,
		categoryID:          arg.CategoryID,
		categoryAncestorIDs: arg.CategoryAncestorIDs,
		name:                arg.Name,
		nameFolded:          arg.NameFolded,
		slug:                arg.Slug,
		description:         arg.Description,
		thumbnailURL:        arg.ThumbnailURL,
		minPriceVND:         arg.MinPriceVND,
		maxPriceVND:         arg.MaxPriceVND,
		effectivePriceVND:   cur.effectivePriceVND,
		originalPriceVND:    cur.originalPriceVND,
		status:              arg.Status,
		ratingAvgX100:       arg.RatingAvgX100,
		reviewCount:         arg.ReviewCount,
		inStock:             arg.InStock,
		skuCount:            arg.SKUCount,
		skuCodes:            arg.SKUCodes,
		skuAttributesText:   arg.SKUAttributesText,
		skuIDs:              arg.SKUIDs,
		defaultSKUID:        arg.DefaultSKUID,
		colors:              arg.Colors,
		colorsFolded:        arg.ColorsFolded,
		colorCodes:          arg.ColorCodes,
		sizes:               arg.Sizes,
		sizesFolded:         arg.SizesFolded,
		deleted:             false,
		sourceUpdatedAt:     arg.SourceUpdatedAt,
	}
	return 1, nil
}

func (tx *rv1412LockTrackingTx) GetProductDiscountPricesBatch(_ context.Context, productIDs []string) ([]db.GetProductDiscountPricesBatchRow, error) {
	out := make([]db.GetProductDiscountPricesBatchRow, 0, len(productIDs))
	for _, id := range productIDs {
		p, ok := tx.products[id]
		if !ok || p.deleted {
			continue
		}
		out = append(out, db.GetProductDiscountPricesBatchRow{
			ProductID:         p.productID,
			EffectivePriceVnd: p.effectivePriceVND,
			OriginalPriceVnd:  p.originalPriceVND,
		})
	}
	return out, nil
}

type rv1412LockTrackingRepo struct {
	products     map[string]memReindexRow
	beforeTxHook func(products map[string]memReindexRow)
	lockOrder    []string
	lockCalls    int
}

func (r *rv1412LockTrackingRepo) GetProductEmbeddingStatesBatch(_ context.Context, productIDs []string) ([]db.GetProductEmbeddingStatesBatchRow, error) {
	out := make([]db.GetProductEmbeddingStatesBatchRow, 0, len(productIDs))
	for _, id := range productIDs {
		if p, ok := r.products[id]; ok {
			out = append(out, db.GetProductEmbeddingStatesBatchRow{
				ProductID:       p.productID,
				TextHash:        p.textHash,
				Deleted:         p.deleted,
				SourceUpdatedAt: p.sourceUpdatedAt,
				HasEmbedding:    p.hasEmbedding,
			})
		}
	}
	return out, nil
}

func (r *rv1412LockTrackingRepo) WithTx(_ context.Context, fn func(tx reindexBatchTx) error) error {
	if r.beforeTxHook != nil {
		r.beforeTxHook(r.products)
		r.beforeTxHook = nil
	}
	return fn(&rv1412LockTrackingTx{
		products:  r.products,
		lockOrder: &r.lockOrder,
		lockCalls: &r.lockCalls,
	})
}

func assertMonotonicAscendingLocks(t *testing.T, lockOrder []string) {
	t.Helper()
	var prevID string
	for i, entry := range lockOrder {
		_, id, ok := strings.Cut(entry, ":")
		if !ok {
			t.Fatalf("malformed lock entry[%d]: %q", i, entry)
		}
		if prevID != "" && id < prevID {
			t.Fatalf("row lock order inverted at index %d: acquired %q after %q (full sequence: %v)",
				i, entry, lockOrder[i-1], lockOrder)
		}
		prevID = id
	}
}

func TestRV1412_ReindexBatchPreservesAscendingRowLockOrder(t *testing.T) {
	t0 := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Minute)
	t2 := t0.Add(2 * time.Minute)

	t.Run("deleted_lower_before_refresh_higher", func(t *testing.T) {
		repo := &rv1412LockTrackingRepo{
			products: map[string]memReindexRow{
				"prod-001": {
					productID: "prod-001", shopID: "shop-1", categoryID: "cat-1",
					name: "Deleted Product 1", status: "APPROVED", deleted: true, sourceUpdatedAt: t0,
				},
				"prod-002": {
					productID: "prod-002", shopID: "shop-1", categoryID: "cat-1",
					name: "Live Reviewed Product 2", minPriceVND: 20000, maxPriceVND: 20000,
					status: "APPROVED", ratingAvgX100: 500, reviewCount: 4, inStock: true,
					deleted: false, sourceUpdatedAt: t2,
				},
			},
		}
		meiliStub := newStubBatchMeili()
		idx := &Indexer{
			reindexRepo: repo,
			meili:       meiliStub,
			logger:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		}
		items := []*productv1.IndexableProduct{
			{
				Id: "prod-001", ShopId: "shop-1", CategoryId: "cat-1",
				Name: "Resurrected Product 1", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				MinPriceVnd: 10000, MaxPriceVnd: 10000, TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
			{
				Id: "prod-002", ShopId: "shop-1", CategoryId: "cat-1",
				Name: "Stale Snapshot 2", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				MinPriceVnd: 20000, MaxPriceVnd: 20000, TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
		}

		indexed, _, err := idx.processReindexBatch(context.Background(), items, ReindexOptions{ReindexProducts: true}, nil, nil)
		if err != nil {
			t.Fatalf("processReindexBatch: %v", err)
		}
		t.Logf("observed row lock sequence: %v", repo.lockOrder)
		assertMonotonicAscendingLocks(t, repo.lockOrder)

		want := []string{"UPSERT_LOCK:prod-001", "LOCK:prod-002"}
		if len(repo.lockOrder) != len(want) || repo.lockOrder[0] != want[0] || repo.lockOrder[1] != want[1] {
			t.Fatalf("lock order = %v, want %v", repo.lockOrder, want)
		}
		if indexed != 2 {
			t.Fatalf("indexed = %d, want 2", indexed)
		}
		if repo.products["prod-001"].deleted || !repo.products["prod-001"].sourceUpdatedAt.Equal(t1) {
			t.Fatalf("prod-001 was not resurrected at t1: %+v", repo.products["prod-001"])
		}
		if !repo.products["prod-002"].sourceUpdatedAt.Equal(t2) || meiliStub.docs["prod-002"].Name != "Live Reviewed Product 2" {
			t.Fatalf("prod-002 live refresh was clobbered: pg=%+v meili=%+v", repo.products["prod-002"], meiliStub.docs["prod-002"])
		}
	})

	t.Run("missing_lower_before_refresh_higher", func(t *testing.T) {
		repo := &rv1412LockTrackingRepo{
			products: map[string]memReindexRow{
				// prod-001 does not exist yet in product_embeddings.
				"prod-002": {
					productID: "prod-002", shopID: "shop-1", categoryID: "cat-1",
					name: "Live Reviewed Product 2", minPriceVND: 20000, maxPriceVND: 20000,
					status: "APPROVED", ratingAvgX100: 500, reviewCount: 4, inStock: true,
					deleted: false, sourceUpdatedAt: t2,
				},
			},
		}
		meiliStub := newStubBatchMeili()
		idx := &Indexer{
			reindexRepo: repo,
			meili:       meiliStub,
			logger:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		}
		items := []*productv1.IndexableProduct{
			{
				Id: "prod-001", ShopId: "shop-1", CategoryId: "cat-1",
				Name: "Brand New Product 1", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				MinPriceVnd: 10000, MaxPriceVnd: 10000, TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
			{
				Id: "prod-002", ShopId: "shop-1", CategoryId: "cat-1",
				Name: "Stale Snapshot 2", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				MinPriceVnd: 20000, MaxPriceVnd: 20000, TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
		}

		indexed, _, err := idx.processReindexBatch(context.Background(), items, ReindexOptions{ReindexProducts: true}, nil, nil)
		if err != nil {
			t.Fatalf("processReindexBatch: %v", err)
		}
		t.Logf("observed row lock sequence: %v", repo.lockOrder)
		assertMonotonicAscendingLocks(t, repo.lockOrder)

		want := []string{"UPSERT_LOCK:prod-001", "LOCK:prod-002"}
		if len(repo.lockOrder) != len(want) || repo.lockOrder[0] != want[0] || repo.lockOrder[1] != want[1] {
			t.Fatalf("lock order = %v, want %v", repo.lockOrder, want)
		}
		if indexed != 2 {
			t.Fatalf("indexed = %d, want 2", indexed)
		}
		if meiliStub.docs["prod-001"].Name != "Brand New Product 1" {
			t.Fatalf("prod-001 not pushed to Meilisearch: %+v", meiliStub.docs["prod-001"])
		}
		if meiliStub.docs["prod-002"].Name != "Live Reviewed Product 2" {
			t.Fatalf("prod-002 live refresh was clobbered: %+v", meiliStub.docs["prod-002"])
		}
	})

	t.Run("nonpublic_lower_before_refresh_higher", func(t *testing.T) {
		repo := &rv1412LockTrackingRepo{
			products: map[string]memReindexRow{
				"prod-001": {
					productID: "prod-001", shopID: "shop-1", categoryID: "cat-1",
					name: "Draft Product 1", status: "DRAFT", deleted: false, sourceUpdatedAt: t0,
				},
				"prod-002": {
					productID: "prod-002", shopID: "shop-1", categoryID: "cat-1",
					name: "Live Reviewed Product 2", minPriceVND: 20000, maxPriceVND: 20000,
					status: "APPROVED", deleted: false, sourceUpdatedAt: t2,
				},
			},
		}
		idx := &Indexer{
			reindexRepo: repo,
			logger:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		}
		items := []*productv1.IndexableProduct{
			{
				Id: "prod-001", ShopId: "shop-1", CategoryId: "cat-1",
				Name: "Approved Product 1", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				MinPriceVnd: 10000, MaxPriceVnd: 10000, TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
			{
				Id: "prod-002", ShopId: "shop-1", CategoryId: "cat-1",
				Name: "Stale Snapshot 2", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				MinPriceVnd: 20000, MaxPriceVnd: 20000, TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
		}

		if _, _, err := idx.processReindexBatch(context.Background(), items, ReindexOptions{ReindexProducts: true}, nil, nil); err != nil {
			t.Fatalf("processReindexBatch: %v", err)
		}
		t.Logf("observed row lock sequence: %v", repo.lockOrder)
		assertMonotonicAscendingLocks(t, repo.lockOrder)

		want := []string{"UPSERT_LOCK:prod-001", "LOCK:prod-002"}
		if len(repo.lockOrder) != len(want) || repo.lockOrder[0] != want[0] || repo.lockOrder[1] != want[1] {
			t.Fatalf("lock order = %v, want %v", repo.lockOrder, want)
		}
	})

	t.Run("mixed_interleaved_batches_contiguous_refresh_runs", func(t *testing.T) {
		repo := &rv1412LockTrackingRepo{
			products: map[string]memReindexRow{
				"prod-001": {productID: "prod-001", shopID: "shop-1", categoryID: "cat-1", name: "Tomb 1", status: "APPROVED", deleted: true, sourceUpdatedAt: t0},
				"prod-002": {productID: "prod-002", shopID: "shop-1", categoryID: "cat-1", name: "Live 2", status: "APPROVED", minPriceVND: 20000, maxPriceVND: 20000, inStock: true, sourceUpdatedAt: t2},
				"prod-003": {productID: "prod-003", shopID: "shop-1", categoryID: "cat-1", name: "Live 3", status: "APPROVED", minPriceVND: 30000, maxPriceVND: 30000, inStock: true, sourceUpdatedAt: t2},
				// prod-004 is missing (brand-new insert).
				"prod-005": {productID: "prod-005", shopID: "shop-1", categoryID: "cat-1", name: "Initial 5", status: "APPROVED", minPriceVND: 50000, maxPriceVND: 50000, inStock: true, sourceUpdatedAt: t1},
				"prod-006": {productID: "prod-006", shopID: "shop-1", categoryID: "cat-1", name: "Live 6", status: "APPROVED", minPriceVND: 60000, maxPriceVND: 60000, inStock: true, sourceUpdatedAt: t2},
				"prod-007": {productID: "prod-007", shopID: "shop-1", categoryID: "cat-1", name: "Live 7", status: "APPROVED", minPriceVND: 70000, maxPriceVND: 70000, inStock: true, sourceUpdatedAt: t2},
			},
			// Simulate concurrent live update to prod-005 between state load and WithTx (triggers rows == 0 inline refresh).
			beforeTxHook: func(products map[string]memReindexRow) {
				p5 := products["prod-005"]
				p5.name = "Concurrent Live 5"
				p5.sourceUpdatedAt = t2
				products["prod-005"] = p5
			},
		}
		meiliStub := newStubBatchMeili()
		idx := &Indexer{
			reindexRepo: repo,
			meili:       meiliStub,
			logger:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		}
		items := []*productv1.IndexableProduct{
			{Id: "prod-001", ShopId: "shop-1", CategoryId: "cat-1", Name: "Snap 1", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, MinPriceVnd: 10000, MaxPriceVnd: 10000, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
			{Id: "prod-002", ShopId: "shop-1", CategoryId: "cat-1", Name: "Snap 2", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, MinPriceVnd: 20000, MaxPriceVnd: 20000, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
			{Id: "prod-003", ShopId: "shop-1", CategoryId: "cat-1", Name: "Snap 3", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, MinPriceVnd: 30000, MaxPriceVnd: 30000, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
			{Id: "prod-004", ShopId: "shop-1", CategoryId: "cat-1", Name: "Snap 4", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, MinPriceVnd: 40000, MaxPriceVnd: 40000, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
			{Id: "prod-005", ShopId: "shop-1", CategoryId: "cat-1", Name: "Snap 5", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, MinPriceVnd: 50000, MaxPriceVnd: 50000, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
			{Id: "prod-006", ShopId: "shop-1", CategoryId: "cat-1", Name: "Snap 6", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, MinPriceVnd: 60000, MaxPriceVnd: 60000, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
			{Id: "prod-007", ShopId: "shop-1", CategoryId: "cat-1", Name: "Snap 7", Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED, MinPriceVnd: 70000, MaxPriceVnd: 70000, TotalStock: 5, UpdatedAt: timestamppb.New(t1)},
		}

		indexed, _, err := idx.processReindexBatch(context.Background(), items, ReindexOptions{ReindexProducts: true}, nil, nil)
		if err != nil {
			t.Fatalf("processReindexBatch: %v", err)
		}
		t.Logf("observed row lock sequence: %v (lockCalls=%d)", repo.lockOrder, repo.lockCalls)
		assertMonotonicAscendingLocks(t, repo.lockOrder)

		wantOrder := []string{
			"UPSERT_LOCK:prod-001",
			"LOCK:prod-002",
			"LOCK:prod-003",
			"UPSERT_LOCK:prod-004",
			"UPSERT_LOCK:prod-005",
			"LOCK:prod-005",
			"LOCK:prod-006",
			"LOCK:prod-007",
		}
		if len(repo.lockOrder) != len(wantOrder) {
			t.Fatalf("lock order = %v, want %v", repo.lockOrder, wantOrder)
		}
		for i := range wantOrder {
			if repo.lockOrder[i] != wantOrder[i] {
				t.Fatalf("lockOrder[%d] = %q, want %q (full: %v)", i, repo.lockOrder[i], wantOrder[i], repo.lockOrder)
			}
		}
		// Two contiguous refresh runs ([prod-002, prod-003] and [prod-006, prod-007]) + one raced inline lock ([prod-005]).
		if repo.lockCalls != 3 {
			t.Fatalf("lockCalls = %d, want 3", repo.lockCalls)
		}
		if indexed != 7 {
			t.Fatalf("indexed = %d, want 7", indexed)
		}
		if meiliStub.docs["prod-005"].Name != "Concurrent Live 5" {
			t.Fatalf("raced prod-005 not refreshed from live PG: %+v", meiliStub.docs["prod-005"])
		}
	})
}

type hookedPGReindexBatchRepo struct {
	store                 *store.Store
	afterLockLiveProducts func(productIDs []string)
	afterUpsertProduct    func(productID string)
}

func (r *hookedPGReindexBatchRepo) GetProductEmbeddingStatesBatch(ctx context.Context, productIDs []string) ([]db.GetProductEmbeddingStatesBatchRow, error) {
	return r.store.Queries().GetProductEmbeddingStatesBatch(ctx, productIDs)
}

func (r *hookedPGReindexBatchRepo) WithTx(ctx context.Context, fn func(tx reindexBatchTx) error) error {
	return r.store.WithTx(ctx, func(q *db.Queries, _ pgx.Tx) error {
		return fn(&hookedPGReindexBatchTx{
			q:                     q,
			afterLockLiveProducts: r.afterLockLiveProducts,
			afterUpsertProduct:    r.afterUpsertProduct,
		})
	})
}

type hookedPGReindexBatchTx struct {
	q                     *db.Queries
	afterLockLiveProducts func(productIDs []string)
	afterUpsertProduct    func(productID string)
	lockHookFired         bool
	upsertHookFired       bool
}

func (tx *hookedPGReindexBatchTx) UpsertShopMetadata(ctx context.Context, arg db.UpsertShopMetadataParams) error {
	return tx.q.UpsertShopMetadata(ctx, arg)
}

func (tx *hookedPGReindexBatchTx) UpsertSuspendedShop(ctx context.Context, shopID string) error {
	return tx.q.UpsertSuspendedShop(ctx, shopID)
}

func (tx *hookedPGReindexBatchTx) UpsertProductFromReindex(ctx context.Context, arg db.UpsertProductFromReindexParams) (int64, error) {
	rows, err := tx.q.UpsertProductFromReindex(ctx, arg)
	if err == nil && !tx.upsertHookFired && tx.afterUpsertProduct != nil {
		tx.upsertHookFired = true
		tx.afterUpsertProduct(arg.ProductID)
	}
	return rows, err
}

func (tx *hookedPGReindexBatchTx) LockLiveProductsForMeiliRefresh(ctx context.Context, productIDs []string) ([]db.LockLiveProductsForMeiliRefreshRow, error) {
	rows, err := tx.q.LockLiveProductsForMeiliRefresh(ctx, productIDs)
	if err == nil && !tx.lockHookFired && tx.afterLockLiveProducts != nil {
		tx.lockHookFired = true
		tx.afterLockLiveProducts(productIDs)
	}
	return rows, err
}

func (tx *hookedPGReindexBatchTx) GetProductDiscountPricesBatch(ctx context.Context, productIDs []string) ([]db.GetProductDiscountPricesBatchRow, error) {
	return tx.q.GetProductDiscountPricesBatch(ctx, productIDs)
}

func waitForPGLockWaitOrDone(ctx context.Context, pool *pgxpool.Pool, done <-chan struct{}, timeout time.Duration) {
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-done:
			return
		case <-ctx.Done():
			return
		case <-deadline.C:
			return
		case <-ticker.C:
			var waiting bool
			err := pool.QueryRow(ctx, `
				SELECT EXISTS(
					SELECT 1
					FROM pg_stat_activity
					WHERE datname = current_database()
					  AND pid <> pg_backend_pid()
					  AND state = 'active'
					  AND wait_event_type = 'Lock'
				)
			`).Scan(&waiting)
			if err == nil && waiting {
				return
			}
		}
	}
}

func assertNoPGDeadlockOrError(t *testing.T, label string, err error) {
	t.Helper()
	if err == nil {
		return
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "40P01" {
		t.Fatalf("%s hit PostgreSQL deadlock (40P01): %v", label, err)
	}
	t.Fatalf("%s failed: %v", label, err)
}

func TestRV1412_PG_ReindexBatchConcurrentWritersNoDeadlock(t *testing.T) {
	dbURL := strings.TrimSpace(os.Getenv("TEST_SEARCH_DB_URL"))
	if dbURL == "" {
		t.Skip("TEST_SEARCH_DB_URL not set; run via TEST_WITH_SEARCH_DB=1 bash scripts/test-db.sh --run ...")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pool, err := store.OpenPool(ctx, dbURL)
	if err != nil {
		t.Fatalf("OpenPool: %v", err)
	}
	t.Cleanup(pool.Close)
	st := store.New(pool)

	t0 := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Minute)
	t2 := t0.Add(2 * time.Minute)
	t3 := t0.Add(3 * time.Minute)

	newTestIDs := func(t *testing.T) (prod1, prod2, shopID, catID, evPrefix string) {
		t.Helper()
		suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
		prod1 = fmt.Sprintf("prod-rv1412-%s-001", suffix)
		prod2 = fmt.Sprintf("prod-rv1412-%s-002", suffix)
		shopID = "shop-rv1412-" + suffix
		catID = "cat-rv1412-" + suffix
		evPrefix = "ev-rv1412-" + suffix
		t.Cleanup(func() {
			bg := context.Background()
			_, _ = pool.Exec(bg, `DELETE FROM product_embeddings WHERE product_id = ANY($1::text[])`, []string{prod1, prod2})
			_, _ = pool.Exec(bg, `DELETE FROM search_categories WHERE category_id = $1`, catID)
			_, _ = pool.Exec(bg, `DELETE FROM search_shops WHERE shop_id = $1`, shopID)
			_, _ = pool.Exec(bg, `DELETE FROM processed_events WHERE event_id LIKE $1`, evPrefix+"%")
		})
		return prod1, prod2, shopID, catID, evPrefix
	}

	t.Run("deleted_lower_before_refresh_higher_with_shop_discount", func(t *testing.T) {
		prod1, prod2, shopID, catID, evPrefix := newTestIDs(t)
		meiliStub := newStubBatchMeili()
		idx := New(ctx, st, meiliStub, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.HandleProductDeleted(ctx, evPrefix+"-seed-del1", prod1, shopID, t0); err != nil {
			t.Fatalf("seed tombstone prod1: %v", err)
		}
		if err := idx.HandleProductUpserted(ctx, evPrefix+"-seed-live2", ProductUpsertInput{
			ProductID: prod2, ShopID: shopID, CategoryID: catID,
			Name: "Live Reviewed 2", Slug: prod2, MinPriceVND: 200000, MaxPriceVND: 200000,
			Status: "APPROVED", RatingAvgX100: 500, ReviewCount: 4, TotalStock: 10, UpdatedAt: t2,
		}); err != nil {
			t.Fatalf("seed live prod2: %v", err)
		}

		var (
			wg      sync.WaitGroup
			txCErr  error
			txBErr  error
			bgDone  = make(chan struct{})
			started sync.Once
		)
		idx.reindexRepo = &hookedPGReindexBatchRepo{
			store: st,
			afterLockLiveProducts: func(_ []string) {
				started.Do(func() {
					wg.Add(1)
					go func() {
						defer wg.Done()
						defer close(bgDone)
						txCErr = idx.HandleProductUpserted(ctx, evPrefix+"-live-resurrect1", ProductUpsertInput{
							ProductID: prod1, ShopID: shopID, CategoryID: catID,
							Name: "Live Resurrected 1", Slug: prod1, MinPriceVND: 120000, MaxPriceVND: 120000,
							Status: "APPROVED", TotalStock: 10, UpdatedAt: t2,
						})
						if txCErr != nil {
							return
						}
						txBErr = idx.HandleShopDiscountChanged(ctx, evPrefix+"-shop-disc", ShopDiscountChangedInput{
							ProgramID:  "prog-" + evPrefix,
							ShopID:     shopID,
							Action:     "ACTIVATED",
							Version:    1,
							OccurredAt: t3,
							Products: []ShopDiscountProductInput{
								{ProductID: prod1, EffectivePriceVND: 99000, OriginalPriceVND: 120000},
								{ProductID: prod2, EffectivePriceVND: 149000, OriginalPriceVND: 200000},
							},
						})
					}()
					waitForPGLockWaitOrDone(ctx, pool, bgDone, 2*time.Second)
				})
			},
		}

		items := []*productv1.IndexableProduct{
			{
				Id: prod1, ShopId: shopID, CategoryId: catID, Name: "Snapshot 1", Slug: prod1,
				MinPriceVnd: 100000, MaxPriceVnd: 100000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
			{
				Id: prod2, ShopId: shopID, CategoryId: catID, Name: "Stale Snapshot 2", Slug: prod2,
				MinPriceVnd: 200000, MaxPriceVnd: 200000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
		}

		indexed, _, txAErr := idx.processReindexBatch(ctx, items, ReindexOptions{ReindexProducts: true}, nil, nil)
		wg.Wait()

		assertNoPGDeadlockOrError(t, "processReindexBatch (Tx A)", txAErr)
		assertNoPGDeadlockOrError(t, "HandleProductUpserted (Tx C)", txCErr)
		assertNoPGDeadlockOrError(t, "HandleShopDiscountChanged (Tx B)", txBErr)
		if indexed != 2 {
			t.Fatalf("indexed = %d, want 2", indexed)
		}

		var (
			p1Deleted   bool
			p1Name      string
			p1EffPrice  int64
			p1UpdatedAt time.Time
			p2Name      string
			p2EffPrice  int64
			p2UpdatedAt time.Time
		)
		if err := pool.QueryRow(ctx,
			`SELECT deleted, name, effective_price_vnd, source_updated_at FROM product_embeddings WHERE product_id = $1`, prod1,
		).Scan(&p1Deleted, &p1Name, &p1EffPrice, &p1UpdatedAt); err != nil {
			t.Fatalf("query prod1: %v", err)
		}
		if p1Deleted || p1Name != "Live Resurrected 1" || p1EffPrice != 99000 || !p1UpdatedAt.UTC().Equal(t2) {
			t.Fatalf("prod1 final state mismatch: deleted=%v name=%q eff=%d updated=%v", p1Deleted, p1Name, p1EffPrice, p1UpdatedAt)
		}
		if err := pool.QueryRow(ctx,
			`SELECT name, effective_price_vnd, source_updated_at FROM product_embeddings WHERE product_id = $1`, prod2,
		).Scan(&p2Name, &p2EffPrice, &p2UpdatedAt); err != nil {
			t.Fatalf("query prod2: %v", err)
		}
		if p2Name != "Live Reviewed 2" || p2EffPrice != 149000 || !p2UpdatedAt.UTC().Equal(t2) {
			t.Fatalf("prod2 final state mismatch: name=%q eff=%d updated=%v", p2Name, p2EffPrice, p2UpdatedAt)
		}
	})

	t.Run("missing_lower_before_refresh_higher_with_shop_discount", func(t *testing.T) {
		prod1, prod2, shopID, catID, evPrefix := newTestIDs(t)
		meiliStub := newStubBatchMeili()
		idx := New(ctx, st, meiliStub, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		// prod1 is intentionally NOT seeded in product_embeddings yet.
		if err := idx.HandleProductUpserted(ctx, evPrefix+"-seed-live2", ProductUpsertInput{
			ProductID: prod2, ShopID: shopID, CategoryID: catID,
			Name: "Live Reviewed 2", Slug: prod2, MinPriceVND: 200000, MaxPriceVND: 200000,
			Status: "APPROVED", RatingAvgX100: 500, ReviewCount: 4, TotalStock: 10, UpdatedAt: t2,
		}); err != nil {
			t.Fatalf("seed live prod2: %v", err)
		}

		var (
			wg      sync.WaitGroup
			txCErr  error
			txBErr  error
			bgDone  = make(chan struct{})
			started sync.Once
		)
		idx.reindexRepo = &hookedPGReindexBatchRepo{
			store: st,
			afterLockLiveProducts: func(_ []string) {
				started.Do(func() {
					wg.Add(1)
					go func() {
						defer wg.Done()
						defer close(bgDone)
						txCErr = idx.HandleProductUpserted(ctx, evPrefix+"-live-insert1", ProductUpsertInput{
							ProductID: prod1, ShopID: shopID, CategoryID: catID,
							Name: "Live Inserted 1", Slug: prod1, MinPriceVND: 130000, MaxPriceVND: 130000,
							Status: "APPROVED", TotalStock: 10, UpdatedAt: t2,
						})
						if txCErr != nil {
							return
						}
						txBErr = idx.HandleShopDiscountChanged(ctx, evPrefix+"-shop-disc", ShopDiscountChangedInput{
							ProgramID:  "prog-" + evPrefix,
							ShopID:     shopID,
							Action:     "ACTIVATED",
							Version:    1,
							OccurredAt: t3,
							Products: []ShopDiscountProductInput{
								{ProductID: prod1, EffectivePriceVND: 105000, OriginalPriceVND: 130000},
								{ProductID: prod2, EffectivePriceVND: 149000, OriginalPriceVND: 200000},
							},
						})
					}()
					waitForPGLockWaitOrDone(ctx, pool, bgDone, 2*time.Second)
				})
			},
		}

		items := []*productv1.IndexableProduct{
			{
				Id: prod1, ShopId: shopID, CategoryId: catID, Name: "Snapshot New 1", Slug: prod1,
				MinPriceVnd: 100000, MaxPriceVnd: 100000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
			{
				Id: prod2, ShopId: shopID, CategoryId: catID, Name: "Stale Snapshot 2", Slug: prod2,
				MinPriceVnd: 200000, MaxPriceVnd: 200000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
		}

		indexed, _, txAErr := idx.processReindexBatch(ctx, items, ReindexOptions{ReindexProducts: true}, nil, nil)
		wg.Wait()

		assertNoPGDeadlockOrError(t, "processReindexBatch (Tx A)", txAErr)
		assertNoPGDeadlockOrError(t, "HandleProductUpserted (Tx C)", txCErr)
		assertNoPGDeadlockOrError(t, "HandleShopDiscountChanged (Tx B)", txBErr)
		if indexed != 2 {
			t.Fatalf("indexed = %d, want 2", indexed)
		}

		var (
			p1Name     string
			p1EffPrice int64
			p2Name     string
			p2EffPrice int64
		)
		if err := pool.QueryRow(ctx,
			`SELECT name, effective_price_vnd FROM product_embeddings WHERE product_id = $1`, prod1,
		).Scan(&p1Name, &p1EffPrice); err != nil {
			t.Fatalf("query prod1: %v", err)
		}
		if p1Name != "Live Inserted 1" || p1EffPrice != 105000 {
			t.Fatalf("prod1 final state mismatch: name=%q eff=%d", p1Name, p1EffPrice)
		}
		if err := pool.QueryRow(ctx,
			`SELECT name, effective_price_vnd FROM product_embeddings WHERE product_id = $1`, prod2,
		).Scan(&p2Name, &p2EffPrice); err != nil {
			t.Fatalf("query prod2: %v", err)
		}
		if p2Name != "Live Reviewed 2" || p2EffPrice != 149000 {
			t.Fatalf("prod2 final state mismatch: name=%q eff=%d", p2Name, p2EffPrice)
		}
	})

	t.Run("deleted_lower_before_refresh_higher_with_category_branch", func(t *testing.T) {
		prod1, prod2, shopID, catID, evPrefix := newTestIDs(t)
		meiliStub := newStubBatchMeili()
		idx := New(ctx, st, meiliStub, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := st.Queries().UpsertCategory(ctx, db.UpsertCategoryParams{
			CategoryID:      catID,
			Name:            "Original Category",
			NameFolded:      "original category",
			Slug:            catID,
			ParentID:        "",
			SortOrder:       1,
			SourceUpdatedAt: t0,
		}); err != nil {
			t.Fatalf("seed category: %v", err)
		}
		if err := idx.HandleProductDeleted(ctx, evPrefix+"-seed-del1", prod1, shopID, t0); err != nil {
			t.Fatalf("seed tombstone prod1: %v", err)
		}
		if err := idx.HandleProductUpserted(ctx, evPrefix+"-seed-live2", ProductUpsertInput{
			ProductID: prod2, ShopID: shopID, CategoryID: catID,
			Name: "Live Reviewed 2", Slug: prod2, MinPriceVND: 200000, MaxPriceVND: 200000,
			Status: "APPROVED", RatingAvgX100: 500, ReviewCount: 4, TotalStock: 10, UpdatedAt: t2,
		}); err != nil {
			t.Fatalf("seed live prod2: %v", err)
		}

		var (
			wg      sync.WaitGroup
			txCErr  error
			txBErr  error
			bgDone  = make(chan struct{})
			started sync.Once
		)
		idx.reindexRepo = &hookedPGReindexBatchRepo{
			store: st,
			afterLockLiveProducts: func(_ []string) {
				started.Do(func() {
					wg.Add(1)
					go func() {
						defer wg.Done()
						defer close(bgDone)
						txCErr = idx.HandleProductUpserted(ctx, evPrefix+"-live-resurrect1", ProductUpsertInput{
							ProductID: prod1, ShopID: shopID, CategoryID: catID,
							Name: "Live Resurrected 1", Slug: prod1, MinPriceVND: 120000, MaxPriceVND: 120000,
							Status: "APPROVED", TotalStock: 10, UpdatedAt: t2,
						})
						if txCErr != nil {
							return
						}
						txBErr = idx.HandleCategoryUpdated(ctx, evPrefix+"-cat-upd", CategoryUpdateInput{
							CategoryID: catID,
							Name:       "Updated Category",
							Slug:       catID,
							Action:     "UPSERT",
							UpdatedAt:  t3,
						})
					}()
					waitForPGLockWaitOrDone(ctx, pool, bgDone, 2*time.Second)
				})
			},
		}

		items := []*productv1.IndexableProduct{
			{
				Id: prod1, ShopId: shopID, CategoryId: catID, Name: "Snapshot 1", Slug: prod1,
				MinPriceVnd: 100000, MaxPriceVnd: 100000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
			{
				Id: prod2, ShopId: shopID, CategoryId: catID, Name: "Stale Snapshot 2", Slug: prod2,
				MinPriceVnd: 200000, MaxPriceVnd: 200000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
		}

		indexed, _, txAErr := idx.processReindexBatch(ctx, items, ReindexOptions{ReindexProducts: true}, nil, nil)
		wg.Wait()

		assertNoPGDeadlockOrError(t, "processReindexBatch (Tx A)", txAErr)
		assertNoPGDeadlockOrError(t, "HandleProductUpserted (Tx C)", txCErr)
		assertNoPGDeadlockOrError(t, "HandleCategoryUpdated (Tx B)", txBErr)
		if indexed != 2 {
			t.Fatalf("indexed = %d, want 2", indexed)
		}

		meiliStub.mu.Lock()
		doc1 := meiliStub.docs[prod1]
		doc2 := meiliStub.docs[prod2]
		meiliStub.mu.Unlock()
		if doc1.CategoryName != "Updated Category" || doc2.CategoryName != "Updated Category" {
			t.Fatalf("category branch refresh did not propagate: doc1=%+v doc2=%+v", doc1, doc2)
		}
	})

	t.Run("live_lower_upsert_mid_batch_with_shop_discount", func(t *testing.T) {
		prod1, prod2, shopID, catID, evPrefix := newTestIDs(t)
		meiliStub := newStubBatchMeili()
		idx := New(ctx, st, meiliStub, nil, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.HandleProductUpserted(ctx, evPrefix+"-seed-live1", ProductUpsertInput{
			ProductID: prod1, ShopID: shopID, CategoryID: catID,
			Name: "Live 1", Slug: prod1, MinPriceVND: 100000, MaxPriceVND: 100000,
			Status: "APPROVED", TotalStock: 10, UpdatedAt: t1,
		}); err != nil {
			t.Fatalf("seed live prod1: %v", err)
		}
		if err := idx.HandleProductUpserted(ctx, evPrefix+"-seed-live2", ProductUpsertInput{
			ProductID: prod2, ShopID: shopID, CategoryID: catID,
			Name: "Live Reviewed 2", Slug: prod2, MinPriceVND: 200000, MaxPriceVND: 200000,
			Status: "APPROVED", RatingAvgX100: 500, ReviewCount: 4, TotalStock: 10, UpdatedAt: t2,
		}); err != nil {
			t.Fatalf("seed live prod2: %v", err)
		}

		var (
			wg      sync.WaitGroup
			txBErr  error
			bgDone  = make(chan struct{})
			started sync.Once
		)
		idx.reindexRepo = &hookedPGReindexBatchRepo{
			store: st,
			afterUpsertProduct: func(_ string) {
				started.Do(func() {
					wg.Add(1)
					go func() {
						defer wg.Done()
						defer close(bgDone)
						txBErr = idx.HandleShopDiscountChanged(ctx, evPrefix+"-shop-disc", ShopDiscountChangedInput{
							ProgramID:  "prog-" + evPrefix,
							ShopID:     shopID,
							Action:     "ACTIVATED",
							Version:    1,
							OccurredAt: t3,
							Products: []ShopDiscountProductInput{
								{ProductID: prod1, EffectivePriceVND: 80000, OriginalPriceVND: 100000},
								{ProductID: prod2, EffectivePriceVND: 160000, OriginalPriceVND: 200000},
							},
						})
					}()
					waitForPGLockWaitOrDone(ctx, pool, bgDone, 2*time.Second)
				})
			},
		}

		items := []*productv1.IndexableProduct{
			{
				Id: prod1, ShopId: shopID, CategoryId: catID, Name: "Updated Snapshot 1", Slug: prod1,
				MinPriceVnd: 100000, MaxPriceVnd: 100000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
			{
				Id: prod2, ShopId: shopID, CategoryId: catID, Name: "Stale Snapshot 2", Slug: prod2,
				MinPriceVnd: 200000, MaxPriceVnd: 200000, Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
				TotalStock: 5, UpdatedAt: timestamppb.New(t1),
			},
		}

		indexed, _, txAErr := idx.processReindexBatch(ctx, items, ReindexOptions{ReindexProducts: true}, nil, nil)
		wg.Wait()

		assertNoPGDeadlockOrError(t, "processReindexBatch (Tx A)", txAErr)
		assertNoPGDeadlockOrError(t, "HandleShopDiscountChanged (Tx B)", txBErr)
		if indexed != 2 {
			t.Fatalf("indexed = %d, want 2", indexed)
		}

		var p1Eff, p2Eff int64
		if err := pool.QueryRow(ctx, `SELECT effective_price_vnd FROM product_embeddings WHERE product_id = $1`, prod1).Scan(&p1Eff); err != nil {
			t.Fatalf("query prod1: %v", err)
		}
		if err := pool.QueryRow(ctx, `SELECT effective_price_vnd FROM product_embeddings WHERE product_id = $1`, prod2).Scan(&p2Eff); err != nil {
			t.Fatalf("query prod2: %v", err)
		}
		if p1Eff != 80000 || p2Eff != 160000 {
			t.Fatalf("discount prices mismatch: prod1=%d prod2=%d, want (80000, 160000)", p1Eff, p2Eff)
		}
	})
}
