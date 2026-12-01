package router

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	cartv1 "github.com/nexusmart/core/gen/go/nexusmart/cart/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

type cartItemDTO struct {
	SKUID             string `json:"sku_id"`
	ProductID         string `json:"product_id"`
	ShopID            string `json:"shop_id"`
	ProductName       string `json:"product_name"`
	SKUName           string `json:"sku_name"`
	ImageURL          string `json:"image_url"`
	PriceVND          int64  `json:"price_vnd"`
	AddedPriceVND     int64  `json:"added_price_vnd"`
	PriceChanged      bool   `json:"price_changed"`
	Quantity          int32  `json:"quantity"`
	AvailableStock    int32  `json:"available_stock"`
	WeightGrams       int32  `json:"weight_grams"`
	Selected          bool   `json:"selected"`
	Unavailable       bool   `json:"unavailable"`
	UnavailableReason string `json:"unavailable_reason"`
}

type cartShopGroupDTO struct {
	ShopID           string         `json:"shop_id"`
	ShopName         string         `json:"shop_name"`
	Items            []*cartItemDTO `json:"items"`
	SubtotalVND      int64          `json:"subtotal_vnd"`
	TotalWeightGrams int32          `json:"total_weight_grams"`
}

type cartDTO struct {
	UserID              string              `json:"user_id"`
	ShopGroups          []*cartShopGroupDTO `json:"shop_groups"`
	TotalItems          int32               `json:"total_items"`
	TotalVND            int64               `json:"total_vnd"`
	SelectedTotalItems  int32               `json:"selected_total_items"`
	SelectedSubtotalVND int64               `json:"selected_subtotal_vnd"`
}

func mapCart(c *cartv1.Cart) *cartDTO {
	if c == nil {
		return &cartDTO{ShopGroups: []*cartShopGroupDTO{}}
	}
	groups := make([]*cartShopGroupDTO, 0, len(c.GetShopGroups()))
	for _, g := range c.GetShopGroups() {
		items := make([]*cartItemDTO, 0, len(g.GetItems()))
		for _, it := range g.GetItems() {
			items = append(items, &cartItemDTO{
				SKUID:             it.GetSkuId(),
				ProductID:         it.GetProductId(),
				ShopID:            it.GetShopId(),
				ProductName:       it.GetProductName(),
				SKUName:           it.GetSkuName(),
				ImageURL:          it.GetImageUrl(),
				PriceVND:          it.GetPriceVnd(),
				AddedPriceVND:     it.GetAddedPriceVnd(),
				PriceChanged:      it.GetPriceChanged(),
				Quantity:          it.GetQuantity(),
				AvailableStock:    it.GetAvailableStock(),
				WeightGrams:       it.GetWeightGrams(),
				Selected:          it.GetSelected(),
				Unavailable:       it.GetUnavailable(),
				UnavailableReason: it.GetUnavailableReason(),
			})
		}
		groups = append(groups, &cartShopGroupDTO{
			ShopID:           g.GetShopId(),
			ShopName:         g.GetShopName(),
			Items:            items,
			SubtotalVND:      g.GetSubtotalVnd(),
			TotalWeightGrams: g.GetTotalWeightGrams(),
		})
	}
	return &cartDTO{
		UserID:              c.GetUserId(),
		ShopGroups:          groups,
		TotalItems:          c.GetTotalItems(),
		TotalVND:            c.GetTotalVnd(),
		SelectedTotalItems:  c.GetSelectedTotalItems(),
		SelectedSubtotalVND: c.GetSelectedSubtotalVnd(),
	}
}

func (h *handler) handleGetCart(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Cart.GetCart(ctx, &cartv1.GetCartRequest{
		UserId: auth.UserIDFromContext(r.Context()),
		ShopId: strings.TrimSpace(r.URL.Query().Get("shop_id")),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"cart": mapCart(resp.GetCart())})
}

func (h *handler) handleAddCartItem(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SKUID            string `json:"sku_id"`
		Quantity         int32  `json:"quantity"`
		StorefrontShopID string `json:"storefront_shop_id"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	skuID := strings.TrimSpace(body.SKUID)
	storefrontShopID := strings.TrimSpace(body.StorefrontShopID)

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	if storefrontShopID != "" && skuID != "" {
		if h.clients.Product == nil {
			httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "product service unavailable")
			return
		}
		skuResp, err := h.clients.Product.GetSKUsBatch(ctx, &productv1.GetSKUsBatchRequest{
			SkuIds: []string{skuID},
		})
		if err != nil {
			httpx.WriteGRPCError(w, r, err)
			return
		}
		var matched *productv1.SKU
		for _, sk := range skuResp.GetSkus() {
			if sk.GetId() == skuID {
				matched = sk
				break
			}
		}
		if matched == nil || strings.TrimSpace(matched.GetShopId()) != storefrontShopID {
			httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", fmt.Sprintf("sku %s not found", skuID))
			return
		}
	}

	resp, err := h.clients.Cart.AddItem(ctx, &cartv1.AddItemRequest{
		UserId:   auth.UserIDFromContext(r.Context()),
		SkuId:    skuID,
		Quantity: body.Quantity,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"cart":             mapCart(resp.GetCart()),
		"clamped_to_stock": resp.GetClampedToStock(),
	})
}

func (h *handler) handleUpdateCartItem(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Quantity int32 `json:"quantity"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Cart.UpdateItemQty(ctx, &cartv1.UpdateItemQtyRequest{
		UserId:   auth.UserIDFromContext(r.Context()),
		SkuId:    chi.URLParam(r, "sku_id"),
		Quantity: body.Quantity,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"cart":             mapCart(resp.GetCart()),
		"clamped_to_stock": resp.GetClampedToStock(),
	})
}

func (h *handler) handleRemoveCartItem(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Cart.RemoveItem(ctx, &cartv1.RemoveItemRequest{
		UserId: auth.UserIDFromContext(r.Context()),
		SkuId:  chi.URLParam(r, "sku_id"),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"cart": mapCart(resp.GetCart())})
}

func (h *handler) handleClearCart(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SKUIDs []string `json:"sku_ids"`
		ShopID string   `json:"shop_id"`
	}
	if err := httpx.DecodeOptionalJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	shopID := strings.TrimSpace(body.ShopID)
	if shopID == "" {
		shopID = strings.TrimSpace(r.URL.Query().Get("shop_id"))
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Cart.ClearItems(ctx, &cartv1.ClearItemsRequest{
		UserId: auth.UserIDFromContext(r.Context()),
		SkuIds: body.SKUIDs,
		ShopId: shopID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"ok": resp.GetOk()})
}

const maxCartSelectionSKUIDs = 200

func (h *handler) handleSetCartSelection(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SKUIDs   []string `json:"sku_ids"`
		Selected *bool    `json:"selected"`
		ShopID   string   `json:"shop_id"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if body.Selected == nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "selected is required")
		return
	}
	if len(body.SKUIDs) > maxCartSelectionSKUIDs {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", fmt.Sprintf("sku_ids must not exceed %d items", maxCartSelectionSKUIDs))
		return
	}
	shopID := strings.TrimSpace(body.ShopID)
	if shopID == "" {
		shopID = strings.TrimSpace(r.URL.Query().Get("shop_id"))
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Cart.SetItemsSelected(ctx, &cartv1.SetItemsSelectedRequest{
		UserId:   auth.UserIDFromContext(r.Context()),
		ShopId:   shopID,
		SkuIds:   body.SKUIDs,
		Selected: *body.Selected,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"cart": mapCart(resp.GetCart())})
}
