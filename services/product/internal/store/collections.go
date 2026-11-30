package store

import "time"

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

var (
	_ Store = (*PgStore)(nil)
	_ Store = (*MemoryStore)(nil)
)
