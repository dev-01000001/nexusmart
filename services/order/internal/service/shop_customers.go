package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/statemachine"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// Trần dữ liệu khách hàng của cửa hàng (W2-A, hợp đồng §3.4).
const (
	shopCustomerDefaultPageSize       = 20
	shopCustomerMaxPageSize           = 100
	shopCustomerOrdersDefaultPageSize = 10
	shopCustomerOrdersMaxPageSize     = 50
	shopCustomerNoteMaxRunes          = 2000
	shopCustomerMaxTags               = 20
	shopCustomerTagMaxRunes           = 32
	shopCustomerKeywordMaxRunes       = 100
	shopCustomerMaxBuyerIDs           = 100
	shopCustomerDefaultSort           = "last_order_desc"
)

var shopCustomerSorts = map[string]bool{
	"last_order_desc":   true,
	"total_spent_desc":  true,
	"orders_count_desc": true,
	"first_order_desc":  true,
}

const shopCustomerNotFoundMsg = "không tìm thấy khách hàng này tại cửa hàng"

// resolveShopCustomerShopID scopes reads: sellers always get their verified JWT shop_id (client value ignored),
// staff with orders.read must pass shop_id explicitly, everyone else is denied.
func resolveShopCustomerShopID(caller callerIdentity, reqShopID string) (string, error) {
	if caller.Service != "" {
		return "", status.Error(codes.PermissionDenied, "service tokens cannot read shop customers")
	}
	if caller.Role == auth.RoleSeller {
		if caller.ShopID == "" {
			return "", status.Error(codes.PermissionDenied, "tài khoản người bán chưa gắn với cửa hàng")
		}
		return caller.ShopID, nil
	}
	if caller.HasCapability(auth.CapOrdersRead) {
		shopID := strings.TrimSpace(reqShopID)
		if shopID == "" {
			return "", status.Error(codes.InvalidArgument, "shop_id is required")
		}
		return shopID, nil
	}
	return "", status.Error(codes.PermissionDenied, "seller or orders.read capability required")
}

// parseShopCustomerKeyword returns the escaped ILIKE pattern for display_name and, when the keyword is exactly
// 4 digits, the phone suffix to match. Full phone numbers are rejected (no user-enumeration oracle).
func parseShopCustomerKeyword(raw string) (pattern, phoneLast4 string, err error) {
	kw := strings.TrimSpace(raw)
	if kw == "" {
		return "", "", nil
	}
	if utf8.RuneCountInString(kw) > shopCustomerKeywordMaxRunes || strings.ContainsRune(kw, 0) {
		return "", "", status.Errorf(codes.InvalidArgument, "từ khóa tìm kiếm tối đa %d ký tự", shopCustomerKeywordMaxRunes)
	}
	digits, phoneLike := 0, true
	for _, r := range kw {
		switch {
		case r >= '0' && r <= '9':
			digits++
		case strings.ContainsRune(" +-.()", r):
		default:
			phoneLike = false
		}
	}
	if phoneLike && digits > 4 {
		return "", "", status.Error(codes.InvalidArgument, "chỉ hỗ trợ tìm theo 4 chữ số cuối của số điện thoại")
	}
	if phoneLike && digits == 4 && len(kw) == 4 {
		phoneLast4 = kw
	}
	return store.EscapeILIKEPattern(kw), phoneLast4, nil
}

func normalizeShopCustomerTag(raw string) (string, error) {
	tag := strings.ToLower(strings.TrimSpace(raw))
	n := utf8.RuneCountInString(tag)
	if n < 1 || n > shopCustomerTagMaxRunes {
		return "", status.Errorf(codes.InvalidArgument, "mỗi tag dài từ 1 đến %d ký tự", shopCustomerTagMaxRunes)
	}
	if strings.IndexFunc(tag, unicode.IsControl) >= 0 {
		return "", status.Error(codes.InvalidArgument, "tag chứa ký tự không hợp lệ")
	}
	return tag, nil
}

// normalizeShopCustomerTags trims, lowercases and de-duplicates (first occurrence wins); never returns nil
// because a NULL text[] would violate shop_customer_notes.tags NOT NULL.
func normalizeShopCustomerTags(raw []string) ([]string, error) {
	out := make([]string, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, r := range raw {
		tag, err := normalizeShopCustomerTag(r)
		if err != nil {
			return nil, err
		}
		if seen[tag] {
			continue
		}
		seen[tag] = true
		out = append(out, tag)
	}
	if len(out) > shopCustomerMaxTags {
		return nil, status.Errorf(codes.InvalidArgument, "tối đa %d tag cho mỗi khách hàng", shopCustomerMaxTags)
	}
	return out, nil
}

func validateShopCustomerNote(raw string) (string, error) {
	note := strings.TrimSpace(raw)
	if strings.ContainsRune(note, 0) {
		return "", status.Error(codes.InvalidArgument, "ghi chú chứa ký tự không hợp lệ")
	}
	if utf8.RuneCountInString(note) > shopCustomerNoteMaxRunes {
		return "", status.Errorf(codes.InvalidArgument, "ghi chú tối đa %d ký tự", shopCustomerNoteMaxRunes)
	}
	return note, nil
}

// shopCustomerPage clamps page/page_size like ListOrders and returns LIMIT/OFFSET.
func shopCustomerPage(page, pageSize, def, maxSize int32) (int32, int32, int64) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = def
	}
	if pageSize > maxSize {
		pageSize = maxSize
	}
	return page, pageSize, int64(page-1) * int64(pageSize)
}

// normalizeShopCustomerBuyerIDs validates, trims, and deduplicates buyer_ids (max 100).
// Always returns a non-nil slice so SQL array parameters never bind NULL.
func normalizeShopCustomerBuyerIDs(raw []string) ([]string, error) {
	if len(raw) == 0 {
		return []string{}, nil
	}
	if len(raw) > shopCustomerMaxBuyerIDs {
		return nil, status.Errorf(codes.InvalidArgument, "buyer_ids tối đa %d phần tử", shopCustomerMaxBuyerIDs)
	}
	out := make([]string, 0, len(raw))
	seen := make(map[string]struct{}, len(raw))
	for _, r := range raw {
		id := strings.TrimSpace(r)
		if id == "" || strings.ContainsRune(id, 0) {
			return nil, status.Error(codes.InvalidArgument, "buyer_ids chứa giá trị không hợp lệ")
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

func buildListShopCustomersParams(shopID string, req *orderv1.ListShopCustomersRequest) (db.ListShopCustomersParams, error) {
	pattern, last4, err := parseShopCustomerKeyword(req.GetKeyword())
	if err != nil {
		return db.ListShopCustomersParams{}, err
	}
	buyerIDs, err := normalizeShopCustomerBuyerIDs(req.GetBuyerIds())
	if err != nil {
		return db.ListShopCustomersParams{}, err
	}
	var tag string
	if strings.TrimSpace(req.GetTag()) != "" {
		if tag, err = normalizeShopCustomerTag(req.GetTag()); err != nil {
			return db.ListShopCustomersParams{}, err
		}
	}
	if req.GetMinSpentVnd() < 0 || req.GetMinOrders() < 0 {
		return db.ListShopCustomersParams{}, status.Error(codes.InvalidArgument, "min_spent_vnd và min_orders không được âm")
	}
	sortBy := strings.TrimSpace(req.GetSortBy())
	if sortBy == "" {
		sortBy = shopCustomerDefaultSort
	}
	if !shopCustomerSorts[sortBy] {
		return db.ListShopCustomersParams{}, status.Error(codes.InvalidArgument, "sort_by phải là last_order_desc, total_spent_desc, orders_count_desc hoặc first_order_desc")
	}
	_, limit, offset := shopCustomerPage(req.GetPage(), req.GetPageSize(), shopCustomerDefaultPageSize, shopCustomerMaxPageSize)
	return db.ListShopCustomersParams{
		ShopID:         shopID,
		KeywordPattern: pattern,
		PhoneLast4:     last4,
		Tag:            tag,
		MinSpentVnd:    req.GetMinSpentVnd(),
		MinOrders:      req.GetMinOrders(),
		SortBy:         sortBy,
		PageOffset:     offset,
		PageLimit:      limit,
		BuyerIds:       buyerIDs,
	}, nil
}

func maskShopCustomerPhone(phone string) string {
	if strings.TrimSpace(phone) == "" {
		return ""
	}
	return logger.MaskPhone(phone)
}

// shopCustomerToProto maps a computed row; the phone is always masked (also inside last_shipping_address).
func shopCustomerToProto(shopID string, r store.ShopCustomerRow) *orderv1.ShopCustomer {
	addr := &orderv1.OrderAddressSnapshot{}
	if len(r.ShippingAddressJSON) > 0 {
		_ = json.Unmarshal(r.ShippingAddressJSON, addr)
	}
	addr.RecipientPhone = maskShopCustomerPhone(addr.RecipientPhone)
	c := &orderv1.ShopCustomer{
		ShopId:               shopID,
		BuyerId:              r.BuyerID,
		DisplayName:          addr.GetRecipientName(),
		PhoneMasked:          addr.GetRecipientPhone(),
		OrdersCount:          r.OrdersCount,
		CompletedOrdersCount: r.CompletedOrdersCount,
		CancelledOrdersCount: r.CancelledOrdersCount,
		ReturnedOrdersCount:  r.ReturnedOrdersCount,
		TotalSpentVnd:        r.TotalSpentVnd,
		LastOrderId:          r.LastOrderID,
		LastOrderCode:        r.LastOrderCode,
		LastOrderStatus:      statemachine.StringToStatus(r.LastOrderStatus),
		LastOrderAt:          timestamppb.New(r.LastOrderAt),
		FirstOrderAt:         timestamppb.New(r.FirstOrderAt),
		LastShippingAddress:  addr,
		Note:                 r.Note,
		Tags:                 r.Tags,
	}
	if r.NoteUpdatedAt != nil {
		c.NoteUpdatedAt = timestamppb.New(*r.NoteUpdatedAt)
	}
	return c
}

func mapShopCustomerError(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return status.Error(codes.NotFound, shopCustomerNotFoundMsg)
	}
	return mapStoreError(err)
}

// ListShopCustomers lists customers of one shop computed on read from orders (W2-A).
func (s *OrderService) ListShopCustomers(ctx context.Context, req *orderv1.ListShopCustomersRequest) (*orderv1.ListShopCustomersResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	shopID, err := resolveShopCustomerShopID(caller, req.GetShopId())
	if err != nil {
		return nil, err
	}
	params, err := buildListShopCustomersParams(shopID, req)
	if err != nil {
		return nil, err
	}
	rows, total, tags, err := s.store.ListShopCustomers(ctx, params)
	if err != nil {
		return nil, mapShopCustomerError(err)
	}
	out := make([]*orderv1.ShopCustomer, 0, len(rows))
	for _, r := range rows {
		out = append(out, shopCustomerToProto(shopID, r))
	}
	return &orderv1.ListShopCustomersResponse{Customers: out, Total: total, AvailableTags: tags}, nil
}

// GetShopCustomer returns one customer profile plus a page of PII-free order summaries at that shop.
// NotFound when the buyer never ordered at the shop (no probing customers of other shops).
func (s *OrderService) GetShopCustomer(ctx context.Context, req *orderv1.GetShopCustomerRequest) (*orderv1.GetShopCustomerResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	shopID, err := resolveShopCustomerShopID(caller, req.GetShopId())
	if err != nil {
		return nil, err
	}
	buyerID := strings.TrimSpace(req.GetBuyerId())
	if buyerID == "" {
		return nil, status.Error(codes.InvalidArgument, "buyer_id is required")
	}
	_, limit, offset := shopCustomerPage(req.GetOrdersPage(), req.GetOrdersPageSize(), shopCustomerOrdersDefaultPageSize, shopCustomerOrdersMaxPageSize)
	row, err := s.store.GetShopCustomer(ctx, shopID, buyerID)
	if err != nil {
		return nil, mapShopCustomerError(err)
	}
	orders, err := s.store.ListShopCustomerOrders(ctx, db.ListShopCustomerOrdersParams{
		ShopID: shopID, BuyerID: buyerID, PageLimit: limit, PageOffset: offset,
	})
	if err != nil {
		return nil, mapShopCustomerError(err)
	}
	recent := make([]*orderv1.ShopCustomerOrderSummary, 0, len(orders))
	for _, o := range orders {
		recent = append(recent, &orderv1.ShopCustomerOrderSummary{
			OrderId:         o.ID,
			OrderCode:       o.OrderCode,
			Status:          statemachine.StringToStatus(o.Status),
			TotalPayableVnd: o.TotalPayableVND,
			RefundedVnd:     o.RefundedVND,
			CreatedAt:       timestamppb.New(o.CreatedAt),
		})
	}
	return &orderv1.GetShopCustomerResponse{
		Customer:     shopCustomerToProto(shopID, row),
		RecentOrders: recent,
		OrdersTotal:  int64(row.OrdersCount),
	}, nil
}

// UpdateShopCustomerCRM upserts the seller's note and/or tags for a customer of their own shop.
func (s *OrderService) UpdateShopCustomerCRM(ctx context.Context, req *orderv1.UpdateShopCustomerCRMRequest) (*orderv1.UpdateShopCustomerCRMResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if caller.Service != "" || caller.Role != auth.RoleSeller || caller.ShopID == "" {
		return nil, status.Error(codes.PermissionDenied, "chỉ chủ cửa hàng được cập nhật ghi chú và tag khách hàng")
	}
	shopID := caller.ShopID
	buyerID := strings.TrimSpace(req.GetBuyerId())
	if buyerID == "" {
		return nil, status.Error(codes.InvalidArgument, "buyer_id is required")
	}
	if !req.GetHasNote() && !req.GetHasTags() {
		return nil, status.Error(codes.InvalidArgument, "cần cập nhật ít nhất ghi chú hoặc tag")
	}
	params := db.UpsertShopCustomerNotesParams{
		ShopID: shopID, BuyerID: buyerID, Tags: []string{}, SetNote: req.GetHasNote(), SetTags: req.GetHasTags(),
	}
	if req.GetHasNote() {
		if params.Note, err = validateShopCustomerNote(req.GetNote()); err != nil {
			return nil, err
		}
	}
	if req.GetHasTags() {
		if params.Tags, err = normalizeShopCustomerTags(req.GetTags()); err != nil {
			return nil, err
		}
	}
	if err := s.store.UpsertShopCustomerNotes(ctx, params); err != nil {
		return nil, mapShopCustomerError(err)
	}
	row, err := s.store.GetShopCustomer(ctx, shopID, buyerID)
	if err != nil {
		return nil, mapShopCustomerError(err)
	}
	return &orderv1.UpdateShopCustomerCRMResponse{Customer: shopCustomerToProto(shopID, row)}, nil
}
