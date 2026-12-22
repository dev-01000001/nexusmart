package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/promotion/internal/calculator"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

const (
	maxGiftProgramSKUs = 200
	maxGiftUnits       = 100
	maxGiftProgramName = 150
)

func errGiftChanged(detail string) error {
	return status.Error(codes.FailedPrecondition, "GIFT_CHANGED: "+detail)
}

// CreateGiftProgram creates a "Mua X tặng Y" program for the seller's own shop.
func (s *PromotionService) CreateGiftProgram(ctx context.Context, req *promotionv1.CreateGiftProgramRequest) (*promotionv1.CreateGiftProgramResponse, error) {
	claims, err := requireGiftSeller(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.requireShopNotSuspended(ctx, claims.ShopID); err != nil {
		return nil, err
	}
	now := s.nowFn()
	program, warnings, err := s.validateGiftProgram(ctx, claims.ShopID, req.GetProgram(), now)
	if err != nil {
		return nil, err
	}
	program.CreatedBy = claims.UserID()

	created, err := s.store.CreateGiftProgram(ctx, program, now)
	if err != nil {
		return nil, mapGiftStoreError("create", err)
	}
	return &promotionv1.CreateGiftProgramResponse{Program: s.describeGiftProgram(ctx, created, now), Warnings: warnings}, nil
}

// UpdateGiftProgram replaces the fields of a scheduled or active program. Open checkouts computed from
// the old rules fail with GIFT_CHANGED instead of giving gifts the seller just withdrew.
func (s *PromotionService) UpdateGiftProgram(ctx context.Context, req *promotionv1.UpdateGiftProgramRequest) (*promotionv1.UpdateGiftProgramResponse, error) {
	claims, err := requireGiftSeller(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.requireShopNotSuspended(ctx, claims.ShopID); err != nil {
		return nil, err
	}
	now := s.nowFn()
	next, warnings, err := s.validateGiftProgram(ctx, claims.ShopID, req.GetProgram(), now)
	if err != nil {
		return nil, err
	}

	updated, err := s.store.UpdateGiftProgram(ctx, strings.TrimSpace(req.GetProgramId()), now, func(cur *domain.GiftProgram) error {
		if cur.ShopID != claims.ShopID {
			return store.ErrNotFound // Same answer as an unknown ID, so other shops' programs stay private.
		}
		switch {
		case cur.EffectiveStatus(now) == domain.ShopProgramStatusEnded:
			return status.Error(codes.FailedPrecondition, "GIFT_PROGRAM_ENDED: Chương trình đã kết thúc nên không sửa được.")
		case next.TotalLimit > 0 && next.TotalLimit < cur.GiftedCount:
			return errInvalidGiftProgram(fmt.Sprintf("Đã tặng %d phần quà, tổng số quà không được thấp hơn.", cur.GiftedCount))
		}
		if !now.Before(cur.StartsAt) {
			next.StartsAt = cur.StartsAt
		}
		next.ID, next.GiftedCount, next.RulesVersion = cur.ID, cur.GiftedCount, cur.RulesVersion
		next.CreatedBy, next.CreatedAt = cur.CreatedBy, cur.CreatedAt
		*cur = next
		return nil
	})
	if err != nil {
		return nil, mapGiftStoreError("update", err)
	}
	return &promotionv1.UpdateGiftProgramResponse{Program: s.describeGiftProgram(ctx, updated, now), Warnings: warnings}, nil
}

// EndGiftProgram stops a program now. Orders already placed keep their gifts.
func (s *PromotionService) EndGiftProgram(ctx context.Context, req *promotionv1.EndGiftProgramRequest) (*promotionv1.EndGiftProgramResponse, error) {
	claims, err := requireGiftSeller(ctx)
	if err != nil {
		return nil, err
	}
	now := s.nowFn()
	ended, err := s.store.UpdateGiftProgram(ctx, strings.TrimSpace(req.GetProgramId()), now, func(cur *domain.GiftProgram) error {
		if cur.ShopID != claims.ShopID {
			return store.ErrNotFound
		}
		if cur.EndedAt == nil {
			cur.EndedAt = &now
		}
		return nil
	})
	if err != nil {
		return nil, mapGiftStoreError("end", err)
	}
	return &promotionv1.EndGiftProgramResponse{Program: s.describeGiftProgram(ctx, ended, now)}, nil
}

// ListGiftPrograms lists programs of the seller's shop, or of any shop for staff with vouchers.read.
func (s *PromotionService) ListGiftPrograms(ctx context.Context, req *promotionv1.ListGiftProgramsRequest) (*promotionv1.ListGiftProgramsResponse, error) {
	claims, err := requireEndUserClaims(ctx)
	if err != nil {
		return nil, err
	}
	shopID := strings.TrimSpace(req.GetShopId())
	switch {
	case isSeller(claims):
		if claims.ShopID == "" || (shopID != "" && shopID != claims.ShopID) {
			return nil, status.Error(codes.PermissionDenied, "sellers can only list their own gift programs")
		}
		shopID = claims.ShopID
	case !auth.HasCapability(claims, auth.CapVouchersRead):
		return nil, status.Error(codes.PermissionDenied, "only sellers or authorized admins can list gift programs")
	}

	statusFilter := ""
	if st := req.GetStatus(); st != promotionv1.ShopDiscountProgramStatus_SHOP_DISCOUNT_PROGRAM_STATUS_UNSPECIFIED {
		statusFilter = strings.TrimPrefix(st.String(), "SHOP_DISCOUNT_PROGRAM_STATUS_")
	}
	now := s.nowFn()
	programs, total, err := s.store.ListGiftPrograms(ctx, shopID, statusFilter, now, req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list gift programs: %v", err)
	}
	skus := s.fixedGiftSKUsBestEffort(ctx, programs)
	out := make([]*promotionv1.GiftProgram, 0, len(programs))
	for i := range programs {
		out = append(out, giftProgramToProto(&programs[i], now, skus))
	}
	return &promotionv1.ListGiftProgramsResponse{Programs: out, Total: total}, nil
}

// ListActiveGiftPrograms is public: product pages use it to announce programs that still have gifts to give.
func (s *PromotionService) ListActiveGiftPrograms(ctx context.Context, req *promotionv1.ListActiveGiftProgramsRequest) (*promotionv1.ListActiveGiftProgramsResponse, error) {
	skuIDs := normalizeUniqueStrings(req.GetSkuIds())
	shopID := strings.TrimSpace(req.GetShopId())
	if len(skuIDs) > maxGiftProgramSKUs {
		return nil, status.Errorf(codes.InvalidArgument, "sku_ids exceeds maximum limit of %d", maxGiftProgramSKUs)
	}
	if len(skuIDs) == 0 && shopID == "" {
		return nil, status.Error(codes.InvalidArgument, "at least one of sku_ids or shop_id is required")
	}
	now := s.nowFn()
	programs, err := s.store.ListActiveGiftPrograms(ctx, skuIDs, shopID, now)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list active gift programs: %v", err)
	}
	skus, err := s.fixedGiftSKUs(ctx, programs)
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "load gift products: %v", err)
	}
	out := make([]*promotionv1.GiftProgram, 0, len(programs))
	for i := range programs {
		p := &programs[i]
		if (p.TotalLimit > 0 && p.GiftedCount >= p.TotalLimit) ||
			(p.GiftSKUID != "" && sellableStock(skus[p.GiftSKUID]) == 0) {
			continue
		}
		out = append(out, giftProgramToProto(p, now, skus))
	}
	return &promotionv1.ListActiveGiftProgramsResponse{Programs: out}, nil
}

// ResolveGifts tells order-service which gifts an order gets, before it reserves stock.
func (s *PromotionService) ResolveGifts(ctx context.Context, req *promotionv1.ResolveGiftsRequest) (*promotionv1.ResolveGiftsResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if claims.Service != orderServiceTokenName {
		return nil, status.Error(codes.PermissionDenied, "only order-service may resolve gifts")
	}
	userID := strings.TrimSpace(req.GetUserId())
	if userID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id is required")
	}
	in, err := s.buildCalcInput(ctx, userID, req.GetShopItems(), nil, "", "", 0, true, nil)
	if err != nil {
		return nil, err
	}
	breakdown, err := s.calculateWithGifts(ctx, userID, in)
	if err != nil {
		return nil, err
	}
	resp := &promotionv1.ResolveGiftsResponse{}
	for _, shop := range breakdown.GetShops() {
		for _, g := range shop.GetGifts() {
			if g.GetQuantity() > 0 {
				resp.Gifts = append(resp.Gifts, g)
			}
		}
	}
	return resp, nil
}

// calculateWithGifts runs the calculator with live gift programs, capped by what can be sold right now.
func (s *PromotionService) calculateWithGifts(ctx context.Context, userID string, in calculator.Input) (*promotionv1.DiscountBreakdown, error) {
	var err error
	if in.Gifts, err = s.loadGiftInput(ctx, userID, in); err != nil {
		return nil, err
	}
	var skus map[string]*productv1.SKU
	if len(in.Gifts.Programs) > 0 {
		candidates := cartSKUs(in)
		for _, p := range in.Gifts.Programs {
			candidates = append(candidates, p.GiftSKUID)
		}
		if skus, err = s.lookupSKUs(ctx, candidates); err != nil {
			return nil, status.Errorf(codes.Unavailable, "load gift products: %v", err)
		}
		in.Gifts.Available = make(map[string]int32, len(skus))
		for id, sku := range skus {
			in.Gifts.Available[id] = sellableStock(sku)
		}
	}

	out, err := calculator.Calculate(in)
	if err != nil {
		return nil, mapCalcError(err)
	}
	for _, shop := range out.Breakdown.GetShops() {
		for _, g := range shop.GetGifts() {
			fillGiftSKU(g, skus[g.GetSkuId()])
		}
	}
	return out.Breakdown, nil
}

// loadGiftInput loads the live programs of the cart's SKUs and how much of each the buyer already received.
func (s *PromotionService) loadGiftInput(ctx context.Context, userID string, in calculator.Input) (calculator.GiftInput, error) {
	skuIDs := normalizeUniqueStrings(cartSKUs(in))
	if len(skuIDs) == 0 {
		return calculator.GiftInput{}, nil
	}
	programs, err := s.store.ListActiveGiftPrograms(ctx, skuIDs, "", in.Now)
	if err != nil {
		return calculator.GiftInput{}, status.Errorf(codes.Internal, "load gift programs: %v", err)
	}
	gifts := calculator.GiftInput{Programs: programs, UserUsed: make(map[string]int32, len(programs))}
	if userID == "" || len(programs) == 0 {
		return gifts, nil
	}
	keys := make([]store.UserUsageKey, 0, len(programs))
	for _, p := range programs {
		keys = append(keys, store.UserUsageKey{Kind: domain.UsageKindGift, TargetID: p.ID})
	}
	used, err := s.store.GetUserUsageBatch(ctx, userID, keys)
	if err != nil {
		return calculator.GiftInput{}, status.Errorf(codes.Internal, "load gift usage: %v", err)
	}
	for k, qty := range used {
		gifts.UserUsed[k.TargetID] = qty
	}
	return gifts, nil
}

func cartSKUs(in calculator.Input) []string {
	var ids []string
	for _, shop := range in.Shops {
		for _, line := range shop.Items {
			ids = append(ids, line.SKUID)
		}
	}
	return ids
}

// stockHeldByOrder counts the units order-service reserved before asking for the order's promotions. Gifts
// shared out over exactly these units come out as they were shown, also when some gifts had run out.
func stockHeldByOrder(in calculator.Input, gifts []*promotionv1.GiftItem) map[string]int32 {
	held := make(map[string]int32, len(gifts))
	for _, shop := range in.Shops {
		for _, line := range shop.Items {
			held[line.SKUID] += line.Quantity
		}
	}
	for _, g := range gifts {
		held[g.GetSkuId()] += g.GetQuantity()
	}
	return held
}

// matchRequestedGifts checks that every gift the order asks for is still earned under the current rules,
// and leaves exactly those gifts in the breakdown.
func matchRequestedGifts(requested []*promotionv1.GiftItem, gifts calculator.GiftInput, breakdown *promotionv1.DiscountBreakdown) ([]domain.ReservedGift, error) {
	wanted := make(map[string]int32, len(requested))
	key := func(shopID, programID, skuID string) string { return shopID + "|" + programID + "|" + skuID }
	for _, g := range requested {
		if g.GetQuantity() <= 0 {
			return nil, status.Error(codes.InvalidArgument, "gift quantity must be > 0")
		}
		wanted[key(g.GetShopId(), g.GetGiftProgramId(), g.GetSkuId())] += g.GetQuantity()
	}
	rules := make(map[string]int32, len(gifts.Programs))
	for _, p := range gifts.Programs {
		rules[p.ID] = p.RulesVersion
	}

	reserved := make([]domain.ReservedGift, 0, len(wanted))
	for _, shop := range breakdown.GetShops() {
		var kept []*promotionv1.GiftItem
		for _, g := range shop.GetGifts() {
			k := key(g.GetShopId(), g.GetGiftProgramId(), g.GetSkuId())
			qty, ok := wanted[k]
			if !ok {
				continue
			}
			if qty > g.GetQuantity() {
				return nil, errGiftChanged(fmt.Sprintf("program %s now gives %d units of sku %s, order wants %d", g.GetGiftProgramId(), g.GetQuantity(), g.GetSkuId(), qty))
			}
			delete(wanted, k)
			g.Quantity = qty
			kept = append(kept, g)
			reserved = append(reserved, domain.ReservedGift{
				GiftProgramID: g.GetGiftProgramId(),
				SKUID:         g.GetSkuId(),
				Quantity:      qty,
				ShopID:        g.GetShopId(),
				RulesVersion:  rules[g.GetGiftProgramId()],
			})
		}
		shop.Gifts = kept
	}
	if len(wanted) > 0 {
		return nil, errGiftChanged("a gift program has ended or no longer applies")
	}
	return reserved, nil
}

func errInvalidGiftProgram(reason string) error {
	return status.Error(codes.InvalidArgument, "INVALID_GIFT_PROGRAM: "+reason)
}

func (s *PromotionService) validateGiftProgram(ctx context.Context, shopID string, in *promotionv1.GiftProgramInput, now time.Time) (domain.GiftProgram, []string, error) {
	fail := func(reason string) (domain.GiftProgram, []string, error) {
		return domain.GiftProgram{}, nil, errInvalidGiftProgram(reason)
	}
	p := domain.GiftProgram{
		ShopID:           shopID,
		Name:             strings.TrimSpace(in.GetName()),
		StartsAt:         in.GetStartsAt().AsTime(),
		EndsAt:           in.GetEndsAt().AsTime(),
		BuyQuantity:      in.GetBuyQuantity(),
		GiftQuantity:     in.GetGiftQuantity(),
		GiftSKUID:        strings.TrimSpace(in.GetGiftSkuId()),
		MinOrderVND:      in.GetMinOrderVnd(),
		MaxGiftsPerOrder: in.GetMaxGiftsPerOrder(),
		PerUserLimit:     in.GetPerUserLimit(),
		TotalLimit:       in.GetTotalLimit(),
	}
	skuIDs := normalizeUniqueStrings(in.GetSkuIds())
	switch {
	case p.Name == "" || utf8.RuneCountInString(p.Name) > maxGiftProgramName:
		return fail(fmt.Sprintf("Tên chương trình cần từ 1 đến %d ký tự.", maxGiftProgramName))
	case in.GetStartsAt() == nil || in.GetEndsAt() == nil || !p.EndsAt.After(p.StartsAt):
		return fail("Thời gian kết thúc phải sau thời gian bắt đầu.")
	case !p.EndsAt.After(now):
		return fail("Thời gian kết thúc phải ở tương lai.")
	case p.BuyQuantity < 1 || p.BuyQuantity > maxGiftUnits || p.GiftQuantity < 1 || p.GiftQuantity > maxGiftUnits:
		return fail(fmt.Sprintf("Số lượng mua và số lượng tặng phải từ 1 đến %d.", maxGiftUnits))
	case p.MinOrderVND < 0 || p.MaxGiftsPerOrder < 0 || p.PerUserLimit < 0 || p.TotalLimit < 0:
		return fail("Các giới hạn không được là số âm.")
	case len(skuIDs) == 0 || len(skuIDs) > maxGiftProgramSKUs:
		return fail(fmt.Sprintf("Chọn từ 1 đến %d phân loại sản phẩm.", maxGiftProgramSKUs))
	}
	for _, limit := range []int32{p.MaxGiftsPerOrder, p.PerUserLimit, p.TotalLimit} {
		if limit > 0 && limit < p.GiftQuantity {
			return fail("Mỗi giới hạn phải đủ cho ít nhất một lần tặng.")
		}
	}

	skus, err := s.lookupSKUs(ctx, append([]string{p.GiftSKUID}, skuIDs...))
	if err != nil {
		return domain.GiftProgram{}, nil, status.Errorf(codes.Unavailable, "load program products: %v", err)
	}
	sellable := func(id string) bool {
		sku := skus[id]
		return sku != nil && sku.GetShopId() == shopID && sku.GetIsActive() && sku.GetPriceVnd() > 0
	}
	for _, id := range skuIDs {
		if !sellable(id) {
			return fail("Có sản phẩm không thuộc cửa hàng hoặc đang ngừng bán.")
		}
		p.SKUs = append(p.SKUs, domain.GiftProgramSKU{SKUID: id, ProductID: skus[id].GetProductId()})
	}
	if p.GiftSKUID != "" && !sellable(p.GiftSKUID) {
		return fail("Quà tặng không thuộc cửa hàng hoặc đang ngừng bán.")
	}

	warnings := []string{}
	if p.GiftSKUID != "" && skus[p.GiftSKUID].GetAvailableStock() < p.GiftQuantity {
		warnings = append(warnings, "Quà tặng đang hết hàng. Khách hàng chỉ nhận được quà sau khi cửa hàng nhập thêm tồn kho.")
	}
	// ponytail: checks the moment the program starts (or now), not every discount that begins later in its window.
	at := p.StartsAt
	if at.Before(now) {
		at = now
	}
	discounted, err := s.store.ListActiveShopDiscounts(ctx, skuIDs, shopID, at)
	if err != nil {
		return domain.GiftProgram{}, nil, status.Errorf(codes.Internal, "check shop discounts: %v", err)
	}
	if len(discounted) > 0 {
		warnings = append(warnings, "Một số sản phẩm cũng đang giảm giá. Khách hàng sẽ được cả giá giảm lẫn quà tặng.")
	}
	return p, warnings, nil
}

func requireGiftSeller(ctx context.Context) (*auth.Claims, error) {
	claims, err := requireEndUserClaims(ctx)
	if err != nil {
		return nil, err
	}
	if !isSeller(claims) || claims.ShopID == "" {
		return nil, status.Error(codes.PermissionDenied, "only sellers can manage gift programs")
	}
	return claims, nil
}

func mapGiftStoreError(op string, err error) error {
	switch {
	case errors.Is(err, store.ErrNotFound):
		return status.Error(codes.NotFound, "gift program not found")
	case errors.Is(err, store.ErrOverlappingGiftProgram):
		return status.Error(codes.AlreadyExists, "GIFT_PROGRAM_OVERLAP: "+err.Error())
	}
	if _, ok := status.FromError(err); ok {
		return err
	}
	return status.Errorf(codes.Internal, "%s gift program: %v", op, err)
}

func (s *PromotionService) lookupSKUs(ctx context.Context, skuIDs []string) (map[string]*productv1.SKU, error) {
	skuIDs = normalizeUniqueStrings(skuIDs)
	if len(skuIDs) == 0 {
		return nil, nil
	}
	if s.productClient == nil {
		return nil, errors.New("product service is not configured")
	}
	return s.productClient.GetSKUsBatch(ctx, skuIDs)
}

func (s *PromotionService) fixedGiftSKUs(ctx context.Context, programs []domain.GiftProgram) (map[string]*productv1.SKU, error) {
	ids := make([]string, 0, len(programs))
	for _, p := range programs {
		ids = append(ids, p.GiftSKUID)
	}
	return s.lookupSKUs(ctx, ids)
}

// fixedGiftSKUsBestEffort leaves gift names empty when product-service is down, so sellers can still manage programs.
func (s *PromotionService) fixedGiftSKUsBestEffort(ctx context.Context, programs []domain.GiftProgram) map[string]*productv1.SKU {
	skus, err := s.fixedGiftSKUs(ctx, programs)
	if err != nil {
		s.logger.WarnContext(ctx, "load gift products for program list", "error", err)
	}
	return skus
}

func (s *PromotionService) describeGiftProgram(ctx context.Context, p *domain.GiftProgram, now time.Time) *promotionv1.GiftProgram {
	return giftProgramToProto(p, now, s.fixedGiftSKUsBestEffort(ctx, []domain.GiftProgram{*p}))
}

// sellableStock is 0 for SKUs that are missing or no longer sold.
func sellableStock(sku *productv1.SKU) int32 {
	if !sku.GetIsActive() {
		return 0
	}
	return max(sku.GetAvailableStock(), 0)
}

func fillGiftSKU(g *promotionv1.GiftItem, sku *productv1.SKU) {
	if sku == nil {
		return
	}
	g.ProductId = sku.GetProductId()
	g.ProductName = sku.GetProductName()
	g.SkuName = sku.GetName()
	g.ImageUrl = sku.GetImageUrl()
	g.UnitPriceVnd = sku.GetPriceVnd()
}

func giftProgramToProto(p *domain.GiftProgram, now time.Time, skus map[string]*productv1.SKU) *promotionv1.GiftProgram {
	out := &promotionv1.GiftProgram{
		Id:               p.ID,
		ShopId:           p.ShopID,
		Name:             p.Name,
		StartsAt:         timestamppb.New(p.StartsAt),
		EndsAt:           timestamppb.New(p.EndsAt),
		Status:           domainShopProgramStatusToProto(p.EffectiveStatus(now)),
		BuyQuantity:      p.BuyQuantity,
		GiftQuantity:     p.GiftQuantity,
		GiftSkuId:        p.GiftSKUID,
		MinOrderVnd:      p.MinOrderVND,
		MaxGiftsPerOrder: p.MaxGiftsPerOrder,
		PerUserLimit:     p.PerUserLimit,
		TotalLimit:       p.TotalLimit,
		GiftedCount:      p.GiftedCount,
		CreatedAt:        timestamppb.New(p.CreatedAt),
		UpdatedAt:        timestamppb.New(p.UpdatedAt),
	}
	for _, sku := range p.SKUs {
		out.Skus = append(out.Skus, &promotionv1.GiftProgramSKU{SkuId: sku.SKUID, ProductId: sku.ProductID})
	}
	if p.GiftSKUID != "" {
		out.Gift = &promotionv1.GiftItem{SkuId: p.GiftSKUID}
		fillGiftSKU(out.Gift, skus[p.GiftSKUID])
	}
	return out
}
