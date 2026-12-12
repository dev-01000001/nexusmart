package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"

	"github.com/nexusmart/core/services/order/internal/db"
)

// ErrReturnNeedsPromoRelease signals that a REFUNDING -> REFUNDED transition for a migrated
// partial return discovered (under FOR UPDATE) that cumulative refunds reached 100% of
// total_payable_vnd while promo_released is still false, so the caller must release shop
// promotions before finalizing the order as RETURNED.
var ErrReturnNeedsPromoRelease = errors.New("return requires promotion release before finalizing as returned")

// PaymentRefundTimelinePrefix returns the exact prefix RecordPaymentRefunded writes into
// order_timeline_events.note in the same transaction that increments orders.refunded_vnd.
func PaymentRefundTimelinePrefix(refundID string) string {
	refID := strings.TrimSpace(refundID)
	if refID == "" {
		return ""
	}
	return "Refund " + refID + " processed: "
}

// IsReturnRefundRecordedOnOrder reports whether RecordPaymentRefunded has already applied
// the refund identified by refundID into orders.refunded_vnd.
func IsReturnRefundRecordedOnOrder(timeline []db.OrderTimelineEvent, refundID string) bool {
	prefix := PaymentRefundTimelinePrefix(refundID)
	if prefix == "" {
		return false
	}
	for _, ev := range timeline {
		if ev.ActorID == "payment-service" && ev.ActorRole == "system" && strings.HasPrefix(ev.Note, prefix) {
			return true
		}
	}
	return false
}

// BuyerReturnFeeDeductionVND returns the return shipping fee to deduct from a buyer refund
// target when return_fee_bearer == "BUYER" and return_fee_vnd > 0 (UC-SHIP08).
func BuyerReturnFeeDeductionVND(grossTargetVND int64, rr db.ReturnRequest) int64 {
	if grossTargetVND <= 0 || rr.ReturnFeeVND <= 0 {
		return 0
	}
	if !strings.EqualFold(strings.TrimSpace(rr.ReturnFeeBearer), "BUYER") {
		return 0
	}
	return min(grossTargetVND, rr.ReturnFeeVND)
}

// ComputeEffectiveReturnRefunded returns the cumulative order payable amount consumed by refunds
// (plus any buyer-borne return shipping fee actually withheld from the buyer's refund under UC-SHIP08)
// once rr's own refund is accounted for:
//   - If RecordPaymentRefunded has already applied rr's own refund (detected by rr.RefundID in
//     order_timeline_events written atomically with UpdateOrderRefunded), starts from ord.RefundedVND.
//   - Otherwise, starts from min(ord.TotalPayableVND, ord.RefundedVND + rr.RefundAmountVND).
//   - Adds the buyer-withheld return fee (using rr.BuyerFeeWithheldVND persisted on entry to REFUNDING
//     when present, falling back to BuyerReturnFeeDeductionVND against remaining unrefunded balance
//     for legacy pre-0027 rows) so partial-vs-full settlement and reward-coin calculations never
//     over-count uncollectible excess buyer return fees against kept items (L-30 / REF-02).
func ComputeEffectiveReturnRefunded(ord db.Order, timeline []db.OrderTimelineEvent, rr db.ReturnRequest) int64 {
	total := max64(0, ord.TotalPayableVND)
	recorded := max64(0, ord.RefundedVND)
	var base int64
	if IsReturnRefundRecordedOnOrder(timeline, rr.RefundID) {
		base = min(total, recorded)
	} else {
		base = min(total, recorded+max64(0, rr.RefundAmountVND))
	}
	remAfterBase := max64(0, total-base)
	feeDeducted := BuyerReturnFeeDeductionVND(remAfterBase, rr)
	if rr.BuyerFeeWithheldVND != nil {
		feeDeducted = min(feeDeducted, max64(0, *rr.BuyerFeeWithheldVND))
	}
	return min(total, base+feeDeducted)
}

// ResolveBuyerReturnFeeWithheldVND returns the buyer-borne return shipping fee amount actually
// withheld from the buyer's refund for Payment.RecordReturnShippingFee (UC-SHIP08 / L-30).
// Prefers rr.BuyerFeeWithheldVND persisted atomically on transition to REFUNDING; falls back
// cleanly for legacy rows created before migration 0027.
func ResolveBuyerReturnFeeWithheldVND(ord db.Order, orderItems []db.OrderItem, rr db.ReturnRequest) int64 {
	if rr.ReturnFeeVND <= 0 || !strings.EqualFold(strings.TrimSpace(rr.ReturnFeeBearer), "BUYER") {
		return 0
	}
	if rr.BuyerFeeWithheldVND != nil {
		return min(max64(0, *rr.BuyerFeeWithheldVND), rr.ReturnFeeVND)
	}
	// Legacy fallback (pre-0027 rows without BuyerFeeWithheldVND):
	// When net refund_amount_vnd > 0, gross refund target exceeded return_fee_vnd, so the full fee was withheld.
	if rr.RefundAmountVND > 0 {
		return rr.ReturnFeeVND
	}
	// Net refund is 0: estimate gross refund target from returned items (partial) or remaining balance (full).
	rem := max64(0, ord.TotalPayableVND-ord.RefundedVND)
	selected, isPartial := SelectReturnItems(orderItems, rr.ItemsJSON)
	if !isPartial {
		return min(rem, rr.ReturnFeeVND)
	}
	var itemsGross int64
	for _, it := range selected {
		unit := it.EffectiveUnitPriceVND
		if unit <= 0 {
			unit = it.UnitPriceVND
		}
		if unit > 0 && it.Quantity > 0 {
			itemsGross += unit * int64(it.Quantity)
		}
	}
	return min(min(itemsGross, rem), rr.ReturnFeeVND)
}

// OrderFreeshipFloorVND returns the minimum shipping fee an order may be updated to on COD address
// updates so shop_freeship_discount_vnd + freeship_discount_vnd <= shipping_fee_vnd always holds
// and buyer payable never drops below post-discount merchandise.
func OrderFreeshipFloorVND(ord db.Order) int64 {
	oldShip := max64(0, ord.ShippingFeeVND)
	appliedFreeship := max64(0, ord.ShopFreeshipDiscountVND) + max64(0, ord.FreeshipDiscountVND)
	return min(oldShip, appliedFreeship)
}

type returnItemJSONSpec struct {
	OrderItemID      string `json:"order_item_id"`
	OrderItemIDCamel string `json:"orderItemId"`
	SKUID            string `json:"sku_id"`
	SKUIDCamel       string `json:"skuId"`
	Quantity         int32  `json:"quantity"`
}

// HasRawReturnItems reports whether itemsJSON contains a non-empty JSON payload (excluding empty/[]/null).
func HasRawReturnItems(itemsJSON []byte) bool {
	trimmed := bytes.TrimSpace(itemsJSON)
	return len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("[]")) && !bytes.Equal(trimmed, []byte("null"))
}

// SelectReturnItems parses a phase-0b return_requests.items_json snapshot against the order's items.
// For main full returns (empty items_json) or phase-0b full returns whose items_json covers every
// ordered item quantity, it returns (orderItems, false).
// For migrated phase-0b partial returns (non-empty items_json not covering the full order), it returns
// only the matched returned items with their returned quantities and isPartial=true.
func SelectReturnItems(orderItems []db.OrderItem, itemsJSON []byte) ([]db.OrderItem, bool) {
	if !HasRawReturnItems(itemsJSON) || len(orderItems) == 0 {
		return orderItems, false
	}

	var specs []returnItemJSONSpec
	if err := json.Unmarshal(itemsJSON, &specs); err != nil || len(specs) == 0 {
		return orderItems, false
	}

	byItemID := make(map[string]db.OrderItem, len(orderItems))
	bySKUID := make(map[string]db.OrderItem, len(orderItems))
	for _, it := range orderItems {
		byItemID[it.ID] = it
		bySKUID[it.SKUID] = it
	}

	qtyByItemID := make(map[string]int32, len(specs))
	for _, sp := range specs {
		if sp.Quantity <= 0 {
			continue
		}
		itemID := strings.TrimSpace(sp.OrderItemID)
		if itemID == "" {
			itemID = strings.TrimSpace(sp.OrderItemIDCamel)
		}
		skuID := strings.TrimSpace(sp.SKUID)
		if skuID == "" {
			skuID = strings.TrimSpace(sp.SKUIDCamel)
		}

		var matched db.OrderItem
		var ok bool
		if itemID != "" {
			matched, ok = byItemID[itemID]
		}
		if !ok && skuID != "" {
			matched, ok = bySKUID[skuID]
		}
		if !ok {
			continue
		}
		nextQty := qtyByItemID[matched.ID] + sp.Quantity
		if nextQty > matched.Quantity {
			nextQty = matched.Quantity
		}
		qtyByItemID[matched.ID] = nextQty
	}

	if len(qtyByItemID) == 0 {
		return orderItems, false
	}

	selected := make([]db.OrderItem, 0, len(qtyByItemID))
	coversAll := true
	for _, it := range orderItems {
		if it.Quantity <= 0 {
			continue
		}
		q := qtyByItemID[it.ID]
		if q < it.Quantity {
			coversAll = false
		}
		if q > 0 {
			cp := it
			cp.Quantity = q
			selected = append(selected, cp)
		}
	}
	if len(selected) == 0 || coversAll {
		return orderItems, false
	}
	return selected, true
}

// ResolveReturnGrossRefundTarget returns the pre-fee refund target for a return request.
// Full returns (isPartial=false) target the remaining unrefunded balance (TotalPayableVND - RefundedVND).
// Partial returns (isPartial=true) target min(max(0, rr.RefundAmountVND), remaining).
func ResolveReturnGrossRefundTarget(ord db.Order, rr db.ReturnRequest, isPartial bool) int64 {
	rem := max64(0, ord.TotalPayableVND-ord.RefundedVND)
	if !isPartial {
		return rem
	}
	target := max64(0, rr.RefundAmountVND)
	if target > rem {
		target = rem
	}
	return target
}

// ResolveReturnRefundTarget returns the net refund amount to issue to the buyer for a return
// request, deducting min(grossTarget, return_fee_vnd) when return_fee_bearer == "BUYER" (UC-SHIP08).
func ResolveReturnRefundTarget(ord db.Order, rr db.ReturnRequest, isPartial bool) int64 {
	gross := ResolveReturnGrossRefundTarget(ord, rr, isPartial)
	return gross - BuyerReturnFeeDeductionVND(gross, rr)
}

// ResolveRefundingPartialTarget returns the net refund amount to disburse for a partial return
// already in REFUNDING (where rr.RefundAmountVND was already net-adjusted on entry to REFUNDING,
// preventing double deduction of return_fee_vnd while still capping against remaining balance).
func ResolveRefundingPartialTarget(ord db.Order, rr db.ReturnRequest) int64 {
	rem := max64(0, ord.TotalPayableVND-ord.RefundedVND)
	netCap := rem - BuyerReturnFeeDeductionVND(rem, rr)
	target := max64(0, rr.RefundAmountVND)
	if target > netCap {
		target = netCap
	}
	return target
}
