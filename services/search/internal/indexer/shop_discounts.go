package indexer

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nexusmart/core/pkg/common/textnorm"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/meili"
)

// ShopDiscountProductInput represents one product price update inside promotion.shop_discount_changed.
type ShopDiscountProductInput struct {
	ProductID         string
	EffectivePriceVND int64
	OriginalPriceVND  int64
}

// ShopDiscountChangedInput represents a decoded promotion.shop_discount_changed event (UC-S18).
type ShopDiscountChangedInput struct {
	ProgramID  string
	ShopID     string
	Action     string
	Version    int64
	Products   []ShopDiscountProductPriceInputAlias
	OccurredAt time.Time
}

// ShopDiscountProductPriceInputAlias aliases ShopDiscountProductInput for internal clarity.
type ShopDiscountProductPriceInputAlias = ShopDiscountProductInput

// HandleShopDiscountChanged updates effective_price_vnd and original_price_vnd in search_db and
// Meilisearch atomically inside a DB transaction with processed_events idempotency and monotonic
// discount_updated_at protection (UC-S18).
func (idx *Indexer) HandleShopDiscountChanged(ctx context.Context, eventID string, in ShopDiscountChangedInput) error {
	programID := strings.TrimSpace(in.ProgramID)
	shopID := strings.TrimSpace(in.ShopID)
	action := strings.ToUpper(strings.TrimSpace(in.Action))
	if programID == "" || shopID == "" {
		return fmt.Errorf("%w: missing program_id or shop_id in promotion.shop_discount_changed", ErrPermanentPayload)
	}
	switch action {
	case "ACTIVATED", "UPDATED", "ENDED":
	default:
		return fmt.Errorf("%w: invalid action %q in promotion.shop_discount_changed", ErrPermanentPayload, in.Action)
	}

	occurredAt := in.OccurredAt
	if occurredAt.IsZero() {
		occurredAt = time.Now().UTC()
	} else {
		occurredAt = occurredAt.UTC()
	}

	// Normalize, validate, and deduplicate product entries in ascending product_id order (deadlock-free).
	byProd := make(map[string]ShopDiscountProductInput, len(in.Products))
	for _, p := range in.Products {
		pid := strings.TrimSpace(p.ProductID)
		if pid == "" {
			return fmt.Errorf("%w: missing product_id in promotion.shop_discount_changed", ErrPermanentPayload)
		}
		if p.EffectivePriceVND < 0 || p.OriginalPriceVND < 0 {
			return fmt.Errorf("%w: negative price for product %s in promotion.shop_discount_changed", ErrPermanentPayload, pid)
		}
		eff := p.EffectivePriceVND
		orig := p.OriginalPriceVND
		if eff == 0 {
			orig = 0
		}
		byProd[pid] = ShopDiscountProductInput{
			ProductID:         pid,
			EffectivePriceVND: eff,
			OriginalPriceVND:  orig,
		}
	}

	sortedPIDs := make([]string, 0, len(byProd))
	for pid := range byProd {
		sortedPIDs = append(sortedPIDs, pid)
	}
	sort.Strings(sortedPIDs)

	return idx.store.WithTx(ctx, func(q *db.Queries, _ pgx.Tx) error {
		if eventID != "" {
			inserted, err := q.TryInsertProcessedEvent(ctx, db.TryInsertProcessedEventParams{
				EventID: eventID,
				Subject: "promotion.shop_discount_changed",
			})
			if err != nil {
				return err
			}
			if inserted == 0 {
				return nil
			}
		}

		if len(sortedPIDs) == 0 {
			return nil
		}

		updatedRows := make([]db.UpdateProductShopDiscountPriceRow, 0, len(sortedPIDs))
		catIDSet := make(map[string]struct{})
		for _, pid := range sortedPIDs {
			item := byProd[pid]
			row, err := q.UpdateProductShopDiscountPrice(ctx, db.UpdateProductShopDiscountPriceParams{
				ProductID:         item.ProductID,
				EffectivePriceVnd: item.EffectivePriceVND,
				OriginalPriceVnd:  item.OriginalPriceVND,
				DiscountUpdatedAt: occurredAt,
				Column5:           shopID,
			})
			if errors.Is(err, pgx.ErrNoRows) {
				// Product not indexed yet, deleted, different shop, or a newer discount event already applied.
				continue
			}
			if err != nil {
				return fmt.Errorf("update product %s shop discount price: %w", item.ProductID, err)
			}
			if IsPublicProductStatus(row.Status) {
				updatedRows = append(updatedRows, row)
				if row.CategoryID != "" {
					catIDSet[row.CategoryID] = struct{}{}
				}
			}
		}

		if idx.meili == nil || len(updatedRows) == 0 {
			return nil
		}

		catMap := make(map[string]db.SearchCategory, len(catIDSet))
		if len(catIDSet) > 0 {
			catIDs := make([]string, 0, len(catIDSet))
			for cid := range catIDSet {
				catIDs = append(catIDs, cid)
			}
			if cats, err := q.ListCategoriesByIDs(ctx, catIDs); err == nil {
				for _, c := range cats {
					catMap[c.CategoryID] = c
				}
			}
		}

		shopMap := make(map[string]db.SearchShop, 1)
		if sh, err := q.GetShopByID(ctx, shopID); err == nil {
			shopMap[sh.ShopID] = sh
		}

		docs := make([]meili.ProductDoc, 0, len(updatedRows))
		for _, r := range updatedRows {
			docs = append(docs, meiliDocFromShopDiscountRow(r, catMap, shopMap))
		}
		if err := idx.meili.UpsertProducts(ctx, docs, true); err != nil {
			return fmt.Errorf("meilisearch upsert shop discount prices (program=%s): %w", programID, err)
		}
		return nil
	})
}

func meiliDocFromShopDiscountRow(
	r db.UpdateProductShopDiscountPriceRow,
	catMap map[string]db.SearchCategory,
	shopMap map[string]db.SearchShop,
) meili.ProductDoc {
	cat := catMap[r.CategoryID]
	sh := shopMap[r.ShopID]
	nameFolded := r.NameFolded
	if nameFolded == "" {
		nameFolded = textnorm.NormalizeSearchText(r.Name)
	}
	doc := meili.ProductDoc{
		ID:                  r.ProductID,
		ShopID:              r.ShopID,
		ShopName:            sh.Name,
		ShopSlug:            sh.Slug,
		CategoryID:          r.CategoryID,
		CategorySlug:        cat.Slug,
		CategoryName:        cat.Name,
		CategoryAncestorIDs: r.CategoryAncestorIDs,
		Name:                r.Name,
		NameFolded:          nameFolded,
		Slug:                r.Slug,
		DescriptionSnippet:  TruncateSnippet(r.Description),
		DescriptionFolded:   textnorm.NormalizeSearchText(r.Description),
		ThumbnailURL:        r.ThumbnailURL,
		MinPriceVND:         r.MinPriceVND,
		MaxPriceVND:         r.MaxPriceVND,
		Status:              r.Status,
		RatingAvgX100:       r.RatingAvgX100,
		ReviewCount:         r.ReviewCount,
		InStock:             r.InStock,
		SKUCount:            r.SKUCount,
		SKUCodes:            r.SKUCodes,
		SKUAttributesText:   textnorm.NormalizeSearchText(r.SKUAttributesText),
		SKUIDs:              r.SKUIDs,
		DefaultSKUID:        r.DefaultSKUID,
		Colors:              r.Colors,
		ColorsFolded:        r.ColorsFolded,
		ColorCodes:          r.ColorCodes,
		Sizes:               r.Sizes,
		SizesFolded:         r.SizesFolded,
		UpdatedAtUnix:       r.SourceUpdatedAt.UTC().Unix(),
	}
	applyDiscountPricesToDoc(&doc, r.EffectivePriceVnd, r.OriginalPriceVnd)
	return doc
}

func applyDiscountPricesToDoc(doc *meili.ProductDoc, effectiveVND, originalVND int64) {
	if doc == nil {
		return
	}
	eff := meili.DisplayPriceVND(doc.MinPriceVND, effectiveVND)
	orig := meili.EffectiveOriginalPriceVND(doc.MinPriceVND, effectiveVND, originalVND)
	if effectiveVND <= 0 || (doc.MinPriceVND > 0 && effectiveVND >= doc.MinPriceVND) {
		doc.EffectivePriceVND = 0
		doc.OriginalPriceVND = 0
	} else {
		doc.EffectivePriceVND = effectiveVND
		doc.OriginalPriceVND = orig
	}
	doc.SortPriceVND = eff
}
