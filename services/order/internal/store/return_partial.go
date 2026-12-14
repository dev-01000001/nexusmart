package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/statemachine"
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

// RefundLeg persists one frozen payment-scoped CreateRefund leg for a multi-payment refund
// operation (primary checkout payment P1 + any applied paid address-change surcharge(s) P2..Pn).
type RefundLeg struct {
	PaymentID      string `json:"payment_id"`
	OrderID        string `json:"order_id"`
	AmountVND      int64  `json:"amount_vnd"`
	IdempotencyKey string `json:"idempotency_key"`
	IsSurcharge    bool   `json:"is_surcharge,omitempty"`
	RefundID       string `json:"refund_id,omitempty"`
	Status         string `json:"status,omitempty"`
	Settled        bool   `json:"settled,omitempty"`
	RefundMethod   string `json:"refund_method,omitempty"`
}

// NormalizeRefundMethod canonicalizes a settlement method reported by payment.refund_settled.
// Only explicit settlement methods ("BANK_TRANSFER", "ZALOPAY") are preserved; unknown/empty
// values normalize to "".
func NormalizeRefundMethod(raw string) string {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "BANK_TRANSFER":
		return "BANK_TRANSFER"
	case "ZALOPAY":
		return "ZALOPAY"
	default:
		return ""
	}
}

// ResolveReturnRefundedOutboxSummary derives refund_amount_vnd and refund_method for an
// order.return_updated(REFUNDED) event strictly from the return request's settled refund legs
// (or rr.RefundAmountVND when no legs exist). Never infers refund_method from orders.payment_method.
func ResolveReturnRefundedOutboxSummary(rr db.ReturnRequest) (int64, string) {
	legs := ParseRefundLegs(rr.RefundLegsJSON)
	if len(legs) == 0 {
		return max64(0, rr.RefundAmountVND), ""
	}
	var total int64
	var method string
	methodMixedOrUnknown := false
	hasSettled := false
	for _, leg := range legs {
		if !leg.Settled {
			continue
		}
		hasSettled = true
		if leg.AmountVND > 0 {
			total += leg.AmountVND
		}
		m := NormalizeRefundMethod(leg.RefundMethod)
		if m == "" {
			methodMixedOrUnknown = true
			continue
		}
		if method == "" {
			method = m
		} else if method != m {
			methodMixedOrUnknown = true
		}
	}
	if !hasSettled || methodMixedOrUnknown {
		method = ""
	}
	return total, method
}

// ParseRefundLegs decodes persisted refund_legs_json / compensation_refund_legs_json.
func ParseRefundLegs(raw []byte) []RefundLeg {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("[]")) || bytes.Equal(trimmed, []byte("null")) {
		return nil
	}
	var legs []RefundLeg
	if err := json.Unmarshal(trimmed, &legs); err != nil || len(legs) == 0 {
		return nil
	}
	return legs
}

// MarshalRefundLegs encodes refund legs to canonical JSONB bytes ("[]" when empty).
func MarshalRefundLegs(legs []RefundLeg) ([]byte, error) {
	if len(legs) == 0 {
		return []byte("[]"), nil
	}
	return json.Marshal(legs)
}

// AllRefundLegsSettled reports whether legs is non-empty and every leg has settled.
func AllRefundLegsSettled(legs []RefundLeg) bool {
	if len(legs) == 0 {
		return false
	}
	for _, leg := range legs {
		if !leg.Settled {
			return false
		}
	}
	return true
}

// HasUncreatedRefundLeg reports whether persisted legs JSON contains any leg whose CreateRefund
// has not yet succeeded (status == "" or "FAILED"), used by FindRefundingReturnRequests (P2-2).
func HasUncreatedRefundLeg(raw []byte) bool {
	for _, leg := range ParseRefundLegs(raw) {
		st := strings.ToUpper(strings.TrimSpace(leg.Status))
		if st == "" || st == "FAILED" {
			return true
		}
	}
	return false
}

// SumRefundLegsVND returns the sum of positive AmountVND across legs.
func SumRefundLegsVND(legs []RefundLeg) int64 {
	var total int64
	for _, leg := range legs {
		if leg.AmountVND > 0 {
			total += leg.AmountVND
		}
	}
	return total
}

// MatchRefundLegIndex locates the leg matching refundID or idempotencyKey (-1 if none matches).
func MatchRefundLegIndex(legs []RefundLeg, refundID, idempotencyKey string) int {
	refID := strings.TrimSpace(refundID)
	idemKey := strings.TrimSpace(idempotencyKey)
	if refID != "" {
		for i, leg := range legs {
			if strings.TrimSpace(leg.RefundID) == refID {
				return i
			}
		}
	}
	if idemKey != "" {
		for i, leg := range legs {
			if strings.TrimSpace(leg.IdempotencyKey) == idemKey {
				return i
			}
		}
	}
	return -1
}

func refundLegStatusRank(st string) int {
	switch strings.ToUpper(strings.TrimSpace(st)) {
	case "DONE":
		return 4
	case "PENDING", "MANUAL_REVIEW":
		return 3
	case "PENDING_APPROVAL":
		return 2
	case "FAILED", "REJECTED":
		return 1
	default:
		return 0
	}
}

// MergeRefundLegs initializes empty existing legs from incoming, or monotonically merges per-leg
// progress (RefundID, Status, Settled, RefundMethod) by IdempotencyKey without ever downgrading settled legs.
func MergeRefundLegs(existing, incoming []RefundLeg) []RefundLeg {
	if len(existing) == 0 {
		out := make([]RefundLeg, len(incoming))
		copy(out, incoming)
		for i := range out {
			out[i].RefundMethod = NormalizeRefundMethod(out[i].RefundMethod)
		}
		return out
	}
	out := make([]RefundLeg, len(existing))
	copy(out, existing)
	byKey := make(map[string]int, len(out))
	for i, leg := range out {
		if k := strings.TrimSpace(leg.IdempotencyKey); k != "" {
			byKey[k] = i
		}
	}
	for _, inc := range incoming {
		idx, ok := byKey[strings.TrimSpace(inc.IdempotencyKey)]
		if !ok {
			continue
		}
		cur := out[idx]
		if refID := strings.TrimSpace(inc.RefundID); refID != "" && strings.TrimSpace(cur.RefundID) == "" {
			cur.RefundID = refID
		}
		if inc.Settled {
			cur.Settled = true
			cur.Status = "DONE"
		} else if !cur.Settled && refundLegStatusRank(inc.Status) > refundLegStatusRank(cur.Status) {
			cur.Status = strings.ToUpper(strings.TrimSpace(inc.Status))
		}
		if m := NormalizeRefundMethod(inc.RefundMethod); m != "" && strings.TrimSpace(cur.RefundMethod) == "" {
			cur.RefundMethod = m
		}
		out[idx] = cur
	}
	return out
}

// ReconcileUncreatedRefundLegs updates or drops ONLY uncreated legs (RefundID == "" && !Settled
// && status in {"", "FAILED"}) when CreateRefund hits RefundExceedsPaid after a concurrent manual
// refund reduced a payment's remaining balance (T27d P1-1). Any leg already created in payment_db
// (RefundID != "", Settled == true, or PENDING/PENDING_APPROVAL/MANUAL_REVIEW/DONE) is preserved
// with its exact frozen AmountVND and monotonically merged progress.
func ReconcileUncreatedRefundLegs(existing, incoming []RefundLeg) []RefundLeg {
	if len(existing) == 0 {
		out := make([]RefundLeg, len(incoming))
		copy(out, incoming)
		for i := range out {
			out[i].RefundMethod = NormalizeRefundMethod(out[i].RefundMethod)
		}
		return out
	}
	incByKey := make(map[string]RefundLeg, len(incoming))
	for _, inc := range incoming {
		if k := strings.TrimSpace(inc.IdempotencyKey); k != "" {
			incByKey[k] = inc
		}
	}
	seen := make(map[string]struct{}, len(existing)+len(incoming))
	out := make([]RefundLeg, 0, len(existing))
	for _, cur := range existing {
		k := strings.TrimSpace(cur.IdempotencyKey)
		seen[k] = struct{}{}
		created := strings.TrimSpace(cur.RefundID) != "" || cur.Settled || refundLegStatusRank(cur.Status) >= 2
		inc, inIncoming := incByKey[k]
		if created {
			if inIncoming {
				if refID := strings.TrimSpace(inc.RefundID); refID != "" && strings.TrimSpace(cur.RefundID) == "" {
					cur.RefundID = refID
				}
				if inc.Settled {
					cur.Settled = true
					cur.Status = "DONE"
				} else if !cur.Settled && refundLegStatusRank(inc.Status) > refundLegStatusRank(cur.Status) {
					cur.Status = strings.ToUpper(strings.TrimSpace(inc.Status))
				}
				if m := NormalizeRefundMethod(inc.RefundMethod); m != "" && strings.TrimSpace(cur.RefundMethod) == "" {
					cur.RefundMethod = m
				}
			}
			out = append(out, cur)
			continue
		}
		// Uncreated leg: omit if dropped (remaining cap == 0), or shrink AmountVND if reduced.
		if !inIncoming || inc.AmountVND <= 0 {
			continue
		}
		if inc.AmountVND < cur.AmountVND {
			cur.AmountVND = inc.AmountVND
		}
		if refID := strings.TrimSpace(inc.RefundID); refID != "" {
			cur.RefundID = refID
		}
		if inc.Settled {
			cur.Settled = true
			cur.Status = "DONE"
		} else if refundLegStatusRank(inc.Status) > refundLegStatusRank(cur.Status) {
			cur.Status = strings.ToUpper(strings.TrimSpace(inc.Status))
		}
		if m := NormalizeRefundMethod(inc.RefundMethod); m != "" {
			cur.RefundMethod = m
		}
		out = append(out, cur)
	}
	for _, inc := range incoming {
		k := strings.TrimSpace(inc.IdempotencyKey)
		if _, ok := seen[k]; ok || inc.AmountVND <= 0 {
			continue
		}
		inc.RefundMethod = NormalizeRefundMethod(inc.RefundMethod)
		out = append(out, inc)
	}
	return out
}

// ComputeEffectiveReturnRefunded returns the cumulative order payable amount consumed by refunds
// (plus any buyer-borne return shipping fee actually withheld from the buyer's refund under UC-SHIP08)
// once rr's own refund is accounted for:
//   - When rr.RefundLegsJSON is populated (T27b P1-5), inspects each leg individually against
//     order_timeline_events and adds only legs not yet recorded in orders.refunded_vnd.
//   - For legacy pre-0028 rows without RefundLegsJSON, falls back to checking rr.RefundID.
//   - Adds the buyer-withheld return fee (using rr.BuyerFeeWithheldVND persisted on entry to REFUNDING
//     when present, falling back to BuyerReturnFeeDeductionVND against remaining unrefunded balance
//     for legacy pre-0027 rows) so partial-vs-full settlement and reward-coin calculations never
//     over-count uncollectible excess buyer return fees against kept items (L-30 / REF-02).
func ComputeEffectiveReturnRefunded(ord db.Order, timeline []db.OrderTimelineEvent, rr db.ReturnRequest) int64 {
	total := max64(0, ord.TotalPayableVND)
	recorded := max64(0, ord.RefundedVND)
	var base int64
	if legs := ParseRefundLegs(rr.RefundLegsJSON); len(legs) > 0 {
		var unrecordedVND int64
		for _, leg := range legs {
			if leg.AmountVND <= 0 {
				continue
			}
			if !IsReturnRefundRecordedOnOrder(timeline, leg.RefundID) {
				unrecordedVND += leg.AmountVND
			}
		}
		base = min(total, recorded+unrecordedVND)
	} else if IsReturnRefundRecordedOnOrder(timeline, rr.RefundID) {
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

// ShouldMarkOrderRefundedForReturn reports whether a REFUNDED return request with a
// buyer-borne return shipping fee withheld has settled the order's entire TotalPayableVND
// (effective refunded amount + withheld buyer fee >= TotalPayableVND), so orders.payment_status
// should transition to "REFUNDED" (T38 / L-38).
//
// Returns false for 0-VND orders, returns not in REFUNDED status (e.g. still REFUNDING),
// SELLER/PLATFORM fee bearers or zero withheld buyer fee (preserving the existing full-refund
// path), and true partial returns where effective refunded + withheld fee < TotalPayableVND.
func ShouldMarkOrderRefundedForReturn(ord db.Order, timeline []db.OrderTimelineEvent, rr db.ReturnRequest) bool {
	if ord.TotalPayableVND <= 0 {
		return false
	}
	if statemachine.StringToReturnStatus(rr.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
		return false
	}
	buyerFee := BuyerReturnFeeDeductionVND(ord.TotalPayableVND, rr)
	if rr.BuyerFeeWithheldVND != nil {
		buyerFee = min(buyerFee, max64(0, *rr.BuyerFeeWithheldVND))
	}
	if buyerFee <= 0 {
		return false
	}
	return ComputeEffectiveReturnRefunded(ord, timeline, rr) >= ord.TotalPayableVND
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
