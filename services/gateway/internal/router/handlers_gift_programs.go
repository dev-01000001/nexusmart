package router

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

// giftItemDTO is one gift line of a previewed order, or what the order still misses to earn it.
type giftItemDTO struct {
	GiftProgramID    string `json:"gift_program_id"`
	ProgramName      string `json:"program_name"`
	SKUID            string `json:"sku_id"`
	ProductID        string `json:"product_id"`
	ProductName      string `json:"product_name"`
	SKUName          string `json:"sku_name"`
	ImageURL         string `json:"image_url"`
	UnitPriceVND     int64  `json:"unit_price_vnd"`
	BuyQuantity      int32  `json:"buy_quantity"`
	GiftQuantity     int32  `json:"gift_quantity"`
	Quantity         int32  `json:"quantity"`
	EntitledQuantity int32  `json:"entitled_quantity"`
	ShortageReason   string `json:"shortage_reason"`
	MissingQuantity  int32  `json:"missing_quantity"`
	MissingOrderVND  int64  `json:"missing_order_vnd"`
	SameSKU          bool   `json:"same_sku"`
}

type giftProductDTO struct {
	SKUID        string `json:"sku_id"`
	ProductID    string `json:"product_id"`
	ProductName  string `json:"product_name"`
	SKUName      string `json:"sku_name"`
	ImageURL     string `json:"image_url"`
	UnitPriceVND int64  `json:"unit_price_vnd"`
}

type giftProgramSKUDTO struct {
	SKUID     string `json:"sku_id"`
	ProductID string `json:"product_id"`
}

type giftProgramDTO struct {
	ID               string              `json:"id"`
	ShopID           string              `json:"shop_id"`
	Name             string              `json:"name"`
	StartsAt         string              `json:"starts_at"`
	EndsAt           string              `json:"ends_at"`
	Status           string              `json:"status"`
	SKUs             []giftProgramSKUDTO `json:"skus"`
	BuyQuantity      int32               `json:"buy_quantity"`
	GiftQuantity     int32               `json:"gift_quantity"`
	Gift             *giftProductDTO     `json:"gift"` // null: the gift is the bought SKU itself.
	MinOrderVND      int64               `json:"min_order_vnd"`
	MaxGiftsPerOrder int32               `json:"max_gifts_per_order"`
	PerUserLimit     int32               `json:"per_user_limit"`
	TotalLimit       int32               `json:"total_limit"`
	GiftedCount      int32               `json:"gifted_count"`
	CreatedAt        string              `json:"created_at,omitempty"`
	UpdatedAt        string              `json:"updated_at,omitempty"`
}

func mapGiftItems(gifts []*promotionv1.GiftItem) []giftItemDTO {
	out := make([]giftItemDTO, 0, len(gifts))
	for _, g := range gifts {
		out = append(out, giftItemDTO{
			GiftProgramID:    g.GetGiftProgramId(),
			ProgramName:      g.GetProgramName(),
			SKUID:            g.GetSkuId(),
			ProductID:        g.GetProductId(),
			ProductName:      g.GetProductName(),
			SKUName:          g.GetSkuName(),
			ImageURL:         g.GetImageUrl(),
			UnitPriceVND:     g.GetUnitPriceVnd(),
			BuyQuantity:      g.GetBuyQuantity(),
			GiftQuantity:     g.GetGiftQuantity(),
			Quantity:         g.GetQuantity(),
			EntitledQuantity: g.GetEntitledQuantity(),
			ShortageReason:   g.GetShortageReason(),
			MissingQuantity:  g.GetMissingQuantity(),
			MissingOrderVND:  g.GetMissingOrderVnd(),
			SameSKU:          g.GetSameSku(),
		})
	}
	return out
}

func mapGiftProgram(p *promotionv1.GiftProgram) *giftProgramDTO {
	out := &giftProgramDTO{
		ID:               p.GetId(),
		ShopID:           p.GetShopId(),
		Name:             p.GetName(),
		StartsAt:         httpx.FormatTimestamp(p.GetStartsAt()),
		EndsAt:           httpx.FormatTimestamp(p.GetEndsAt()),
		Status:           shopDiscountProgramStatusString(p.GetStatus()),
		SKUs:             make([]giftProgramSKUDTO, 0, len(p.GetSkus())),
		BuyQuantity:      p.GetBuyQuantity(),
		GiftQuantity:     p.GetGiftQuantity(),
		MinOrderVND:      p.GetMinOrderVnd(),
		MaxGiftsPerOrder: p.GetMaxGiftsPerOrder(),
		PerUserLimit:     p.GetPerUserLimit(),
		TotalLimit:       p.GetTotalLimit(),
		GiftedCount:      p.GetGiftedCount(),
		CreatedAt:        httpx.FormatTimestamp(p.GetCreatedAt()),
		UpdatedAt:        httpx.FormatTimestamp(p.GetUpdatedAt()),
	}
	for _, s := range p.GetSkus() {
		out.SKUs = append(out.SKUs, giftProgramSKUDTO{SKUID: s.GetSkuId(), ProductID: s.GetProductId()})
	}
	if g := p.GetGift(); g != nil {
		out.Gift = &giftProductDTO{
			SKUID: g.GetSkuId(), ProductID: g.GetProductId(), ProductName: g.GetProductName(),
			SKUName: g.GetSkuName(), ImageURL: g.GetImageUrl(), UnitPriceVND: g.GetUnitPriceVnd(),
		}
	}
	return out
}

func mapGiftPrograms(programs []*promotionv1.GiftProgram) []*giftProgramDTO {
	out := make([]*giftProgramDTO, 0, len(programs))
	for _, p := range programs {
		out = append(out, mapGiftProgram(p))
	}
	return out
}

func (h *handler) handleListActiveGiftPrograms(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	skuIDs, skuErr := parseSKUIDsQuery(q)
	if skuErr != "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", skuErr)
		return
	}
	shopID := strings.TrimSpace(q.Get("shop_id"))
	if len(skuIDs) == 0 && shopID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "sku_ids or shop_id query parameter is required")
		return
	}
	ctx, cancel := h.clients.PublicOutgoingContext(r.Context())
	defer cancel()
	resp, err := h.clients.Promotion.ListActiveGiftPrograms(ctx, &promotionv1.ListActiveGiftProgramsRequest{SkuIds: skuIDs, ShopId: shopID})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"programs": mapGiftPrograms(resp.GetPrograms())})
}

func (h *handler) handleSellerListGiftPrograms(w http.ResponseWriter, r *http.Request) {
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	rawStatus := strings.TrimSpace(r.URL.Query().Get("status"))
	st := parseShopDiscountProgramStatus(rawStatus)
	if rawStatus != "" && st == promotionv1.ShopDiscountProgramStatus_SHOP_DISCOUNT_PROGRAM_STATUS_UNSPECIFIED {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "status must be SCHEDULED, ACTIVE, or ENDED")
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()
	resp, err := h.clients.Promotion.ListGiftPrograms(ctx, &promotionv1.ListGiftProgramsRequest{
		ShopId: auth.ShopIDFromContext(r.Context()), Status: st, Page: page, PageSize: pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":     mapGiftPrograms(resp.GetPrograms()),
		"page":      page,
		"page_size": pageSize,
		"total":     resp.GetTotal(),
	})
}

// decodeGiftProgram reads the body shared by create and update. It answers the request itself on error.
func decodeGiftProgram(w http.ResponseWriter, r *http.Request) (*promotionv1.GiftProgramInput, bool) {
	var body struct {
		Name             string   `json:"name"`
		StartsAt         string   `json:"starts_at"`
		EndsAt           string   `json:"ends_at"`
		SKUIDs           []string `json:"sku_ids"`
		BuyQuantity      int32    `json:"buy_quantity"`
		GiftQuantity     int32    `json:"gift_quantity"`
		GiftSKUID        string   `json:"gift_sku_id"`
		MinOrderVND      int64    `json:"min_order_vnd"`
		MaxGiftsPerOrder int32    `json:"max_gifts_per_order"`
		PerUserLimit     int32    `json:"per_user_limit"`
		TotalLimit       int32    `json:"total_limit"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return nil, false
	}
	startsAt, err := httpx.ParseTimestamp(body.StartsAt)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid starts_at timestamp")
		return nil, false
	}
	endsAt, err := httpx.ParseTimestamp(body.EndsAt)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid ends_at timestamp")
		return nil, false
	}
	return &promotionv1.GiftProgramInput{
		Name: body.Name, StartsAt: startsAt, EndsAt: endsAt, SkuIds: body.SKUIDs,
		BuyQuantity: body.BuyQuantity, GiftQuantity: body.GiftQuantity, GiftSkuId: body.GiftSKUID,
		MinOrderVnd: body.MinOrderVND, MaxGiftsPerOrder: body.MaxGiftsPerOrder,
		PerUserLimit: body.PerUserLimit, TotalLimit: body.TotalLimit,
	}, true
}

func writeSavedGiftProgram(w http.ResponseWriter, statusCode int, p *promotionv1.GiftProgram, warnings []string) {
	if warnings == nil {
		warnings = []string{}
	}
	httpx.WriteJSON(w, statusCode, map[string]any{"program": mapGiftProgram(p), "warnings": warnings})
}

func (h *handler) handleSellerCreateGiftProgram(w http.ResponseWriter, r *http.Request) {
	in, ok := decodeGiftProgram(w, r)
	if !ok {
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()
	resp, err := h.clients.Promotion.CreateGiftProgram(ctx, &promotionv1.CreateGiftProgramRequest{Program: in})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	writeSavedGiftProgram(w, http.StatusCreated, resp.GetProgram(), resp.GetWarnings())
}

func (h *handler) handleSellerUpdateGiftProgram(w http.ResponseWriter, r *http.Request) {
	in, ok := decodeGiftProgram(w, r)
	if !ok {
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()
	resp, err := h.clients.Promotion.UpdateGiftProgram(ctx, &promotionv1.UpdateGiftProgramRequest{ProgramId: chi.URLParam(r, "id"), Program: in})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	writeSavedGiftProgram(w, http.StatusOK, resp.GetProgram(), resp.GetWarnings())
}

func (h *handler) handleSellerEndGiftProgram(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()
	resp, err := h.clients.Promotion.EndGiftProgram(ctx, &promotionv1.EndGiftProgramRequest{ProgramId: chi.URLParam(r, "id")})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"program": mapGiftProgram(resp.GetProgram())})
}
