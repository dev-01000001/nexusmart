package store

import (
	"context"
	"sort"
	"strings"
)

func cloneCollection(c Collection) Collection {
	if c.Rules.CategoryIDs != nil {
		c.Rules.CategoryIDs = append([]string(nil), c.Rules.CategoryIDs...)
	} else {
		c.Rules.CategoryIDs = []string{}
	}
	return c
}

func isPublicCollectionProduct(p Product) bool {
	return p.DeletedAt == nil && !p.ShopSuspended &&
		(p.Status == ProductStatusApproved || p.Status == ProductStatusOutOfStock)
}

func listCollectionsFromMap(cols map[string]Collection, filter ListCollectionsFilter) ([]Collection, int64) {
	kw := strings.ToLower(strings.TrimSpace(filter.Keyword))
	matched := make([]Collection, 0)
	for _, c := range cols {
		if c.ShopID != filter.ShopID {
			continue
		}
		if !filter.IncludeHidden && !c.IsVisible {
			continue
		}
		if kw != "" &&
			!strings.Contains(strings.ToLower(c.Title), kw) &&
			!strings.Contains(strings.ToLower(c.Slug), kw) {
			continue
		}
		matched = append(matched, cloneCollection(c))
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].Position != matched[j].Position {
			return matched[i].Position < matched[j].Position
		}
		if !matched[i].CreatedAt.Equal(matched[j].CreatedAt) {
			return matched[i].CreatedAt.After(matched[j].CreatedAt)
		}
		return matched[i].ID < matched[j].ID
	})
	total := int64(len(matched))
	start := int(filter.Offset)
	if start >= len(matched) {
		return []Collection{}, total
	}
	end := len(matched)
	if filter.Limit > 0 && start+int(filter.Limit) < end {
		end = start + int(filter.Limit)
	}
	return matched[start:end], total
}

// countCollectionProductsFromMaps evaluates MANUAL collections in-memory; SMART rule SQL
// evaluation runs in PgStore (covered by collections_pg_w2_test.go) and returns 0 here.
func countCollectionProductsFromMaps(
	cols map[string]Collection,
	colProds map[string][]string,
	prods map[string]Product,
	collectionIDs []string,
) map[string]int32 {
	out := make(map[string]int32, len(collectionIDs))
	for _, id := range collectionIDs {
		c, ok := cols[id]
		if !ok || c.Kind != CollectionKindManual {
			continue
		}
		var n int32
		for _, pid := range colProds[id] {
			if p, ok := prods[pid]; ok && p.ShopID == c.ShopID && isPublicCollectionProduct(p) {
				n++
			}
		}
		out[id] = n
	}
	return out
}

// listCollectionProductsFromMaps returns publicly visible products for MANUAL collections in memory;
// SMART rule SQL evaluation runs in PgStore and returns empty here.
func listCollectionProductsFromMaps(
	cols map[string]Collection,
	colProds map[string][]string,
	prods map[string]Product,
	collectionID, sortBy string,
	limit, offset int32,
) ([]Product, int64) {
	c, ok := cols[collectionID]
	if !ok || c.Kind != CollectionKindManual {
		return []Product{}, 0
	}
	matched := make([]Product, 0, len(colProds[collectionID]))
	for _, pid := range colProds[collectionID] {
		if p, ok := prods[pid]; ok && p.ShopID == c.ShopID && isPublicCollectionProduct(p) {
			matched = append(matched, cloneProduct(p))
		}
	}
	switch sortBy {
	case "newest":
		sort.SliceStable(matched, func(i, j int) bool { return matched[i].CreatedAt.After(matched[j].CreatedAt) })
	case "price_asc":
		sort.SliceStable(matched, func(i, j int) bool { return matched[i].MinPriceVND < matched[j].MinPriceVND })
	case "price_desc":
		sort.SliceStable(matched, func(i, j int) bool { return matched[i].MinPriceVND > matched[j].MinPriceVND })
	case "rating_desc":
		sort.SliceStable(matched, func(i, j int) bool { return matched[i].RatingAvgX100() > matched[j].RatingAvgX100() })
	}
	total := int64(len(matched))
	start := int(offset)
	if start >= len(matched) {
		return []Product{}, total
	}
	end := len(matched)
	if limit > 0 && start+int(limit) < end {
		end = start + int(limit)
	}
	return matched[start:end], total
}

func countOwnedProductsInMap(prods map[string]Product, shopID string, productIDs []string) int64 {
	if len(productIDs) == 0 {
		return 0
	}
	seen := make(map[string]bool, len(productIDs))
	var n int64
	for _, pid := range productIDs {
		if seen[pid] {
			continue
		}
		seen[pid] = true
		if p, ok := prods[pid]; ok && p.DeletedAt == nil && p.ShopID == shopID {
			n++
		}
	}
	return n
}

// --- MemoryStore direct methods ---

func (m *MemoryStore) LockShopCollections(_ context.Context, _ string) error { return nil }

func (m *MemoryStore) CountShopCollections(_ context.Context, shopID string) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var n int64
	for _, c := range m.collections {
		if c.ShopID == shopID {
			n++
		}
	}
	return n, nil
}

func (m *MemoryStore) CreateCollection(ctx context.Context, c Collection) (Collection, error) {
	var created Collection
	err := m.WithTx(ctx, func(q Queries) error {
		var e error
		created, e = q.CreateCollection(ctx, c)
		return e
	})
	return created, err
}

func (m *MemoryStore) GetCollectionByID(_ context.Context, id string, _ bool) (Collection, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	c, ok := m.collections[id]
	if !ok {
		return Collection{}, ErrNotFound
	}
	return cloneCollection(c), nil
}

func (m *MemoryStore) GetCollectionBySlug(_ context.Context, shopID, slug string) (Collection, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, c := range m.collections {
		if c.ShopID == shopID && c.Slug == slug {
			return cloneCollection(c), nil
		}
	}
	return Collection{}, ErrNotFound
}

func (m *MemoryStore) UpdateCollection(ctx context.Context, c Collection) (Collection, error) {
	var updated Collection
	err := m.WithTx(ctx, func(q Queries) error {
		var e error
		updated, e = q.UpdateCollection(ctx, c)
		return e
	})
	return updated, err
}

func (m *MemoryStore) DeleteCollection(ctx context.Context, id, shopID string) (bool, error) {
	var deleted bool
	err := m.WithTx(ctx, func(q Queries) error {
		var e error
		deleted, e = q.DeleteCollection(ctx, id, shopID)
		return e
	})
	return deleted, err
}

func (m *MemoryStore) ReplaceCollectionProducts(ctx context.Context, collectionID string, productIDs []string) error {
	return m.WithTx(ctx, func(q Queries) error {
		return q.ReplaceCollectionProducts(ctx, collectionID, productIDs)
	})
}

func (m *MemoryStore) ListCollectionManualProductIDs(_ context.Context, collectionID string) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.collectionProducts[collectionID]...), nil
}

func (m *MemoryStore) CountOwnedProducts(_ context.Context, shopID string, productIDs []string) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return countOwnedProductsInMap(m.products, shopID, productIDs), nil
}

func (m *MemoryStore) ListCollections(_ context.Context, filter ListCollectionsFilter) ([]Collection, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	list, total := listCollectionsFromMap(m.collections, filter)
	return list, total, nil
}

func (m *MemoryStore) CountCollectionProducts(_ context.Context, collectionIDs []string) (map[string]int32, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return countCollectionProductsFromMaps(m.collections, m.collectionProducts, m.products, collectionIDs), nil
}

func (m *MemoryStore) ListCollectionProducts(_ context.Context, collectionID, sortBy string, limit, offset int32) ([]Product, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	list, total := listCollectionProductsFromMaps(m.collections, m.collectionProducts, m.products, collectionID, sortBy, limit, offset)
	return list, total, nil
}

// --- memTx methods ---

func (t *memTx) mergedCollections() map[string]Collection {
	t.store.mu.Lock()
	merged := make(map[string]Collection, len(t.store.collections)+len(t.stagedCollections))
	for id, c := range t.store.collections {
		if !t.deletedCollections[id] {
			merged[id] = c
		}
	}
	t.store.mu.Unlock()
	for id, c := range t.stagedCollections {
		merged[id] = c
	}
	return merged
}

func (t *memTx) mergedCollectionProducts() map[string][]string {
	t.store.mu.Lock()
	merged := make(map[string][]string, len(t.store.collectionProducts)+len(t.stagedColProducts))
	for id, ids := range t.store.collectionProducts {
		if !t.deletedCollections[id] {
			merged[id] = ids
		}
	}
	t.store.mu.Unlock()
	for id, ids := range t.stagedColProducts {
		merged[id] = ids
	}
	return merged
}

func (t *memTx) mergedProducts() map[string]Product {
	t.store.mu.Lock()
	merged := make(map[string]Product, len(t.store.products)+len(t.stagedProds))
	for id, p := range t.store.products {
		merged[id] = p
	}
	t.store.mu.Unlock()
	for id, p := range t.stagedProds {
		merged[id] = p
	}
	return merged
}

func (t *memTx) LockShopCollections(ctx context.Context, shopID string) error {
	return t.LockShopSuspension(ctx, shopID)
}

func (t *memTx) CountShopCollections(_ context.Context, shopID string) (int64, error) {
	var n int64
	for _, c := range t.mergedCollections() {
		if c.ShopID == shopID {
			n++
		}
	}
	return n, nil
}

func (t *memTx) CreateCollection(ctx context.Context, c Collection) (Collection, error) {
	for _, existing := range t.mergedCollections() {
		if existing.ShopID == c.ShopID && existing.Slug == c.Slug {
			return Collection{}, ErrAlreadyExists
		}
	}
	now := AsOfFromContext(ctx)
	c = cloneCollection(c)
	c.CreatedAt = now
	c.UpdatedAt = now
	delete(t.deletedCollections, c.ID)
	t.stagedCollections[c.ID] = c
	return cloneCollection(c), nil
}

func (t *memTx) GetCollectionByID(_ context.Context, id string, _ bool) (Collection, error) {
	c, ok := t.mergedCollections()[id]
	if !ok {
		return Collection{}, ErrNotFound
	}
	return cloneCollection(c), nil
}

func (t *memTx) GetCollectionBySlug(_ context.Context, shopID, slug string) (Collection, error) {
	for _, c := range t.mergedCollections() {
		if c.ShopID == shopID && c.Slug == slug {
			return cloneCollection(c), nil
		}
	}
	return Collection{}, ErrNotFound
}

func (t *memTx) UpdateCollection(ctx context.Context, c Collection) (Collection, error) {
	cols := t.mergedCollections()
	cur, ok := cols[c.ID]
	if !ok || cur.ShopID != c.ShopID {
		return Collection{}, ErrNotFound
	}
	for id, other := range cols {
		if id != c.ID && other.ShopID == c.ShopID && other.Slug == c.Slug {
			return Collection{}, ErrAlreadyExists
		}
	}
	c = cloneCollection(c)
	c.Kind = cur.Kind
	c.CreatedAt = cur.CreatedAt
	c.UpdatedAt = monotonicTimestamp(AsOfFromContext(ctx), cur.UpdatedAt)
	t.stagedCollections[c.ID] = c
	return cloneCollection(c), nil
}

func (t *memTx) DeleteCollection(_ context.Context, id, shopID string) (bool, error) {
	cur, ok := t.mergedCollections()[id]
	if !ok || cur.ShopID != shopID {
		return false, nil
	}
	t.deletedCollections[id] = true
	delete(t.stagedCollections, id)
	delete(t.stagedColProducts, id)
	return true, nil
}

func (t *memTx) ReplaceCollectionProducts(ctx context.Context, collectionID string, productIDs []string) error {
	cur, ok := t.mergedCollections()[collectionID]
	if !ok {
		return ErrNotFound
	}
	t.stagedColProducts[collectionID] = append([]string(nil), productIDs...)
	cur.UpdatedAt = monotonicTimestamp(AsOfFromContext(ctx), cur.UpdatedAt)
	t.stagedCollections[collectionID] = cur
	return nil
}

func (t *memTx) ListCollectionManualProductIDs(_ context.Context, collectionID string) ([]string, error) {
	return append([]string(nil), t.mergedCollectionProducts()[collectionID]...), nil
}

func (t *memTx) CountOwnedProducts(_ context.Context, shopID string, productIDs []string) (int64, error) {
	return countOwnedProductsInMap(t.mergedProducts(), shopID, productIDs), nil
}

func (t *memTx) ListCollections(_ context.Context, filter ListCollectionsFilter) ([]Collection, int64, error) {
	list, total := listCollectionsFromMap(t.mergedCollections(), filter)
	return list, total, nil
}

func (t *memTx) CountCollectionProducts(_ context.Context, collectionIDs []string) (map[string]int32, error) {
	return countCollectionProductsFromMaps(t.mergedCollections(), t.mergedCollectionProducts(), t.mergedProducts(), collectionIDs), nil
}

func (t *memTx) ListCollectionProducts(_ context.Context, collectionID, sortBy string, limit, offset int32) ([]Product, int64, error) {
	list, total := listCollectionProductsFromMaps(t.mergedCollections(), t.mergedCollectionProducts(), t.mergedProducts(), collectionID, sortBy, limit, offset)
	return list, total, nil
}
