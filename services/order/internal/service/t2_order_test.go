package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestT2_L15_ConfirmReturnReceivedRestocksImmediatelyOnPendingRefund(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	t.Run("VietQR_PendingRefund_RestocksImmediatelyAndIdempotentOnSettlement", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "t2-l15-vietqr", SalesChannelStorefront, "shop-1")

		const pendingRefundID = "ref-t2-l15-vietqr-1"
		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       pendingRefundID,
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		retReq, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Hàng lỗi nhẹ",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		acc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retReq.GetReturnRequestId(),
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		})
		if err != nil {
			t.Fatalf("RespondReturn(ACCEPT_RETURN): %v", err)
		}
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-t2-l15-ret-deliv", events.ShipmentUpdatedPayload{
			OrderID:         ord.GetId(),
			ReturnRequestID: retReq.GetReturnRequestId(),
			TrackingCode:    acc.GetReturnRequest().GetReturnTrackingCode(),
			Status:          "delivered",
			Direction:       "RETURN",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated(RETURN delivered): %v", err)
		}

		confirmCountBefore := len(h.product.confirmCalls)
		confirmedBeforeRestock := false
		h.product.onRestock = func(_ context.Context, _ *productv1.RestockOrderItemsRequest) {
			h.product.mu.Lock()
			confirmedBeforeRestock = len(h.product.confirmCalls) > confirmCountBefore
			h.product.mu.Unlock()
		}

		confResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: retReq.GetReturnRequestId(),
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if confResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("status = %v, want REFUNDING while refund is PENDING", confResp.GetReturnRequest().GetStatus())
		}
		if len(h.product.restockCalls) != 1 {
			t.Fatalf("expected RestockOrderItems called 1 time on ConfirmReturnReceived even when refund is PENDING, got %d", len(h.product.restockCalls))
		}
		if !confirmedBeforeRestock {
			t.Fatalf("P0-2 violated: expected ConfirmStock to run before RestockOrderItems")
		}
		rrMid, err := h.store.GetReturnRequest(context.Background(), retReq.GetReturnRequestId(), "")
		if err != nil {
			t.Fatalf("GetReturnRequest mid: %v", err)
		}
		if !rrMid.Request.ShouldRestock || !rrMid.Request.RestockDone || rrMid.Request.RefundDone {
			t.Fatalf("expected should_restock=true, restock_done=true, refund_done=false; got should=%v restock_done=%v refund_done=%v",
				rrMid.Request.ShouldRestock, rrMid.Request.RestockDone, rrMid.Request.RefundDone)
		}

		// Watchdog must not re-call CreateRefund or RestockOrderItems while waiting for settlement.
		if handled, wErr := h.svc.ScanRefundingReturns(context.Background()); wErr != nil || handled != 0 {
			t.Fatalf("ScanRefundingReturns = (%d, %v), want (0, nil)", handled, wErr)
		}
		if len(h.product.restockCalls) != 1 || len(h.payment.refundCalls) != 1 {
			t.Fatalf("watchdog re-called downstream: restock=%d refund=%d", len(h.product.restockCalls), len(h.payment.refundCalls))
		}

		// Settlement arrives later -> transitions to REFUNDED with NO second RestockOrderItems call.
		if err := h.svc.onPaymentRefundSettledForReturn(context.Background(), events.PaymentRefundedPayload{
			RefundID:       pendingRefundID,
			PaymentID:      ord.GetPaymentId(),
			OrderID:        ord.GetId(),
			AmountVND:      ord.GetTotalPayableVnd(),
			Reason:         "Order return refund",
			IdempotencyKey: "order-return-refund:" + ord.GetId(),
		}, true); err != nil {
			t.Fatalf("onPaymentRefundSettledForReturn: %v", err)
		}

		rrFinal, err := h.store.GetReturnRequest(context.Background(), retReq.GetReturnRequestId(), "")
		if err != nil {
			t.Fatalf("GetReturnRequest final: %v", err)
		}
		if rrFinal.Request.Status != "REFUNDED" || !rrFinal.Request.RefundDone || !rrFinal.Request.RestockDone {
			t.Fatalf("final return state = status=%s refund_done=%v restock_done=%v, want REFUNDED/true/true",
				rrFinal.Request.Status, rrFinal.Request.RefundDone, rrFinal.Request.RestockDone)
		}
		if len(h.product.restockCalls) != 1 {
			t.Fatalf("expected NO second RestockOrderItems call after settlement, got %d", len(h.product.restockCalls))
		}
	})

	t.Run("COD_PendingRefund_RestocksImmediatelyAndIdempotentOnSettlement", func(t *testing.T) {
		h := newTestHarness()
		now := time.Now().UTC()

		const ordID = "ord-t2-l15-cod"
		const grpID = "grp-t2-l15-cod"
		const retID = "rr-t2-l15-cod"
		const pendingRefundID = "ref-t2-l15-cod-1"

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "COD",
				PaymentID: "pay-t2-l15-cod", PaymentStatus: "SUCCEEDED", TotalPayableVND: 150000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-T2-L15-COD", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "COD", PaymentID: "pay-t2-l15-cod", PaymentStatus: "SUCCEEDED",
				SubtotalVND: 150000, TotalPayableVND: 150000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-cod-l15", OrderID: ordID, SKUID: "sku-1", ProductID: "prod-1", ProductName: "Shirt", UnitPriceVND: 150000, EffectiveUnitPriceVND: 150000, Quantity: 2, LineTotalVND: 150000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID:              retID,
			OrderID:         ordID,
			OrderCode:       "NM-T2-L15-COD",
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

		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       pendingRefundID,
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		confirmedBeforeRestock := false
		h.product.onRestock = func(_ context.Context, _ *productv1.RestockOrderItemsRequest) {
			h.product.mu.Lock()
			confirmedBeforeRestock = len(h.product.confirmCalls) == 1 && h.product.confirmCalls[0] == grpID
			h.product.mu.Unlock()
		}

		confResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: retID,
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived(COD): %v", err)
		}
		if confResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("COD return status = %v, want REFUNDING", confResp.GetReturnRequest().GetStatus())
		}
		if len(h.product.restockCalls) != 1 {
			t.Fatalf("COD ConfirmReturnReceived expected 1 RestockOrderItems call, got %d", len(h.product.restockCalls))
		}
		if !confirmedBeforeRestock {
			t.Fatalf("COD P0-2 violated: expected ConfirmStock(%s) before RestockOrderItems", grpID)
		}
		rrMid, err := h.store.GetReturnRequest(context.Background(), retID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest mid: %v", err)
		}
		if !rrMid.Request.RestockDone || rrMid.Request.RefundDone {
			t.Fatalf("COD mid state: restock_done=%v refund_done=%v, want true/false", rrMid.Request.RestockDone, rrMid.Request.RefundDone)
		}

		if err := h.svc.onPaymentRefundSettledForReturn(context.Background(), events.PaymentRefundedPayload{
			RefundID:       pendingRefundID,
			PaymentID:      "pay-t2-l15-cod",
			OrderID:        ordID,
			AmountVND:      125000,
			Reason:         "Order return refund",
			IdempotencyKey: "order-return-refund:" + ordID,
		}, true); err != nil {
			t.Fatalf("onPaymentRefundSettledForReturn(COD): %v", err)
		}
		rrFinal, _ := h.store.GetReturnRequest(context.Background(), retID, "")
		if rrFinal.Request.Status != "REFUNDED" || !rrFinal.Request.RefundDone || !rrFinal.Request.RestockDone {
			t.Fatalf("COD final state: status=%s refund_done=%v restock_done=%v, want REFUNDED/true/true",
				rrFinal.Request.Status, rrFinal.Request.RefundDone, rrFinal.Request.RestockDone)
		}
		if len(h.product.restockCalls) != 1 {
			t.Fatalf("COD settlement must not call RestockOrderItems a second time, got %d", len(h.product.restockCalls))
		}
	})

	t.Run("AcceptRefund_ShouldRestockFalse_Unchanged", func(t *testing.T) {
		h := newTestHarness()
		ord := seedDeliveredVietQROrderForQA4(t, h, "t2-l15-accept-refund", SalesChannelStorefront, "shop-1")

		const pendingRefundID = "ref-t2-l15-norestock-1"
		h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			return &paymentv1.CreateRefundResponse{
				Refund: &paymentv1.Refund{
					RefundId:       pendingRefundID,
					PaymentId:      req.GetPaymentId(),
					OrderId:        req.GetOrderId(),
					AmountVnd:      req.GetAmountVnd(),
					Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING,
					IdempotencyKey: req.GetIdempotencyKey(),
				},
			}, nil
		}

		retReq, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Hàng móp nhẹ",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		resp, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retReq.GetReturnRequestId(),
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_REFUND,
		})
		if err != nil {
			t.Fatalf("RespondReturn(ACCEPT_REFUND): %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("status = %v, want REFUNDING", resp.GetReturnRequest().GetStatus())
		}
		if len(h.product.restockCalls) != 0 {
			t.Fatalf("ACCEPT_REFUND must not restock, got %d calls", len(h.product.restockCalls))
		}
		rrMid, _ := h.store.GetReturnRequest(context.Background(), retReq.GetReturnRequestId(), "")
		if rrMid.Request.ShouldRestock || rrMid.Request.RestockDone {
			t.Fatalf("ACCEPT_REFUND expected should_restock=false restock_done=false, got %v/%v",
				rrMid.Request.ShouldRestock, rrMid.Request.RestockDone)
		}

		if err := h.svc.onPaymentRefundSettledForReturn(context.Background(), events.PaymentRefundedPayload{
			RefundID:       pendingRefundID,
			PaymentID:      ord.GetPaymentId(),
			OrderID:        ord.GetId(),
			AmountVND:      ord.GetTotalPayableVnd(),
			Reason:         "Order return refund",
			IdempotencyKey: "order-return-refund:" + ord.GetId(),
		}, true); err != nil {
			t.Fatalf("onPaymentRefundSettledForReturn: %v", err)
		}
		if len(h.product.restockCalls) != 0 {
			t.Fatalf("ACCEPT_REFUND after settlement must still have 0 restock calls, got %d", len(h.product.restockCalls))
		}
	})
}

func TestT2_V22_BulkOrderListingsMaskRecipientPhone(t *testing.T) {
	h := newTestHarness()
	now := time.Now().UTC()

	buyer1Ctx := ctxWithUser("buyer-1", "buyer", "")
	seller1Ctx := ctxWithUser("seller-1", "seller", "shop-1")
	cskhCtx := ctxWithUser("cskh-1", "cskh", "")
	accountantCtx := ctxWithUser("acct-1", "accountant", "")
	adminCtx := ctxWithUser("admin-1", "admin", "")
	superAdminCtx := ctxWithUser("super-1", "super_admin", "")
	opsCtx := ctxWithUser("ops-1", "ops", "")

	addr1JSON, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Nguyen Van A",
		RecipientPhone: "0901234567",
		ProvinceCode:   "79",
		ProvinceName:   "Ho Chi Minh",
		StreetAddress:  "123 Le Loi",
	})
	addr2JSON, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Tran Thi B",
		RecipientPhone: "0909999999",
		ProvinceCode:   "01",
		ProvinceName:   "Ha Noi",
		StreetAddress:  "99 Trang Tien",
	})
	addrStaffJSON, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "CSKH Personal",
		RecipientPhone: "0988777666",
		ProvinceCode:   "79",
		ProvinceName:   "Ho Chi Minh",
		StreetAddress:  "10 Nguyen Hue",
	})

	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: "grp-v22-1", BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
			PaymentID: "pay-v22-1", PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: "ord-v22-1", OrderCode: "NM-V22-0001", CheckoutGroupID: "grp-v22-1",
			BuyerID: "buyer-1", ShopID: "shop-1", Status: "CANCELLED", PaymentMethod: "VIETQR",
			PaymentID: "pay-v22-1", PaymentStatus: "SUCCEEDED", SubtotalVND: 200000, TotalPayableVND: 200000,
			ShippingAddressJSON: addr1JSON, OrphanShipmentNeedsManualReview: true,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		nil,
	)
	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: "grp-v22-2", BuyerID: "buyer-2", Status: "COMPLETED", PaymentMethod: "COD",
			PaymentID: "pay-v22-2", PaymentStatus: "PENDING", TotalPayableVND: 300000,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-2", CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: "ord-v22-2", OrderCode: "NM-V22-0002", CheckoutGroupID: "grp-v22-2",
			BuyerID: "buyer-2", ShopID: "shop-2", Status: "CONFIRMED", PaymentMethod: "COD",
			PaymentID: "pay-v22-2", PaymentStatus: "PENDING", SubtotalVND: 300000, TotalPayableVND: 300000,
			ShippingAddressJSON: addr2JSON,
			SalesChannel:        SalesChannelStorefront, StorefrontShopID: "shop-2", CreatedAt: now, UpdatedAt: now,
		},
		nil,
	)
	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: "grp-v22-staff", BuyerID: "cskh-1", Status: "COMPLETED", PaymentMethod: "COD",
			PaymentID: "pay-v22-staff", PaymentStatus: "PENDING", TotalPayableVND: 100000,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: "ord-v22-staff", OrderCode: "NM-V22-0003", CheckoutGroupID: "grp-v22-staff",
			BuyerID: "cskh-1", ShopID: "shop-1", Status: "CONFIRMED", PaymentMethod: "COD",
			PaymentID: "pay-v22-staff", PaymentStatus: "PENDING", SubtotalVND: 100000, TotalPayableVND: 100000,
			ShippingAddressJSON: addrStaffJSON,
			SalesChannel:        SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		nil,
	)

	wantMask1 := logger.MaskPhone("0901234567")
	wantMask2 := logger.MaskPhone("0909999999")

	staffCallers := []struct {
		name string
		ctx  context.Context
	}{
		{"cskh", cskhCtx},
		{"accountant", accountantCtx},
		{"ops", opsCtx},
		{"admin", adminCtx},
		{"super_admin", superAdminCtx},
	}

	for _, sc := range staffCallers {
		sc := sc
		t.Run("ListOrdersNeedingReview_"+sc.name, func(t *testing.T) {
			resp, err := h.svc.ListOrdersNeedingReview(sc.ctx, &orderv1.ListOrdersNeedingReviewRequest{Page: 1, PageSize: 20})
			if err != nil {
				t.Fatalf("ListOrdersNeedingReview(%s): %v", sc.name, err)
			}
			if len(resp.GetOrders()) != 1 {
				t.Fatalf("ListOrdersNeedingReview(%s) count = %d, want 1", sc.name, len(resp.GetOrders()))
			}
			got := resp.GetOrders()[0].GetShippingAddress().GetRecipientPhone()
			if got != wantMask1 {
				t.Fatalf("ListOrdersNeedingReview(%s) recipient_phone = %q, want masked %q", sc.name, got, wantMask1)
			}
		})

		t.Run("ListOrders_RoleScopeBypass_"+sc.name, func(t *testing.T) {
			// Bypass 1: role_scope="seller" with empty shop_id/buyer_id returns all tenants.
			respSellerAll, err := h.svc.ListOrders(sc.ctx, &orderv1.ListOrdersRequest{
				RoleScope: "seller",
			})
			if err != nil {
				t.Fatalf("ListOrders(seller, empty) as %s: %v", sc.name, err)
			}
			if len(respSellerAll.GetOrders()) < 2 {
				t.Fatalf("expected >= 2 orders, got %d", len(respSellerAll.GetOrders()))
			}
			for _, o := range respSellerAll.GetOrders() {
				got := o.GetShippingAddress().GetRecipientPhone()
				if !strings.Contains(got, "*") {
					t.Fatalf("ListOrders(role_scope=seller) as %s leaked raw phone %q for order %s", sc.name, got, o.GetId())
				}
			}

			// Bypass 2: role_scope="buyer" with arbitrary shop_id.
			respBuyerShop, err := h.svc.ListOrders(sc.ctx, &orderv1.ListOrdersRequest{
				RoleScope: "buyer",
				ShopId:    "shop-2",
			})
			if err != nil {
				t.Fatalf("ListOrders(buyer, shop-2) as %s: %v", sc.name, err)
			}
			if len(respBuyerShop.GetOrders()) != 1 {
				t.Fatalf("expected 1 order for shop-2, got %d", len(respBuyerShop.GetOrders()))
			}
			if got := respBuyerShop.GetOrders()[0].GetShippingAddress().GetRecipientPhone(); got != wantMask2 {
				t.Fatalf("ListOrders(role_scope=buyer, shop_id=shop-2) as %s leaked phone %q, want %q", sc.name, got, wantMask2)
			}

			// Bypass 3: role_scope="buyer" with another buyer_id.
			respOtherBuyer, err := h.svc.ListOrders(sc.ctx, &orderv1.ListOrdersRequest{
				RoleScope: "buyer",
				BuyerId:   "buyer-2",
			})
			if err != nil {
				t.Fatalf("ListOrders(buyer, buyer-2) as %s: %v", sc.name, err)
			}
			if len(respOtherBuyer.GetOrders()) != 1 {
				t.Fatalf("expected 1 order for buyer-2, got %d", len(respOtherBuyer.GetOrders()))
			}
			if got := respOtherBuyer.GetOrders()[0].GetShippingAddress().GetRecipientPhone(); got != wantMask2 {
				t.Fatalf("ListOrders(role_scope=buyer, buyer_id=buyer-2) as %s leaked phone %q, want %q", sc.name, got, wantMask2)
			}
		})
	}

	// Authorized callers keep existing unmasked behavior:
	t.Run("AuthorizedCallersPreserveUnmaskedPhone", func(t *testing.T) {
		// Buyer viewing their own orders.
		bResp, err := h.svc.ListOrders(buyer1Ctx, &orderv1.ListOrdersRequest{RoleScope: "buyer"})
		if err != nil || len(bResp.GetOrders()) != 1 {
			t.Fatalf("buyer ListOrders = (%+v, %v)", bResp, err)
		}
		if got := bResp.GetOrders()[0].GetShippingAddress().GetRecipientPhone(); got != "0901234567" {
			t.Fatalf("buyer ListOrders phone = %q, want unmasked 0901234567", got)
		}

		// Seller viewing their own shop's orders.
		sResp, err := h.svc.ListOrders(seller1Ctx, &orderv1.ListOrdersRequest{RoleScope: "seller"})
		if err != nil || len(sResp.GetOrders()) != 2 {
			t.Fatalf("seller ListOrders = (%d, %v), want 2 orders for shop-1", len(sResp.GetOrders()), err)
		}
		for _, o := range sResp.GetOrders() {
			if strings.Contains(o.GetShippingAddress().GetRecipientPhone(), "*") {
				t.Fatalf("seller ListOrders must keep unmasked phone for own shop order %s, got %q",
					o.GetId(), o.GetShippingAddress().GetRecipientPhone())
			}
		}

		// Staff viewing their OWN personal purchases as buyer.
		ownResp, err := h.svc.ListOrders(cskhCtx, &orderv1.ListOrdersRequest{RoleScope: "buyer", BuyerId: "cskh-1"})
		if err != nil || len(ownResp.GetOrders()) != 1 {
			t.Fatalf("cskh own buyer ListOrders = (%+v, %v)", ownResp, err)
		}
		if got := ownResp.GetOrders()[0].GetShippingAddress().GetRecipientPhone(); got != "0988777666" {
			t.Fatalf("cskh own buyer ListOrders phone = %q, want unmasked 0988777666", got)
		}

		// Single-order GetOrder for staff holding orders.read remains unmasked.
		gResp, err := h.svc.GetOrder(cskhCtx, &orderv1.GetOrderRequest{OrderId: "ord-v22-1"})
		if err != nil {
			t.Fatalf("cskh GetOrder: %v", err)
		}
		if got := gResp.GetOrder().GetShippingAddress().GetRecipientPhone(); got != "0901234567" {
			t.Fatalf("single-order GetOrder phone = %q, want unmasked 0901234567", got)
		}
	})
}

func TestT2_L21_ReturnShipmentCreationNoDuplicateAwaitingShipmentEvent(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	collectAwaitingEvents := func(t *testing.T, h *testHarness, retID string) []events.OrderReturnUpdatedPayload {
		t.Helper()
		var out []events.OrderReturnUpdatedPayload
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType != events.SubjectOrderReturnUpdated {
				continue
			}
			var p events.OrderReturnUpdatedPayload
			if err := json.Unmarshal(ev.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal order.return_updated: %v", err)
			}
			if p.ReturnRequestID == retID && p.Status == "AWAITING_SHIPMENT" {
				out = append(out, p)
			}
		}
		return out
	}

	t.Run("RespondReturn_AcceptReturn_EmitsSingleAwaitingShipmentEventWithTracking", func(t *testing.T) {
		h := newTestHarness()
		ord := createDeliveredOrderHelper(t, h, "t2-l21-seller", orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR)
		retResp, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Hàng không đúng mô tả",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		acc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retResp.GetReturnRequestId(),
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
			Note:            "Đồng ý nhận lại hàng",
		})
		if err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}

		evs := collectAwaitingEvents(t, h, retResp.GetReturnRequestId())
		if len(evs) != 1 {
			t.Fatalf("expected exactly 1 AWAITING_SHIPMENT order.return_updated event, got %d: %+v", len(evs), evs)
		}
		if evs[0].PreviousStatus != "PENDING" {
			t.Fatalf("previous_status = %q, want PENDING (must not be self-transition AWAITING_SHIPMENT)", evs[0].PreviousStatus)
		}
		if evs[0].ReturnTrackingCode == "" || evs[0].ReturnTrackingCode != acc.GetReturnRequest().GetReturnTrackingCode() {
			t.Fatalf("return_tracking_code = %q, want %q", evs[0].ReturnTrackingCode, acc.GetReturnRequest().GetReturnTrackingCode())
		}
	})

	t.Run("AdminResolveReturn_ReturnAndRefund_EmitsSingleAwaitingShipmentEventWithTracking", func(t *testing.T) {
		h := newTestHarness()
		ord := createDeliveredOrderHelper(t, h, "t2-l21-admin", orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR)
		retResp, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Hàng lỗi",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retResp.GetReturnRequestId(),
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
			Note:            "Không lỗi",
		}); err != nil {
			t.Fatalf("RespondReturn(REJECT): %v", err)
		}
		if _, err := h.svc.EscalateReturn(buyerCtx, &orderv1.EscalateReturnRequest{
			ReturnRequestId: retResp.GetReturnRequestId(),
			Reason:          "Đề nghị admin phân xử",
		}); err != nil {
			t.Fatalf("EscalateReturn: %v", err)
		}
		adm, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retResp.GetReturnRequestId(),
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_RETURN_AND_REFUND,
			Note:            "Cho phép trả hàng hoàn tiền",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}

		evs := collectAwaitingEvents(t, h, retResp.GetReturnRequestId())
		if len(evs) != 1 {
			t.Fatalf("expected exactly 1 AWAITING_SHIPMENT order.return_updated event, got %d: %+v", len(evs), evs)
		}
		if evs[0].PreviousStatus != "ESCALATED" {
			t.Fatalf("previous_status = %q, want ESCALATED", evs[0].PreviousStatus)
		}
		if evs[0].ReturnTrackingCode == "" || evs[0].ReturnTrackingCode != adm.GetReturnRequest().GetReturnTrackingCode() {
			t.Fatalf("return_tracking_code = %q, want %q", evs[0].ReturnTrackingCode, adm.GetReturnRequest().GetReturnTrackingCode())
		}
	})

	t.Run("ShippingOutageThenWatchdogRecovery_EmitsSingleAwaitingShipmentEventWithTracking", func(t *testing.T) {
		h := newTestHarness()
		ord := createDeliveredOrderHelper(t, h, "t2-l21-retry", orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR)
		retResp, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Hàng lỗi",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		h.shipping.createReturnShipErr = status.Error(codes.Unavailable, "shipping down")
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retResp.GetReturnRequestId(),
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		}); err != nil {
			t.Fatalf("RespondReturn during outage: %v", err)
		}
		if evs := collectAwaitingEvents(t, h, retResp.GetReturnRequestId()); len(evs) != 0 {
			t.Fatalf("expected 0 AWAITING_SHIPMENT events while shipment creation is pending, got %d", len(evs))
		}

		h.shipping.createReturnShipErr = nil
		if n, err := h.svc.ScanReturnPendingShipments(context.Background()); err != nil || n != 1 {
			t.Fatalf("ScanReturnPendingShipments = (%d, %v), want (1, nil)", n, err)
		}
		evs := collectAwaitingEvents(t, h, retResp.GetReturnRequestId())
		if len(evs) != 1 {
			t.Fatalf("expected exactly 1 AWAITING_SHIPMENT event after recovery, got %d: %+v", len(evs), evs)
		}
		if evs[0].PreviousStatus != "PENDING" || evs[0].ReturnTrackingCode == "" {
			t.Fatalf("unexpected AWAITING_SHIPMENT event after recovery: %+v", evs[0])
		}
	})

	t.Run("NoShippingClient_EmitsSingleAwaitingShipmentEvent", func(t *testing.T) {
		h := newTestHarness()
		ord := createDeliveredOrderHelper(t, h, "t2-l21-noship", orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR)
		retResp, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Hàng lỗi",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		h.svc.clients.Shipping = nil
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retResp.GetReturnRequestId(),
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		}); err != nil {
			t.Fatalf("RespondReturn(no shipping): %v", err)
		}
		evs := collectAwaitingEvents(t, h, retResp.GetReturnRequestId())
		if len(evs) != 1 || evs[0].PreviousStatus != "PENDING" {
			t.Fatalf("expected 1 PENDING->AWAITING_SHIPMENT event when shipping client nil, got %+v", evs)
		}
	})
}
