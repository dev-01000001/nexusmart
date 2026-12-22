package service

import (
	"context"
	"strings"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/order/internal/clients"
)

var errGiftChanged = status.Error(codes.FailedPrecondition,
	"GIFT_CHANGED: Quà tặng của đơn vừa thay đổi. Vui lòng xem lại quà rồi đặt hàng lại.")

// resolveGifts asks promotion-service which "Mua X tặng Y" gifts the order earns and adds them to the plans.
// It fails when the buyer was promised more than the order now gets, so nobody finds out after paying.
func (s *OrderService) resolveGifts(
	ctx context.Context,
	buyerID string,
	plans []*shopCheckoutPlan,
	skuByID map[string]*productv1.SKU,
	expected []*orderv1.ExpectedGift,
) ([]*promotionv1.GiftItem, error) {
	var granted []*promotionv1.GiftItem
	if s.clients.Promotion != nil {
		resp, err := s.clients.Promotion.ResolveGifts(clients.WithInternalAdminContext(ctx), &promotionv1.ResolveGiftsRequest{
			UserId:    buyerID,
			ShopItems: shopDiscountInputs(plans),
		})
		if err != nil {
			return nil, wrapDownstreamError("load gift programs", err)
		}
		if granted, err = s.addGiftsToPlans(ctx, plans, skuByID, resp.GetGifts()); err != nil {
			return nil, err
		}
	}

	type giftKey struct{ programID, skuID string }
	left := make(map[giftKey]int32, len(granted))
	for _, g := range granted {
		left[giftKey{g.GetGiftProgramId(), g.GetSkuId()}] += g.GetQuantity()
	}
	for _, e := range expected {
		k := giftKey{strings.TrimSpace(e.GetGiftProgramId()), strings.TrimSpace(e.GetSkuId())}
		if left[k] -= e.GetQuantity(); left[k] < 0 {
			return nil, errGiftChanged
		}
	}
	return granted, nil
}

// addGiftsToPlans returns the gifts it added. A gift whose SKU can no longer be sold is left out.
func (s *OrderService) addGiftsToPlans(
	ctx context.Context,
	plans []*shopCheckoutPlan,
	skuByID map[string]*productv1.SKU,
	gifts []*promotionv1.GiftItem,
) ([]*promotionv1.GiftItem, error) {
	var missing []string
	for _, g := range gifts {
		if skuByID[g.GetSkuId()] == nil {
			missing = append(missing, g.GetSkuId())
		}
	}
	if len(missing) > 0 {
		resp, err := s.clients.Product.GetSKUsBatch(ctx, &productv1.GetSKUsBatchRequest{SkuIds: missing})
		if err != nil {
			return nil, wrapDownstreamError("load gift products", err)
		}
		for _, sku := range resp.GetSkus() {
			skuByID[sku.GetId()] = sku
		}
	}

	planByShop := make(map[string]*shopCheckoutPlan, len(plans))
	for _, p := range plans {
		planByShop[p.shopID] = p
	}
	added := make([]*promotionv1.GiftItem, 0, len(gifts))
	for _, g := range gifts {
		plan, sku := planByShop[g.GetShopId()], skuByID[g.GetSkuId()]
		if plan == nil || g.GetQuantity() <= 0 || !sku.GetIsActive() || sku.GetShopId() != plan.shopID {
			continue
		}
		plan.gifts = append(plan.gifts, resolvedLineItem{
			sku:           sku,
			quantity:      g.GetQuantity(),
			weightGrams:   sku.GetWeightGrams(),
			giftProgramID: g.GetGiftProgramId(),
		})
		added = append(added, g)
	}
	return added, nil
}

// paidItemsInStock reports whether what the buyer pays for would still fit in stock on its own. After a
// failed reservation it tells a shortage of gifts, which the buyer can accept, from a shortage of goods.
func (s *OrderService) paidItemsInStock(ctx context.Context, plans []*shopCheckoutPlan) bool {
	want := make(map[string]int32)
	ids := make([]string, 0)
	for _, p := range plans {
		for _, it := range p.items {
			want[it.sku.GetId()] += it.quantity
			ids = append(ids, it.sku.GetId())
		}
	}
	resp, err := s.clients.Product.GetSKUsBatch(ctx, &productv1.GetSKUsBatchRequest{SkuIds: ids})
	if err != nil {
		return false
	}
	for _, sku := range resp.GetSkus() {
		if sku.GetIsActive() && sku.GetAvailableStock() >= want[sku.GetId()] {
			delete(want, sku.GetId())
		}
	}
	return len(want) == 0
}
