package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// capEnforcingRefundMock simulates payment service's per-payment sub-order refund cap
// (validate_suborder_refund_cap -> RefundExceedsPaid) and refund idempotency_key deduplication.
type capEnforcingRefundMock struct {
	mu            sync.Mutex
	caps          map[string]int64
	refundedByPay map[string]int64
	byIdemKey     map[string]*paymentv1.Refund
	returnStatus  paymentv1.RefundStatus
	seq           int
}

func newCapEnforcingRefundMock(caps map[string]int64, st paymentv1.RefundStatus) *capEnforcingRefundMock {
	cp := make(map[string]int64, len(caps))
	for k, v := range caps {
		cp[k] = v
	}
	if st == paymentv1.RefundStatus_REFUND_STATUS_UNSPECIFIED {
		st = paymentv1.RefundStatus_REFUND_STATUS_DONE
	}
	return &capEnforcingRefundMock{
		caps:          cp,
		refundedByPay: make(map[string]int64),
		byIdemKey:     make(map[string]*paymentv1.Refund),
		returnStatus:  st,
	}
}

func (m *capEnforcingRefundMock) handle(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
		if existing, ok := m.byIdemKey[key]; ok {
			if existing.GetPaymentId() != req.GetPaymentId() {
				return nil, status.Errorf(codes.AlreadyExists, "idempotency_key %s reused for different payment", key)
			}
			if !strings.HasPrefix(strings.ToLower(key), "order-cancel-refund:") && existing.GetAmountVnd() != req.GetAmountVnd() {
				return nil, status.Errorf(codes.AlreadyExists, "idempotency_key %s reused with different amount (%d != %d)", key, existing.GetAmountVnd(), req.GetAmountVnd())
			}
			return &paymentv1.CreateRefundResponse{Refund: existing, AlreadyExisted: true}, nil
		}
	}
	pid := strings.TrimSpace(req.GetPaymentId())
	capVND, ok := m.caps[pid]
	if !ok {
		return nil, status.Errorf(codes.NotFound, "unknown payment_id %q", pid)
	}
	if req.GetAmountVnd() <= 0 {
		return nil, status.Errorf(codes.InvalidArgument, "refund amount must be positive")
	}
	if m.refundedByPay[pid]+req.GetAmountVnd() > capVND {
		return nil, status.Errorf(codes.FailedPrecondition,
			"RefundExceedsPaid: requested %d + already %d exceeds payment %s cap %d",
			req.GetAmountVnd(), m.refundedByPay[pid], pid, capVND)
	}
	m.seq++
	affectsEscrow := true
	ref := &paymentv1.Refund{
		RefundId:       fmt.Sprintf("rf-t27-%d", m.seq),
		PaymentId:      pid,
		OrderId:        req.GetOrderId(),
		AmountVnd:      req.GetAmountVnd(),
		Reason:         req.GetReason(),
		IdempotencyKey: req.GetIdempotencyKey(),
		Status:         m.returnStatus,
		AffectsEscrow:  &affectsEscrow,
	}
	m.refundedByPay[pid] += req.GetAmountVnd()
	if key := strings.TrimSpace(req.GetIdempotencyKey()); key != "" {
		m.byIdemKey[key] = ref
	}
	return &paymentv1.CreateRefundResponse{Refund: ref, AlreadyExisted: false}, nil
}

func (m *capEnforcingRefundMock) handleListRefunds(_ context.Context, req *paymentv1.ListRefundsRequest) (*paymentv1.ListRefundsResponse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	oid := strings.TrimSpace(req.GetOrderId())
	var out []*paymentv1.Refund
	for _, r := range m.byIdemKey {
		if oid == "" || r.GetOrderId() == oid {
			out = append(out, r)
		}
	}
	return &paymentv1.ListRefundsResponse{Refunds: out, Total: int64(len(out))}, nil
}

func createPaidVietQROrderWithPaidSurcharge(
	t *testing.T,
	h *testHarness,
	buyerID string,
	idemPrefix string,
	surchargeDelta int64,
) (ord *orderv1.Order, origPayID string, origTotal int64, surchargePayID string, surchargeRef string, surchargeCreateReq *paymentv1.CreatePaymentRequest) {
	t.Helper()
	buyerCtx := ctxWithUser(buyerID, "buyer", "")
	ord0 := createTestPaidVietQROrder(t, h, buyerID, idemPrefix+"-co")
	origPayID = ord0.GetPaymentId()
	origTotal = ord0.GetTotalPayableVnd()
	origFee := ord0.GetShippingFeeVnd()

	addrFar := registerBuyerAddr(h, "addr-far-"+idemPrefix, buyerID, "Tran Thi Binh", "0912345678", "01", "Ha Noi", "00001", "Hoan Kiem", "50 Trang Tien")
	h.shipping.quotes = []*shippingv1.CarrierQuote{
		{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: origFee + surchargeDelta, CodSupported: true},
	}

	updResp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
		OrderId:                   ord0.GetId(),
		AddressId:                 addrFar,
		AcceptFeeIncrease:         true,
		ExpectedNewShippingFeeVnd: origFee + surchargeDelta,
		IdempotencyKey:            idemPrefix + "-sur",
	})
	if err != nil {
		t.Fatalf("UpdateOrderAddress surcharge initiate: %v", err)
	}
	surchargePayID = updResp.GetAddressChangePaymentId()
	surchargeCreateReq = h.payment.createCalls[len(h.payment.createCalls)-1]
	surchargeRef = surchargeCreateReq.GetOrderGroupId()

	if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
		EventID:         "ev-sur-paid-" + idemPrefix,
		EventType:       events.SubjectPaymentSucceeded,
		CheckoutGroupID: surchargeRef,
		PaymentID:       surchargePayID,
		Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
	}); err != nil {
		t.Fatalf("HandlePaymentResult surcharge succeeded: %v", err)
	}
	got, err := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord0.GetId()})
	if err != nil {
		t.Fatalf("GetOrder after surcharge: %v", err)
	}
	ord = got.GetOrder()
	if ord.GetTotalPayableVnd() != origTotal+surchargeDelta {
		t.Fatalf("order total after surcharge = %d, want %d", ord.GetTotalPayableVnd(), origTotal+surchargeDelta)
	}
	return ord, origPayID, origTotal, surchargePayID, surchargeRef, surchargeCreateReq
}

func extractJSONStringSliceField(t *testing.T, raw []byte, field string) []string {
	t.Helper()
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal payload JSON: %v", err)
	}
	v, ok := m[field]
	if !ok {
		return nil
	}
	var out []string
	if err := json.Unmarshal(v, &out); err != nil {
		t.Fatalf("unmarshal field %q: %v", field, err)
	}
	return out
}

// Invariant 1: Cancel of a paid online order with a paid surcharge refunds P1 + P2 in full,
// stops retrying cancel compensation, records both refunds onto orders.refunded_vnd, and emits
// surcharge_refs on order.cancelled.
func TestT27_Inv1_CancelPaidOrderWithSurcharge_RefundsP1AndP2AndClearsPendingComp(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	const surchargeDelta int64 = 25000

	ord, origPayID, origTotal, surPayID, surRef, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "t27-inv1", surchargeDelta)

	capMock := newCapEnforcingRefundMock(map[string]int64{
		origPayID: origTotal,
		surPayID:  surchargeDelta,
	}, paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	h.payment.onCreateRefund = capMock.handle
	h.payment.onListRefunds = capMock.handleListRefunds

	if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{
		OrderId: ord.GetId(),
		Reason:  "buyer_cancelled",
	}); err != nil {
		t.Fatalf("CancelOrder: %v", err)
	}

	if capMock.refundedByPay[origPayID] != origTotal {
		t.Fatalf("P1 refunded = %d, want %d (calls=%+v)", capMock.refundedByPay[origPayID], origTotal, h.payment.refundCalls)
	}
	if capMock.refundedByPay[surPayID] != surchargeDelta {
		t.Fatalf("P2 refunded = %d, want %d (calls=%+v)", capMock.refundedByPay[surPayID], surchargeDelta, h.payment.refundCalls)
	}

	agg, err := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if err != nil {
		t.Fatalf("GetOrderWithDetails: %v", err)
	}
	if agg.Order.PendingCancelCompensation {
		t.Fatalf("pending_cancel_compensation remained true after cancel of paid order with surcharge")
	}

	// Verify order.cancelled outbox carries surcharge_refs for legacy surcharge handling.
	var cancelSurchargeRefs []string
	for _, ev := range h.store.OutboxEvents() {
		if ev.EventType == events.SubjectOrderCancelled {
			var p events.OrderCancelledPayload
			if err := json.Unmarshal(ev.PayloadJSON, &p); err == nil && p.OrderID == ord.GetId() {
				cancelSurchargeRefs = extractJSONStringSliceField(t, ev.PayloadJSON, "surcharge_refs")
			}
		}
	}
	if len(cancelSurchargeRefs) != 1 || cancelSurchargeRefs[0] != surRef {
		t.Fatalf("order.cancelled surcharge_refs = %v, want [%s]", cancelSurchargeRefs, surRef)
	}

	// Simulate settlement of both P1 and P2 refunds -> orders.refunded_vnd must reach P1 + P2 and PaymentStatus=REFUNDED.
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rf-settle-p1", events.PaymentRefundedPayload{
		RefundID:       "rf-p1",
		PaymentID:      origPayID,
		OrderID:        ord.GetId(),
		AmountVND:      origTotal,
		Reason:         "buyer_cancelled",
		IdempotencyKey: "order-cancel-refund:" + ord.GetId(),
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled P1: %v", err)
	}
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-rf-settle-p2", events.PaymentRefundedPayload{
		RefundID:       "rf-p2",
		PaymentID:      surPayID,
		OrderID:        ord.GetId(),
		AmountVND:      surchargeDelta,
		Reason:         "buyer_cancelled",
		IdempotencyKey: "order-cancel-refund:" + ord.GetId() + ":" + surPayID,
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled P2: %v", err)
	}
	aggAfter, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if aggAfter.Order.RefundedVND != origTotal+surchargeDelta {
		t.Fatalf("orders.refunded_vnd = %d, want %d", aggAfter.Order.RefundedVND, origTotal+surchargeDelta)
	}
	if aggAfter.Order.PaymentStatus != "REFUNDED" {
		t.Fatalf("orders.payment_status = %q, want REFUNDED", aggAfter.Order.PaymentStatus)
	}
}

// Invariant 2: Failed delivery (SHIPPING -> RETURNED) and full return refund P1 + P2 without RefundExceedsPaid loop.
func TestT27_Inv2_FailedDeliveryAndFullReturnWithSurcharge_RefundsP1AndP2(t *testing.T) {
	t.Run("FailedDelivery_ShippingToReturned", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		const surchargeDelta int64 = 25000

		ord, origPayID, origTotal, surPayID, _, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "t27-inv2-fd", surchargeDelta)

		shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
			OrderId: ord.GetId(),
			ShopId:  "shop-1",
		})
		if err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-t27-ship-deliv", events.ShipmentUpdatedPayload{
			OrderID:      ord.GetId(),
			Status:       "delivering",
			TrackingCode: shipResp.GetTrackingCode(),
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated delivering: %v", err)
		}

		capMock := newCapEnforcingRefundMock(map[string]int64{
			origPayID: origTotal,
			surPayID:  surchargeDelta,
		}, paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		h.payment.onCreateRefund = capMock.handle
		h.payment.onListRefunds = capMock.handleListRefunds

		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-t27-ship-ret", events.ShipmentUpdatedPayload{
			OrderID:      ord.GetId(),
			Status:       "returned",
			TrackingCode: shipResp.GetTrackingCode(),
			Description:  "Delivery failed after 3 attempts",
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated returned failed (expected no RefundExceedsPaid): %v", err)
		}

		if capMock.refundedByPay[origPayID] != origTotal {
			t.Fatalf("P1 refunded = %d, want %d", capMock.refundedByPay[origPayID], origTotal)
		}
		if capMock.refundedByPay[surPayID] != surchargeDelta {
			t.Fatalf("P2 refunded = %d, want %d", capMock.refundedByPay[surPayID], surchargeDelta)
		}
		agg, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
		if agg.Order.PendingReturnCompensation {
			t.Fatalf("pending_return_compensation remained true after failed delivery refund")
		}
	})

	t.Run("FullReturn_RefundingToRefunded", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		const surchargeDelta int64 = 25000

		ord, origPayID, origTotal, surPayID, _, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "t27-inv2-fr", surchargeDelta)

		shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
			OrderId: ord.GetId(),
			ShopId:  "shop-1",
		})
		if err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-t27-fr-deliv", events.ShipmentUpdatedPayload{
			OrderID:      ord.GetId(),
			Status:       "delivered",
			TrackingCode: shipResp.GetTrackingCode(),
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated delivered: %v", err)
		}
		rrResp, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Hàng bị lỗi",
		})
		if err != nil {
			t.Fatalf("RequestReturn: %v", err)
		}
		rrID := rrResp.GetReturnRequestId()
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: rrID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
		}); err != nil {
			t.Fatalf("RespondReturn: %v", err)
		}
		rrAgg, _ := h.store.GetReturnRequest(context.Background(), rrID, "")
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-t27-fr-ret-deliv", events.ShipmentUpdatedPayload{
			OrderID:         ord.GetId(),
			ReturnRequestID: rrID,
			Direction:       "RETURN",
			Status:          "delivered",
			TrackingCode:    rrAgg.Request.ReturnTrackingCode,
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated return delivered: %v", err)
		}

		capMock := newCapEnforcingRefundMock(map[string]int64{
			origPayID: origTotal,
			surPayID:  surchargeDelta,
		}, paymentv1.RefundStatus_REFUND_STATUS_DONE)
		h.payment.onCreateRefund = capMock.handle
		h.payment.onListRefunds = capMock.handleListRefunds

		confResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: rrID,
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived failed: %v", err)
		}
		if confResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("return status = %v, want REFUNDED", confResp.GetReturnRequest().GetStatus())
		}
		if capMock.refundedByPay[origPayID] != origTotal {
			t.Fatalf("P1 refunded = %d, want %d", capMock.refundedByPay[origPayID], origTotal)
		}
		if capMock.refundedByPay[surPayID] != surchargeDelta {
			t.Fatalf("P2 refunded = %d, want %d", capMock.refundedByPay[surPayID], surchargeDelta)
		}
	})
}

func seedOrderWithAppliedSurcharge(t *testing.T, h *testHarness, ordID, grpID, p1ID, p2ID, chID string, p1Total, p2Amt, partialTarget int64) {
	t.Helper()
	now := time.Now().UTC()
	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
			PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: p1Total,
			SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: ordID, OrderCode: "NM-T27-" + ordID, CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "CONFIRMED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
			SubtotalVND: 200000, ShippingFeeVND: 20000, TotalPayableVND: p1Total, RefundedVND: 0,
			SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
		},
		[]db.OrderItem{
			{ID: "item-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "p-a", ProductName: "Item A", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
			{ID: "item-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "p-b", ProductName: "Item B", UnitPriceVND: 100000, EffectiveUnitPriceVND: 100000, Quantity: 1, LineTotalVND: 100000},
		},
	)
	// Apply a real paid surcharge address change through store methods (CONFIRMED -> APPLIED/COMPLETED).
	ctx := context.Background()
	opened, err := h.store.OpenOrderAddressChange(ctx, store.OpenAddressChangeParams{
		ID:                        chID,
		OrderID:                   ordID,
		BuyerID:                   "buyer-1",
		IdempotencyKey:            "idem-" + chID,
		RequestHash:               "hash-" + chID,
		NewAddressJSON:            []byte(`{"recipient_name":"B","recipient_phone":"0912345678","province_code":"01","ward_code":"00001","street_address":"50 Trang Tien"}`),
		CarrierCode:               "ghn",
		ServiceCode:               "standard",
		ExpectedOldShippingFeeVND: 20000,
		ExpectedOldTotalPayable:   p1Total,
		NewShippingFeeVND:         20000 + p2Amt,
		AppliedShippingFeeVND:     20000 + p2Amt,
		NewTotalPayableVND:        p1Total + p2Amt,
		FeeAdjusted:               true,
		InitialState:              store.AddressChangeStateAwaitingSurcharge,
		NeedsSurchargePayment:     true,
		SurchargeAmountVND:        p2Amt,
		SurchargePaymentMethod:    "VIETQR",
		ClaimToken:                "tok-" + chID,
		LeaseDuration:             time.Minute,
		Now:                       now,
	})
	if err != nil {
		t.Fatalf("OpenOrderAddressChange: %v", err)
	}
	if _, err := h.store.SaveAddressChangeSurchargePayment(ctx, store.SaveAddressChangeSurchargeParams{
		ChangeID:                 opened.Change.ID,
		OrderID:                  ordID,
		ExpectedClaimToken:       "tok-" + chID,
		SurchargePaymentID:       p2ID,
		SurchargePaymentMethod:   "VIETQR",
		SetOrderPendingPaymentID: true,
		ReleaseLease:             false,
		Now:                      now,
	}); err != nil {
		t.Fatalf("SaveAddressChangeSurchargePayment: %v", err)
	}
	nextLease := now.Add(time.Minute)
	if _, err := h.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
		ID:                 opened.Change.ID,
		ExpectedClaimToken: "tok-" + chID,
		State:              store.AddressChangeStateOpen,
		SurchargePaid:      true,
		ClaimedUntil:       &nextLease,
		ClaimToken:         "tok-" + chID,
		Now:                now,
	}); err != nil {
		t.Fatalf("AdvanceAddressChangeState: %v", err)
	}
	if _, err := h.store.ApplyAddressChangeToOrder(ctx, store.ApplyAddressChangeParams{
		ChangeID:      opened.Change.ID,
		OrderID:       ordID,
		ClaimToken:    "tok-" + chID,
		LeaseDuration: time.Minute,
		Now:           now,
	}); err != nil {
		t.Fatalf("ApplyAddressChangeToOrder: %v", err)
	}
	// Move order to RETURN_REQUESTED while keeping applied total_payable_vnd = p1Total + p2Amt.
	if _, err := h.store.TransitionOrderStatus(ctx, store.SingleOrderTransitionParams{
		OrderID:      ordID,
		TargetStatus: orderv1.OrderStatus_ORDER_STATUS_SHIPPING,
		ActorID:      "system",
		ActorRole:    "system",
		Now:          now,
	}); err != nil {
		t.Fatalf("TransitionOrderStatus SHIPPING: %v", err)
	}
	if _, err := h.store.TransitionOrderStatus(ctx, store.SingleOrderTransitionParams{
		OrderID:      ordID,
		TargetStatus: orderv1.OrderStatus_ORDER_STATUS_DELIVERED,
		ActorID:      "system",
		ActorRole:    "system",
		Now:          now,
	}); err != nil {
		t.Fatalf("TransitionOrderStatus DELIVERED: %v", err)
	}
	if _, err := h.store.TransitionOrderStatus(ctx, store.SingleOrderTransitionParams{
		OrderID:      ordID,
		TargetStatus: orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED,
		ActorID:      "buyer-1",
		ActorRole:    "buyer",
		Now:          now,
	}); err != nil {
		t.Fatalf("TransitionOrderStatus RETURN_REQUESTED: %v", err)
	}
	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID:              "rr-" + ordID,
		OrderID:         ordID,
		OrderCode:       "NM-T27-" + ordID,
		BuyerID:         "buyer-1",
		ShopID:          "shop-1",
		Reason:          "Trả 1 món",
		ItemsJSON:       []byte(`[{"order_item_id":"item-a","sku_id":"SKU-A","quantity":1}]`),
		Status:          "RECEIVED",
		GoodsReceived:   true,
		RefundAmountVND: partialTarget,
		ReturnFeeBearer: "SELLER",
		CreatedAt:       now,
		UpdatedAt:       now,
	})
}

func seedExtraAddressSurchargeOnOrder(t *testing.T, h *testHarness, ordID, chID, payID string, oldShip, oldTotal, deltaVND int64, abort bool) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UTC().Add(time.Second)
	opened, err := h.store.OpenOrderAddressChange(ctx, store.OpenAddressChangeParams{
		ID:                        chID,
		OrderID:                   ordID,
		BuyerID:                   "buyer-1",
		IdempotencyKey:            "idem-" + chID,
		RequestHash:               "hash-" + chID,
		NewAddressJSON:            []byte(`{"recipient_name":"B","recipient_phone":"0912345678","province_code":"01","ward_code":"00001","street_address":"99 Extra St"}`),
		CarrierCode:               "ghn",
		ServiceCode:               "standard",
		ExpectedOldShippingFeeVND: oldShip,
		ExpectedOldTotalPayable:   oldTotal,
		NewShippingFeeVND:         oldShip + deltaVND,
		AppliedShippingFeeVND:     oldShip + deltaVND,
		NewTotalPayableVND:        oldTotal + deltaVND,
		FeeAdjusted:               true,
		InitialState:              store.AddressChangeStateAwaitingSurcharge,
		NeedsSurchargePayment:     true,
		SurchargeAmountVND:        deltaVND,
		SurchargePaymentMethod:    "VIETQR",
		ClaimToken:                "tok-" + chID,
		LeaseDuration:             time.Minute,
		Now:                       now,
	})
	if err != nil {
		t.Fatalf("OpenOrderAddressChange %s: %v", chID, err)
	}
	if _, err := h.store.SaveAddressChangeSurchargePayment(ctx, store.SaveAddressChangeSurchargeParams{
		ChangeID:                 opened.Change.ID,
		OrderID:                  ordID,
		ExpectedClaimToken:       "tok-" + chID,
		SurchargePaymentID:       payID,
		SurchargePaymentMethod:   "VIETQR",
		SetOrderPendingPaymentID: !abort,
		ReleaseLease:             false,
		Now:                      now,
	}); err != nil {
		t.Fatalf("SaveAddressChangeSurchargePayment %s: %v", chID, err)
	}
	if abort {
		if _, err := h.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID:                 opened.Change.ID,
			ExpectedClaimToken: "tok-" + chID,
			State:              store.AddressChangeStateAborted,
			SurchargePaid:      true,
			Now:                now.Add(time.Second),
		}); err != nil {
			t.Fatalf("AdvanceAddressChangeState ABORTED %s: %v", chID, err)
		}
		return
	}
	nextLease := now.Add(time.Minute)
	if _, err := h.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
		ID:                 opened.Change.ID,
		ExpectedClaimToken: "tok-" + chID,
		State:              store.AddressChangeStateOpen,
		SurchargePaid:      true,
		ClaimedUntil:       &nextLease,
		ClaimToken:         "tok-" + chID,
		Now:                now.Add(time.Second),
	}); err != nil {
		t.Fatalf("AdvanceAddressChangeState OPEN %s: %v", chID, err)
	}
	if _, err := h.store.ApplyAddressChangeToOrder(ctx, store.ApplyAddressChangeParams{
		ChangeID:      opened.Change.ID,
		OrderID:       ordID,
		ClaimToken:    "tok-" + chID,
		LeaseDuration: time.Minute,
		Now:           now.Add(2 * time.Second),
	}); err != nil {
		t.Fatalf("ApplyAddressChangeToOrder %s: %v", chID, err)
	}
	if _, err := h.store.FinalizeAddressChangeShipment(ctx, store.FinalizeAddressChangeShipmentParams{
		ChangeID:   opened.Change.ID,
		OrderID:    ordID,
		ClaimToken: "tok-" + chID,
		Now:        now.Add(3 * time.Second),
	}); err != nil {
		t.Fatalf("FinalizeAddressChangeShipment %s: %v", chID, err)
	}
}

// Invariant 3: Partial return caps remain correct with a paid surcharge and never refund > P1 + P2.
func TestT27_Inv3_PartialReturnWithSurcharge_RefundCapsCorrect(t *testing.T) {

	t.Run("PartialBelowP1_RefundsOnlyP1", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		seedOrderWithAppliedSurcharge(t, h, "ord-p1-only", "grp-p1-only", "pay-p1-a", "pay-p2-a", "ch-a", 200000, 15000, 50000)

		capMock := newCapEnforcingRefundMock(map[string]int64{
			"pay-p1-a": 200000,
			"pay-p2-a": 15000,
		}, paymentv1.RefundStatus_REFUND_STATUS_DONE)
		h.payment.onCreateRefund = capMock.handle
		h.payment.onListRefunds = capMock.handleListRefunds

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: "rr-ord-p1-only"})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("return status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		if capMock.refundedByPay["pay-p1-a"] != 50000 || capMock.refundedByPay["pay-p2-a"] != 0 {
			t.Fatalf("refund split = (P1=%d, P2=%d), want (50000, 0)", capMock.refundedByPay["pay-p1-a"], capMock.refundedByPay["pay-p2-a"])
		}
	})

	t.Run("PartialSpansP1AndP2_SplitsCleanlyAndNeverExceedsP1PlusP2", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		// Heavily discounted order: P1 = 30k, P2 = 15k, total = 45k; partial target = 40k -> P1: 30k, P2: 10k.
		seedOrderWithAppliedSurcharge(t, h, "ord-span", "grp-span", "pay-p1-b", "pay-p2-b", "ch-b", 30000, 15000, 40000)

		capMock := newCapEnforcingRefundMock(map[string]int64{
			"pay-p1-b": 30000,
			"pay-p2-b": 15000,
		}, paymentv1.RefundStatus_REFUND_STATUS_DONE)
		h.payment.onCreateRefund = capMock.handle
		h.payment.onListRefunds = capMock.handleListRefunds

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: "rr-ord-span"})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived spanning P1+P2 failed: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("return status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		if capMock.refundedByPay["pay-p1-b"] != 30000 || capMock.refundedByPay["pay-p2-b"] != 10000 {
			t.Fatalf("refund split = (P1=%d, P2=%d), want (30000, 10000)", capMock.refundedByPay["pay-p1-b"], capMock.refundedByPay["pay-p2-b"])
		}
	})

	t.Run("OversizedPartialTarget_CappedAtP1PlusP2", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		// Partial target 100k exceeds P1(30k)+P2(15k)=45k -> must cap at 30k + 15k = 45k.
		seedOrderWithAppliedSurcharge(t, h, "ord-cap", "grp-cap", "pay-p1-c", "pay-p2-c", "ch-c", 30000, 15000, 100000)

		capMock := newCapEnforcingRefundMock(map[string]int64{
			"pay-p1-c": 30000,
			"pay-p2-c": 15000,
		}, paymentv1.RefundStatus_REFUND_STATUS_DONE)
		h.payment.onCreateRefund = capMock.handle
		h.payment.onListRefunds = capMock.handleListRefunds

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: "rr-ord-cap"})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived oversized partial target failed: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
			t.Fatalf("return status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
		}
		total := capMock.refundedByPay["pay-p1-c"] + capMock.refundedByPay["pay-p2-c"]
		if capMock.refundedByPay["pay-p1-c"] != 30000 || capMock.refundedByPay["pay-p2-c"] != 15000 || total != 45000 {
			t.Fatalf("refund split = (P1=%d, P2=%d, total=%d), want (30000, 15000, 45000)",
				capMock.refundedByPay["pay-p1-c"], capMock.refundedByPay["pay-p2-c"], total)
		}
	})
}

// Invariant 4: Surcharge allocation keeps synthetic order_id = address-surcharge:<ch_id> (Round 2 Item A)
// and order.completed emits surcharge_refs for applied surcharge settlement.
func TestT27_Inv4_SurchargeAllocationKeepsSyntheticOrderIDAndOrderCompletedEmitsSurchargeRefs(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	const surchargeDelta int64 = 25000

	ord, _, _, _, surRef, surReq := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "t27-inv4", surchargeDelta)

	if surReq.GetOrderGroupId() != surRef || surReq.GetIdempotencyKey() != surRef || surReq.GetSupersedePrevious() {
		t.Fatalf("Option A surcharge keys broken: group=%q key=%q supersede=%v",
			surReq.GetOrderGroupId(), surReq.GetIdempotencyKey(), surReq.GetSupersedePrevious())
	}
	if len(surReq.GetShopAllocations()) != 1 || surReq.GetShopAllocations()[0].GetOrderId() != surRef {
		t.Fatalf("surcharge ShopAllocations[0].OrderId = %q, want synthetic surcharge ref %q",
			surReq.GetShopAllocations()[0].GetOrderId(), surRef)
	}

	shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
		OrderId: ord.GetId(),
		ShopId:  "shop-1",
	})
	if err != nil {
		t.Fatalf("SellerShipOrder: %v", err)
	}
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-t27-inv4-deliv", events.ShipmentUpdatedPayload{
		OrderID:      ord.GetId(),
		Status:       "delivered",
		TrackingCode: shipResp.GetTrackingCode(),
	}); err != nil {
		t.Fatalf("HandleShipmentUpdated delivered: %v", err)
	}
	if _, err := h.svc.BuyerConfirmReceived(buyerCtx, &orderv1.BuyerConfirmReceivedRequest{OrderId: ord.GetId()}); err != nil {
		t.Fatalf("BuyerConfirmReceived: %v", err)
	}

	var completedSurchargeRefs []string
	for _, ev := range h.store.OutboxEvents() {
		if ev.EventType == events.SubjectOrderCompleted {
			var p events.OrderCompletedPayload
			if err := json.Unmarshal(ev.PayloadJSON, &p); err == nil && p.OrderID == ord.GetId() {
				completedSurchargeRefs = extractJSONStringSliceField(t, ev.PayloadJSON, "surcharge_refs")
			}
		}
	}
	if len(completedSurchargeRefs) != 1 || completedSurchargeRefs[0] != surRef {
		t.Fatalf("order.completed surcharge_refs = %v, want [%s]", completedSurchargeRefs, surRef)
	}
}

// Invariant 6: Orders without a surcharge behave identically (regression).
func TestT27_Inv6_OrderWithoutSurcharge_Regression(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	ord := createTestPaidVietQROrder(t, h, "buyer-1", "t27-inv6-reg")
	capMock := newCapEnforcingRefundMock(map[string]int64{
		ord.GetPaymentId(): ord.GetTotalPayableVnd(),
	}, paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	h.payment.onCreateRefund = capMock.handle
	h.payment.onListRefunds = capMock.handleListRefunds

	if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{
		OrderId: ord.GetId(),
		Reason:  "buyer_cancelled",
	}); err != nil {
		t.Fatalf("CancelOrder without surcharge: %v", err)
	}
	if len(h.payment.refundCalls) != 1 {
		t.Fatalf("expected 1 CreateRefund call without surcharge, got %d", len(h.payment.refundCalls))
	}
	if capMock.refundedByPay[ord.GetPaymentId()] != ord.GetTotalPayableVnd() {
		t.Fatalf("refunded = %d, want %d", capMock.refundedByPay[ord.GetPaymentId()], ord.GetTotalPayableVnd())
	}
	for _, ev := range h.store.OutboxEvents() {
		if ev.EventType == events.SubjectOrderCancelled {
			if refs := extractJSONStringSliceField(t, ev.PayloadJSON, "surcharge_refs"); len(refs) != 0 {
				t.Fatalf("order without surcharge must omit surcharge_refs, got %v", refs)
			}
		}
	}
}

// Edge cases across all invariants:
//  1. Multiple surcharges (P1 + P2 + P3) on a single order refunded cleanly on cancel.
//  2. Async VietQR PENDING return with surcharge: both settlement orders (P1->P2 and P2->P1) keep
//     the return in REFUNDING until ALL legs settle, preserve full RefundAmountVND, then transition
//     to REFUNDED with orders.refunded_vnd == P1 + P2 and payment_status == REFUNDED.
//  3. F11 PENDING_APPROVAL large return with surcharge: P2 creation is deferred until checker approves
//     and P1 settles, then P2 is created and settled.
//  4. Legacy surcharge payment.refunded (order_id="address-surcharge:<ch_id>") updates refunded_vnd
//     and flips payment_status, while ABORTED surcharge refund is ignored.
func TestT27_EdgeCases_MultiSurchargeAsyncReturnF11AndLegacyRefund(t *testing.T) {
	t.Run("MultipleSurcharges_P1_P2_P3_CancelRefundsAll", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		ord, p1ID, p1Amt, p2ID, surRef1, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "t27-multi", 15000)

		// Add a second applied paid surcharge P3 (+10,000 VND).
		const p3Amt int64 = 10000
		const ch2ID = "ch-t27-multi-2"
		const p3ID = "pay-p3-multi"
		seedExtraAddressSurchargeOnOrder(t, h, ord.GetId(), ch2ID, p3ID, ord.GetShippingFeeVnd(), ord.GetTotalPayableVnd(), p3Amt, false)

		capMock := newCapEnforcingRefundMock(map[string]int64{
			p1ID: p1Amt,
			p2ID: 15000,
			p3ID: p3Amt,
		}, paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		h.payment.onCreateRefund = capMock.handle
		h.payment.onListRefunds = capMock.handleListRefunds

		if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{
			OrderId: ord.GetId(),
			Reason:  "buyer_cancelled",
		}); err != nil {
			t.Fatalf("CancelOrder with 2 surcharges: %v", err)
		}
		if capMock.refundedByPay[p1ID] != p1Amt || capMock.refundedByPay[p2ID] != 15000 || capMock.refundedByPay[p3ID] != p3Amt {
			t.Fatalf("refundedByPay = %+v, want P1=%d P2=15000 P3=%d", capMock.refundedByPay, p1Amt, p3Amt)
		}
		// Verify order.cancelled emitted both surcharge_refs.
		var refs []string
		for _, ev := range h.store.OutboxEvents() {
			if ev.EventType == events.SubjectOrderCancelled {
				refs = extractJSONStringSliceField(t, ev.PayloadJSON, "surcharge_refs")
			}
		}
		wantRef2 := store.AddressSurchargeRefPrefix + ch2ID
		if len(refs) != 2 || refs[0] != surRef1 || refs[1] != wantRef2 {
			t.Fatalf("order.cancelled surcharge_refs = %v, want [%s %s]", refs, surRef1, wantRef2)
		}
	})

	t.Run("AsyncVietQRReturn_BothSettlementOrdersPreserveFullRefundAmount", func(t *testing.T) {
		type asyncCase struct {
			name          string
			p1Amt         int64
			p2Amt         int64
			returnTarget  int64
			p2RefundAmt   int64
			wantPayStatus string
			p2First       bool
		}
		cases := []asyncCase{
			{name: "Full_P1ThenP2", p1Amt: 100000, p2Amt: 20000, returnTarget: 120000, p2RefundAmt: 20000, wantPayStatus: "REFUNDED", p2First: false},
			{name: "Full_P2ThenP1", p1Amt: 100000, p2Amt: 20000, returnTarget: 120000, p2RefundAmt: 20000, wantPayStatus: "REFUNDED", p2First: true},
			// Partial return leaving 5,000 VND remainder on P2 (verifies no idempotency amount mismatch on Step 2b).
			{name: "PartialRemainder_P1ThenP2", p1Amt: 100000, p2Amt: 15000, returnTarget: 110000, p2RefundAmt: 10000, wantPayStatus: "SUCCEEDED", p2First: false},
			{name: "PartialRemainder_P2ThenP1", p1Amt: 100000, p2Amt: 15000, returnTarget: 110000, p2RefundAmt: 10000, wantPayStatus: "SUCCEEDED", p2First: true},
		}
		for _, tc := range cases {
			tc := tc
			t.Run(tc.name, func(t *testing.T) {
				h := newTestHarness()
				sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
				ordID := "ord-async-" + tc.name
				p1ID := "pay-p1-" + tc.name
				p2ID := "pay-p2-" + tc.name
				chID := "ch-" + tc.name
				seedOrderWithAppliedSurcharge(t, h, ordID, "grp-"+tc.name, p1ID, p2ID, chID, tc.p1Amt, tc.p2Amt, tc.returnTarget)

				// VietQR refunds return PENDING initially (async bank settlement).
				capMock := newCapEnforcingRefundMock(map[string]int64{
					p1ID: tc.p1Amt,
					p2ID: tc.p2Amt,
				}, paymentv1.RefundStatus_REFUND_STATUS_PENDING)
				h.payment.onCreateRefund = capMock.handle
				h.payment.onListRefunds = capMock.handleListRefunds

				resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
					ReturnRequestId: "rr-" + ordID,
				})
				if err != nil {
					t.Fatalf("ConfirmReturnReceived: %v", err)
				}
				if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
					t.Fatalf("status after PENDING CreateRefund = %v, want REFUNDING", resp.GetReturnRequest().GetStatus())
				}
				if len(h.payment.refundCalls) != 2 {
					t.Fatalf("expected 2 CreateRefund calls (P1 + P2), got %d", len(h.payment.refundCalls))
				}

				p1Key := "order-return-refund:" + ordID
				p2Key := "order-return-refund:" + ordID + ":" + p2ID
				p1RefID := capMock.byIdemKey[p1Key].GetRefundId()
				p2RefID := capMock.byIdemKey[p2Key].GetRefundId()
				settleP1 := func() {
					capMock.byIdemKey[p1Key].Status = paymentv1.RefundStatus_REFUND_STATUS_DONE
					if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settle-p1-"+tc.name, events.PaymentRefundedPayload{
						RefundID:       p1RefID,
						PaymentID:      p1ID,
						OrderID:        ordID,
						AmountVND:      tc.p1Amt,
						IdempotencyKey: p1Key,
					}); err != nil {
						t.Fatalf("HandlePaymentRefundSettled P1: %v", err)
					}
				}
				settleP2 := func() {
					capMock.byIdemKey[p2Key].Status = paymentv1.RefundStatus_REFUND_STATUS_DONE
					if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-settle-p2-"+tc.name, events.PaymentRefundedPayload{
						RefundID:       p2RefID,
						PaymentID:      p2ID,
						OrderID:        store.AddressSurchargeRefPrefix + chID, // test legacy order_id resolution too!
						AmountVND:      tc.p2RefundAmt,
						IdempotencyKey: p2Key,
					}); err != nil {
						t.Fatalf("HandlePaymentRefundSettled P2: %v", err)
					}
				}

				if tc.p2First {
					settleP2()
					aggMid, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
					if err != nil {
						t.Fatalf("GetReturnRequest mid: %v", err)
					}
					if aggMid.Request.Status != "REFUNDING" {
						t.Fatalf("status after only P2 settled = %s, want REFUNDING", aggMid.Request.Status)
					}
					settleP1()
				} else {
					settleP1()
					aggMid, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
					if err != nil {
						t.Fatalf("GetReturnRequest mid: %v", err)
					}
					if aggMid.Request.Status != "REFUNDING" {
						t.Fatalf("status after only P1 settled = %s, want REFUNDING", aggMid.Request.Status)
					}
					if aggMid.Request.RefundAmountVND != tc.returnTarget {
						t.Fatalf("RefundAmountVND shrunk to %d after P1 settled, want %d", aggMid.Request.RefundAmountVND, tc.returnTarget)
					}
					settleP2()
				}

				aggDone, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
				if err != nil {
					t.Fatalf("GetReturnRequest done: %v", err)
				}
				if aggDone.Request.Status != "REFUNDED" {
					t.Fatalf("final return status = %s, want REFUNDED", aggDone.Request.Status)
				}
				if aggDone.Request.RefundAmountVND != tc.returnTarget {
					t.Fatalf("final RefundAmountVND = %d, want %d", aggDone.Request.RefundAmountVND, tc.returnTarget)
				}
				finalAgg, err := h.store.GetOrderWithDetails(context.Background(), ordID)
				if err != nil {
					t.Fatalf("GetOrderWithDetails: %v", err)
				}
				if finalAgg.Order.RefundedVND != tc.returnTarget || finalAgg.Order.PaymentStatus != tc.wantPayStatus {
					t.Fatalf("final order = (refunded=%d, payment_status=%s), want (%d, %s)",
						finalAgg.Order.RefundedVND, finalAgg.Order.PaymentStatus, tc.returnTarget, tc.wantPayStatus)
				}
			})
		}
	})

	t.Run("F11PendingApproval_DefersSurchargeUntilP1ApprovedAndSettled", func(t *testing.T) {
		h := newTestHarness()
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ordID := "ord-f11-sur"
		p1ID := "pay-p1-f11"
		p2ID := "pay-p2-f11"
		chID := "ch-f11"
		seedOrderWithAppliedSurcharge(t, h, ordID, "grp-f11", p1ID, p2ID, chID, 5000000, 25000, 5025000)

		capMock := newCapEnforcingRefundMock(map[string]int64{
			p1ID: 5000000,
			p2ID: 25000,
		}, paymentv1.RefundStatus_REFUND_STATUS_DONE)
		h.payment.onListRefunds = capMock.handleListRefunds
		h.payment.onCreateRefund = func(ctx context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
			if req.GetPaymentId() == p1ID {
				// Simulate F11 checker gate returning PENDING_APPROVAL on large primary leg.
				return &paymentv1.CreateRefundResponse{
					Refund: &paymentv1.Refund{
						RefundId:       "ref-f11-p1",
						PaymentId:      p1ID,
						OrderId:        req.GetOrderId(),
						AmountVnd:      req.GetAmountVnd(),
						Status:         paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL,
						IdempotencyKey: req.GetIdempotencyKey(),
					},
				}, nil
			}
			return capMock.handle(ctx, req)
		}

		resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
			ReturnRequestId: "rr-" + ordID,
		})
		if err != nil {
			t.Fatalf("ConfirmReturnReceived F11: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("status = %v, want REFUNDING while awaiting F11 approval", resp.GetReturnRequest().GetStatus())
		}
		// P2 MUST NOT have been called yet while P1 is PENDING_APPROVAL!
		if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetPaymentId() != p1ID {
			t.Fatalf("expected only P1 called during PENDING_APPROVAL, got calls=%v", h.payment.refundCalls)
		}

		// Now checker approves and P1 settles -> step 2b creates & settles P2 (DONE) -> REFUNDED!
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-f11-p1-settled", events.PaymentRefundedPayload{
			RefundID:       "ref-f11-p1",
			PaymentID:      p1ID,
			OrderID:        ordID,
			AmountVND:      5000000,
			IdempotencyKey: "order-return-refund:" + ordID,
		}); err != nil {
			t.Fatalf("HandlePaymentRefundSettled P1 after F11 approval: %v", err)
		}
		if capMock.refundedByPay[p2ID] != 25000 {
			t.Fatalf("expected P2 refunded 25000 after P1 F11 settlement, got %d", capMock.refundedByPay[p2ID])
		}
		aggDone, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if err != nil {
			t.Fatalf("GetReturnRequest: %v", err)
		}
		if aggDone.Request.Status != "REFUNDED" {
			t.Fatalf("final status after P1 approved + P2 DONE = %s, want REFUNDED", aggDone.Request.Status)
		}
	})

	t.Run("AbortedSurchargeRefundIgnored_LegacyAppliedAccepted", func(t *testing.T) {
		h := newTestHarness()
		ord, p1ID, p1Amt, p2ID, surRef, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "t27-abt", 15000)

		// Also seed an ABORTED surcharge intent on the same order.
		const abortedCh = "ch-aborted-1"
		const abortedPay = "pay-aborted-1"
		seedExtraAddressSurchargeOnOrder(t, h, ord.GetId(), abortedCh, abortedPay, ord.GetShippingFeeVnd(), ord.GetTotalPayableVnd(), 99000, true)

		// Refund event for aborted surcharge must be ignored.
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-abt-late", events.PaymentRefundedPayload{
			RefundID:  "ref-abt",
			PaymentID: abortedPay,
			OrderID:   store.AddressSurchargeRefPrefix + abortedCh,
			AmountVND: 99000,
			Reason:    "late_payment_refund",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded aborted: %v", err)
		}
		afterAbt, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
		if afterAbt.Order.RefundedVND != 0 {
			t.Fatalf("aborted surcharge refund polluted refunded_vnd=%d, want 0", afterAbt.Order.RefundedVND)
		}

		// Refund events for P1 + applied legacy-order-id surcharge P2 must sum to P1 + P2 and flip payment_status=REFUNDED.
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p1-leg", events.PaymentRefundedPayload{
			RefundID: "ref-p1-leg", PaymentID: p1ID, OrderID: ord.GetId(), AmountVND: p1Amt, Reason: "buyer_cancelled",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded P1: %v", err)
		}
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p2-leg", events.PaymentRefundedPayload{
			RefundID: "ref-p2-leg", PaymentID: p2ID, OrderID: surRef, AmountVND: 15000, Reason: "buyer_cancelled",
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded P2 legacy ref: %v", err)
		}
		afterAll, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
		if afterAll.Order.RefundedVND != p1Amt+15000 || afterAll.Order.PaymentStatus != "REFUNDED" {
			t.Fatalf("after P1+P2 refunded = (%d, %s), want (%d, REFUNDED)",
				afterAll.Order.RefundedVND, afterAll.Order.PaymentStatus, p1Amt+15000)
		}
	})
}
