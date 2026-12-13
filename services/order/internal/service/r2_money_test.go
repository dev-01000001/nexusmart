package service

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestR2Money_SHIP08_BuyerFeeDeductedFromRefund_FullOnlineAndCOD(t *testing.T) {
	t.Run("FullReturn_Online_BuyerBearer_DeductsReturnFeeAndPreservesIdempotencyKey", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()

		ordID := "ord-ship08-full-online"
		grpID := "grp-ship08-full-online"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-ship08-1", PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-SHIP08-ONL1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-ship08-1", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-1", OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1", ProductName: "Keyboard", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              "rr-ship08-online",
			OrderID:         ordID,
			OrderCode:       "NM-SHIP08-ONL1",
			BuyerID:         "buyer-1",
			ShopID:          "shop-1",
			Reason:          "Đổi ý không thích",
			Status:          "RECEIVED",
			GoodsReceived:   true,
			RefundAmountVND: 200000,
			ReturnFeeVND:    25000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       now,
			UpdatedAt:       now,
		})

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-ship08-online",
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		rr := resp.GetReturnRequest()
		if rr.GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("return status = %v, want REFUNDED", rr.GetStatus())
		}
		if rr.GetRefundAmountVnd() != 175000 {
			t.Fatalf("return refund_amount_vnd = %d, want 175000 (200000 - 25000)", rr.GetRefundAmountVnd())
		}
		if rr.GetReturnFeeVnd() != 25000 || rr.GetReturnFeeBearer() != "BUYER" {
			t.Fatalf("return fee fields = (%d, %q), want (25000, BUYER)", rr.GetReturnFeeVnd(), rr.GetReturnFeeBearer())
		}
		if len(h.payment.refundCalls) != 1 {
			t.Fatalf("expected 1 CreateRefund call, got %d", len(h.payment.refundCalls))
		}
		refCall := h.payment.refundCalls[0]
		if refCall.GetAmountVnd() != 175000 {
			t.Fatalf("CreateRefund amount_vnd = %d, want 175000", refCall.GetAmountVnd())
		}
		if refCall.GetIdempotencyKey() != "order-return-refund:"+ordID {
			t.Fatalf("CreateRefund idempotency_key = %q, want %q", refCall.GetIdempotencyKey(), "order-return-refund:"+ordID)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("expected 1 RecordReturnShippingFee call, got %d", len(h.payment.recordReturnFeeCalls))
		}
		feeCall := h.payment.recordReturnFeeCalls[0]
		if feeCall.GetFeeVnd() != 25000 || feeCall.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER {
			t.Fatalf("RecordReturnShippingFee = (%d, %v), want (25000, BUYER)", feeCall.GetFeeVnd(), feeCall.GetBearer())
		}

		// Buyer GET return exposes return_fee_vnd, return_fee_bearer, and net refund_amount_vnd.
		buyerRet, err := h.svc.GetReturnRequest(buyerCtx, &orderv1.GetReturnRequestRequest{OrderId: ordID})
		if err != nil {
			t.Fatalf("GetReturnRequest(buyer): %v", err)
		}
		if buyerRet.GetReturnRequest().GetRefundAmountVnd() != 175000 ||
			buyerRet.GetReturnRequest().GetReturnFeeVnd() != 25000 ||
			buyerRet.GetReturnRequest().GetReturnFeeBearer() != "BUYER" {
			t.Fatalf("buyer GetReturnRequest mismatch: %+v", buyerRet.GetReturnRequest())
		}

		ordAgg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if ordAgg.Order.Status != "RETURNED" {
			t.Fatalf("order status = %q, want RETURNED", ordAgg.Order.Status)
		}
	})

	t.Run("FullReturn_DeliveredCOD_BuyerBearer_DeductsReturnFee", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()

		ordID := "ord-ship08-full-cod"
		grpID := "grp-ship08-full-cod"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "COD",
				PaymentID: "pay-ship08-cod", PaymentStatus: "SUCCEEDED", TotalPayableVND: 150000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-SHIP08-COD1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "COD", PaymentID: "pay-ship08-cod", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 150000, TotalPayableVND: 150000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-cod-1", OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1", ProductName: "Shirt", UnitPriceVND: 150000, EffectiveUnitPriceVND: 150000, Quantity: 1, LineTotalVND: 150000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              "rr-ship08-cod",
			OrderID:         ordID,
			OrderCode:       "NM-SHIP08-COD1",
			BuyerID:         "buyer-1",
			ShopID:          "shop-1",
			Reason:          "Không vừa",
			Status:          "RECEIVED",
			GoodsReceived:   true,
			RefundAmountVND: 150000,
			ReturnFeeVND:    25000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       now,
			UpdatedAt:       now,
		})

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-ship08-cod",
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived(COD): %v", err)
		}
		if resp.GetReturnRequest().GetRefundAmountVnd() != 125000 {
			t.Fatalf("COD refund_amount_vnd = %d, want 125000", resp.GetReturnRequest().GetRefundAmountVnd())
		}
		if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetAmountVnd() != 125000 {
			t.Fatalf("COD CreateRefund calls = %+v, want 1 call of 125000", h.payment.refundCalls)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 || h.payment.recordReturnFeeCalls[0].GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER {
			t.Fatalf("COD RecordReturnShippingFee calls = %+v, want 1 BUYER call", h.payment.recordReturnFeeCalls)
		}
	})

	t.Run("FullReturn_BuyerFeeExceedsPayable_ZeroRefundAndStillRecordsFee", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()

		ordID := "ord-ship08-fee-gt-pay"
		grpID := "grp-ship08-fee-gt-pay"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-ship08-small", PaymentStatus: "SUCCEEDED", TotalPayableVND: 20000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-SHIP08-SML1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-ship08-small", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 20000, TotalPayableVND: 20000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-sml-1", OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1", ProductName: "Sticker", UnitPriceVND: 20000, EffectiveUnitPriceVND: 20000, Quantity: 1, LineTotalVND: 20000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              "rr-ship08-small",
			OrderID:         ordID,
			OrderCode:       "NM-SHIP08-SML1",
			BuyerID:         "buyer-1",
			ShopID:          "shop-1",
			Reason:          "Đổi ý",
			Status:          "RECEIVED",
			GoodsReceived:   true,
			RefundAmountVND: 20000,
			ReturnFeeVND:    25000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       now,
			UpdatedAt:       now,
		})

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-ship08-small",
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived(fee>payable): %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		if resp.GetReturnRequest().GetRefundAmountVnd() != 0 {
			t.Fatalf("refund_amount_vnd = %d, want 0", resp.GetReturnRequest().GetRefundAmountVnd())
		}
		if len(h.payment.refundCalls) != 0 {
			t.Fatalf("expected 0 CreateRefund calls when buyer fee >= payable, got %+v", h.payment.refundCalls)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 || h.payment.recordReturnFeeCalls[0].GetFeeVnd() != 25000 {
			t.Fatalf("expected 1 RecordReturnShippingFee(25000), got %+v", h.payment.recordReturnFeeCalls)
		}
	})

	t.Run("AdminResolveReturn_RefundOverridesBearerToBuyer_DeductsFee", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		adminCtx := ctxWithUser("admin-1", "admin", "")

		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-ship08-admin-buyer", SalesChannelStorefront, "shop-1")
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Không vừa",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		acc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		})
		if err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}
		returnFee := acc.GetReturnRequest().GetReturnFeeVnd()
		if returnFee <= 0 {
			t.Fatalf("expected positive return_fee_vnd, got %d", returnFee)
		}
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-ship08-admin-deliv", events.ShipmentUpdatedPayload{
			OrderID:         ord.GetId(),
			Direction:       "RETURN",
			ReturnRequestID: retID,
			TrackingCode:    acc.GetReturnRequest().GetReturnTrackingCode(),
			Status:          "delivered",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated RETURN delivered: %v", err)
		}
		if _, err := h.svc.DisputeReturnGoods(sellerCtx, &orderv1.DisputeReturnGoodsRequest{
			ReturnRequestId: retID,
			Reason:          "Người mua đặt nhầm kích cỡ",
		}); err != nil {
			t.Fatalf("DisputeReturnGoods: %v", err)
		}

		res, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Hoàn tiền nhưng người mua chịu phí vận chuyển hoàn",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn(REFUND, BUYER): %v", err)
		}
		wantRefund := ord.GetTotalPayableVnd() - returnFee
		if res.GetReturnRequest().GetReturnFeeBearer() != "BUYER" || res.GetReturnRequest().GetRefundAmountVnd() != wantRefund {
			t.Fatalf("admin resolved return = (bearer=%q, refund=%d), want (BUYER, %d)",
				res.GetReturnRequest().GetReturnFeeBearer(), res.GetReturnRequest().GetRefundAmountVnd(), wantRefund)
		}
		if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetAmountVnd() != wantRefund {
			t.Fatalf("CreateRefund = %+v, want amount=%d", h.payment.refundCalls, wantRefund)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 || h.payment.recordReturnFeeCalls[0].GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER {
			t.Fatalf("RecordReturnShippingFee = %+v, want BUYER", h.payment.recordReturnFeeCalls)
		}
	})
}

func TestR2Money_SHIP08_PartialReturn_BuyerFeeDeductedOnceAndRecordedBeforeOrderCompleted(t *testing.T) {
	h := newTestHarness()
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	now := time.Now().UTC()

	ordID := "ord-ship08-partial-buyer"
	grpID := "grp-ship08-partial-buyer"
	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
			PaymentID: "pay-ship08-part", PaymentStatus: "SUCCEEDED", TotalPayableVND: 300000,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: ordID, OrderCode: "NM-SHIP08-PART", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-ship08-part", PaymentStatus: "SUCCEEDED",
			SubtotalVND: 300000, TotalPayableVND: 300000, RefundedVND: 0,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		[]db.OrderItem{
			{ID: "item-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "p-a", ProductName: "Shirt A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			{ID: "item-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "p-b", ProductName: "Jacket B", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
		},
	)
	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID:              "rr-ship08-partial",
		OrderID:         ordID,
		OrderCode:       "NM-SHIP08-PART",
		BuyerID:         "buyer-1",
		ShopID:          "shop-1",
		Reason:          "Trả 1 áo không thích",
		ItemsJSON:       []byte(`[{"order_item_id":"item-a","sku_id":"SKU-A","quantity":1}]`),
		Status:          "RECEIVED",
		GoodsReceived:   true,
		RefundAmountVND: 100000,
		ReturnFeeVND:    25000,
		ReturnFeeBearer: "BUYER",
		CreatedAt:       now,
		UpdatedAt:       now,
	})

	// Simulate transient CreateRefund error on first attempt to verify watchdog retry
	// via ScanRefundingReturns does NOT deduct return_fee_vnd a second time (must stay 75_000, never 50_000).
	h.payment.refundErr = status.Error(codes.Unavailable, "payment temporarily unavailable")
	firstResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
		ReturnRequestId: "rr-ship08-partial",
	})
	if err != nil {
		t.Fatalf("ConfirmReturnReceived should swallow transient side-effect error for watchdog retry: %v", err)
	}
	if firstResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		t.Fatalf("after transient refund error, status = %v, want REFUNDING", firstResp.GetReturnRequest().GetStatus())
	}
	if firstResp.GetReturnRequest().GetRefundAmountVnd() != 75000 {
		t.Fatalf("persisted REFUNDING refund_amount_vnd = %d, want 75000", firstResp.GetReturnRequest().GetRefundAmountVnd())
	}

	// Verify RecordReturnShippingFee is called BEFORE order.completed is written to outbox.
	feeRecordedBeforeOrderCompleted := false
	h.payment.refundErr = nil
	h.payment.onRecordReturnFee = func(_ context.Context, req *paymentv1.RecordReturnShippingFeeRequest) (*paymentv1.RecordReturnShippingFeeResponse, error) {
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				t.Errorf("order.completed already emitted before RecordReturnShippingFee(%s)", req.GetReturnId())
			}
		}
		feeRecordedBeforeOrderCompleted = true
		return &paymentv1.RecordReturnShippingFeeResponse{LedgerTransactionId: "je-ship08-part", AlreadyRecorded: false}, nil
	}

	// Retry via ScanRefundingReturns (re-entry while REFUNDING must keep 75_000, never double-deduct to 50_000).
	handled, err := h.svc.ScanRefundingReturns(context.Background())
	if err != nil || handled != 1 {
		t.Fatalf("ScanRefundingReturns retry: handled=%d err=%v, want handled=1 nil", handled, err)
	}
	if !feeRecordedBeforeOrderCompleted {
		t.Fatalf("expected RecordReturnShippingFee to execute before order.completed")
	}
	resp, err := h.svc.GetReturnRequest(sellerCtx, &orderv1.GetReturnRequestRequest{
		ReturnRequestId: "rr-ship08-partial",
	})
	if err != nil {
		t.Fatalf("GetReturnRequest after retry: %v", err)
	}
	if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
		t.Fatalf("return status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
	}
	if resp.GetReturnRequest().GetRefundAmountVnd() != 75000 {
		t.Fatalf("partial return refund_amount_vnd = %d, want 75000 (100000 - 25000 once)", resp.GetReturnRequest().GetRefundAmountVnd())
	}
	if len(h.payment.refundCalls) < 2 {
		t.Fatalf("expected >= 2 CreateRefund attempts (initial failed + watchdog retry succeeded), got %d", len(h.payment.refundCalls))
	}
	for i, c := range h.payment.refundCalls {
		if c.GetAmountVnd() != 75000 {
			t.Fatalf("CreateRefund attempt #%d amount_vnd = %d, want 75000 (must never double-deduct)", i+1, c.GetAmountVnd())
		}
	}

	ordAgg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	if ordAgg.Order.Status != "COMPLETED" {
		t.Fatalf("partial return order status = %q, want COMPLETED", ordAgg.Order.Status)
	}
	sawCompleted := false
	for _, ev := range h.store.OutboxEvents() {
		if ev.EventType == events.SubjectOrderCompleted {
			var p events.OrderCompletedPayload
			if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal order.completed: %v", err)
			}
			if p.OrderID == ordID {
				sawCompleted = true
				if p.CoinsReward > 2000 {
					t.Fatalf("CoinsReward = %d, want <= 2000 for 200k kept items (100k gross returned = 75k refund + 25k buyer fee)", p.CoinsReward)
				}
			}
		}
	}
	if !sawCompleted {
		t.Fatalf("expected order.completed outbox event for partial return")
	}
}

func TestR2Money_SHIP08_SellerAndPlatformBearer_FullRefundRegression(t *testing.T) {
	for _, bearer := range []string{"SELLER", "PLATFORM"} {
		t.Run("Bearer_"+bearer, func(t *testing.T) {
			h := newTestHarness()
			sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
			now := time.Now().UTC()

			ordID := "ord-ship08-" + bearer
			grpID := "grp-ship08-" + bearer
			h.store.SeedLegacyOrder(
				db.CheckoutGroup{
					ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
					PaymentID: "pay-" + bearer, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				db.Order{
					ID: ordID, OrderCode: "NM-SHIP08-" + bearer, CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
					Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-" + bearer, PaymentStatus: "SUCCEEDED",
					SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				[]db.OrderItem{
					{ID: "it-" + bearer, OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1", ProductName: "Item", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
				},
			)
			h.store.SeedReturnRequestForTest(db.ReturnRequest{
				ID:              "rr-ship08-" + bearer,
				OrderID:         ordID,
				OrderCode:       "NM-SHIP08-" + bearer,
				BuyerID:         "buyer-1",
				ShopID:          "shop-1",
				Reason:          "Hàng lỗi",
				Status:          "RECEIVED",
				GoodsReceived:   true,
				RefundAmountVND: 200000,
				ReturnFeeVND:    25000,
				ReturnFeeBearer: bearer,
				CreatedAt:       now,
				UpdatedAt:       now,
			})

			resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
				ReturnRequestId: "rr-ship08-" + bearer,
			})
			if err != nil {
				t.Fatalf("ConfirmReturnReceived(%s): %v", bearer, err)
			}
			if resp.GetReturnRequest().GetRefundAmountVnd() != 200000 {
				t.Fatalf("bearer=%s refund_amount_vnd = %d, want full 200000", bearer, resp.GetReturnRequest().GetRefundAmountVnd())
			}
			if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetAmountVnd() != 200000 {
				t.Fatalf("bearer=%s CreateRefund = %+v, want full 200000", bearer, h.payment.refundCalls)
			}
		})
	}
}

func TestR2Money_A14_ReconciliationTopupEventsAckedSafely(t *testing.T) {
	h := newTestHarness()
	ctx := context.Background()
	ref := "reconciliation-topup:11111111-2222-3333-4444-555555555555"

	if err := h.svc.HandlePaymentResult(ctx, PaymentResultInput{
		EventID:         "ev-topup-res-1",
		EventType:       events.SubjectPaymentSucceeded,
		CheckoutGroupID: ref,
		OrderID:         ref,
		PaymentID:       "pay-topup-1",
		Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
	}); err != nil {
		t.Fatalf("HandlePaymentResult(reconciliation-topup) must ack safely, got %v", err)
	}
	if err := h.svc.HandlePaymentResult(ctx, PaymentResultInput{
		EventID:         "ev-topup-res-2",
		EventType:       events.SubjectPaymentExpired,
		CheckoutGroupID: ref + ":retry:2",
		OrderID:         ref,
		PaymentID:       "pay-topup-2",
		Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_EXPIRED,
	}); err != nil {
		t.Fatalf("HandlePaymentResult(reconciliation-topup expired) must ack safely, got %v", err)
	}
	if err := h.svc.HandlePaymentRefunded(ctx, "ev-topup-ref-1", events.PaymentRefundedPayload{
		RefundID:  "ref-topup-1",
		PaymentID: "pay-topup-1",
		OrderID:   ref,
		AmountVND: 50000,
	}); err != nil {
		t.Fatalf("HandlePaymentRefunded(reconciliation-topup) must ack safely, got %v", err)
	}
	if err := h.svc.HandlePaymentRefundSettled(ctx, "ev-topup-ref-set-1", events.PaymentRefundedPayload{
		RefundID:  "ref-topup-1",
		PaymentID: "pay-topup-1",
		OrderID:   ref,
		AmountVND: 50000,
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled(reconciliation-topup) must ack safely, got %v", err)
	}
	if err := h.svc.HandlePaymentRefundRejected(ctx, "ev-topup-ref-rej-1", events.PaymentRefundRejectedPayload{
		RefundID:  "ref-topup-1",
		PaymentID: "pay-topup-1",
		OrderID:   ref,
		AmountVND: 50000,
	}); err != nil {
		t.Fatalf("HandlePaymentRefundRejected(reconciliation-topup) must ack safely, got %v", err)
	}
}

func TestR2Money_A14_ExpiryWatchdogDefersWhenPaymentAwaitingTopup(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	h := newTestHarness()
	now := time.Now().UTC().Add(-26 * time.Hour)
	h.svc.nowFn = func() time.Time { return now }

	checkoutResp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "r2-a14-expiry-hold-1",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if err != nil || len(checkoutResp.GetOrders()) != 1 {
		t.Fatalf("CreateCheckout(VIETQR): resp=%+v err=%v", checkoutResp, err)
	}
	ordID := checkoutResp.GetOrders()[0].GetId()
	payID := checkoutResp.GetPaymentId()

	// Advance clock past VietQR 24h payment expiry deadline.
	now = time.Now().UTC()

	// Payment reports PAYMENT_AWAITING_TOPUP while reconciliation item is awaiting_topup:
	// order expiry watchdog must defer cleanly without cancelling order or releasing stock/promos.
	h.payment.mu.Lock()
	h.payment.cancelErr = status.Error(codes.FailedPrecondition, "PAYMENT_AWAITING_TOPUP: payment is awaiting reconciliation top-up")
	h.payment.cancelCalls = nil
	h.payment.mu.Unlock()

	handled, err := h.svc.ScanExpiredPendingOrders(context.Background())
	if err != nil {
		t.Fatalf("ScanExpiredPendingOrders(PAYMENT_AWAITING_TOPUP): unexpected err=%v", err)
	}
	if handled != 0 {
		t.Fatalf("want handled=0 while payment is awaiting top-up, got %d", handled)
	}

	h.payment.mu.Lock()
	calls := append([]*paymentv1.CancelPaymentRequest(nil), h.payment.cancelCalls...)
	h.payment.mu.Unlock()
	if len(calls) != 1 || !calls[0].GetExpiryWatchdog() || calls[0].GetPaymentId() != payID {
		t.Fatalf("unexpected CancelPayment calls: %+v", calls)
	}

	agg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	if agg.Order.Status != "PENDING" || agg.Order.PaymentStatus != "PENDING" {
		t.Fatalf("order must remain PENDING while awaiting top-up, got status=%q payment=%q", agg.Order.Status, agg.Order.PaymentStatus)
	}
	h.product.mu.Lock()
	relStock := len(h.product.releaseCalls)
	h.product.mu.Unlock()
	if relStock != 0 {
		t.Fatalf("stock must NOT be released while awaiting top-up, got %d calls", relStock)
	}
	h.promo.mu.Lock()
	relPromo := len(h.promo.releaseCalls)
	h.promo.mu.Unlock()
	if relPromo != 0 {
		t.Fatalf("promotions must NOT be released while awaiting top-up, got %d calls", relPromo)
	}
}

func TestT35_REF03_BuyerReturnShippingFeeRecordedAtRefunding(t *testing.T) {
	seedDeliveredReturn := func(h *testHarness, suffix, method, bearer string, totalPayable, feeVND int64, requireApproval bool) (string, string) {
		now := time.Now().UTC()
		ordID := "ord-t35-ref03-" + suffix
		grpID := "grp-t35-ref03-" + suffix
		retID := "rr-t35-ref03-" + suffix
		payID := "pay-t35-ref03-" + suffix
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: method,
				PaymentID: payID, PaymentStatus: "SUCCEEDED", TotalPayableVND: totalPayable,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T35-" + suffix, CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: method, PaymentID: payID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: totalPayable, TotalPayableVND: totalPayable, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-" + suffix, OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1", ProductName: "Item", UnitPriceVND: totalPayable, EffectiveUnitPriceVND: totalPayable, Quantity: 1, LineTotalVND: totalPayable},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:                     retID,
			OrderID:                ordID,
			OrderCode:              "NM-T35-" + suffix,
			BuyerID:                "buyer-1",
			ShopID:                 "shop-1",
			Reason:                 "Đổi ý",
			Status:                 "RECEIVED",
			GoodsReceived:          true,
			RefundAmountVND:        totalPayable,
			ReturnFeeVND:           feeVND,
			ReturnFeeBearer:        bearer,
			RequireApprovalIfLarge: requireApproval,
			CreatedAt:              now,
			UpdatedAt:              now,
		})
		return ordID, retID
	}

	t.Run("VietQR_PendingRefund_RecordsBuyerFeeAtRefunding_OnceAcrossSettlement", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ordID, retID := seedDeliveredReturn(h, "vietqr", "VIETQR", "BUYER", 100000, 30000, false)

		var callOrder []string
		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			callOrder = append(callOrder, "CreateRefund")
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "ref-vietqr-pending-1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}
		h.payment.onRecordReturnFee = func(_ context.Context, req *paymentv1.RecordReturnShippingFeeRequest) (*paymentv1.RecordReturnShippingFeeResponse, error) {
			callOrder = append(callOrder, "RecordReturnShippingFee")
			return &paymentv1.RecordReturnShippingFeeResponse{LedgerTransactionId: "ltx-" + req.GetReturnId()}, nil
		}

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: retID,
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		// Return MUST remain REFUNDING while VietQR transfer is PENDING, yet BUYER fee MUST already be recorded.
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("status = %v, want REFUNDING while refund is PENDING", resp.GetReturnRequest().GetStatus())
		}
		if resp.GetReturnRequest().GetRefundAmountVnd() != 70000 {
			t.Fatalf("refund_amount_vnd = %d, want 70000", resp.GetReturnRequest().GetRefundAmountVnd())
		}
		if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetAmountVnd() != 70000 {
			t.Fatalf("CreateRefund calls = %+v, want 1 call of 70000", h.payment.refundCalls)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("RecordReturnShippingFee calls at REFUNDING = %d, want 1", len(h.payment.recordReturnFeeCalls))
		}
		feeCall := h.payment.recordReturnFeeCalls[0]
		if feeCall.GetReturnId() != retID || feeCall.GetFeeVnd() != 30000 ||
			feeCall.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER ||
			feeCall.BuyerWithheldVnd == nil || *feeCall.BuyerWithheldVnd != 30000 {
			t.Fatalf("RecordReturnShippingFee = %+v, want (ret=%s, fee=30000, BUYER, withheld=30000)", feeCall, retID)
		}
		if len(callOrder) != 2 || callOrder[0] != "CreateRefund" || callOrder[1] != "RecordReturnShippingFee" {
			t.Fatalf("call order = %v, want [CreateRefund RecordReturnShippingFee]", callOrder)
		}
		persisted, err := h.store.GetReturnRequest(context.Background(), retID, "")
		if err != nil || !persisted.Request.ReturnFeeRecorded {
			t.Fatalf("persisted return_fee_recorded = %v (err=%v), want true", persisted.Request.ReturnFeeRecorded, err)
		}

		// Watchdog scan must NOT duplicate the call.
		if handled, err := h.svc.ScanPendingReturnShippingFees(context.Background()); err != nil || handled != 0 {
			t.Fatalf("ScanPendingReturnShippingFees after recorded = (%d, %v), want (0, nil)", handled, err)
		}

		// Settle the pending VietQR refund -> REFUNDING transitions to REFUNDED with STILL only 1 fee call total.
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settle-vietqr-1", events.PaymentRefundedPayload{
			PaymentID:      "pay-t35-ref03-vietqr",
			OrderID:        ordID,
			RefundID:       "ref-vietqr-pending-1",
			IdempotencyKey: "order-return-refund:" + ordID,
			AmountVND:      70000,
			Status:         "completed",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled: %v", err)
		}
		after, err := h.store.GetReturnRequest(context.Background(), retID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest after settle: %v", err)
		}
		if after.Request.Status != "REFUNDED" {
			t.Fatalf("status after settle = %q, want REFUNDED", after.Request.Status)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("total RecordReturnShippingFee calls after REFUNDED = %d, want 1", len(h.payment.recordReturnFeeCalls))
		}
	})

	t.Run("COD_PendingRefund_RecordsBuyerFeeAtRefunding", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ordID, retID := seedDeliveredReturn(h, "cod", "COD", "BUYER", 150000, 25000, false)

		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "ref-cod-pending-1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: retID,
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived(COD): %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("COD status = %v, want REFUNDING", resp.GetReturnRequest().GetStatus())
		}
		if len(h.payment.recordReturnFeeCalls) != 1 || h.payment.recordReturnFeeCalls[0].GetFeeVnd() != 25000 {
			t.Fatalf("COD RecordReturnShippingFee at REFUNDING = %+v, want 1 call of 25000", h.payment.recordReturnFeeCalls)
		}

		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settle-cod-1", events.PaymentRefundedPayload{
			PaymentID:      "pay-t35-ref03-cod",
			OrderID:        ordID,
			RefundID:       "ref-cod-pending-1",
			IdempotencyKey: "order-return-refund:" + ordID,
			AmountVND:      125000,
			Status:         "completed",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled(COD): %v", err)
		}
		after, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		if after.Request.Status != "REFUNDED" || len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("COD after settle: status=%q feeCalls=%d, want REFUNDED & 1", after.Request.Status, len(h.payment.recordReturnFeeCalls))
		}
	})

	t.Run("LegacyPre0028Row_RefundingWithRefundID_RecordsBuyerFee", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()
		ordID := "ord-t35-legacy"
		retID := "rr-t35-legacy"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: "grp-t35-legacy", BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-t35-legacy", PaymentStatus: "SUCCEEDED", TotalPayableVND: 100000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T35-LEG", CheckoutGroupID: "grp-t35-legacy", BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURNED", PaymentMethod: "VIETQR", PaymentID: "pay-t35-legacy", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 100000, TotalPayableVND: 100000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-leg", OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1", ProductName: "Item", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			},
		)
		withheld := int64(30000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:                  retID,
			OrderID:             ordID,
			OrderCode:           "NM-T35-LEG",
			BuyerID:             "buyer-1",
			ShopID:              "shop-1",
			Status:              "REFUNDING",
			RefundID:            "ref-legacy-pending-1",
			RefundAmountVND:     70000,
			ReturnFeeVND:        30000,
			ReturnFeeBearer:     "BUYER",
			BuyerFeeWithheldVND: &withheld,
			RefundDone:          false,
			RestockDone:         true,
			RefundLegsJSON:      []byte("[]"),
			CreatedAt:           now,
			UpdatedAt:           now,
		})

		agg, err := h.svc.executeRefundingSideEffects(context.Background(), db.ReturnRequest{ID: retID}, nil)
		if err != nil {
			t.Fatalf("executeRefundingSideEffects(legacy): %v", err)
		}
		if agg.Request.Status != "REFUNDING" || !agg.Request.ReturnFeeRecorded {
			t.Fatalf("legacy row = (status=%q, feeRecorded=%v), want (REFUNDING, true)", agg.Request.Status, agg.Request.ReturnFeeRecorded)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 || h.payment.recordReturnFeeCalls[0].GetFeeVnd() != 30000 {
			t.Fatalf("legacy RecordReturnShippingFee calls = %+v, want 1 call of 30000", h.payment.recordReturnFeeCalls)
		}
	})

	t.Run("TransientFailureAtRefunding_WatchdogRetriesRefundingAndRefunded", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ordID1, retID1 := seedDeliveredReturn(h, "wd-rfg", "VIETQR", "BUYER", 100000, 30000, false)
		_, retID2 := seedDeliveredReturn(h, "wd-rfd", "VIETQR", "BUYER", 100000, 20000, false)

		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			st := paymentv1.RefundStatus_REFUND_STATUS_PENDING
			if req.GetOrderId() != ordID1 {
				st = paymentv1.RefundStatus_REFUND_STATUS_DONE
			}
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "ref-" + req.GetOrderId(),
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         st,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}
		// Inject transient failure for both returns during immediate execution.
		h.payment.recordReturnFeeErr = status.Error(codes.Unavailable, "payment temporarily unavailable")

		resp1, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID1})
		if err != nil || resp1.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("ConfirmReturnReceived(rfg): status=%v err=%v", resp1.GetReturnRequest().GetStatus(), err)
		}
		resp2, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID2})
		if err != nil || resp2.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("ConfirmReturnReceived(rfd): status=%v err=%v", resp2.GetReturnRequest().GetStatus(), err)
		}

		// Clear transient error and verify watchdog scans BOTH REFUNDING and REFUNDED rows.
		h.payment.mu.Lock()
		h.payment.recordReturnFeeErr = nil
		h.payment.recordReturnFeeCalls = nil
		h.payment.mu.Unlock()

		handled, err := h.svc.ScanPendingReturnShippingFees(context.Background())
		if err != nil {
			t.Fatalf("ScanPendingReturnShippingFees: %v", err)
		}
		if handled != 2 {
			t.Fatalf("ScanPendingReturnShippingFees handled = %d, want 2 (1 REFUNDING + 1 REFUNDED)", handled)
		}
		if len(h.payment.recordReturnFeeCalls) != 2 {
			t.Fatalf("watchdog RecordReturnShippingFee calls = %d, want 2", len(h.payment.recordReturnFeeCalls))
		}

		// Second watchdog tick must be a no-op (0 handled, 0 extra calls).
		handled2, err := h.svc.ScanPendingReturnShippingFees(context.Background())
		if err != nil || handled2 != 0 || len(h.payment.recordReturnFeeCalls) != 2 {
			t.Fatalf("second watchdog tick = (%d, %v, calls=%d), want (0, nil, 2)", handled2, err, len(h.payment.recordReturnFeeCalls))
		}

		// Settling retID1 to REFUNDED must NOT trigger a duplicate RecordReturnShippingFee.
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settle-wd-rfg", events.PaymentRefundedPayload{
			PaymentID:      "pay-t35-ref03-wd-rfg",
			OrderID:        ordID1,
			RefundID:       "ref-" + ordID1,
			IdempotencyKey: "order-return-refund:" + ordID1,
			AmountVND:      70000,
			Status:         "completed",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled(wd-rfg): %v", err)
		}
		if len(h.payment.recordReturnFeeCalls) != 2 {
			t.Fatalf("RecordReturnShippingFee calls after settle = %d, want 2 (no duplicate)", len(h.payment.recordReturnFeeCalls))
		}
	})

	t.Run("SellerBearer_PendingRefund_BehaviorUnchanged", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ordID, retID := seedDeliveredReturn(h, "seller-unchanged", "VIETQR", "SELLER", 100000, 30000, false)

		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "ref-seller-pending-1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived(SELLER): %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("SELLER status = %v, want REFUNDING", resp.GetReturnRequest().GetStatus())
		}
		if len(h.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("SELLER fee must NOT be recorded at REFUNDING, got %+v", h.payment.recordReturnFeeCalls)
		}
		if handled, err := h.svc.ScanPendingReturnShippingFees(context.Background()); err != nil || handled != 0 {
			t.Fatalf("watchdog must NOT record SELLER fee at REFUNDING: handled=%d err=%v", handled, err)
		}

		// Settle refund -> REFUNDED -> SELLER fee recorded now.
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settle-seller-1", events.PaymentRefundedPayload{
			PaymentID:      "pay-t35-ref03-seller-unchanged",
			OrderID:        ordID,
			RefundID:       "ref-seller-pending-1",
			IdempotencyKey: "order-return-refund:" + ordID,
			AmountVND:      100000,
			Status:         "completed",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled(SELLER): %v", err)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 ||
			h.payment.recordReturnFeeCalls[0].GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_SELLER ||
			h.payment.recordReturnFeeCalls[0].GetFeeVnd() != 30000 {
			t.Fatalf("SELLER RecordReturnShippingFee after REFUNDED = %+v, want 1 SELLER 30000 call", h.payment.recordReturnFeeCalls)
		}
	})

	t.Run("F11_PendingApproval_DeferredUntilApproved_AndRejectedEscalatesWithoutFee", func(t *testing.T) {
		// Case A: Checker rejects -> REFUNDING -> ESCALATED with 0 RecordReturnShippingFee calls.
		hRej := newTestHarness()
		adminCtx := ctxWithUser("admin-1", "admin", "")
		ordRej, retRej := seedDeliveredReturn(hRej, "f11-rej", "VIETQR", "BUYER", 500000, 30000, false)
		hRej.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retRej, OrderID: ordRej, OrderCode: "NM-T35-f11-rej", BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "ESCALATED", GoodsReceived: true, RefundAmountVND: 500000, ReturnFeeVND: 30000, ReturnFeeBearer: "BUYER",
			CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})
		hRej.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "ref-f11-rej-1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}
		if _, err := hRej.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retRej,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Large return buyer fee",
		}); err != nil {
			t.Fatalf("AdminResolveReturn(f11-rej): %v", err)
		}
		if len(hRej.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("PENDING_APPROVAL must NOT record BUYER fee early, got %+v", hRej.payment.recordReturnFeeCalls)
		}
		if handled, err := hRej.svc.ScanPendingReturnShippingFees(context.Background()); err != nil || handled != 0 {
			t.Fatalf("watchdog must skip PENDING_APPROVAL: handled=%d err=%v", handled, err)
		}
		if err := hRej.svc.HandlePaymentRefundRejected(context.Background(), "ev-f11-rej-1", events.PaymentRefundRejectedPayload{
			PaymentID:      "pay-t35-ref03-f11-rej",
			OrderID:        ordRej,
			RefundID:       "ref-f11-rej-1",
			IdempotencyKey: "order-return-refund:" + ordRej,
			RejectedBy:     "checker-1",
			Reason:         "mismatch",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundRejected: %v", err)
		}
		afterRej, _ := hRej.store.GetReturnRequest(context.Background(), retRej, "")
		if afterRej.Request.Status != "ESCALATED" || afterRej.Request.ReturnFeeRecorded || len(hRej.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("after F11 rejection: status=%q feeRecorded=%v calls=%d, want (ESCALATED, false, 0)",
				afterRej.Request.Status, afterRej.Request.ReturnFeeRecorded, len(hRej.payment.recordReturnFeeCalls))
		}

		// Case B: Checker approves (payment.refunded status=pending) -> fee recorded immediately while REFUNDING, once.
		hApp := newTestHarness()
		ordApp, retApp := seedDeliveredReturn(hApp, "f11-app", "VIETQR", "BUYER", 500000, 30000, false)
		hApp.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retApp, OrderID: ordApp, OrderCode: "NM-T35-f11-app", BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "ESCALATED", GoodsReceived: true, RefundAmountVND: 500000, ReturnFeeVND: 30000, ReturnFeeBearer: "BUYER",
			CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})
		hApp.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       "ref-f11-app-1",
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}
		if _, err := hApp.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retApp,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			ReturnFeeBearer: "BUYER",
			Note:            "Large return buyer fee",
		}); err != nil {
			t.Fatalf("AdminResolveReturn(f11-app): %v", err)
		}
		if len(hApp.payment.recordReturnFeeCalls) != 0 {
			t.Fatalf("PENDING_APPROVAL must NOT record BUYER fee before approval, got %d", len(hApp.payment.recordReturnFeeCalls))
		}
		if err := hApp.svc.HandlePaymentRefunded(context.Background(), "ev-f11-app-pending", events.PaymentRefundedPayload{
			PaymentID:      "pay-t35-ref03-f11-app",
			OrderID:        ordApp,
			RefundID:       "ref-f11-app-1",
			IdempotencyKey: "order-return-refund:" + ordApp,
			AmountVND:      470000,
			Status:         "pending",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded(pending after approval): %v", err)
		}
		if len(hApp.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("after checker approval (status=pending), RecordReturnShippingFee calls = %d, want 1", len(hApp.payment.recordReturnFeeCalls))
		}
		// Defense-in-depth: MemoryStore rejects REFUNDING -> ESCALATED once ReturnFeeRecorded is true.
		if _, err := hApp.store.TransitionReturnRequest(context.Background(), store.ReturnTransitionParams{
			ReturnRequestID: retApp,
			ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
			TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
			ActorID:         "payment-service",
			ActorRole:       "system",
			Note:            "invalid late reject",
			Now:             time.Now().UTC(),
		}); !errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			t.Fatalf("MemoryStore REFUNDING->ESCALATED with ReturnFeeRecorded=true err = %v, want ErrInvalidReturnTransition", err)
		}
		// Settlement to REFUNDED must NOT call RecordReturnShippingFee again.
		if err := hApp.svc.HandlePaymentRefundSettled(context.Background(), "ev-f11-app-settle", events.PaymentRefundedPayload{
			PaymentID:      "pay-t35-ref03-f11-app",
			OrderID:        ordApp,
			RefundID:       "ref-f11-app-1",
			IdempotencyKey: "order-return-refund:" + ordApp,
			AmountVND:      470000,
			Status:         "completed",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled(f11-app): %v", err)
		}
		afterApp, _ := hApp.store.GetReturnRequest(context.Background(), retApp, "")
		if afterApp.Request.Status != "REFUNDED" || len(hApp.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("after F11 settle: status=%q calls=%d, want (REFUNDED, 1)", afterApp.Request.Status, len(hApp.payment.recordReturnFeeCalls))
		}
	})
}
