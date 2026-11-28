package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/nexusmart/core/services/product/internal/db"
)

var _ CollectionStore = (*PgStore)(nil)

// WithCollectionTx runs fn inside one PostgreSQL transaction with collection-capable queries.
func (s *PgStore) WithCollectionTx(ctx context.Context, fn func(q CollectionQueries) error) error {
	return s.WithTx(ctx, func(q Queries) error {
		cq, ok := q.(CollectionQueries)
		if !ok {
			return errors.New("collection queries unavailable in transaction")
		}
		return fn(cq)
	})
}

func (p *pgQueries) LockShopCollections(ctx context.Context, shopID string) error {
	return mapPgError(p.q.LockShopCollections(ctx, shopID))
}

func (p *pgQueries) CountShopCollections(ctx context.Context, shopID string) (int64, error) {
	n, err := p.q.CountShopCollections(ctx, shopID)
	return n, mapPgError(err)
}

func (p *pgQueries) CreateCollection(ctx context.Context, c Collection) (Collection, error) {
	rules, err := marshalCollectionRules(c)
	if err != nil {
		return Collection{}, err
	}
	row, err := p.q.CreateShopCollection(ctx, db.CreateShopCollectionParams{
		ID:            c.ID,
		ShopID:        c.ShopID,
		Title:         c.Title,
		Slug:          c.Slug,
		Description:   c.Description,
		CoverImageUrl: c.CoverImageURL,
		Kind:          c.Kind,
		RulesJson:     rules,
		SortOrder:     c.SortOrder,
		IsVisible:     c.IsVisible,
		Position:      c.Position,
	})
	if err != nil {
		return Collection{}, mapPgError(err)
	}
	return fromDBShopCollection(row), nil
}

func (p *pgQueries) GetCollectionByID(ctx context.Context, id string, forUpdate bool) (Collection, error) {
	var (
		row db.ShopCollection
		err error
	)
	if forUpdate {
		row, err = p.q.GetShopCollectionByIDForUpdate(ctx, id)
	} else {
		row, err = p.q.GetShopCollectionByID(ctx, id)
	}
	if err != nil {
		return Collection{}, mapPgError(err)
	}
	return fromDBShopCollection(row), nil
}

func (p *pgQueries) GetCollectionBySlug(ctx context.Context, shopID, slug string) (Collection, error) {
	row, err := p.q.GetShopCollectionBySlug(ctx, db.GetShopCollectionBySlugParams{ShopID: shopID, Slug: slug})
	if err != nil {
		return Collection{}, mapPgError(err)
	}
	return fromDBShopCollection(row), nil
}

func (p *pgQueries) UpdateCollection(ctx context.Context, c Collection) (Collection, error) {
	rules, err := marshalCollectionRules(c)
	if err != nil {
		return Collection{}, err
	}
	row, err := p.q.UpdateShopCollection(ctx, db.UpdateShopCollectionParams{
		ID:            c.ID,
		ShopID:        c.ShopID,
		Title:         c.Title,
		Slug:          c.Slug,
		Description:   c.Description,
		CoverImageUrl: c.CoverImageURL,
		RulesJson:     rules,
		SortOrder:     c.SortOrder,
		IsVisible:     c.IsVisible,
		Position:      c.Position,
	})
	if err != nil {
		return Collection{}, mapPgError(err)
	}
	return fromDBShopCollection(row), nil
}

func (p *pgQueries) DeleteCollection(ctx context.Context, id, shopID string) (bool, error) {
	n, err := p.q.DeleteShopCollection(ctx, db.DeleteShopCollectionParams{ID: id, ShopID: shopID})
	if err != nil {
		return false, mapPgError(err)
	}
	return n > 0, nil
}

func (p *pgQueries) ReplaceCollectionProducts(ctx context.Context, collectionID string, productIDs []string) error {
	if err := p.q.DeleteShopCollectionProducts(ctx, collectionID); err != nil {
		return mapPgError(err)
	}
	if len(productIDs) > 0 {
		if err := p.q.InsertShopCollectionProducts(ctx, db.InsertShopCollectionProductsParams{
			CollectionID: collectionID,
			ProductIds:   productIDs,
		}); err != nil {
			return mapPgError(err)
		}
	}
	return mapPgError(p.q.TouchShopCollection(ctx, collectionID))
}

func (p *pgQueries) ListCollectionManualProductIDs(ctx context.Context, collectionID string) ([]string, error) {
	ids, err := p.q.ListShopCollectionManualProductIDs(ctx, collectionID)
	if err != nil {
		return nil, mapPgError(err)
	}
	return ids, nil
}

func (p *pgQueries) CountOwnedProducts(ctx context.Context, shopID string, productIDs []string) (int64, error) {
	if len(productIDs) == 0 {
		return 0, nil
	}
	n, err := p.q.CountShopOwnedProducts(ctx, db.CountShopOwnedProductsParams{ShopID: shopID, ProductIds: productIDs})
	return n, mapPgError(err)
}

func (p *pgQueries) ListCollections(ctx context.Context, filter ListCollectionsFilter) ([]Collection, int64, error) {
	kw := ""
	if raw := strings.TrimSpace(filter.Keyword); raw != "" {
		kw = EscapeLikePattern(raw)
	}
	total, err := p.q.CountShopCollectionsFiltered(ctx, db.CountShopCollectionsFilteredParams{
		ShopID:        filter.ShopID,
		IncludeHidden: filter.IncludeHidden,
		Keyword:       kw,
	})
	if err != nil {
		return nil, 0, mapPgError(err)
	}
	if total == 0 {
		return []Collection{}, 0, nil
	}
	rows, err := p.q.ListShopCollectionsFiltered(ctx, db.ListShopCollectionsFilteredParams{
		ShopID:        filter.ShopID,
		IncludeHidden: filter.IncludeHidden,
		Keyword:       kw,
		LimitVal:      filter.Limit,
		OffsetVal:     filter.Offset,
	})
	if err != nil {
		return nil, 0, mapPgError(err)
	}
	out := make([]Collection, 0, len(rows))
	for _, r := range rows {
		out = append(out, fromDBShopCollection(r))
	}
	return out, total, nil
}

func (p *pgQueries) CountCollectionProducts(ctx context.Context, collectionIDs []string) (map[string]int32, error) {
	out := make(map[string]int32, len(collectionIDs))
	if len(collectionIDs) == 0 {
		return out, nil
	}
	rows, err := p.q.CountShopCollectionProducts(ctx, collectionIDs)
	if err != nil {
		return nil, mapPgError(err)
	}
	for _, r := range rows {
		out[r.CollectionID] = r.ProductCount
	}
	return out, nil
}

func (p *pgQueries) ListCollectionProducts(ctx context.Context, collectionID, sortBy string, limit, offset int32) ([]Product, int64, error) {
	counts, err := p.CountCollectionProducts(ctx, []string{collectionID})
	if err != nil {
		return nil, 0, err
	}
	total := int64(counts[collectionID])
	if total == 0 {
		return []Product{}, 0, nil
	}
	rows, err := p.q.ListShopCollectionProducts(ctx, db.ListShopCollectionProductsParams{
		CollectionID: collectionID,
		SortBy:       sortBy,
		LimitVal:     limit,
		OffsetVal:    offset,
	})
	if err != nil {
		return nil, 0, mapPgError(err)
	}
	out := make([]Product, 0, len(rows))
	for _, r := range rows {
		out = append(out, fromDBProduct(r))
	}
	return out, total, nil
}

// marshalCollectionRules stores '{}' for MANUAL and the full rule object for SMART
// (category_ids always a JSON array so jsonb_array_length never sees null).
func marshalCollectionRules(c Collection) ([]byte, error) {
	if c.Kind != CollectionKindSmart {
		return []byte("{}"), nil
	}
	r := c.Rules
	if r.CategoryIDs == nil {
		r.CategoryIDs = []string{}
	}
	return json.Marshal(r)
}

func fromDBShopCollection(r db.ShopCollection) Collection {
	c := Collection{
		ID:            r.ID,
		ShopID:        r.ShopID,
		Title:         r.Title,
		Slug:          r.Slug,
		Description:   r.Description,
		CoverImageURL: r.CoverImageUrl,
		Kind:          r.Kind,
		SortOrder:     r.SortOrder,
		IsVisible:     r.IsVisible,
		Position:      r.Position,
		CreatedAt:     r.CreatedAt,
		UpdatedAt:     r.UpdatedAt,
	}
	if c.Kind == CollectionKindSmart && len(r.RulesJson) > 0 {
		_ = json.Unmarshal(r.RulesJson, &c.Rules)
	}
	if c.Rules.CategoryIDs == nil {
		c.Rules.CategoryIDs = []string{}
	}
	return c
}
