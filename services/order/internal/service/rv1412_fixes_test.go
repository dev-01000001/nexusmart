package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
)

// TestRV1412_Ord01_BuyerFeePreservedOnRefundExceedsPaidAndPrecheck verifies R2-ord-01 (P0):
// both initial return leg planning and REFUND_EXCEEDS_PAID uncreated-leg recomputation share
// a single order-wide net cap calculation that deducts buyer_fee_withheld_vnd.
func TestRV1412_Ord01_BuyerFeePreservedOnRefundExceedsPaidAndPrecheck(t *testing.T) {
	t.Run("SinglePayment_PendingManual100k_BuyerFee18k_CapsReturnLegAt220k", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-01a", "grp-rv1412-01a", "pay-rv1412-01a"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-01A", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-01a", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000, Quantity: 1, LineTotalVND: 320000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-01A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		// Unsettled PENDING manual partial VietQR refund of 100,000 VND (ord.RefundedVND is still 0).
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "CSKH manual 100k", IdempotencyKey: "manual-rv01a-100k",
		})
		if err != nil {
			t.Fatalf("seed manual refund: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		// S1-01: Must NOT create a shrunk leg while external 100k is still PENDING.
		if retRefund := pm.byIdemKey["order-return-refund:"+ordID]; retRefund != nil {
			t.Fatalf("S1-01: must wait while external 100k is PENDING, got %+v", retRefund)
		}

		// Once external 100k settles DONE, return leg is created capped at 220,000 VND (preserving 18k buyer fee).
		pm.settle("manual-rv01a-100k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv01a-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 100000, IdempotencyKey: "manual-rv01a-100k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 100k: %v", err)
		}

		retRefund := pm.byIdemKey["order-return-refund:"+ordID]
		if retRefund == nil {
			t.Fatalf("expected return refund leg to be created after external 100k settled")
		}
		if retRefund.GetAmountVnd() != 220000 {
			t.Fatalf("return refund leg = %d VND, want 220000 VND (338000 - 100000 manual - 18000 buyer fee)", retRefund.GetAmountVnd())
		}
		if got := pm.committedOn(p1ID, ordID); got != 320000 {
			t.Fatalf("total committed refunds = %d VND, want 320000 VND (manual 100k + return 220k)", got)
		}
	})

	t.Run("SinglePayment_ConcurrentRaceHitsRefundExceedsPaid_RecomputesTo220k", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-01b", "grp-rv1412-01b", "pay-rv1412-01b"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-01B", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-01b", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000, Quantity: 1, LineTotalVND: 320000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-01B", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		// Inject a concurrent 100,000 VND PENDING manual refund right before the first return
		// CreateRefund call so the first CreateRefund(320,000) is guaranteed to hit REFUND_EXCEEDS_PAID.
		raced := false
		var manRefID string
		var createAmounts []int64
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			createAmounts = append(createAmounts, req.GetAmountVnd())
			if !raced && req.GetIdempotencyKey() == "order-return-refund:"+ordID {
				raced = true
				mr, err := pm.handleCreateRefund(ctx, &paymentv1.CreateRefundRequest{
					PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "Concurrent manual 100k", IdempotencyKey: "manual-rv01b-100k",
				})
				if err != nil {
					t.Fatalf("inject concurrent manual refund: %v", err)
				}
				manRefID = mr.GetRefund().GetRefundId()
			}
			return pm.handleCreateRefund(ctx, req)
		}

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		// S1-01: First attempt hit REFUND_EXCEEDS_PAID while concurrent manual 100k was PENDING -> waited without shrinking yet.
		if len(createAmounts) != 1 || createAmounts[0] != 320000 {
			t.Fatalf("CreateRefund sequence while external PENDING = %v, want [320000]", createAmounts)
		}
		// Once concurrent manual 100k settles DONE, recomputes to exact 220,000 VND (preserving 18k buyer fee).
		pm.settle("manual-rv01b-100k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv01b-man", events.PaymentRefundedPayload{
			RefundID: manRefID, PaymentID: p1ID, OrderID: ordID, AmountVND: 100000, IdempotencyKey: "manual-rv01b-100k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 100k: %v", err)
		}

		if len(createAmounts) != 2 || createAmounts[0] != 320000 || createAmounts[1] != 220000 {
			t.Fatalf("CreateRefund sequence = %v, want [320000 (REFUND_EXCEEDS_PAID), 220000]", createAmounts)
		}
		if got := pm.committedOn(p1ID, ordID); got != 320000 {
			t.Fatalf("total committed refunds = %d VND, want 320000 VND", got)
		}
		rrAfter, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if rrAfter.Request.RefundAmountVND != 220000 {
			t.Fatalf("rr.RefundAmountVND = %d, want 220000", rrAfter.Request.RefundAmountVND)
		}
	})

	t.Run("SinglePayment_NonExceedingPendingManual10k_CapsReturnLegAt310k", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-01c", "grp-rv1412-01c", "pay-rv1412-01c"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-01C", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-01c", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000, Quantity: 1, LineTotalVND: 320000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-01C", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 338000})
		// 10k + 320k = 330k <= 338k would NOT trigger REFUND_EXCEEDS_PAID on its own.
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 10000, Reason: "CSKH manual 10k", IdempotencyKey: "manual-rv01c-10k",
		})
		if err != nil {
			t.Fatalf("seed manual 10k: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		// S1-01: Must wait while external 10k is PENDING.
		if retRefund := pm.byIdemKey["order-return-refund:"+ordID]; retRefund != nil {
			t.Fatalf("S1-01: must wait while external 10k is PENDING, got %+v", retRefund)
		}

		pm.settle("manual-rv01c-10k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv01c-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 10000, IdempotencyKey: "manual-rv01c-10k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 10k: %v", err)
		}

		retRefund := pm.byIdemKey["order-return-refund:"+ordID]
		if retRefund == nil || retRefund.GetAmountVnd() != 310000 {
			t.Fatalf("return refund = %+v, want 310000 VND", retRefund)
		}
		if got := pm.committedOn(p1ID, ordID); got != 320000 {
			t.Fatalf("total committed refunds = %d VND, want 320000 VND (manual 10k + return 310k)", got)
		}
	})

	t.Run("SurchargeF11_Manual20kOnP2_ShrinksP2To12kAndCapsAt1002k", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-rv1412-01d", "grp-rv1412-01d", "pay-p1-rv01d", "pay-p2-rv01d", "ch-rv01d"
		surRef := store.AddressSurchargeRefPrefix + chID
		// P1 = 970k, P2 = 50k (total = 1,020k), BUYER fee = 18k -> net cap = 1,002k -> plan [P1: 970k, P2: 32k].
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 970000, 50000, 1020000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-01D", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large F11 return with surcharge and buyer fee", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1020000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 970000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 50000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Approve F11 split return with buyer fee",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		r1Key := "order-return-refund:" + ordID
		r1 := pm.byIdemKey[r1Key]
		if r1 == nil || r1.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("expected R1 PENDING_APPROVAL, got %+v", r1)
		}

		// While R1 awaits approval, admin manually refunds 20,000 VND on P2.
		// Per-payment remaining on P2 is 30,000, but order-wide net cap only allows 1,002,000 - 970,000 - 20,000 = 12,000!
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 20000, Reason: "CSKH manual 20k on P2", IdempotencyKey: "manual-rv01d-20k",
		})
		if err != nil {
			t.Fatalf("manual 20k on P2: %v", err)
		}

		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-rv01d-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 970000,
			IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded: %v", err)
		}
		// S1-01: Must NOT shrink/create R2 while external 20k on P2 is still PENDING.
		if r2 := pm.byIdemKey[r1Key+":"+p2ID]; r2 != nil {
			t.Fatalf("S1-01: must wait on R2 while external 20k on P2 is PENDING, got %+v", r2)
		}
		// Once external 20k on P2 settles DONE, R2 is shrunk to 12,000 VND and created.
		pm.settle("manual-rv01d-20k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv01d-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: "manual-rv01d-20k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 20k: %v", err)
		}

		r2 := pm.byIdemKey[r1Key+":"+p2ID]
		if r2 == nil || r2.GetAmountVnd() != 12000 {
			t.Fatalf("R2 on P2 = %+v, want 12000 VND (NOT 30000 VND)", r2)
		}
		totalCommitted := pm.committedOn(p1ID, ordID) + pm.committedOn(p2ID, surRef)
		if totalCommitted != 1002000 {
			t.Fatalf("total committed refunds = %d VND, want 1002000 VND (970k + 20k + 12k)", totalCommitted)
		}
	})

	t.Run("SurchargeF11_Manual20kOnP2_ExceedingNetCap_DropsP2LegCompletely", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-rv1412-01e", "grp-rv1412-01e", "pay-p1-rv01e", "pay-p2-rv01e", "ch-rv01e"
		surRef := store.AddressSurchargeRefPrefix + chID
		// P1 = 990k, P2 = 30k (total = 1,020k), BUYER fee = 18k -> plan [P1: 990k, P2: 12k].
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 990000, 30000, 1020000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-01E", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large F11 return with buyer fee", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1020000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 990000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 30000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Approve F11 split return with buyer fee",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		r1Key := "order-return-refund:" + ordID
		r1 := pm.byIdemKey[r1Key]

		// Admin manually refunds 20k on P2 while R1 awaits approval -> remaining order net cap is 0!
		if _, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 20000, Reason: "CSKH manual 20k on P2", IdempotencyKey: "manual-rv01e-20k",
		}); err != nil {
			t.Fatalf("manual 20k on P2: %v", err)
		}

		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-rv01e-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000,
			IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded: %v", err)
		}

		if r2 := pm.byIdemKey[r1Key+":"+p2ID]; r2 != nil {
			t.Fatalf("expected NO R2 refund on P2 when net cap already exhausted, got %+v", r2)
		}
	})

	t.Run("SurchargeF11_NonExceedingManual5kOnP2_ShrinksP2To7kBeforeCreateRefund", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-rv1412-01f", "grp-rv1412-01f", "pay-p1-rv01f", "pay-p2-rv01f", "ch-rv01f"
		surRef := store.AddressSurchargeRefPrefix + chID
		// P1 = 990k, P2 = 30k, BUYER fee = 18k -> plan [P1: 990k, P2: 12k].
		// Manual 5k on P2: 5k + 12k = 17k <= 30k would NOT trigger REFUND_EXCEEDS_PAID on P2.
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 990000, 30000, 1020000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-01F", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large F11 return with buyer fee", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1020000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 990000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 30000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Approve F11 split return with buyer fee",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		r1Key := "order-return-refund:" + ordID
		r1 := pm.byIdemKey[r1Key]

		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 5000, Reason: "CSKH manual 5k on P2", IdempotencyKey: "manual-rv01f-5k",
		})
		if err != nil {
			t.Fatalf("manual 5k on P2: %v", err)
		}

		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-rv01f-appr", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000,
			IdempotencyKey: r1Key, Status: "pending",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded: %v", err)
		}
		// S1-01: Must NOT shrink/create R2 while external 5k on P2 is PENDING.
		if r2 := pm.byIdemKey[r1Key+":"+p2ID]; r2 != nil {
			t.Fatalf("S1-01: must wait on R2 while external 5k on P2 is PENDING, got %+v", r2)
		}
		pm.settle("manual-rv01f-5k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv01f-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 5000, IdempotencyKey: "manual-rv01f-5k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 5k: %v", err)
		}

		r2 := pm.byIdemKey[r1Key+":"+p2ID]
		if r2 == nil || r2.GetAmountVnd() != 7000 {
			t.Fatalf("R2 on P2 = %+v, want 7000 VND (1,002k - 990k - 5k)", r2)
		}
		totalCommitted := pm.committedOn(p1ID, ordID) + pm.committedOn(p2ID, surRef)
		if totalCommitted != 1002000 {
			t.Fatalf("total committed refunds = %d VND, want 1002000 VND", totalCommitted)
		}
	})
}

// TestRV1412_Ord02_UnsettledPendingManualRefundDoesNotMarkRefundDone verifies R2-ord-02 (P1):
// an unsettled external PENDING manual refund covering a return must NOT flip RefundDone=true,
// must NOT transition the return to REFUNDED, and must NOT complete a partial-return order with
// full reward coins or skip ReleasePromotionShop. Once the external refund settles it finalizes
// cleanly as RETURNED+REFUNDED (with ReleasePromotionShop); if it fails, the watchdog creates the leg.
func TestRV1412_Ord02_UnsettledPendingManualRefundDoesNotMarkRefundDone(t *testing.T) {
	t.Run("SinglePayment_PartialReturn_PendingManual200k_WaitsThenReturnsOnSettle", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-02a", "grp-rv1412-02a", "pay-rv1412-02a"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-02A", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-02A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 100000, ReturnFeeBearer: "SELLER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "CSKH manual full 200k", IdempotencyKey: "manual-rv02a-200k",
		})
		if err != nil {
			t.Fatalf("seed manual full refund: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		// While manual 200k is STILL PENDING: return MUST remain REFUNDING with RefundDone=false,
		// RefundAmountVND preserved (100k), order stays RETURN_REQUESTED, and NO order.completed emitted.
		rrMid, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone {
			t.Fatalf("while manual PENDING: return = (status=%s, refund_done=%v), want (REFUNDING, false)",
				rrMid.Request.Status, rrMid.Request.RefundDone)
		}
		if rrMid.Request.RefundAmountVND != 100000 {
			t.Fatalf("while manual PENDING: rr.RefundAmountVND = %d, want preserved 100000", rrMid.Request.RefundAmountVND)
		}
		if ordMid.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("while manual PENDING: order.status = %s, want RETURN_REQUESTED", ordMid.Order.Status)
		}
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				t.Fatalf("unexpected order.completed emitted while manual refund still PENDING: %s", string(ev.PayloadJSON))
			}
		}

		// Watchdog tick while manual 200k is STILL PENDING must keep waiting safely.
		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns while PENDING: %v", err)
		}
		rrStill, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if rrStill.Request.Status != "REFUNDING" || rrStill.Request.RefundDone {
			t.Fatalf("after watchdog while PENDING: return = (status=%s, refund_done=%v), want (REFUNDING, false)",
				rrStill.Request.Status, rrStill.Request.RefundDone)
		}

		// Now the external 200k manual refund settles -> order becomes RETURNED (NOT COMPLETED),
		// ReleasePromotionShop runs, and return becomes REFUNDED.
		pm.settle("manual-rv02a-200k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02a-man-done", events.PaymentRefundedPayload{
			RefundID:       manResp.GetRefund().GetRefundId(),
			PaymentID:      p1ID,
			OrderID:        ordID,
			AmountVND:      200000,
			IdempotencyKey: "manual-rv02a-200k",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled manual 200k: %v", err)
		}

		rrDone, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.RefundDone || !rrDone.Request.PromoReleased {
			t.Fatalf("after settle: return = (status=%s, refund_done=%v, promo_released=%v), want (REFUNDED, true, true)",
				rrDone.Request.Status, rrDone.Request.RefundDone, rrDone.Request.PromoReleased)
		}
		if ordDone.Order.Status != "RETURNED" || ordDone.Order.RefundedVND != 200000 || ordDone.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("after settle: order = (status=%s, refunded=%d, pay=%s), want (RETURNED, 200000, REFUNDED)",
				ordDone.Order.Status, ordDone.Order.RefundedVND, ordDone.Order.PaymentStatus)
		}
		if len(h.promo.releaseShopCalls) != 1 {
			t.Fatalf("expected 1 ReleasePromotionShop call on full refund, got %d", len(h.promo.releaseShopCalls))
		}
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				t.Fatalf("order.completed must NOT be emitted when 100%% refunded: %s", string(ev.PayloadJSON))
			}
		}
	})

	t.Run("SinglePayment_PartialReturn_PendingManualFails_WatchdogCreates100kLeg", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-02f", "grp-rv1412-02f", "pay-rv1412-02f"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-02F", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-02F", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 100000, ReturnFeeBearer: "SELLER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		if _, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "CSKH manual 200k", IdempotencyKey: "manual-rv02f-200k",
		}); err != nil {
			t.Fatalf("seed manual refund: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		// External manual refund fails -> frees cap -> watchdog creates the 100k return leg!
		pm.byIdemKey["manual-rv02f-200k"].Status = paymentv1.RefundStatus_REFUND_STATUS_FAILED
		if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
			t.Fatalf("ScanRefundingReturns after manual FAILED: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		if retRef == nil || retRef.GetAmountVnd() != 100000 {
			t.Fatalf("expected 100k return leg created after manual FAILED, got %+v", retRef)
		}

		// Settle the 100k return leg -> order completes for kept 100k item with coins_reward=1000.
		pm.settle("order-return-refund:" + ordID)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02f-ret-done", events.PaymentRefundedPayload{
			RefundID: retRef.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 100000,
			IdempotencyKey: "order-return-refund:" + ordID,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled return 100k: %v", err)
		}
		rrDone, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || ordDone.Order.Status != "COMPLETED" {
			t.Fatalf("after 100k partial settle: return=%s order=%s, want REFUNDED/COMPLETED", rrDone.Request.Status, ordDone.Order.Status)
		}
		var completedCoins int64 = -1
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				var p events.OrderCompletedPayload
				_ = json.Unmarshal(ev.PayloadJSON, &p)
				completedCoins = p.CoinsReward
			}
		}
		if completedCoins != 1000 {
			t.Fatalf("coins_reward for kept 100k item = %d, want 1000", completedCoins)
		}
	})

	t.Run("SurchargeOrder_PartialReturn_PendingManualP1P2_WaitsUntilBothSettle", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-rv1412-02b", "grp-rv1412-02b", "pay-p1-rv02b", "pay-p2-rv02b", "ch-rv02b"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 150000, 50000, 100000)
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-02B", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "item-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "p-a", ProductName: "Item A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
				{ID: "item-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "p-b", ProductName: "Item B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-02B", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return on surcharge order", ItemsJSON: []byte(`[{"order_item_id":"item-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 100000, ReturnFeeBearer: "SELLER",
			CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 150000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 50000})
		m1, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 150000, Reason: "manual P1", IdempotencyKey: "manual-rv02b-p1",
		})
		if err != nil {
			t.Fatalf("manual P1: %v", err)
		}
		m2, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 50000, Reason: "manual P2", IdempotencyKey: "manual-rv02b-p2",
		})
		if err != nil {
			t.Fatalf("manual P2: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		rrMid, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone || ordMid.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("while P1+P2 manual PENDING: return=(%s, done=%v) order=%s, want REFUNDING/false/RETURN_REQUESTED",
				rrMid.Request.Status, rrMid.Request.RefundDone, ordMid.Order.Status)
		}

		// Settle P1 ONLY while P2 is still PENDING -> MUST STILL wait!
		pm.settle("manual-rv02b-p1")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02b-p1", events.PaymentRefundedPayload{
			RefundID: m1.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 150000, IdempotencyKey: "manual-rv02b-p1",
		}); err != nil {
			t.Fatalf("settle P1: %v", err)
		}
		rrAfterP1, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordAfterP1, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrAfterP1.Request.Status != "REFUNDING" || ordAfterP1.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("while P2 still PENDING: return=%s order=%s, want REFUNDING/RETURN_REQUESTED",
				rrAfterP1.Request.Status, ordAfterP1.Order.Status)
		}

		// Settle P2 -> both settled (200k == 200k) -> ReleasePromotionShop, order RETURNED, return REFUNDED!
		pm.settle("manual-rv02b-p2")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02b-p2", events.PaymentRefundedPayload{
			RefundID: m2.GetRefund().GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 50000, IdempotencyKey: "manual-rv02b-p2",
		}); err != nil {
			t.Fatalf("settle P2: %v", err)
		}
		rrDone, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.PromoReleased || ordDone.Order.Status != "RETURNED" {
			t.Fatalf("after P1+P2 settle: return=(%s, promo=%v) order=%s, want REFUNDED/true/RETURNED",
				rrDone.Request.Status, rrDone.Request.PromoReleased, ordDone.Order.Status)
		}
	})

	t.Run("SinglePayment_FullReturn_PendingManual200k_WaitsUntilSettle", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-02c", "grp-rv1412-02c", "pay-rv1412-02c"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-02C", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-c", OrderID: ordID, SKUID: "SKU-C", ProductID: "P-C", ProductName: "C", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-02C", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Full return", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 200000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "CSKH manual full 200k", IdempotencyKey: "manual-rv02c-200k",
		})
		if err != nil {
			t.Fatalf("seed manual full refund: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		rrMid, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone {
			t.Fatalf("full return while manual PENDING: status=%s refund_done=%v, want REFUNDING/false",
				rrMid.Request.Status, rrMid.Request.RefundDone)
		}

		pm.settle("manual-rv02c-200k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02c-done", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: "manual-rv02c-200k",
		}); err != nil {
			t.Fatalf("settle manual 200k: %v", err)
		}
		rrDone, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || ordDone.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("full return after settle: return=%s order.pay=%s, want REFUNDED/REFUNDED",
				rrDone.Request.Status, ordDone.Order.PaymentStatus)
		}
	})

	t.Run("SurchargeF11_Leg0Done_Leg1CoveredByPendingManualOnP2_WaitsUntilSettle", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-rv1412-02d", "grp-rv1412-02d", "pay-p1-rv02d", "pay-p2-rv02d", "ch-rv02d"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 990000, 20000, 1010000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-02D", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large F11 return", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1010000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 990000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve F11 split return",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		r1Key := "order-return-refund:" + ordID
		r1 := pm.byIdemKey[r1Key]

		// Full 20k manual refund on P2 is STILL PENDING (unsettled!).
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 20000, Reason: "CSKH manual 20k PENDING", IdempotencyKey: "manual-rv02d-20k",
		})
		if err != nil {
			t.Fatalf("manual 20k on P2: %v", err)
		}

		// Checker approves and R1 settles (DONE) while manual 20k on P2 is STILL PENDING.
		pm.settle(r1Key)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02d-r1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000, IdempotencyKey: r1Key,
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}

		rrMid, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone {
			t.Fatalf("while P2 manual 20k PENDING: return = (status=%s, refund_done=%v), want (REFUNDING, false)",
				rrMid.Request.Status, rrMid.Request.RefundDone)
		}

		// Once P2 manual 20k settles -> return drops Leg 1 cleanly and becomes REFUNDED.
		pm.settle("manual-rv02d-20k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02d-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: "manual-rv02d-20k",
		}); err != nil {
			t.Fatalf("settle manual 20k: %v", err)
		}
		rrDone, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || ordDone.Order.RefundedVND != 1010000 || ordDone.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("after P2 manual settle: return=%s order=(refunded=%d, pay=%s), want REFUNDED/(1010000, REFUNDED)",
				rrDone.Request.Status, ordDone.Order.RefundedVND, ordDone.Order.PaymentStatus)
		}
	})

	t.Run("SinglePayment_SyncDoneLegDeferredWhileExternalPending_CompletesAfterExternalSettles", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-02e", "grp-rv1412-02e", "pay-rv1412-02e"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-02E", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-02E", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 100000, ReturnFeeBearer: "SELLER",
			CreatedAt: now, UpdatedAt: now,
		})

		// External 150k manual refund is PENDING; return's own reduced 50k leg settles synchronously DONE.
		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 150000, Reason: "CSKH manual 150k PENDING", IdempotencyKey: "manual-rv02e-150k",
		})
		if err != nil {
			t.Fatalf("seed manual 150k: %v", err)
		}
		pm.defaultState = paymentv1.RefundStatus_REFUND_STATUS_DONE
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		// Return's 50k leg is DONE, yet external 150k is still PENDING -> MUST defer RefundDone
		// and NOT prematurely complete the order with 150k kept!
		rrMid, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordMid, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrMid.Request.Status != "REFUNDING" || rrMid.Request.RefundDone || ordMid.Order.Status != "RETURN_REQUESTED" {
			t.Fatalf("while external 150k PENDING: return=(%s, done=%v) order=%s, want REFUNDING/false/RETURN_REQUESTED",
				rrMid.Request.Status, rrMid.Request.RefundDone, ordMid.Order.Status)
		}
		// FindRefundingReturnRequests MUST include this deferred all-settled return so watchdog can recover it.
		foundIDs, err := h.store.FindRefundingReturnRequests(context.Background(), 20)
		if err != nil {
			t.Fatalf("FindRefundingReturnRequests: %v", err)
		}
		found := false
		for _, id := range foundIDs {
			if id == "rr-"+ordID {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("expected FindRefundingReturnRequests to include deferred return %s, got %v", "rr-"+ordID, foundIDs)
		}

		// S1-01: While external 150k is PENDING, return MUST wait without creating a shrunk 50k leg yet!
		if retRef := pm.byIdemKey["order-return-refund:"+ordID]; retRef != nil {
			t.Fatalf("S1-01: expected no return leg created while external 150k is PENDING, got %+v", retRef)
		}
		pm.settle("manual-rv02e-150k")
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rv02e-man", events.PaymentRefundedPayload{
			RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 150000, IdempotencyKey: "manual-rv02e-150k",
		}); err != nil {
			t.Fatalf("settle manual 150k: %v", err)
		}
		retRef := pm.byIdemKey["order-return-refund:"+ordID]
		if retRef == nil || retRef.GetAmountVnd() != 50000 {
			t.Fatalf("expected 50k return leg after external 150k settled, got %+v", retRef)
		}
		rrDone, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		ordDone, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if rrDone.Request.Status != "REFUNDED" || !rrDone.Request.PromoReleased || ordDone.Order.Status != "RETURNED" {
			t.Fatalf("after external 150k settle: return=(%s, promo=%v) order=%s, want REFUNDED/true/RETURNED",
				rrDone.Request.Status, rrDone.Request.PromoReleased, ordDone.Order.Status)
		}
	})
}

// TestRV1412_Ord03_AbortedSurchargeFailedRefundRetriesWithNewKey verifies R2-ord-03 (P2):
// when CreateRefund returns gRPC OK with REFUND_STATUS_FAILED on an aborted paid surcharge,
// refundAddressChangeSurcharge MUST NOT mark surcharge_refund_done=true; the next watchdog
// retry MUST select a fresh `:r<n>` idempotency key when the previous key is attached to a FAILED refund.
func TestRV1412_Ord03_AbortedSurchargeFailedRefundRetriesWithNewKey(t *testing.T) {
	seedAbortedSurcharge := func(t *testing.T, h *testHarness, ordID, grpID, chID, p2ID string, now time.Time) {
		t.Helper()
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "ZALOPAY",
				PaymentID: "pay-main-" + ordID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-" + strings.ToUpper(ordID), CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "CONFIRMED", PaymentMethod: "ZALOPAY", PaymentID: "pay-main-" + ordID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 180000, ShippingFeeVND: 20000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-" + ordID, OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 180000, EffectiveUnitPriceVND: 180000, Quantity: 1, LineTotalVND: 180000},
			},
		)
		ctx := context.Background()
		opened, err := h.store.OpenOrderAddressChange(ctx, store.OpenAddressChangeParams{
			ID: chID, OrderID: ordID, BuyerID: "buyer-1", IdempotencyKey: "idem-" + chID, RequestHash: "h-" + chID,
			NewAddressJSON: []byte(`{"recipient_name":"B","recipient_phone":"0912345678","province_code":"01","ward_code":"00001","street_address":"1 A"}`),
			CarrierCode:    "ghn", ServiceCode: "standard",
			ExpectedOldShippingFeeVND: 20000, ExpectedOldTotalPayable: 200000,
			NewShippingFeeVND: 40000, AppliedShippingFeeVND: 40000, NewTotalPayableVND: 220000,
			FeeAdjusted: true, InitialState: store.AddressChangeStateAwaitingSurcharge,
			NeedsSurchargePayment: true, SurchargeAmountVND: 20000, SurchargePaymentMethod: "ZALOPAY",
			ClaimToken: "tok-" + chID, LeaseDuration: time.Minute, Now: now.Add(-2 * time.Minute),
		})
		if err != nil {
			t.Fatalf("OpenOrderAddressChange: %v", err)
		}
		exp := now.Add(-time.Minute)
		if _, err := h.store.SaveAddressChangeSurchargePayment(ctx, store.SaveAddressChangeSurchargeParams{
			ChangeID: opened.Change.ID, OrderID: ordID, ExpectedClaimToken: "tok-" + chID,
			SurchargePaymentID: p2ID, SurchargePaymentMethod: "ZALOPAY", SurchargeExpiresAt: &exp,
			ReleaseLease: false, Now: now.Add(-2 * time.Minute),
		}); err != nil {
			t.Fatalf("SaveAddressChangeSurchargePayment: %v", err)
		}
		if _, err := h.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID: opened.Change.ID, ExpectedClaimToken: "tok-" + chID, State: store.AddressChangeStateAborted,
			SurchargePaid: true, SurchargePaymentID: p2ID, AbortCode: "ORDER_CANCELLED", LastError: "aborted after paid",
			ClaimedUntil: nil, ClaimToken: "", Now: now.Add(-time.Minute),
		}); err != nil {
			t.Fatalf("AdvanceAddressChangeState ABORTED: %v", err)
		}
	}

	t.Run("FailedOnBaseKey_NotMarkedDone_RetriesWithR1AndCompletes", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		h.svc.nowFn = func() time.Time { return now }
		const ordID, grpID, chID, p2ID = "ord-rv1412-03a", "grp-rv1412-03a", "ch-rv1412-03a", "pay-sur-rv03a"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedAbortedSurcharge(t, h, ordID, grpID, chID, p2ID, now)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		baseKey := "address-surcharge-refund:" + chID
		var seenKeys []string
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			seenKeys = append(seenKeys, req.GetIdempotencyKey())
			// Simulate ZaloPay immediate rejection on attempt 0 (base key): stored as FAILED, returned gRPC OK.
			if req.GetIdempotencyKey() == baseKey {
				pm.defaultState = paymentv1.RefundStatus_REFUND_STATUS_FAILED
			} else {
				pm.defaultState = paymentv1.RefundStatus_REFUND_STATUS_DONE
			}
			return pm.handleCreateRefund(ctx, req)
		}

		// Tick 1: base key returns OK + REFUND_STATUS_FAILED -> MUST NOT set surcharge_refund_done=true.
		ctx := context.Background()
		if _, err := h.svc.ScanPendingAddressChanges(ctx); err != nil {
			t.Fatalf("ScanPendingAddressChanges tick 1: %v", err)
		}
		ch1, err := h.store.GetOrderAddressChangeByID(ctx, chID)
		if err != nil {
			t.Fatalf("GetOrderAddressChangeByID tick 1: %v", err)
		}
		if ch1.SurchargeRefundDone {
			t.Fatalf("tick 1: CreateRefund returned REFUND_STATUS_FAILED, yet surcharge_refund_done became true")
		}
		if ch1.Attempts != 1 {
			t.Fatalf("tick 1: expected attempts=1 after backoff release, got %d", ch1.Attempts)
		}
		if len(seenKeys) != 1 || seenKeys[0] != baseKey {
			t.Fatalf("tick 1 keys = %v, want [%s]", seenKeys, baseKey)
		}

		// Tick 2 (after backoff): sees base key is FAILED in ListRefunds -> MUST retry with `:r1` and succeed!
		h.svc.nowFn = func() time.Time { return now.Add(10 * time.Minute) }
		handled2, err := h.svc.ScanPendingAddressChanges(ctx)
		if err != nil {
			t.Fatalf("ScanPendingAddressChanges tick 2: %v", err)
		}
		if handled2 != 1 {
			t.Fatalf("tick 2 handled = %d, want 1", handled2)
		}
		ch2, err := h.store.GetOrderAddressChangeByID(ctx, chID)
		if err != nil {
			t.Fatalf("GetOrderAddressChangeByID tick 2: %v", err)
		}
		if !ch2.SurchargeRefundDone {
			t.Fatalf("tick 2: expected surcharge_refund_done=true after :r1 succeeded")
		}
		wantR1 := baseKey + ":r1"
		if len(seenKeys) != 2 || seenKeys[1] != wantR1 {
			t.Fatalf("seen idempotency keys = %v, want [%s %s]", seenKeys, baseKey, wantR1)
		}
		if pm.committedOn(p2ID, surRef) != 20000 {
			t.Fatalf("committed refund on P2 = %d, want 20000", pm.committedOn(p2ID, surRef))
		}

		// Tick 3: already done -> 0 additional CreateRefund calls.
		h.svc.nowFn = func() time.Time { return now.Add(20 * time.Minute) }
		handled3, err := h.svc.ScanPendingAddressChanges(ctx)
		if err != nil || handled3 != 0 || len(seenKeys) != 2 {
			t.Fatalf("tick 3 = (handled=%d, err=%v, keys=%v), want (0, nil, 2 keys)", handled3, err, seenKeys)
		}
	})

	t.Run("MinimalMockWithoutListRefunds_AlreadyExistedFailedAdvancesToR1", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		h.svc.nowFn = func() time.Time { return now }
		const ordID, grpID, chID, p2ID = "ord-rv1412-03b", "grp-rv1412-03b", "ch-rv1412-03b", "pay-sur-rv03b"
		seedAbortedSurcharge(t, h, ordID, grpID, chID, p2ID, now)

		baseKey := "address-surcharge-refund:" + chID
		baseCalls := 0
		var seenKeys []string
		// Intentionally leave h.payment.onListRefunds nil to verify AlreadyExisted fallback.
		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			seenKeys = append(seenKeys, req.GetIdempotencyKey())
			if req.GetIdempotencyKey() == baseKey {
				baseCalls++
				return &paymentv1.CreateRefundResponse{
					Refund: &paymentv1.Refund{
						RefundId: "ref-failed-base", PaymentId: req.GetPaymentId(), OrderId: req.GetOrderId(),
						AmountVnd: req.GetAmountVnd(), IdempotencyKey: req.GetIdempotencyKey(),
						Status: paymentv1.RefundStatus_REFUND_STATUS_FAILED,
					},
					AlreadyExisted: baseCalls > 1,
				}, nil
			}
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId: "ref-ok-r1", PaymentId: req.GetPaymentId(), OrderId: req.GetOrderId(),
					AmountVnd: req.GetAmountVnd(), IdempotencyKey: req.GetIdempotencyKey(),
					Status: paymentv1.RefundStatus_REFUND_STATUS_PENDING,
				},
			}, nil
		}

		ctx := context.Background()
		if _, err := h.svc.ScanPendingAddressChanges(ctx); err != nil {
			t.Fatalf("tick 1: %v", err)
		}
		ch1, _ := h.store.GetOrderAddressChangeByID(ctx, chID)
		if ch1.SurchargeRefundDone {
			t.Fatalf("tick 1 must not mark surcharge_refund_done=true on FAILED")
		}

		h.svc.nowFn = func() time.Time { return now.Add(10 * time.Minute) }
		if _, err := h.svc.ScanPendingAddressChanges(ctx); err != nil {
			t.Fatalf("tick 2: %v", err)
		}
		ch2, _ := h.store.GetOrderAddressChangeByID(ctx, chID)
		if !ch2.SurchargeRefundDone {
			t.Fatalf("tick 2 must mark surcharge_refund_done=true after :r1 succeeds")
		}
		if len(seenKeys) < 2 || seenKeys[len(seenKeys)-1] != baseKey+":r1" {
			t.Fatalf("expected final key %s, got %v", baseKey+":r1", seenKeys)
		}
	})

	t.Run("LegacyManualRefund_RefundExceedsPaid_ClosesCleanlyViaListRefunds", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		h.svc.nowFn = func() time.Time { return now }
		const ordID, grpID, chID, p2ID = "ord-rv1412-03c", "grp-rv1412-03c", "ch-rv1412-03c", "pay-sur-rv03c"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedAbortedSurcharge(t, h, ordID, grpID, chID, p2ID, now)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		// CSKH already manually refunded the aborted surcharge under a different idempotency key.
		if _, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p2ID, OrderId: surRef, AmountVnd: 20000, Reason: "CSKH manual refund", IdempotencyKey: "manual-rv03c-20k",
		}); err != nil {
			t.Fatalf("seed manual refund: %v", err)
		}
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onListRefunds = pm.handleListRefunds
		h.payment.onCreateRefund = pm.handleCreateRefund

		ctx := context.Background()
		handled, err := h.svc.ScanPendingAddressChanges(ctx)
		if err != nil || handled != 1 {
			t.Fatalf("ScanPendingAddressChanges = (%d, %v), want (1, nil)", handled, err)
		}
		chAfter, _ := h.store.GetOrderAddressChangeByID(ctx, chID)
		if !chAfter.SurchargeRefundDone {
			t.Fatalf("expected surcharge_refund_done=true when already manually refunded")
		}
	})
}

// TestRV1412_Ord04_CompletedOrderClawbackRunsWhenBuyerFeeWithheld verifies R2-ord-04 (P3):
// when a COMPLETED order has PaymentStatus flipped to REFUNDED by T38 (refunded_vnd +
// buyer_fee_withheld_vnd >= total_payable_vnd), clawbackCompletedOrderRewardOnRefund MUST
// invoke Promotion.ReleasePromotionShop(clawback_only=true), while true partial refunds below
// TotalPayableVND still skip clawback.
func TestRV1412_Ord04_CompletedOrderClawbackRunsWhenBuyerFeeWithheld(t *testing.T) {
	t.Run("PostSettlementManualRefundCompletesOrderWithBuyerFee_TriggersClawback", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-04a", "grp-rv1412-04a", "pay-rv1412-04a"

		withheld := int64(20000)
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-04A", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "COMPLETED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 100000,
				SettlementRefundedVND: 100000, SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 120000, EffectiveUnitPriceVND: 120000, Quantity: 1, LineTotalVND: 120000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 80000, EffectiveUnitPriceVND: 80000, Quantity: 1, LineTotalVND: 80000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-04A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "REFUNDED", GoodsReceived: true, RefundDone: true, RefundID: "ref-ret-04a",
			RefundAmountVND: 100000, ReturnFeeVND: 20000, ReturnFeeBearer: "BUYER", BuyerFeeWithheldVND: &withheld,
			CreatedAt: now, UpdatedAt: now,
		})
		_, _ = h.store.RecordPaymentRefunded(context.Background(), store.PaymentRefundedParams{
			EventID: "ev-prior-04a", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: p1ID, OrderID: ordID, RefundID: "ref-ret-04a", AmountVND: 0, Reason: "Prior return refund marker",
		})

		isPost := true
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-manual-80k-04a", events.PaymentRefundedPayload{
			RefundID: "ref-manual-80k", PaymentID: p1ID, OrderID: ordID, AmountVND: 80000,
			Reason: "Post-settlement manual refund of remaining 80k", IsPostSettlement: &isPost,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled: %v", err)
		}

		ordAfter, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if ordAfter.Order.PaymentStatus != "REFUNDED" || ordAfter.Order.RefundedVND != 180000 {
			t.Fatalf("order after 80k manual = (pay=%s, refunded=%d), want (REFUNDED, 180000)",
				ordAfter.Order.PaymentStatus, ordAfter.Order.RefundedVND)
		}
		if len(h.promo.releaseShopCalls) != 1 {
			t.Fatalf("expected 1 ReleasePromotionShop(clawback_only=true) call, got %d", len(h.promo.releaseShopCalls))
		}
		call := h.promo.releaseShopCalls[0]
		if call.GetOrderId() != grpID || call.GetShopId() != "shop-1" || call.GetSubOrderId() != ordID || !call.GetClawbackOnly() {
			t.Fatalf("unexpected ReleasePromotionShop call: %+v", call)
		}
	})

	t.Run("PartialManualRefundStillBelowTotal_DoesNotClawback", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-04b", "grp-rv1412-04b", "pay-rv1412-04b"

		withheld := int64(20000)
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-RV1412-04B", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "COMPLETED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 100000,
				SettlementRefundedVND: 100000, SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "P-A", ProductName: "A", UnitPriceVND: 120000, EffectiveUnitPriceVND: 120000, Quantity: 1, LineTotalVND: 120000},
				{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "P-B", ProductName: "B", UnitPriceVND: 80000, EffectiveUnitPriceVND: 80000, Quantity: 1, LineTotalVND: 80000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-RV1412-04B", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Partial return", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
			Status: "REFUNDED", GoodsReceived: true, RefundDone: true, RefundID: "ref-ret-04b",
			RefundAmountVND: 100000, ReturnFeeVND: 20000, ReturnFeeBearer: "BUYER", BuyerFeeWithheldVND: &withheld,
			CreatedAt: now, UpdatedAt: now,
		})
		_, _ = h.store.RecordPaymentRefunded(context.Background(), store.PaymentRefundedParams{
			EventID: "ev-prior-04b", EventType: events.SubjectPaymentRefundSettled,
			PaymentID: p1ID, OrderID: ordID, RefundID: "ref-ret-04b", AmountVND: 0, Reason: "Prior return refund marker",
		})

		isPost := true
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-manual-50k-04b", events.PaymentRefundedPayload{
			RefundID: "ref-manual-50k", PaymentID: p1ID, OrderID: ordID, AmountVND: 50000,
			Reason: "Post-settlement partial goodwill 50k", IsPostSettlement: &isPost,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled: %v", err)
		}

		ordAfter, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if ordAfter.Order.PaymentStatus != "SUCCEEDED" || ordAfter.Order.RefundedVND != 150000 {
			t.Fatalf("order after 50k manual = (pay=%s, refunded=%d), want (SUCCEEDED, 150000)",
				ordAfter.Order.PaymentStatus, ordAfter.Order.RefundedVND)
		}
		if len(h.promo.releaseShopCalls) != 0 {
			t.Fatalf("expected 0 ReleasePromotionShop calls when 150k + 20k < 200k, got %d", len(h.promo.releaseShopCalls))
		}
	})
}
