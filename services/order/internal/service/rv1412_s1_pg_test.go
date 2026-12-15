package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
)

// TestRV1412_PG_S1_MoneySafetyFixes verifies S1-01..S1-05 and S4-04 end-to-end against real
// PostgreSQL (auto-skips only when TEST_ORDER_DB_URL is unset).
func TestRV1412_PG_S1_MoneySafetyFixes(t *testing.T) {
	pgStore, pool := openTempPostgresStoreForService(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	loadReturnUpdatedOutboxPG := func(t *testing.T, retID string) []map[string]any {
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
			var m map[string]any
			if err := json.Unmarshal(raw, &m); err != nil {
				t.Fatalf("unmarshal outbox payload: %v", err)
			}
			if m["return_request_id"] == retID {
				out = append(out, m)
			}
		}
		return out
	}

	t.Run("S1_01_PlanningWaitsOnExternalPending_AndPreExistingShortfallRefusesDone", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-s1-01", logger.WithWriter(io.Discard)))
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		// Part A: 338k order, 18k BUYER fee, external 100k PENDING -> waits with 0 legs -> external FAILS -> full 320k leg!
		ordID := "ord-pg-s101a-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		p1ID := "pay-" + ordID
		retID := "rr-" + ordID
		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 338000)
		`, grpID, p1ID); err != nil {
			t.Fatalf("insert group: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', 320000, 18000, 338000, 0, '{}'::jsonb, $5, $5)
		`, ordID, "NM-"+ordID, grpID, p1ID, now); err != nil {
			t.Fatalf("insert order: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd)
			VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 320000, 320000, 1, 320000)
		`, "it-"+ordID, ordID); err != nil {
			t.Fatalf("insert item: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_vnd, return_fee_bearer, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Buyer mind', '[]'::jsonb, 'RECEIVED', TRUE, 338000, 18000, 'BUYER', $4, $4)
		`, retID, ordID, "NM-"+ordID, now); err != nil {
			t.Fatalf("insert return: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		if _, err := pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k PENDING", IdempotencyKey: "manual-pg-s101a-100k",
		}); err != nil {
			t.Fatalf("seed external 100k: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if leg := pm.byIdemKey["order-return-refund:"+ordID]; leg != nil {
			t.Fatalf("PG S1-01A: must NOT create return leg while external 100k is PENDING, got %+v", leg)
		}
		pm.byIdemKey["manual-pg-s101a-100k"].Status = paymentv1.RefundStatus_REFUND_STATUS_FAILED
		if _, err := svc.ScanRefundingReturns(ctx); err != nil {
			t.Fatalf("ScanRefundingReturns: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		if retRef == nil || retRef.GetAmountVnd() != 320000 {
			t.Fatalf("PG S1-01A: want full 320k leg after external FAILED, got %+v", retRef)
		}
		pm.settle("order-return-refund:" + ordID)
		deliverPaymentRefundSettledWire(t, svc, "ev-pg-s101a-320k", map[string]any{
			"refund_id": retRef.GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 320000, "reason": "Order return refund", "idempotency_key": "order-return-refund:" + ordID,
			"method": "BANK_TRANSFER",
		})
		rrDone, _ := pgStore.GetReturnRequest(ctx, retID, "")
		if rrDone.Request.Status != "REFUNDED" {
			t.Fatalf("PG S1-01A done status = %s, want REFUNDED", rrDone.Request.Status)
		}

		// Part B: Pre-existing shrunk settled 220k leg in Postgres + external 100k FAILED ->
		// pure gatekeeper refuses refund_done, stays REFUNDING, creates NO top-up leg, logs ERROR.
		ordB := "ord-pg-s101b-" + uuid.NewString()[:8]
		grpB := "grp-" + ordB
		p1B := "pay-" + ordB
		retB := "rr-" + ordB
		pmB := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pmB.addPayment(p1B, grpB, map[string]int64{ordB: 338000})
		leg0B, _ := pmB.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p1B, OrderId: ordB, AmountVnd: 220000, Reason: "Order return refund", IdempotencyKey: "order-return-refund:" + ordB,
		})
		pmB.settle("order-return-refund:" + ordB)
		_, _ = pmB.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p1B, OrderId: ordB, AmountVnd: 100000, Reason: "CSKH manual 100k", IdempotencyKey: "manual-pg-s101b-100k",
		})
		pmB.byIdemKey["manual-pg-s101b-100k"].Status = paymentv1.RefundStatus_REFUND_STATUS_FAILED

		legsBJSON, _ := store.MarshalRefundLegs([]store.RefundLeg{{
			PaymentID: p1B, OrderID: ordB, AmountVND: 220000, IdempotencyKey: "order-return-refund:" + ordB,
			RefundID: leg0B.GetRefund().GetRefundId(), Status: "DONE", Settled: true, RefundMethod: "BANK_TRANSFER",
		}})
		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 338000)
		`, grpB, p1B); err != nil {
			t.Fatalf("insert group B: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURNED', 'VIETQR', $4, 'SUCCEEDED', 320000, 18000, 338000, 220000, '{}'::jsonb, $5, $5)
		`, ordB, "NM-"+ordB, grpB, p1B, now); err != nil {
			t.Fatalf("insert order B: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd)
			VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 320000, 320000, 1, 320000)
		`, "it-"+ordB, ordB); err != nil {
			t.Fatalf("insert item B: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, restock_done, return_fee_recorded, refund_done, refund_id, refund_amount_vnd, return_fee_vnd, return_fee_bearer, buyer_fee_withheld_vnd, refund_legs_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Buyer mind', '[]'::jsonb, 'REFUNDING', TRUE, TRUE, TRUE, FALSE, $4, 220000, 18000, 'BUYER', 18000, $5::jsonb, $6, $6)
		`, retB, ordB, "NM-"+ordB, leg0B.GetRefund().GetRefundId(), string(legsBJSON), now.Add(-25*time.Hour)); err != nil {
			t.Fatalf("insert return B: %v", err)
		}

		hB := newTestHarness()
		var logBufB bytes.Buffer
		svcB := NewOrderService(hB.svc.cfg, pgStore, hB.svc.clients, logger.New("order-pg-s1-01b", logger.WithWriter(&logBufB)))
		svcB.nowFn = func() time.Time { return now }
		hB.payment.onGetPayment = pmB.handleGetPayment
		hB.payment.onCreateRefund = pmB.handleCreateRefund
		hB.payment.onListRefunds = pmB.handleListRefunds

		if _, err := svcB.ScanRefundingReturns(ctx); err != nil {
			t.Fatalf("ScanRefundingReturns B: %v", err)
		}
		rrBAfter, _ := pgStore.GetReturnRequest(ctx, retB, "")
		if rrBAfter.Request.Status != "REFUNDING" || rrBAfter.Request.RefundDone {
			t.Fatalf("PG S1-01B gatekeeper: return=(%s, done=%v), want REFUNDING/false", rrBAfter.Request.Status, rrBAfter.Request.RefundDone)
		}
		legsB := store.ParseRefundLegs(rrBAfter.Request.RefundLegsJSON)
		if len(legsB) != 1 || legsB[0].AmountVND != 220000 || len(hB.payment.refundCalls) != 0 {
			t.Fatalf("PG S1-01B: must NOT create top-up legs, legs=%+v calls=%d", legsB, len(hB.payment.refundCalls))
		}
		assertJSONLogEntry(t, logBufB.String(), "ERROR", []string{retB, ordB, "220000", "320000"})
		// Row B has updated_at = now - 25h -> ScanRefundingReturns must ALSO emit S4-04 WARN log!
		assertJSONLogEntry(t, logBufB.String(), "WARN", []string{retB})
	})

	t.Run("S1_02_AsyncRefundSettledWhileExternalPending", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-s1-02", logger.WithWriter(io.Discard)))
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		ordID := "ord-pg-s102-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		p1ID := "pay-" + ordID
		retID := "rr-" + ordID
		itemA := "it-a-" + ordID
		itemB := "it-b-" + ordID

		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 200000)
		`, grpID, p1ID); err != nil {
			t.Fatalf("insert group: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, total_payable_vnd, refunded_vnd, sales_channel, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', 200000, 200000, 0, 'MARKETPLACE', '{}'::jsonb, $5, $5)
		`, ordID, "NM-"+ordID, grpID, p1ID, now); err != nil {
			t.Fatalf("insert order: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd)
			VALUES ($1, $2, 'SKU-A', 'P-A', 'A', 'SKU A', 100000, 100000, 1, 100000),
			       ($3, $2, 'SKU-B', 'P-B', 'B', 'SKU B', 100000, 100000, 1, 100000)
		`, itemA, ordID, itemB); err != nil {
			t.Fatalf("insert items: %v", err)
		}
		itemsJSON := `[{"order_item_id":"` + itemA + `","sku_id":"SKU-A","quantity":1}]`
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_bearer, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Partial', $4::jsonb, 'RECEIVED', TRUE, 100000, 'SELLER', $5, $5)
		`, retID, ordID, "NM-"+ordID, itemsJSON, now); err != nil {
			t.Fatalf("insert return: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		manResp, err := pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k PENDING", IdempotencyKey: "manual-pg-s102-100k",
		})
		if err != nil {
			t.Fatalf("seed external 100k: %v", err)
		}

		pm.settle("order-return-refund:" + ordID)
		deliverPaymentRefundSettledWire(t, svc, "ev-pg-s102-ret", map[string]any{
			"refund_id": retRef.GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 100000, "reason": "Order return refund", "idempotency_key": "order-return-refund:" + ordID,
			"method": "BANK_TRANSFER",
		})

		rrMid, _ := pgStore.GetReturnRequest(ctx, retID, "")
		ordMid, _ := pgStore.GetOrderWithDetails(ctx, ordID)
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone || ordMid.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("PG S1-02 mid BUG: return=(%s, done=%v) order=%s, want REFUNDING/false/RETURN_REQUESTED",
				rrMid.Request.Status, rrMid.Request.RefundDone, ordMid.Order.Status)
		}

		pm.settle("manual-pg-s102-100k")
		deliverPaymentRefundSettledWire(t, svc, "ev-pg-s102-man", map[string]any{
			"refund_id": manResp.GetRefund().GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
			"amount_vnd": 100000, "reason": "CSKH manual 100k", "idempotency_key": "manual-pg-s102-100k",
			"method": "BANK_TRANSFER",
		})
		rrDone, _ := pgStore.GetReturnRequest(ctx, retID, "")
		ordDone, _ := pgStore.GetOrderWithDetails(ctx, ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.PromoReleased || ordDone.Order.Status != "RETURNED" {
			t.Fatalf("PG S1-02 done: return=(%s, promo=%v) order=%s, want REFUNDED/true/RETURNED",
				rrDone.Request.Status, rrDone.Request.PromoReleased, ordDone.Order.Status)
		}
	})

	t.Run("S1_03_AbortedSurchargePendingApprovalWaitsThenRetriesOnReject", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-s1-03", logger.WithWriter(io.Discard)))
		svc.nowFn = func() time.Time { return now }

		ordID := "ord-pg-s103-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		chID := "ch-pg-s103-" + uuid.NewString()[:8]
		p2ID := "pay-sur-" + chID
		surRef := store.AddressSurchargeRefPrefix + chID
		baseKey := "address-surcharge-refund:" + chID

		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 1980000)
		`, grpID, "pay-main-"+ordID); err != nil {
			t.Fatalf("insert group: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, total_payable_vnd, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'CONFIRMED', 'VIETQR', $4, 'SUCCEEDED', 1980000, 1980000, '{}'::jsonb, $5, $5)
		`, ordID, "NM-"+ordID, grpID, "pay-main-"+ordID, now); err != nil {
			t.Fatalf("insert order: %v", err)
		}
		past := now.Add(-time.Minute)
		if _, err := pool.Exec(ctx, `
			INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, surcharge_refund_done, attempts, next_attempt_at, created_at, updated_at)
			VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'ABORTED', TRUE, 30000, $3, 'VIETQR', TRUE, FALSE, 1, $4, $4, $4)
		`, chID, ordID, p2ID, past); err != nil {
			t.Fatalf("insert address change: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_FAILED)
		pm.f11Threshold = 20000
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 30000})
		_, _ = pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 30000, Reason: "Prior failed attempt", IdempotencyKey: baseKey,
		})
		manResp, err := pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 30000, Reason: "Manual PENDING_APPROVAL",
			IdempotencyKey: "manual-pg-s103-30k", RequireApprovalIfLarge: true, RequestedBy: "admin-1", OperationTotalVnd: 30000,
		})
		if err != nil || manResp.GetRefund().GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("seed PENDING_APPROVAL: resp=%+v err=%v", manResp, err)
		}
		pm.defaultState = paymentv1.RefundStatus_REFUND_STATUS_DONE
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = pm.handleCreateRefund

		if _, err := svc.ScanPendingAddressChanges(ctx); err != nil {
			t.Fatalf("tick 1 while PENDING_APPROVAL: %v", err)
		}
		ch1, _ := pgStore.GetOrderAddressChangeByID(ctx, chID)
		if ch1.SurchargeRefundDone {
			t.Fatalf("PG S1-03 BUG: marked surcharge_refund_done=true while PENDING_APPROVAL!")
		}

		pm.byIdemKey["manual-pg-s103-30k"].Status = paymentv1.RefundStatus_REFUND_STATUS_REJECTED
		svc.nowFn = func() time.Time { return now.Add(20 * time.Minute) }
		if _, err := svc.ScanPendingAddressChanges(ctx); err != nil {
			t.Fatalf("tick 2 after REJECTED: %v", err)
		}
		ch2, _ := pgStore.GetOrderAddressChangeByID(ctx, chID)
		if !ch2.SurchargeRefundDone || pm.byIdemKey[baseKey+":r1"] == nil {
			t.Fatalf("PG S1-03 after reject: done=%v r1=%+v, want true/non-nil", ch2.SurchargeRefundDone, pm.byIdemKey[baseKey+":r1"])
		}
	})

	t.Run("S1_04_S1_05_And_OwnUnsettled", func(t *testing.T) {
		// S1-04 PG: P1=300k, P2=38k, BUYER 18k -> manual 10k DONE on P2 during leg 0 shrinks leg 1 to 10k.
		h4 := newTestHarness()
		svc4 := NewOrderService(h4.svc.cfg, pgStore, h4.svc.clients, logger.New("order-pg-s1-04", logger.WithWriter(io.Discard)))
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ord4 := "ord-pg-s104-" + uuid.NewString()[:8]
		grp4 := "grp-" + ord4
		p1_4 := "pay-p1-" + ord4
		p2_4 := "pay-p2-" + ord4
		ch4 := "ch-" + ord4
		surRef4 := store.AddressSurchargeRefPrefix + ch4
		ret4 := "rr-" + ord4

		_, _ = pool.Exec(ctx, `INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd) VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 300000)`, grp4, p1_4)
		_, _ = pool.Exec(ctx, `INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', 300000, 38000, 338000, 0, '{}'::jsonb, $5, $5)`, ord4, "NM-"+ord4, grp4, p1_4, now)
		_, _ = pool.Exec(ctx, `INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd) VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 300000, 300000, 1, 300000)`, "it-"+ord4, ord4)
		_, _ = pool.Exec(ctx, `INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, created_at, updated_at) VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'COMPLETED', TRUE, 38000, $3, 'VIETQR', TRUE, $4, $4)`, ch4, ord4, p2_4, now)
		_, _ = pool.Exec(ctx, `INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_vnd, return_fee_bearer, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Buyer mind', '[]'::jsonb, 'RECEIVED', TRUE, 338000, 18000, 'BUYER', $4, $4)`, ret4, ord4, "NM-"+ord4, now)

		pm4 := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm4.addPayment(p1_4, grp4, map[string]int64{ord4: 300000})
		pm4.addPayment(p2_4, surRef4, map[string]int64{surRef4: 38000})
		injected4 := false
		h4.payment.onGetPayment = pm4.handleGetPayment
		h4.payment.onListRefunds = pm4.handleListRefunds
		h4.payment.onCreateRefund = func(c context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			resp, err := pm4.handleCreateRefund(c, req)
			if err == nil && !injected4 && req.GetPaymentId() == p1_4 {
				injected4 = true
				m, _ := pm4.handleCreateRefund(c, &paymentv1.CreateRefundRequest{
					PaymentId: p2_4, OrderId: surRef4, AmountVnd: 10000, Reason: "Manual 10k", IdempotencyKey: "manual-pg-s104-10k",
				})
				pm4.settle("manual-pg-s104-10k")
				_, _ = pgStore.RecordPaymentRefunded(c, store.PaymentRefundedParams{
					EventID: "ev-pg-s104-10k", EventType: events.SubjectPaymentRefundSettled,
					PaymentID: p2_4, OrderID: surRef4, RefundID: m.GetRefund().GetRefundId(),
					IdempotencyKey: "manual-pg-s104-10k", AmountVND: 10000, Reason: "Manual 10k",
				})
			}
			return resp, err
		}
		if _, err := svc4.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: ret4}); err != nil {
			t.Fatalf("PG S1-04 ConfirmReturnReceived: %v", err)
		}
		r2_4 := pm4.byIdemKey["order-return-refund:"+ord4+":"+p2_4]
		if r2_4 == nil || r2_4.GetAmountVnd() != 10000 {
			t.Fatalf("PG S1-04 BUG: leg 1 on P2 = %+v, want 10000 VND", r2_4)
		}

		// S1-05 PG: external 200k DONE covers partial return 100k -> rr.RefundAmountVND == 0 & outbox refund_amount_vnd == 0.
		h5 := newTestHarness()
		svc5 := NewOrderService(h5.svc.cfg, pgStore, h5.svc.clients, logger.New("order-pg-s1-05", logger.WithWriter(io.Discard)))
		ord5 := "ord-pg-s105-" + uuid.NewString()[:8]
		grp5 := "grp-" + ord5
		p1_5 := "pay-" + ord5
		ret5 := "rr-" + ord5
		it5A := "it-a-" + ord5
		it5B := "it-b-" + ord5

		_, _ = pool.Exec(ctx, `INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd) VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 200000)`, grp5, p1_5)
		_, _ = pool.Exec(ctx, `INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, total_payable_vnd, refunded_vnd, sales_channel, shipping_address_json, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', 200000, 200000, 0, 'MARKETPLACE', '{}'::jsonb, $5, $5)`, ord5, "NM-"+ord5, grp5, p1_5, now)
		_, _ = pool.Exec(ctx, `INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd) VALUES ($1, $2, 'SKU-A', 'P-A', 'A', 'SKU A', 100000, 100000, 1, 100000), ($3, $2, 'SKU-B', 'P-B', 'B', 'SKU B', 100000, 100000, 1, 100000)`, it5A, ord5, it5B)
		_, _ = pool.Exec(ctx, `INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, restock_done, refund_done, refund_amount_vnd, return_fee_bearer, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Partial', $4::jsonb, 'REFUNDING', TRUE, TRUE, FALSE, 100000, 'SELLER', $5, $5)`, ret5, ord5, "NM-"+ord5, `[{"order_item_id":"`+it5A+`","sku_id":"SKU-A","quantity":1}]`, now)

		pm5 := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm5.addPayment(p1_5, grp5, map[string]int64{ord5: 200000})
		man5, _ := pm5.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p1_5, OrderId: ord5, AmountVnd: 200000, Reason: "Manual 200k", IdempotencyKey: "manual-pg-s105-200k",
		})
		pm5.settle("manual-pg-s105-200k")
		h5.payment.onGetPayment = pm5.handleGetPayment
		h5.payment.onListRefunds = pm5.handleListRefunds
		h5.payment.onCreateRefund = pm5.handleCreateRefund

		deliverPaymentRefundSettledWire(t, svc5, "ev-pg-s105-man", map[string]any{
			"refund_id": man5.GetRefund().GetRefundId(), "payment_id": p1_5, "order_id": ord5, "user_id": "buyer-1",
			"amount_vnd": 200000, "reason": "Manual 200k", "idempotency_key": "manual-pg-s105-200k", "method": "BANK_TRANSFER",
		})
		rr5Done, _ := pgStore.GetReturnRequest(ctx, ret5, "")
		if rr5Done.Request.Status != "REFUNDED" || rr5Done.Request.RefundAmountVND != 0 {
			t.Fatalf("PG S1-05 BUG: return=(%s, amt=%d), want REFUNDED/0", rr5Done.Request.Status, rr5Done.Request.RefundAmountVND)
		}
		var refunded5 map[string]any
		for _, m := range loadReturnUpdatedOutboxPG(t, ret5) {
			if m["status"] == "REFUNDED" {
				refunded5 = m
			}
		}
		assertJSONInt64Field(t, refunded5, "refund_amount_vnd", 0)
		assertJSONStringField(t, refunded5, "refund_method", "")

		// OwnUnsettled > 0 PG: leg 0 settled in DB while own leg 1 on P2 is PENDING in payment_db ->
		// pure gatekeeper waits in REFUNDING without flipping refund_done, creating legs, or logging ERROR.
		hU := newTestHarness()
		var logBufU bytes.Buffer
		svcU := NewOrderService(hU.svc.cfg, pgStore, hU.svc.clients, logger.New("order-pg-own-unsettled", logger.WithWriter(&logBufU)))
		ordU := "ord-pg-unset-" + uuid.NewString()[:8]
		grpU := "grp-" + ordU
		p1U := "pay-p1-" + ordU
		p2U := "pay-p2-" + ordU
		chU := "ch-" + ordU
		surRefU := store.AddressSurchargeRefPrefix + chU
		retU := "rr-" + ordU

		pmU := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pmU.addPayment(p1U, grpU, map[string]int64{ordU: 200000})
		pmU.addPayment(p2U, surRefU, map[string]int64{surRefU: 100000})
		leg0U, _ := pmU.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p1U, OrderId: ordU, AmountVnd: 200000, Reason: "Order return refund", IdempotencyKey: "order-return-refund:" + ordU,
		})
		pmU.settle("order-return-refund:" + ordU)
		_, _ = pmU.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p2U, OrderId: surRefU, AmountVnd: 100000, Reason: "Order return refund", IdempotencyKey: "order-return-refund:" + ordU + ":" + p2U,
		})
		legsUJSON, _ := store.MarshalRefundLegs([]store.RefundLeg{{
			PaymentID: p1U, OrderID: ordU, AmountVND: 200000, IdempotencyKey: "order-return-refund:" + ordU,
			RefundID: leg0U.GetRefund().GetRefundId(), Status: "DONE", Settled: true,
		}})

		_, _ = pool.Exec(ctx, `INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd) VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 200000)`, grpU, p1U)
		_, _ = pool.Exec(ctx, `INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURNED', 'VIETQR', $4, 'SUCCEEDED', 200000, 100000, 300000, 200000, '{}'::jsonb, $5, $5)`, ordU, "NM-"+ordU, grpU, p1U, now)
		_, _ = pool.Exec(ctx, `INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd) VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 200000, 200000, 1, 200000)`, "it-"+ordU, ordU)
		_, _ = pool.Exec(ctx, `INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, created_at, updated_at) VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'COMPLETED', TRUE, 100000, $3, 'VIETQR', TRUE, $4, $4)`, chU, ordU, p2U, now)
		_, _ = pool.Exec(ctx, `INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, restock_done, refund_done, refund_id, refund_amount_vnd, return_fee_bearer, refund_legs_json, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Defective', '[]'::jsonb, 'REFUNDING', TRUE, TRUE, FALSE, $4, 300000, 'SELLER', $5::jsonb, $6, $6)`, retU, ordU, "NM-"+ordU, leg0U.GetRefund().GetRefundId(), string(legsUJSON), now)

		hU.payment.onGetPayment = pmU.handleGetPayment
		hU.payment.onListRefunds = pmU.handleListRefunds
		hU.payment.onCreateRefund = pmU.handleCreateRefund

		if _, err := svcU.ScanRefundingReturns(ctx); err != nil {
			t.Fatalf("PG OwnUnsettled ScanRefundingReturns: %v", err)
		}
		rrUAfter, _ := pgStore.GetReturnRequest(ctx, retU, "")
		if rrUAfter.Request.Status != "REFUNDING" || rrUAfter.Request.RefundDone || len(hU.payment.refundCalls) != 0 {
			t.Fatalf("PG OwnUnsettled: return=(%s, done=%v) calls=%d, want REFUNDING/false/0",
				rrUAfter.Request.Status, rrUAfter.Request.RefundDone, len(hU.payment.refundCalls))
		}
		if hasJSONLogLevel(logBufU.String(), "ERROR") {
			t.Fatalf("PG OwnUnsettled must not emit ERROR log, got:\n%s", logBufU.String())
		}
	})

	t.Run("PRE_01_AdminReturnPassesRequestedByOnAllLegs", func(t *testing.T) {
		// Part A: Below F11 threshold (P1=1.9M + P2=50k = 1.95M < 2M):
		// leg 0 sends (RequireApprovalIfLarge=true, RequestedBy="admin-pg-1", OperationTotalVnd=1950000);
		// leg 1 sends (RequireApprovalIfLarge=false, RequestedBy="admin-pg-1", OperationTotalVnd=0).
		hA := newTestHarness()
		svcA := NewOrderService(hA.svc.cfg, pgStore, hA.svc.clients, logger.New("order-pg-pre01-a", logger.WithWriter(io.Discard)))
		adminCtxA := ctxWithUser("admin-pg-1", "admin", "")
		ordA := "ord-pg-pre01a-" + uuid.NewString()[:8]
		grpA := "grp-" + ordA
		p1A := "pay-p1-" + ordA
		p2A := "pay-p2-" + ordA
		chA := "ch-" + ordA
		surRefA := store.AddressSurchargeRefPrefix + chA
		retA := "rr-" + ordA

		_, _ = pool.Exec(ctx, `INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd) VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 1900000)`, grpA, p1A)
		_, _ = pool.Exec(ctx, `INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', 1900000, 50000, 1950000, 0, '{}'::jsonb, $5, $5)`, ordA, "NM-"+ordA, grpA, p1A, now)
		_, _ = pool.Exec(ctx, `INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd) VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 1900000, 1900000, 1, 1900000)`, "it-"+ordA, ordA)
		_, _ = pool.Exec(ctx, `INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, created_at, updated_at) VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'COMPLETED', TRUE, 50000, $3, 'VIETQR', TRUE, $4, $4)`, chA, ordA, p2A, now)
		_, _ = pool.Exec(ctx, `INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_bearer, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Dispute', '[]'::jsonb, 'ESCALATED', TRUE, 1950000, 'SELLER', $4, $4)`, retA, ordA, "NM-"+ordA, now)

		pmA := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pmA.f11Threshold = 2000000
		pmA.addPayment(p1A, grpA, map[string]int64{ordA: 1900000})
		pmA.addPayment(p2A, surRefA, map[string]int64{surRefA: 50000})
		var capturedA []*paymentv1.CreateRefundRequest
		hA.payment.onGetPayment = pmA.handleGetPayment
		hA.payment.onListRefunds = pmA.handleListRefunds
		hA.payment.onCreateRefund = func(c context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			capturedA = append(capturedA, req)
			return pmA.handleCreateRefund(c, req)
		}

		if _, err := svcA.AdminResolveReturn(adminCtxA, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retA,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve refund",
		}); err != nil {
			t.Fatalf("PG PRE-01A AdminResolveReturn: %v", err)
		}
		if len(capturedA) != 2 {
			t.Fatalf("PG PRE-01A: expected 2 CreateRefund calls, got %d", len(capturedA))
		}
		if !capturedA[0].GetRequireApprovalIfLarge() || capturedA[0].GetRequestedBy() != "admin-pg-1" || capturedA[0].GetOperationTotalVnd() != 1950000 {
			t.Fatalf("PG PRE-01A leg 0: req=(reqApp=%v, reqBy=%q, opTotal=%d), want (true, admin-pg-1, 1950000)",
				capturedA[0].GetRequireApprovalIfLarge(), capturedA[0].GetRequestedBy(), capturedA[0].GetOperationTotalVnd())
		}
		if capturedA[1].GetRequireApprovalIfLarge() || capturedA[1].GetRequestedBy() != "admin-pg-1" || capturedA[1].GetOperationTotalVnd() != 0 {
			t.Fatalf("PG PRE-01A leg 1: req=(reqApp=%v, reqBy=%q, opTotal=%d), want (false, admin-pg-1, 0)",
				capturedA[1].GetRequireApprovalIfLarge(), capturedA[1].GetRequestedBy(), capturedA[1].GetOperationTotalVnd())
		}

		// Part B: Above F11 threshold (P1=1.98M + P2=50k = 2.03M >= 2M):
		// leg 0 enters PENDING_APPROVAL; after checker approves leg 0, leg 1 reads persisted
		// refund_requested_by from Postgres and sends (false, "admin-pg-maker", 0).
		hB := newTestHarness()
		svcB := NewOrderService(hB.svc.cfg, pgStore, hB.svc.clients, logger.New("order-pg-pre01-b", logger.WithWriter(io.Discard)))
		adminCtxB := ctxWithUser("admin-pg-maker", "admin", "")
		ordB := "ord-pg-pre01b-" + uuid.NewString()[:8]
		grpB := "grp-" + ordB
		p1B := "pay-p1-" + ordB
		p2B := "pay-p2-" + ordB
		chB := "ch-" + ordB
		surRefB := store.AddressSurchargeRefPrefix + chB
		retB := "rr-" + ordB

		_, _ = pool.Exec(ctx, `INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd) VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 1980000)`, grpB, p1B)
		_, _ = pool.Exec(ctx, `INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', 1980000, 50000, 2030000, 0, '{}'::jsonb, $5, $5)`, ordB, "NM-"+ordB, grpB, p1B, now)
		_, _ = pool.Exec(ctx, `INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd) VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 1980000, 1980000, 1, 1980000)`, "it-"+ordB, ordB)
		_, _ = pool.Exec(ctx, `INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, created_at, updated_at) VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'COMPLETED', TRUE, 50000, $3, 'VIETQR', TRUE, $4, $4)`, chB, ordB, p2B, now)
		_, _ = pool.Exec(ctx, `INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_bearer, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Large dispute', '[]'::jsonb, 'ESCALATED', TRUE, 2030000, 'SELLER', $4, $4)`, retB, ordB, "NM-"+ordB, now)

		pmB := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pmB.f11Threshold = 2000000
		pmB.addPayment(p1B, grpB, map[string]int64{ordB: 1980000})
		pmB.addPayment(p2B, surRefB, map[string]int64{surRefB: 50000})
		var capturedB []*paymentv1.CreateRefundRequest
		hB.payment.onGetPayment = pmB.handleGetPayment
		hB.payment.onListRefunds = pmB.handleListRefunds
		hB.payment.onCreateRefund = func(c context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			capturedB = append(capturedB, req)
			return pmB.handleCreateRefund(c, req)
		}

		if _, err := svcB.AdminResolveReturn(adminCtxB, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retB,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve large refund",
		}); err != nil {
			t.Fatalf("PG PRE-01B AdminResolveReturn: %v", err)
		}
		if len(capturedB) != 1 || !capturedB[0].GetRequireApprovalIfLarge() || capturedB[0].GetRequestedBy() != "admin-pg-maker" || capturedB[0].GetOperationTotalVnd() != 2030000 {
			t.Fatalf("PG PRE-01B leg 0: captured=%+v", capturedB)
		}
		r1BKey := "order-return-refund:" + ordB
		r1B := pmB.byIdemKey[r1BKey]
		r1B.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := svcB.HandlePaymentRefunded(ctx, "ev-pg-pre01b-appr-"+ordB, events.PaymentRefundedPayload{
			RefundID: r1B.GetRefundId(), PaymentID: p1B, OrderID: ordB, AmountVND: 1980000,
			IdempotencyKey: r1BKey, Status: "pending",
		}); err != nil {
			t.Fatalf("PG PRE-01B HandlePaymentRefunded approve: %v", err)
		}
		if len(capturedB) != 2 {
			t.Fatalf("PG PRE-01B: expected 2 CreateRefund calls after leg 0 approved, got %d", len(capturedB))
		}
		if capturedB[1].GetRequireApprovalIfLarge() || capturedB[1].GetRequestedBy() != "admin-pg-maker" || capturedB[1].GetOperationTotalVnd() != 0 {
			t.Fatalf("PG PRE-01B leg 1: req=(reqApp=%v, reqBy=%q, opTotal=%d), want (false, admin-pg-maker, 0)",
				capturedB[1].GetRequireApprovalIfLarge(), capturedB[1].GetRequestedBy(), capturedB[1].GetOperationTotalVnd())
		}

		// Part C: Seller-confirmed return keeps RequestedBy="" on all legs.
		hC := newTestHarness()
		svcC := NewOrderService(hC.svc.cfg, pgStore, hC.svc.clients, logger.New("order-pg-pre01-c", logger.WithWriter(io.Discard)))
		sellerCtxC := ctxWithUser("seller-1", "seller", "shop-1")
		ordC := "ord-pg-pre01c-" + uuid.NewString()[:8]
		grpC := "grp-" + ordC
		p1C := "pay-p1-" + ordC
		p2C := "pay-p2-" + ordC
		chC := "ch-" + ordC
		surRefC := store.AddressSurchargeRefPrefix + chC
		retC := "rr-" + ordC

		_, _ = pool.Exec(ctx, `INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd) VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 200000)`, grpC, p1C)
		_, _ = pool.Exec(ctx, `INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'VIETQR', $4, 'SUCCEEDED', 200000, 15000, 215000, 0, '{}'::jsonb, $5, $5)`, ordC, "NM-"+ordC, grpC, p1C, now)
		_, _ = pool.Exec(ctx, `INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd) VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 200000, 200000, 1, 200000)`, "it-"+ordC, ordC)
		_, _ = pool.Exec(ctx, `INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, created_at, updated_at) VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'COMPLETED', TRUE, 15000, $3, 'VIETQR', TRUE, $4, $4)`, chC, ordC, p2C, now)
		_, _ = pool.Exec(ctx, `INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_bearer, created_at, updated_at) VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Seller confirmed', '[]'::jsonb, 'RECEIVED', TRUE, 215000, 'SELLER', $4, $4)`, retC, ordC, "NM-"+ordC, now)

		pmC := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pmC.addPayment(p1C, grpC, map[string]int64{ordC: 200000})
		pmC.addPayment(p2C, surRefC, map[string]int64{surRefC: 15000})
		var capturedC []*paymentv1.CreateRefundRequest
		hC.payment.onGetPayment = pmC.handleGetPayment
		hC.payment.onListRefunds = pmC.handleListRefunds
		hC.payment.onCreateRefund = func(c context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			capturedC = append(capturedC, req)
			return pmC.handleCreateRefund(c, req)
		}

		if _, err := svcC.ConfirmReturnReceived(sellerCtxC, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retC}); err != nil {
			t.Fatalf("PG PRE-01C ConfirmReturnReceived: %v", err)
		}
		if len(capturedC) != 2 {
			t.Fatalf("PG PRE-01C: expected 2 CreateRefund calls, got %d", len(capturedC))
		}
		for i, req := range capturedC {
			if req.GetRequestedBy() != "" || req.GetRequireApprovalIfLarge() || req.GetOperationTotalVnd() != 0 {
				t.Fatalf("PG PRE-01C seller leg %d: req=(reqApp=%v, reqBy=%q, opTotal=%d), want (false, \"\", 0)",
					i, req.GetRequireApprovalIfLarge(), req.GetRequestedBy(), req.GetOperationTotalVnd())
			}
		}
	})
}
