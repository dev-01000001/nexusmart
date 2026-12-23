package service

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/events"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

var ghnNow = time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)

// ghnSync is a service with one GHN shipment, whose status at GHN the test sets.
type ghnSync struct {
	t      *testing.T
	svc    *ShippingService
	repo   *memRepo
	atGHN  carrier.TrackingStatus
	ghnErr error
}

func newGHNSync(t *testing.T) *ghnSync {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	f := &ghnSync{t: t, repo: newMemRepo()}
	live := &leaseTestLiveCarrier{code: carrier.CodeGHN, statusFn: func(context.Context, string) (*carrier.TrackingStatus, error) {
		st := f.atGHN
		return &st, f.ghnErr
	}}
	f.svc = NewShippingService(f.repo, carrier.NewAggregator(log, live), nil, nil, log)
	f.svc.nowFn = func() time.Time { return ghnNow }
	f.svc.SetGHNCallbacks(true)
	if _, _, err := f.svc.CreateShipment(context.Background(), CreateShipmentInput{
		OrderID: "ord-1", ShopID: "shop-1", BuyerID: "buyer-1", CarrierCode: carrier.CodeGHN, WeightGrams: 500,
	}); err != nil {
		t.Fatalf("CreateShipment: %v", err)
	}
	return f
}

// report makes GHN report a status that is age old.
func (f *ghnSync) report(raw string, age time.Duration) {
	status, ok := carrier.MapCarrierStatus(raw)
	if !ok {
		f.t.Fatalf("unknown raw status %q", raw)
	}
	f.atGHN = carrier.TrackingStatus{Status: status, RawStatus: raw, Description: carrier.StatusDescriptionVI(status), OccurredAt: ghnNow.Add(-age), Changed: true}
}

func (f *ghnSync) callback(raw, reason string) {
	f.t.Helper()
	if err := f.svc.HandleGHNCallback(context.Background(), "LEASE-ord-1", raw, reason); err != nil {
		f.t.Fatalf("callback %s: %v", raw, err)
	}
}

// want checks the shipment's status and the events recorded after its creation, as "raw status|text".
func (f *ghnSync) want(status string, timeline ...string) {
	f.t.Helper()
	sh, evs, err := f.svc.GetShipment(context.Background(), "ord-1", "", store.DirectionForward)
	if err != nil {
		f.t.Fatal(err)
	}
	var got []string
	for _, ev := range evs {
		if ev.RawStatus != carrier.StatusCreated {
			got = append(got, ev.RawStatus+"|"+ev.Description)
		}
	}
	if sh.Status != status || strings.Join(got, "\n") != strings.Join(timeline, "\n") {
		f.t.Fatalf("status = %q, timeline = %q\nwant %q, %q", sh.Status, got, status, timeline)
	}
	if len(f.repo.outbox) != len(timeline) {
		f.t.Fatalf("%d outbox events for %d changes", len(f.repo.outbox), len(timeline))
	}
}

// Anyone who learns the token can send a callback, so only what GHN's API reports may move a shipment.
func TestGHNCallbackIsNotBelieved(t *testing.T) {
	f := newGHNSync(t)
	f.report("ready_to_pick", time.Hour)
	f.callback("delivered", "")
	f.want(carrier.StatusPicking, "ready_to_pick|Đang lấy hàng")

	// The reason explains the status the callback names, not the one GHN has moved on to.
	f.report("storing", 0)
	f.callback("delivery_fail", "Khách hẹn lại ngày giao")
	f.want(carrier.StatusDelivering, "ready_to_pick|Đang lấy hàng", "storing|Đang vận chuyển")
}

func TestGHNCallbackRecordsWhyOnce(t *testing.T) {
	f := newGHNSync(t)
	picking := "pickup_failed|Lấy hàng chưa thành công: Shop hẹn lại ngày lấy"
	f.report("ready_to_pick", 0)
	f.callback("ready_to_pick", "Shop hẹn lại ngày lấy")
	f.callback("ready_to_pick", "Shop hẹn lại ngày lấy") // GHN delivers at least once
	f.want(carrier.StatusPicking, picking)

	failed := "delivery_fail|Giao thất bại: Không liên lạc được người nhận"
	f.report("delivery_fail", 0)
	f.svc.pollSingleShipment(context.Background(), *mustShipment(f), time.Second)
	f.want(carrier.StatusPicking, picking) // the poll came first and leaves the failure to the callback
	f.callback("delivery_fail", "Không liên lạc\nđược người nhận")
	f.want(carrier.StatusFailed, picking, failed)

	var p events.ShipmentUpdatedPayload
	if err := json.Unmarshal(f.repo.outbox[1].Payload, &p); err != nil || p.RawStatus != "delivery_fail" || !strings.HasSuffix(p.Description, "được người nhận") {
		t.Fatalf("payload = %+v, err = %v", p, err)
	}

	back := "return|Đang hoàn hàng"
	f.report("return", 0)
	f.callback("return", "")
	again := "return_fail|Trả hàng về cửa hàng chưa thành công: Shop đóng cửa"
	f.report("return_fail", 0)
	f.callback("return_fail", "Shop đóng cửa")
	f.want(carrier.StatusReturning, picking, failed, back, again)
}

// The buyer may ask for another attempt only after GHN has given up, which it reports without a new failure.
func TestGHNGivingUpIsRecordedOnce(t *testing.T) {
	f := newGHNSync(t)
	poll := func(raw string) {
		f.report(raw, time.Hour)
		f.svc.pollSingleShipment(context.Background(), *mustShipment(f), time.Second)
	}
	failed, gaveUp := "delivery_fail|Giao thất bại", "waiting_to_return|Đơn vị vận chuyển đã ngừng giao, kiện hàng đang chờ hoàn về cửa hàng"
	poll("delivery_fail")
	poll("waiting_to_return")
	poll("waiting_to_return")
	f.want(carrier.StatusFailed, failed, gaveUp)
}

func TestGHNPollRecordsAFailureWhoseCallbackNeverCame(t *testing.T) {
	f := newGHNSync(t)
	f.report("delivery_fail", ghnCallbackGrace)
	f.svc.pollSingleShipment(context.Background(), *mustShipment(f), time.Second)
	f.want(carrier.StatusFailed, "delivery_fail|Giao thất bại")

	// Without a registered webhook nothing is worth waiting for.
	f = newGHNSync(t)
	f.svc.SetGHNCallbacks(false)
	f.report("delivery_fail", 0)
	f.svc.pollSingleShipment(context.Background(), *mustShipment(f), time.Second)
	f.want(carrier.StatusFailed, "delivery_fail|Giao thất bại")
}

func TestGHNCancellation(t *testing.T) {
	f := newGHNSync(t)
	f.report("cancel", 0)
	f.callback("cancel", "Quá hạn lấy hàng")
	f.want(carrier.StatusCancelled, "cancel|Đơn vị vận chuyển đã hủy vận đơn: Quá hạn lấy hàng")

	// Our own cancellation reaches GHN before our database. The event about it must not tell the order that the
	// carrier cancelled, or the seller would be asked for another shipment.
	f = newGHNSync(t)
	stale := *mustShipment(f)
	if _, err := f.svc.CancelShipment(context.Background(), "ord-1", store.DirectionForward, "buyer_cancelled"); err != nil {
		t.Fatal(err)
	}
	f.report("cancel", time.Hour)
	f.svc.pollSingleShipment(context.Background(), stale, time.Second)
	if n := len(f.repo.outbox); n != 0 {
		t.Fatalf("%d events for our own cancellation", n)
	}
}

func TestGHNCallbackAnswers(t *testing.T) {
	f := newGHNSync(t)
	if err := f.svc.HandleGHNCallback(context.Background(), "LY-UNKNOWN", "delivered", ""); err != nil {
		t.Errorf("an order of another system: err = %v, want nil so that GHN stops sending it", err)
	}
	f.ghnErr = errors.New("ghn is down")
	if err := f.svc.HandleGHNCallback(context.Background(), "LEASE-ord-1", "delivered", ""); err == nil {
		t.Error("want an error while GHN cannot be read, so that it sends the callback again")
	}
}

func TestExpectedDeliveryFollowsGHN(t *testing.T) {
	f := newGHNSync(t)
	want := time.Date(2026, 12, 26, 16, 59, 59, 0, time.UTC)
	f.report("ready_to_pick", time.Hour)
	f.atGHN.ExpectedDeliveryAt = want
	f.svc.pollSingleShipment(context.Background(), *mustShipment(f), time.Second)
	if got := mustShipment(f).ExpectedDeliveryAt; got == nil || !got.Equal(want) {
		t.Fatalf("expected delivery = %v, want %v", got, want)
	}
}

func mustShipment(f *ghnSync) *store.Shipment {
	f.t.Helper()
	sh, _, err := f.svc.GetShipment(context.Background(), "ord-1", "", store.DirectionForward)
	if err != nil {
		f.t.Fatal(err)
	}
	return sh
}

func TestRequestShipmentReturn(t *testing.T) {
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := newMemRepo()
	ghn := carrier.NewResilientCarrier(carrier.NewGHNAdapter(carrier.GHNConfig{Mode: "mock", Token: "sandbox-ghn-token"}), carrier.DefaultResilienceConfig(log))
	other := carrier.NewResilientCarrier(carrier.NewMockExpressAdapter(), carrier.DefaultResilienceConfig(log))
	svc := NewShippingService(repo, carrier.NewAggregator(log, ghn, other), nil, nil, log)
	at := ghnNow
	ship := func(orderID, carrierCode string, raws ...string) {
		t.Helper()
		sh, _, err := svc.CreateShipment(ctx, CreateShipmentInput{OrderID: orderID, ShopID: "shop-1", BuyerID: "buyer-1", CarrierCode: carrierCode, WeightGrams: 500})
		if err != nil {
			t.Fatal(err)
		}
		for _, raw := range raws {
			at = at.Add(time.Minute)
			if _, _, err := svc.HandleWebhook(ctx, WebhookInput{EventID: orderID + raw, CarrierCode: carrierCode, TrackingCode: sh.TrackingCode, RawStatus: raw, OccurredAt: at}); err != nil {
				t.Fatal(err)
			}
		}
	}
	svc.nowFn = func() time.Time { return at.Add(time.Minute) }
	ship("failed", carrier.CodeGHN, "delivering", "delivery_fail")
	ship("moving", carrier.CodeGHN, "delivering")
	ship("lost", carrier.CodeGHN, "delivering", "lost")
	ship("redelivery", carrier.CodeGHN, "delivering", "delivery_fail")
	if _, err := svc.RequestRedelivery(ctx, "buyer-1", "redelivery", "", ""); err != nil {
		t.Fatal(err)
	}
	ship("other", carrier.CodeMockExpress, "delivering", "delivery_fail")

	for _, tc := range []struct {
		order, shop string
		want        error
	}{
		{"failed", "shop-2", ErrPermissionDenied},
		{"failed", "", ErrPermissionDenied},
		{"moving", "shop-1", ErrReturnRequestNotAllowed},
		{"lost", "shop-1", ErrReturnRequestNotAllowed},
		{"redelivery", "shop-1", ErrReturnRequestNotAllowed}, // the buyer was promised another attempt
		{"other", "shop-1", ErrReturnRequestNotAllowed},
		{"failed", "shop-1", nil},
		{"failed", "shop-1", ErrReturnRequestNotAllowed}, // already on its way back
	} {
		sh, err := svc.RequestShipmentReturn(ctx, tc.shop, tc.order)
		if !errors.Is(err, tc.want) || (err == nil && sh.Status != carrier.StatusReturning) {
			t.Errorf("%s for %q: shipment = %+v, err = %v, want %v", tc.order, tc.shop, sh, err, tc.want)
		}
	}
}

// createRecorder keeps the last shipment request; the queue sends the same one later.
type createRecorder struct {
	leaseTestLiveCarrier
	fail bool
	last carrier.ShipmentRequest
}

func (c *createRecorder) CreateShipment(ctx context.Context, req carrier.ShipmentRequest) (*carrier.ShipmentResult, error) {
	c.last = req
	if c.fail {
		return nil, errors.New("503")
	}
	return c.leaseTestLiveCarrier.CreateShipment(ctx, req)
}

func TestShopParcelSettingsReachTheCarrier(t *testing.T) {
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := newMemRepo()
	rec := &createRecorder{leaseTestLiveCarrier: leaseTestLiveCarrier{code: carrier.CodeGHN}}
	svc := NewShippingService(repo, carrier.NewAggregator(log, rec), nil, nil, log)
	if _, err := svc.UpdateShopShippingSettings(ctx, &store.ShopShippingSettings{ShopID: "shop-1", EnabledCarrierCodes: []string{"ghn"}, InspectionPolicy: "OPEN_AND_KEEP"}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("unknown policy: err = %v", err)
	}
	if _, err := svc.UpdateShopShippingSettings(ctx, &store.ShopShippingSettings{
		ShopID: "shop-1", EnabledCarrierCodes: []string{"ghn"}, DefaultLengthCM: 60, DefaultWidthCM: 50, DefaultHeightCM: 40, InspectionPolicy: carrier.InspectionTryOn,
	}); err != nil {
		t.Fatal(err)
	}

	check := func(when string) {
		t.Helper()
		if rec.last.Size != (carrier.Dimensions{LengthCM: 60, WidthCM: 50, HeightCM: 40}) || rec.last.InspectionPolicy != carrier.InspectionTryOn || rec.last.PickupShift != "Ca lấy 24-12-2026 (7h00 - 12h00)" {
			t.Errorf("%s: carrier got %+v", when, rec.last)
		}
	}
	in := CreateShipmentInput{OrderID: "ord-1", ShopID: "shop-1", CarrierCode: "ghn", PickupShift: "Ca lấy 24-12-2026 (7h00 - 12h00)"}
	rec.fail = true
	out, err := svc.CreateShipmentWithQueue(ctx, in)
	if err != nil || !out.Queued {
		t.Fatalf("out = %+v, err = %v, want a queued job", out, err)
	}
	check("at once")
	rec.fail, rec.last = false, carrier.ShipmentRequest{}
	svc.nowFn = func() time.Time { return time.Now().UTC().Add(time.Hour) }
	if n, err := svc.ProcessDueShipmentCreateJobs(ctx, 1); n != 1 || err != nil {
		t.Fatalf("processed %d, err = %v", n, err)
	}
	check("from the queue")
}
