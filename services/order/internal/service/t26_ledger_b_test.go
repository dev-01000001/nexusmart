package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestT26_L30_PartialReturn_BuyerFeeExceedsGrossRefund_ImmediateAndWatchdog(t *testing.T) {
	t.Run("Immediate_PartialReturn_200kOrder_15kItemA_30kBuyerFee_SendsBuyerWithheld15kAndKeptCoins", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()

		ordID := "ord-t26-l30-imm"
		grpID := "grp-t26-l30-imm"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-t26-imm", PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T26-IMM1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-t26-imm", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "item-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "p-a", ProductName: "Item A", UnitPriceVND: 15000, EffectiveUnitPriceVND: 15000, Quantity: 1, LineTotalVND: 15000},
				{ID: "item-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "p-b", ProductName: "Item B", UnitPriceVND: 185000, EffectiveUnitPriceVND: 185000, Quantity: 1, LineTotalVND: 185000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              "rr-t26-l30-imm",
			OrderID:         ordID,
			OrderCode:       "NM-T26-IMM1",
			BuyerID:         "buyer-1",
			ShopID:          "shop-1",
			Reason:          "Đổi ý món A",
			ItemsJSON:       []byte(`[{"order_item_id":"item-a","sku_id":"SKU-A","quantity":1}]`),
			Status:          "RECEIVED",
			GoodsReceived:   true,
			RefundAmountVND: 15000,
			ReturnFeeVND:    30000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       now,
			UpdatedAt:       now,
		})

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-t26-l30-imm",
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("return status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		if resp.GetReturnRequest().GetRefundAmountVnd() != 0 {
			t.Fatalf("net refund_amount_vnd = %d, want 0", resp.GetReturnRequest().GetRefundAmountVnd())
		}
		if len(h.payment.refundCalls) != 0 {
			t.Fatalf("expected 0 CreateRefund calls when net refund = 0, got %+v", h.payment.refundCalls)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("expected 1 RecordReturnShippingFee call, got %d", len(h.payment.recordReturnFeeCalls))
		}
		feeCall := h.payment.recordReturnFeeCalls[0]
		if feeCall.GetFeeVnd() != 30000 || feeCall.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER {
			t.Fatalf("RecordReturnShippingFee = (%d, %v), want (30000, BUYER)", feeCall.GetFeeVnd(), feeCall.GetBearer())
		}
		if feeCall.BuyerWithheldVnd == nil || feeCall.GetBuyerWithheldVnd() != 15000 {
			t.Fatalf("RecordReturnShippingFee.buyer_withheld_vnd = %v, want 15000", feeCall.BuyerWithheldVnd)
		}

		// Order must complete for kept item B (185,000 VND) with reward coins computed on 185,000 (1850),
		// NOT 200,000 - 30,000 = 170,000 (1700).
		ordAgg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if ordAgg.Order.Status != "COMPLETED" {
			t.Fatalf("order status = %q, want COMPLETED", ordAgg.Order.Status)
		}
		var gotCoins int64 = -1
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCompleted {
				var p events.OrderCompletedPayload
				if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
					t.Fatalf("unmarshal order.completed: %v", err)
				}
				if p.OrderID == ordID {
					gotCoins = p.CoinsReward
				}
			}
		}
		if gotCoins != 1850 {
			t.Fatalf("order.completed CoinsReward = %d, want 1850 (1%% of kept 185000, not 170000)", gotCoins)
		}
	})

	t.Run("Watchdog_PartialReturn_BothRefundingAndPendingFeeRetry_SendBuyerWithheld15k", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()

		// Discounted order: item A LineTotal=20k, item B LineTotal=200k, voucher=20k -> TotalPayable=200k.
		// Migrated partial return gross target is 15k (less than item A LineTotal 20k), fee = 30k, BUYER.
		ordID := "ord-t26-l30-wd"
		grpID := "grp-t26-l30-wd"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-t26-wd", PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T26-WD1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-t26-wd", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 220000, ShopVoucherDiscountVND: 20000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "item-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "p-a", ProductName: "Item A", UnitPriceVND: 20000, EffectiveUnitPriceVND: 20000, Quantity: 1, LineTotalVND: 20000},
				{ID: "item-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "p-b", ProductName: "Item B", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              "rr-t26-l30-wd",
			OrderID:         ordID,
			OrderCode:       "NM-T26-WD1",
			BuyerID:         "buyer-1",
			ShopID:          "shop-1",
			Reason:          "Đổi ý món A (có voucher)",
			ItemsJSON:       []byte(`[{"order_item_id":"item-a","sku_id":"SKU-A","quantity":1}]`),
			Status:          "RECEIVED",
			GoodsReceived:   true,
			RefundAmountVND: 15000,
			ReturnFeeVND:    30000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       now,
			UpdatedAt:       now,
		})

		// Inject transient payment failure so immediate attempt fails and stays REFUNDING.
		h.payment.recordReturnFeeErr = status.Error(codes.Unavailable, "payment temporarily unavailable")
		firstResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-t26-l30-wd",
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived should swallow transient side-effect error: %v", err)
		}
		if firstResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("status after failed fee call = %v, want REFUNDING", firstResp.GetReturnRequest().GetStatus())
		}
		if len(h.payment.recordReturnFeeCalls) == 0 {
			t.Fatalf("expected immediate RecordReturnShippingFee attempt")
		}
		for i, c := range h.payment.recordReturnFeeCalls {
			if c.BuyerWithheldVnd == nil || c.GetBuyerWithheldVnd() != 15000 {
				t.Fatalf("immediate attempt %d buyer_withheld_vnd = %v, want 15000", i+1, c.BuyerWithheldVnd)
			}
		}

		// Recover payment and retry via ScanRefundingReturns (first watchdog path).
		h.payment.recordReturnFeeErr = nil
		h.payment.recordReturnFeeCalls = nil
		handled, err := h.svc.ScanRefundingReturns(context.Background())
		if err != nil || handled != 1 {
			t.Fatalf("ScanRefundingReturns = (%d, %v), want (1, nil)", handled, err)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("ScanRefundingReturns fee calls = %d, want 1", len(h.payment.recordReturnFeeCalls))
		}
		if got := h.payment.recordReturnFeeCalls[0]; got.BuyerWithheldVnd == nil || got.GetBuyerWithheldVnd() != 15000 {
			t.Fatalf("ScanRefundingReturns buyer_withheld_vnd = %v, want 15000", got.BuyerWithheldVnd)
		}

		// Also exercise the fee watchdog path (ScanPendingReturnShippingFees) directly on the REFUNDED
		// return by resetting ReturnFeeRecorded = false (simulating MarkReturnFeeRecorded failure).
		agg, err := h.store.GetReturnRequest(context.Background(), "rr-t26-l30-wd", "")
		if err != nil {
			t.Fatalf("GetReturnRequest: %v", err)
		}
		rrUnmarked := agg.Request
		rrUnmarked.ReturnFeeRecorded = false
		h.store.SeedReturnRequestForTest(rrUnmarked)

		h.payment.recordReturnFeeCalls = nil
		feeHandled, err := h.svc.ScanPendingReturnShippingFees(context.Background())
		if err != nil || feeHandled != 1 {
			t.Fatalf("ScanPendingReturnShippingFees = (%d, %v), want (1, nil)", feeHandled, err)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("ScanPendingReturnShippingFees calls = %d, want 1", len(h.payment.recordReturnFeeCalls))
		}
		wdCall := h.payment.recordReturnFeeCalls[0]
		if wdCall.GetFeeVnd() != 30000 || wdCall.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER {
			t.Fatalf("watchdog call = (%d, %v), want (30000, BUYER)", wdCall.GetFeeVnd(), wdCall.GetBearer())
		}
		if wdCall.BuyerWithheldVnd == nil || wdCall.GetBuyerWithheldVnd() != 15000 {
			t.Fatalf("ScanPendingReturnShippingFees buyer_withheld_vnd = %v, want 15000", wdCall.BuyerWithheldVnd)
		}
	})

	t.Run("PartialReturn_FeeExceedsWholeOrderPayable_StillCompletesKeptItemInsteadOfReturned", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()

		// Order 40k (Item A 15k returned, Item B 25k kept), return_fee_vnd = 45k (> whole order 40k!).
		// ComputeEffectiveReturnRefunded MUST see 15k (not 40k), so order completes as COMPLETED for Item B.
		ordID := "ord-t26-l30-small"
		grpID := "grp-t26-l30-small"
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: "pay-t26-small", PaymentStatus: "SUCCEEDED", TotalPayableVND: 40000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T26-SML1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-t26-small", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 40000, TotalPayableVND: 40000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "item-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "p-a", ProductName: "Item A", UnitPriceVND: 15000, EffectiveUnitPriceVND: 15000, Quantity: 1, LineTotalVND: 15000},
				{ID: "item-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "p-b", ProductName: "Item B", UnitPriceVND: 25000, EffectiveUnitPriceVND: 25000, Quantity: 1, LineTotalVND: 25000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              "rr-t26-l30-small",
			OrderID:         ordID,
			OrderCode:       "NM-T26-SML1",
			BuyerID:         "buyer-1",
			ShopID:          "shop-1",
			Reason:          "Đổi ý món A",
			ItemsJSON:       []byte(`[{"order_item_id":"item-a","sku_id":"SKU-A","quantity":1}]`),
			Status:          "RECEIVED",
			GoodsReceived:   true,
			RefundAmountVND: 15000,
			ReturnFeeVND:    45000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       now,
			UpdatedAt:       now,
		})

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-t26-l30-small",
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("return status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		ordAgg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
		if err != nil {
			t.Fatalf("GetOrderWithDetails: %v", err)
		}
		if ordAgg.Order.Status != "COMPLETED" {
			t.Fatalf("order status = %q, want COMPLETED (kept item B 25k must not be turned into RETURNED)", ordAgg.Order.Status)
		}
		if len(h.promo.releaseShopCalls) != 0 {
			t.Fatalf("kept item B must NOT release shop promotions, got %+v", h.promo.releaseShopCalls)
		}
		if len(h.payment.recordReturnFeeCalls) != 1 {
			t.Fatalf("expected 1 RecordReturnShippingFee call, got %d", len(h.payment.recordReturnFeeCalls))
		}
		if got := h.payment.recordReturnFeeCalls[0]; got.BuyerWithheldVnd == nil || got.GetBuyerWithheldVnd() != 15000 {
			t.Fatalf("buyer_withheld_vnd = %v, want 15000", got.BuyerWithheldVnd)
		}
	})

	t.Run("FullReturn_CarriesMinTotalAndFee_ImmediateAndWatchdog", func(t *testing.T) {
		cases := []struct {
			name         string
			totalVND     int64
			feeVND       int64
			wantNetRef   int64
			wantWithheld int64
		}{
			{name: "FeeLessThanTotal", totalVND: 200000, feeVND: 25000, wantNetRef: 175000, wantWithheld: 25000},
			{name: "FeeGreaterThanTotal", totalVND: 20000, feeVND: 25000, wantNetRef: 0, wantWithheld: 20000},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				h := newTestHarness()
				sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
				now := time.Now().UTC()

				ordID := "ord-t26-full-" + tc.name
				grpID := "grp-t26-full-" + tc.name
				rrID := "rr-t26-full-" + tc.name
				h.store.SeedLegacyOrder(
					db.CheckoutGroup{
						ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
						PaymentID: "pay-t26-" + tc.name, PaymentStatus: "SUCCEEDED", TotalPayableVND: tc.totalVND,
						SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
					},
					db.Order{
						ID: ordID, OrderCode: "NM-T26-F", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
						Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-t26-" + tc.name, PaymentStatus: "SUCCEEDED",
						SubtotalVND: tc.totalVND, TotalPayableVND: tc.totalVND, RefundedVND: 0,
						SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
					},
					[]db.OrderItem{
						{ID: "it-1", OrderID: ordID, SKUID: "SKU-1", ProductID: "p-1", ProductName: "Item", UnitPriceVND: tc.totalVND, EffectiveUnitPriceVND: tc.totalVND, Quantity: 1, LineTotalVND: tc.totalVND},
					},
				)
				h.store.SeedReturnRequestForTest(db.ReturnRequest{
					ID:              rrID,
					OrderID:         ordID,
					OrderCode:       "NM-T26-F",
					BuyerID:         "buyer-1",
					ShopID:          "shop-1",
					Reason:          "Đổi ý",
					Status:          "RECEIVED",
					GoodsReceived:   true,
					RefundAmountVND: tc.totalVND,
					ReturnFeeVND:    tc.feeVND,
					ReturnFeeBearer: "BUYER",
					CreatedAt:       now,
					UpdatedAt:       now,
				})

				// Fail immediate RecordReturnShippingFee so full return completes REFUNDED and triggers watchdog retry.
				h.payment.recordReturnFeeErr = status.Error(codes.Unavailable, "transient payment outage")
				resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
					ReturnRequestId: rrID,
				})
				if err != nil {
					t.Fatalf("ConfirmReturnReceived: %v", err)
				}
				if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
					t.Fatalf("status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
				}
				if resp.GetReturnRequest().GetRefundAmountVnd() != tc.wantNetRef {
					t.Fatalf("refund_amount_vnd = %d, want %d", resp.GetReturnRequest().GetRefundAmountVnd(), tc.wantNetRef)
				}
				if len(h.payment.recordReturnFeeCalls) == 0 {
					t.Fatalf("expected immediate RecordReturnShippingFee attempt")
				}
				for i, c := range h.payment.recordReturnFeeCalls {
					if c.BuyerWithheldVnd == nil || c.GetBuyerWithheldVnd() != tc.wantWithheld {
						t.Fatalf("immediate call %d buyer_withheld_vnd = %v, want %d", i+1, c.BuyerWithheldVnd, tc.wantWithheld)
					}
				}

				// Simulate payment.refunded arriving before watchdog runs (when net > 0).
				if tc.wantNetRef > 0 {
					if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-ref-"+tc.name, events.PaymentRefundedPayload{
						RefundID: "ref-" + tc.name, PaymentID: "pay-t26-" + tc.name, OrderID: ordID,
						AmountVND: tc.wantNetRef, Reason: "return refund",
					}); err != nil {
						t.Fatalf("HandlePaymentRefunded: %v", err)
					}
				}

				h.payment.recordReturnFeeErr = nil
				h.payment.recordReturnFeeCalls = nil
				handled, err := h.svc.ScanPendingReturnShippingFees(context.Background())
				if err != nil || handled != 1 {
					t.Fatalf("ScanPendingReturnShippingFees = (%d, %v), want (1, nil)", handled, err)
				}
				if len(h.payment.recordReturnFeeCalls) != 1 {
					t.Fatalf("watchdog calls = %d, want 1", len(h.payment.recordReturnFeeCalls))
				}
				wd := h.payment.recordReturnFeeCalls[0]
				if wd.BuyerWithheldVnd == nil || wd.GetBuyerWithheldVnd() != tc.wantWithheld {
					t.Fatalf("watchdog buyer_withheld_vnd = %v, want %d", wd.BuyerWithheldVnd, tc.wantWithheld)
				}
			})
		}
	})

	t.Run("NonBuyerBearer_LeavesBuyerWithheldNil", func(t *testing.T) {
		for _, bearer := range []string{"SELLER", "PLATFORM"} {
			t.Run(bearer, func(t *testing.T) {
				h := newTestHarness()
				sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
				now := time.Now().UTC()

				ordID := "ord-t26-nonbuyer-" + bearer
				grpID := "grp-t26-nonbuyer-" + bearer
				rrID := "rr-t26-nonbuyer-" + bearer
				h.store.SeedLegacyOrder(
					db.CheckoutGroup{
						ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
						PaymentID: "pay-t26-nb-" + bearer, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
						SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
					},
					db.Order{
						ID: ordID, OrderCode: "NM-T26-NB", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
						Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: "pay-t26-nb-" + bearer, PaymentStatus: "SUCCEEDED",
						SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
						SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
					},
					[]db.OrderItem{
						{ID: "it-nb", OrderID: ordID, SKUID: "SKU-NB", ProductID: "p-nb", ProductName: "Item", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
					},
				)
				h.store.SeedReturnRequestForTest(db.ReturnRequest{
					ID:              rrID,
					OrderID:         ordID,
					OrderCode:       "NM-T26-NB",
					BuyerID:         "buyer-1",
					ShopID:          "shop-1",
					Reason:          "Hàng lỗi",
					Status:          "RECEIVED",
					GoodsReceived:   true,
					RefundAmountVND: 200000,
					ReturnFeeVND:    30000,
					ReturnFeeBearer: bearer,
					CreatedAt:       now,
					UpdatedAt:       now,
				})

				if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
					ReturnRequestId: rrID,
				}); err != nil {
					t.Fatalf("ConfirmReturnReceived(%s): %v", bearer, err)
				}
				if len(h.payment.recordReturnFeeCalls) != 1 {
					t.Fatalf("expected 1 RecordReturnShippingFee call, got %d", len(h.payment.recordReturnFeeCalls))
				}
				if got := h.payment.recordReturnFeeCalls[0]; got.BuyerWithheldVnd != nil {
					t.Fatalf("bearer=%s buyer_withheld_vnd = %v, want nil", bearer, *got.BuyerWithheldVnd)
				}
			})
		}
	})
}
