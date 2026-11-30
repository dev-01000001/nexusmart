package router

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

type collectionSmartRulesDTO struct {
	Match       string   `json:"match"`
	CategoryIDs []string `json:"category_ids"`
	MinPriceVND int64    `json:"min_price_vnd"`
	MaxPriceVND int64    `json:"max_price_vnd"`
	InStockOnly bool     `json:"in_stock_only"`
}

type collectionDTO struct {
	ID               string                   `json:"id"`
	ShopID           string                   `json:"shop_id"`
	Title            string                   `json:"title"`
	Slug             string                   `json:"slug"`
	Description      string                   `json:"description"`
	CoverImageURL    string                   `json:"cover_image_url"`
	Type             string                   `json:"type"`
	SmartRules       *collectionSmartRulesDTO `json:"smart_rules,omitempty"`
	SortOrder        string                   `json:"sort_order"`
	IsVisible        bool                     `json:"is_visible"`
	Position         int32                    `json:"position"`
	ProductCount     int32                    `json:"product_count"`
	ManualProductIDs *[]string                `json:"manual_product_ids,omitempty"`
	CreatedAt        string                   `json:"created_at,omitempty"`
	UpdatedAt        string                   `json:"updated_at,omitempty"`
}

func collectionTypeString(t productv1.CollectionType) string {
	switch t {
	case productv1.CollectionType_COLLECTION_TYPE_MANUAL:
		return "MANUAL"
	case productv1.CollectionType_COLLECTION_TYPE_SMART:
		return "SMART"
	default:
		return ""
	}
}

func parseCollectionType(raw string) (productv1.CollectionType, bool) {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "":
		return productv1.CollectionType_COLLECTION_TYPE_UNSPECIFIED, true
	case "MANUAL", "COLLECTION_TYPE_MANUAL":
		return productv1.CollectionType_COLLECTION_TYPE_MANUAL, true
	case "SMART", "COLLECTION_TYPE_SMART":
		return productv1.CollectionType_COLLECTION_TYPE_SMART, true
	default:
		return productv1.CollectionType_COLLECTION_TYPE_UNSPECIFIED, false
	}
}

func collectionRuleMatchString(m productv1.CollectionRuleMatch) string {
	switch m {
	case productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ALL:
		return "ALL"
	case productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ANY:
		return "ANY"
	default:
		return ""
	}
}

func parseCollectionRuleMatch(raw string) (productv1.CollectionRuleMatch, bool) {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "":
		return productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_UNSPECIFIED, true
	case "ALL", "COLLECTION_RULE_MATCH_ALL":
		return productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ALL, true
	case "ANY", "COLLECTION_RULE_MATCH_ANY":
		return productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ANY, true
	default:
		return productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_UNSPECIFIED, false
	}
}

func collectionSortOrderString(s productv1.CollectionSortOrder) string {
	switch s {
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_MANUAL:
		return "MANUAL"
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_NEWEST:
		return "NEWEST"
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_ASC:
		return "PRICE_ASC"
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_DESC:
		return "PRICE_DESC"
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_RATING_DESC:
		return "RATING_DESC"
	default:
		return ""
	}
}

func parseCollectionSortOrder(raw string) (productv1.CollectionSortOrder, bool) {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "":
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_UNSPECIFIED, true
	case "MANUAL", "COLLECTION_SORT_ORDER_MANUAL":
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_MANUAL, true
	case "NEWEST", "COLLECTION_SORT_ORDER_NEWEST":
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_NEWEST, true
	case "PRICE_ASC", "COLLECTION_SORT_ORDER_PRICE_ASC":
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_ASC, true
	case "PRICE_DESC", "COLLECTION_SORT_ORDER_PRICE_DESC":
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_DESC, true
	case "RATING_DESC", "COLLECTION_SORT_ORDER_RATING_DESC":
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_RATING_DESC, true
	default:
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_UNSPECIFIED, false
	}
}

func toProtoSmartRules(in *collectionSmartRulesDTO) (*productv1.CollectionSmartRules, bool) {
	if in == nil {
		return nil, true
	}
	match, ok := parseCollectionRuleMatch(in.Match)
	if !ok {
		return nil, false
	}
	return &productv1.CollectionSmartRules{
		Match:       match,
		CategoryIds: in.CategoryIDs,
		MinPriceVnd: in.MinPriceVND,
		MaxPriceVnd: in.MaxPriceVND,
		InStockOnly: in.InStockOnly,
	}, true
}

func mapCollection(c *productv1.Collection, includeManualIDs bool) *collectionDTO {
	if c == nil {
		return nil
	}
	dto := &collectionDTO{
		ID:            c.GetId(),
		ShopID:        c.GetShopId(),
		Title:         c.GetTitle(),
		Slug:          c.GetSlug(),
		Description:   c.GetDescription(),
		CoverImageURL: c.GetCoverImageUrl(),
		Type:          collectionTypeString(c.GetType()),
		SortOrder:     collectionSortOrderString(c.GetSortOrder()),
		IsVisible:     c.GetIsVisible(),
		Position:      c.GetPosition(),
		ProductCount:  c.GetProductCount(),
		CreatedAt:     httpx.FormatTimestamp(c.GetCreatedAt()),
		UpdatedAt:     httpx.FormatTimestamp(c.GetUpdatedAt()),
	}
	if sr := c.GetSmartRules(); sr != nil {
		catIDs := sr.GetCategoryIds()
		if catIDs == nil {
			catIDs = []string{}
		}
		dto.SmartRules = &collectionSmartRulesDTO{
			Match:       collectionRuleMatchString(sr.GetMatch()),
			CategoryIDs: catIDs,
			MinPriceVND: sr.GetMinPriceVnd(),
			MaxPriceVND: sr.GetMaxPriceVnd(),
			InStockOnly: sr.GetInStockOnly(),
		}
	}
	if includeManualIDs && c.GetType() == productv1.CollectionType_COLLECTION_TYPE_MANUAL {
		ids := c.GetManualProductIds()
		if ids == nil {
			ids = []string{}
		}
		dto.ManualProductIDs = &ids
	}
	return dto
}

func mapPublicCollection(c *productv1.Collection) *collectionDTO {
	dto := mapCollection(c, false)
	if dto != nil {
		dto.ManualProductIDs = nil
	}
	return dto
}

func parseIncludeProductsQuery(r *http.Request) (bool, bool) {
	raw := strings.TrimSpace(r.URL.Query().Get("include_products"))
	if raw == "" {
		return true, true
	}
	b, err := strconv.ParseBool(raw)
	if err != nil {
		return false, false
	}
	return b, true
}

// handleListPublicCollections serves public visible collections for a shop (strips any caller JWT).
func (h *handler) handleListPublicCollections(w http.ResponseWriter, r *http.Request) {
	shopID := strings.TrimSpace(r.URL.Query().Get("shop_id"))
	if shopID == "" || uuid.Validate(shopID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "shop_id must be a valid UUID")
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	ctx, cancel := h.clients.PublicOutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Product.ListCollections(ctx, &productv1.ListCollectionsRequest{
		ShopId:        shopID,
		IncludeHidden: false,
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	items := make([]*collectionDTO, 0, len(resp.GetCollections()))
	for _, c := range resp.GetCollections() {
		items = append(items, mapPublicCollection(c))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":     items,
		"page":      page,
		"page_size": pageSize,
		"total":     resp.GetTotal(),
	})
}

// handleGetPublicCollectionBySlug serves a public visible collection and its public products (strips any caller JWT).
func (h *handler) handleGetPublicCollectionBySlug(w http.ResponseWriter, r *http.Request) {
	slug := strings.TrimSpace(chi.URLParam(r, "slug"))
	if slug == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "slug is required")
		return
	}
	shopID := strings.TrimSpace(r.URL.Query().Get("shop_id"))
	if shopID == "" || uuid.Validate(shopID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "shop_id must be a valid UUID")
		return
	}
	includeProducts, ok := parseIncludeProductsQuery(r)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "include_products must be a boolean")
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	ctx, cancel := h.clients.PublicOutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Product.GetCollection(ctx, &productv1.GetCollectionRequest{
		ShopId:          shopID,
		Slug:            slug,
		IncludeProducts: includeProducts,
		Page:            page,
		PageSize:        pageSize,
		SortBy:          strings.ToLower(strings.TrimSpace(r.URL.Query().Get("sort_by"))),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	products := make([]*productDTO, 0, len(resp.GetProducts()))
	for _, p := range resp.GetProducts() {
		products = append(products, mapPublicProduct(p))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"collection": mapPublicCollection(resp.GetCollection()),
		"products":   products,
		"page":       page,
		"page_size":  pageSize,
		"total":      resp.GetProductsTotal(),
	})
}

func (h *handler) handleSellerListCollections(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	// Always scope to verified JWT shop_id; ignore any client query shop_id.
	resp, err := h.clients.Product.ListCollections(ctx, &productv1.ListCollectionsRequest{
		ShopId:        shopID,
		Keyword:       r.URL.Query().Get("keyword"),
		IncludeHidden: true,
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	items := make([]*collectionDTO, 0, len(resp.GetCollections()))
	for _, c := range resp.GetCollections() {
		items = append(items, mapCollection(c, false))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":     items,
		"page":      page,
		"page_size": pageSize,
		"total":     resp.GetTotal(),
	})
}

func (h *handler) handleSellerCreateCollection(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}

	var body struct {
		Title            string                   `json:"title"`
		Slug             string                   `json:"slug"`
		Description      string                   `json:"description"`
		CoverImageURL    string                   `json:"cover_image_url"`
		Type             string                   `json:"type"`
		SmartRules       *collectionSmartRulesDTO `json:"smart_rules"`
		SortOrder        string                   `json:"sort_order"`
		IsVisible        *bool                    `json:"is_visible"`
		Position         int32                    `json:"position"`
		ManualProductIDs []string                 `json:"manual_product_ids"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	colType, ok := parseCollectionType(body.Type)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "type must be MANUAL or SMART")
		return
	}
	sortOrder, ok := parseCollectionSortOrder(body.SortOrder)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid sort_order value")
		return
	}
	smartRules, ok := toProtoSmartRules(body.SmartRules)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "smart_rules.match must be ALL or ANY")
		return
	}

	// Contract §9.5: POST defaults is_visible to true when omitted from the request body.
	isVisible := true
	if body.IsVisible != nil {
		isVisible = *body.IsVisible
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Product.CreateCollection(ctx, &productv1.CreateCollectionRequest{
		Title:            body.Title,
		Slug:             body.Slug,
		Description:      body.Description,
		CoverImageUrl:    body.CoverImageURL,
		Type:             colType,
		SmartRules:       smartRules,
		SortOrder:        sortOrder,
		IsVisible:        isVisible,
		Position:         body.Position,
		ManualProductIds: body.ManualProductIDs,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"collection": mapCollection(resp.GetCollection(), true),
	})
}

func (h *handler) handleSellerGetCollection(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(id) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid collection id")
		return
	}
	includeProducts, ok := parseIncludeProductsQuery(r)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "include_products must be a boolean")
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Product.GetCollection(ctx, &productv1.GetCollectionRequest{
		Id:              id,
		IncludeProducts: includeProducts,
		Page:            page,
		PageSize:        pageSize,
		SortBy:          strings.ToLower(strings.TrimSpace(r.URL.Query().Get("sort_by"))),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	col := resp.GetCollection()
	if col == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "collection not found")
		return
	}
	if col.GetShopId() != shopID {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "cannot access another shop's collection")
		return
	}

	products := make([]*productDTO, 0, len(resp.GetProducts()))
	for _, p := range resp.GetProducts() {
		products = append(products, mapProduct(p))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"collection": mapCollection(col, true),
		"products":   products,
		"page":       page,
		"page_size":  pageSize,
		"total":      resp.GetProductsTotal(),
	})
}

func (h *handler) handleSellerUpdateCollection(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(id) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid collection id")
		return
	}

	var body struct {
		Title         string                   `json:"title"`
		Slug          string                   `json:"slug"`
		Description   string                   `json:"description"`
		CoverImageURL string                   `json:"cover_image_url"`
		SmartRules    *collectionSmartRulesDTO `json:"smart_rules"`
		SortOrder     string                   `json:"sort_order"`
		IsVisible     *bool                    `json:"is_visible"`
		Position      *int32                   `json:"position"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	sortOrder, ok := parseCollectionSortOrder(body.SortOrder)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid sort_order value")
		return
	}
	smartRules, ok := toProtoSmartRules(body.SmartRules)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "smart_rules.match must be ALL or ANY")
		return
	}

	// Contract §9.5: PUT always forwards text fields and sets has_* strictly from body presence.
	req := &productv1.UpdateCollectionRequest{
		Id:            id,
		Title:         body.Title,
		Slug:          body.Slug,
		Description:   body.Description,
		CoverImageUrl: body.CoverImageURL,
		SortOrder:     sortOrder,
	}
	if body.SmartRules != nil {
		req.HasSmartRules = true
		req.SmartRules = smartRules
	}
	if body.IsVisible != nil {
		req.HasIsVisible = true
		req.IsVisible = *body.IsVisible
	}
	if body.Position != nil {
		req.HasPosition = true
		req.Position = *body.Position
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Product.UpdateCollection(ctx, req)
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"collection": mapCollection(resp.GetCollection(), true),
	})
}

func (h *handler) handleSellerSetCollectionProducts(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(id) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid collection id")
		return
	}

	var body struct {
		ProductIDs []string `json:"product_ids"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if body.ProductIDs == nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "product_ids is required")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Product.SetCollectionProducts(ctx, &productv1.SetCollectionProductsRequest{
		CollectionId: id,
		ProductIds:   body.ProductIDs,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"collection": mapCollection(resp.GetCollection(), true),
	})
}

func (h *handler) handleSellerDeleteCollection(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(id) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid collection id")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Product.DeleteCollection(ctx, &productv1.DeleteCollectionRequest{
		Id: id,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ok": resp.GetOk(),
	})
}
