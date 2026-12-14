package service

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
)

func deliverPaymentRefundSettledWire(t *testing.T, svc *OrderService, eventID string, body map[string]any) {
	t.Helper()
	payloadBytes, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal payment.refund_settled payload: %v", err)
	}
	envBytes, err := json.Marshal(events.Envelope{
		EventID:    eventID,
		EventType:  events.SubjectPaymentRefundSettled,
		OccurredAt: time.Now().UTC(),
		Payload:    payloadBytes,
	})
	if err != nil {
		t.Fatalf("marshal envelope: %v", err)
	}
	consumer := events.NewConsumer(
		nil,
		nil,
		nil,
		svc,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		"NEXUSMART",
	)
	action, err := consumer.ProcessRawMessage(context.Background(), events.SubjectPaymentRefundSettled, envBytes, nil, 1)
	if err != nil || action != events.ActionAck {
		t.Fatalf("ProcessRawMessage(%s): action=%v err=%v", eventID, action, err)
	}
}

func collectReturnUpdatedRawPayloads(t *testing.T, outbox []db.OutboxEvent, retID string) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, ob := range outbox {
		if ob.EventType != events.SubjectOrderReturnUpdated {
			continue
		}
		var m map[string]any
		if err := json.Unmarshal(ob.PayloadJSON, &m); err != nil {
			t.Fatalf("unmarshal order.return_updated outbox: %v", err)
		}
		if id, _ := m["return_request_id"].(string); id == retID {
			out = append(out, m)
		}
	}
	return out
}

func assertJSONInt64Field(t *testing.T, m map[string]any, key string, want int64) {
	t.Helper()
	raw, exists := m[key]
	if !exists {
		t.Fatalf("expected JSON key %q=%d to be present, got payload %v", key, want, m)
	}
	num, ok := raw.(float64)
	if !ok || int64(num) != want {
		t.Fatalf("JSON key %q = %v (%T), want %d (payload=%v)", key, raw, raw, want, m)
	}
}

func assertJSONStringField(t *testing.T, m map[string]any, key, want string) {
	t.Helper()
	raw, exists := m[key]
	if want == "" {
		if exists {
			t.Fatalf("expected JSON key %q to be omitted, got %v (payload=%v)", key, raw, m)
		}
		return
	}
	if !exists {
		t.Fatalf("expected JSON key %q=%q to be present, got payload %v", key, want, m)
	}
	got, ok := raw.(string)
	if !ok || got != want {
		t.Fatalf("JSON key %q = %v (%T), want %q (payload=%v)", key, raw, raw, want, m)
	}
}

// TestRV1412_R2_ZeroValuePartialReturnNotStuckInRefunding verifies that returning a 0-VND item
// (e.g. free gift or 100%-voucher-discounted item) in a partial return on a paid multi-item order
// transitions cleanly to REFUNDED and completes the order for kept items instead of getting stuck
// in REFUNDING permanently.
func TestRV1412_R2_ZeroValuePartialReturnNotStuckInRefunding(t *testing.T) {
	for _, tc := range []struct {
		name      string
		feeBearer string
		feeVND    int64
		ordIDSuf  string
	}{
		{name: "SellerBearer_25kFee", feeBearer: "SELLER", feeVND: 25000, ordIDSuf: "seller"},
		{name: "PlatformBearer_ZeroFee", feeBearer: "PLATFORM", feeVND: 0, ordIDSuf: "platform"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newTestHarness()
			sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
			now := time.Now().UTC()
			ordID := "ord-rv1412-r2-zero-" + tc.ordIDSuf
			grpID := "grp-" + ordID
			p1ID := "pay-" + ordID
			retID := "rr-" + ordID

			h.store.SeedLegacyOrder(
				db.CheckoutGroup{
					ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
					PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				db.Order{
					ID: ordID, OrderCode: "NM-R2-ZERO-" + tc.ordIDSuf, CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
					Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
					SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				[]db.OrderItem{
					{ID: "it-main-" + tc.ordIDSuf, OrderID: ordID, SKUID: "SKU-MAIN", ProductID: "P-MAIN", ProductName: "Main Item", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
					{ID: "it-gift-" + tc.ordIDSuf, OrderID: ordID, SKUID: "SKU-GIFT", ProductID: "P-GIFT", ProductName: "Free Gift", UnitPriceVND: 0, EffectiveUnitPriceVND: 0, Quantity: 1, LineTotalVND: 0},
				},
			)
			h.store.SeedReturnRequestForTest(db.ReturnRequest{
				ID: retID, OrderID: ordID, OrderCode: "NM-R2-ZERO-" + tc.ordIDSuf, BuyerID: "buyer-1", ShopID: "shop-1",
				Reason: "Return defective 0-VND gift", ItemsJSON: []byte(`[{"order_item_id":"it-gift-` + tc.ordIDSuf + `","sku_id":"SKU-GIFT","quantity":1}]`),
				Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 0,
				ReturnFeeVND: tc.feeVND, ReturnFeeBearer: tc.feeBearer,
				CreatedAt: now, UpdatedAt: now,
			})

			pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
			pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
			createCalls := 0
			h.payment.onGetPayment = pm.handleGetPayment
			h.payment.onListRefunds = pm.handleListRefunds
			h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
				createCalls++
				return pm.handleCreateRefund(ctx, req)
			}

			resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
				ReturnRequestId: retID,
			})
			if err != nil {
				t.Fatalf("ConfirmReturnReceived: %v", err)
			}
			if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
				t.Fatalf("return status = %s, want REFUNDED (must not stick in REFUNDING)", resp.GetReturnRequest().GetStatus())
			}
			if createCalls != 0 {
				t.Fatalf("expected 0 CreateRefund calls for 0-VND gift partial return, got %d", createCalls)
			}

			ordAfter, err := h.store.GetOrderWithDetails(context.Background(), ordID)
			if err != nil {
				t.Fatalf("GetOrderWithDetails: %v", err)
			}
			if ordAfter.Order.Status != "COMPLETED" {
				t.Fatalf("order status = %s, want COMPLETED for kept paid item", ordAfter.Order.Status)
			}

			retEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
			var refundedPayload map[string]any
			for _, ev := range retEvents {
				if ev["status"] == "REFUNDED" {
					refundedPayload = ev
				}
			}
			if refundedPayload == nil {
				t.Fatalf("expected order.return_updated(REFUNDED) event, got %v", retEvents)
			}
			assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 0)
			assertJSONStringField(t, refundedPayload, "refund_method", "")
		})
	}
}

// TestRV1412_R2_ReturnUpdatedRefundedPayload verifies the round-2 order.return_updated event contract:
//   - refund_amount_vnd (*int64, omitempty) and refund_method (string, omitempty) are emitted ONLY when status == REFUNDED
//   - 1-leg return emits settled amount + payment.refund_settled.method (never inferred from orders.payment_method)
//   - 2-leg return (200,000 + 15,000 -> 215,000) sums settled legs and omits refund_method if legs differ
//   - buyer-borne return fee consuming entire refund emits explicit refund_amount_vnd: 0 and omits refund_method
func TestRV1412_R2_ReturnUpdatedRefundedPayload(t *testing.T) {
	t.Run("SingleLeg_BankTransfer_EmitsAmountAndMethodOnlyOnRefunded", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID = "ord-rv1412-r2-1leg-bt", "grp-rv1412-r2-1leg-bt", "pay-rv1412-r2-1leg-bt"
		retID := "rr-" + ordID

		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
				PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			db.Order{
				ID: ordID, OrderCode: "NM-R2-1LEG-BT", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
				Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
				SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
				SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
			},
			[]db.OrderItem{
				{ID: "it-1leg-bt", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
			},
		)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-R2-1LEG-BT", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Defective", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 200000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		// Intermediate REFUNDING event MUST omit refund_amount_vnd and refund_method.
		midEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
		if len(midEvents) == 0 {
			t.Fatalf("expected REFUNDING order.return_updated event")
		}
		for _, ev := range midEvents {
			if ev["status"] == "REFUNDING" {
				if _, ok := ev["refund_amount_vnd"]; ok {
					t.Fatalf("REFUNDING event must omit refund_amount_vnd, got %v", ev)
				}
				assertJSONStringField(t, ev, "refund_method", "")
			}
		}

		legKey := "order-return-refund:" + ordID
		ref := pm.byIdemKey[legKey]
		if ref == nil {
			t.Fatalf("expected created refund leg %s", legKey)
		}
		pm.settle(legKey)

		deliverPaymentRefundSettledWire(t, h.svc, "ev-r2-1leg-bt-settle", map[string]any{
			"refund_id":       ref.GetRefundId(),
			"payment_id":      p1ID,
			"order_id":        ordID,
			"user_id":         "buyer-1",
			"amount_vnd":      200000,
			"reason":          "Order return refund",
			"idempotency_key": legKey,
			"method":          "BANK_TRANSFER",
		})

		allEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
		var refundedPayload map[string]any
		for _, ev := range allEvents {
			if ev["status"] == "REFUNDED" {
				refundedPayload = ev
			}
		}
		if refundedPayload == nil {
			t.Fatalf("expected REFUNDED order.return_updated event, got %v", allEvents)
		}
		assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 200000)
		assertJSONStringField(t, refundedPayload, "refund_method", "BANK_TRANSFER")
	})

	t.Run("SingleLeg_ZaloPay_FallbackAndEmptyNeverInferOrderPaymentMethod", func(t *testing.T) {
		for _, tc := range []struct {
			name          string
			settledMethod string
			wantMethod    string
		}{
			{name: "ZaloPayWallet", settledMethod: "ZALOPAY", wantMethod: "ZALOPAY"},
			{name: "ZaloPayFallbackToBankTransfer", settledMethod: "BANK_TRANSFER", wantMethod: "BANK_TRANSFER"},
			{name: "UnknownEmptyMethodNotInferredFromOrder", settledMethod: "", wantMethod: ""},
		} {
			t.Run(tc.name, func(t *testing.T) {
				h := newTestHarness()
				sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
				now := time.Now().UTC()
				ordID := "ord-rv1412-r2-zp-" + tc.name
				grpID := "grp-" + ordID
				p1ID := "pay-" + ordID
				retID := "rr-" + ordID

				h.store.SeedLegacyOrder(
					db.CheckoutGroup{
						ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "ZALOPAY",
						PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
						SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
					},
					db.Order{
						ID: ordID, OrderCode: "NM-R2-ZP", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
						Status: "RETURN_REQUESTED", PaymentMethod: "ZALOPAY", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
						SubtotalVND: 200000, TotalPayableVND: 200000, RefundedVND: 0,
						SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
					},
					[]db.OrderItem{
						{ID: "it-" + ordID, OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Item", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
					},
				)
				h.store.SeedReturnRequestForTest(db.ReturnRequest{
					ID: retID, OrderID: ordID, OrderCode: "NM-R2-ZP", BuyerID: "buyer-1", ShopID: "shop-1",
					Reason: "Defective", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
					RefundAmountVND: 200000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
				})

				pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
				pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
				h.payment.onGetPayment = pm.handleGetPayment
				h.payment.onCreateRefund = pm.handleCreateRefund
				h.payment.onListRefunds = pm.handleListRefunds

				if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
					t.Fatalf("ConfirmReturnReceived: %v", err)
				}
				legKey := "order-return-refund:" + ordID
				ref := pm.byIdemKey[legKey]
				pm.settle(legKey)

				body := map[string]any{
					"refund_id":       ref.GetRefundId(),
					"payment_id":      p1ID,
					"order_id":        ordID,
					"user_id":         "buyer-1",
					"amount_vnd":      200000,
					"reason":          "Order return refund",
					"idempotency_key": legKey,
				}
				if tc.settledMethod != "" {
					body["method"] = tc.settledMethod
				}
				deliverPaymentRefundSettledWire(t, h.svc, "ev-r2-zp-"+tc.name, body)

				allEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
				var refundedPayload map[string]any
				for _, ev := range allEvents {
					if ev["status"] == "REFUNDED" {
						refundedPayload = ev
					}
				}
				if refundedPayload == nil {
					t.Fatalf("expected REFUNDED order.return_updated event")
				}
				assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 200000)
				assertJSONStringField(t, refundedPayload, "refund_method", tc.wantMethod)
			})
		}
	})

	t.Run("TwoLegs_200kPlus15k_SameMethod_SumsTo215k", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-rv1412-r2-2leg-same", "grp-rv1412-r2-2leg-same", "pay-p1-r2-same", "pay-p2-r2-same", "ch-r2-same"
		surRef := store.AddressSurchargeRefPrefix + chID
		retID := "rr-" + ordID

		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 15000, 215000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-R2-2LEG", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Full return with surcharge", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 215000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 15000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		leg1Key := "order-return-refund:" + ordID
		leg2Key := "order-return-refund:" + ordID + ":" + p2ID
		r1 := pm.byIdemKey[leg1Key]
		r2 := pm.byIdemKey[leg2Key]
		if r1 == nil || r2 == nil || r1.GetAmountVnd() != 200000 || r2.GetAmountVnd() != 15000 {
			t.Fatalf("expected legs (200000, 15000), got r1=%+v r2=%+v", r1, r2)
		}

		pm.settle(leg1Key)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-r2-2leg-same-1", map[string]any{
			"refund_id":       r1.GetRefundId(),
			"payment_id":      p1ID,
			"order_id":        ordID,
			"user_id":         "buyer-1",
			"amount_vnd":      200000,
			"reason":          "Order return refund",
			"idempotency_key": leg1Key,
			"method":          "BANK_TRANSFER",
		})
		// After leg 1 only, must NOT emit REFUNDED yet.
		for _, ev := range collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID) {
			if ev["status"] == "REFUNDED" {
				t.Fatalf("must not emit REFUNDED before leg 2 settles: %v", ev)
			}
		}

		pm.settle(leg2Key)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-r2-2leg-same-2", map[string]any{
			"refund_id":       r2.GetRefundId(),
			"payment_id":      p2ID,
			"order_id":        surRef,
			"user_id":         "buyer-1",
			"amount_vnd":      15000,
			"reason":          "Order return refund",
			"idempotency_key": leg2Key,
			"method":          "BANK_TRANSFER",
		})

		allEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
		var refundedPayload map[string]any
		for _, ev := range allEvents {
			if ev["status"] == "REFUNDED" {
				refundedPayload = ev
			}
		}
		if refundedPayload == nil {
			t.Fatalf("expected REFUNDED order.return_updated event after both legs settled")
		}
		assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 215000)
		assertJSONStringField(t, refundedPayload, "refund_method", "BANK_TRANSFER")
	})

	t.Run("TwoLegs_200kPlus15k_MixedMethods_OmitsRefundMethod", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		now := time.Now().UTC()
		const ordID, grpID, p1ID, p2ID, chID = "ord-rv1412-r2-2leg-mix", "grp-rv1412-r2-2leg-mix", "pay-p1-r2-mix", "pay-p2-r2-mix", "ch-r2-mix"
		surRef := store.AddressSurchargeRefPrefix + chID
		retID := "rr-" + ordID

		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 15000, 215000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: retID, OrderID: ordID, OrderCode: "NM-R2-2LEG-MIX", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Full return mixed methods", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
			RefundAmountVND: 215000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 15000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID}); err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}

		leg1Key := "order-return-refund:" + ordID
		leg2Key := "order-return-refund:" + ordID + ":" + p2ID
		r1 := pm.byIdemKey[leg1Key]
		r2 := pm.byIdemKey[leg2Key]

		pm.settle(leg1Key)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-r2-2leg-mix-1", map[string]any{
			"refund_id":       r1.GetRefundId(),
			"payment_id":      p1ID,
			"order_id":        ordID,
			"user_id":         "buyer-1",
			"amount_vnd":      200000,
			"reason":          "Order return refund",
			"idempotency_key": leg1Key,
			"method":          "ZALOPAY",
		})

		pm.settle(leg2Key)
		deliverPaymentRefundSettledWire(t, h.svc, "ev-r2-2leg-mix-2", map[string]any{
			"refund_id":       r2.GetRefundId(),
			"payment_id":      p2ID,
			"order_id":        surRef,
			"user_id":         "buyer-1",
			"amount_vnd":      15000,
			"reason":          "Order return refund",
			"idempotency_key": leg2Key,
			"method":          "BANK_TRANSFER",
		})

		allEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
		var refundedPayload map[string]any
		for _, ev := range allEvents {
			if ev["status"] == "REFUNDED" {
				refundedPayload = ev
			}
		}
		if refundedPayload == nil {
			t.Fatalf("expected REFUNDED order.return_updated event after mixed-method legs settled")
		}
		assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 215000)
		assertJSONStringField(t, refundedPayload, "refund_method", "")
	})

	t.Run("BuyerFeeConsumesEntireRefund_EmitsExplicitZeroAmount", func(t *testing.T) {
		t.Run("FullReturn_18kOrder_30kBuyerFee", func(t *testing.T) {
			h := newTestHarness()
			sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
			now := time.Now().UTC()
			const ordID, grpID, p1ID = "ord-rv1412-r2-fee0-full", "grp-rv1412-r2-fee0-full", "pay-rv1412-r2-fee0-full"
			retID := "rr-" + ordID

			h.store.SeedLegacyOrder(
				db.CheckoutGroup{
					ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "ZALOPAY",
					PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 18000,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				db.Order{
					ID: ordID, OrderCode: "NM-R2-FEE0-FULL", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
					Status: "RETURN_REQUESTED", PaymentMethod: "ZALOPAY", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
					SubtotalVND: 18000, TotalPayableVND: 18000, RefundedVND: 0,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				[]db.OrderItem{
					{ID: "it-fee0-full", OrderID: ordID, SKUID: "SKU-1", ProductID: "P-1", ProductName: "Small Item", UnitPriceVND: 18000, EffectiveUnitPriceVND: 18000, Quantity: 1, LineTotalVND: 18000},
				},
			)
			h.store.SeedReturnRequestForTest(db.ReturnRequest{
				ID: retID, OrderID: ordID, OrderCode: "NM-R2-FEE0-FULL", BuyerID: "buyer-1", ShopID: "shop-1",
				Reason: "Buyer changed mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
				RefundAmountVND: 18000, ReturnFeeVND: 30000, ReturnFeeBearer: "BUYER",
				CreatedAt: now, UpdatedAt: now,
			})

			pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
			pm.addPayment(p1ID, grpID, map[string]int64{ordID: 18000})
			h.payment.onGetPayment = pm.handleGetPayment
			h.payment.onCreateRefund = pm.handleCreateRefund
			h.payment.onListRefunds = pm.handleListRefunds

			resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID})
			if err != nil {
				t.Fatalf("ConfirmReturnReceived: %v", err)
			}
			if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
				t.Fatalf("return status = %s, want REFUNDED", resp.GetReturnRequest().GetStatus())
			}

			allEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
			var refundedPayload map[string]any
			for _, ev := range allEvents {
				if ev["status"] == "REFUNDED" {
					refundedPayload = ev
				}
			}
			if refundedPayload == nil {
				t.Fatalf("expected REFUNDED order.return_updated event")
			}
			assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 0)
			assertJSONStringField(t, refundedPayload, "refund_method", "")
		})

		t.Run("PartialReturn_15kItem_25kBuyerFee", func(t *testing.T) {
			h := newTestHarness()
			sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
			now := time.Now().UTC()
			const ordID, grpID, p1ID = "ord-rv1412-r2-fee0-part", "grp-rv1412-r2-fee0-part", "pay-rv1412-r2-fee0-part"
			retID := "rr-" + ordID

			h.store.SeedLegacyOrder(
				db.CheckoutGroup{
					ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
					PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 215000,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				db.Order{
					ID: ordID, OrderCode: "NM-R2-FEE0-PART", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
					Status: "RETURN_REQUESTED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
					SubtotalVND: 215000, TotalPayableVND: 215000, RefundedVND: 0,
					SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
				},
				[]db.OrderItem{
					{ID: "it-keep-part", OrderID: ordID, SKUID: "SKU-KEEP", ProductID: "P-1", ProductName: "Kept", UnitPriceVND: 200000, EffectiveUnitPriceVND: 200000, Quantity: 1, LineTotalVND: 200000},
					{ID: "it-ret-part", OrderID: ordID, SKUID: "SKU-RET", ProductID: "P-2", ProductName: "Returned", UnitPriceVND: 15000, EffectiveUnitPriceVND: 15000, Quantity: 1, LineTotalVND: 15000},
				},
			)
			h.store.SeedReturnRequestForTest(db.ReturnRequest{
				ID: retID, OrderID: ordID, OrderCode: "NM-R2-FEE0-PART", BuyerID: "buyer-1", ShopID: "shop-1",
				Reason: "Buyer changed mind on small item", ItemsJSON: []byte(`[{"order_item_id":"it-ret-part","sku_id":"SKU-RET","quantity":1}]`),
				Status: "RECEIVED", GoodsReceived: true,
				RefundAmountVND: 15000, ReturnFeeVND: 25000, ReturnFeeBearer: "BUYER",
				CreatedAt: now, UpdatedAt: now,
			})

			pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
			pm.addPayment(p1ID, grpID, map[string]int64{ordID: 215000})
			h.payment.onGetPayment = pm.handleGetPayment
			h.payment.onCreateRefund = pm.handleCreateRefund
			h.payment.onListRefunds = pm.handleListRefunds

			resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: retID})
			if err != nil {
				t.Fatalf("ConfirmReturnReceived: %v", err)
			}
			if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
				t.Fatalf("return status = %s, want REFUNDED", resp.GetReturnRequest().GetStatus())
			}

			ordAfter, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
			if ordAfter.Order.Status != "COMPLETED" {
				t.Fatalf("order status = %s, want COMPLETED for kept item", ordAfter.Order.Status)
			}

			allEvents := collectReturnUpdatedRawPayloads(t, h.store.OutboxEvents(), retID)
			var refundedPayload map[string]any
			for _, ev := range allEvents {
				if ev["status"] == "REFUNDED" {
					refundedPayload = ev
				}
			}
			if refundedPayload == nil {
				t.Fatalf("expected REFUNDED order.return_updated event")
			}
			assertJSONInt64Field(t, refundedPayload, "refund_amount_vnd", 0)
			assertJSONStringField(t, refundedPayload, "refund_method", "")
		})
	})
}
