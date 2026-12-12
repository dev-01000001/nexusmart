package retriever

import "context"

// SearchQuery filters product retrieval, always honoring ShopID when scoped.
type SearchQuery struct {
	Query       string
	ShopID      string
	Category    string
	MinPriceVND int64
	MaxPriceVND int64
	Sort        string
	Page        int32
	PageSize    int32
}

// SKUHit represents a single SKU variant of a retrieved product.
type SKUHit struct {
	ID               string            `json:"id"`
	SKUCode          string            `json:"sku_code,omitempty"`
	Name             string            `json:"name"`
	PriceVND         int64             `json:"price_vnd"`
	FlashPriceVND    int64             `json:"flash_price_vnd,omitempty"`
	OriginalPriceVND int64             `json:"original_price_vnd,omitempty"`
	AvailableStock   int32             `json:"available_stock"`
	Attributes       map[string]string `json:"attributes,omitempty"`
	Inactive         bool              `json:"inactive,omitempty"`
}

// SKUInfo holds authoritative SKU ownership and sale-active status for cart validation.
type SKUInfo struct {
	ID             string
	ProductID      string
	ShopID         string
	ProductName    string
	SKUCode        string
	Name           string
	PriceVND       int64
	AvailableStock int32
	IsActive       bool
}

// SKULookup resolves authoritative SKU ownership and active sale status.
type SKULookup interface {
	GetSKU(ctx context.Context, skuID string) (*SKUInfo, error)
}

// ProductHit is a normalized product returned from Search gRPC or fallback Product API.
type ProductHit struct {
	ID              string   `json:"id"`
	ShopID          string   `json:"shop_id"`
	ShopName        string   `json:"shop_name,omitempty"`
	CategoryID      string   `json:"category_id,omitempty"`
	Category        string   `json:"category,omitempty"`
	Name            string   `json:"name"`
	Slug            string   `json:"slug,omitempty"`
	Description     string   `json:"description,omitempty"`
	MinPriceVND     int64    `json:"min_price_vnd"`
	MaxPriceVND     int64    `json:"max_price_vnd"`
	FlashSaleEndsAt string   `json:"flash_sale_ends_at,omitempty"`
	ImageURL        string   `json:"image_url,omitempty"`
	InStock         bool     `json:"in_stock"`
	Score           float64  `json:"score,omitempty"`
	DefaultSKUID    string   `json:"default_sku_id,omitempty"`
	SKUIDs          []string `json:"sku_ids,omitempty"`
	SKUs            []SKUHit `json:"skus,omitempty"`
}

// ProductRetriever fetches products from the Search service (gRPC primary, fallback allowed)
// while enforcing strict shop_id tenant isolation.
type ProductRetriever interface {
	Search(ctx context.Context, q SearchQuery) ([]ProductHit, int64, error)
	SimilarProducts(ctx context.Context, productID, shopID string, limit int32) ([]ProductHit, error)
	GetProduct(ctx context.Context, productID string) (*ProductHit, error)
}
