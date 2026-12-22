package calculator

import (
	"math"
	"sort"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/promotion/internal/domain"
)

// Reasons a cart receives fewer gifts than it earned.
const (
	GiftShortageUserLimit  = "USER_LIMIT"
	GiftShortageOutOfGifts = "OUT_OF_GIFTS"
)

// GiftInput holds the live gift programs of the cart's SKUs and the counters that cap them.
type GiftInput struct {
	// Programs is ordered by priority: when two programs give the same SKU, the first one takes stock first.
	Programs []domain.GiftProgram
	// UserUsed is how many gift units the buyer already received, by program ID.
	UserUsed map[string]int32
	// Available is the stock by SKU that paid units and then gifts are taken from.
	Available map[string]int32
}

// grantGifts computes the gifts of one shop's lines. counted holds the paid units that earn gifts (Flash
// Sale units excluded) by SKU, price the unit price of each SKU in the cart, and goodsVND the shop's goods
// value after item-level discounts. stockLeft is what remains of each gift SKU after the paid units;
// grants are taken from it.
func (in GiftInput) grantGifts(shopID string, counted, price map[string]int64, goodsVND int64, stockLeft map[string]int64) []*promotionv1.GiftItem {
	var out []*promotionv1.GiftItem
	for _, p := range in.Programs {
		if p.ShopID != shopID || p.BuyQuantity <= 0 || p.GiftQuantity <= 0 {
			continue
		}
		// A fixed gift counts all program SKUs together; otherwise each SKU earns more of itself.
		paidByGift := make(map[string]int64)
		for _, s := range p.SKUs {
			if q := counted[s.SKUID]; q > 0 {
				giftSKU := p.GiftSKUID
				if giftSKU == "" {
					giftSKU = s.SKUID
				}
				paidByGift[giftSKU] += q
			}
		}
		giftSKUs := make([]string, 0, len(paidByGift))
		for id := range paidByGift {
			giftSKUs = append(giftSKUs, id)
		}
		// When a limit cannot cover every gift, the cheaper ones are given first.
		sort.Slice(giftSKUs, func(i, j int) bool {
			a, b := giftSKUs[i], giftSKUs[j]
			if price[a] != price[b] {
				return price[a] < price[b]
			}
			return a < b
		})

		orderLeft := unitsLeft(p.MaxGiftsPerOrder, 0)
		userLeft := unitsLeft(p.PerUserLimit, in.UserUsed[p.ID])
		totalLeft := unitsLeft(p.TotalLimit, p.GiftedCount)

		for _, giftSKU := range giftSKUs {
			if orderLeft == 0 {
				break
			}
			giveable := min(userLeft, totalLeft, max(stockLeft[giftSKU], 0))
			paid := paidByGift[giftSKU]
			item := &promotionv1.GiftItem{
				GiftProgramId: p.ID,
				ShopId:        shopID,
				SkuId:         giftSKU,
				ProgramName:   p.Name,
				BuyQuantity:   p.BuyQuantity,
				GiftQuantity:  p.GiftQuantity,
				SameSku:       p.GiftSKUID == "",
			}
			entitled := min(paid/int64(p.BuyQuantity)*int64(p.GiftQuantity), orderLeft)
			if entitled == 0 || goodsVND < p.MinOrderVND {
				if giveable == 0 {
					continue // Nothing left to promise, so no "buy more" hint either.
				}
				if entitled == 0 {
					item.MissingQuantity = int32(int64(p.BuyQuantity) - paid)
				}
				item.MissingOrderVnd = max(p.MinOrderVND-goodsVND, 0)
				out = append(out, item)
				continue
			}

			granted := min(entitled, giveable)
			item.Quantity = int32(min(granted, math.MaxInt32))
			item.EntitledQuantity = int32(min(entitled, math.MaxInt32))
			if granted < entitled {
				item.ShortageReason = GiftShortageOutOfGifts
				if granted == userLeft {
					item.ShortageReason = GiftShortageUserLimit
				}
			}
			orderLeft -= granted
			userLeft -= granted
			totalLeft -= granted
			stockLeft[giftSKU] -= granted
			out = append(out, item)
		}
	}
	return out
}

// unitsLeft returns what remains of a limit where 0 means no limit.
func unitsLeft(limit, used int32) int64 {
	if limit <= 0 {
		return math.MaxInt64
	}
	return max(int64(limit)-int64(used), 0)
}
