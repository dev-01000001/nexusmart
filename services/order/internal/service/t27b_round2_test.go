package service

import (
	"context"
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
	"github.com/nexusmart/core/services/order/internal/statemachine"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
)

// realisticPaymentLedgerMock faithfully models real `services/payment` semantics:
//   - Tracks per-payment and per-(payment,order_id) caps (supporting multi-shop MARKETPLACE P1).
//   - Flips `payments.status` to PAYMENT_STATUS_REFUNDED immediately at CreateRefund commit
//     (even for PENDING VietQR refunds!) once all sub-orders on that payment are fully consumed,
//     while keeping multi-shop P1 at SUCCEEDED while sibling sub-orders remain active.
//   - Enforces strict idempotency_key amount matching for `order-return-refund:` (409 on mismatch).
//   - Enforces F11 large-refund approval threshold (if > 0) across single leg / operation total.
type realisticPaymentLedgerMock struct {
	mu           sync.Mutex
	payments     map[string]*paymentv1.Payment
	allocCaps    map[string]map[string]int64 // payment_id -> alloc_order_id -> payable_vnd
	refunds      []*paymentv1.Refund
	byIdemKey    map[string]*paymentv1.Refund
	defaultState paymentv1.RefundStatus
	f11Threshold int64
	seq          int
	beforeCreate func(req *paymentv1.CreateRefundRequest) error
}

func newRealisticPaymentLedgerMock(defaultState paymentv1.RefundStatus) *realisticPaymentLedgerMock {
	return &realisticPaymentLedgerMock{
		payments:     make(map[string]*paymentv1.Payment),
		allocCaps:    make(map[string]map[string]int64),
		byIdemKey:    make(map[string]*paymentv1.Refund),
		defaultState: defaultState,
	}
}

func (m *realisticPaymentLedgerMock) addPayment(pid, groupID string, allocs map[string]int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var total int64
	pbAllocs := make([]*paymentv1.ShopAllocation, 0, len(allocs))
	caps := make(map[string]int64, len(allocs))
	for oid, amt := range allocs {
		total += amt
		caps[oid] = amt
		pbAllocs = append(pbAllocs, &paymentv1.ShopAllocation{
			OrderId:     oid,
			ShopId:      "shop-1",
			SubtotalVnd: amt,
		})
	}
	m.payments[pid] = &paymentv1.Payment{
		PaymentId:       pid,
		OrderGroupId:    groupID,
		OrderId:         groupID,
		AmountVnd:       total,
		Method:          paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR,
		Status:          paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED,
		ShopAllocations: pbAllocs,
	}
	m.allocCaps[pid] = caps
}

func (m *realisticPaymentLedgerMock) committedOn(pid, oid string) int64 {
	var sum int64
	for _, r := range m.refunds {
		if r.GetPaymentId() != pid || r.GetIsLatePayment() {
			continue
		}
		if r.GetStatus() == paymentv1.RefundStatus_REFUND_STATUS_FAILED ||
			r.GetStatus() == paymentv1.RefundStatus_REFUND_STATUS_REJECTED {
			continue
		}
		if oid == "" || r.GetOrderId() == oid || len(m.allocCaps[pid]) == 1 {
			sum += r.GetAmountVnd()
		}
	}
	return sum
}

func (m *realisticPaymentLedgerMock) handleListRefunds(_ context.Context, req *paymentv1.ListRefundsRequest) (*paymentv1.ListRefundsResponse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	oid := strings.TrimSpace(req.GetOrderId())
	if oid == "" {
		return nil, status.Error(codes.InvalidArgument, "order_id is required for order-service ListRefunds")
	}
	var matched []*paymentv1.Refund
	for _, r := range m.refunds {
		pay := m.payments[r.GetPaymentId()]
		match := r.GetOrderId() == oid || (pay != nil && pay.GetOrderGroupId() == oid)
		if !match && pay != nil && len(pay.GetShopAllocations()) == 1 && pay.GetShopAllocations()[0].GetOrderId() == oid && r.GetOrderId() == pay.GetOrderId() {
			match = true
		}
		if match {
			cp, _ := proto.Clone(r).(*paymentv1.Refund)
			matched = append(matched, cp)
		}
	}
	page := int(req.GetPage())
	if page < 1 {
		page = 1
	}
	pageSize := int(req.GetPageSize())
	if pageSize <= 0 {
		pageSize = 20
	}
	start := (page - 1) * pageSize
	if start >= len(matched) {
		return &paymentv1.ListRefundsResponse{Total: int64(len(matched))}, nil
	}
	end := start + pageSize
	if end > len(matched) {
		end = len(matched)
	}
	return &paymentv1.ListRefundsResponse{
		Refunds: matched[start:end],
		Total:   int64(len(matched)),
	}, nil
}

func (m *realisticPaymentLedgerMock) handleGetPayment(req *paymentv1.GetPaymentRequest) (*paymentv1.GetPaymentResponse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if p, ok := m.payments[req.GetPaymentId()]; ok {
		cp, _ := proto.Clone(p).(*paymentv1.Payment)
		return &paymentv1.GetPaymentResponse{Payment: cp}, nil
	}
	return nil, status.Errorf(codes.NotFound, "payment %q not found", req.GetPaymentId())
}

func (m *realisticPaymentLedgerMock) handleCreateRefund(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.beforeCreate != nil {
		if err := m.beforeCreate(req); err != nil {
			return nil, err
		}
	}

	key := strings.TrimSpace(req.GetIdempotencyKey())
	if key != "" {
		if existing, ok := m.byIdemKey[key]; ok {
			if existing.GetPaymentId() != req.GetPaymentId() {
				return nil, status.Errorf(codes.AlreadyExists, "idempotency_key %s reused for different payment", key)
			}
			if !strings.HasPrefix(strings.ToLower(key), "order-cancel-refund:") && existing.GetAmountVnd() != req.GetAmountVnd() {
				return nil, status.Errorf(codes.AlreadyExists, "idempotency_key %s reused with different amount (%d != %d)", key, existing.GetAmountVnd(), req.GetAmountVnd())
			}
			cp, _ := proto.Clone(existing).(*paymentv1.Refund)
			return &paymentv1.CreateRefundResponse{Refund: cp, AlreadyExisted: true}, nil
		}
	}

	pid := strings.TrimSpace(req.GetPaymentId())
	pay, ok := m.payments[pid]
	if !ok {
		return nil, status.Errorf(codes.NotFound, "unknown payment %q", pid)
	}
	caps := m.allocCaps[pid]
	targetOID := strings.TrimSpace(req.GetOrderId())
	capVND, ok := caps[targetOID]
	if !ok && len(caps) == 1 {
		for k, v := range caps {
			targetOID = k
			capVND = v
			ok = true
		}
	}
	if !ok {
		return nil, status.Errorf(codes.InvalidArgument, "order_id %q not found on payment %q", req.GetOrderId(), pid)
	}
	already := m.committedOn(pid, targetOID)
	if already+req.GetAmountVnd() > capVND {
		return nil, status.Errorf(codes.FailedPrecondition,
			"RefundExceedsPaid: requested %d + already %d exceeds payment %s cap %d",
			req.GetAmountVnd(), already, pid, capVND)
	}

	st := m.defaultState
	if m.f11Threshold > 0 && req.GetRequireApprovalIfLarge() {
		// Mirror real payment_db: check rolling 24h manual refunds on this payment_id + effective operation total.
		var rolling24h int64
		for _, r := range m.refunds {
			if r.GetPaymentId() == pid && r.GetRequestedBy() != "" &&
				r.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_REJECTED &&
				r.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_FAILED {
				rolling24h += r.GetAmountVnd()
			}
		}
		effAmt := req.GetAmountVnd()
		if req.GetOperationTotalVnd() > effAmt {
			effAmt = req.GetOperationTotalVnd()
		}
		if effAmt+rolling24h >= m.f11Threshold {
			st = paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL
		}
	}

	m.seq++
	affectsEscrow := true
	ref := &paymentv1.Refund{
		RefundId:       fmt.Sprintf("rf-r2-%d", m.seq),
		PaymentId:      pid,
		OrderId:        targetOID,
		AmountVnd:      req.GetAmountVnd(),
		Reason:         req.GetReason(),
		IdempotencyKey: key,
		Status:         st,
		RequestedBy:    req.GetRequestedBy(),
		AffectsEscrow:  &affectsEscrow,
	}
	m.refunds = append(m.refunds, ref)
	if key != "" {
		m.byIdemKey[key] = ref
	}

	// Real payment_db (`service.rs:3771`): as soon as a non-approval refund consumes all
	// allocations of a payment, `payments.status` transitions to REFUNDED immediately even while
	// the VietQR bank refund is still PENDING!
	if st != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
		allConsumed := true
		for oid, c := range caps {
			if m.committedOn(pid, oid) < c {
				allConsumed = false
				break
			}
		}
		if allConsumed {
			pay.Status = paymentv1.PaymentStatus_PAYMENT_STATUS_REFUNDED
		}
	}

	cp, _ := proto.Clone(ref).(*paymentv1.Refund)
	return &paymentv1.CreateRefundResponse{Refund: cp}, nil
}

func (m *realisticPaymentLedgerMock) settle(idemKey string) *paymentv1.Refund {
	m.mu.Lock()
	defer m.mu.Unlock()
	r := m.byIdemKey[idemKey]
	if r != nil {
		r.Status = paymentv1.RefundStatus_REFUND_STATUS_DONE
	}
	return r
}

// P0-1A: MARKETPLACE multi-shop order (P1 covers O1=200k + O2=100k) with surcharge P2=20k on O1.
// ConfirmReturnReceived creates PENDING R1(200k) + R2(20k); P1 stays SUCCEEDED (O2 active) while P2
// immediately flips to REFUNDED in payment_db. Settling R1 first MUST keep return in REFUNDING until R2 settles!
func TestT27b_P0_1A_MarketplaceMultiShopReturn_DoesNotFinishBeforeSurchargeSettles(t *testing.T) {
	h := newTestHarness()
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	const ordID, grpID, p1ID, p2ID, chID = "ord-mp-p01a", "grp-mp-p01a", "pay-p1-mp", "pay-p2-mp", "ch-mp-1"

	seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 20000, 220000)
	// Full return (all items) on O1 (220k total).
	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-MP-1", BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "Full return", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
		RefundAmountVND: 220000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	})

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	// P1 covers BOTH O1 (200k) and sibling O2 (100k) -> P1 stays SUCCEEDED after R1!
	pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000, "ord-mp-sibling-o2": 100000})
	// P2 covers only the surcharge (20k) -> P2 flips to REFUNDED immediately when R2 is created PENDING!
	pm.addPayment(p2ID, store.AddressSurchargeRefPrefix+chID, map[string]int64{store.AddressSurchargeRefPrefix + chID: 20000})
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: "rr-" + ordID})
	if err != nil {
		t.Fatalf("ConfirmReturnReceived: %v", err)
	}
	if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		t.Fatalf("status after PENDING CreateRefund = %v, want REFUNDING", resp.GetReturnRequest().GetStatus())
	}

	// Settle R1 (200k) while R2 (20k) is STILL PENDING!
	r1 := pm.settle("order-return-refund:" + ordID)
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p01a-r1", events.PaymentRefundedPayload{
		RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000,
		IdempotencyKey: r1.GetIdempotencyKey(),
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled R1: %v", err)
	}

	midAgg, err := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
	if err != nil {
		t.Fatalf("GetReturnRequest mid: %v", err)
	}
	if midAgg.Request.Status != "REFUNDING" {
		t.Fatalf("P0-1A: return status after ONLY R1 settled (R2 still PENDING) = %s, want REFUNDING", midAgg.Request.Status)
	}

	// Now settle R2 (20k) -> return MUST transition to REFUNDED and order.refunded_vnd == 220k.
	r2 := pm.settle("order-return-refund:" + ordID + ":" + p2ID)
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p01a-r2", events.PaymentRefundedPayload{
		RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: store.AddressSurchargeRefPrefix + chID, AmountVND: 20000,
		IdempotencyKey: r2.GetIdempotencyKey(),
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled R2: %v", err)
	}
	doneAgg, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
	if doneAgg.Request.Status != "REFUNDED" {
		t.Fatalf("final return status = %s, want REFUNDED", doneAgg.Request.Status)
	}
	ordAgg, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
	if ordAgg.Order.RefundedVND != 220000 || ordAgg.Order.PaymentStatus != "REFUNDED" {
		t.Fatalf("final order = (refunded=%d, pay_status=%s), want (220000, REFUNDED)", ordAgg.Order.RefundedVND, ordAgg.Order.PaymentStatus)
	}
}

// P0-1B: Failed delivery (P1=200k, P2=15k, P3=10k): R1 & R2 created PENDING, R3 fails transiently,
// R2 settles first (O1.RefundedVND = 15k). Watchdog ScanPendingReturnCompensations MUST create R3(10k)
// without hitting 409 Conflict on R1's idempotency_key!
func TestT27b_P0_1B_FailedDeliveryRetryAfterOutOfOrderSurchargeSettle_No409(t *testing.T) {
	h := newTestHarness()
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	ord, p1ID, p1Amt, p2ID, surRef1, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "p01b", 15000)
	const ch2ID, p3ID = "ch-p01b-2", "pay-p3-p01b"
	const p3Amt int64 = 10000
	surRef2 := store.AddressSurchargeRefPrefix + ch2ID
	seedExtraAddressSurchargeOnOrder(t, h, ord.GetId(), ch2ID, p3ID, ord.GetShippingFeeVnd(), ord.GetTotalPayableVnd(), p3Amt, false)

	shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{OrderId: ord.GetId(), ShopId: "shop-1"})
	if err != nil {
		t.Fatalf("SellerShipOrder: %v", err)
	}
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-p01b-deliv", events.ShipmentUpdatedPayload{
		OrderID: ord.GetId(), Status: "delivering", TrackingCode: shipResp.GetTrackingCode(),
	}); err != nil {
		t.Fatalf("delivering: %v", err)
	}

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	pm.addPayment(p1ID, ord.GetCheckoutGroupId(), map[string]int64{ord.GetId(): p1Amt})
	pm.addPayment(p2ID, surRef1, map[string]int64{surRef1: 15000})
	pm.addPayment(p3ID, surRef2, map[string]int64{surRef2: p3Amt})
	failP3 := true
	pm.beforeCreate = func(req *paymentv1.CreateRefundRequest) error {
		if req.GetPaymentId() == p3ID && failP3 {
			return status.Error(codes.Unavailable, "transient payment timeout on P3")
		}
		return nil
	}
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	// Failed delivery triggers compensateReturnedOrder: R1 & R2 created PENDING, R3 fails transiently -> pending_return_compensation=true.
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-p01b-ret", events.ShipmentUpdatedPayload{
		OrderID: ord.GetId(), Status: "returned", TrackingCode: shipResp.GetTrackingCode(),
	}); err != nil {
		_ = err
	}
	if pm.committedOn(p3ID, surRef2) != 0 {
		t.Fatalf("expected R3 NOT created during initial outage, got %d", pm.committedOn(p3ID, surRef2))
	}

	// Admin settles R2 (15k) BEFORE R1 settles!
	r2 := pm.settle("order-return-refund:" + ord.GetId() + ":" + p2ID)
	if r2 == nil {
		t.Fatalf("expected R2 created before R3 failed")
	}
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p01b-r2-settle", events.PaymentRefundedPayload{
		RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef1, AmountVND: 15000, IdempotencyKey: r2.GetIdempotencyKey(),
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled R2: %v", err)
	}

	// Outage clears -> watchdog retries failed-delivery compensation -> MUST succeed (no 409 Conflict!) and create R3 (10k).
	failP3 = false
	_, scanErr := h.svc.ScanPendingReturnCompensations(context.Background())
	if scanErr != nil {
		t.Fatalf("P0-1B: ScanPendingReturnCompensations failed: %v", scanErr)
	}
	if pm.committedOn(p3ID, surRef2) != p3Amt {
		t.Fatalf("P0-1B: P3 committed refund = %d, want %d (R3 was not created on retry)", pm.committedOn(p3ID, surRef2), p3Amt)
	}
	ordAgg, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if ordAgg.Order.PendingReturnCompensation {
		t.Fatalf("P0-1B: pending_return_compensation still true after retry")
	}
}

// P0-1C: Manual partial refund of 10k on P2 (25k) before CancelOrder of O1 (P1 + P2).
// Cancel MUST refund full P1 and remaining 15k of P2 (total P1 + 25k), NEVER 190k on P1 + 25k on P2!
func TestT27b_P0_1C_ManualPartialRefundOnSurchargeThenCancel_RefundsExactRemainders(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	ord, p1ID, p1Amt, p2ID, surRef, _ := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "p01c", 25000)

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	pm.addPayment(p1ID, ord.GetCheckoutGroupId(), map[string]int64{ord.GetId(): p1Amt})
	pm.addPayment(p2ID, surRef, map[string]int64{surRef: 25000})

	// Admin issues a manual partial refund of 10k on P2 (settled -> O1.RefundedVND = 10k; both P1 & P2 stay SUCCEEDED).
	manResp, err := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
		PaymentId: p2ID, OrderId: surRef, AmountVnd: 10000, Reason: "manual goodwill on surcharge", IdempotencyKey: "manual-p2-10k",
	})
	if err != nil {
		t.Fatalf("seed manual refund on P2: %v", err)
	}
	pm.settle("manual-p2-10k")
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-man-p2", events.PaymentRefundedPayload{
		RefundID: manResp.GetRefund().GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 10000, IdempotencyKey: "manual-p2-10k",
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled manual: %v", err)
	}

	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{OrderId: ord.GetId(), Reason: "buyer_cancelled"}); err != nil {
		t.Fatalf("CancelOrder: %v", err)
	}
	if pm.committedOn(p1ID, ord.GetId()) != p1Amt {
		t.Fatalf("P0-1C: P1 committed = %d, want full %d", pm.committedOn(p1ID, ord.GetId()), p1Amt)
	}
	if pm.committedOn(p2ID, surRef) != 25000 {
		t.Fatalf("P0-1C: P2 committed = %d, want 25000 (10k manual + 15k cancel)", pm.committedOn(p2ID, surRef))
	}
	ordAgg, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if ordAgg.Order.PendingCancelCompensation {
		t.Fatalf("P0-1C: pending_cancel_compensation must be false after full P1 + remaining P2 cancel refund")
	}
}

// P1-1: Aborted-but-paid surcharge whose first CreateRefund fails transiently MUST be retried by
// ScanPendingAddressChanges and refunded exactly once (and never lost in escrow).
func TestT27b_P1_1_AbortedPaidSurcharge_ReliableRetryRefundsExactlyOnce(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	ord := createTestPaidVietQROrder(t, h, "buyer-1", "p11-abt")
	const delta int64 = 15000

	addrFar := registerBuyerAddr(h, "addr-p11", "buyer-1", "Tran Binh", "0912345678", "01", "Ha Noi", "00001", "Hoan Kiem", "99 Far St")
	h.shipping.quotes = []*shippingv1.CarrierQuote{{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: ord.GetShippingFeeVnd() + delta, CodSupported: true}}
	updResp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
		OrderId: ord.GetId(), AddressId: addrFar, AcceptFeeIncrease: true,
		ExpectedNewShippingFeeVnd: ord.GetShippingFeeVnd() + delta, IdempotencyKey: "k-p11-1",
	})
	if err != nil {
		t.Fatalf("UpdateOrderAddress: %v", err)
	}
	surPayID := updResp.GetAddressChangePaymentId()

	// Order moves to SHIPPING while buyer was paying surcharge -> applying address will ABORT!
	if _, err := h.store.TransitionOrderStatus(context.Background(), store.SingleOrderTransitionParams{
		OrderID: ord.GetId(), TargetStatus: orderv1.OrderStatus_ORDER_STATUS_SHIPPING, ActorID: "sys", ActorRole: "system", Now: time.Now().UTC(),
	}); err != nil {
		t.Fatalf("move order to SHIPPING: %v", err)
	}

	// First CreateRefund attempt fails transiently; second attempt succeeds!
	attempts := 0
	var refundedAmt int64
	h.payment.onCreateRefund = func(_ context.Context, req *paymentv1.CreateRefundRequest) (*paymentv1.CreateRefundResponse, error) {
		attempts++
		if attempts <= 3 { // exhausts inline 3 retries inside refundAddressChangeSurcharge
			return nil, status.Error(codes.Unavailable, "payment service transiently down")
		}
		refundedAmt += req.GetAmountVnd()
		return &paymentv1.CreateRefundResponse{Refund: &paymentv1.Refund{
			RefundId: "rf-abt-ok", PaymentId: req.GetPaymentId(), OrderId: req.GetOrderId(),
			AmountVnd: req.GetAmountVnd(), Status: paymentv1.RefundStatus_REFUND_STATUS_PENDING, IdempotencyKey: req.GetIdempotencyKey(),
		}}, nil
	}

	// Find change ID via surcharge payment ID.
	ch, err := h.store.GetOrderAddressChangeBySurchargePaymentID(context.Background(), surPayID)
	if err != nil {
		t.Fatalf("GetOrderAddressChangeBySurchargePaymentID: %v", err)
	}
	surRef := store.AddressSurchargeRefPrefix + ch.ID

	// Payment webhook arrives -> address change aborts because order is SHIPPING -> inline refund fails transiently.
	if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
		EventID: "ev-p11-sur-paid", CheckoutGroupID: surRef, PaymentID: surPayID,
		Status: orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
	}); err != nil {
		t.Fatalf("HandlePaymentResult surcharge succeeded: %v", err)
	}
	if refundedAmt != 0 {
		t.Fatalf("expected initial inline refund to fail, got refundedAmt=%d", refundedAmt)
	}

	// Advance clock past backoff and run watchdog -> MUST retry and refund P2 exactly once!
	h.svc.nowFn = func() time.Time { return time.Now().UTC().Add(10 * time.Minute) }
	if _, err := h.svc.ScanPendingAddressChanges(context.Background()); err != nil {
		t.Fatalf("ScanPendingAddressChanges: %v", err)
	}
	if refundedAmt != delta {
		t.Fatalf("P1-1: aborted paid surcharge refunded = %d after watchdog retry, want %d", refundedAmt, delta)
	}

	// Running watchdog a second time MUST NOT call CreateRefund again.
	beforeCalls := attempts
	if _, err := h.svc.ScanPendingAddressChanges(context.Background()); err != nil {
		t.Fatalf("ScanPendingAddressChanges 2nd tick: %v", err)
	}
	if attempts != beforeCalls {
		t.Fatalf("P1-1: second watchdog tick re-called CreateRefund (%d -> %d)", beforeCalls, attempts)
	}
}

// P1-4: Two surcharges P2=30k + P3=30k with P1=100k already fully refunded earlier.
// Partial return of 50k splits as R2=30k + R3=20k (both PENDING). Settling R2 first MUST NOT
// double-subtract R2 and prematurely finalize return as REFUNDED while R3 is still PENDING!
func TestT27b_P1_4_TwoSurchargesWithP1AlreadyRefunded_PartialReturnWaitsForP3(t *testing.T) {
	h := newTestHarness()
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	const ordID, grpID, p1ID, p2ID, p3ID = "ord-p14", "grp-p14", "pay-p1-p14", "pay-p2-p14", "pay-p3-p14"
	const ch1, ch2 = "ch-p14-1", "ch-p14-2"
	surRef1 := store.AddressSurchargeRefPrefix + ch1
	surRef2 := store.AddressSurchargeRefPrefix + ch2

	// Seed order with P1=100k + P2=30k + P3=30k (total 160k), partial return target 50k.
	now := time.Now().UTC()
	h.store.SeedLegacyOrder(
		db.CheckoutGroup{ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 100000, SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now},
		db.Order{ID: ordID, OrderCode: "NM-P14", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1", Status: "CONFIRMED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED", SubtotalVND: 80000, ShippingFeeVND: 20000, TotalPayableVND: 100000, SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now},
		[]db.OrderItem{
			{ID: "it-a", OrderID: ordID, SKUID: "SKU-A", ProductID: "p-a", ProductName: "A", UnitPriceVND: 40000, EffectiveUnitPriceVND: 40000, Quantity: 1, LineTotalVND: 40000},
			{ID: "it-b", OrderID: ordID, SKUID: "SKU-B", ProductID: "p-b", ProductName: "B", UnitPriceVND: 40000, EffectiveUnitPriceVND: 40000, Quantity: 1, LineTotalVND: 40000},
		},
	)
	seedExtraAddressSurchargeOnOrder(t, h, ordID, ch1, p2ID, 20000, 100000, 30000, false)
	seedExtraAddressSurchargeOnOrder(t, h, ordID, ch2, p3ID, 50000, 130000, 30000, false)
	for _, st := range []orderv1.OrderStatus{orderv1.OrderStatus_ORDER_STATUS_SHIPPING, orderv1.OrderStatus_ORDER_STATUS_DELIVERED, orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED} {
		if _, err := h.store.TransitionOrderStatus(context.Background(), store.SingleOrderTransitionParams{OrderID: ordID, TargetStatus: st, ActorID: "sys", ActorRole: "system", Now: now}); err != nil {
			t.Fatalf("transition %v: %v", st, err)
		}
	}

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	pm.addPayment(p1ID, grpID, map[string]int64{ordID: 100000})
	pm.addPayment(p2ID, surRef1, map[string]int64{surRef1: 30000})
	pm.addPayment(p3ID, surRef2, map[string]int64{surRef2: 30000})

	// P1 (100k) was already refunded and settled earlier!
	prevR1, _ := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
		PaymentId: p1ID, OrderId: ordID, AmountVnd: 100000, Reason: "prior manual refund", IdempotencyKey: "prior-p1-100k",
	})
	pm.settle("prior-p1-100k")
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p14-prior", events.PaymentRefundedPayload{
		RefundID: prevR1.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 100000, IdempotencyKey: "prior-p1-100k",
	}); err != nil {
		t.Fatalf("seed prior P1 refund: %v", err)
	}

	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P14", BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "Partial 50k", ItemsJSON: []byte(`[{"order_item_id":"it-a","sku_id":"SKU-A","quantity":1}]`),
		Status: "RECEIVED", GoodsReceived: true, RefundAmountVND: 50000, ReturnFeeBearer: "SELLER", CreatedAt: now, UpdatedAt: now,
	})
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: "rr-" + ordID}); err != nil {
		t.Fatalf("ConfirmReturnReceived: %v", err)
	}

	// Settle R2 (30k) while R3 (20k) is STILL PENDING!
	r2 := pm.settle("order-return-refund:" + ordID + ":" + p2ID)
	if r2 == nil {
		t.Fatalf("expected R2 created on P2")
	}
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p14-r2", events.PaymentRefundedPayload{
		RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef1, AmountVND: 30000, IdempotencyKey: r2.GetIdempotencyKey(),
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled R2: %v", err)
	}

	midAgg, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
	if midAgg.Request.Status != "REFUNDING" {
		t.Fatalf("P1-4: return finalized as %s while R3 (20k) is still PENDING, want REFUNDING", midAgg.Request.Status)
	}

	// Now settle R3 (20k) -> return MUST transition to REFUNDED and order to COMPLETED (10k kept!).
	r3 := pm.settle("order-return-refund:" + ordID + ":" + p3ID)
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p14-r3", events.PaymentRefundedPayload{
		RefundID: r3.GetRefundId(), PaymentID: p3ID, OrderID: surRef2, AmountVND: 20000, IdempotencyKey: r3.GetIdempotencyKey(),
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled R3: %v", err)
	}
	doneAgg, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
	if doneAgg.Request.Status != "REFUNDED" {
		t.Fatalf("final return status = %s, want REFUNDED", doneAgg.Request.Status)
	}
	ordAgg, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
	if ordAgg.Order.Status != "COMPLETED" || ordAgg.Order.RefundedVND != 150000 {
		t.Fatalf("final order = (status=%s, refunded=%d), want (COMPLETED, 150000)", ordAgg.Order.Status, ordAgg.Order.RefundedVND)
	}
}

// P1-5: ComputeEffectiveReturnRefunded must use all legs, not only rr.RefundID, so neither
// R2-before-R1 (double counting -> wrong RETURNED) nor R1-before-R2 (under counting) happens.
func TestT27b_P1_5_ComputeEffectiveReturnRefunded_MultiLegExact(t *testing.T) {
	// Order 140k (P1=100k, P2=40k), partial return 120k (R1=100k, R2=20k), 20k kept.
	legsJSON, err := store.MarshalRefundLegs([]store.RefundLeg{
		{PaymentID: "pay-p1", OrderID: "ord-p15", AmountVND: 100000, IdempotencyKey: "order-return-refund:ord-p15", RefundID: "rf-1", Status: "DONE", Settled: true},
		{PaymentID: "pay-p2", OrderID: "address-surcharge:ch-p15", AmountVND: 20000, IdempotencyKey: "order-return-refund:ord-p15:pay-p2", IsSurcharge: true, RefundID: "rf-2", Status: "DONE", Settled: true},
	})
	if err != nil {
		t.Fatalf("MarshalRefundLegs: %v", err)
	}
	rrA := db.ReturnRequest{ID: "rr-p15", RefundID: "rf-1", RefundAmountVND: 120000, RefundLegsJSON: legsJSON}

	// Case A: R2 (20k) already in ord.RefundedVND & timeline, R1 (100k) not yet in timeline.
	ordA := db.Order{ID: "ord-p15", TotalPayableVND: 140000, RefundedVND: 20000}
	tlA := []db.OrderTimelineEvent{{ActorID: "payment-service", ActorRole: "system", Note: store.PaymentRefundTimelinePrefix("rf-2") + "20000 VND"}}
	gotA := store.ComputeEffectiveReturnRefunded(ordA, tlA, rrA)
	if gotA != 120000 {
		t.Fatalf("P1-5 Case A (R2 recorded, R1 not): ComputeEffectiveReturnRefunded = %d, want 120000", gotA)
	}

	// Case B: R1 (100k) already in ord.RefundedVND & timeline, R2 (20k) not yet in timeline.
	ordB := db.Order{ID: "ord-p15", TotalPayableVND: 140000, RefundedVND: 100000}
	tlB := []db.OrderTimelineEvent{{ActorID: "payment-service", ActorRole: "system", Note: store.PaymentRefundTimelinePrefix("rf-1") + "100000 VND"}}
	gotB := store.ComputeEffectiveReturnRefunded(ordB, tlB, rrA)
	if gotB != 120000 {
		t.Fatalf("P1-5 Case B (R1 recorded, R2 not): ComputeEffectiveReturnRefunded = %d, want 120000", gotB)
	}

	// Case C: Both R1 and R2 recorded -> still 120000 (never double counted).
	ordC := db.Order{ID: "ord-p15", TotalPayableVND: 140000, RefundedVND: 120000}
	tlC := append(append([]db.OrderTimelineEvent(nil), tlA...), tlB...)
	if gotC := store.ComputeEffectiveReturnRefunded(ordC, tlC, rrA); gotC != 120000 {
		t.Fatalf("P1-5 Case C (both recorded): ComputeEffectiveReturnRefunded = %d, want 120000", gotC)
	}

	// Case D: Neither recorded yet -> 120000.
	ordD := db.Order{ID: "ord-p15", TotalPayableVND: 140000, RefundedVND: 0}
	if gotD := store.ComputeEffectiveReturnRefunded(ordD, nil, rrA); gotD != 120000 {
		t.Fatalf("P1-5 Case D (neither recorded): ComputeEffectiveReturnRefunded = %d, want 120000", gotD)
	}
}

// P1-6: MatchReturnRefundEvent MUST recognize surcharge leg keys `order-return-refund:<ord>[:r<n>]:<pid>`
// so crashing between CreateRefund(P2) and persisting rr.RefundID still correlates payment.refund_settled.
func TestT27b_P1_6_MatchReturnRefundEvent_RecognizesSurchargeKey(t *testing.T) {
	if got := statemachine.MatchReturnRefundEvent("ord-p16", "", 0, "rf-sur-1", "order-return-refund:ord-p16:pay-p2"); got != statemachine.ReturnRefundMatchMatched {
		t.Fatalf("P1-6: MatchReturnRefundEvent(attempt=0, surcharge key) = %v, want Matched", got)
	}
	if got := statemachine.MatchReturnRefundEvent("ord-p16", "", 2, "rf-sur-2", "order-return-refund:ord-p16:r2:pay-p2"); got != statemachine.ReturnRefundMatchMatched {
		t.Fatalf("P1-6: MatchReturnRefundEvent(attempt=2, surcharge key) = %v, want Matched", got)
	}
	// Wrong attempt must still NOT match!
	if got := statemachine.MatchReturnRefundEvent("ord-p16", "", 2, "rf-sur-old", "order-return-refund:ord-p16:pay-p2"); got != statemachine.ReturnRefundMatchNone {
		t.Fatalf("P1-6: MatchReturnRefundEvent(wrong attempt) = %v, want None", got)
	}
}

// P2-1A & P2-1B: F11 large-refund two-person approval MUST hold across legs (P1+P2 >= threshold)
// AND on surcharge-only large refunds (P2 >= threshold).
func TestT27b_P2_1_F11ApprovalHoldsAcrossLegsAndSurchargeOnly(t *testing.T) {
	t.Run("SplitAcrossP1AndP2_TotalReachesThreshold", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		const ordID, grpID, p1ID, p2ID, chID = "ord-f11-split", "grp-f11-split", "pay-p1-f11s", "pay-p2-f11s", "ch-f11s"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 990000, 20000, 1010000)
		// Escalated return resolved by admin triggers RequireApprovalIfLarge=true.
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-F11S", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large split", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1010000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 990000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		resp, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve large split return",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("P2-1A: split 990k+20k >= 1M bypassed F11 and moved to %v, want REFUNDING (PENDING_APPROVAL)", resp.GetReturnRequest().GetStatus())
		}
		if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetOperationTotalVnd() != 1010000 {
			t.Fatalf("P2-1A: expected only leg 0 gated in PENDING_APPROVAL with OperationTotalVnd=1010000, got %+v", h.payment.refundCalls)
		}
		if got := pm.byIdemKey["order-return-refund:"+ordID]; got == nil || got.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("P2-1A: expected P1 refund in PENDING_APPROVAL, got %+v", got)
		}
	})

	t.Run("SurchargeOnly_AboveThreshold_RequiresApproval", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		const ordID, grpID, p1ID, p2ID, chID = "ord-f11-suronly", "grp-f11-suronly", "pay-p1-f11o", "pay-p2-f11o", "ch-f11o"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 1500000, 1500000)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 1500000})
		// P1 already fully refunded earlier.
		r1, _ := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "prior", IdempotencyKey: "prior-f11o-p1",
		})
		pm.settle("prior-f11o-p1")
		_ = h.svc.HandlePaymentRefundSettled(context.Background(), "ev-f11o-prior", events.PaymentRefundedPayload{
			RefundID: r1.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: "prior-f11o-p1",
		})

		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-F11O", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large surcharge only", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1500000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		resp, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND,
			Note:            "Approve large surcharge-only return",
		})
		if err != nil {
			t.Fatalf("AdminResolveReturn surcharge-only: %v", err)
		}
		if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			t.Fatalf("P2-1B: surcharge-only 1.5M >= 1M bypassed F11 and moved to %v, want REFUNDING (PENDING_APPROVAL)", resp.GetReturnRequest().GetStatus())
		}
		surKey := "order-return-refund:" + ordID + ":" + p2ID
		if len(h.payment.refundCalls) != 1 || h.payment.refundCalls[0].GetPaymentId() != p2ID || !h.payment.refundCalls[0].GetRequireApprovalIfLarge() {
			t.Fatalf("P2-1B: expected 1 CreateRefund call to P2 (%s) with RequireApprovalIfLarge=true, got %+v", p2ID, h.payment.refundCalls)
		}
		if got := pm.byIdemKey[surKey]; got == nil || got.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("P2-1B: expected surcharge refund %q in PENDING_APPROVAL, got %+v", surKey, got)
		}
	})
}

// P2-2: Transient error on surcharge leg R2 in Step 2 AFTER R1 succeeded (PENDING) and
// payment.refunded(R1, status="pending") recorded rr.RefundID=R1 MUST still be retried by
// ScanRefundingReturns immediately without waiting for R1 to settle!
func TestT27b_P2_2_FailedSurchargeLegRetriedImmediatelyEvenAfterP1PendingRecordedRefundID(t *testing.T) {
	h := newTestHarness()
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	const ordID, grpID, p1ID, p2ID, chID = "ord-p22", "grp-p22", "pay-p1-p22", "pay-p2-p22", "ch-p22"
	surRef := store.AddressSurchargeRefPrefix + chID
	seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 15000, 215000)
	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P22", BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "Full", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
		RefundAmountVND: 215000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	})

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
	pm.addPayment(p2ID, surRef, map[string]int64{surRef: 15000})
	failP2 := true
	pm.beforeCreate = func(req *paymentv1.CreateRefundRequest) error {
		if req.GetPaymentId() == p2ID && failP2 {
			return status.Error(codes.Unavailable, "transient timeout on P2")
		}
		return nil
	}
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	// ConfirmReturnReceived: R1 succeeds (PENDING), R2 fails transiently.
	if _, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: "rr-" + ordID}); err != nil {
		t.Fatalf("ConfirmReturnReceived: %v", err)
	}
	r1 := pm.byIdemKey["order-return-refund:"+ordID]
	if r1 == nil {
		t.Fatalf("expected R1 created")
	}

	// Simulate payment.refunded(R1, status="pending") arriving BEFORE watchdog retry -> persists rr.RefundID=R1.
	if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-p22-r1-pending", events.PaymentRefundedPayload{
		RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000,
		Status: "pending", IdempotencyKey: r1.GetIdempotencyKey(),
	}); err != nil {
		t.Fatalf("HandlePaymentRefunded pending R1: %v", err)
	}

	// Now transient outage clears -> watchdog ScanRefundingReturns MUST create R2 immediately (R1 still PENDING)!
	failP2 = false
	if _, err := h.svc.ScanRefundingReturns(context.Background()); err != nil {
		t.Fatalf("ScanRefundingReturns: %v", err)
	}
	if pm.committedOn(p2ID, surRef) != 15000 {
		t.Fatalf("P2-2: P2 committed refund = %d after watchdog tick (while R1 still PENDING), want 15000", pm.committedOn(p2ID, surRef))
	}
}

// Item A: Surcharge CreatePayment MUST keep ShopAllocations[0].OrderId == "address-surcharge:<ch_id>"
// (NOT ord.ID) so rolling deploy, aborted surcharges, and payment queries never collide with P1.
func TestT27b_ItemA_SurchargeAllocationKeepsSyntheticOrderID(t *testing.T) {
	h := newTestHarness()
	_, _, _, _, surRef, surReq := createPaidVietQROrderWithPaidSurcharge(t, h, "buyer-1", "itema-sep", 25000)
	if len(surReq.GetShopAllocations()) != 1 || surReq.GetShopAllocations()[0].GetOrderId() != surRef {
		t.Fatalf("Item A: surcharge ShopAllocations[0].OrderId = %q, want %q",
			surReq.GetShopAllocations()[0].GetOrderId(), surRef)
	}
}

// P1-2: Order passes applied paid surcharge_refs (and never aborted surcharges) on
// RecordReturnShippingFeeRequest when ReturnFeeBearer == BUYER.
func TestT27b_P1_2_BuyerReturnFeeSendsOnlyAppliedSurchargeRefs(t *testing.T) {
	h := newTestHarness()
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	const ordID, grpID, p1ID, p2ID, chID = "ord-p12-fee", "grp-p12-fee", "pay-p1-p12", "pay-p2-p12", "ch-p12"
	surRef := store.AddressSurchargeRefPrefix + chID
	now := time.Now().UTC()
	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
			PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 200000,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: ordID, OrderCode: "NM-P12", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "CONFIRMED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
			SubtotalVND: 180000, ShippingFeeVND: 20000, TotalPayableVND: 200000,
			SalesChannel: SalesChannelStorefront, StorefrontShopID: "shop-1", CreatedAt: now, UpdatedAt: now,
		},
		[]db.OrderItem{{ID: "it-p12", OrderID: ordID, SKUID: "SKU-1", ProductID: "p-1", Quantity: 1, UnitPriceVND: 180000, EffectiveUnitPriceVND: 180000, LineTotalVND: 180000}},
	)
	seedExtraAddressSurchargeOnOrder(t, h, ordID, chID, p2ID, 20000, 200000, 15000, false)
	// Also seed an ABORTED surcharge on the same order -> must NOT appear in SurchargeRefs!
	seedExtraAddressSurchargeOnOrder(t, h, ordID, "ch-p12-aborted", "pay-p12-aborted", 35000, 215000, 12000, true)
	// Advance order to RETURN_REQUESTED with a RECEIVED return bearing BUYER return shipping fee.
	ctx := context.Background()
	for _, st := range []orderv1.OrderStatus{
		orderv1.OrderStatus_ORDER_STATUS_SHIPPING,
		orderv1.OrderStatus_ORDER_STATUS_DELIVERED,
		orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED,
	} {
		if _, err := h.store.TransitionOrderStatus(ctx, store.SingleOrderTransitionParams{
			OrderID: ordID, TargetStatus: st, ActorID: "system", ActorRole: "system", Now: now,
		}); err != nil {
			t.Fatalf("TransitionOrderStatus %v: %v", st, err)
		}
	}

	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P12", BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "Change of mind", ItemsJSON: []byte(`[]`), Status: "RECEIVED", GoodsReceived: true,
		RefundAmountVND: 215000, ReturnFeeVND: 30000, ReturnFeeBearer: "BUYER",
		CreatedAt: now, UpdatedAt: now,
	})

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
	pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
	pm.addPayment(p2ID, surRef, map[string]int64{surRef: 15000})
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	resp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{ReturnRequestId: "rr-" + ordID})
	if err != nil {
		t.Fatalf("ConfirmReturnReceived: %v", err)
	}
	if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
		t.Fatalf("status = %v, want REFUNDED", resp.GetReturnRequest().GetStatus())
	}
	// Buyer withheld 30k from 215k -> refunded 185k from P1, leaving 15k on P1 + 15k on P2 for BUYER fee.
	if pm.committedOn(p1ID, ordID) != 185000 || pm.committedOn(p2ID, surRef) != 0 {
		t.Fatalf("refunded = (P1=%d, P2=%d), want (185000, 0)", pm.committedOn(p1ID, ordID), pm.committedOn(p2ID, surRef))
	}
	if len(h.payment.recordReturnFeeCalls) != 1 {
		t.Fatalf("expected 1 RecordReturnShippingFee call, got %d", len(h.payment.recordReturnFeeCalls))
	}
	feeReq := h.payment.recordReturnFeeCalls[0]
	if len(feeReq.GetSurchargeRefs()) != 1 || feeReq.GetSurchargeRefs()[0] != surRef {
		t.Fatalf("P1-2: RecordReturnShippingFee.SurchargeRefs = %v, want [%s]", feeReq.GetSurchargeRefs(), surRef)
	}
}

// P1-6 (end-to-end): Crash right after CreateRefund(P2) BEFORE order persists R2's RefundID;
// payment.refund_settled arrives for R2 with IdempotencyKey="order-return-refund:<ord>:<P2>"
// -> order matches leg 1 by IdempotencyKey, waits for P1, then finalizes REFUNDED cleanly.
func TestT27b_P1_6_CrashAfterSurchargeCreateRefundBeforeRefundIDSaved_EndToEnd(t *testing.T) {
	h := newTestHarness()
	const ordID, grpID, p1ID, p2ID, chID = "ord-p16-e2e", "grp-p16-e2e", "pay-p1-p16", "pay-p2-p16", "ch-p16"
	surRef := store.AddressSurchargeRefPrefix + chID
	seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 100000, 20000, 120000)

	// Simulate state right after SaveReturnRefundLegs froze both legs, R1 saved as PENDING,
	// and CreateRefund(P2) succeeded in payment_db right before process crashed (so leg 1 still has RefundID="").
	p1Key := "order-return-refund:" + ordID
	p2Key := p1Key + ":" + p2ID
	legsJSON, err := store.MarshalRefundLegs([]store.RefundLeg{
		{PaymentID: p1ID, OrderID: ordID, AmountVND: 100000, IdempotencyKey: p1Key, RefundID: "rf-p1-16", Status: "PENDING"},
		{PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: p2Key, IsSurcharge: true, RefundID: "", Status: ""},
	})
	if err != nil {
		t.Fatalf("MarshalRefundLegs: %v", err)
	}
	h.store.SeedReturnRequestForTest(db.ReturnRequest{
		ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-P16", BuyerID: "buyer-1", ShopID: "shop-1",
		Reason: "Full", ItemsJSON: []byte(`[]`), Status: "REFUNDING", GoodsReceived: true,
		RefundID: "rf-p1-16", RefundAmountVND: 120000, ReturnFeeBearer: "SELLER",
		RefundLegsJSON: legsJSON, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	})

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
	pm.addPayment(p1ID, grpID, map[string]int64{ordID: 100000})
	pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	// Out-of-order settlement for R2 arrives BEFORE RefundID was saved -> matched by IdempotencyKey!
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p16-r2", events.PaymentRefundedPayload{
		RefundID: "rf-p2-16", PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: p2Key,
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled R2: %v", err)
	}
	midRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
	if midRR.Request.Status != "REFUNDING" || midRR.Request.RefundDone {
		t.Fatalf("after only R2 settled: status=%s refundDone=%v, want REFUNDING/false", midRR.Request.Status, midRR.Request.RefundDone)
	}
	midLegs := store.ParseRefundLegs(midRR.Request.RefundLegsJSON)
	if len(midLegs) != 2 || !midLegs[1].Settled || midLegs[1].RefundID != "rf-p2-16" {
		t.Fatalf("P1-6: leg 1 was not correlated by IdempotencyKey: %+v", midLegs)
	}

	// Now R1 settles -> ALL legs settled -> REFUNDED without re-calling CreateRefund on P2!
	if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-p16-r1", events.PaymentRefundedPayload{
		RefundID: "rf-p1-16", PaymentID: p1ID, OrderID: ordID, AmountVND: 100000, IdempotencyKey: p1Key,
	}); err != nil {
		t.Fatalf("HandlePaymentRefundSettled R1: %v", err)
	}
	doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
	if doneRR.Request.Status != "REFUNDED" {
		t.Fatalf("final return status = %s, want REFUNDED", doneRR.Request.Status)
	}
	if len(h.payment.refundCalls) != 0 {
		t.Fatalf("expected 0 redundant CreateRefund calls after both legs settled, got %d", len(h.payment.refundCalls))
	}
	ordAgg, _ := h.store.GetOrderWithDetails(context.Background(), ordID)
	if ordAgg.Order.RefundedVND != 120000 || ordAgg.Order.PaymentStatus != "REFUNDED" {
		t.Fatalf("final order = (refunded=%d, pay_status=%s), want (120000, REFUNDED)", ordAgg.Order.RefundedVND, ordAgg.Order.PaymentStatus)
	}
}

// MARKETPLACE multi-shop: P1 covers O1 (100k) + O2 (150k), surcharge P2 (20k) applied to O1.
// Cancelling O1 refunds exact O1 (100k) + P2 (20k), leaves O2 untouched and P1 SUCCEEDED.
func TestT27b_MARKETPLACE_MultiShopCancelWithSurchargeOnO1(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	const grpID, o1ID, o2ID, p1ID, p2ID, chID = "grp-mkt-can", "ord-mkt-c1", "ord-mkt-c2", "pay-mkt-c1", "pay-mkt-c2", "ch-mkt-c1"
	surRef := store.AddressSurchargeRefPrefix + chID
	now := time.Now().UTC()

	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
			PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 250000,
			SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: o1ID, OrderCode: "NM-MKT-C1", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "CONFIRMED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
			SubtotalVND: 80000, ShippingFeeVND: 20000, TotalPayableVND: 100000, SalesChannel: SalesChannelMarketplace,
			CreatedAt: now, UpdatedAt: now,
		},
		[]db.OrderItem{{ID: "it-c1", OrderID: o1ID, SKUID: "SKU-1", ProductID: "p-1", Quantity: 1, UnitPriceVND: 80000, EffectiveUnitPriceVND: 80000, LineTotalVND: 80000}},
	)
	h.store.SeedLegacyOrder(
		db.CheckoutGroup{
			ID: grpID, BuyerID: "buyer-1", Status: "COMPLETED", PaymentMethod: "VIETQR",
			PaymentID: p1ID, PaymentStatus: "SUCCEEDED", TotalPayableVND: 250000,
			SalesChannel: SalesChannelMarketplace, CreatedAt: now, UpdatedAt: now,
		},
		db.Order{
			ID: o2ID, OrderCode: "NM-MKT-C2", CheckoutGroupID: grpID, BuyerID: "buyer-1", ShopID: "shop-2",
			Status: "CONFIRMED", PaymentMethod: "VIETQR", PaymentID: p1ID, PaymentStatus: "SUCCEEDED",
			SubtotalVND: 140000, ShippingFeeVND: 10000, TotalPayableVND: 150000, SalesChannel: SalesChannelMarketplace,
			CreatedAt: now, UpdatedAt: now,
		},
		[]db.OrderItem{{ID: "it-c2", OrderID: o2ID, SKUID: "SKU-2", ProductID: "p-2", Quantity: 1, UnitPriceVND: 140000, EffectiveUnitPriceVND: 140000, LineTotalVND: 140000}},
	)
	seedExtraAddressSurchargeOnOrder(t, h, o1ID, chID, p2ID, 20000, 100000, 20000, false)

	pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
	pm.addPayment(p1ID, grpID, map[string]int64{o1ID: 100000, o2ID: 150000})
	pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
	h.payment.onGetPayment = pm.handleGetPayment
	h.payment.onCreateRefund = pm.handleCreateRefund
	h.payment.onListRefunds = pm.handleListRefunds

	if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{OrderId: o1ID, Reason: "buyer_cancelled"}); err != nil {
		t.Fatalf("CancelOrder O1: %v", err)
	}
	if pm.committedOn(p1ID, o1ID) != 100000 || pm.committedOn(p2ID, surRef) != 20000 {
		t.Fatalf("committed = (O1=%d, P2=%d), want (100000, 20000)", pm.committedOn(p1ID, o1ID), pm.committedOn(p2ID, surRef))
	}
	if pm.committedOn(p1ID, o2ID) != 0 {
		t.Fatalf("sibling O2 was unexpectedly refunded: %d", pm.committedOn(p1ID, o2ID))
	}
	if pm.payments[p1ID].GetStatus() != paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED {
		t.Fatalf("multi-shop P1 status = %v, want SUCCEEDED while O2 active", pm.payments[p1ID].GetStatus())
	}
}

// P2-1 full lifecycle:
//   - Split 990k+20k >= 1M -> PENDING_APPROVAL -> checker approves leg 0 -> leg 1 created -> settles -> REFUNDED.
//   - Surcharge-only 1.5M >= 1M -> PENDING_APPROVAL -> checker rejects (with synthetic surcharge order_id) -> ESCALATED with 0 refunded.
func TestT27b_P2_1_F11Approval_ApproveUnlocksSurchargeAndRejectReEscalatesSurchargeOnly(t *testing.T) {
	t.Run("ApproveSplitUnlocksSurchargeLeg", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		const ordID, grpID, p1ID, p2ID, chID = "ord-f11-app", "grp-f11-app", "pay-p1-f11a", "pay-p2-f11a", "ch-f11a"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 990000, 20000, 1010000)
		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-F11A", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large split", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1010000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_PENDING)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 990000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 20000})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID, Decision: orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND, Note: "approve",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		if len(h.payment.refundCalls) != 1 {
			t.Fatalf("expected 1 CreateRefund call while PENDING_APPROVAL, got %d", len(h.payment.refundCalls))
		}
		r1 := pm.byIdemKey["order-return-refund:"+ordID]

		// Checker approves R1 on VietQR -> payment emits payment.refunded(status="pending") -> immediately creates R2!
		r1.Status = paymentv1.RefundStatus_REFUND_STATUS_PENDING
		if err := h.svc.HandlePaymentRefunded(context.Background(), "ev-f11a-approved-pending", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000,
			Status: "pending", IdempotencyKey: r1.GetIdempotencyKey(),
		}); err != nil {
			t.Fatalf("HandlePaymentRefunded approved pending: %v", err)
		}
		if pm.committedOn(p2ID, surRef) != 20000 {
			t.Fatalf("expected P2 leg created (20000) immediately after checker approved R1, got %d", pm.committedOn(p2ID, surRef))
		}

		// Settle both legs -> REFUNDED!
		r1 = pm.settle(r1.GetIdempotencyKey())
		r2 := pm.settle("order-return-refund:" + ordID + ":" + p2ID)
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-f11a-s1", events.PaymentRefundedPayload{
			RefundID: r1.GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 990000, IdempotencyKey: r1.GetIdempotencyKey(),
		}); err != nil {
			t.Fatalf("settle R1: %v", err)
		}
		if err := h.svc.HandlePaymentRefundSettled(context.Background(), "ev-f11a-s2", events.PaymentRefundedPayload{
			RefundID: r2.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 20000, IdempotencyKey: r2.GetIdempotencyKey(),
		}); err != nil {
			t.Fatalf("settle R2: %v", err)
		}
		doneRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if doneRR.Request.Status != "REFUNDED" {
			t.Fatalf("final status = %s, want REFUNDED", doneRR.Request.Status)
		}
	})

	t.Run("RejectSurchargeOnlyReEscalatesCleanly", func(t *testing.T) {
		h := newTestHarness()
		adminCtx := ctxWithUser("admin-maker", "admin", "")
		const ordID, grpID, p1ID, p2ID, chID = "ord-f11-rej", "grp-f11-rej", "pay-p1-f11r", "pay-p2-f11r", "ch-f11r"
		surRef := store.AddressSurchargeRefPrefix + chID
		seedOrderWithAppliedSurcharge(t, h, ordID, grpID, p1ID, p2ID, chID, 200000, 1500000, 1500000)

		pm := newRealisticPaymentLedgerMock(paymentv1.RefundStatus_REFUND_STATUS_DONE)
		pm.f11Threshold = 1000000
		pm.addPayment(p1ID, grpID, map[string]int64{ordID: 200000})
		pm.addPayment(p2ID, surRef, map[string]int64{surRef: 1500000})
		r1, _ := pm.handleCreateRefund(context.Background(), &paymentv1.CreateRefundRequest{
			PaymentId: p1ID, OrderId: ordID, AmountVnd: 200000, Reason: "prior", IdempotencyKey: "prior-f11r-p1",
		})
		pm.settle("prior-f11r-p1")
		_ = h.svc.HandlePaymentRefundSettled(context.Background(), "ev-f11r-prior", events.PaymentRefundedPayload{
			RefundID: r1.GetRefund().GetRefundId(), PaymentID: p1ID, OrderID: ordID, AmountVND: 200000, IdempotencyKey: "prior-f11r-p1",
		})

		h.store.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-" + ordID, OrderID: ordID, OrderCode: "NM-F11R", BuyerID: "buyer-1", ShopID: "shop-1",
			Reason: "Large surcharge only", ItemsJSON: []byte(`[]`), Status: "ESCALATED", GoodsReceived: true,
			RefundAmountVND: 1500000, ReturnFeeBearer: "SELLER", CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
		})
		h.payment.onGetPayment = pm.handleGetPayment
		h.payment.onCreateRefund = pm.handleCreateRefund
		h.payment.onListRefunds = pm.handleListRefunds

		if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: "rr-" + ordID, Decision: orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND, Note: "approve",
		}); err != nil {
			t.Fatalf("AdminResolveReturn: %v", err)
		}
		surKey := "order-return-refund:" + ordID + ":" + p2ID
		rSur := pm.byIdemKey[surKey]
		if rSur == nil || rSur.GetStatus() != paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			t.Fatalf("expected surcharge leg PENDING_APPROVAL, got %+v", rSur)
		}

		// Checker rejects surcharge-only refund (event carries synthetic OrderID = surRef).
		rSur.Status = paymentv1.RefundStatus_REFUND_STATUS_REJECTED
		if err := h.svc.HandlePaymentRefundRejected(context.Background(), "ev-f11r-rej", events.PaymentRefundRejectedPayload{
			RefundID: rSur.GetRefundId(), PaymentID: p2ID, OrderID: surRef, AmountVND: 1500000,
			IdempotencyKey: surKey, RejectedBy: "checker-1", Reason: "suspicious surcharge",
		}); err != nil {
			t.Fatalf("HandlePaymentRefundRejected: %v", err)
		}
		escRR, _ := h.store.GetReturnRequest(context.Background(), "rr-"+ordID, "")
		if escRR.Request.Status != "ESCALATED" || escRR.Request.RefundAttempt != 1 {
			t.Fatalf("after surcharge-only F11 rejection: status=%s attempt=%d, want ESCALATED/1", escRR.Request.Status, escRR.Request.RefundAttempt)
		}
		if len(store.ParseRefundLegs(escRR.Request.RefundLegsJSON)) != 0 {
			t.Fatalf("expected refund_legs_json cleared on rejection, got %s", string(escRR.Request.RefundLegsJSON))
		}
	})
}
