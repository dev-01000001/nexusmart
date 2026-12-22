package service

import (
	"bytes"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestGetOrderInvoices_AccessBatchAndCancelledOrders(t *testing.T) {
	h := newTestHarness()
	buyer := ctxWithUser("buyer-1", "buyer", "")
	created, err := h.svc.CreateCheckout(buyer, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-invoice", BuyerId: "buyer-1", AddressId: "addr-buyer-1", FromCart: true,
		PaymentMethod: orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
	})
	if err != nil {
		t.Fatal(err)
	}
	var orderID, orderCode, otherShopOrderID string
	for _, o := range created.GetOrders() {
		if o.GetShopId() == "shop-1" {
			orderID, orderCode = o.GetId(), o.GetOrderCode()
		} else {
			otherShopOrderID = o.GetId()
		}
	}
	req := &orderv1.GetOrderInvoicesRequest{OrderIds: []string{orderID}}

	for name, ctx := range map[string]struct {
		userID, role, shopID string
		want                 codes.Code
	}{
		"buyer":        {"buyer-1", "buyer", "", codes.OK},
		"seller":       {"seller-1", auth.RoleSeller, "shop-1", codes.OK},
		"staff":        {"staff-1", auth.RoleSuperAdmin, "", codes.OK},
		"other buyer":  {"buyer-2", "buyer", "", codes.PermissionDenied},
		"other seller": {"seller-2", auth.RoleSeller, "shop-2", codes.PermissionDenied},
	} {
		resp, err := h.svc.GetOrderInvoices(ctxWithUser(ctx.userID, ctx.role, ctx.shopID), req)
		if status.Code(err) != ctx.want {
			t.Errorf("%s: got %v, want %v", name, err, ctx.want)
			continue
		}
		if err == nil && (!bytes.HasPrefix(resp.GetPdf(), []byte("%PDF-")) || resp.GetFilename() != "hoa-don-"+orderCode+".pdf") {
			t.Errorf("%s: unexpected invoice %q (%d bytes)", name, resp.GetFilename(), len(resp.GetPdf()))
		}
	}

	both := &orderv1.GetOrderInvoicesRequest{OrderIds: []string{orderID, otherShopOrderID, orderID}}
	resp, err := h.svc.GetOrderInvoices(buyer, both)
	if err != nil || resp.GetFilename() != "hoa-don-2-don.pdf" {
		t.Errorf("both orders of the buyer: got %q, %v", resp.GetFilename(), err)
	}
	if _, err := h.svc.GetOrderInvoices(ctxWithUser("seller-1", auth.RoleSeller, "shop-1"), both); status.Code(err) != codes.PermissionDenied {
		t.Errorf("seller asking for another shop's order as well: got %v, want PermissionDenied", err)
	}

	if _, err := h.svc.CancelOrder(buyer, &orderv1.CancelOrderRequest{OrderId: orderID, Reason: "Đổi ý"}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.GetOrderInvoices(buyer, req); status.Code(err) != codes.FailedPrecondition {
		t.Errorf("order cancelled before payment: got %v, want FailedPrecondition", err)
	}
}
