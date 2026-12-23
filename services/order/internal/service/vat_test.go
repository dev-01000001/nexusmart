package service

import (
	"context"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// web/src/lib/vat.test.mjs checks the same cases.
func TestVATIncluded(t *testing.T) {
	for _, tc := range []struct {
		total int64
		bps   int32
		want  int64
	}{{540_000, 800, 40_000}, {108_000, 800, 8_000}, {100_000, 1000, 9_091}, {1, 800, 0}, {0, 800, 0}, {540_000, 0, 0}} {
		if got := VATIncluded(tc.total, tc.bps); got != tc.want {
			t.Errorf("VATIncluded(%d, %d) = %d, want %d", tc.total, tc.bps, got, tc.want)
		}
	}
}

func TestVAT_CheckoutKeepsTotalsAndOrderKeepsItsRate(t *testing.T) {
	h := newTestHarness()
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	h.svc.nowFn = func() time.Time { return now }
	admin := ctxWithUser("admin-1", auth.RoleAdmin, "")
	buyer := ctxWithUser("buyer-1", "buyer", "")

	setRate := func(bps int32, from *timestamppb.Timestamp) {
		t.Helper()
		if _, err := h.svc.SetVatRate(admin, &orderv1.SetVatRateRequest{VatBps: bps, EffectiveFrom: from}); err != nil {
			t.Fatal(err)
		}
	}
	checkout := func(key string) *orderv1.Order {
		t.Helper()
		resp, err := h.svc.CreateCheckout(buyer, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: key, BuyerId: "buyer-1", AddressId: "addr-buyer-1", FromCart: true,
			PaymentMethod: orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		})
		if err != nil {
			t.Fatal(err)
		}
		for _, o := range resp.GetOrders() {
			if o.GetShopId() == "shop-1" {
				return o
			}
		}
		t.Fatal("no order for shop-1")
		return nil
	}
	stored := func(id string) db.Order {
		t.Helper()
		agg, err := h.store.GetOrderWithDetails(context.Background(), id)
		if err != nil {
			t.Fatal(err)
		}
		return agg.Order
	}

	before := checkout("vat-none")
	setRate(800, nil)
	setRate(1000, timestamppb.New(now.Add(time.Hour))) // scheduled, not in force yet
	with := checkout("vat-8")

	if before.GetVatBps() != 0 || before.GetVatVnd() != 0 {
		t.Errorf("order placed without a rate shows VAT %d bps, %d VND", before.GetVatBps(), before.GetVatVnd())
	}
	if with.GetVatBps() != 800 || with.GetVatVnd() != VATIncluded(with.GetTotalPayableVnd(), 800) || with.GetVatVnd() == 0 {
		t.Errorf("buyer sees VAT %d bps, %d VND on a total of %d", with.GetVatBps(), with.GetVatVnd(), with.GetTotalPayableVnd())
	}
	a, b := stored(before.GetId()), stored(with.GetId())
	if a.TotalPayableVND != b.TotalPayableVND || a.CommissionVND != b.CommissionVND || a.PaymentFeeVND != b.PaymentFeeVND {
		t.Errorf("VAT changed the money: before %d/%d/%d, after %d/%d/%d",
			a.TotalPayableVND, a.CommissionVND, a.PaymentFeeVND, b.TotalPayableVND, b.CommissionVND, b.PaymentFeeVND)
	}

	now = now.Add(2 * time.Hour) // the 10% entry is now in force
	if o := checkout("vat-10"); o.GetVatBps() != 1000 {
		t.Errorf("scheduled rate did not take effect: %d bps", o.GetVatBps())
	}
	got, err := h.svc.GetOrder(buyer, &orderv1.GetOrderRequest{OrderId: with.GetId()})
	if err != nil || got.GetOrder().GetVatBps() != 800 {
		t.Errorf("old order now shows %d bps (%v), want 800", got.GetOrder().GetVatBps(), err)
	}

	// A COD address change moves the total; the VAT follows it at the same rate.
	b.TotalPayableVND += 10_800
	moved := h.svc.aggregateToProtoForCaller(store.OrderAggregate{Order: b}, callerIdentity{})
	if moved.GetVatVnd() != with.GetVatVnd()+800 {
		t.Errorf("VAT after the total grew by 10.800: %d, want %d", moved.GetVatVnd(), with.GetVatVnd()+800)
	}
}

func TestVAT_Access(t *testing.T) {
	h := newTestHarness()
	set := func(role string, bps int32) codes.Code {
		_, err := h.svc.SetVatRate(ctxWithUser("u-1", role, ""), &orderv1.SetVatRateRequest{VatBps: bps})
		return status.Code(err)
	}
	for role, want := range map[string]codes.Code{
		auth.RoleSuperAdmin: codes.OK, auth.RoleAdmin: codes.OK, auth.RoleAccountant: codes.OK,
		auth.RoleOps: codes.PermissionDenied, auth.RoleSeller: codes.PermissionDenied, "buyer": codes.PermissionDenied,
	} {
		if got := set(role, 800); got != want {
			t.Errorf("SetVatRate as %s: %v, want %v", role, got, want)
		}
	}
	for bps, want := range map[int32]codes.Code{-1: codes.InvalidArgument, 2001: codes.InvalidArgument, 0: codes.OK, 2000: codes.OK} {
		if got := set(auth.RoleAdmin, bps); got != want {
			t.Errorf("SetVatRate(%d): %v, want %v", bps, got, want)
		}
	}

	if resp, err := h.svc.GetVatConfig(context.Background(), &orderv1.GetVatConfigRequest{}); err != nil || len(resp.GetHistory()) != 0 {
		t.Errorf("anonymous current rate: %v, %d history rows", err, len(resp.GetHistory()))
	}
	history := &orderv1.GetVatConfigRequest{IncludeHistory: true}
	if _, err := h.svc.GetVatConfig(ctxWithUser("b-1", "buyer", ""), history); status.Code(err) != codes.PermissionDenied {
		t.Errorf("buyer reading history: %v", err)
	}
	if resp, err := h.svc.GetVatConfig(ctxWithUser("o-1", auth.RoleOps, ""), history); err != nil || len(resp.GetHistory()) == 0 {
		t.Errorf("ops reading history: %v, %d rows", err, len(resp.GetHistory()))
	}
}
