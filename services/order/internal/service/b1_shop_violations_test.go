package service

import (
	"context"
	"sync"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/order/internal/clients"
	"google.golang.org/grpc"
)

type mockShopViolationState struct {
	mu     sync.Mutex
	calls  []*userv1.RecordShopViolationRequest
	auth   []authCallSnapshot
	err    error
	onCall func(req *userv1.RecordShopViolationRequest)
}

var mockShopViolationRegistry sync.Map // map[*mockUserClient]*mockShopViolationState

func (m *mockUserClient) shopViolationState() *mockShopViolationState {
	v, _ := mockShopViolationRegistry.LoadOrStore(m, &mockShopViolationState{})
	return v.(*mockShopViolationState)
}

func (m *mockUserClient) RecordShopViolation(ctx context.Context, req *userv1.RecordShopViolationRequest, _ ...grpc.CallOption) (*userv1.RecordShopViolationResponse, error) {
	st := m.shopViolationState()
	st.mu.Lock()
	st.calls = append(st.calls, req)
	var svcName string
	if c, ok := auth.ClaimsFromContext(ctx); ok {
		svcName = c.Service
	}
	st.auth = append(st.auth, authCallSnapshot{
		role:     auth.RoleFromContext(ctx),
		service:  svcName,
		rawToken: auth.RawTokenFromContext(ctx),
	})
	cb := st.onCall
	err := st.err
	st.mu.Unlock()

	if cb != nil {
		cb(req)
	}
	if err != nil {
		return nil, err
	}
	return &userv1.RecordShopViolationResponse{
		Violation: &userv1.ShopViolation{
			Id:               "viol-" + req.GetRefId(),
			ShopId:           req.GetShopId(),
			Kind:             req.GetKind(),
			RefType:          req.GetRefType(),
			RefId:            req.GetRefId(),
			Note:             req.GetNote(),
			CreatedByService: clients.InternalServiceName,
		},
	}, nil
}

func TestB1_OrderAutoCancel_RecordsViolationAfterCancelling(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	h := newTestHarness()
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	h.svc.nowFn = func() time.Time { return now }

	// Create COD order -> immediately CONFIRMED at t=0.
	checkoutResp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "b1-autocancel-1",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
	})
	if err != nil || len(checkoutResp.GetOrders()) != 1 {
		t.Fatalf("CreateCheckout: resp=%+v err=%v", checkoutResp, err)
	}
	ord := checkoutResp.GetOrders()[0]

	// Advance past 48h seller confirmation deadline.
	now = now.Add(48*time.Hour + time.Minute)

	// F-04/F-05: auto-cancel commits CANCELLED FIRST, then records violation with order-service identity.
	var statusDuringViolation string
	vState := h.user.shopViolationState()
	vState.mu.Lock()
	vState.onCall = func(req *userv1.RecordShopViolationRequest) {
		agg, gErr := h.store.GetOrderWithDetails(context.Background(), req.GetRefId())
		if gErr == nil {
			statusDuringViolation = agg.Order.Status
		}
	}
	vState.mu.Unlock()

	handled, err := h.svc.ScanAutoCancelUnconfirmedOrders(context.Background())
	if err != nil {
		t.Fatalf("ScanAutoCancelUnconfirmedOrders: %v", err)
	}
	if handled != 1 {
		t.Fatalf("want handled=1, got %d", handled)
	}
	if statusDuringViolation != "CANCELLED" {
		t.Fatalf("violation must be recorded AFTER cancelOrderInternal commits, saw order status=%q during RPC", statusDuringViolation)
	}
	gotAfterOK, err := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	if err != nil {
		t.Fatalf("GetOrderWithDetails after cancel: %v", err)
	}
	if gotAfterOK.Order.Status != "CANCELLED" || gotAfterOK.Order.CancelReason != "seller_confirm_timeout" {
		t.Fatalf("want CANCELLED(seller_confirm_timeout), got status=%q reason=%q", gotAfterOK.Order.Status, gotAfterOK.Order.CancelReason)
	}

	vState.mu.Lock()
	defer vState.mu.Unlock()
	if len(vState.calls) != 1 {
		t.Fatalf("want 1 RecordShopViolation call, got %d", len(vState.calls))
	}
	call := vState.calls[0]
	if call.GetShopId() != ord.GetShopId() || call.GetKind() != "ORDER_CONFIRM_TIMEOUT" || call.GetRefType() != "order" || call.GetRefId() != ord.GetId() {
		t.Fatalf("unexpected violation request: %+v", call)
	}
	if len(vState.auth) != 1 || vState.auth[0].service != clients.InternalServiceName || vState.auth[0].rawToken != "" {
		t.Fatalf("expected internal service token context for order-service, got %+v", vState.auth)
	}
}
