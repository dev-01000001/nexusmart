package service

import (
	"encoding/json"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/order/internal/events"
)

func TestR8_B09_OrderReturnUpdatedPayloadCarriesReturnType(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	t.Run("RefundRequestAndTransitionsEmitReturnTypeREFUND", func(t *testing.T) {
		h := newTestHarness()
		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r8-refund-ev", SalesChannelStorefront, "shop-1")

		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Không vừa ý",
		})
		if err != nil {
			t.Fatalf("RequestReturn(REFUND): %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
			Note:            "Hàng nguyên vẹn",
		}); err != nil {
			t.Fatalf("RespondReturn(REJECT): %v", err)
		}

		var seenPending, seenRejected bool
		for _, ob := range h.store.OutboxEvents() {
			if ob.EventType != events.SubjectOrderReturnUpdated {
				continue
			}
			var p events.OrderReturnUpdatedPayload
			if err := json.Unmarshal(ob.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal order.return_updated: %v", err)
			}
			if p.ReturnRequestID != retID {
				continue
			}
			if p.ReturnType != "REFUND" {
				t.Fatalf("order.return_updated(%s) return_type = %q, want REFUND", p.Status, p.ReturnType)
			}
			if p.Status == "PENDING" {
				seenPending = true
			}
			if p.Status == "REJECTED" {
				seenRejected = true
			}
		}
		if !seenPending || !seenRejected {
			t.Fatalf("expected PENDING and REJECTED events for REFUND, got pending=%v rejected=%v", seenPending, seenRejected)
		}
	})

	t.Run("ExchangeRequestAndTransitionsEmitReturnTypeEXCHANGE", func(t *testing.T) {
		h := newTestHarness()
		h.product.skus["sku-1-alt"] = &productv1.SKU{
			Id:             "sku-1-alt",
			ProductId:      "prod-1",
			ShopId:         "shop-1",
			ProductName:    "Mechanical Keyboard",
			Name:           "Linear Switch",
			PriceVnd:       1000000,
			AvailableStock: 10,
			IsActive:       true,
			WeightGrams:    600,
		}
		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r8-exch-ev", SalesChannelStorefront, "shop-1")

		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:       ord.GetId(),
			Reason:        "Không vừa kích cỡ",
			ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId: "sku-1-alt",
		})
		if err != nil {
			t.Fatalf("RequestReturn(EXCHANGE): %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
			Note:            "Đồng ý đổi sang kích cỡ khác",
		}); err != nil {
			t.Fatalf("RespondReturn(EXCHANGE): %v", err)
		}

		var seenPending, seenExchanged bool
		for _, ob := range h.store.OutboxEvents() {
			if ob.EventType != events.SubjectOrderReturnUpdated {
				continue
			}
			var p events.OrderReturnUpdatedPayload
			if err := json.Unmarshal(ob.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal order.return_updated: %v", err)
			}
			if p.ReturnRequestID != retID {
				continue
			}
			if p.ReturnType != "EXCHANGE" {
				t.Fatalf("order.return_updated(%s) return_type = %q, want EXCHANGE", p.Status, p.ReturnType)
			}
			if p.Status == "PENDING" {
				seenPending = true
			}
			if p.Status == "EXCHANGED" {
				seenExchanged = true
			}
		}
		if !seenPending || !seenExchanged {
			t.Fatalf("expected PENDING and EXCHANGED events for EXCHANGE, got pending=%v exchanged=%v", seenPending, seenExchanged)
		}
	})

	t.Run("AdminSwitchesEscalatedRefundToEXCHANGE_EmitsReturnTypeEXCHANGE", func(t *testing.T) {
		h := newTestHarness()
		h.product.skus["sku-1-alt"] = &productv1.SKU{
			Id:             "sku-1-alt",
			ProductId:      "prod-1",
			ShopId:         "shop-1",
			ProductName:    "Mechanical Keyboard",
			Name:           "Linear Switch",
			PriceVnd:       1000000,
			AvailableStock: 10,
			IsActive:       true,
			WeightGrams:    600,
		}
		ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-r8-admin-exch-ev", SalesChannelStorefront, "shop-1")

		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Không vừa",
		})
		if err != nil {
			t.Fatalf("RequestReturn(REFUND): %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
			Note:            "Hàng bình thường",
		}); err != nil {
			t.Fatalf("RespondReturn(REJECT): %v", err)
		}
		if _, err := h.svc.EscalateReturn(buyerCtx, &orderv1.EscalateReturnRequest{
			ReturnRequestId: retID,
			Reason:          "Đề nghị đổi sang mẫu khác",
		}); err != nil {
			t.Fatalf("EscalateReturn: %v", err)
		}
		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_EXCHANGE,
			ExchangeSkuId:   "sku-1-alt",
			Note:            "Phê duyệt đổi hàng",
		}); err != nil {
			t.Fatalf("AdminResolveReturn(EXCHANGE): %v", err)
		}

		var seenExchanged bool
		for _, ob := range h.store.OutboxEvents() {
			if ob.EventType != events.SubjectOrderReturnUpdated {
				continue
			}
			var p events.OrderReturnUpdatedPayload
			if err := json.Unmarshal(ob.PayloadJSON, &p); err != nil {
				t.Fatalf("unmarshal order.return_updated: %v", err)
			}
			if p.ReturnRequestID == retID && p.Status == "EXCHANGED" {
				seenExchanged = true
				if p.ReturnType != "EXCHANGE" {
					t.Fatalf("admin EXCHANGED return_type = %q, want EXCHANGE", p.ReturnType)
				}
			}
		}
		if !seenExchanged {
			t.Fatalf("expected EXCHANGED outbox event")
		}
	})
}
