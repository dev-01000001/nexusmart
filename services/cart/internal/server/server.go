package server

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"sort"
	"strings"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	cartv1 "github.com/nexusmart/core/gen/go/nexusmart/cart/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/cart/internal/resilience"
	"github.com/nexusmart/core/services/cart/internal/store"
)

const (
	unavailableReasonSKUInactive = "SKU_INACTIVE"
	unavailableReasonSKUNotFound = "SKU_NOT_FOUND"
	unavailableReasonOutOfStock  = "OUT_OF_STOCK"
	maxSelectionSKUIDs           = 200
	maxCartDistinctSKUs          = 100
	maxProductBatchSize          = 500
)

// ProductClient is the subset of productv1.ProductServiceClient required by CartService.
type ProductClient interface {
	GetSKUsBatch(ctx context.Context, in *productv1.GetSKUsBatchRequest, opts ...grpc.CallOption) (*productv1.GetSKUsBatchResponse, error)
}

// UserClient is the optional subset of userv1.UserServiceClient used to enrich shop names.
type UserClient interface {
	GetShop(ctx context.Context, in *userv1.GetShopRequest, opts ...grpc.CallOption) (*userv1.GetShopResponse, error)
}

// Server implements cartv1.CartServiceServer.
type Server struct {
	cartv1.UnimplementedCartServiceServer
	store          store.Store
	productClient  ProductClient
	userClient     UserClient
	productBreaker *resilience.CircuitBreaker
	userBreaker    *resilience.CircuitBreaker
	logger         *slog.Logger
}

// New constructs a CartService gRPC server.
func New(st store.Store, productClient ProductClient, userClient UserClient, logger *slog.Logger) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	return &Server{
		store:          st,
		productClient:  productClient,
		userClient:     userClient,
		productBreaker: resilience.NewCircuitBreaker(5, 15*time.Second),
		userBreaker:    resilience.NewCircuitBreaker(5, 15*time.Second),
		logger:         logger,
	}
}

func (s *Server) GetCart(ctx context.Context, req *cartv1.GetCartRequest) (*cartv1.GetCartResponse, error) {
	userID, err := resolveUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	cart, err := s.buildCart(ctx, userID, strings.TrimSpace(req.GetShopId()))
	if err != nil {
		return nil, err
	}
	return &cartv1.GetCartResponse{Cart: cart}, nil
}

func (s *Server) AddItem(ctx context.Context, req *cartv1.AddItemRequest) (*cartv1.AddItemResponse, error) {
	userID, err := resolveUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	skuID := strings.TrimSpace(req.GetSkuId())
	if skuID == "" {
		return nil, status.Error(codes.InvalidArgument, "sku_id is required")
	}
	if req.GetQuantity() <= 0 {
		return nil, status.Error(codes.InvalidArgument, "quantity must be > 0")
	}

	sku, err := s.fetchSingleSKU(ctx, skuID)
	if err != nil {
		return nil, err
	}
	if !sku.GetIsActive() {
		return nil, status.Errorf(codes.FailedPrecondition, "SKU_NOT_ACTIVE: sku %s is not active", skuID)
	}
	if sku.GetPriceVnd() <= 0 {
		return nil, status.Errorf(codes.FailedPrecondition, "INVALID_PRICE: sku %s has invalid price", skuID)
	}
	if sku.GetAvailableStock() <= 0 {
		return nil, status.Errorf(codes.FailedPrecondition, "OUT_OF_STOCK: sku %s has 0 available stock", skuID)
	}

	_, clamped, err := s.store.AddItemAtomic(
		ctx,
		userID,
		skuID,
		req.GetQuantity(),
		sku.GetAvailableStock(),
		sku.GetPriceVnd(),
		maxCartDistinctSKUs,
	)
	if err != nil {
		if errors.Is(err, store.ErrCartLimitExceeded) {
			return nil, status.Errorf(codes.FailedPrecondition, "CART_LIMIT_EXCEEDED: cart cannot contain more than %d distinct items", maxCartDistinctSKUs)
		}
		return nil, status.Errorf(codes.Internal, "save cart item: %v", err)
	}

	cart, err := s.buildCart(ctx, userID, "")
	if err != nil {
		return nil, err
	}
	return &cartv1.AddItemResponse{
		Cart:           cart,
		ClampedToStock: clamped,
	}, nil
}

func (s *Server) UpdateItemQty(ctx context.Context, req *cartv1.UpdateItemQtyRequest) (*cartv1.UpdateItemQtyResponse, error) {
	userID, err := resolveUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	skuID := strings.TrimSpace(req.GetSkuId())
	if skuID == "" {
		return nil, status.Error(codes.InvalidArgument, "sku_id is required")
	}
	if req.GetQuantity() < 0 {
		return nil, status.Error(codes.InvalidArgument, "quantity must be >= 0")
	}

	if req.GetQuantity() == 0 {
		if err := s.store.Delete(ctx, userID, skuID); err != nil {
			return nil, status.Errorf(codes.Internal, "remove cart item: %v", err)
		}
		cart, err := s.buildCart(ctx, userID, "")
		if err != nil {
			return nil, err
		}
		return &cartv1.UpdateItemQtyResponse{Cart: cart, ClampedToStock: false}, nil
	}

	sku, err := s.fetchSingleSKU(ctx, skuID)
	if err != nil {
		return nil, err
	}
	if !sku.GetIsActive() {
		return nil, status.Errorf(codes.FailedPrecondition, "SKU_NOT_ACTIVE: sku %s is not active", skuID)
	}
	if sku.GetPriceVnd() <= 0 {
		return nil, status.Errorf(codes.FailedPrecondition, "INVALID_PRICE: sku %s has invalid price", skuID)
	}
	if sku.GetAvailableStock() <= 0 {
		return nil, status.Errorf(codes.FailedPrecondition, "OUT_OF_STOCK: sku %s has 0 available stock", skuID)
	}

	_, clamped, err := s.store.UpdateItemQtyAtomic(
		ctx,
		userID,
		skuID,
		req.GetQuantity(),
		sku.GetAvailableStock(),
		sku.GetPriceVnd(),
		maxCartDistinctSKUs,
	)
	if err != nil {
		if errors.Is(err, store.ErrCartLimitExceeded) {
			return nil, status.Errorf(codes.FailedPrecondition, "CART_LIMIT_EXCEEDED: cart cannot contain more than %d distinct items", maxCartDistinctSKUs)
		}
		return nil, status.Errorf(codes.Internal, "update cart item: %v", err)
	}

	cart, err := s.buildCart(ctx, userID, "")
	if err != nil {
		return nil, err
	}
	return &cartv1.UpdateItemQtyResponse{
		Cart:           cart,
		ClampedToStock: clamped,
	}, nil
}

func (s *Server) RemoveItem(ctx context.Context, req *cartv1.RemoveItemRequest) (*cartv1.RemoveItemResponse, error) {
	userID, err := resolveUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}
	skuID := strings.TrimSpace(req.GetSkuId())
	if skuID == "" {
		return nil, status.Error(codes.InvalidArgument, "sku_id is required")
	}

	if err := s.store.Delete(ctx, userID, skuID); err != nil {
		return nil, status.Errorf(codes.Internal, "remove cart item: %v", err)
	}

	cart, err := s.buildCart(ctx, userID, "")
	if err != nil {
		return nil, err
	}
	return &cartv1.RemoveItemResponse{Cart: cart}, nil
}

func (s *Server) ClearItems(ctx context.Context, req *cartv1.ClearItemsRequest) (*cartv1.ClearItemsResponse, error) {
	userID, err := resolveUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}

	shopID := strings.TrimSpace(req.GetShopId())
	rawIDs := req.GetSkuIds()
	hasRawIDs := len(rawIDs) > 0

	cleanIDs := make([]string, 0, len(rawIDs))
	for _, id := range rawIDs {
		id = strings.TrimSpace(id)
		if id != "" {
			cleanIDs = append(cleanIDs, id)
		}
	}

	if !hasRawIDs && shopID == "" {
		if err := s.store.ClearAll(ctx, userID); err != nil {
			return nil, status.Errorf(codes.Internal, "clear cart: %v", err)
		}
		return &cartv1.ClearItemsResponse{Ok: true}, nil
	}

	if hasRawIDs && len(cleanIDs) == 0 {
		return &cartv1.ClearItemsResponse{Ok: true}, nil
	}

	if shopID == "" {
		if err := s.store.Delete(ctx, userID, cleanIDs...); err != nil {
			return nil, status.Errorf(codes.Internal, "clear cart items: %v", err)
		}
		return &cartv1.ClearItemsResponse{Ok: true}, nil
	}

	var candidateIDs []string
	if len(cleanIDs) > 0 {
		candidateIDs = cleanIDs
	} else {
		storedItems, err := s.store.GetAll(ctx, userID)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "load cart from redis: %v", err)
		}
		if len(storedItems) == 0 {
			return &cartv1.ClearItemsResponse{Ok: true}, nil
		}
		candidateIDs = make([]string, 0, len(storedItems))
		for skuID := range storedItems {
			candidateIDs = append(candidateIDs, skuID)
		}
		sort.Strings(candidateIDs)
	}

	skuMap, err := s.fetchSKUsBatch(ctx, candidateIDs)
	if err != nil {
		return nil, err
	}
	toDelete := make([]string, 0, len(candidateIDs))
	for _, skuID := range candidateIDs {
		if sku, ok := skuMap[skuID]; ok && sku.GetShopId() == shopID {
			toDelete = append(toDelete, skuID)
		}
	}
	if len(toDelete) > 0 {
		if err := s.store.Delete(ctx, userID, toDelete...); err != nil {
			return nil, status.Errorf(codes.Internal, "clear shop cart items: %v", err)
		}
	}
	return &cartv1.ClearItemsResponse{Ok: true}, nil
}

func (s *Server) SetItemsSelected(ctx context.Context, req *cartv1.SetItemsSelectedRequest) (*cartv1.SetItemsSelectedResponse, error) {
	userID, err := resolveUserID(ctx, req.GetUserId())
	if err != nil {
		return nil, err
	}

	rawIDs := req.GetSkuIds()
	if len(rawIDs) > maxSelectionSKUIDs {
		return nil, status.Errorf(codes.InvalidArgument, "sku_ids must not exceed %d items", maxSelectionSKUIDs)
	}

	shopID := strings.TrimSpace(req.GetShopId())
	hasRawIDs := len(rawIDs) > 0
	cleanIDs := make([]string, 0, len(rawIDs))
	seen := make(map[string]struct{}, len(rawIDs))
	for _, id := range rawIDs {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		cleanIDs = append(cleanIDs, id)
	}

	if hasRawIDs && len(cleanIDs) == 0 {
		cart, err := s.buildCart(ctx, userID, shopID)
		if err != nil {
			return nil, err
		}
		return &cartv1.SetItemsSelectedResponse{Cart: cart}, nil
	}

	storedItems, err := s.store.GetAll(ctx, userID)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "load cart from redis: %v", err)
	}

	var candidates []string
	if hasRawIDs {
		candidates = make([]string, 0, len(cleanIDs))
		for _, id := range cleanIDs {
			if _, exists := storedItems[id]; exists {
				candidates = append(candidates, id)
			}
		}
	} else {
		candidates = make([]string, 0, len(storedItems))
		for id := range storedItems {
			candidates = append(candidates, id)
		}
		sort.Strings(candidates)
	}

	targetSKUs := candidates
	if len(candidates) > 0 && (req.GetSelected() || shopID != "") {
		skuMap, err := s.fetchSKUsBatch(ctx, candidates)
		if err != nil {
			return nil, err
		}
		targetSKUs = make([]string, 0, len(candidates))
		for _, id := range candidates {
			sk, ok := skuMap[id]
			if !ok {
				continue
			}
			if shopID != "" && sk.GetShopId() != shopID {
				continue
			}
			if req.GetSelected() && (!sk.GetIsActive() || sk.GetPriceVnd() <= 0) {
				continue
			}
			targetSKUs = append(targetSKUs, id)
		}
	}

	if len(targetSKUs) > 0 {
		if err := s.store.SetSelected(ctx, userID, targetSKUs, req.GetSelected()); err != nil {
			return nil, status.Errorf(codes.Internal, "update cart item selection: %v", err)
		}
	}

	cart, err := s.buildCart(ctx, userID, shopID)
	if err != nil {
		return nil, err
	}
	return &cartv1.SetItemsSelectedResponse{Cart: cart}, nil
}

// --- Internal helpers ---

func (s *Server) fetchSKUsBatch(ctx context.Context, skuIDs []string) (map[string]*productv1.SKU, error) {
	byID := make(map[string]*productv1.SKU, len(skuIDs))
	for start := 0; start < len(skuIDs); start += maxProductBatchSize {
		end := start + maxProductBatchSize
		if end > len(skuIDs) {
			end = len(skuIDs)
		}
		chunk := skuIDs[start:end]
		resp, err := resilience.CallWithRetry(
			ctx,
			s.productBreaker,
			3,
			50*time.Millisecond,
			3*time.Second,
			func(attemptCtx context.Context) (*productv1.GetSKUsBatchResponse, error) {
				return s.productClient.GetSKUsBatch(attemptCtx, &productv1.GetSKUsBatchRequest{SkuIds: chunk})
			},
		)
		if err != nil {
			if errors.Is(err, resilience.ErrCircuitOpen) {
				return nil, status.Error(codes.Unavailable, "product service temporarily unavailable")
			}
			if _, ok := status.FromError(err); ok {
				return nil, err
			}
			return nil, status.Errorf(codes.Unavailable, "product service error: %v", err)
		}
		for _, sk := range resp.GetSkus() {
			if sk == nil || sk.GetId() == "" {
				continue
			}
			byID[sk.GetId()] = sk
		}
	}
	return byID, nil
}

func (s *Server) fetchSingleSKU(ctx context.Context, skuID string) (*productv1.SKU, error) {
	byID, err := s.fetchSKUsBatch(ctx, []string{skuID})
	if err != nil {
		return nil, err
	}
	sku, ok := byID[skuID]
	if !ok {
		return nil, status.Errorf(codes.NotFound, "sku %s not found", skuID)
	}
	return sku, nil
}

func (s *Server) fetchShopName(ctx context.Context, shopID string) string {
	if s.userClient == nil || shopID == "" {
		return ""
	}
	resp, err := resilience.CallWithRetry(
		ctx,
		s.userBreaker,
		2,
		30*time.Millisecond,
		1*time.Second,
		func(attemptCtx context.Context) (*userv1.GetShopResponse, error) {
			return s.userClient.GetShop(attemptCtx, &userv1.GetShopRequest{ShopId: shopID})
		},
	)
	if err != nil {
		s.logger.DebugContext(ctx, "best-effort shop name lookup failed",
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return ""
	}
	return resp.GetShop().GetName()
}

func (s *Server) buildCart(ctx context.Context, userID, shopFilter string) (*cartv1.Cart, error) {
	storedItems, err := s.store.GetAll(ctx, userID)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "load cart from redis: %v", err)
	}
	if len(storedItems) == 0 {
		return &cartv1.Cart{
			UserId:     userID,
			ShopGroups: []*cartv1.CartShopGroup{},
			TotalItems: 0,
			TotalVnd:   0,
		}, nil
	}

	skuIDs := make([]string, 0, len(storedItems))
	for skuID, stItem := range storedItems {
		if stItem.Quantity <= 0 {
			continue
		}
		skuIDs = append(skuIDs, skuID)
	}
	if len(skuIDs) == 0 {
		return &cartv1.Cart{
			UserId:     userID,
			ShopGroups: []*cartv1.CartShopGroup{},
			TotalItems: 0,
			TotalVnd:   0,
		}, nil
	}
	sort.Strings(skuIDs)

	skuMap, err := s.fetchSKUsBatch(ctx, skuIDs)
	if err != nil {
		return nil, err
	}

	groupsByShop := make(map[string]*cartv1.CartShopGroup)
	for _, skuID := range skuIDs {
		stItem := storedItems[skuID]
		sku, ok := skuMap[skuID]

		var (
			shopID string
			item   *cartv1.CartItem
		)
		switch {
		case !ok:
			item = &cartv1.CartItem{
				SkuId:             skuID,
				PriceVnd:          0,
				AddedPriceVnd:     stItem.AddedPriceVND,
				PriceChanged:      false,
				Quantity:          stItem.Quantity,
				AvailableStock:    0,
				WeightGrams:       0,
				Selected:          stItem.Selected,
				Unavailable:       true,
				UnavailableReason: unavailableReasonSKUNotFound,
			}
		case !sku.GetIsActive() || sku.GetPriceVnd() <= 0:
			shopID = sku.GetShopId()
			item = &cartv1.CartItem{
				SkuId:             skuID,
				ProductId:         sku.GetProductId(),
				ShopId:            shopID,
				ProductName:       sku.GetProductName(),
				SkuName:           sku.GetName(),
				ImageUrl:          sku.GetImageUrl(),
				PriceVnd:          0,
				AddedPriceVnd:     stItem.AddedPriceVND,
				PriceChanged:      false,
				Quantity:          stItem.Quantity,
				AvailableStock:    0,
				WeightGrams:       0,
				Selected:          stItem.Selected,
				Unavailable:       true,
				UnavailableReason: unavailableReasonSKUInactive,
			}
		case sku.GetAvailableStock() <= 0:
			shopID = sku.GetShopId()
			item = &cartv1.CartItem{
				SkuId:             skuID,
				ProductId:         sku.GetProductId(),
				ShopId:            shopID,
				ProductName:       sku.GetProductName(),
				SkuName:           sku.GetName(),
				ImageUrl:          sku.GetImageUrl(),
				PriceVnd:          sku.GetPriceVnd(),
				AddedPriceVnd:     stItem.AddedPriceVND,
				PriceChanged:      stItem.AddedPriceVND > 0 && sku.GetPriceVnd() != stItem.AddedPriceVND,
				Quantity:          stItem.Quantity,
				AvailableStock:    0,
				WeightGrams:       sku.GetWeightGrams(),
				Selected:          stItem.Selected,
				Unavailable:       true,
				UnavailableReason: unavailableReasonOutOfStock,
			}
		default:
			shopID = sku.GetShopId()
			livePrice := sku.GetPriceVnd()
			priceChanged := stItem.AddedPriceVND > 0 && livePrice != stItem.AddedPriceVND
			item = &cartv1.CartItem{
				SkuId:          skuID,
				ProductId:      sku.GetProductId(),
				ShopId:         shopID,
				ProductName:    sku.GetProductName(),
				SkuName:        sku.GetName(),
				ImageUrl:       sku.GetImageUrl(),
				PriceVnd:       livePrice,
				AddedPriceVnd:  stItem.AddedPriceVND,
				PriceChanged:   priceChanged,
				Quantity:       stItem.Quantity,
				AvailableStock: sku.GetAvailableStock(),
				WeightGrams:    sku.GetWeightGrams(),
				Selected:       stItem.Selected,
			}
		}
		if shopFilter != "" && sku.GetShopId() != shopFilter {
			continue
		}

		grp, exists := groupsByShop[shopID]
		if !exists {
			grp = &cartv1.CartShopGroup{
				ShopId:   shopID,
				ShopName: s.fetchShopName(ctx, shopID),
				Items:    []*cartv1.CartItem{},
			}
			groupsByShop[shopID] = grp
		}
		grp.Items = append(grp.Items, item)
		if !item.Unavailable {
			grp.SubtotalVnd += item.PriceVnd * int64(item.Quantity)
			nextWeight := int64(grp.TotalWeightGrams) + int64(item.WeightGrams)*int64(item.Quantity)
			if nextWeight > math.MaxInt32 {
				nextWeight = math.MaxInt32
			}
			grp.TotalWeightGrams = int32(nextWeight)
		}
	}

	shopIDs := make([]string, 0, len(groupsByShop))
	for shopID := range groupsByShop {
		shopIDs = append(shopIDs, shopID)
	}
	sort.Slice(shopIDs, func(i, j int) bool {
		if shopIDs[i] == "" {
			return false
		}
		if shopIDs[j] == "" {
			return true
		}
		return shopIDs[i] < shopIDs[j]
	})

	shopGroups := make([]*cartv1.CartShopGroup, 0, len(shopIDs))
	var totalItems64 int64
	var totalVND int64
	var selectedTotalItems64 int64
	var selectedSubtotalVND int64
	for _, shopID := range shopIDs {
		grp := groupsByShop[shopID]
		sort.Slice(grp.Items, func(i, j int) bool {
			return grp.Items[i].SkuId < grp.Items[j].SkuId
		})
		for _, it := range grp.Items {
			if !it.Unavailable {
				totalItems64 += int64(it.Quantity)
				if it.Selected {
					selectedTotalItems64 += int64(it.Quantity)
					selectedSubtotalVND += it.PriceVnd * int64(it.Quantity)
				}
			}
		}
		totalVND += grp.SubtotalVnd
		shopGroups = append(shopGroups, grp)
	}
	if totalItems64 > math.MaxInt32 {
		totalItems64 = math.MaxInt32
	}
	if selectedTotalItems64 > math.MaxInt32 {
		selectedTotalItems64 = math.MaxInt32
	}

	return &cartv1.Cart{
		UserId:              userID,
		ShopGroups:          shopGroups,
		TotalItems:          int32(totalItems64),
		TotalVnd:            totalVND,
		SelectedTotalItems:  int32(selectedTotalItems64),
		SelectedSubtotalVnd: selectedSubtotalVND,
	}, nil
}

// resolveUserID enforces authenticated user_id ownership across all CartService RPCs.
// Missing claims return Unauthenticated and service tokens return PermissionDenied.
// Non-admin callers may only access their own cart (mismatched reqUserID returns
// PermissionDenied); admin/super_admin end-user callers may target reqUserID or their own sub.
func resolveUserID(ctx context.Context, reqUserID string) (string, error) {
	reqUserID = strings.TrimSpace(reqUserID)
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return "", status.Error(codes.Unauthenticated, "authentication required")
	}
	if claims.Service != "" {
		return "", status.Error(codes.PermissionDenied, "service identity not allowed for cart operations")
	}

	if auth.HasRole(claims, "admin", "super_admin") {
		if reqUserID != "" {
			return reqUserID, nil
		}
		if uid := strings.TrimSpace(claims.UserID()); uid != "" {
			return uid, nil
		}
		return "", status.Error(codes.InvalidArgument, "user_id is required")
	}

	claimUID := strings.TrimSpace(claims.UserID())
	if claimUID == "" {
		return "", status.Error(codes.Unauthenticated, "invalid authentication claims")
	}
	if reqUserID != "" && reqUserID != claimUID {
		return "", status.Error(codes.PermissionDenied, "cannot access another user's cart")
	}
	return claimUID, nil
}
