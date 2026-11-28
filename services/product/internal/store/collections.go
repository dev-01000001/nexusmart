package store

import (
	"context"
	"time"
)

const (
	CollectionKindManual = "MANUAL"
	CollectionKindSmart  = "SMART"

	CollectionRuleMatchAll = "ALL"
	CollectionRuleMatchAny = "ANY"

	CollectionSortManual     = "MANUAL"
	CollectionSortNewest     = "NEWEST"
	CollectionSortPriceAsc   = "PRICE_ASC"
	CollectionSortPriceDesc  = "PRICE_DESC"
	CollectionSortRatingDesc = "RATING_DESC"
)

// CollectionRules is the persisted shape of shop_collections.rules_json for SMART collections.
type CollectionRules struct {
	Match       string   `json:"match"`
	CategoryIDs []string `json:"category_ids"`
	MinPriceVND int64    `json:"min_price_vnd"`
	MaxPriceVND int64    `json:"max_price_vnd"`
	InStockOnly bool     `json:"in_stock_only"`
}

// Collection is one row of shop_collections.
type Collection struct {
	ID            string
	ShopID        string
	Title         string
	Slug          string
	Description   string
	CoverImageURL string
	Kind          string
	Rules         CollectionRules
	SortOrder     string
	IsVisible     bool
	Position      int32
	CreatedAt     time.Time
	UpdatedAt     time.Time
}

type ListCollectionsFilter struct {
	ShopID        string
	Keyword       string
	IncludeHidden bool
	Limit         int32
	Offset        int32
}

// CollectionQueries are the shop collection repository operations, usable directly or inside a transaction.
//
// ponytail: bridge P2, gộp vào store.Store ở P3 (Queries + Store interfaces in store.go are frozen during P2).
type CollectionQueries interface {
	Queries
	LockShopCollections(ctx context.Context, shopID string) error
	CountShopCollections(ctx context.Context, shopID string) (int64, error)
	CreateCollection(ctx context.Context, c Collection) (Collection, error)
	GetCollectionByID(ctx context.Context, id string, forUpdate bool) (Collection, error)
	GetCollectionBySlug(ctx context.Context, shopID, slug string) (Collection, error)
	UpdateCollection(ctx context.Context, c Collection) (Collection, error)
	DeleteCollection(ctx context.Context, id, shopID string) (bool, error)
	// ReplaceCollectionProducts deletes the manual product list and re-inserts productIDs in order (call inside a tx).
	ReplaceCollectionProducts(ctx context.Context, collectionID string, productIDs []string) error
	ListCollectionManualProductIDs(ctx context.Context, collectionID string) ([]string, error)
	// CountOwnedProducts counts non-deleted products of shopID among productIDs.
	CountOwnedProducts(ctx context.Context, shopID string, productIDs []string) (int64, error)
	ListCollections(ctx context.Context, filter ListCollectionsFilter) ([]Collection, int64, error)
	// CountCollectionProducts returns publicly visible product counts keyed by collection id (missing = 0).
	CountCollectionProducts(ctx context.Context, collectionIDs []string) (map[string]int32, error)
	// ListCollectionProducts returns publicly visible products of a collection.
	// sortBy: manual | newest | price_asc | price_desc | rating_desc.
	ListCollectionProducts(ctx context.Context, collectionID, sortBy string, limit, offset int32) ([]Product, int64, error)
}

// CollectionStore adds transactions on top of CollectionQueries.
//
// ponytail: bridge P2, gộp vào store.Store ở P3. Server obtains it by type assertion on store.Store.
type CollectionStore interface {
	CollectionQueries
	WithCollectionTx(ctx context.Context, fn func(q CollectionQueries) error) error
}
