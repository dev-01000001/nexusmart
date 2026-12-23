package service_test

import (
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
)

func TestCheckoutQueue(t *testing.T) {
	svc, _, _ := setupService(t)
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })
	orderCtx := ctxWithService("order-service")

	admit := func(user string, skus ...string) *promotionv1.AdmitCheckoutResponse {
		t.Helper()
		resp, err := svc.AdmitCheckout(orderCtx, &promotionv1.AdmitCheckoutRequest{UserId: user, SkuIds: skus})
		if err != nil {
			t.Fatalf("AdmitCheckout(%s): %v", user, err)
		}
		return resp
	}
	state := func(user string) *promotionv1.GetCheckoutQueueStatusResponse {
		t.Helper()
		resp, err := svc.GetCheckoutQueueStatus(ctxWithRole(user, "BUYER", ""), &promotionv1.GetCheckoutQueueStatusRequest{})
		if err != nil {
			t.Fatalf("GetCheckoutQueueStatus(%s): %v", user, err)
		}
		return resp
	}
	const (
		waiting  = promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_WAITING
		admitted = promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED
		notIn    = promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_NOT_IN_QUEUE
	)

	// Off by default: nobody waits.
	for i := 0; i < 5; i++ {
		if !admit("a", "hot").GetAdmitted() {
			t.Fatal("queue is off, everyone must pass")
		}
	}

	svc.SetCheckoutQueueRate(2)
	if !admit("a", "hot").GetAdmitted() || !admit("b", "hot").GetAdmitted() {
		t.Fatal("the first two orders of the second must pass at once")
	}
	if r := admit("c", "hot"); r.GetAdmitted() || r.GetPosition() != 1 {
		t.Fatalf("c must wait first in line, got %+v", r)
	}
	if r := admit("d", "hot"); r.GetAdmitted() || r.GetPosition() != 2 {
		t.Fatalf("d must wait second in line, got %+v", r)
	}
	if r := admit("d", "hot"); r.GetPosition() != 2 {
		t.Fatalf("ordering again must keep the place, got %+v", r)
	}
	if !admit("e", "calm").GetAdmitted() {
		t.Fatal("another SKU must not be held up")
	}
	if r := state("c"); r.GetStatus() != waiting || r.GetPosition() != 1 || r.GetRetryAfterMs() <= 0 {
		t.Fatalf("c status: %+v", r)
	}
	if r := state("a"); r.GetStatus() != notIn {
		t.Fatalf("a is not waiting, got %+v", r)
	}

	now = now.Add(500 * time.Millisecond) // one more turn
	if r := state("d"); r.GetStatus() != waiting {
		t.Fatalf("d must not overtake c, got %+v", r)
	}
	if r := state("c"); r.GetStatus() != admitted {
		t.Fatalf("it is c's turn, got %+v", r)
	}
	if !admit("c", "hot").GetAdmitted() {
		t.Fatal("c has a turn and must pass")
	}
	if admit("c", "hot").GetAdmitted() {
		t.Fatal("a turn is good for one order only")
	}

	// A turn on one SKU is kept while the buyer waits for another one.
	now = now.Add(time.Minute)
	for _, u := range []string{"f", "g"} {
		admit(u, "hot2")
	}
	if admit("h", "calm2", "hot2").GetAdmitted() {
		t.Fatal("h must wait for hot2")
	}
	now = now.Add(time.Second)
	if state("h").GetStatus() != admitted || !admit("h", "calm2", "hot2").GetAdmitted() {
		t.Fatal("h must pass once hot2 is free")
	}

	if _, err := svc.AdmitCheckout(ctxWithRole("a", "BUYER", ""), &promotionv1.AdmitCheckoutRequest{UserId: "a", SkuIds: []string{"hot"}}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("buyers must not admit themselves, got %v", err)
	}
	svc.SetFlashQueueConfig(0, 1, 0)
	admit("x", "full")
	admit("y", "full")
	admit("z", "full")
	if _, err := svc.AdmitCheckout(orderCtx, &promotionv1.AdmitCheckoutRequest{UserId: "w", SkuIds: []string{"full"}}); status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("want ResourceExhausted from a full queue, got %v", err)
	}
}
