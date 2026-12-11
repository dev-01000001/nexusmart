package store

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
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
