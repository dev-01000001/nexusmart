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

func runRV1412StoreReturnRefundGuardsSuite(
	t *testing.T,
	st Store,
	seedOrderAndReturn func(t *testing.T, ordID, retID string, totalPayable, retAmt int64, partial bool),
	loadReturnUpdatedOutbox func(t *testing.T, retID string) []map[string]any,
) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	t.Run("SaveReturnRefundLegs_DeferRefundDoneAndPreserveAmountOnEmptyAdjust", func(t *testing.T) {
		ordID := "ord-rv1412-st1-" + uuid.NewString()[:8]
		retID := "rr-rv1412-st1-" + uuid.NewString()[:8]
		seedOrderAndReturn(t, ordID, retID, 200000, 100000, true)

		// Transition RECEIVED -> REFUNDING (partial return keeps order RETURN_REQUESTED, refund_amount=100k).
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:         "seller-1",
			ActorRole:       "seller",
			Note:            "Confirm received",
			Now:             now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}

		// 1. Empty adjustment with ForceRefundDoneIfEmpty=false, DeferRefundDone=true must NOT
		//    mark RefundDone=true and must preserve rr.RefundAmountVND=100000.
		zero := int64(0)
		attempt := int32(0)
		rrAfterEmpty, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
			ReturnRequestID:        retID,
			ExpectedRefundAttempt:  &attempt,
			Legs:                   nil,
			RefundAmountVND:        &zero,
			AllowAdjustUncreated:   true,
			ForceRefundDoneIfEmpty: false,
			DeferRefundDone:        true,
		})
		if err != nil {
			t.Fatalf("SaveReturnRefundLegs empty deferred: %v", err)
		}
		if rrAfterEmpty.RefundDone {
			t.Fatalf("empty deferred save must keep RefundDone=false")
		}
		if rrAfterEmpty.RefundAmountVND != 100000 {
			t.Fatalf("empty deferred save overwrote RefundAmountVND=%d, want preserved 100000", rrAfterEmpty.RefundAmountVND)
		}

		// 2. Saving a settled leg with DeferRefundDone=true must keep RefundDone=false, and
		//    FindRefundingReturnRequests MUST still return this row so watchdog can re-check.
		fiftyK := int64(50000)
		rrDeferredSettled, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
			ReturnRequestID:       retID,
			ExpectedRefundAttempt: &attempt,
			Legs: []RefundLeg{{
				PaymentID:      "pay-1",
				OrderID:        ordID,
				AmountVND:      50000,
				IdempotencyKey: "order-return-refund:" + ordID,
				RefundID:       "rf-50k",
				Status:         "DONE",
				Settled:        true,
			}},
			PrimaryRefundID: "rf-50k",
			RefundAmountVND: &fiftyK,
			DeferRefundDone: true,
		})
		if err != nil {
			t.Fatalf("SaveReturnRefundLegs settled deferred: %v", err)
		}
		if rrDeferredSettled.RefundDone {
			t.Fatalf("DeferRefundDone=true must keep RefundDone=false even when all legs settled")
		}
		foundIDs, err := st.FindRefundingReturnRequests(ctx, 20)
		if err != nil {
			t.Fatalf("FindRefundingReturnRequests: %v", err)
		}
		found := false
		for _, id := range foundIDs {
			if id == retID {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("FindRefundingReturnRequests must include deferred all-settled row %s, got %v", retID, foundIDs)
		}

		// 3. TransitionReturnRequest(REFUNDED) with RequireRefundDone=true MUST reject while RefundDone=false.
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID:   retID,
			ExpectedStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus:      orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			RequireRefundDone: true,
			ActorID:           "order-service",
			ActorRole:         "system",
			Note:              "Should fail while refund_done=false",
			Now:               now,
		}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			t.Fatalf("RequireRefundDone=true with RefundDone=false: err=%v, want ErrInvalidReturnTransition", err)
		}
	})

	t.Run("TransitionReturnRequest_RejectsUnsettledLegsAndAllowsZeroValuePartialReturn", func(t *testing.T) {
		ordID := "ord-rv1412-st2-" + uuid.NewString()[:8]
		retID := "rr-rv1412-st2-" + uuid.NewString()[:8]
		seedOrderAndReturn(t, ordID, retID, 200000, 100000, true)

		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:         "seller-1",
			ActorRole:       "seller",
			Note:            "Confirm received",
			Now:             now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING: %v", err)
		}

		// Persist an unsettled PENDING leg -> REFUNDED MUST reject even without RequireRefundDone.
		amt := int64(100000)
		attempt := int32(0)
		if _, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
			ReturnRequestID:       retID,
			ExpectedRefundAttempt: &attempt,
			Legs: []RefundLeg{{
				PaymentID:      "pay-2",
				OrderID:        ordID,
				AmountVND:      100000,
				IdempotencyKey: "order-return-refund:" + ordID,
				RefundID:       "rf-pend",
				Status:         "PENDING",
				Settled:        false,
			}},
			PrimaryRefundID: "rf-pend",
			RefundAmountVND: &amt,
		}); err != nil {
			t.Fatalf("SaveReturnRefundLegs pending: %v", err)
		}
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retID,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			ActorID:         "order-service",
			ActorRole:       "system",
			Note:            "Must reject unsettled leg",
			Now:             now,
		}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			t.Fatalf("REFUNDED with unsettled leg: err=%v, want ErrInvalidReturnTransition", err)
		}

		// Round 2: Legitimate 0-VND partial return (e.g. free gift / 100%-voucher item on a 200k paid order)
		// with RefundDone=true and no unsettled legs MUST transition REFUNDING -> REFUNDED cleanly and
		// complete the order for the kept 200k item, emitting refund_amount_vnd=0.
		ordZero := "ord-rv1412-st3-" + uuid.NewString()[:8]
		retZero := "rr-rv1412-st3-" + uuid.NewString()[:8]
		seedOrderAndReturn(t, ordZero, retZero, 200000, 0, true)
		if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID: retZero,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			ActorID:         "seller-1",
			ActorRole:       "seller",
			Note:            "Confirm received 0-VND gift",
			Now:             now,
		}); err != nil {
			t.Fatalf("RECEIVED->REFUNDING ordZero: %v", err)
		}
		if _, err := st.UpdateReturnSideEffectProgress(ctx, retZero, true, false, true, nil); err != nil {
			t.Fatalf("UpdateReturnSideEffectProgress ordZero: %v", err)
		}
		res, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
			ReturnRequestID:   retZero,
			ExpectedStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus:      orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			RequireRefundDone: true,
			ActorID:           "order-service",
			ActorRole:         "system",
			Note:              "Complete 0-VND partial gift return",
			Now:               now,
		})
		if err != nil {
			t.Fatalf("REFUNDED for legitimate 0-VND partial return failed: %v", err)
		}
		if res.Return.Request.Status != "REFUNDED" || res.Order.Order.Status != "COMPLETED" {
			t.Fatalf("0-VND partial return result: return=%s order=%s, want REFUNDED/COMPLETED",
				res.Return.Request.Status, res.Order.Order.Status)
		}
		var refundedRaw map[string]any
		for _, m := range loadReturnUpdatedOutbox(t, retZero) {
			if m["status"] == "REFUNDED" {
				refundedRaw = m
			}
		}
		if refundedRaw == nil {
			t.Fatalf("missing order.return_updated(REFUNDED) outbox for %s", retZero)
		}
		if v, ok := refundedRaw["refund_amount_vnd"]; !ok || int64(v.(float64)) != 0 {
			t.Fatalf("0-VND partial return refund_amount_vnd = %v (present=%v), want explicit 0", v, ok)
		}
		if _, hasMethod := refundedRaw["refund_method"]; hasMethod {
			t.Fatalf("0-VND partial return must omit refund_method, got %v", refundedRaw)
		}
	})

	t.Run("RecordPaymentRefunded_PersistsLegRefundMethodToRefundedOutbox", func(t *testing.T) {
		for _, tc := range []struct {
			name       string
			legs       []RefundLeg
			methods    []string
			wantAmt    int64
			wantMethod string
		}{
			{
				name: "SingleLeg_ZaloPay",
				legs: []RefundLeg{
					{PaymentID: "pay-1", AmountVND: 200000, Status: "PENDING"},
				},
				methods:    []string{"ZALOPAY"},
				wantAmt:    200000,
				wantMethod: "ZALOPAY",
			},
			{
				name: "TwoLegs_200kPlus15k_SameBankTransfer",
				legs: []RefundLeg{
					{PaymentID: "pay-1", AmountVND: 200000, Status: "PENDING"},
					{PaymentID: "pay-2", AmountVND: 15000, IsSurcharge: true, Status: "PENDING"},
				},
				methods:    []string{"BANK_TRANSFER", "BANK_TRANSFER"},
				wantAmt:    215000,
				wantMethod: "BANK_TRANSFER",
			},
			{
				name: "TwoLegs_200kPlus15k_MixedMethods_OmitsMethod",
				legs: []RefundLeg{
					{PaymentID: "pay-1", AmountVND: 200000, Status: "PENDING"},
					{PaymentID: "pay-2", AmountVND: 15000, IsSurcharge: true, Status: "PENDING"},
				},
				methods:    []string{"ZALOPAY", "BANK_TRANSFER"},
				wantAmt:    215000,
				wantMethod: "",
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				ordID := "ord-rv1412-st-m-" + uuid.NewString()[:8]
				retID := "rr-rv1412-st-m-" + uuid.NewString()[:8]
				seedOrderAndReturn(t, ordID, retID, tc.wantAmt, tc.wantAmt, false)

				if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
					ReturnRequestID: retID,
					ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
					TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
					ActorID:         "seller-1",
					ActorRole:       "seller",
					Note:            "Confirm received",
					Now:             now,
				}); err != nil {
					t.Fatalf("RECEIVED->REFUNDING: %v", err)
				}

				planned := make([]RefundLeg, len(tc.legs))
				for i, leg := range tc.legs {
					leg.OrderID = ordID
					leg.PaymentID = "pay-" + ordID
					leg.IdempotencyKey = "order-return-refund:" + ordID
					if i > 0 {
						leg.PaymentID = "pay-sur-" + ordID
						leg.IdempotencyKey += ":" + leg.PaymentID
					}
					leg.RefundID = "rf-" + ordID + "-" + string(rune('a'+i))
					planned[i] = leg
				}
				attempt := int32(0)
				total := tc.wantAmt
				if _, err := st.SaveReturnRefundLegs(ctx, SaveReturnRefundLegsParams{
					ReturnRequestID:       retID,
					ExpectedRefundAttempt: &attempt,
					Legs:                  planned,
					PrimaryRefundID:       planned[0].RefundID,
					RefundAmountVND:       &total,
				}); err != nil {
					t.Fatalf("SaveReturnRefundLegs: %v", err)
				}

				for i, leg := range planned {
					if _, err := st.RecordPaymentRefunded(ctx, PaymentRefundedParams{
						EventID:        "ev-st-" + leg.RefundID,
						EventType:      events.SubjectPaymentRefundSettled,
						PaymentID:      "pay-" + ordID,
						OrderID:        ordID,
						RefundID:       leg.RefundID,
						IdempotencyKey: leg.IdempotencyKey,
						AmountVND:      leg.AmountVND,
						Reason:         "Order return refund",
						RefundMethod:   tc.methods[i],
					}); err != nil {
						t.Fatalf("RecordPaymentRefunded leg %d: %v", i, err)
					}
				}

				// S1-02: RecordPaymentRefunded marks legs settled (with refund_method) without flipping
				// RefundDone=true; only executeRefundingSideEffects flips RefundDone after ListRefunds.
				midRR, err := st.GetReturnRequest(ctx, retID, "")
				if err != nil {
					t.Fatalf("GetReturnRequest mid: %v", err)
				}
				if midRR.Request.RefundDone || !AllRefundLegsSettled(ParseRefundLegs(midRR.Request.RefundLegsJSON)) {
					t.Fatalf("S1-02: expected RefundDone=false and all legs settled after RecordPaymentRefunded, got done=%v legs=%s",
						midRR.Request.RefundDone, string(midRR.Request.RefundLegsJSON))
				}
				if _, err := st.UpdateReturnSideEffectProgress(ctx, retID, true, false, false, nil); err != nil {
					t.Fatalf("UpdateReturnSideEffectProgress(refund_done=true): %v", err)
				}

				if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
					ReturnRequestID:   retID,
					ExpectedStatus:    orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
					TargetStatus:      orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
					RequireRefundDone: true,
					ActorID:           "order-service",
					ActorRole:         "system",
					Note:              "Refund complete",
					Now:               now,
				}); err != nil {
					t.Fatalf("REFUNDING->REFUNDED: %v", err)
				}

				var refundedRaw map[string]any
				for _, m := range loadReturnUpdatedOutbox(t, retID) {
					if m["status"] == "REFUNDED" {
						refundedRaw = m
					}
				}
				if refundedRaw == nil {
					t.Fatalf("missing order.return_updated(REFUNDED) outbox for %s", retID)
				}
				if v, ok := refundedRaw["refund_amount_vnd"]; !ok || int64(v.(float64)) != tc.wantAmt {
					t.Fatalf("refund_amount_vnd = %v (present=%v), want %d", v, ok, tc.wantAmt)
				}
				gotMethod, hasMethod := refundedRaw["refund_method"]
				if tc.wantMethod == "" {
					if hasMethod {
						t.Fatalf("expected refund_method omitted, got %v", gotMethod)
					}
				} else if !hasMethod || gotMethod != tc.wantMethod {
					t.Fatalf("refund_method = %v (present=%v), want %q", gotMethod, hasMethod, tc.wantMethod)
				}
			})
		}
	})
}

func TestRV1412_MemoryStore_ReturnRefundGuards(t *testing.T) {
	m := NewMemoryStore()
	now := time.Now().UTC().Truncate(time.Second)
	runRV1412StoreReturnRefundGuardsSuite(t, m, func(t *testing.T, ordID, retID string, totalPayable, retAmt int64, partial bool) {
		t.Helper()
		grpID := "grp-" + ordID
		m.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-" + ordID, PaymentStatus: "SUCCEEDED", TotalPayableVND: totalPayable,
				SalesChannel: "MARKETPLACE", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-" + ordID, CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-" + ordID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: totalPayable, TotalPayableVND: totalPayable, RefundedVND: 0,
				SalesChannel: "MARKETPLACE", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a-" + ordID, OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: retAmt, EffectiveUnitPriceVND: retAmt, Quantity: 1, LineTotalVND: retAmt},
				{ID: "it-b-" + ordID, OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: totalPayable - retAmt, EffectiveUnitPriceVND: totalPayable - retAmt, Quantity: 1, LineTotalVND: totalPayable - retAmt},
			},
		)
		itemsJSON := []byte(`[]`)
		if partial {
			itemsJSON = []byte(`[{"order_item_id":"it-a-` + ordID + `","sku_id":"SKU-A","quantity":1}]`)
		}
		m.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-" + ordID, BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: itemsJSON, Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: retAmt, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})
	}, func(t *testing.T, retID string) []map[string]any {
		t.Helper()
		var out []map[string]any
		for _, ob := range m.OutboxEvents() {
			if ob.EventType != events.SubjectOrderReturnUpdated {
				continue
			}
			var p map[string]any
			if err := json.Unmarshal(ob.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal outbox: %v", err)
			}
			if p["return_request_id"] == retID {
				out = append(out, p)
			}
		}
		return out
	})
}

// TestRV1412_PG_StoreReturnRefundGuards verifies R2-ord-02 and Round 2 PostgresStore parity on real
// PostgreSQL (auto-skips when TEST_ORDER_DB_URL is unset): DeferRefundDone, RefundAmountVND preservation,
// FindRefundingReturnRequests SQL for deferred all-settled legs, RequireRefundDone, unsettled legs
// guard, legitimate 0-VND partial return completion, and order.return_updated(REFUNDED) payload.
func TestRV1412_PG_StoreReturnRefundGuards(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	runRV1412StoreReturnRefundGuardsSuite(t, st, func(t *testing.T, ordID, retID string, totalPayable, retAmt int64, partial bool) {
		t.Helper()
		grpID := "grp-" + ordID
		payID := "pay-" + ordID
		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-rv1412', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', $3)
		`, grpID, payID, totalPayable); err != nil {
			t.Fatalf("insert checkout_group: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, total_payable_vnd, refunded_vnd, sales_channel, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-rv1412', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', $5, $5, 0, 'MARKETPLACE', '{}'::jsonb, $6, $6)
		`, ordID, "NM-"+ordID, grpID, payID, totalPayable, now); err != nil {
			t.Fatalf("insert order: %v", err)
		}
		itemAID := "it-a-" + ordID
		itemBID := "it-b-" + ordID
		if _, err := pool.Exec(ctx, `
			INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd)
			VALUES ($1, $2, 'SKU-A', 'P-A', 'Item A', 'SKU A', $3, $3, 1, $3),
			       ($4, $2, 'SKU-B', 'P-B', 'Item B', 'SKU B', $5, $5, 1, $5)
		`, itemAID, ordID, retAmt, itemBID, totalPayable-retAmt); err != nil {
			t.Fatalf("insert order_items: %v", err)
		}
		itemsJSON := `[]`
		if partial {
			itemsJSON = `[{"order_item_id":"` + itemAID + `","sku_id":"SKU-A","quantity":1}]`
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_bearer, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-rv1412', 'shop-1', 'Partial return', $4::jsonb, 'RECEIVED', TRUE, $5, 'SELLER', $6, $6)
		`, retID, ordID, "NM-"+ordID, itemsJSON, retAmt, now); err != nil {
			t.Fatalf("insert return_request: %v", err)
		}
	}, func(t *testing.T, retID string) []map[string]any {
		t.Helper()
		rows, err := pool.Query(ctx, `SELECT payload_json FROM outbox_events WHERE event_type = $1 ORDER BY seq ASC`, events.SubjectOrderReturnUpdated)
		if err != nil {
			t.Fatalf("query outbox_events: %v", err)
		}
		defer rows.Close()
		var out []map[string]any
		for rows.Next() {
			var raw []byte
			if err := rows.Scan(&raw); err != nil {
				t.Fatalf("scan outbox payload: %v", err)
			}
			var p map[string]any
			if err := json.Unmarshal(raw, &p); err != nil {
				t.Fatalf("unmarshal outbox payload: %v", err)
			}
			if p["return_request_id"] == retID {
				out = append(out, p)
			}
		}
		return out
	})
}
