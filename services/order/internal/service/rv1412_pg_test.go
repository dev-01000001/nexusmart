package service

import (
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

// TestRV1412_PG_OrderService_Ord01_Ord02_Ord03_Ord04 verifies all four review-1412 B2 fixes
// end-to-end against real PostgreSQL (auto-skips when TEST_ORDER_DB_URL is unset):
//   - R2-ord-01: single-payment VietQR 338k + 100k PENDING manual + 18k BUYER fee -> leg capped at 220k (total 320k)
//   - R2-ord-02: partial return 100k covered by 200k PENDING manual stays REFUNDING (not REFUNDED / COMPLETED),
//     then transitions to RETURNED + REFUNDED with ReleasePromotionShop once manual 200k settles
//   - R2-ord-03: aborted paid surcharge returning OK + REFUND_STATUS_FAILED is NOT marked done and retries with :r1
//   - R2-ord-04: COMPLETED order flipped to PaymentStatus=REFUNDED via T38 buyer_fee_withheld_vnd invokes clawback
func TestRV1412_PG_OrderService_Ord01_Ord02_Ord03_Ord04(t *testing.T) {
	pgStore, pool := openTempPostgresStoreForService(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	t.Run("R2_ord_01_SinglePaymentBuyerFeeWithPendingManual", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-rv01", logger.WithWriter(io.Discard)))
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		ordID := "ord-pg-rv01-" + uuid.NewString()[:8]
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
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Change mind', '[]'::jsonb, 'RECEIVED', TRUE, 338000, 18000, 'BUYER', $4, $4)
		`, retID, ordID, "NM-"+ordID, now); err != nil {
			t.Fatalf("insert return: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		raced := false
		var manRefID string
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(c context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			if !raced && req.GetIdempotencyKey() == "order-return-refund:"+ordID {
				raced = true
				mr, _ := pm.handleCreateRefund(c, &paymentv1.CreateRefundRequest{
					PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "Concurrent manual 100k", IdempotencyKey: "manual-pg-rv01-100k",
				})
				manRefID = mr.GetRefund().GetRefundId()
			}
			return pm.handleCreateRefund(c, req)
		}

		if _, err := svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		// S1-01: Must NOT create a shrunk 220k leg while concurrent manual 100k is still PENDING.
		if retRef := pm.byIdemKey["order-return-refund:"+ordID]; retRef != nil {
			t.Fatalf("PG S1-01: must wait while concurrent manual 100k is PENDING, got %+v", retRef)
		}
		// Settle manual 100k -> return leg created at exact 220,000 VND (preserving 18k buyer fee).
		pm.settle("manual-pg-rv01-100k")
		if err := svc.HandlePaymentRefundSettled(ctx, "ev-pg-rv01-man-"+ordID, events.PaymentRefundedPayload{
			RefundID: manRefID, PaymentID: p1ID, OrderID: ordID, AmountVND: 100000, IdempotencyKey: "manual-pg-rv01-100k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 100k: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		if retRef == nil || retRef.GetAmountVnd() != 220000 || pm.committedOn(p1ID, ordID) != 320000 {
			t.Fatalf("PG R2-ord-01: retRef=%+v totalCommitted=%d, want 220000/320000", retRef, pm.committedOn(p1ID, ordID))
		}
	})

	t.Run("R2_ord_02_PartialReturnWaitsOnPendingManualThenReturnsOnSettle", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-rv02", logger.WithWriter(io.Discard)))
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		ordID := "ord-pg-rv02-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		p1ID := "pay-" + ordID
		retID := "rr-" + ordID
		itemAID := "it-a-" + ordID
		itemBID := "it-b-" + ordID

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
		`, itemAID, ordID, itemBID); err != nil {
			t.Fatalf("insert items: %v", err)
		}
		itemsJSON := `[{"order_item_id":"` + itemAID + `","sku_id":"SKU-A","quantity":1}]`
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_bearer, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Partial', $4::jsonb, 'RECEIVED', TRUE, 100000, 'SELLER', $5, $5)
		`, retID, ordID, "NM-"+ordID, itemsJSON, now); err != nil {
			t.Fatalf("insert return: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		manResp, err := pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "CSKH manual 200k PENDING", IdempotencyKey: "manual-pg-rv02-200k",
		})
		if err != nil {
			t.Fatalf("seed manual: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		rrMid, _ := pgStore.GetReturnRequest(ctx, retID, "")
		ordMid, _ := pgStore.GetOrderWithDetails(ctx, ordID)
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone || ordMid.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("PG R2-ord-02 mid: return=(%s, done=%v) order=%s, want REFUNDING/false/RETURN_REQUESTED",
				rrMid.Request.Status, rrMid.Request.RefundDone, ordMid.Order.Status)
		}

		pm.settle("manual-pg-rv02-200k")
		if err := svc.HandlePaymentRefundSettled(ctx, "ev-pg-rv02-done", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: "manual-pg-rv02-200k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled: %v", err)
		}
		rrDone, _ := pgStore.GetReturnRequest(ctx, retID, "")
		ordDone, _ := pgStore.GetOrderWithDetails(ctx, ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.PromoReleased || ordDone.Order.Status != "RETURNED" {
			t.Fatalf("PG R2-ord-02 done: return=(%s, promo=%v) order=%s, want REFUNDED/true/RETURNED",
				rrDone.Request.Status, rrDone.Request.PromoReleased, ordDone.Order.Status)
		}
	})

	t.Run("R2_ord_03_AbortedSurchargeFailedRetriesWithR1", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-rv03", logger.WithWriter(io.Discard)))
		svc.nowFn = func() time.Time { return now }

		ordID := "ord-pg-rv03-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		chID := "ch-pg-rv03-" + uuid.NewString()[:8]
		p2ID := "pay-sur-" + chID
		surRef := store.AddressSurchargeRefPrefix + chID
		baseKey := "address-surcharge-refund:" + chID

		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'ZALOPAY', 'pay-main-rv03', 'SUCCEEDED', 200000)
		`, grpID); err != nil {
			t.Fatalf("insert group: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'CONFIRMED', 'ZALOPAY', 'pay-main-rv03', 'SUCCEEDED', 180000, 20000, 200000, '{}'::jsonb, $4, $4)
		`, ordID, "NM-"+ordID, grpID, now); err != nil {
			t.Fatalf("insert order: %v", err)
		}
		past := now.Add(-time.Minute)
		if _, err := pool.Exec(ctx, `
			INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, surcharge_refund_done, next_attempt_at, created_at, updated_at)
			VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'ABORTED', TRUE, 20000, $3, 'ZALOPAY', TRUE, FALSE, $4, $4, $4)
		`, chID, ordID, p2ID, past); err != nil {
			t.Fatalf("insert address change: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		var seenKeys []string
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(c context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			seenKeys = append(seenKeys, req.GetIdempotencyKey())
			if req.GetIdempotencyKey() == baseKey {
				pm.defaultState = paymentv1.RefundStatus_REFUND_STATUS_FAILED
			} else {
				pm.defaultState = paymentv1.RefundStatus_REFUND_STATUS_DONE
			}
			return pm.handleCreateRefund(c, req)
		}

		if _, err := svc.ScanPendingAddressChanges(ctx); err != nil {
			t.Fatalf("tick 1: %v", err)
		}
		ch1, err := pgStore.GetOrderAddressChangeByID(ctx, chID)
		if err != nil || ch1.SurchargeRefundDone {
			t.Fatalf("PG R2-ord-03 tick 1: done=%v err=%v, want false", ch1.SurchargeRefundDone, err)
		}

		svc.nowFn = func() time.Time { return now.Add(10 * time.Minute) }
		if _, err := svc.ScanPendingAddressChanges(ctx); err != nil {
			t.Fatalf("tick 2: %v", err)
		}
		ch2, err := pgStore.GetOrderAddressChangeByID(ctx, chID)
		if err != nil || !ch2.SurchargeRefundDone {
			t.Fatalf("PG R2-ord-03 tick 2: done=%v err=%v, want true", ch2.SurchargeRefundDone, err)
		}
		if len(seenKeys) != 2 || seenKeys[0] != baseKey || seenKeys[1] != baseKey+":r1" {
			t.Fatalf("PG R2-ord-03 keys = %v, want [%s %s]", seenKeys, baseKey, baseKey+":r1")
		}
	})

	t.Run("R2_ord_04_CompletedOrderClawbackWithBuyerFeeWithheld", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-rv04", logger.WithWriter(io.Discard)))

		ordID := "ord-pg-rv04-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		p1ID := "pay-" + ordID
		retID := "rr-" + ordID

		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 200000)
		`, grpID, p1ID); err != nil {
			t.Fatalf("insert group: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, total_payable_vnd, refunded_vnd, settlement_refunded_vnd, sales_channel, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'COMPLETED', 'VIETQR', $4, 'SUCCEEDED', 200000, 200000, 100000, 100000, 'MARKETPLACE', '{}'::jsonb, $5, $5)
		`, ordID, "NM-"+ordID, grpID, p1ID, now); err != nil {
			t.Fatalf("insert order: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_done, refund_id, refund_amount_vnd, return_fee_vnd, return_fee_bearer, buyer_fee_withheld_vnd, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Partial return', '[]'::jsonb, 'REFUNDED', TRUE, TRUE, 'ref-ret-pg04', 100000, 20000, 'BUYER', 20000, $4, $4)
		`, retID, ordID, "NM-"+ordID, now); err != nil {
			t.Fatalf("insert return: %v", err)
		}
		if _, err := pgStore.RecordPaymentRefunded(ctx, store.PaymentRefundedParams{
			EventID: "ev-prior-pg04-" + ordID, EventType: events.SubjectPaymentRefundSettled,
			PaymentID: p1ID, OrderID: ordID, RefundID: "ref-ret-pg04", AmountVND: 0, Reason: "Prior return marker",
		}); err != nil {
			t.Fatalf("RecordPaymentRefunded prior: %v", err)
		}

		isPost := true
		if err := svc.HandlePaymentRefundSettled(ctx, "ev-manual-80k-pg04-"+ordID, events.PaymentRefundedPayload{
			RefundID: "ref-manual-80k-pg04", PaymentID: p1ID, OrderID: ordID, AmountVND: 80000,
			Reason: "Post-settlement manual 80k", IsPostSettlement: &isPost,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled: %v", err)
		}

		ordAfter, _ := pgStore.GetOrderWithDetails(ctx, ordID)
		if ordAfter.Order.PaymentStatus != "REFUNDED" || ordAfter.Order.RefundedVND != 180000 {
			t.Fatalf("PG R2-ord-04: order=(pay=%s, refunded=%d), want (REFUNDED, 180000)",
				ordAfter.Order.PaymentStatus, ordAfter.Order.RefundedVND)
		}
		if len(h.promo.releaseShopCalls) != 1 || !h.promo.releaseShopCalls[0].GetClawbackOnly() {
			t.Fatalf("PG R2-ord-04: expected 1 ReleasePromotionShop(clawback_only=true) call, got %+v", h.promo.releaseShopCalls)
		}
	})
}

// TestRV1412_PG_Round2_ReturnUpdatedPayloadAndZeroPartial verifies Round 2 fixes against real
// PostgreSQL (auto-skips when TEST_ORDER_DB_URL is unset):
//   - legitimate 0-VND partial gift return completes order and emits refund_amount_vnd=0
//   - 2-leg return (200,000 + 15,000) persists refund_method per leg in JSONB and emits
//     order.return_updated(REFUNDED) with refund_amount_vnd=215000 and refund_method=BANK_TRANSFER
//   - mixed-method 2-leg return emits refund_amount_vnd=215000 and omits refund_method
//   - buyer fee consuming entire refund emits explicit refund_amount_vnd=0 and omits refund_method
func TestRV1412_PG_Round2_ReturnUpdatedPayloadAndZeroPartial(t *testing.T) {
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

	t.Run("ZeroValuePartialGiftReturnCompletesCleanly", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-r2-zero", logger.WithWriter(io.Discard)))
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		ordID := "ord-pg-r2-zero-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		p1ID := "pay-" + ordID
		retID := "rr-" + ordID
		itemMain := "it-main-" + ordID
		itemGift := "it-gift-" + ordID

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
			VALUES ($1, $2, 'SKU-MAIN', 'P-MAIN', 'Main', 'SKU Main', 200000, 200000, 1, 200000),
			       ($3, $2, 'SKU-GIFT', 'P-GIFT', 'Gift', 'SKU Gift', 0, 0, 1, 0)
		`, itemMain, ordID, itemGift); err != nil {
			t.Fatalf("insert items: %v", err)
		}
		itemsJSON := `[{"order_item_id":"` + itemGift + `","sku_id":"SKU-GIFT","quantity":1}]`
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_vnd, return_fee_bearer, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Gift defective', $4::jsonb, 'RECEIVED', TRUE, 0, 25000, 'SELLER', $5, $5)
		`, retID, ordID, "NM-"+ordID, itemsJSON, now); err != nil {
			t.Fatalf("insert return: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = pm.handleCreateRefund

		resp, err := svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("PG zero partial return status = %s, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		ordAfter, _ := pgStore.GetOrderWithDetails(ctx, ordID)
		if ordAfter.Order.Status != "COMPLETED" {
			t.Fatalf("PG zero partial order status = %s, want COMPLETED", ordAfter.Order.Status)
		}
		var refundedPayload map[string]any
		for _, m := range loadReturnUpdatedOutboxPG(t, retID) {
			if m["status"] == "REFUNDED" {
				refundedPayload = m
			}
		}
		if refundedPayload == nil {
			t.Fatalf("PG zero partial missing REFUNDED outbox")
		}
		assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 0)
		assertJSONStringField(t, refundedPayload, "refund_method", "")
	})

	t.Run("TwoLegs_200kPlus15k_AndMixedMethod", func(t *testing.T) {
		for _, tc := range []struct {
			name       string
			m1, m2     string
			wantMethod string
		}{
			{name: "SameBankTransfer", m1: "BANK_TRANSFER", m2: "BANK_TRANSFER", wantMethod: "BANK_TRANSFER"},
			{name: "MixedZaloPayAndBankTransfer", m1: "ZALOPAY", m2: "BANK_TRANSFER", wantMethod: ""},
		} {
			t.Run(tc.name, func(t *testing.T) {
				h := newTestHarness()
				svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-r2-2leg", logger.WithWriter(io.Discard)))
				sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

				ordID := "ord-pg-r2-2l-" + uuid.NewString()[:8]
				grpID := "grp-" + ordID
				p1ID := "pay-p1-" + ordID
				p2ID := "pay-p2-" + ordID
				chID := "ch-" + ordID
				surRef := store.AddressSurchargeRefPrefix + chID
				retID := "rr-" + ordID

				if _, err := pool.Exec(ctx, `
					INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
					VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'ZALOPAY', $2, 'SUCCEEDED', 200000)
				`, grpID, p1ID); err != nil {
					t.Fatalf("insert group: %v", err)
				}
				if _, err := pool.Exec(ctx, `
					INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd, refunded_vnd, sales_channel, shipping_address_json, created_at, updated_at)
					VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'ZALOPAY', $4, 'SUCCEEDED', 200000, 15000, 215000, 0, 'MARKETPLACE', '{}'::jsonb, $5, $5)
				`, ordID, "NM-"+ordID, grpID, p1ID, now); err != nil {
					t.Fatalf("insert order: %v", err)
				}
				if _, err := pool.Exec(ctx, `
					INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd)
					VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 200000, 200000, 1, 200000)
				`, "it-"+ordID, ordID); err != nil {
					t.Fatalf("insert item: %v", err)
				}
				if _, err := pool.Exec(ctx, `
					INSERT INTO order_address_changes (id, order_id, buyer_id, idempotency_key, request_hash, new_address_json, state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id, surcharge_payment_method, surcharge_paid, created_at, updated_at)
					VALUES ($1, $2, 'buyer-1', $1, $1, '{}'::jsonb, 'COMPLETED', TRUE, 15000, $3, 'VIETQR', TRUE, $4, $4)
				`, chID, ordID, p2ID, now); err != nil {
					t.Fatalf("insert surcharge: %v", err)
				}
				if _, err := pool.Exec(ctx, `
					INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_bearer, created_at, updated_at)
					VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Full return', '[]'::jsonb, 'RECEIVED', TRUE, 215000, 'SELLER', $4, $4)
				`, retID, ordID, "NM-"+ordID, now); err != nil {
					t.Fatalf("insert return: %v", err)
				}

				pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
				pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
				pm.addPayment(p2ID, surRef, map[string]int64{surRef: 15000})
				h.payment.onGetPayment = pm.handleGetPayment
				h.payment.onListRefunds = pm.handleListRefunds
				h.payment.onCreateRefund = pm.handleCreateRefund

				if _, err := svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
					t.Fatalf("ConfirmReturnReceived: %v", err)
				}
				leg1Key := "order-return-refund:" + ordID
				leg2Key := "order-return-refund:" + ordID + ":" + p2ID
				r1 := pm.byIdemKey[leg1Key]
				r2 := pm.byIdemKey[leg2Key]
				pm.settle(leg1Key)
				deliverPaymentRefundSettledWire(t, svc, "ev-pg-r2-l1-"+ordID, map[string]any{
					"refund_id": r1.GetRefundId(), "payment_id": p1ID, "order_id": ordID, "user_id": "buyer-1",
					"amount_vnd": 200000, "reason": "Order return refund", "idempotency_key": leg1Key, "method": tc.m1,
				})
				pm.settle(leg2Key)
				deliverPaymentRefundSettledWire(t, svc, "ev-pg-r2-l2-"+ordID, map[string]any{
					"refund_id": r2.GetRefundId(), "payment_id": p2ID, "order_id": surRef, "user_id": "buyer-1",
					"amount_vnd": 15000, "reason": "Order return refund", "idempotency_key": leg2Key, "method": tc.m2,
				})

				var refundedPayload map[string]any
				for _, m := range loadReturnUpdatedOutboxPG(t, retID) {
					if m["status"] == "REFUNDED" {
						refundedPayload = m
					}
				}
				if refundedPayload == nil {
					t.Fatalf("PG 2-leg missing REFUNDED outbox")
				}
				assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 215000)
				assertJSONStringField(t, refundedPayload, "refund_method", tc.wantMethod)
			})
		}
	})

	t.Run("BuyerFeeConsumesEntireRefund_EmitsExplicitZero", func(t *testing.T) {
		h := newTestHarness()
		svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-r2-fee0", logger.WithWriter(io.Discard)))
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		ordID := "ord-pg-r2-fee0-" + uuid.NewString()[:8]
		grpID := "grp-" + ordID
		p1ID := "pay-" + ordID
		retID := "rr-" + ordID

		if _, err := pool.Exec(ctx, `
			INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, payment_id, payment_status, total_payable_vnd)
			VALUES ($1, 'buyer-1', $1, 'h', 'COMPLETED', 'ZALOPAY', $2, 'SUCCEEDED', 18000)
		`, grpID, p1ID); err != nil {
			t.Fatalf("insert group: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, payment_id, payment_status, subtotal_vnd, total_payable_vnd, refunded_vnd, sales_channel, shipping_address_json, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'RETURN_REQUESTED', 'ZALOPAY', $4, 'SUCCEEDED', 18000, 18000, 0, 'MARKETPLACE', '{}'::jsonb, $5, $5)
		`, ordID, "NM-"+ordID, grpID, p1ID, now); err != nil {
			t.Fatalf("insert order: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO order_items (id, order_id, sku_id, product_id, product_name, sku_name, unit_price_vnd, effective_unit_price_vnd, quantity, line_total_vnd)
			VALUES ($1, $2, 'SKU-1', 'P-1', 'Item', 'SKU 1', 18000, 18000, 1, 18000)
		`, "it-"+ordID, ordID); err != nil {
			t.Fatalf("insert item: %v", err)
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO return_requests (id, order_id, order_code, buyer_id, shop_id, reason, items_json, status, goods_received, refund_amount_vnd, return_fee_vnd, return_fee_bearer, created_at, updated_at)
			VALUES ($1, $2, $3, 'buyer-1', 'shop-1', 'Buyer fee eats all', '[]'::jsonb, 'RECEIVED', TRUE, 18000, 30000, 'BUYER', $4, $4)
		`, retID, ordID, "NM-"+ordID, now); err != nil {
			t.Fatalf("insert return: %v", err)
		}

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 18000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = pm.handleCreateRefund

		resp, err := svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("PG fee-eats-all status = %s, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		var refundedPayload map[string]any
		for _, m := range loadReturnUpdatedOutboxPG(t, retID) {
			if m["status"] == "REFUNDED" {
				refundedPayload = m
			}
		}
		if refundedPayload == nil {
			t.Fatalf("PG fee-eats-all missing REFUNDED outbox")
		}
		assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 0)
		assertJSONStringField(t, refundedPayload, "refund_method", "")
	})
}
