package router

import (
	"errors"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

var resourceIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`)

func isValidResourceID(raw string) bool {
	return resourceIDPattern.MatchString(strings.TrimSpace(raw))
}

func parseClampedPagination(r *http.Request, pageKey, sizeKey string, defaultSize, maxSize int32) (int32, int32, error) {
	q := r.URL.Query()
	pageSize := defaultSize
	if rawSize := strings.TrimSpace(q.Get(sizeKey)); rawSize != "" {
		n, err := strconv.ParseInt(rawSize, 10, 64)
		if err != nil {
			if errors.Is(err, strconv.ErrRange) && !strings.HasPrefix(rawSize, "-") {
				pageSize = maxSize
			}
		} else if n > 0 {
			if n > int64(maxSize) {
				pageSize = maxSize
			} else {
				pageSize = int32(n)
			}
		}
	}

	rawPage := strings.TrimSpace(q.Get(pageKey))
	if rawPage == "" {
		return 1, pageSize, nil
	}
	page64, parseErr := strconv.ParseInt(rawPage, 10, 64)
	if parseErr != nil {
		if errors.Is(parseErr, strconv.ErrRange) && !strings.HasPrefix(rawPage, "-") {
			return 0, 0, errors.New("page exceeds maximum pagination offset")
		}
		return 1, pageSize, nil
	}
	if page64 <= 0 {
		return 1, pageSize, nil
	}
	if page64 > math.MaxInt32 || (page64-1)*int64(pageSize) > math.MaxInt32 {
		return 0, 0, errors.New("page exceeds maximum pagination offset")
	}
	return int32(page64), pageSize, nil
}

type shopCustomerDTO struct {
	ShopID               string                   `json:"shop_id"`
	BuyerID              string                   `json:"buyer_id"`
	DisplayName          string                   `json:"display_name"`
	PhoneMasked          string                   `json:"phone_masked"`
	OrdersCount          int32                    `json:"orders_count"`
	CompletedOrdersCount int32                    `json:"completed_orders_count"`
	CancelledOrdersCount int32                    `json:"cancelled_orders_count"`
	ReturnedOrdersCount  int32                    `json:"returned_orders_count"`
	TotalSpentVND        int64                    `json:"total_spent_vnd"`
	LastOrderID          string                   `json:"last_order_id"`
	LastOrderCode        string                   `json:"last_order_code"`
	LastOrderStatus      string                   `json:"last_order_status"`
	LastOrderAt          string                   `json:"last_order_at,omitempty"`
	FirstOrderAt         string                   `json:"first_order_at,omitempty"`
	LastShippingAddress  *orderAddressSnapshotDTO `json:"last_shipping_address,omitempty"`
	Note                 string                   `json:"note"`
	Tags                 []string                 `json:"tags"`
	NoteUpdatedAt        string                   `json:"note_updated_at,omitempty"`
}

type shopCustomerOrderSummaryDTO struct {
	OrderID         string `json:"order_id"`
	OrderCode       string `json:"order_code"`
	Status          string `json:"status"`
	TotalPayableVND int64  `json:"total_payable_vnd"`
	RefundedVND     int64  `json:"refunded_vnd"`
	CreatedAt       string `json:"created_at,omitempty"`
}

func mapShopCustomer(c *orderv1.ShopCustomer) *shopCustomerDTO {
	if c == nil {
		return nil
	}
	tags := c.GetTags()
	if tags == nil {
		tags = []string{}
	}
	return &shopCustomerDTO{
		ShopID:               c.GetShopId(),
		BuyerID:              c.GetBuyerId(),
		DisplayName:          c.GetDisplayName(),
		PhoneMasked:          c.GetPhoneMasked(),
		OrdersCount:          c.GetOrdersCount(),
		CompletedOrdersCount: c.GetCompletedOrdersCount(),
		CancelledOrdersCount: c.GetCancelledOrdersCount(),
		ReturnedOrdersCount:  c.GetReturnedOrdersCount(),
		TotalSpentVND:        c.GetTotalSpentVnd(),
		LastOrderID:          c.GetLastOrderId(),
		LastOrderCode:        c.GetLastOrderCode(),
		LastOrderStatus:      orderStatusString(c.GetLastOrderStatus()),
		LastOrderAt:          httpx.FormatTimestamp(c.GetLastOrderAt()),
		FirstOrderAt:         httpx.FormatTimestamp(c.GetFirstOrderAt()),
		LastShippingAddress:  mapOrderAddressSnapshot(c.GetLastShippingAddress()),
		Note:                 c.GetNote(),
		Tags:                 tags,
		NoteUpdatedAt:        httpx.FormatTimestamp(c.GetNoteUpdatedAt()),
	}
}

func mapShopCustomerOrderSummary(o *orderv1.ShopCustomerOrderSummary) *shopCustomerOrderSummaryDTO {
	if o == nil {
		return nil
	}
	return &shopCustomerOrderSummaryDTO{
		OrderID:         o.GetOrderId(),
		OrderCode:       o.GetOrderCode(),
		Status:          orderStatusString(o.GetStatus()),
		TotalPayableVND: o.GetTotalPayableVnd(),
		RefundedVND:     o.GetRefundedVnd(),
		CreatedAt:       httpx.FormatTimestamp(o.GetCreatedAt()),
	}
}

func (h *handler) handleSellerListCustomers(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	q := r.URL.Query()
	var minSpentVND int64
	if raw := strings.TrimSpace(q.Get("min_spent_vnd")); raw != "" {
		v, parseErr := strconv.ParseInt(raw, 10, 64)
		if parseErr != nil || v < 0 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "min_spent_vnd must be a non-negative integer")
			return
		}
		minSpentVND = v
	}

	var minOrders int32
	if raw := strings.TrimSpace(q.Get("min_orders")); raw != "" {
		v, parseErr := strconv.ParseInt(raw, 10, 32)
		if parseErr != nil || v < 0 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "min_orders must be a non-negative integer")
			return
		}
		minOrders = int32(v)
	}

	sortBy := strings.TrimSpace(q.Get("sort_by"))
	switch sortBy {
	case "", "last_order_desc", "total_spent_desc", "orders_count_desc", "first_order_desc":
	default:
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid sort_by value")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	// Always scope to verified JWT shop_id; ignore any client query shop_id.
	resp, err := h.clients.Order.ListShopCustomers(ctx, &orderv1.ListShopCustomersRequest{
		ShopId:      shopID,
		Keyword:     q.Get("keyword"),
		Tag:         q.Get("tag"),
		MinSpentVnd: minSpentVND,
		MinOrders:   minOrders,
		SortBy:      sortBy,
		Page:        page,
		PageSize:    pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	items := make([]*shopCustomerDTO, 0, len(resp.GetCustomers()))
	for _, c := range resp.GetCustomers() {
		items = append(items, mapShopCustomer(c))
	}
	availableTags := resp.GetAvailableTags()
	if availableTags == nil {
		availableTags = []string{}
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":          items,
		"available_tags": availableTags,
		"page":           page,
		"page_size":      pageSize,
		"total":          resp.GetTotal(),
	})
}

func (h *handler) handleSellerGetCustomer(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	buyerID := strings.TrimSpace(chi.URLParam(r, "buyer_id"))
	if !isValidResourceID(buyerID) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid buyer_id")
		return
	}

	ordersPage, ordersPageSize, err := parseClampedPagination(r, "orders_page", "orders_page_size", 10, 50)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Order.GetShopCustomer(ctx, &orderv1.GetShopCustomerRequest{
		ShopId:         shopID,
		BuyerId:        buyerID,
		OrdersPage:     ordersPage,
		OrdersPageSize: ordersPageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	orders := make([]*shopCustomerOrderSummaryDTO, 0, len(resp.GetRecentOrders()))
	for _, o := range resp.GetRecentOrders() {
		orders = append(orders, mapShopCustomerOrderSummary(o))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"customer":         mapShopCustomer(resp.GetCustomer()),
		"orders":           orders,
		"orders_page":      ordersPage,
		"orders_page_size": ordersPageSize,
		"orders_total":     resp.GetOrdersTotal(),
	})
}

func (h *handler) handleSellerUpdateCustomerCRM(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	buyerID := strings.TrimSpace(chi.URLParam(r, "buyer_id"))
	if !isValidResourceID(buyerID) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid buyer_id")
		return
	}

	var body struct {
		Note *string   `json:"note"`
		Tags *[]string `json:"tags"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if body.Note == nil && body.Tags == nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "at least one of note or tags is required")
		return
	}

	req := &orderv1.UpdateShopCustomerCRMRequest{
		ShopId:  shopID,
		BuyerId: buyerID,
	}
	if body.Note != nil {
		req.HasNote = true
		req.Note = *body.Note
	}
	if body.Tags != nil {
		req.HasTags = true
		req.Tags = *body.Tags
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.Order.UpdateShopCustomerCRM(ctx, req)
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"customer": mapShopCustomer(resp.GetCustomer()),
	})
}
