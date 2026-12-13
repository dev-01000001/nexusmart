package service

import (
	"context"
	"testing"
	"time"

	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/store"
)

// TestT27j_FetchCommittedRefundsForOrder_DeduplicatesPrimarySurchargeOverlapAndIgnoresAborted
// verifies Requirement 3 of T27j: once `PaymentService.ListRefunds(order_id = ord.ID)` returns
// both primary and address-surcharge legs, `fetchCommittedRefundsForOrder` MUST:
//  1. Deduplicate applied surcharge refunds returned by both `ListRefunds(ord.ID)` and
//     `ListRefunds("address-surcharge:<ch_id>")` by `refund_id` (never double-counting P2);
//  2. Keep any aborted surcharge refund returned by `ListRefunds(ord.ID)` completely isolated from
//     `sumCommittedForOrderPayments` and `planFrozenOrderRefundLegs`.
func TestT27j_FetchCommittedRefundsForOrder_DeduplicatesPrimarySurchargeOverlapAndIgnoresAborted(t *testing.T) {
	ctx := context.Background()
	h := newTestHarness()
	const (
		ordID     = "ord-t27j-dedup"
		grpID     = "grp-t27j-dedup"
		p1ID      = "pay-t27j-p1"
		p2ID      = "pay-t27j-p2"
		pAbortID  = "pay-t27j-abort"
		chID      = "ch-t27j-applied"
		chAbortID = "ch-t27j-aborted"
		ordCode   = "NM-20261213-T27J99"
	)
	surRef := store.AddressSurchargeRefPrefix + chID
	abortRef := store.AddressSurchargeRefPrefix + chAbortID

	ord := db.Order{
		ID:              ordID,
		OrderCode:       ordCode,
		CheckoutGroupID: grpID,
		BuyerID:         "buyer-1",
		ShopID:          "shop-1",
		PaymentMethod:   "VIETQR",
		PaymentID:       p1ID,
		PaymentStatus:   "SUCCEEDED",
		TotalPayableVND: 346000,
	}
	applied := []db.OrderAddressChange{
		{
			ID:                    chID,
			OrderID:               ordID,
			State:                 store.AddressChangeStateCompleted,
			NeedsSurchargePayment: true,
			SurchargePaid:         true,
			SurchargePaymentID:    p2ID,
			SurchargeAmountVND:    8000,
		},
	}

	t.Run("FullOverlap_DeduplicatesAppliedSurchargeAndIgnoresAborted", func(t *testing.T) {
		affectsEscrow := true
		r1 := &paymentv1.Refund{
			RefundId:       "rf-t27j-p1",
			PaymentId:      p1ID,
			OrderId:        ordID,
			OrderCode:      ordCode,
			AmountVnd:      338000,
			Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
			IdempotencyKey: "order-cancel-refund:" + ordID,
			AffectsEscrow:  &affectsEscrow,
		}
		r2 := &paymentv1.Refund{
			RefundId:       "rf-t27j-p2",
			PaymentId:      p2ID,
			OrderId:        surRef,
			OrderCode:      ordCode,
			AmountVnd:      8000,
			Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
			IdempotencyKey: "order-cancel-refund:" + ordID + ":" + p2ID,
			AffectsEscrow:  &affectsEscrow,
		}
		rAbort := &paymentv1.Refund{
			RefundId:       "rf-t27j-abort",
			PaymentId:      pAbortID,
			OrderId:        abortRef,
			OrderCode:      ordCode,
			AmountVnd:      12000,
			Status:         paymentv1.RefundStatus_REFUND_STATUS_DONE,
			IdempotencyKey: "address-surcharge-refund:" + chAbortID,
			AffectsEscrow:  &affectsEscrow,
		}

		var queriedOrderIDs []string
		h.payment.onListRefunds = func(_ context.Context, req *paymentv1.ListRefundsRequest) (*paymentv1.ListRefundsResponse, error) {
			queriedOrderIDs = append(queriedOrderIDs, req.GetOrderId())
			switch req.GetOrderId() {
			case ordID:
				// Mirrors T27j payment behavior: primary query returns P1 + applied P2 + aborted P_abort.
				return &paymentv1.ListRefundsResponse{Refunds: []*paymentv1.Refund{r1, r2, rAbort}, Total: 3}, nil
			case surRef:
				// Surcharge-specific query returns the same R2 again -> must be deduplicated by refund_id!
				return &paymentv1.ListRefundsResponse{Refunds: []*paymentv1.Refund{r2}, Total: 1}, nil
			default:
				return &paymentv1.ListRefundsResponse{}, nil
			}
		}

		committed, err := h.svc.fetchCommittedRefundsForOrder(ctx, ord, applied)
		if err != nil {
			t.Fatalf("fetchCommittedRefundsForOrder: %v", err)
		}
		if len(queriedOrderIDs) != 2 || queriedOrderIDs[0] != ordID || queriedOrderIDs[1] != surRef {
			t.Fatalf("queriedOrderIDs = %v, want [%s %s]", queriedOrderIDs, ordID, surRef)
		}
		if committed.ByPayment[p1ID] != 338000 {
			t.Fatalf("ByPayment[P1] = %d, want 338000", committed.ByPayment[p1ID])
		}
		if committed.ByPayment[p2ID] != 8000 {
			t.Fatalf("ByPayment[P2] = %d, want 8000 (must deduplicate overlap, not 16000)", committed.ByPayment[p2ID])
		}
		if committed.ByIdemKey[r1.GetIdempotencyKey()] == nil || committed.ByIdemKey[r2.GetIdempotencyKey()] == nil {
			t.Fatalf("missing expected ByIdemKey entries: %+v", committed.ByIdemKey)
		}
		if sum := sumCommittedForOrderPayments(ord, applied, committed); sum != 346000 {
			t.Fatalf("sumCommittedForOrderPayments = %d, want 346000 (must exclude aborted 12000)", sum)
		}
	})

	t.Run("PartialManualAndAbortedSurcharge_PlansExactRemainingLegs", func(t *testing.T) {
		affectsEscrow := true
		rManual := &paymentv1.Refund{
			RefundId:       "rf-t27j-man",
			PaymentId:      p1ID,
			OrderId:        ordID,
			OrderCode:      ordCode,
			AmountVnd:      100000,
			Status:         paymentv1.RefundStatus_REFUND_STATUS_DONE,
			IdempotencyKey: "manual-t27j-100k",
			AffectsEscrow:  &affectsEscrow,
		}
		rAbort := &paymentv1.Refund{
			RefundId:       "rf-t27j-abort-2",
			PaymentId:      pAbortID,
			OrderId:        abortRef,
			OrderCode:      ordCode,
			AmountVnd:      12000,
			Status:         paymentv1.RefundStatus_REFUND_STATUS_DONE,
			IdempotencyKey: "address-surcharge-refund:" + chAbortID,
			AffectsEscrow:  &affectsEscrow,
		}
		h.payment.onListRefunds = func(_ context.Context, req *paymentv1.ListRefundsRequest) (*paymentv1.ListRefundsResponse, error) {
			if req.GetOrderId() == ordID {
				return &paymentv1.ListRefundsResponse{Refunds: []*paymentv1.Refund{rManual, rAbort}, Total: 2}, nil
			}
			return &paymentv1.ListRefundsResponse{}, nil
		}

		committed, err := h.svc.fetchCommittedRefundsForOrder(ctx, ord, applied)
		if err != nil {
			t.Fatalf("fetchCommittedRefundsForOrder: %v", err)
		}
		if sum := sumCommittedForOrderPayments(ord, applied, committed); sum != 100000 {
			t.Fatalf("sumCommittedForOrderPayments = %d, want 100000 (ignoring aborted 12000)", sum)
		}
		legs := planFrozenOrderRefundLegs(ord, applied, 246000, "order-cancel-refund:"+ordID, committed)
		if len(legs) != 2 || legs[0].PaymentID != p1ID || legs[0].AmountVND != 238000 ||
			legs[1].PaymentID != p2ID || legs[1].AmountVND != 8000 {
			t.Fatalf("planned legs = %+v, want [P1:238000, P2:8000]", legs)
		}
	})
}

// TestT27j_InitiatePrepaidAddressSurcharge_SetsOrderCodeOnSurchargeAllocation proves by unit test
// (Requirement 1 of T27j) that the sole surcharge payment creation path always populates
// `ShopAllocations[0].OrderCode = ord.OrderCode` immediately at CreatePayment time.
func TestT27j_InitiatePrepaidAddressSurcharge_SetsOrderCodeOnSurchargeAllocation(t *testing.T) {
	ctx := context.Background()
	h := newTestHarness()
	now := time.Now().UTC()
	const (
		ordID   = "ord-t27j-code"
		grpID   = "grp-t27j-code"
		ordCode = "NM-20261213-T27J01"
		chID    = "ch-t27j-code"
	)

	h.store.SeedLegacyOrder(db.CheckoutGroup{
		ID: grpID, BuyerID: "buyer-1", PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED",
		PaymentID: "pay-p1-code", TotalPayableVND: 338000, CreatedAt: now, UpdatedAt: now,
	}, db.Order{
		ID: ordID, OrderCode: ordCode, CheckoutGroupID: grpID,
		BuyerID: "buyer-1", ShopID: "shop-1", Status: "CONFIRMED",
		SalesChannel: "STOREFRONT", StorefrontShopID: "shop-1",
		PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", PaymentID: "pay-p1-code",
		SubtotalVND: 318000, ShippingFeeVND: 20000, TotalPayableVND: 338000,
		ShippingAddressJSON: []byte(`{"full_name":"A"}`), CreatedAt: now, UpdatedAt: now,
	}, nil)

	opened, err := h.store.OpenOrderAddressChange(ctx, store.OpenAddressChangeParams{
		ID:                        chID,
		OrderID:                   ordID,
		BuyerID:                   "buyer-1",
		IdempotencyKey:            "idem-t27j-code",
		RequestHash:               "hash-t27j-code",
		NewAddressJSON:            []byte(`{"recipient_name":"A"}`),
		ExpectedOldShippingFeeVND: 20000,
		ExpectedOldTotalPayable:   338000,
		NewShippingFeeVND:         28000,
		AppliedShippingFeeVND:     28000,
		NewTotalPayableVND:        346000,
		FeeAdjusted:               true,
		InitialState:              store.AddressChangeStateAwaitingSurcharge,
		NeedsSurchargePayment:     true,
		SurchargeAmountVND:        8000,
		SurchargePaymentMethod:    "VIETQR",
		ClaimToken:                "tok-t27j",
		LeaseDuration:             time.Minute,
		Now:                       now,
	})
	if err != nil || opened == nil {
		t.Fatalf("OpenOrderAddressChange = (%+v, %v)", opened, err)
	}

	if _, err := h.svc.initiatePrepaidAddressSurcharge(ctx, opened.Change, opened.Order.Order, callerIdentity{
		UserID: "buyer-1",
		Role:   "buyer",
	}); err != nil {
		t.Fatalf("initiatePrepaidAddressSurcharge: %v", err)
	}
	if len(h.payment.createCalls) != 1 {
		t.Fatalf("CreatePayment calls = %d, want 1", len(h.payment.createCalls))
	}
	req := h.payment.createCalls[0]
	allocs := req.GetShopAllocations()
	if len(allocs) != 1 {
		t.Fatalf("ShopAllocations len = %d, want 1", len(allocs))
	}
	if allocs[0].GetOrderCode() != ordCode {
		t.Fatalf("surcharge ShopAllocations[0].OrderCode = %q, want %q", allocs[0].GetOrderCode(), ordCode)
	}
	if allocs[0].GetOrderId() != store.AddressSurchargeRefPrefix+chID {
		t.Fatalf("surcharge ShopAllocations[0].OrderId = %q, want %q", allocs[0].GetOrderId(), store.AddressSurchargeRefPrefix+chID)
	}
}
