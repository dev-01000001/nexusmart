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

// TestPostgresR2Money_SHIP08_BuyerReturnFeeDeductionFullAndPartial verifies PostgresStore
// return transitions deduct return_fee_vnd when return_fee_bearer=BUYER for both full
// and partial returns without double deduction. Auto-skips when TEST_ORDER_DB_URL is unset.
func TestPostgresR2Money_SHIP08_BuyerReturnFeeDeductionFullAndPartial(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 11, 14, 0, 0, 0, time.UTC)

	addrBytes, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Tran Van B",
		RecipientPhone: "0912345678",
		ProvinceCode:   "79",
		ProvinceName:   "TP. Ho Chi Minh",
		WardCode:       "26734",
		WardName:       "Ben Nghe",
		StreetAddress:  "12 Le Loi",
	})

	// 1. Full return: SELLER initially, admin resolves REFUND with ReturnFeeBearer=BUYER ->
	//    persists return_fee_bearer='BUYER' and refund_amount_vnd = 230000 - 25000 = 205000.
	grp1 := uuid.NewString()
	ord1 := uuid.NewString()
	ret1 := uuid.NewString()
	if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID:               grp1,
		BuyerID:          "buyer-r2-1",
		IdempotencyKey:   "idem-r2-full",
		RequestHash:      "hash-r2-full",
		Status:           "IN_PROGRESS",
		PaymentMethod:    "VIETQR",
		TotalPayableVND:  230000,
		SalesChannel:     "STOREFRONT",
		StorefrontShopID: "shop-r2-1",
	}); err != nil {
		t.Fatalf("CreateCheckoutGroup full: %v", err)
	}
	if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
		CheckoutGroupID: grp1,
		Now:             now,
		Orders: []NewOrderRecord{{
			Order: db.InsertOrderParams{
				ID:                  ord1,
				OrderCode:           "NM-R2-FULL01",
				CheckoutGroupID:     grp1,
				BuyerID:             "buyer-r2-1",
				ShopID:              "shop-r2-1",
				Status:              "DELIVERED",
				PaymentMethod:       "VIETQR",
				PaymentID:           "pay-r2-full",
				PaymentStatus:       "SUCCEEDED",
				SubtotalVND:         200000,
				ShippingFeeVND:      30000,
				CommissionVND:       10000,
				TotalPayableVND:     230000,
				CarrierCode:         "ghn",
				ServiceCode:         "standard",
				ShippingAddressJSON: addrBytes,
				SalesChannel:        "STOREFRONT",
				StorefrontShopID:    "shop-r2-1",
			},
			Items: []db.InsertOrderItemParams{{
				ID:                    uuid.NewString(),
				OrderID:               ord1,
				SKUID:                 "sku-r2-1",
				ProductID:             "prod-r2-1",
				ProductName:           "Item 1",
				SKUName:               "M",
				UnitPriceVND:          200000,
				EffectiveUnitPriceVND: 200000,
				Quantity:              1,
				LineTotalVND:          200000,
				WeightGrams:           300,
			}},
		}},
	}); err != nil {
		t.Fatalf("PersistCheckoutBatch full: %v", err)
	}
	if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
		OrderID:          ord1,
		BuyerID:          "buyer-r2-1",
		ShopID:           "shop-r2-1",
		ReturnRequestID:  ret1,
		ReturnType:       "REFUND",
		Reason:           "Đổi ý",
		EvidenceURLsJSON: []byte("[]"),
		EvidenceKeysJSON: []byte("[]"),
		RefundAmountVND:  230000,
		ActorID:          "buyer-r2-1",
		ActorRole:        "buyer",
	}); err != nil {
		t.Fatalf("TransitionOrderReturnRequested full: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'ESCALATED', goods_received = true, return_fee_vnd = 25000, return_fee_bearer = 'SELLER' WHERE id = $1`, ret1); err != nil {
		t.Fatalf("seed ESCALATED return: %v", err)
	}

	buyerBearer := "BUYER"
	res1, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: ret1,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		ReturnFeeBearer: &buyerBearer,
		ActorID:         "admin-r2",
		ActorRole:       "admin",
		Note:            "Admin resolves buyer pays return shipping",
		Now:             now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest full ESCALATED->REFUNDING: %v", err)
	}
	if res1.Return.Request.ReturnFeeBearer != "BUYER" || res1.Return.Request.RefundAmountVND != 205000 {
		t.Fatalf("full return REFUNDING = (bearer=%q, refund=%d), want (BUYER, 205000)",
			res1.Return.Request.ReturnFeeBearer, res1.Return.Request.RefundAmountVND)
	}
	res1Done, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: ret1,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		ActorID:         "order-service",
		ActorRole:       "system",
		Note:            "Refunded",
		Now:             now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest full REFUNDING->REFUNDED: %v", err)
	}
	if res1Done.Order.Order.Status != "RETURNED" || res1Done.Return.Request.RefundAmountVND != 205000 {
		t.Fatalf("full return REFUNDED = (orderStatus=%q, refund=%d), want (RETURNED, 205000)",
			res1Done.Order.Order.Status, res1Done.Return.Request.RefundAmountVND)
	}

	// 2. Partial return with BUYER bearer: SKU-A (100k) returned, SKU-B (200k) kept, fee=25k.
	//    REFUNDING persists net 75k; ResolveRefundingPartialTarget stays 75k (no double deduct);
	//    REFUNDED transitions order to COMPLETED and emits order.completed.
	grp2 := uuid.NewString()
	ord2 := uuid.NewString()
	ret2 := uuid.NewString()
	itemAID := uuid.NewString()
	itemBID := uuid.NewString()
	if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID:               grp2,
		BuyerID:          "buyer-r2-1",
		IdempotencyKey:   "idem-r2-part",
		RequestHash:      "hash-r2-part",
		Status:           "IN_PROGRESS",
		PaymentMethod:    "VIETQR",
		TotalPayableVND:  300000,
		SalesChannel:     "STOREFRONT",
		StorefrontShopID: "shop-r2-1",
	}); err != nil {
		t.Fatalf("CreateCheckoutGroup partial: %v", err)
	}
	if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
		CheckoutGroupID: grp2,
		Now:             now,
		Orders: []NewOrderRecord{{
			Order: db.InsertOrderParams{
				ID:                  ord2,
				OrderCode:           "NM-R2-PART01",
				CheckoutGroupID:     grp2,
				BuyerID:             "buyer-r2-1",
				ShopID:              "shop-r2-1",
				Status:              "DELIVERED",
				PaymentMethod:       "VIETQR",
				PaymentID:           "pay-r2-part",
				PaymentStatus:       "SUCCEEDED",
				SubtotalVND:         300000,
				ShippingFeeVND:      0,
				CommissionVND:       15000,
				TotalPayableVND:     300000,
				CarrierCode:         "ghn",
				ServiceCode:         "standard",
				ShippingAddressJSON: addrBytes,
				SalesChannel:        "STOREFRONT",
				StorefrontShopID:    "shop-r2-1",
			},
			Items: []db.InsertOrderItemParams{
				{
					ID: itemAID, OrderID: ord2, SKUID: "sku-r2-a", ProductID: "prod-a", ProductName: "A",
					UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000, WeightGrams: 200,
				},
				{
					ID: itemBID, OrderID: ord2, SKUID: "sku-r2-b", ProductID: "prod-b", ProductName: "B",
					UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000, WeightGrams: 300,
				},
			},
		}},
	}); err != nil {
		t.Fatalf("PersistCheckoutBatch partial: %v", err)
	}
	if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
		OrderID:          ord2,
		BuyerID:          "buyer-r2-1",
		ShopID:           "shop-r2-1",
		ReturnRequestID:  ret2,
		ReturnType:       "REFUND",
		Reason:           "Trả 1 món",
		EvidenceURLsJSON: []byte("[]"),
		EvidenceKeysJSON: []byte("[]"),
		RefundAmountVND:  100000,
		ActorID:          "buyer-r2-1",
		ActorRole:        "buyer",
	}); err != nil {
		t.Fatalf("TransitionOrderReturnRequested partial: %v", err)
	}
	itemsJSON, _ := json.Marshal([]map[string]any{{"order_item_id": itemAID, "sku_id": "sku-r2-a", "quantity": 1}})
	if _, err := pool.Exec(ctx, `UPDATE return_requests SET status = 'RECEIVED', goods_received = true, items_json = $2::jsonb, return_fee_vnd = 25000, return_fee_bearer = 'BUYER', refund_amount_vnd = 100000 WHERE id = $1`, ret2, itemsJSON); err != nil {
		t.Fatalf("seed partial RECEIVED return: %v", err)
	}

	res2, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: ret2,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		ActorID:         "seller-r2",
		ActorRole:       "seller",
		Note:            "Confirm received",
		Now:             now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest partial RECEIVED->REFUNDING: %v", err)
	}
	if res2.Return.Request.RefundAmountVND != 75000 {
		t.Fatalf("partial REFUNDING refund_amount_vnd = %d, want 75000", res2.Return.Request.RefundAmountVND)
	}
	if got := ResolveRefundingPartialTarget(res2.Order.Order, res2.Return.Request); got != 75000 {
		t.Fatalf("ResolveRefundingPartialTarget = %d, want 75000 (must not double-deduct)", got)
	}
	if _, err := st.UpdateReturnSideEffectProgress(ctx, ret2, true, false, true, nil); err != nil {
		t.Fatalf("UpdateReturnSideEffectProgress: %v", err)
	}

	var completedEffective int64
	res2Done, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: ret2,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		ActorID:         "order-service",
		ActorRole:       "system",
		Note:            "Partial return completed",
		Now:             now,
		BuildPartialCompletedOutboxFn: func(o db.Order, effectiveRefundedVND int64) (db.InsertOutboxEventParams, error) {
			completedEffective = effectiveRefundedVND
			payload, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, OrderCode: o.OrderCode})
			return db.InsertOutboxEventParams{
				ID:          uuid.NewString(),
				EventType:   events.SubjectOrderCompleted,
				PayloadJSON: payload,
			}, nil
		},
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest partial REFUNDING->REFUNDED: %v", err)
	}
	if res2Done.Order.Order.Status != "COMPLETED" {
		t.Fatalf("partial REFUNDED order status = %q, want COMPLETED", res2Done.Order.Order.Status)
	}
	if completedEffective != 100000 {
		t.Fatalf("effectiveRefundedVND passed to order.completed = %d, want 100000 (75k refund + 25k buyer fee)", completedEffective)
	}
}

// TestPostgresR7_SHIP08_ClearReturnFeeOnPrePickupCancel verifies that cancelling a return shipment
// before pickup clears return_fee_vnd to 0 atomically in Postgres so FindReturnsPendingFeeRecord
// skips it, while non-cancelled closes preserve return_fee_vnd. Auto-skips when TEST_ORDER_DB_URL is unset.
func TestPostgresR7_SHIP08_ClearReturnFeeOnPrePickupCancel(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 11, 15, 0, 0, 0, time.UTC)

	addrBytes, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Le Van C",
		RecipientPhone: "0912345679",
		ProvinceCode:   "79",
		ProvinceName:   "TP. Ho Chi Minh",
		WardCode:       "26734",
		WardName:       "Ben Nghe",
		StreetAddress:  "99 Nguyen Hue",
	})

	seedReturn := func(suffix, statusStr, bearer string, feeVND int64, tracking string) string {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
			ID:               grpID,
			BuyerID:          "buyer-r7-" + suffix,
			IdempotencyKey:   "idem-r7-" + suffix,
			RequestHash:      "hash-r7-" + suffix,
			Status:           "IN_PROGRESS",
			PaymentMethod:    "VIETQR",
			TotalPayableVND:  200000,
			SalesChannel:     "STOREFRONT",
			StorefrontShopID: "shop-r7-1",
		}); err != nil {
			t.Fatalf("CreateCheckoutGroup %s: %v", suffix, err)
		}
		if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
			CheckoutGroupID: grpID,
			Now:             now,
			Orders: []NewOrderRecord{{
				Order: db.InsertOrderParams{
					ID:                  ordID,
					OrderCode:           "NM-R7-" + suffix,
					CheckoutGroupID:     grpID,
					BuyerID:             "buyer-r7-" + suffix,
					ShopID:              "shop-r7-1",
					Status:              "DELIVERED",
					PaymentMethod:       "VIETQR",
					PaymentID:           "pay-r7-" + suffix,
					PaymentStatus:       "SUCCEEDED",
					SubtotalVND:         200000,
					ShippingFeeVND:      0,
					CommissionVND:       10000,
					TotalPayableVND:     200000,
					CarrierCode:         "ghn",
					ServiceCode:         "standard",
					ShippingAddressJSON: addrBytes,
					SalesChannel:        "STOREFRONT",
					StorefrontShopID:    "shop-r7-1",
				},
				Items: []db.InsertOrderItemParams{{
					ID:                    uuid.NewString(),
					OrderID:               ordID,
					SKUID:                 "sku-r7-" + suffix,
					ProductID:             "prod-r7-1",
					ProductName:           "Item R7",
					SKUName:               "L",
					UnitPriceVND:          200000,
					EffectiveUnitPriceVND: 200000,
					Quantity:              1,
					LineTotalVND:          200000,
					WeightGrams:           300,
				}},
			}},
		}); err != nil {
			t.Fatalf("PersistCheckoutBatch %s: %v", suffix, err)
		}
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID:          ordID,
			BuyerID:          "buyer-r7-" + suffix,
			ShopID:           "shop-r7-1",
			ReturnRequestID:  retID,
			ReturnType:       "REFUND",
			Reason:           "Không vừa",
			EvidenceURLsJSON: []byte("[]"),
			EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND:  200000,
			ActorID:          "buyer-r7-" + suffix,
			ActorRole:        "buyer",
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested %s: %v", suffix, err)
		}
		if _, err := pool.Exec(ctx, `
			UPDATE return_requests
			SET status = $2,
			    return_tracking_code = $3,
			    return_fee_vnd = $4,
			    return_fee_bearer = $5,
			    deadline_at = $6
			WHERE id = $1
		`, retID, statusStr, tracking, feeVND, bearer, now.Add(-time.Hour)); err != nil {
			t.Fatalf("seed return_requests %s: %v", suffix, err)
		}
		return retID
	}

	buildCompleted := func(o db.Order) (db.InsertOutboxEventParams, error) {
		payload, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, OrderCode: o.OrderCode})
		return db.InsertOutboxEventParams{
			ID:          uuid.NewString(),
			EventType:   events.SubjectOrderCompleted,
			PayloadJSON: payload,
		}, nil
	}

	// 1. Pre-pickup cancel via TransitionReturnRequest (AWAITING_SHIPMENT -> CLOSED, ClearReturnFee: true)
	//    sets return_fee_vnd = 0 atomically and excludes it from FindReturnsPendingFeeRecord.
	retCancelled := seedReturn("CAN1", "AWAITING_SHIPMENT", "SELLER", 25000, "TRK-R7-CAN-1")
	resCan, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID:        retCancelled,
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT,
		TargetStatus:           orderv1.ReturnStatus_RETURN_STATUS_CLOSED,
		RequireDeadlineExpired: true,
		RequireHasTracking:     true,
		ClearReturnFee:         true,
		ActorID:                "order-return-watchdog",
		ActorRole:              "system",
		Note:                   "Closed automatically: buyer did not ship return within deadline",
		UpdateDeadline:         true,
		DeadlineAt:             nil,
		BuildCompletedOutboxFn: buildCompleted,
		Now:                    now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest(ClearReturnFee=true): %v", err)
	}
	if resCan.Return.Request.Status != "CLOSED" || resCan.Return.Request.ReturnFeeVND != 0 {
		t.Fatalf("cancelled return = (status=%q, fee=%d), want (CLOSED, 0)",
			resCan.Return.Request.Status, resCan.Return.Request.ReturnFeeVND)
	}
	reloadedCan, err := st.GetReturnRequest(ctx, retCancelled, "")
	if err != nil {
		t.Fatalf("GetReturnRequest(cancelled): %v", err)
	}
	if reloadedCan.Request.ReturnFeeVND != 0 {
		t.Fatalf("persisted return_fee_vnd = %d, want 0", reloadedCan.Request.ReturnFeeVND)
	}

	// 2. Control: CLOSED without ClearReturnFee (e.g. shipment already delivered/disputed) preserves return_fee_vnd
	//    and remains discoverable by FindReturnsPendingFeeRecord.
	retKept := seedReturn("KEPT1", "ESCALATED", "BUYER", 25000, "TRK-R7-KEPT-1")
	resKept, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID:        retKept,
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		TargetStatus:           orderv1.ReturnStatus_RETURN_STATUS_CLOSED,
		ClearReturnFee:         false,
		ActorID:                "admin-r7",
		ActorRole:              "admin",
		Note:                   "Admin rejected dispute after delivery",
		BuildCompletedOutboxFn: buildCompleted,
		Now:                    now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnRequest(ClearReturnFee=false): %v", err)
	}
	if resKept.Return.Request.ReturnFeeVND != 25000 {
		t.Fatalf("control return_fee_vnd = %d, want 25000", resKept.Return.Request.ReturnFeeVND)
	}

	pendingIDs, err := st.FindReturnsPendingFeeRecord(ctx, 50)
	if err != nil {
		t.Fatalf("FindReturnsPendingFeeRecord: %v", err)
	}
	var foundCancelled, foundKept bool
	for _, id := range pendingIDs {
		if id == retCancelled {
			foundCancelled = true
		}
		if id == retKept {
			foundKept = true
		}
	}
	if foundCancelled {
		t.Fatalf("FindReturnsPendingFeeRecord must NOT return pre-pickup cancelled return %s (got %v)", retCancelled, pendingIDs)
	}
	if !foundKept {
		t.Fatalf("FindReturnsPendingFeeRecord must return non-cancelled CLOSED return %s (got %v)", retKept, pendingIDs)
	}

	// 3. Carrier webhook "cancelled" while still in AWAITING_SHIPMENT also zeroes return_fee_vnd atomically.
	retCarrierCan := seedReturn("CARCAN1", "AWAITING_SHIPMENT", "SELLER", 25000, "TRK-R7-CAR-1")
	outCarrier, err := st.ApplyReturnShipmentUpdate(ctx, ReturnShipmentUpdateParams{
		EventID:         "ev-r7-pg-carrier-cancel",
		EventType:       events.SubjectShipmentUpdated,
		OrderID:         "",
		ReturnRequestID: retCarrierCan,
		ShipmentStatus:  "cancelled",
		RawStatus:       "cancel",
		TrackingCode:    "TRK-R7-CAR-1",
		Description:     "Carrier cancelled before pickup",
		Now:             now,
	})
	if err != nil || !outCarrier.Transitioned {
		t.Fatalf("ApplyReturnShipmentUpdate(cancelled): out=%+v err=%v", outCarrier, err)
	}
	if outCarrier.Return.Request.Status != "ESCALATED" || outCarrier.Return.Request.ReturnFeeVND != 0 {
		t.Fatalf("carrier-cancelled return = (status=%q, fee=%d), want (ESCALATED, 0)",
			outCarrier.Return.Request.Status, outCarrier.Return.Request.ReturnFeeVND)
	}
}

// TestPostgresT35_REF03_FindReturnsPendingFeeRecord_RefundingBuyer verifies on real Postgres that
// FindReturnsPendingFeeRecord includes REFUNDING + BUYER rows whose refund legs are all created and
// not PENDING_APPROVAL/REJECTED (plus legacy pre-0028 single-payment rows), while excluding
// SELLER-borne REFUNDING rows, uncreated legs, PENDING_APPROVAL rows, already-recorded rows, and
// preserving REFUNDED rows. Also verifies REFUNDING -> ESCALATED is rejected once return_fee_recorded=TRUE.
func TestPostgresT35_REF03_FindReturnsPendingFeeRecord_RefundingBuyer(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 13, 15, 0, 0, 0, time.UTC)

	addrBytes, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Nguyen Van A",
		RecipientPhone: "0901234567",
		ProvinceCode:   "79",
		ProvinceName:   "TP. Ho Chi Minh",
		WardCode:       "26734",
		WardName:       "Ben Nghe",
		StreetAddress:  "10 Le Loi",
	})

	type seedSpec struct {
		suffix         string
		status         string
		bearer         string
		feeVND         int64
		feeRecorded    bool
		approvalStatus string
		refundID       string
		refundDone     bool
		legsJSON       string
	}
	seed := func(sp seedSpec) string {
		grpID := uuid.NewString()
		ordID := uuid.NewString()
		retID := uuid.NewString()
		if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
			ID:               grpID,
			BuyerID:          "buyer-ref03-" + sp.suffix,
			IdempotencyKey:   "idem-ref03-" + sp.suffix,
			RequestHash:      "hash-ref03-" + sp.suffix,
			Status:           "IN_PROGRESS",
			PaymentMethod:    "VIETQR",
			TotalPayableVND:  100000,
			SalesChannel:     "STOREFRONT",
			StorefrontShopID: "shop-ref03",
		}); err != nil {
			t.Fatalf("CreateCheckoutGroup %s: %v", sp.suffix, err)
		}
		if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
			CheckoutGroupID: grpID,
			Now:             now,
			Orders: []NewOrderRecord{{
				Order: db.InsertOrderParams{
					ID:                  ordID,
					OrderCode:           "NM-REF03-" + sp.suffix,
					CheckoutGroupID:     grpID,
					BuyerID:             "buyer-ref03-" + sp.suffix,
					ShopID:              "shop-ref03",
					Status:              "DELIVERED",
					PaymentMethod:       "VIETQR",
					PaymentID:           "pay-ref03-" + sp.suffix,
					PaymentStatus:       "SUCCEEDED",
					SubtotalVND:         100000,
					ShippingFeeVND:      0,
					CommissionVND:       5000,
					TotalPayableVND:     100000,
					CarrierCode:         "ghn",
					ServiceCode:         "standard",
					ShippingAddressJSON: addrBytes,
					SalesChannel:        "STOREFRONT",
					StorefrontShopID:    "shop-ref03",
				},
				Items: []db.InsertOrderItemParams{{
					ID:                    uuid.NewString(),
					OrderID:               ordID,
					SKUID:                 "sku-ref03-" + sp.suffix,
					ProductID:             "prod-ref03",
					ProductName:           "Item REF03",
					SKUName:               "M",
					UnitPriceVND:          100000,
					EffectiveUnitPriceVND: 100000,
					Quantity:              1,
					LineTotalVND:          100000,
					WeightGrams:           250,
				}},
			}},
		}); err != nil {
			t.Fatalf("PersistCheckoutBatch %s: %v", sp.suffix, err)
		}
		if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
			OrderID:          ordID,
			BuyerID:          "buyer-ref03-" + sp.suffix,
			ShopID:           "shop-ref03",
			ReturnRequestID:  retID,
			ReturnType:       "REFUND",
			Reason:           "Đổi ý",
			EvidenceURLsJSON: []byte("[]"),
			EvidenceKeysJSON: []byte("[]"),
			RefundAmountVND:  70000,
			ActorID:          "buyer-ref03-" + sp.suffix,
			ActorRole:        "buyer",
		}); err != nil {
			t.Fatalf("TransitionOrderReturnRequested %s: %v", sp.suffix, err)
		}
		legs := sp.legsJSON
		if legs == "" {
			legs = "[]"
		}
		if _, err := pool.Exec(ctx, `
			UPDATE return_requests
			SET status = $2,
			    return_fee_bearer = $3,
			    return_fee_vnd = $4,
			    return_fee_recorded = $5,
			    refund_approval_status = $6,
			    refund_id = $7,
			    refund_done = $8,
			    refund_legs_json = $9::jsonb
			WHERE id = $1
		`, retID, sp.status, sp.bearer, sp.feeVND, sp.feeRecorded, sp.approvalStatus, sp.refundID, sp.refundDone, legs); err != nil {
			t.Fatalf("seed return_requests %s: %v", sp.suffix, err)
		}
		return retID
	}

	pendingLeg := `[{"payment_id":"pay-1","order_id":"ord-1","amount_vnd":70000,"idempotency_key":"k1","refund_id":"ref-1","status":"PENDING","settled":false}]`
	uncreatedLeg := `[{"payment_id":"pay-1","order_id":"ord-1","amount_vnd":50000,"idempotency_key":"k1","refund_id":"ref-1","status":"PENDING","settled":false},{"payment_id":"pay-2","order_id":"sur-1","amount_vnd":20000,"idempotency_key":"k2","refund_id":"","status":"","settled":false}]`
	pendingApprovalLeg := `[{"payment_id":"pay-1","order_id":"ord-1","amount_vnd":70000,"idempotency_key":"k1","refund_id":"ref-1","status":"PENDING_APPROVAL","settled":false}]`

	// Eligible rows
	retRefundingBuyerLegs := seed(seedSpec{
		suffix: "RFG-BUYER-LEGS", status: "REFUNDING", bearer: "BUYER", feeVND: 30000,
		refundID: "ref-1", legsJSON: pendingLeg,
	})
	retRefundingBuyerLegacy := seed(seedSpec{
		suffix: "RFG-BUYER-LEG", status: "REFUNDING", bearer: "BUYER", feeVND: 25000,
		refundID: "ref-legacy-1", legsJSON: "[]",
	})
	retRefundedBuyer := seed(seedSpec{
		suffix: "RFD-BUYER", status: "REFUNDED", bearer: "BUYER", feeVND: 30000,
		refundID: "ref-2", refundDone: true,
	})
	retRefundedSeller := seed(seedSpec{
		suffix: "RFD-SELLER", status: "REFUNDED", bearer: "SELLER", feeVND: 30000,
		refundID: "ref-3", refundDone: true,
	})

	// Ineligible rows
	retRefundingSeller := seed(seedSpec{
		suffix: "RFG-SELLER", status: "REFUNDING", bearer: "SELLER", feeVND: 30000,
		refundID: "ref-4", legsJSON: pendingLeg,
	})
	retRefundingPendingApproval := seed(seedSpec{
		suffix: "RFG-PA", status: "REFUNDING", bearer: "BUYER", feeVND: 30000,
		approvalStatus: "PENDING_APPROVAL", refundID: "ref-5", legsJSON: pendingApprovalLeg,
	})
	retRefundingUncreatedLeg := seed(seedSpec{
		suffix: "RFG-UNCR", status: "REFUNDING", bearer: "BUYER", feeVND: 30000,
		refundID: "ref-6", legsJSON: uncreatedLeg,
	})
	retRefundingNoLegsYet := seed(seedSpec{
		suffix: "RFG-NONE", status: "REFUNDING", bearer: "BUYER", feeVND: 30000,
		refundID: "", legsJSON: "[]",
	})
	retRefundingAlreadyRecorded := seed(seedSpec{
		suffix: "RFG-DONE-FEE", status: "REFUNDING", bearer: "BUYER", feeVND: 30000,
		feeRecorded: true, refundID: "ref-7", legsJSON: pendingLeg,
	})

	ids, err := st.FindReturnsPendingFeeRecord(ctx, 50)
	if err != nil {
		t.Fatalf("FindReturnsPendingFeeRecord: %v", err)
	}
	found := make(map[string]bool, len(ids))
	for _, id := range ids {
		found[id] = true
	}

	wantIncluded := map[string]string{
		"REFUNDING+BUYER (legs created)": retRefundingBuyerLegs,
		"REFUNDING+BUYER (legacy row)":   retRefundingBuyerLegacy,
		"REFUNDED+BUYER":                 retRefundedBuyer,
		"REFUNDED+SELLER":                retRefundedSeller,
	}
	for label, id := range wantIncluded {
		if !found[id] {
			t.Errorf("FindReturnsPendingFeeRecord MUST include %s (%s), got=%v", label, id, ids)
		}
	}

	wantExcluded := map[string]string{
		"REFUNDING+SELLER":           retRefundingSeller,
		"REFUNDING+PENDING_APPROVAL": retRefundingPendingApproval,
		"REFUNDING+uncreated leg":    retRefundingUncreatedLeg,
		"REFUNDING+no legs yet":      retRefundingNoLegsYet,
		"REFUNDING+already recorded": retRefundingAlreadyRecorded,
	}
	for label, id := range wantExcluded {
		if found[id] {
			t.Errorf("FindReturnsPendingFeeRecord MUST NOT include %s (%s), got=%v", label, id, ids)
		}
	}

	// Defense-in-depth: REFUNDING -> ESCALATED must be rejected when return_fee_recorded = TRUE.
	if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: retRefundingAlreadyRecorded,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:         "payment-service",
		ActorRole:       "system",
		Note:            "late rejection attempt after fee recorded",
		Now:             now,
	}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
		t.Fatalf("TransitionReturnRequest(REFUNDING->ESCALATED with return_fee_recorded=true) err = %v, want ErrInvalidReturnTransition", err)
	}
}
