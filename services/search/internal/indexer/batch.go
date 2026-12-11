package indexer

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nexusmart/core/pkg/common/textnorm"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/meili"
	"github.com/nexusmart/core/services/search/internal/store"
	"github.com/pgvector/pgvector-go"
)

// ProductBatchEventKind distinguishes product.upserted from product.deleted in a live event batch.
type ProductBatchEventKind uint8

const (
	ProductBatchUpsert ProductBatchEventKind = iota
	ProductBatchDelete
)

// ProductBatchEvent represents one decoded product.upserted or product.deleted event in stream order.
type ProductBatchEvent struct {
	EventID   string
	Subject   string
	Kind      ProductBatchEventKind
	Upsert    ProductUpsertInput
	ProductID string
	ShopID    string
	UpdatedAt time.Time
}

var errConcurrentBatchDuplicate = errors.New("concurrent duplicate event changed batch coalescing outcome")

type productBatchRepo interface {
	ListProcessedEventIDs(ctx context.Context, eventIDs []string) (map[string]struct{}, error)
	GetProductEmbeddingStatesBatch(ctx context.Context, productIDs []string) ([]db.GetProductEmbeddingStatesBatchRow, error)
	ListAllCategories(ctx context.Context) ([]db.SearchCategory, error)
	ListShopsByIDs(ctx context.Context, shopIDs []string) ([]db.SearchShop, error)
	WithTx(ctx context.Context, fn func(tx productBatchTx) error) error
}

type productBatchTx interface {
	ListProcessedEventIDs(ctx context.Context, eventIDs []string) (map[string]struct{}, error)
	TryInsertProcessedEvent(ctx context.Context, arg db.TryInsertProcessedEventParams) (int64, error)
	UpsertShopMetadata(ctx context.Context, arg db.UpsertShopMetadataParams) error
	UpsertSuspendedShop(ctx context.Context, shopID string) error
	UpsertProductFromEvent(ctx context.Context, arg db.UpsertProductFromEventParams) (int64, error)
	TombstoneProduct(ctx context.Context, arg db.TombstoneProductParams) (int64, error)
}

type pgProductBatchRepo struct {
	store *store.Store
}

func (r *pgProductBatchRepo) ListProcessedEventIDs(ctx context.Context, eventIDs []string) (map[string]struct{}, error) {
	out := make(map[string]struct{})
	if len(eventIDs) == 0 {
		return out, nil
	}
	if pool := r.store.Pool(); pool != nil {
		return queryProcessedEventIDs(ctx, pool, eventIDs)
	}
	for _, id := range eventIDs {
		done, err := r.store.Queries().IsEventProcessed(ctx, id)
		if err != nil {
			return nil, err
		}
		if done {
			out[id] = struct{}{}
		}
	}
	return out, nil
}

func (r *pgProductBatchRepo) GetProductEmbeddingStatesBatch(ctx context.Context, productIDs []string) ([]db.GetProductEmbeddingStatesBatchRow, error) {
	return r.store.Queries().GetProductEmbeddingStatesBatch(ctx, productIDs)
}

func (r *pgProductBatchRepo) ListAllCategories(ctx context.Context) ([]db.SearchCategory, error) {
	return r.store.Queries().ListAllCategories(ctx)
}

func (r *pgProductBatchRepo) ListShopsByIDs(ctx context.Context, shopIDs []string) ([]db.SearchShop, error) {
	return r.store.Queries().ListShopsByIDs(ctx, shopIDs)
}

func (r *pgProductBatchRepo) WithTx(ctx context.Context, fn func(tx productBatchTx) error) error {
	return r.store.WithTx(ctx, func(q *db.Queries, tx pgx.Tx) error {
		return fn(&pgProductBatchTx{q: q, tx: tx})
	})
}

type pgProductBatchTx struct {
	q  *db.Queries
	tx pgx.Tx
}

func (t *pgProductBatchTx) ListProcessedEventIDs(ctx context.Context, eventIDs []string) (map[string]struct{}, error) {
	if len(eventIDs) == 0 {
		return make(map[string]struct{}), nil
	}
	return queryProcessedEventIDs(ctx, t.tx, eventIDs)
}

func (t *pgProductBatchTx) TryInsertProcessedEvent(ctx context.Context, arg db.TryInsertProcessedEventParams) (int64, error) {
	return t.q.TryInsertProcessedEvent(ctx, arg)
}

func (t *pgProductBatchTx) UpsertShopMetadata(ctx context.Context, arg db.UpsertShopMetadataParams) error {
	return t.q.UpsertShopMetadata(ctx, arg)
}

func (t *pgProductBatchTx) UpsertSuspendedShop(ctx context.Context, shopID string) error {
	return t.q.UpsertSuspendedShop(ctx, shopID)
}

func (t *pgProductBatchTx) UpsertProductFromEvent(ctx context.Context, arg db.UpsertProductFromEventParams) (int64, error) {
	return t.q.UpsertProductFromEvent(ctx, arg)
}

func (t *pgProductBatchTx) TombstoneProduct(ctx context.Context, arg db.TombstoneProductParams) (int64, error) {
	return t.q.TombstoneProduct(ctx, arg)
}

func (t *pgProductBatchTx) GetProductDiscountPricesBatch(ctx context.Context, productIDs []string) ([]db.GetProductDiscountPricesBatchRow, error) {
	return t.q.GetProductDiscountPricesBatch(ctx, productIDs)
}

type discountPriceBatchReader interface {
	GetProductDiscountPricesBatch(ctx context.Context, productIDs []string) ([]db.GetProductDiscountPricesBatchRow, error)
}

type rowQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func queryProcessedEventIDs(ctx context.Context, q rowQuerier, eventIDs []string) (map[string]struct{}, error) {
	rows, err := q.Query(ctx, `SELECT event_id FROM processed_events WHERE event_id = ANY($1::text[])`, eventIDs)
	if err != nil {
		return nil, fmt.Errorf("query processed_events batch: %w", err)
	}
	defer rows.Close()

	out := make(map[string]struct{})
	for rows.Next() {
		var id string
		if scanErr := rows.Scan(&id); scanErr != nil {
			return nil, fmt.Errorf("scan processed_events id: %w", scanErr)
		}
		out[id] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate processed_events batch: %w", err)
	}
	return out, nil
}

type normalizedBatchEvent struct {
	origIdx   int
	eventID   string
	subject   string
	kind      ProductBatchEventKind
	productID string
	shopID    string
	updatedAt time.Time
	upsert    ProductUpsertInput
}

type preparedBatchUpsert struct {
	params        db.UpsertProductFromEventParams
	doc           meili.ProductDoc
	shopID        string
	shopSuspended bool
}

// HandleProductBatch coalesces a stream-ordered batch of product.upserted / product.deleted events
// by product_id (keeping the last unprocessed event per product), computes missing embeddings once
// outside the DB transaction, applies Postgres mutations and a single Meilisearch batch sync inside
// one transaction, and persists processed_events for every event in the batch before committing.
// On any Meilisearch or DB failure, the transaction rolls back completely so callers can fall back
// to single-event processing.
func (idx *Indexer) HandleProductBatch(ctx context.Context, events []ProductBatchEvent) error {
	if len(events) == 0 {
		return nil
	}
	if idx.batchRepo == nil {
		return errors.New("search store is not configured")
	}

	normalized, uniqueEventIDs, err := normalizeProductBatch(events)
	if err != nil {
		return err
	}

	// Filter already-processed event_ids BEFORE coalescing so redelivered duplicates never
	// shadow newly arrived events for the same product_id.
	processedPre, err := idx.batchRepo.ListProcessedEventIDs(ctx, uniqueEventIDs)
	if err != nil {
		return err
	}
	unprocessed := filterUnprocessedEvents(normalized, processedPre)
	if len(unprocessed) == 0 {
		return nil
	}

	// Coalesce by product_id keeping the strictly newer updatedAt (and preferring delete on tie).
	coalesced, winnerIdx, sortedIDs := coalesceNormalizedEvents(unprocessed)

	// Prepare embeddings and Meilisearch documents outside DB TX (S1/S3).
	preparedUpserts := idx.prepareBatchUpserts(ctx, coalesced, sortedIDs)

	// Resolve authoritative status for any suspended shops outside the DB transaction (M-21).
	authSuspendedShops := make(map[string]db.UpsertShopMetadataParams)
	for _, pid := range sortedIDs {
		item := coalesced[pid]
		if item.kind != ProductBatchUpsert {
			continue
		}
		prep := preparedUpserts[pid]
		if prep.shopSuspended && prep.shopID != "" {
			if _, checked := authSuspendedShops[prep.shopID]; !checked {
				if resolved, ok := idx.fetchAuthoritativeShop(ctx, prep.shopID); ok {
					authSuspendedShops[prep.shopID] = *resolved
				}
			}
		}
	}

	unprocessedIDs := collectNonEmptyEventIDs(unprocessed)

	return idx.batchRepo.WithTx(ctx, func(tx productBatchTx) error {
		activeUnprocessed := unprocessed
		activeCoalesced := coalesced
		activeSortedIDs := sortedIDs

		if len(unprocessedIDs) > 0 {
			alreadyInTx, checkErr := tx.ListProcessedEventIDs(ctx, unprocessedIDs)
			if checkErr != nil {
				return checkErr
			}
			if len(alreadyInTx) > 0 {
				activeUnprocessed = filterUnprocessedEvents(unprocessed, alreadyInTx)
				if len(activeUnprocessed) == 0 {
					return nil
				}
				newCoalesced, newWinnerIdx, newSortedIDs := coalesceNormalizedEvents(activeUnprocessed)
				for pid, newIdx := range newWinnerIdx {
					if winnerIdx[pid] != newIdx {
						return errConcurrentBatchDuplicate
					}
				}
				activeCoalesced = newCoalesced
				activeSortedIDs = newSortedIDs
			}
		}

		// Seed suspended shops in deterministic ascending order before product writes.
		suspendedShops := make([]string, 0)
		seenSuspShop := make(map[string]struct{})
		for _, pid := range activeSortedIDs {
			item := activeCoalesced[pid]
			if item.kind != ProductBatchUpsert {
				continue
			}
			prep := preparedUpserts[pid]
			if prep.shopSuspended && prep.shopID != "" {
				if _, ok := seenSuspShop[prep.shopID]; !ok {
					seenSuspShop[prep.shopID] = struct{}{}
					suspendedShops = append(suspendedShops, prep.shopID)
				}
			}
		}
		sort.Strings(suspendedShops)
		for _, sid := range suspendedShops {
			if authShop, ok := authSuspendedShops[sid]; ok {
				if err := tx.UpsertShopMetadata(ctx, authShop); err != nil {
					return err
				}
			} else if err := tx.UpsertSuspendedShop(ctx, sid); err != nil {
				return err
			}
		}

		// Apply product_embeddings mutations in ascending product_id order (deadlock-free with ReindexAll).
		docsToUpsert := make([]meili.ProductDoc, 0, len(activeSortedIDs))
		idsToDelete := make([]string, 0, len(activeSortedIDs))
		for _, pid := range activeSortedIDs {
			item := activeCoalesced[pid]
			if item.kind == ProductBatchUpsert {
				prep := preparedUpserts[pid]
				rows, upErr := tx.UpsertProductFromEvent(ctx, prep.params)
				if upErr != nil {
					return upErr
				}
				if rows > 0 {
					docsToUpsert = append(docsToUpsert, prep.doc)
				}
				continue
			}

			rows, delErr := tx.TombstoneProduct(ctx, db.TombstoneProductParams{
				ProductID:       item.productID,
				ShopID:          item.shopID,
				SourceUpdatedAt: item.updatedAt,
			})
			if delErr != nil {
				return delErr
			}
			if rows > 0 {
				idsToDelete = append(idsToDelete, item.productID)
			}
		}

		if len(docsToUpsert) > 0 {
			if reader, ok := tx.(discountPriceBatchReader); ok {
				pushedIDs := make([]string, 0, len(docsToUpsert))
				for _, d := range docsToUpsert {
					pushedIDs = append(pushedIDs, d.ID)
				}
				if prices, pErr := reader.GetProductDiscountPricesBatch(ctx, pushedIDs); pErr == nil && len(prices) > 0 {
					byPID := make(map[string]db.GetProductDiscountPricesBatchRow, len(prices))
					for _, pr := range prices {
						byPID[pr.ProductID] = pr
					}
					for i := range docsToUpsert {
						if pr, exists := byPID[docsToUpsert[i].ID]; exists {
							applyDiscountPricesToDoc(&docsToUpsert[i], pr.EffectivePriceVnd, pr.OriginalPriceVnd)
						}
					}
				}
			}
		}

		// Sync Meilisearch ONCE for the coalesced batch (disjoint upsert + delete sets) and wait.
		if idx.meili != nil && (len(docsToUpsert) > 0 || len(idsToDelete) > 0) {
			if err := idx.syncMeiliProductBatch(ctx, docsToUpsert, idsToDelete); err != nil {
				return err
			}
		}

		// Record processed_events for EVERY unprocessed event in the batch only after Meilisearch succeeds.
		for _, ev := range activeUnprocessed {
			if ev.eventID == "" {
				continue
			}
			if _, err := tx.TryInsertProcessedEvent(ctx, db.TryInsertProcessedEventParams{
				EventID: ev.eventID,
				Subject: ev.subject,
			}); err != nil {
				return err
			}
		}
		return nil
	})
}

func (idx *Indexer) syncMeiliProductBatch(ctx context.Context, docsToUpsert []meili.ProductDoc, idsToDelete []string) error {
	if syncer, ok := idx.meili.(meili.BatchSyncer); ok {
		if err := syncer.SyncProductsBatch(ctx, docsToUpsert, idsToDelete, true); err != nil {
			return fmt.Errorf("meilisearch batch sync (upserts=%d deletes=%d): %w", len(docsToUpsert), len(idsToDelete), err)
		}
		return nil
	}
	if len(docsToUpsert) > 0 {
		if err := idx.meili.UpsertProducts(ctx, docsToUpsert, true); err != nil {
			return fmt.Errorf("meilisearch batch upsert (%d docs): %w", len(docsToUpsert), err)
		}
	}
	if len(idsToDelete) > 0 {
		if err := idx.meili.DeleteProducts(ctx, idsToDelete, true); err != nil {
			return fmt.Errorf("meilisearch batch delete (%d ids): %w", len(idsToDelete), err)
		}
	}
	return nil
}

func normalizeProductBatch(events []ProductBatchEvent) ([]normalizedBatchEvent, []string, error) {
	out := make([]normalizedBatchEvent, 0, len(events))
	seenEventID := make(map[string]struct{}, len(events))
	uniqueEventIDs := make([]string, 0, len(events))

	for i, ev := range events {
		evID := strings.TrimSpace(ev.EventID)
		if evID != "" {
			if _, dup := seenEventID[evID]; dup {
				continue
			}
			seenEventID[evID] = struct{}{}
			uniqueEventIDs = append(uniqueEventIDs, evID)
		}

		switch ev.Kind {
		case ProductBatchUpsert:
			in, err := normalizeProductUpsertInput(ev.Upsert)
			if err != nil {
				return nil, nil, err
			}
			subj := strings.TrimSpace(ev.Subject)
			if subj == "" {
				subj = "product.upserted"
			}
			if !IsPublicProductStatus(in.Status) {
				out = append(out, normalizedBatchEvent{
					origIdx:   i,
					eventID:   evID,
					subject:   subj,
					kind:      ProductBatchDelete,
					productID: in.ProductID,
					shopID:    in.ShopID,
					updatedAt: in.UpdatedAt.UTC(),
				})
				continue
			}
			out = append(out, normalizedBatchEvent{
				origIdx:   i,
				eventID:   evID,
				subject:   subj,
				kind:      ProductBatchUpsert,
				productID: in.ProductID,
				shopID:    in.ShopID,
				updatedAt: in.UpdatedAt.UTC(),
				upsert:    in,
			})

		case ProductBatchDelete:
			pid, sid, ts, err := normalizeProductDeleteInput(ev.ProductID, ev.ShopID, ev.UpdatedAt)
			if err != nil {
				return nil, nil, err
			}
			subj := strings.TrimSpace(ev.Subject)
			if subj == "" {
				subj = "product.deleted"
			}
			out = append(out, normalizedBatchEvent{
				origIdx:   i,
				eventID:   evID,
				subject:   subj,
				kind:      ProductBatchDelete,
				productID: pid,
				shopID:    sid,
				updatedAt: ts,
			})

		default:
			return nil, nil, fmt.Errorf("%w: unsupported product batch event kind %d", ErrPermanentPayload, ev.Kind)
		}
	}
	return out, uniqueEventIDs, nil
}

func filterUnprocessedEvents(events []normalizedBatchEvent, processed map[string]struct{}) []normalizedBatchEvent {
	if len(processed) == 0 {
		return events
	}
	out := make([]normalizedBatchEvent, 0, len(events))
	for _, ev := range events {
		if ev.eventID != "" {
			if _, done := processed[ev.eventID]; done {
				continue
			}
		}
		out = append(out, ev)
	}
	return out
}

func collectNonEmptyEventIDs(events []normalizedBatchEvent) []string {
	out := make([]string, 0, len(events))
	for _, ev := range events {
		if ev.eventID != "" {
			out = append(out, ev.eventID)
		}
	}
	return out
}

func coalesceNormalizedEvents(events []normalizedBatchEvent) (map[string]normalizedBatchEvent, map[string]int, []string) {
	coalesced := make(map[string]normalizedBatchEvent, len(events))
	winnerIdx := make(map[string]int, len(events))
	for _, ev := range events {
		if existing, ok := coalesced[ev.productID]; ok {
			if ev.updatedAt.Before(existing.updatedAt) {
				continue
			}
			if ev.updatedAt.Equal(existing.updatedAt) && existing.kind == ProductBatchDelete && ev.kind != ProductBatchDelete {
				continue
			}
		}
		coalesced[ev.productID] = ev
		winnerIdx[ev.productID] = ev.origIdx
	}
	sortedIDs := make([]string, 0, len(coalesced))
	for pid := range coalesced {
		sortedIDs = append(sortedIDs, pid)
	}
	sort.Strings(sortedIDs)
	return coalesced, winnerIdx, sortedIDs
}

func (idx *Indexer) prepareBatchUpserts(
	ctx context.Context,
	coalesced map[string]normalizedBatchEvent,
	sortedIDs []string,
) map[string]preparedBatchUpsert {
	upsertIDs := make([]string, 0, len(sortedIDs))
	shopIDSet := make(map[string]struct{})
	shopIDs := make([]string, 0)
	needCats := false

	for _, pid := range sortedIDs {
		item := coalesced[pid]
		if item.kind != ProductBatchUpsert {
			continue
		}
		upsertIDs = append(upsertIDs, pid)
		if item.upsert.CategoryID != "" {
			needCats = true
		}
		if item.upsert.ShopID != "" {
			if _, ok := shopIDSet[item.upsert.ShopID]; !ok {
				shopIDSet[item.upsert.ShopID] = struct{}{}
				shopIDs = append(shopIDs, item.upsert.ShopID)
			}
		}
	}
	if len(upsertIDs) == 0 {
		return nil
	}

	existingByID := make(map[string]db.GetProductEmbeddingStatesBatchRow, len(upsertIDs))
	if existingRows, err := idx.batchRepo.GetProductEmbeddingStatesBatch(ctx, upsertIDs); err == nil {
		for _, r := range existingRows {
			existingByID[r.ProductID] = r
		}
	}

	textHashes := make(map[string]string, len(upsertIDs))
	embedIdxByPID := make(map[string]int, len(upsertIDs))
	textsToEmbed := make([]string, 0, len(upsertIDs))
	for _, pid := range upsertIDs {
		in := coalesced[pid].upsert
		th := ComputeTextHash(in)
		textHashes[pid] = th
		if idx.embedder == nil {
			continue
		}
		if existing, ok := existingByID[pid]; ok && existing.TextHash == th && existing.HasEmbedding {
			continue
		}
		embedIdxByPID[pid] = len(textsToEmbed)
		textsToEmbed = append(textsToEmbed, BuildEmbedText(in))
	}

	var computedVecs [][]float32
	if len(textsToEmbed) > 0 && idx.embedder != nil {
		vecs, embErr := idx.embedder.EmbedBatch(ctx, textsToEmbed)
		if embErr != nil {
			idx.logger.WarnContext(ctx, "embedder batch failed during product.upserted batch; continuing with keyword sync",
				slog.Int("count", len(textsToEmbed)),
				slog.String("error", embErr.Error()),
			)
		} else if len(vecs) != len(textsToEmbed) {
			idx.logger.WarnContext(ctx, "embedder batch count mismatch during product.upserted batch; continuing with keyword sync",
				slog.Int("got", len(vecs)),
				slog.Int("want", len(textsToEmbed)),
			)
		} else {
			computedVecs = vecs
		}
	}

	catMap := make(map[string]db.SearchCategory)
	if needCats {
		if cats, err := idx.batchRepo.ListAllCategories(ctx); err == nil {
			for _, c := range cats {
				catMap[c.CategoryID] = c
			}
		}
	}
	shopMap := make(map[string]db.SearchShop, len(shopIDs))
	if len(shopIDs) > 0 {
		if shops, err := idx.batchRepo.ListShopsByIDs(ctx, shopIDs); err == nil {
			for _, sh := range shops {
				shopMap[sh.ShopID] = sh
			}
		}
	}

	out := make(map[string]preparedBatchUpsert, len(upsertIDs))
	for _, pid := range upsertIDs {
		in := coalesced[pid].upsert
		ancestors := resolveAncestors(in.CategoryID, in.CategoryAncestorIDs, catMap)
		inStock := in.Status == "APPROVED" && in.TotalStock > 0
		skuCodes := cleanSlice(in.SKUCodes)
		skuIDs := cleanSlice(in.SKUIDs)
		colors := cleanSlice(in.Colors)
		colorsFolded := foldSlice(colors)
		colorCodes := foldSlice(in.ColorCodes)
		sizes := cleanSlice(in.Sizes)
		sizesFolded := foldSlice(sizes)
		nameFolded := textnorm.NormalizeSearchText(in.Name)

		var embVec *pgvector.Vector
		if vecIdx, ok := embedIdxByPID[pid]; ok && vecIdx < len(computedVecs) && len(computedVecs[vecIdx]) > 0 {
			v := pgvector.NewVector(computedVecs[vecIdx])
			embVec = &v
		}

		doc := buildMeiliDoc(in, nameFolded, ancestors, inStock, skuCodes, skuIDs, colors, colorsFolded, colorCodes, sizes, sizesFolded, catMap, shopMap)
		if existing, ok := existingByID[pid]; ok && !existing.Deleted {
			applyDiscountPricesToDoc(&doc, existing.EffectivePriceVnd, existing.OriginalPriceVnd)
		}
		params := db.UpsertProductFromEventParams{
			ProductID:           pid,
			ShopID:              in.ShopID,
			CategoryID:          in.CategoryID,
			CategoryAncestorIDs: ancestors,
			Name:                in.Name,
			NameFolded:          nameFolded,
			Slug:                in.Slug,
			Description:         in.Description,
			ThumbnailURL:        in.ThumbnailURL,
			MinPriceVND:         in.MinPriceVND,
			MaxPriceVND:         in.MaxPriceVND,
			Status:              in.Status,
			RatingAvgX100:       in.RatingAvgX100,
			ReviewCount:         in.ReviewCount,
			InStock:             inStock,
			SKUCount:            in.SKUCount,
			SKUCodes:            skuCodes,
			SKUAttributesText:   in.SKUAttributesText,
			SKUIDs:              skuIDs,
			DefaultSKUID:        in.DefaultSKUID,
			Colors:              colors,
			ColorsFolded:        colorsFolded,
			ColorCodes:          colorCodes,
			Sizes:               sizes,
			SizesFolded:         sizesFolded,
			Column26:            textHashes[pid],
			Embedding:           embVec,
			SourceUpdatedAt:     in.UpdatedAt.UTC(),
		}

		out[pid] = preparedBatchUpsert{
			params:        params,
			doc:           doc,
			shopID:        in.ShopID,
			shopSuspended: in.ShopSuspended,
		}
	}
	return out
}
