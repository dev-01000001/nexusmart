package service

import (
	"context"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
)

// TestT38_BuyerFeeReturn_VietQRAsyncAndSyncDoneEndToEnd reproduces the L-38 audit scenario
// through OrderService (ConfirmReturnReceived + HandlePaymentRefunded/HandlePaymentRefundSettled),
// covering async VietQR settlement (order 2a), synchronous REFUND_STATUS_DONE followed by
// payment.refund_settled (order 2b), multi-shop checkout group sync, and idempotent replays.
func TestT38_BuyerFeeReturn_VietQRAsyncAndSyncDoneEndToEnd(t *testing.T) {
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)

	t.Run("VietQR_AsyncSettle_338kMinus18kBuyerFee_MarksOrderAndGroupRefunded", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ordID := "ord-t38-vietqr-338k"
		grpID := "grp-t38-vietqr-338k"
		payID := "pay-t38-vietqr-338k"
		retID := "rr-t38-vietqr-338k"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: payID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T38-VQR1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: payID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{{
				ID: "it-t38-1", OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1",
				ProductName: "Áo khoác", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000,
				Quantity: 1, LineTotalVND: 320000,
			}},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-VQR1", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Đổi ý", Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		// VietQR CreateRefund starts PENDING awaiting bank transfer settlement.
		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "rf-t38-vqr-1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		confResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: retID,
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if confResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("status after PENDING refund = %v, want REFUNDING", confResp.GetReturnRequest().GetStatus())
		}
		// While REFUNDING (awaiting transfer), payment_status MUST stay SUCCEEDED.
		midOrd, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails mid: %v", err)
		}
		if midOrd.Order.Status != "RETURNED" || midOrd.Order.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("mid order = (%q, %q), want (RETURNED, SUCCEEDED)", midOrd.Order.Status, midOrd.Order.PaymentStatus)
		}
		midGrp, err := h.store.GetCheckoutGroupByID(context.Background(), grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID mid: %v", err)
		}
		if midGrp.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("mid group.payment_status = %q, want SUCCEEDED", midGrp.PaymentStatus)
		}

		// Settle the 320,000 VND VietQR refund -> payment.refund_settled arrives.
		settlePayload := events.PaymentRefundedPayload{
			RefundID:       "rf-t38-vqr-1",
			PaymentID:      payID,
			OrderID:        ordID,
			AmountVND:      320000,
			Reason:         "Order return refund",
			Status:         "done",
			IdempotencyKey: "order-return-refund:" + ordID,
		}
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-t38-vqr-settle", settlePayload); err != nil {
			t.Fatalf("HandlePaymentRefundSettled: %v", err)
		}

		finalRet, err := h.store.GetReturnRequest(context.Background(), retID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest final: %v", err)
		}
		if finalRet.Request.Status != "REFUNDED" {
			t.Fatalf("final return status = %q, want REFUNDED", finalRet.Request.Status)
		}
		finalOrd, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails final: %v", err)
		}
		if finalOrd.Order.Status != "RETURNED" || finalOrd.Order.RefundedVND != 320000 || finalOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("final order = (status=%q, refunded=%d, pay=%q), want (RETURNED, 320000, REFUNDED)",
				finalOrd.Order.Status, finalOrd.Order.RefundedVND, finalOrd.Order.PaymentStatus)
		}
		finalGrp, err := h.store.GetCheckoutGroupByID(context.Background(), grpID)
		if err != nil {
			t.Fatalf("GetCheckoutGroupByID final: %v", err)
		}
		if finalGrp.PaymentStatus != "REFUNDED" {
			t.Fatalf("final group.payment_status = %q, want REFUNDED", finalGrp.PaymentStatus)
		}

		// Duplicate settlement delivery must be idempotent (no extra timeline/outbox/promo calls).
		tlCount := len(finalOrd.Timeline)
		outboxCount := len(h.store.OutboxEvents())
		promoCalls := len(h.promo.releaseShopCalls)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-t38-vqr-settle", settlePayload); err != nil {
			t.Fatalf("duplicate HandlePaymentRefundSettled: %v", err)
		}
		dupOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if dupOrd.Order.PaymentStatus != "REFUNDED" || dupOrd.Order.RefundedVND != 320000 ||
			len(dupOrd.Timeline) != tlCount || len(h.store.OutboxEvents()) != outboxCount || len(h.promo.releaseShopCalls) != promoCalls {
			t.Fatalf("duplicate settlement mutated state: pay=%q refunded=%d tl=%d/%d outbox=%d/%d promo=%d/%d",
				dupOrd.Order.PaymentStatus, dupOrd.Order.RefundedVND,
				len(dupOrd.Timeline), tlCount, len(h.store.OutboxEvents()), outboxCount,
				len(h.promo.releaseShopCalls), promoCalls)
		}
	})

	t.Run("SyncDoneRefund_ThenLatePaymentRefundSettled_Order2b", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ordID := "ord-t38-sync-done"
		grpID := "grp-t38-sync-done"
		payID := "pay-t38-sync-done"
		retID := "rr-t38-sync-done"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "ZALOPAY",
				PaymentID: payID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 338000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T38-ZLP1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "ZALOPAY", PaymentID: payID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{{
				ID: "it-t38-z1", OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1",
				ProductName: "Áo khoác", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000,
				Quantity: 1, LineTotalVND: 320000,
			}},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-T38-ZLP1", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Đổi ý", Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		// Sync DONE refund (e.g. ZaloPay instant refund): return reaches REFUNDED BEFORE NATS payment.refund_settled.
		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "rf-t38-zlp-1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_DONE,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		confResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: retID,
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived sync DONE: %v", err)
		}
		if confResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("sync DONE return status = %v, want REFUNDED", confResp.GetReturnRequest().GetStatus())
		}

		// Late NATS payment.refund_settled arrives after return is already REFUNDED (order 2b).
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-t38-zlp-late", events.PaymentRefundedPayload{
			RefundID:       "rf-t38-zlp-1",
			PaymentID:      payID,
			OrderID:        ordID,
			AmountVND:      320000,
			Reason:         "Order return refund",
			Status:         "done",
			IdempotencyKey: "order-return-refund:" + ordID,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled late: %v", err)
		}

		finalOrd, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
		if finalOrd.Order.Status != "RETURNED" || finalOrd.Order.RefundedVND != 320000 || finalOrd.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("sync DONE final order = (status=%q, refunded=%d, pay=%q), want (RETURNED, 320000, REFUNDED)",
				finalOrd.Order.Status, finalOrd.Order.RefundedVND, finalOrd.Order.PaymentStatus)
		}
		finalGrp, _ := h.store.GetCheckoutGroupByID(context.Background(), grpID)
		if finalGrp.PaymentStatus != "REFUNDED" {
			t.Fatalf("sync DONE final group.payment_status = %q, want REFUNDED", finalGrp.PaymentStatus)
		}
	})

	t.Run("MultiShopGroup_OnlyMarksGroupRefundedWhenAllPayableSubOrdersRefunded", func(t *testing.T) {
		h := newTestHarness()
		seller1Ctx := ctxWithUser("seller-1", "seller", "shop-1")
		grpID := "grp-t38-multi"
		ord1ID := "ord-t38-multi-1"
		ord2ID := "ord-t38-multi-2"
		payID := "pay-t38-multi"
		ret1ID := "rr-t38-multi-1"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: payID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 538000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ord1ID, OrderCode: "NM-T38-M1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: payID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 320000, ShippingFeeVND: 18000, TotalPayableVND: 338000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{{
				ID: "it-m1", OrderID: ord1ID, SKUID: "sku-m1", ProductID: "p-m1",
				ProductName: "Item 1", UnitPriceVND: 320000, EffectiveUnitPriceVND: 320000,
				Quantity: 1, LineTotalVND: 320000,
			}},
		)
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: payID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 538000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ord2ID, OrderCode: "NM-T38-M2", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-2",
				Status: "DELIVERED", PaymentMethod: "VIETQR", PaymentID: payID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, ShippingFeeVND: 0, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{{
				ID: "it-m2", OrderID: ord2ID, SKUID: "sku-m2", ProductID: "p-m2",
				ProductName: "Item 2", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000,
				Quantity: 1, LineTotalVND: 200000,
			}},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: ret1ID, OrderID: ord1ID, OrderCode: "NM-T38-M1", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Đổi ý", Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 338000, ReturnFeeVND: 18000, ReturnFeeBearer: "BUYER",
			CreatedAt: now, UpdatedAt: now,
		})

		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "rf-t38-m1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}
		if _, err := h.svc.ConfirmReturnReceived(seller1Ctx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: ret1ID}); err != nil {
			t.Fatalf("ConfirmReturnReceived ord1: %v", err)
		}
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-t38-m1-settle", events.PaymentRefundedPayload{
			RefundID: "rf-t38-m1", PaymentID: payID, OrderID: ord1ID, AmountVND: 320000,
			Reason: "Return refund", Status: "done", IdempotencyKey: "order-return-refund:" + ord1ID,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled ord1: %v", err)
		}

		// Sub-order 1 is REFUNDED, but sub-order 2 is still SUCCEEDED -> group MUST remain SUCCEEDED.
		gotOrd1, _ := h.store.GetOrderWithDetails(context.Background(), ord1ID)
		if gotOrd1.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("ord1.payment_status = %q, want REFUNDED", gotOrd1.Order.PaymentStatus)
		}
		midGrp, _ := h.store.GetCheckoutGroupByID(context.Background(), grpID)
		if midGrp.PaymentStatus != "SUCCEEDED" {
			t.Fatalf("multi-shop group with active sibling = %q, want SUCCEEDED", midGrp.PaymentStatus)
		}

		// Once sub-order 2 is also fully refunded -> group becomes REFUNDED.
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-t38-m2-settle", events.PaymentRefundedPayload{
			RefundID: "rf-t38-m2", PaymentID: payID, OrderID: ord2ID, AmountVND: 200000,
			Reason: "Full refund", Status: "done",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled ord2: %v", err)
		}
		finalGrp, _ := h.store.GetCheckoutGroupByID(context.Background(), grpID)
		if finalGrp.PaymentStatus != "REFUNDED" {
			t.Fatalf("multi-shop group after both sub-orders refunded = %q, want REFUNDED", finalGrp.PaymentStatus)
		}
	})
}
