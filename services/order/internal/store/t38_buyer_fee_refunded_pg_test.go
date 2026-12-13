package store

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
)

func TestShouldMarkOrderRefundedForReturn(t *testing.T) {
	withheld18k := int64(18000)
	withheld15k := int64(15000)
	withheldZero := int64(0)
	settledTimeline := []db.OrderTimelineEvent{{
		OrderID:   "ord-1",
		ActorID:   "payment-service",
		ActorRole: "system",
		Note:      "Refund rf-1 processed: 320000 VND (Order return refund)",
	}}

	cases := []struct {
		name     string
		ord      db.Order
		timeline []db.OrderTimelineEvent
		rr       db.ReturnRequest
		want     bool
	}{
		{
			name:     "BuyerFeeFullReturn_Settled",
			ord:      db.Order{ID: "ord-1", TotalPayableVND: 338000, RefundedVND: 320000},
			timeline: settledTimeline,
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "BUYER", ReturnFeeVND: 18000, BuyerFeeWithheldVND: &withheld18k,
				RefundID: "rf-1", RefundAmountVND: 320000,
			},
			want: true,
		},
		{
			name: "BuyerFeeCovers100Pct_ZeroNetRefund",
			ord:  db.Order{ID: "ord-1", TotalPayableVND: 18000, RefundedVND: 0},
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "BUYER", ReturnFeeVND: 18000, BuyerFeeWithheldVND: &withheld18k,
				RefundAmountVND: 0,
			},
			want: true,
		},
		{
			name:     "StillRefunding_False",
			ord:      db.Order{ID: "ord-1", TotalPayableVND: 338000, RefundedVND: 320000},
			timeline: settledTimeline,
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDING",
				ReturnFeeBearer: "BUYER", ReturnFeeVND: 18000, BuyerFeeWithheldVND: &withheld18k,
				RefundID: "rf-1", RefundAmountVND: 320000,
			},
			want: false,
		},
		{
			name: "TruePartialReturn_False",
			ord:  db.Order{ID: "ord-1", TotalPayableVND: 338000, RefundedVND: 82000},
			timeline: []db.OrderTimelineEvent{{
				OrderID: "ord-1", ActorID: "payment-service", ActorRole: "system",
				Note: "Refund rf-part processed: 82000 VND (partial)",
			}},
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "BUYER", ReturnFeeVND: 18000, BuyerFeeWithheldVND: &withheld18k,
				RefundID: "rf-part", RefundAmountVND: 82000,
			},
			want: false,
		},
		{
			name: "L30CappedPartial_False",
			ord:  db.Order{ID: "ord-1", TotalPayableVND: 40000, RefundedVND: 0},
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "BUYER", ReturnFeeVND: 45000, BuyerFeeWithheldVND: &withheld15k,
				RefundAmountVND: 0,
			},
			want: false,
		},
		{
			name:     "SellerBearer_False",
			ord:      db.Order{ID: "ord-1", TotalPayableVND: 338000, RefundedVND: 320000},
			timeline: settledTimeline,
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "SELLER", ReturnFeeVND: 18000, BuyerFeeWithheldVND: nil,
				RefundID: "rf-1", RefundAmountVND: 320000,
			},
			want: false,
		},
		{
			name:     "PlatformBearer_False",
			ord:      db.Order{ID: "ord-1", TotalPayableVND: 338000, RefundedVND: 320000},
			timeline: settledTimeline,
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "PLATFORM", ReturnFeeVND: 18000, BuyerFeeWithheldVND: nil,
				RefundID: "rf-1", RefundAmountVND: 320000,
			},
			want: false,
		},
		{
			name:     "ZeroWithheldBuyerFee_False",
			ord:      db.Order{ID: "ord-1", TotalPayableVND: 338000, RefundedVND: 320000},
			timeline: settledTimeline,
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "BUYER", ReturnFeeVND: 18000, BuyerFeeWithheldVND: &withheldZero,
				RefundID: "rf-1", RefundAmountVND: 320000,
			},
			want: false,
		},
		{
			name: "ZeroPayableOrder_False",
			ord:  db.Order{ID: "ord-1", TotalPayableVND: 0, RefundedVND: 0},
			rr: db.ReturnRequest{
				ID: "rr-1", OrderID: "ord-1", Status: "REFUNDED",
				ReturnFeeBearer: "BUYER", ReturnFeeVND: 18000, BuyerFeeWithheldVND: &withheld18k,
			},
			want: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ShouldMarkOrderRefundedForReturn(tc.ord, tc.timeline, tc.rr); got != tc.want {
				t.Fatalf("ShouldMarkOrderRefundedForReturn = %v, want %v", got, tc.want)
			}
		})
	}
}

// TestMemoryStore_T38_BuyerFeeRefundedStatus verifies T38 (L-38) on MemoryStore:
// when a buyer-borne return shipping fee is withheld and refunded_vnd + withheld >= total_payable_vnd
// once the return is REFUNDED, orders.payment_status and checkout_groups.payment_status become
// REFUNDED across both event orders, while partial returns, REFUNDING returns, and SELLER/PLATFORM
// fee bearers preserve existing behavior and retries remain idempotent.
func TestMemoryStore_T38_BuyerFeeRefundedStatus(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)

	seedCompletedVietQR := func(
		t *testing.T,
		st *MemoryStore,
		grpID, ordID, payID string,
		subtotalVND, shipVND int64,
		items []db.InsertOrderItemParams,
	) {
		t.Helper()
		totalVND := subtotalVND + shipVND
		if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
			ID:               grpID,
			BuyerID:          "buyer-t38",
			IdempotencyKey:   "idem-t38-" + grpID,
			RequestHash:      "hash-t38-" + grpID,
			Status:           "IN_PROGRESS",
			PaymentMethod:    "VIETQR",
			TotalPayableVND:  totalVND,
			SalesChannel:     "STOREFRONT",
			StorefrontShopID: "shop-t38",
		}); err != nil {
			t.Fatalf("CreateCheckoutGroup: %v", err)
		}
		if len(items) == 0 {
			items = []db.InsertOrderItemParams{{
				ID:                    uuid.NewString(),
				OrderID:               ordID,
				SKUID:                 "sku-t38-1",
				ProductID:             "prod-t38-1",
				ProductName:           "Áo thun",
				SKUName:               "M",
				UnitPriceVND:          subtotalVND,
				EffectiveUnitPriceVND: subtotalVND,
				Quantity:              1,
				LineTotalVND:          subtotalVND,
				WeightGrams:           300,
			}}
		}
		if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
			CheckoutGroupID: grpID,
			Now:             now,
			Orders: []NewOrderRecord{{
				Order: db.InsertOrderParams{
					ID:                  ordID,
					OrderCode:           "NM-T38-" + ordID[:8],
					CheckoutGroupID:     grpID,
					BuyerID:             "buyer-t38",
					ShopID:              "shop-t38",
					Status:              "DELIVERED",
					PaymentMethod:       "VIETQR",
					PaymentID:           payID,
					PaymentStatus:       "SUCCEEDED",
					SubtotalVND:         subtotalVND,
					ShippingFeeVND:      shipVND,
					TotalPayableVND:     totalVND,
					CarrierCode:         "ghn",
					ServiceCode:         "standard",
					ShippingAddressJSON: []byte(`{"recipient_name":"Test"}`),
					SalesChannel:        "STOREFRONT",
					StorefrontShopID:    "shop-t38",
				},
				Items: items,
			}},
		}); err != nil {
			t.Fatalf("PersistCheckoutBatch: %v", err)
		}
		if err := st.CompleteCheckoutWithPayment(ctx, UpdateCheckoutPaymentParams{
			CheckoutGroupID: grpID,
			PaymentID:       payID,
			PaymentStatus:   "SUCCEEDED",
		}); err != nil {
			t.Fatalf("CompleteCheckoutWithPayment: %v", err)
		}
	}

	t.Run("(i) BuyerFeeFullReturn_OrderAlreadyReturned_MarksOrderAndGroupRefunded", func(t *testing.T) {
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-t38-i"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, nil)

		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID:          ordID,
			BuyerID:          "buyer-t38",
			ShopID:           "shop-t38",
			ReturnRequestID:  retID,
			ReturnType:       "REFUND",
			Reason:           "Đổi ý",
			EvidenceURLsJSON: []byte("[]"),
			EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND:  338000,
			ActorID:          "buyer-t38",
			ActorRole:        "buyer",
			Now:              now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              retID,
			OrderID:         ordID,
			OrderCode:       "NM-T38-" + ordID[:8],
			BuyerID:         "buyer-t38",
			ShopID:          "shop-t38",
			Status:          "RECEIVED",
			GoodsReceived:   true,
			RefundAmountVND: 338000,
			ReturnFeeVND:    18000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       now,
			UpdatedAt:       now,
		})

		// RECEIVED -> REFUNDING moves order RETURN_REQUESTED -> RETURNED with buyer_fee_withheld_vnd=18000.
		resRef, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:         "seller-t38",
			ActorRole:       "seller",
			Note:            "Đã nhận hàng hoàn",
			Now:             now,
		})
		if err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if resRef.Order.Order.Status != "RETURNED" || resRef.Order.Order.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("after REFUNDING: order=(%s,%s), want (RETURNED,SUCCEEDED)", resRef.Order.Order.Status, resRef.Order.Order.PaymentStatus)
		}
		if resRef.Return.Request.BuyerFeeWithheldVND == nil || *resRef.Return.Request.BuyerFeeWithheldVND != 18000 || resRef.Return.Request.RefundAmountVND != 320000 {
			t.Fatalf("after REFUNDING: rr=(withheld=%v, refund=%d), want (18000, 320000)", resRef.Return.Request.BuyerFeeWithheldVND, resRef.Return.Request.RefundAmountVND)
		}

		// Save refund leg, then settle 320,000 via RecordPaymentRefunded (return still REFUNDING).
		attempt := int32(0)
		if _, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
			ReturnRequestID:       retID,
			ExpectedRefundAttempt: &attempt,
			PrimaryRefundID:       "rf-t38-i",
			Legs: []RefundLeg{{
				PaymentID:      payID,
				OrderID:        ordID,
				AmountVND:      320000,
				IdempotencyKey: "order-return-refund:" + ordID,
				RefundID:       "rf-t38-i",
				Status:         "PENDING",
				Settled:        false,
			}},
		}); err != nil {
			t.Fatalf("SaveReturnRefundLegs: %v", err)
		}

		if dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID:        "ev-t38-i-1",
			EventType:      events.SubjectPaymentRefundSettled,
			PaymentID:      payID,
			OrderID:        ordID,
			RefundID:       "rf-t38-i",
			IdempotencyKey: "order-return-refund:" + ordID,
			AmountVND:      320000,
			Reason:         "Order return refund",
		}); err != nil || dup {
			t.Fatalf("RecordPaymentRefunded: dup=%v err=%v", dup, err)
		}

		// While return is still REFUNDING, payment_status must still be SUCCEEDED.
		midOrd, _ := st.GetOrderWithDetails(ctx, ordID)
		if midOrd.Order.PaymentStatus != "SUCCEEDED" || midOrd.Order.RefundedVND != 320000 {
			t.Fatalf("mid-REFUNDING order = (pay=%s, refunded=%d), want (SUCCEEDED, 320000)", midOrd.Order.PaymentStatus, midOrd.Order.RefundedVND)
		}
		tlBeforeDone := len(midOrd.Timeline)

		// REFUNDING -> REFUNDED: 320k refunded + 18k withheld == 338k -> order & group become REFUNDED.
		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:         "order-service",
			ActorRole:       "system",
			Note:            "Return refund completed",
			Now:             now,
		})
		if err != nil {
			t.Fatalf("REFUNDING->REFUNDED: %v", err)
		}
		if resDone.Order.Order.Status != "RETURNED" {
			t.Fatalf("final order.status = %q, want RETURNED", resDone.Order.Order.Status)
		}
		if resDone.Order.Order.RefundedVND != 320000 {
			t.Fatalf("final order.refunded_vnd = %d, want 320000", resDone.Order.Order.RefundedVND)
		}
		if resDone.Order.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("final order.payment_status = %q, want REFUNDED", resDone.Order.Order.PaymentStatus)
		}
		if len(resDone.Order.Timeline) != tlBeforeDone {
			t.Fatalf("expected no extra order timeline event on REFUNDING->REFUNDED, got %d (before=%d)", len(resDone.Order.Timeline), tlBeforeDone)
		}
		grp, err := st.GetCheckoutGroupByID(ctx, grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("checkout_group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(i-same-tx) BuyerFeeReturn_TransitionsReturnRequestedToReturnedInSameTx", func(t *testing.T) {
		// Migrated partial return on 338k order (item A 220k returned, item B 100k kept + 18k ship),
		// buyer bears 18k return fee -> net return refund = 202k, withheld = 18k.
		// Order stays RETURN_REQUESTED while in REFUNDING. A concurrent manual refund of 118k plus
		// the 202k return refund brings refunded_vnd to 320k; 320k + 18k == 338k -> same TX marks
		// order RETURNED AND payment_status=REFUNDED + group=REFUNDED.
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		itemAID := uuid.NewString()
		itemBID := uuid.NewString()
		payID := "pay-t38-sametx"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, []db.InsertOrderItemParams{
			{ID: itemAID, OrderID: ordID, SKUID: "sku-a", ProductID: "p-a", ProductName: "A", UnitPriceVND: 220000, EffectiveUnitPriceVND: 220000, Quantity: 1, LineTotalVND: 220000, WeightGrams: 200},
			{ID: itemBID, OrderID: ordID, SKUID: "sku-b", ProductID: "p-b", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000, WeightGrams: 200},
		})
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-t38", ShopID: "shop-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Trả 1 món", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 220000, ActorID: "buyer-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		itemsJSON, _ := json.Marshal([]map[string]any{{"order_item_id": itemAID, "sku_id": "sku-a", "quantity": 1}})
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-" + ordID[:8], BuyerID: "buyer-t38", ShopID: "shop-t38",
			Status: "RECEIVED", GoodsReceived: true, ItemsJSON: itemsJSON,
			RefundAmountVND: 220000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})
		resRef, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-t38", ActorRole: "seller", Note: "Confirm received", Now: now,
		})
		if err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if resRef.Order.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("partial REFUNDING order.status = %q, want RETURN_REQUESTED", resRef.Order.Order.Status)
		}
		// Manual refund 118k + return refund 202k -> total refunded_vnd = 320k (< 338k).
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-sametx-manual", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-manual-118k", AmountVND: 118000, Reason: "manual",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded manual: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-sametx-ret", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-ret-202k",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 202000, Reason: "return",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded return: %v", err)
		}
		if _, err := st.UpdateReturnSideEffectProgress(ctx, retID, true, true, true, nil); err != nil {
			t.Fatalf("UpdateReturnSideEffectProgress: %v", err)
		}

		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus:                     orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			RequirePromoReleasedOnFullReturn: true,
			ActorID:                          "order-service", ActorRole: "system", Note: "Completed", Now: now,
		})
		if err != nil {
			t.Fatalf("REFUNDING->REFUNDED same-tx: %v", err)
		}
		if resDone.Order.Order.Status != "RETURNED" {
			t.Fatalf("same-tx order.status = %q, want RETURNED", resDone.Order.Order.Status)
		}
		if resDone.Order.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("same-tx order.payment_status = %q, want REFUNDED", resDone.Order.Order.PaymentStatus)
		}
		grp, _ := st.GetCheckoutGroupByID(ctx, grpID)
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("same-tx checkout_group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(ii) ReverseOrder2b_PaymentRefundedArrivesAfterReturnAlreadyRefunded", func(t *testing.T) {
		// Single-order payment.refunded arriving when return is already REFUNDED with BuyerFeeWithheldVND=18000
		// and order still has payment_status=SUCCEEDED, refunded_vnd=0.
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-t38-2b"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, nil)
		// Move order to RETURNED via REFUNDING, then seed return directly as REFUNDED while order stays SUCCEEDED.
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-t38", ShopID: "shop-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_PENDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-t38", ActorRole: "seller", Note: "Refund", Now: now,
		}); err != nil {
			t.Fatalf("PENDING->REFUNDING: %v", err)
		}
		withheld := int64(18000)
		legsJSON, _ := MarshalRefundLegs([]RefundLeg{{
			PaymentID: payID, OrderID: ordID, AmountVND: 320000,
			IdempotencyKey: "order-return-refund:" + ordID, RefundID: "rf-t38-2b", Status: "DONE", Settled: true,
		}})
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-" + ordID[:8], BuyerID: "buyer-t38", ShopID: "shop-t38",
			Status: "REFUNDED", GoodsReceived: true, RefundDone: true, PromoReleased: true, RestockDone: true,
			RefundID: "rf-t38-2b", RefundAmountVND: 320000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			BuyerFeeWithheldVND: &withheld, RefundLegsJSON: legsJSON,
			CreatedAt: now, UpdatedAt: now,
		})

		if dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID:        "ev-t38-2b-1",
			EventType:      events.SubjectPaymentRefunded,
			PaymentID:      payID,
			OrderID:        ordID,
			RefundID:       "rf-t38-2b",
			IdempotencyKey: "order-return-refund:" + ordID,
			AmountVND:      320000,
			Reason:         "Order return refund",
		}); err != nil || dup {
			t.Fatalf("RecordPaymentRefunded 2(b): dup=%v err=%v", dup, err)
		}

		gotOrd, err := st.GetOrderWithDetails(ctx, ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if gotOrd.Order.RefundedVND != 320000 || gotOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("2(b) order = (refunded=%d, pay=%q), want (320000, REFUNDED)", gotOrd.Order.RefundedVND, gotOrd.Order.PaymentStatus)
		}
		grp, _ := st.GetCheckoutGroupByID(ctx, grpID)
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("2(b) checkout_group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(ii-group) ReverseOrder2b_GroupLevelRefundAfterReturnAlreadyRefunded", func(t *testing.T) {
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-t38-2b-grp"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-t38", ShopID: "shop-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_PENDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-t38", ActorRole: "seller", Note: "Refund", Now: now,
		}); err != nil {
			t.Fatalf("PENDING->REFUNDING: %v", err)
		}
		withheld := int64(18000)
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-" + ordID[:8], BuyerID: "buyer-t38", ShopID: "shop-t38",
			Status: "REFUNDED", GoodsReceived: true, RefundDone: true, PromoReleased: true, RestockDone: true,
			RefundID: "rf-t38-2b-grp", RefundAmountVND: 320000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			BuyerFeeWithheldVND: &withheld, CreatedAt: now, UpdatedAt: now,
		})

		if dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID:   "ev-t38-2b-grp",
			EventType: events.SubjectPaymentRefunded,
			PaymentID: payID,
			OrderID:   grpID, // group-level refund carries checkout_group_id
			RefundID:  "rf-t38-2b-grp",
			AmountVND: 320000,
			Reason:    "Group return refund",
		}); err != nil || dup {
			t.Fatalf("RecordPaymentRefunded group-level: dup=%v err=%v", dup, err)
		}
		gotOrd, _ := st.GetOrderWithDetails(ctx, ordID)
		if gotOrd.Order.RefundedVND != 320000 || gotOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("2(b) group-level order = (refunded=%d, pay=%q), want (320000, REFUNDED)", gotOrd.Order.RefundedVND, gotOrd.Order.PaymentStatus)
		}
		grp, _ := st.GetCheckoutGroupByID(ctx, grpID)
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("2(b) group-level checkout_group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(iii) TruePartialReturn_StaysSucceeded", func(t *testing.T) {
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		itemAID := uuid.NewString()
		itemBID := uuid.NewString()
		payID := "pay-t38-part"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, []db.InsertOrderItemParams{
			{ID: itemAID, OrderID: ordID, SKUID: "sku-a", ProductID: "p-a", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000, WeightGrams: 200},
			{ID: itemBID, OrderID: ordID, SKUID: "sku-b", ProductID: "p-b", ProductName: "B", UnitPriceVND: 220000, EffectiveUnitPriceVND: 220000, Quantity: 1, LineTotalVND: 220000, WeightGrams: 200},
		})
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-t38", ShopID: "shop-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Trả 1 món", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 100000, ActorID: "buyer-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		itemsJSON, _ := json.Marshal([]map[string]any{{"order_item_id": itemAID, "sku_id": "sku-a", "quantity": 1}})
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-" + ordID[:8], BuyerID: "buyer-t38", ShopID: "shop-t38",
			Status: "RECEIVED", GoodsReceived: true, ItemsJSON: itemsJSON,
			RefundAmountVND: 100000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-t38", ActorRole: "seller", Note: "Confirm partial", Now: now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-t38-part", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-t38-part",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 82000, Reason: "Partial refund",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded partial: %v", err)
		}
		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Partial completed", Now: now,
			BuildPartialCompletedOutboxFn: func(o db.Order, _ int64) (db.InsertOutboxEventParams, error) {
				payload, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, OrderCode: o.OrderCode})
				return db.InsertOutboxEventParams{ID: uuid.NewString(), EventType: events.SubjectOrderCompleted, PayloadJSON: payload}, nil
			},
		})
		if err != nil {
			t.Fatalf("partial REFUNDING->REFUNDED: %v", err)
		}
		if resDone.Order.Order.Status != "COMPLETED" {
			t.Fatalf("partial order.status = %q, want COMPLETED", resDone.Order.Order.Status)
		}
		if resDone.Order.Order.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("partial order.payment_status = %q, want SUCCEEDED", resDone.Order.Order.PaymentStatus)
		}
		grp, _ := st.GetCheckoutGroupByID(ctx, grpID)
		if grp.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("partial checkout_group.payment_status = %q, want SUCCEEDED", grp.PaymentStatus)
		}
	})

	t.Run("(iv) ReturnStillRefunding_PendingTransfer_StaysSucceeded", func(t *testing.T) {
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-t38-iv"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-t38", ShopID: "shop-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-" + ordID[:8], BuyerID: "buyer-t38", ShopID: "shop-t38",
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-t38", ActorRole: "seller", Note: "Confirm", Now: now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		// Pending VietQR refund event (PendingOnly=true): must NOT mark REFUNDED.
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-t38-iv-pending", EventType: events.SubjectPaymentRefunded,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-t38-iv",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, PendingOnly: true,
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded pending: %v", err)
		}
		ordAgg, _ := st.GetOrderWithDetails(ctx, ordID)
		if ordAgg.Order.PaymentStatus != "SUCCEEDED" || ordAgg.Order.RefundedVND != 0 {
			t.Fatalf("REFUNDING pending order = (pay=%q, refunded=%d), want (SUCCEEDED, 0)", ordAgg.Order.PaymentStatus, ordAgg.Order.RefundedVND)
		}
		grp, _ := st.GetCheckoutGroupByID(ctx, grpID)
		if grp.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("REFUNDING pending group.payment_status = %q, want SUCCEEDED", grp.PaymentStatus)
		}
	})

	t.Run("(v) SellerBearer_KeepsExistingFullRefundPath", func(t *testing.T) {
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-t38-v"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-t38", ShopID: "shop-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Hàng lỗi", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-" + ordID[:8], BuyerID: "buyer-t38", ShopID: "shop-t38",
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "SELLER",
			CreatedAt: now, UpdatedAt: now,
		})
		resRef, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-t38", ActorRole: "seller", Note: "Seller bears fee", Now: now,
		})
		if err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if resRef.Return.Request.BuyerFeeWithheldVND != nil || resRef.Return.Request.RefundAmountVND != 338000 {
			t.Fatalf("SELLER REFUNDING = (withheld=%v, refund=%d), want (nil, 338000)", resRef.Return.Request.BuyerFeeWithheldVND, resRef.Return.Request.RefundAmountVND)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-t38-v", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-t38-v",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 338000, Reason: "Full refund",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded seller: %v", err)
		}
		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Done", Now: now,
		})
		if err != nil {
			t.Fatalf("REFUNDING->REFUNDED seller: %v", err)
		}
		if resDone.Order.Order.PaymentStatus != "REFUNDED" || resDone.Order.Order.RefundedVND != 338000 {
			t.Fatalf("SELLER final order = (pay=%q, refunded=%d), want (REFUNDED, 338000)", resDone.Order.Order.PaymentStatus, resDone.Order.Order.RefundedVND)
		}
		grp, _ := st.GetCheckoutGroupByID(ctx, grpID)
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("SELLER group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(vi) IdempotentReplay_NoExtraMutationOrTimeline", func(t *testing.T) {
		st := NewMemoryStore()
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-t38-vi"
		seedCompletedVietQR(t, st, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-t38", ShopID: "shop-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-" + ordID[:8], BuyerID: "buyer-t38", ShopID: "shop-t38",
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-t38", ActorRole: "seller", Note: "Confirm", Now: now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-t38-vi-1", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-t38-vi",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, Reason: "Return refund",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Done", Now: now,
		}); err != nil {
			t.Fatalf("REFUNDING->REFUNDED: %v", err)
		}

		beforeOrd, _ := st.GetOrderWithDetails(ctx, ordID)
		beforeRet, _ := st.GetReturnRequest(ctx, retID, "")
		beforeOutbox := len(st.OutboxEvents())
		if beforeOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("pre-replay order.payment_status = %q, want REFUNDED", beforeOrd.Order.PaymentStatus)
		}

		// Replay 1: duplicate payment.refund_settled event_id -> alreadyProcessed=true, zero mutations.
		dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-t38-vi-1", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-t38-vi",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, Reason: "Return refund",
		})
		if err != nil || !dup {
			t.Fatalf("duplicate RecordPaymentRefunded = (dup=%v, err=%v), want (true, nil)", dup, err)
		}

		// Replay 2: repeated TransitionReturnRequest(REFUNDING->REFUNDED) -> ErrInvalidReturnTransition, zero mutations.
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Done again", Now: now,
		}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			t.Fatalf("second REFUNDING->REFUNDED err = %v, want ErrInvalidReturnTransition", err)
		}

		afterOrd, _ := st.GetOrderWithDetails(ctx, ordID)
		afterRet, _ := st.GetReturnRequest(ctx, retID, "")
		if afterOrd.Order.PaymentStatus != "REFUNDED" || afterOrd.Order.RefundedVND != 320000 {
			t.Fatalf("post-replay order = (pay=%q, refunded=%d), want (REFUNDED, 320000)", afterOrd.Order.PaymentStatus, afterOrd.Order.RefundedVND)
		}
		if len(afterOrd.Timeline) != len(beforeOrd.Timeline) {
			t.Fatalf("post-replay timeline len = %d, want %d", len(afterOrd.Timeline), len(beforeOrd.Timeline))
		}
		if len(afterRet.Events) != len(beforeRet.Events) {
			t.Fatalf("post-replay return events len = %d, want %d", len(afterRet.Events), len(beforeRet.Events))
		}
		if len(st.OutboxEvents()) != beforeOutbox {
			t.Fatalf("post-replay outbox len = %d, want %d", len(st.OutboxEvents()), beforeOutbox)
		}
	})
}

// TestPostgres_T38_BuyerFeeRefundedStatus mirrors TestMemoryStore_T38_BuyerFeeRefundedStatus
// against a real PostgreSQL instance (auto-skips when TEST_ORDER_DB_URL is unset).
func TestPostgres_T38_BuyerFeeRefundedStatus(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)

	seedCompletedVietQR := func(
		t *testing.T,
		grpID, ordID, payID string,
		subtotalVND, shipVND int64,
		items []db.InsertOrderItemParams,
	) {
		t.Helper()
		totalVND := subtotalVND + shipVND
		if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
			ID:               grpID,
			BuyerID:          "buyer-pg-t38",
			IdempotencyKey:   "idem-pg-t38-" + grpID,
			RequestHash:      "hash-pg-t38-" + grpID,
			Status:           "IN_PROGRESS",
			PaymentMethod:    "VIETQR",
			TotalPayableVND:  totalVND,
			SalesChannel:     "STOREFRONT",
			StorefrontShopID: "shop-pg-t38",
		}); err != nil {
			t.Fatalf("CreateCheckoutGroup: %v", err)
		}
		if len(items) == 0 {
			items = []db.InsertOrderItemParams{{
				ID:                    uuid.NewString(),
				OrderID:               ordID,
				SKUID:                 "sku-pg-t38-1",
				ProductID:             "prod-pg-t38-1",
				ProductName:           "Áo thun",
				SKUName:               "M",
				UnitPriceVND:          subtotalVND,
				EffectiveUnitPriceVND: subtotalVND,
				Quantity:              1,
				LineTotalVND:          subtotalVND,
				WeightGrams:           300,
			}}
		}
		if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
			CheckoutGroupID: grpID,
			Now:             now,
			Orders: []NewOrderRecord{{
				Order: db.InsertOrderParams{
					ID:                  ordID,
					OrderCode:           "NM-PGT38-" + ordID[:8],
					CheckoutGroupID:     grpID,
					BuyerID:             "buyer-pg-t38",
					ShopID:              "shop-pg-t38",
					Status:              "DELIVERED",
					PaymentMethod:       "VIETQR",
					PaymentID:           payID,
					PaymentStatus:       "SUCCEEDED",
					SubtotalVND:         subtotalVND,
					ShippingFeeVND:      shipVND,
					TotalPayableVND:     totalVND,
					CarrierCode:         "ghn",
					ServiceCode:         "standard",
					ShippingAddressJSON: []byte(`{"recipient_name":"Test"}`),
					SalesChannel:        "STOREFRONT",
					StorefrontShopID:    "shop-pg-t38",
				},
				Items: items,
			}},
		}); err != nil {
			t.Fatalf("PersistCheckoutBatch: %v", err)
		}
		if err := st.CompleteCheckoutWithPayment(ctx, UpdateCheckoutPaymentParams{
			CheckoutGroupID: grpID,
			PaymentID:       payID,
			PaymentStatus:   "SUCCEEDED",
		}); err != nil {
			t.Fatalf("CompleteCheckoutWithPayment: %v", err)
		}
	}

	t.Run("(i) BuyerFeeFullReturn_OrderAlreadyReturned_MarksOrderAndGroupRefunded", func(t *testing.T) {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-pg-t38-i"
		seedCompletedVietQR(t, grpID, ordID, payID, 320000, 18000, nil)

		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-pg-t38", ShopID: "shop-pg-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-pg-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'RECEIVED', goods_received = TRUE, return_fee_vnd = 18000, return_fee_bearer = 'BUYER' WHERE id = $1`, retID); err != nil {
			t.Fatalf("seed RECEIVED return: %v", err)
		}

		resRef, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-pg-t38", ActorRole: "seller", Note: "Đã nhận hàng hoàn", Now: now,
		})
		if err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if resRef.Order.Order.Status != "RETURNED" || resRef.Order.Order.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("after REFUNDING: order=(%s,%s), want (RETURNED,SUCCEEDED)", resRef.Order.Order.Status, resRef.Order.Order.PaymentStatus)
		}
		if resRef.Return.Request.BuyerFeeWithheldVND == nil || *resRef.Return.Request.BuyerFeeWithheldVND != 18000 || resRef.Return.Request.RefundAmountVND != 320000 {
			t.Fatalf("after REFUNDING: rr=(withheld=%v, refund=%d), want (18000, 320000)", resRef.Return.Request.BuyerFeeWithheldVND, resRef.Return.Request.RefundAmountVND)
		}

		attempt := int32(0)
		if _, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
			ReturnRequestID: retID, ExpectedRefundAttempt: &attempt, PrimaryRefundID: "rf-pg-t38-i",
			Legs: []RefundLeg{{
				PaymentID: payID, OrderID: ordID, AmountVND: 320000,
				IdempotencyKey: "order-return-refund:" + ordID, RefundID: "rf-pg-t38-i", Status: "PENDING", Settled: false,
			}},
		}); err != nil {
			t.Fatalf("SaveReturnRefundLegs: %v", err)
		}
		if dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-t38-i-1", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-t38-i",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, Reason: "Order return refund",
		}); err != nil || dup {
			t.Fatalf("RecordPaymentRefunded: dup=%v err=%v", dup, err)
		}

		midOrd, err := st.GetOrderWithDetails(ctx, ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails mid: %v", err)
		}
		if midOrd.Order.PaymentStatus != "SUCCEEDED" || midOrd.Order.RefundedVND != 320000 {
			t.Fatalf("mid-REFUNDING order = (pay=%q, refunded=%d), want (SUCCEEDED, 320000)", midOrd.Order.PaymentStatus, midOrd.Order.RefundedVND)
		}
		tlBeforeDone := len(midOrd.Timeline)

		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Return refund completed", Now: now,
		})
		if err != nil {
			t.Fatalf("REFUNDING->REFUNDED: %v", err)
		}
		if resDone.Order.Order.Status != "RETURNED" || resDone.Order.Order.RefundedVND != 320000 || resDone.Order.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("final order = (status=%q, refunded=%d, pay=%q), want (RETURNED, 320000, REFUNDED)",
				resDone.Order.Order.Status, resDone.Order.Order.RefundedVND, resDone.Order.Order.PaymentStatus)
		}
		if len(resDone.Order.Timeline) != tlBeforeDone {
			t.Fatalf("expected no extra order timeline event on REFUNDING->REFUNDED, got %d (before=%d)", len(resDone.Order.Timeline), tlBeforeDone)
		}
		grp, err := st.GetCheckoutGroupByID(ctx, grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("checkout_group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(i-same-tx) BuyerFeeReturn_TransitionsReturnRequestedToReturnedInSameTx", func(t *testing.T) {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		itemAID := uuid.NewString()
		itemBID := uuid.NewString()
		payID := "pay-pg-t38-sametx"
		seedCompletedVietQR(t, grpID, ordID, payID, 320000, 18000, []db.InsertOrderItemParams{
			{ID: itemAID, OrderID: ordID, SKUID: "sku-pg-a", ProductID: "p-a", ProductName: "A", UnitPriceVND: 220000, EffectiveUnitPriceVND: 220000, Quantity: 1, LineTotalVND: 220000, WeightGrams: 200},
			{ID: itemBID, OrderID: ordID, SKUID: "sku-pg-b", ProductID: "p-b", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000, WeightGrams: 200},
		})
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-pg-t38", ShopID: "shop-pg-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Trả 1 món", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 220000, ActorID: "buyer-pg-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		itemsJSON, _ := json.Marshal([]map[string]any{{"order_item_id": itemAID, "sku_id": "sku-pg-a", "quantity": 1}})
		if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'RECEIVED', goods_received = TRUE, items_json = $2::jsonb, return_fee_vnd = 18000, return_fee_bearer = 'BUYER', refund_amount_vnd = 220000 WHERE id = $1`, retID, itemsJSON); err != nil {
			t.Fatalf("seed partial RECEIVED return: %v", err)
		}
		resRef, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-pg-t38", ActorRole: "seller", Note: "Confirm received", Now: now,
		})
		if err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if resRef.Order.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("partial REFUNDING order.status = %q, want RETURN_REQUESTED", resRef.Order.Order.Status)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-sametx-manual", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-manual-118k", AmountVND: 118000, Reason: "manual",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded manual: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-sametx-ret", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-ret-202k",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 202000, Reason: "return",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded return: %v", err)
		}
		if _, err := st.UpdateReturnSideEffectProgress(ctx, retID, true, true, true, nil); err != nil {
			t.Fatalf("UpdateReturnSideEffectProgress: %v", err)
		}
		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus:                     orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			RequirePromoReleasedOnFullReturn: true,
			ActorID:                          "order-service", ActorRole: "system", Note: "Completed", Now: now,
		})
		if err != nil {
			t.Fatalf("REFUNDING->REFUNDED same-tx: %v", err)
		}
		if resDone.Order.Order.Status != "RETURNED" || resDone.Order.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("same-tx order = (status=%q, pay=%q), want (RETURNED, REFUNDED)", resDone.Order.Order.Status, resDone.Order.Order.PaymentStatus)
		}
		grp, err := st.GetCheckoutGroupByID(ctx, grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("same-tx checkout_group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(ii) ReverseOrder2b_PaymentRefundedArrivesAfterReturnAlreadyRefunded", func(t *testing.T) {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-pg-t38-2b"
		seedCompletedVietQR(t, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-pg-t38", ShopID: "shop-pg-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-pg-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_PENDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-pg-t38", ActorRole: "seller", Note: "Refund", Now: now,
		}); err != nil {
			t.Fatalf("PENDING->REFUNDING: %v", err)
		}
		legsJSON, _ := MarshalRefundLegs([]RefundLeg{{
			PaymentID: payID, OrderID: ordID, AmountVND: 320000,
			IdempotencyKey: "order-return-refund:" + ordID, RefundID: "rf-pg-t38-2b", Status: "DONE", Settled: true,
		}})
		if _, err := pool.Exec(ctx, `
			UPDATE return_requests
			SET status = 'REFUNDED', goods_received = TRUE, refund_done = TRUE, promo_released = TRUE, restock_done = TRUE,
				refund_id = 'rf-pg-t38-2b', refund_amount_vnd = 320000, return_fee_vnd = 18000, return_fee_bearer = 'BUYER',
				buyer_fee_withheld_vnd = 18000, refund_legs_json = $2::jsonb
			WHERE id = $1`, retID, legsJSON); err != nil {
			t.Fatalf("seed REFUNDED return: %v", err)
		}

		if dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-t38-2b-1", EventType: events.SubjectPaymentRefunded,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-t38-2b",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, Reason: "Order return refund",
		}); err != nil || dup {
			t.Fatalf("RecordPaymentRefunded 2(b): dup=%v err=%v", dup, err)
		}
		gotOrd, err := st.GetOrderWithDetails(ctx, ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if gotOrd.Order.RefundedVND != 320000 || gotOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("2(b) order = (refunded=%d, pay=%q), want (320000, REFUNDED)", gotOrd.Order.RefundedVND, gotOrd.Order.PaymentStatus)
		}
		grp, err := st.GetCheckoutGroupByID(ctx, grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("2(b) checkout_group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(iii) TruePartialReturn_StaysSucceeded", func(t *testing.T) {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		itemAID := uuid.NewString()
		itemBID := uuid.NewString()
		payID := "pay-pg-t38-part"
		seedCompletedVietQR(t, grpID, ordID, payID, 320000, 18000, []db.InsertOrderItemParams{
			{ID: itemAID, OrderID: ordID, SKUID: "sku-pg-pa", ProductID: "p-a", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000, WeightGrams: 200},
			{ID: itemBID, OrderID: ordID, SKUID: "sku-pg-pb", ProductID: "p-b", ProductName: "B", UnitPriceVND: 220000, EffectiveUnitPriceVND: 220000, Quantity: 1, LineTotalVND: 220000, WeightGrams: 200},
		})
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-pg-t38", ShopID: "shop-pg-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Trả 1 món", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 100000, ActorID: "buyer-pg-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		itemsJSON, _ := json.Marshal([]map[string]any{{"order_item_id": itemAID, "sku_id": "sku-pg-pa", "quantity": 1}})
		if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'RECEIVED', goods_received = TRUE, items_json = $2::jsonb, return_fee_vnd = 18000, return_fee_bearer = 'BUYER', refund_amount_vnd = 100000 WHERE id = $1`, retID, itemsJSON); err != nil {
			t.Fatalf("seed partial RECEIVED: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-pg-t38", ActorRole: "seller", Note: "Confirm partial", Now: now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-t38-part", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-t38-part",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 82000, Reason: "Partial refund",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded partial: %v", err)
		}
		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Partial completed", Now: now,
			BuildPartialCompletedOutboxFn: func(o db.Order, _ int64) (db.InsertOutboxEventParams, error) {
				payload, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, OrderCode: o.OrderCode})
				return db.InsertOutboxEventParams{ID: uuid.NewString(), EventType: events.SubjectOrderCompleted, PayloadJSON: payload}, nil
			},
		})
		if err != nil {
			t.Fatalf("partial REFUNDING->REFUNDED: %v", err)
		}
		if resDone.Order.Order.Status != "COMPLETED" || resDone.Order.Order.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("partial order = (status=%q, pay=%q), want (COMPLETED, SUCCEEDED)", resDone.Order.Order.Status, resDone.Order.Order.PaymentStatus)
		}
		grp, err := st.GetCheckoutGroupByID(ctx, grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("partial checkout_group.payment_status = %q, want SUCCEEDED", grp.PaymentStatus)
		}
	})

	t.Run("(iv) ReturnStillRefunding_PendingTransfer_StaysSucceeded", func(t *testing.T) {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-pg-t38-iv"
		seedCompletedVietQR(t, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-pg-t38", ShopID: "shop-pg-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-pg-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'RECEIVED', goods_received = TRUE, return_fee_vnd = 18000, return_fee_bearer = 'BUYER' WHERE id = $1`, retID); err != nil {
			t.Fatalf("seed RECEIVED: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-pg-t38", ActorRole: "seller", Note: "Confirm", Now: now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-t38-iv-pending", EventType: events.SubjectPaymentRefunded,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-t38-iv",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, PendingOnly: true,
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded pending: %v", err)
		}
		ordAgg, err := st.GetOrderWithDetails(ctx, ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if ordAgg.Order.PaymentStatus != "SUCCEEDED" || ordAgg.Order.RefundedVND != 0 {
			t.Fatalf("REFUNDING pending order = (pay=%q, refunded=%d), want (SUCCEEDED, 0)", ordAgg.Order.PaymentStatus, ordAgg.Order.RefundedVND)
		}
		grp, err := st.GetCheckoutGroupByID(ctx, grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("REFUNDING pending group.payment_status = %q, want SUCCEEDED", grp.PaymentStatus)
		}
	})

	t.Run("(v) SellerBearer_KeepsExistingFullRefundPath", func(t *testing.T) {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-pg-t38-v"
		seedCompletedVietQR(t, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-pg-t38", ShopID: "shop-pg-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Hàng lỗi", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-pg-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'RECEIVED', goods_received = TRUE, return_fee_vnd = 18000, return_fee_bearer = 'SELLER' WHERE id = $1`, retID); err != nil {
			t.Fatalf("seed RECEIVED seller: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-pg-t38", ActorRole: "seller", Note: "Seller bears fee", Now: now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-t38-v", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-t38-v",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 338000, Reason: "Full refund",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded seller: %v", err)
		}
		resDone, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Done", Now: now,
		})
		if err != nil {
			t.Fatalf("REFUNDING->REFUNDED seller: %v", err)
		}
		if resDone.Order.Order.PaymentStatus != "REFUNDED" || resDone.Order.Order.RefundedVND != 338000 {
			t.Fatalf("SELLER final order = (pay=%q, refunded=%d), want (REFUNDED, 338000)", resDone.Order.Order.PaymentStatus, resDone.Order.Order.RefundedVND)
		}
		grp, err := st.GetCheckoutGroupByID(ctx, grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID: %v", err)
		}
		if grp.PaymentStatus != "REFUNDED" {
			t.Fatalf("SELLER group.payment_status = %q, want REFUNDED", grp.PaymentStatus)
		}
	})

	t.Run("(vi) IdempotentReplay_NoExtraMutationOrTimeline", func(t *testing.T) {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		payID := "pay-pg-t38-vi"
		seedCompletedVietQR(t, grpID, ordID, payID, 320000, 18000, nil)
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID: ordID, BuyerID: "buyer-pg-t38", ShopID: "shop-pg-t38", ReturnRequestID: retID,
			ReturnType: "REFUND", Reason: "Đổi ý", EvidenceURLsJSON: []byte("[]"), EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND: 338000, ActorID: "buyer-pg-t38", ActorRole: "buyer", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested: %v", err)
		}
		if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'RECEIVED', goods_received = TRUE, return_fee_vnd = 18000, return_fee_bearer = 'BUYER' WHERE id = $1`, retID); err != nil {
			t.Fatalf("seed RECEIVED: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:      "seller-pg-t38", ActorRole: "seller", Note: "Confirm", Now: now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}
		if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-t38-vi-1", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-t38-vi",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, Reason: "Return refund",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Done", Now: now,
		}); err != nil {
			t.Fatalf("REFUNDING->REFUNDED: %v", err)
		}

		beforeOrd, err := st.GetOrderWithDetails(ctx, ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails before: %v", err)
		}
		beforeRet, err := st.GetReturnRequest(ctx, retID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest before: %v", err)
		}
		if beforeOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("pre-replay order.payment_status = %q, want REFUNDED", beforeOrd.Order.PaymentStatus)
		}

		dup, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
			EventID: "ev-pg-t38-vi-1", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: payID, OrderID: ordID, RefundID: "rf-pg-t38-vi",
			IdempotencyKey: "order-return-refund:" + ordID, AmountVND: 320000, Reason: "Return refund",
		})
		if err != nil || !dup {
			t.Fatalf("duplicate RecordPaymentRefunded = (dup=%v, err=%v), want (true, nil)", dup, err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID, ExpectedStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus: orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:      "order-service", ActorRole: "system", Note: "Done again", Now: now,
		}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			t.Fatalf("second REFUNDING->REFUNDED err = %v, want ErrInvalidReturnTransition", err)
		}

		afterOrd, err := st.GetOrderWithDetails(ctx, ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails after: %v", err)
		}
		afterRet, err := st.GetReturnRequest(ctx, retID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest after: %v", err)
		}
		if afterOrd.Order.PaymentStatus != "REFUNDED" || afterOrd.Order.RefundedVND != 320000 {
			t.Fatalf("post-replay order = (pay=%q, refunded=%d), want (REFUNDED, 320000)", afterOrd.Order.PaymentStatus, afterOrd.Order.RefundedVND)
		}
		if len(afterOrd.Timeline) != len(beforeOrd.Timeline) {
			t.Fatalf("post-replay timeline len = %d, want %d", len(afterOrd.Timeline), len(beforeOrd.Timeline))
		}
		if len(afterRet.Events) != len(beforeRet.Events) {
			t.Fatalf("post-replay return events len = %d, want %d", len(afterRet.Events), len(beforeRet.Events))
		}
	})
}
