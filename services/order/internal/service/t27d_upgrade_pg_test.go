package service

import (
	"context"
	"io"
	"io/fs"
	"net/url"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
	"github.com/nexusmart/core/services/order/migrations"
)

// TestPG_T27d_Upgrade0027To0028_RefundingReturnWithSurcharge verifies Upgrade Requirement (a) on
// real PostgreSQL:
//   - Builds a fresh temporary database at schema 0027 (immediately before 0028).
//   - Seeds 5989ec86-shaped data for ALL THREE variants of an in-flight REFUNDING return on an order with
//     primary payment P1 + applied paid surcharge P2:
//     (1) refund_id = R1 already persisted pre-upgrade (PENDING);
//     (2) refund_id = "" empty pre-upgrade while R1 already exists PENDING in payment_db;
//     (3) T27f P1-2: refund_id = "" empty pre-upgrade while R1 (1,000,000 VND) already exists
//     PENDING_APPROVAL in payment_db alongside P2 (20,000 VND).
//   - Runs migration 0028 via db.ApplyMigrations, wires OrderService over *store.PostgresStore and
//     realisticPaymentLedgerMock, and executes ScanRefundingReturns + out-of-order settlement.
func TestPG_T27d_Upgrade0027To0028_RefundingReturnWithSurcharge(t *testing.T) {
	adminDSN := strings.TrimSpace(os.Getenv("TEST_ORDER_DB_URL"))
	if adminDSN == "" {
		t.Skip("TEST_ORDER_DB_URL not set; skipping real Postgres 0027->0028 upgrade test (a)")
	}

	for _, variant := range []struct {
		name               string
		saveR1OnRow        bool
		r1PendingApproval  bool
		p1AmtVND           int64
		p2AmtVND           int64
		f11ThresholdVND    int64
		requireApprovalRow bool
	}{
		{name: "Variant1_SavedRefundIDR1", saveR1OnRow: true, p1AmtVND: 200000, p2AmtVND: 20000},
		{name: "Variant2_EmptyRefundID_R1PendingInPayment", saveR1OnRow: false, p1AmtVND: 200000, p2AmtVND: 20000},
		{name: "Variant3_R1PendingApproval_PreservesP2UntilApproved", saveR1OnRow: false, r1PendingApproval: true, p1AmtVND: 1000000, p2AmtVND: 20000, f11ThresholdVND: 1000000, requireApprovalRow: true},
	} {
		variant := variant
		t.Run(variant.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			parsed, err := url.Parse(adminDSN)
			if err != nil {
				t.Fatalf("parse TEST_ORDER_DB_URL: %v", err)
			}
			adminConn, err := pgx.Connect(ctx, adminDSN)
			if err != nil {
				t.Fatalf("connect admin postgres: %v", err)
			}
			tempDB := "order_mig0028a_" + strings.ReplaceAll(uuid.NewString()[:8], "-", "")
			if _, err := adminConn.Exec(ctx, "CREATE DATABASE "+tempDB); err != nil {
				_ = adminConn.Close(ctx)
				t.Fatalf("create temp db %s: %v", tempDB, err)
			}
			_ = adminConn.Close(ctx)

			testURL := *parsed
			testURL.Path = "/" + tempDB
			pool, err := pgxpool.New(ctx, testURL.String())
			if err != nil {
				dropTempServiceDB(adminDSN, tempDB)
				t.Fatalf("open pool %s: %v", tempDB, err)
			}
			t.Cleanup(func() {
				pool.Close()
				dropTempServiceDB(adminDSN, tempDB)
			})

			// 1. Apply ONLY migrations 0001..0027 to simulate production right before 0028.
			if _, err := pool.Exec(ctx, `
				CREATE TABLE IF NOT EXISTS schema_migrations (
					filename TEXT PRIMARY KEY,
					applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
				)
			`); err != nil {
				t.Fatalf("create schema_migrations: %v", err)
			}
			entries, err := fs.ReadDir(migrations.Files, ".")
			if err != nil {
				t.Fatalf("read migrations dir: %v", err)
			}
			var pre0028 []string
			for _, entry := range entries {
				if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") || entry.Name() >= "0028_" {
					continue
				}
				pre0028 = append(pre0028, entry.Name())
			}
			sort.Strings(pre0028)
			for _, name := range pre0028 {
				sqlBytes, rErr := migrations.Files.ReadFile(name)
				if rErr != nil {
					t.Fatalf("read %s: %v", name, rErr)
				}
				if _, eErr := pool.Exec(ctx, string(sqlBytes)); eErr != nil {
					t.Fatalf("exec %s: %v", name, eErr)
				}
				if _, rErr := pool.Exec(ctx, `INSERT INTO schema_migrations (filename) VALUES ($1)`, name); rErr != nil {
					t.Fatalf("record %s: %v", name, rErr)
				}
			}

			// 2. Seed 5989ec86-shaped pre-0028 data: order with P1 + applied paid surcharge P2,
			//    return_requests in REFUNDING with R1 already in payment_db.
			now := time.Now().UTC().Truncate(time.Second)
			ordID := uuid.NewString()
			grpID := "grp-" + ordID
			p1ID := "pay-p1-" + ordID[:8]
			p2ID := "pay-p2-" + ordID[:8]
			chID := "ch-upg-" + ordID[:8]
			rrID := uuid.NewString()
			surRef := store.AddressSurchargeRefPrefix + chID
			r1Key := "order-return-refund:" + ordID
			r2Key := r1Key + ":" + p2ID
			totalPayable := variant.p1AmtVND + variant.p2AmtVND

			pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
			pm.f11Threshold = variant.f11ThresholdVND
			pm.addPayment(p1ID, grpID, map[string]int64{ordID: variant.p1AmtVND})
			pm.addPayment(p2ID, surRef, map[string]int64{surRef: variant.p2AmtVND})
			r1CreateReq := &paymentv1.CreateRefundRequest{
				PaymentId: p1ID, OrderId: ordID, AmountVnd: variant.p1AmtVND, Reason: "pre-upgrade R1", IdempotencyKey: r1Key,
			}
			if variant.r1PendingApproval {
				r1CreateReq.RequireApprovalIfLarge = true
				r1CreateReq.RequestedBy = "admin-maker"
				r1CreateReq.OperationTotalVnd = totalPayable
			}
			r1Resp, err := pm.handleCreateRefund(ctx, r1CreateReq)
			if err != nil {
				t.Fatalf("seed R1 in payment mock: %v", err)
			}
			r1 := r1Resp.GetRefund()

			if _, err := pool.Exec(ctx, `
				INSERT INTO checkout_groups (id, buyer_id, idempotency_key, status, payment_method, payment_id, payment_status, total_payable_vnd)
				VALUES ($1, 'buyer-upg', $1, 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', $3)
			`, grpID, p1ID, totalPayable); err != nil {
				t.Fatalf("insert checkout_group: %v", err)
			}
			if _, err := pool.Exec(ctx, `
				INSERT INTO orders (
					id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method,
					payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd,
					shipping_address_json
				) VALUES ($1, $2, $3, 'buyer-upg', 'shop-upg', 'RETURNED', 'VIETQR', $4, 'SUCCEEDED', $5, $6, $7, '{}'::jsonb)
			`, ordID, "NM-UPG-"+ordID[:6], grpID, p1ID, variant.p1AmtVND-20000, variant.p2AmtVND+20000, totalPayable); err != nil {
				t.Fatalf("insert order: %v", err)
			}
			if _, err := pool.Exec(ctx, `
				INSERT INTO order_address_changes (
					id, order_id, buyer_id, idempotency_key, request_hash, new_address_json,
					state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id,
					surcharge_payment_method, surcharge_paid, next_attempt_at, created_at, updated_at
				) VALUES ($1, $2, 'buyer-upg', $1, $1, '{}'::jsonb, 'COMPLETED', TRUE, $3, $4, 'VIETQR', TRUE, $5, $5, $5)
			`, chID, ordID, variant.p2AmtVND, p2ID, now); err != nil {
				t.Fatalf("insert surcharge: %v", err)
			}
			savedRefID := ""
			if variant.saveR1OnRow {
				savedRefID = r1.GetRefundId()
			}
			reqBy := ""
			if variant.requireApprovalRow {
				reqBy = "admin-maker"
			}
			if _, err := pool.Exec(ctx, `
				INSERT INTO return_requests (
					id, order_id, order_code, buyer_id, shop_id, reason, status,
					goods_received, restock_done, refund_done, refund_id, refund_amount_vnd,
					require_approval_if_large, refund_requested_by, return_fee_bearer
				) VALUES ($1, $2, $3, 'buyer-upg', 'shop-upg', 'upgrade return', 'REFUNDING', TRUE, TRUE, FALSE, $4, $5, $6, $7, 'SELLER')
			`, rrID, ordID, "NM-UPG-"+ordID[:6], savedRefID, totalPayable, variant.requireApprovalRow, reqBy); err != nil {
				t.Fatalf("insert return_request: %v", err)
			}

			// 3. Apply migration 0028!
			if err := db.ApplyMigrations(ctx, pool); err != nil {
				t.Fatalf("ApplyMigrations(0028): %v", err)
			}

			// 4. Boot new OrderService over real PostgresStore and run ScanRefundingReturns.
			h := newTestHarness()
			h.payment.onGetPayment = pm.handleGetPayment
			h.payment.onCreateRefund = pm.handleCreateRefund
			listCalls := 0
			h.payment.onListRefunds = func(c context.Context, req *paymentv1.ListRefundsRequest) (*paymentv1.ListRefundsResponse, error) {
				listCalls++
				return pm.handleListRefunds(c, req)
			}
			pgStore := store.NewPostgresStore(pool)
			svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-upg0028", logger.WithWriter(io.Discard)))

			if _, err := svc.ScanRefundingReturns(ctx); err != nil {
				t.Fatalf("ScanRefundingReturns: %v", err)
			}

			if variant.r1PendingApproval {
				// Variant 3 (P1-2): MUST preserve BOTH legs [R1(PENDING_APPROVAL), P2("")] and NOT disburse P2 yet!
				midRR, err := pgStore.GetReturnRequest(ctx, rrID, "")
				if err != nil {
					t.Fatalf("GetReturnRequest mid: %v", err)
				}
				legs := store.ParseRefundLegs(midRR.Request.RefundLegsJSON)
				if len(legs) != 2 || legs[0].AmountVND != variant.p1AmtVND || legs[1].PaymentID != p2ID || legs[1].AmountVND != variant.p2AmtVND {
					t.Fatalf("Variant3: persisted legs = %+v, want [P1:%d PENDING_APPROVAL, P2:%d \"\"]", legs, variant.p1AmtVND, variant.p2AmtVND)
				}
				if midRR.Request.RefundApprovalStatus != "PENDING_APPROVAL" || midRR.Request.RefundAmountVND != totalPayable {
					t.Fatalf("Variant3: rr = (approval=%q, amt=%d), want (PENDING_APPROVAL, %d)",
						midRR.Request.RefundApprovalStatus, midRR.Request.RefundAmountVND, totalPayable)
				}
				if len(h.payment.refundCalls) != 0 {
					t.Fatalf("Variant3: expected 0 CreateRefund calls while R1 awaits approval, got %d", len(h.payment.refundCalls))
				}
				// Extra watchdog tick while PENDING_APPROVAL must do 0 work.
				listsBefore := listCalls
				if _, err := svc.ScanRefundingReturns(ctx); err != nil {
					t.Fatalf("ScanRefundingReturns tick 2 while PENDING_APPROVAL: %v", err)
				}
				if len(h.payment.refundCalls) != 0 || listCalls != listsBefore {
					t.Fatalf("Variant3 tick 2 while PENDING_APPROVAL: calls=%d listsDelta=%d, want (0, 0)",
						len(h.payment.refundCalls), listCalls-listsBefore)
				}
				// Checker approves R1 -> unlocks and creates R2 (20k)!
				r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
				if err := svc.HandlePaymentRefunded(ctx, "ev-upg-v3-appr-"+ordID, events.PaymentRefundedPayload{
					RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: variant.p1AmtVND,
					IdempotencyKey: r1Key, Status: "pending",
				}); err != nil {
					t.Fatalf("HandlePaymentRefunded R1 approved: %v", err)
				}
			}

			r2 := pm.byIdemKey[r2Key]
			if r2 == nil || r2.GetAmountVnd() != variant.p2AmtVND {
				t.Fatalf("expected P2 refunded once with %d VND, got %+v", variant.p2AmtVND, r2)
			}
			if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetPaymentId() != p2ID {
				t.Fatalf("expected exactly 1 CreateRefund call (for P2 only, not duplicating R1), got %+v", h.payment.refundCalls)
			}

			// T27f P3-2: Extra watchdog tick while BOTH R1 and R2 are PENDING must issue 0 CreateRefund / 0 ListRefunds!
			listsBeforePendingTick := listCalls
			if _, err := svc.ScanRefundingReturns(ctx); err != nil {
				t.Fatalf("ScanRefundingReturns while R1 & R2 PENDING: %v", err)
			}
			if len(h.payment.refundCalls) != 1 || listCalls != listsBeforePendingTick {
				t.Fatalf("tick while R1 & R2 PENDING issued extra RPCs: createCalls=%d (want 1), listDelta=%d (want 0)",
					len(h.payment.refundCalls), listCalls-listsBeforePendingTick)
			}

			midRR, err := pgStore.GetReturnRequest(ctx, rrID, "")
			if err != nil {
				t.Fatalf("GetReturnRequest mid: %v", err)
			}
			if midRR.Request.Status != "REFUNDING" || midRR.Request.RefundDone {
				t.Fatalf("mid return = (status=%s, refund_done=%v), want (REFUNDING, false)", midRR.Request.Status, midRR.Request.RefundDone)
			}
			if midRR.Request.RefundAmountVND != totalPayable {
				t.Fatalf("mid rr.RefundAmountVND = %d, want %d", midRR.Request.RefundAmountVND, totalPayable)
			}
			if len(store.ParseRefundLegs(midRR.Request.RefundLegsJSON)) != 2 {
				t.Fatalf("expected 2 persisted legs [R1, R2], got %s", string(midRR.Request.RefundLegsJSON))
			}

			// 5. Settle R2 FIRST while R1 is STILL PENDING -> MUST NOT finalize REFUNDED!
			pm.settle(r2Key)
			if err := svc.HandlePaymentRefundSettled(ctx, "ev-upg-r2-"+ordID, events.PaymentRefundedPayload{
				RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: variant.p2AmtVND, IdempotencyKey: r2Key,
			}); err != nil {
				t.Fatalf("HandlePaymentRefundSettled R2: %v", err)
			}
			afterR2, err := pgStore.GetReturnRequest(ctx, rrID, "")
			if err != nil {
				t.Fatalf("GetReturnRequest after R2: %v", err)
			}
			if afterR2.Request.Status != "REFUNDING" || afterR2.Request.RefundDone {
				t.Fatalf("finalized early while R1 still PENDING: status=%s refund_done=%v", afterR2.Request.Status, afterR2.Request.RefundDone)
			}

			// 6. Settle R1 -> NOW return MUST transition to REFUNDED with exact totals.
			pm.settle(r1Key)
			if err := svc.HandlePaymentRefundSettled(ctx, "ev-upg-r1-"+ordID, events.PaymentRefundedPayload{
				RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: variant.p1AmtVND, IdempotencyKey: r1Key,
			}); err != nil {
				t.Fatalf("HandlePaymentRefundSettled R1: %v", err)
			}
			doneRR, err := pgStore.GetReturnRequest(ctx, rrID, "")
			if err != nil {
				t.Fatalf("GetReturnRequest done: %v", err)
			}
			if doneRR.Request.Status != "REFUNDED" || !doneRR.Request.RefundDone || doneRR.Request.RefundAmountVND != totalPayable {
				t.Fatalf("final return = (status=%s, done=%v, amt=%d), want (REFUNDED, true, %d)",
					doneRR.Request.Status, doneRR.Request.RefundDone, doneRR.Request.RefundAmountVND, totalPayable)
			}
			doneOrd, err := pgStore.GetOrderWithDetails(ctx, ordID)
			if err != nil {
				t.Fatalf("GetOrderWithDetails done: %v", err)
			}
			if doneOrd.Order.RefundedVND != totalPayable || doneOrd.Order.PaymentStatus != "REFUNDED" {
				t.Fatalf("final order = (refunded=%d, pay_status=%s), want (%d, REFUNDED)",
					doneOrd.Order.RefundedVND, doneOrd.Order.PaymentStatus, totalPayable)
			}
			// Re-running watchdog MUST NOT create any extra refunds.
			if _, err := svc.ScanRefundingReturns(ctx); err != nil {
				t.Fatalf("ScanRefundingReturns post-done: %v", err)
			}
			if len(h.payment.refundCalls) != 1 {
				t.Fatalf("expected total CreateRefund calls == 1 (P2 once), got %d", len(h.payment.refundCalls))
			}
		})
	}
}

// TestPG_T27i_Upgrade0027To0028_LegacyAbortedSurchargeReplay verifies on real PostgreSQL that
// after upgrading from schema 0027 -> 0028 (which adds `order_address_changes.surcharge_refund_done
// BOOLEAN NOT NULL DEFAULT FALSE`):
//   - Case 1 (LegacyAlreadyRefunded): a pre-0028 ABORTED paid surcharge row that was ALREADY refunded
//     on main (`R_old` with key `address-surcharge-refund:<change_id>` exists in payment) is replayed
//     exactly once by `ScanPendingAddressChanges` with the exact 4 legacy parameters, creates 0 new
//     refunds (`already_existed = true`), flips `surcharge_refund_done = TRUE`, and makes 0 calls on
//     subsequent ticks.
//   - Case 2 (Control_LegacyRefundFailed): a pre-0028 ABORTED paid surcharge row whose best-effort
//     refund on main failed (no refund exists in payment yet) creates exactly 1 refund of 20,000 VND
//     on the first tick, flips `surcharge_refund_done = TRUE`, and makes 0 calls on subsequent ticks.
func TestPG_T27i_Upgrade0027To0028_LegacyAbortedSurchargeReplay(t *testing.T) {
	adminDSN := strings.TrimSpace(os.Getenv("TEST_ORDER_DB_URL"))
	if adminDSN == "" {
		t.Skip("TEST_ORDER_DB_URL not set; skipping real Postgres 0027->0028 ABORTED surcharge replay test")
	}

	for _, tc := range []struct {
		name              string
		preSeedLegacyRef  bool
		wantNewRefunds    int
		wantReplays       int
		wantFinalRefCount int
	}{
		{
			name:              "LegacyAlreadyRefunded_ReplaysIdempotentlyWithoutCreatingNewRefund",
			preSeedLegacyRef:  true,
			wantNewRefunds:    0,
			wantReplays:       1,
			wantFinalRefCount: 1,
		},
		{
			name:              "Control_LegacyRefundFailed_CreatesExactlyOneRefundThenStops",
			preSeedLegacyRef:  false,
			wantNewRefunds:    1,
			wantReplays:       0,
			wantFinalRefCount: 1,
		},
	} {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			parsed, err := url.Parse(adminDSN)
			if err != nil {
				t.Fatalf("parse TEST_ORDER_DB_URL: %v", err)
			}
			adminConn, err := pgx.Connect(ctx, adminDSN)
			if err != nil {
				t.Fatalf("connect admin postgres: %v", err)
			}
			tempDB := "order_mig0028i_" + strings.ReplaceAll(uuid.NewString()[:8], "-", "")
			if _, err := adminConn.Exec(ctx, "CREATE DATABASE "+tempDB); err != nil {
				_ = adminConn.Close(ctx)
				t.Fatalf("create temp db %s: %v", tempDB, err)
			}
			_ = adminConn.Close(ctx)

			testURL := *parsed
			testURL.Path = "/" + tempDB
			pool, err := pgxpool.New(ctx, testURL.String())
			if err != nil {
				dropTempServiceDB(adminDSN, tempDB)
				t.Fatalf("open pool %s: %v", tempDB, err)
			}
			t.Cleanup(func() {
				pool.Close()
				dropTempServiceDB(adminDSN, tempDB)
			})

			// 1. Apply ONLY migrations 0001..0027 to simulate production right before 0028.
			if _, err := pool.Exec(ctx, `
				CREATE TABLE IF NOT EXISTS schema_migrations (
					filename TEXT PRIMARY KEY,
					applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
				)
			`); err != nil {
				t.Fatalf("create schema_migrations: %v", err)
			}
			entries, err := fs.ReadDir(migrations.Files, ".")
			if err != nil {
				t.Fatalf("read migrations dir: %v", err)
			}
			var pre0028 []string
			for _, entry := range entries {
				if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") || entry.Name() >= "0028_" {
					continue
				}
				pre0028 = append(pre0028, entry.Name())
			}
			sort.Strings(pre0028)
			for _, name := range pre0028 {
				sqlBytes, rErr := migrations.Files.ReadFile(name)
				if rErr != nil {
					t.Fatalf("read %s: %v", name, rErr)
				}
				if _, eErr := pool.Exec(ctx, string(sqlBytes)); eErr != nil {
					t.Fatalf("exec %s: %v", name, eErr)
				}
				if _, rErr := pool.Exec(ctx, `INSERT INTO schema_migrations (filename) VALUES ($1)`, name); rErr != nil {
					t.Fatalf("record %s: %v", name, rErr)
				}
			}

			// 2. Seed pre-0028 order with ABORTED paid address-change surcharge (P2 = 20,000 VND).
			past := time.Now().UTC().Add(-time.Minute).Truncate(time.Second)
			ordID := uuid.NewString()
			grpID := "grp-" + ordID
			p1ID := "pay-p1-" + ordID[:8]
			p2ID := "pay-p2-" + ordID[:8]
			chID := "ch-t27i-" + ordID[:8]
			surRef := store.AddressSurchargeRefPrefix + chID
			idemKey := "address-surcharge-refund:" + chID
			const surchargeVND int64 = 20000

			if _, err := pool.Exec(ctx, `
				INSERT INTO checkout_groups (id, buyer_id, idempotency_key, status, payment_method, payment_id, payment_status, total_payable_vnd)
				VALUES ($1, 'buyer-t27i', $1, 'COMPLETED', 'VIETQR', $2, 'SUCCEEDED', 200000)
			`, grpID, p1ID); err != nil {
				t.Fatalf("insert checkout_group: %v", err)
			}
			if _, err := pool.Exec(ctx, `
				INSERT INTO orders (
					id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method,
					payment_id, payment_status, subtotal_vnd, shipping_fee_vnd, total_payable_vnd,
					shipping_address_json
				) VALUES ($1, $2, $3, 'buyer-t27i', 'shop-t27i', 'PREPARING', 'VIETQR', $4, 'SUCCEEDED', 180000, 20000, 200000, '{}'::jsonb)
			`, ordID, "NM-T27I-"+ordID[:6], grpID, p1ID); err != nil {
				t.Fatalf("insert order: %v", err)
			}
			if _, err := pool.Exec(ctx, `
				INSERT INTO order_address_changes (
					id, order_id, buyer_id, idempotency_key, request_hash, new_address_json,
					state, needs_surcharge_payment, surcharge_amount_vnd, surcharge_payment_id,
					surcharge_payment_method, surcharge_paid, next_attempt_at, created_at, updated_at
				) VALUES ($1, $2, 'buyer-t27i', $1, $1, '{}'::jsonb, 'ABORTED', TRUE, $3, $4, 'VIETQR', TRUE, $5, $5, $5)
			`, chID, ordID, surchargeVND, p2ID, past); err != nil {
				t.Fatalf("insert aborted order_address_change: %v", err)
			}

			// 3. Apply migration 0028 (sets surcharge_refund_done = FALSE on legacy row).
			if err := db.ApplyMigrations(ctx, pool); err != nil {
				t.Fatalf("ApplyMigrations(0028): %v", err)
			}

			pgStore := store.NewPostgresStore(pool)
			migratedCh, err := pgStore.GetOrderAddressChangeByID(ctx, chID)
			if err != nil {
				t.Fatalf("GetOrderAddressChangeByID after 0028: %v", err)
			}
			if migratedCh.SurchargeRefundDone {
				t.Fatalf("expected migrated legacy row surcharge_refund_done=false before watchdog")
			}

			// 4. Configure fake payment ledger mock (pre-seeded with R_old for Case 1, empty for Case 2).
			pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
			pm.addPayment(p2ID, surRef, map[string]int64{surRef: surchargeVND})
			var legacyRefundID string
			if tc.preSeedLegacyRef {
				rOldResp, rErr := pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
					PaymentId:      p2ID,
					OrderId:        surRef,
					AmountVnd:      surchargeVND,
					Reason:         "legacy main aborted surcharge refund",
					IdempotencyKey: idemKey,
				})
				if rErr != nil {
					t.Fatalf("seed legacy R_old: %v", rErr)
				}
				pm.settle(idemKey)
				legacyRefundID = rOldResp.GetRefund().GetRefundId()
			}

			var newRefundsCreated, replaysReturned int
			var lastRefundID string
			h := newTestHarness()
			h.payment.onGetPayment = pm.handleGetPayment
			h.payment.onListRefunds = pm.handleListRefunds
			h.payment.onCreateRefund = func(c context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
				resp, cErr := pm.handleCreateRefund(c, req)
				if cErr != nil {
					return nil, cErr
				}
				if resp.GetAlreadyExisted() {
					replaysReturned++
				} else {
					newRefundsCreated++
				}
				lastRefundID = resp.GetRefund().GetRefundId()
				return resp, nil
			}
			svc := NewOrderService(h.svc.cfg, pgStore, h.svc.clients, logger.New("order-pg-t27i", logger.WithWriter(io.Discard)))

			// 5. Tick 1: ScanPendingAddressChanges must call CreateRefund once with exact 4 legacy params.
			handled1, err := svc.ScanPendingAddressChanges(ctx)
			if err != nil {
				t.Fatalf("ScanPendingAddressChanges tick 1: %v", err)
			}
			if handled1 != 1 {
				t.Fatalf("tick 1 handled = %d, want 1", handled1)
			}
			if len(h.payment.refundCalls) != 1 {
				t.Fatalf("tick 1 CreateRefund calls = %d, want 1", len(h.payment.refundCalls))
			}
			gotReq := h.payment.refundCalls[0]
			if gotReq.GetPaymentId() != p2ID ||
				gotReq.GetOrderId() != surRef ||
				gotReq.GetAmountVnd() != surchargeVND ||
				gotReq.GetIdempotencyKey() != idemKey {
				t.Fatalf("CreateRefund params = (payment_id=%q, order_id=%q, amount=%d, idem=%q), want (%q, %q, %d, %q)",
					gotReq.GetPaymentId(), gotReq.GetOrderId(), gotReq.GetAmountVnd(), gotReq.GetIdempotencyKey(),
					p2ID, surRef, surchargeVND, idemKey)
			}
			if newRefundsCreated != tc.wantNewRefunds || replaysReturned != tc.wantReplays {
				t.Fatalf("tick 1 mock counters = (new=%d, replays=%d), want (%d, %d)",
					newRefundsCreated, replaysReturned, tc.wantNewRefunds, tc.wantReplays)
			}
			if len(pm.refunds) != tc.wantFinalRefCount {
				t.Fatalf("tick 1 total refunds in mock = %d, want %d", len(pm.refunds), tc.wantFinalRefCount)
			}
			if tc.preSeedLegacyRef && lastRefundID != legacyRefundID {
				t.Fatalf("tick 1 replayed refund_id = %q, want legacy %q", lastRefundID, legacyRefundID)
			}
			if stored := pm.byIdemKey[idemKey]; stored == nil || stored.GetAmountVnd() != surchargeVND {
				t.Fatalf("stored refund for %q = %+v, want amount %d", idemKey, stored, surchargeVND)
			}

			doneCh, err := pgStore.GetOrderAddressChangeByID(ctx, chID)
			if err != nil {
				t.Fatalf("GetOrderAddressChangeByID after tick 1: %v", err)
			}
			if !doneCh.SurchargeRefundDone {
				t.Fatalf("expected surcharge_refund_done=true after tick 1")
			}

			// 6. Tick 2: MUST make 0 additional CreateRefund calls.
			handled2, err := svc.ScanPendingAddressChanges(ctx)
			if err != nil {
				t.Fatalf("ScanPendingAddressChanges tick 2: %v", err)
			}
			if handled2 != 0 || len(h.payment.refundCalls) != 1 {
				t.Fatalf("tick 2 = (handled=%d, totalCalls=%d), want (0, 1)", handled2, len(h.payment.refundCalls))
			}
		})
	}
}
