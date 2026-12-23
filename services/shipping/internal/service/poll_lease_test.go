package service

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/carrier"
)

type leaseTestLiveCarrier struct {
	code     string
	statusFn func(ctx context.Context, tracking string) (*carrier.TrackingStatus, error)
}

func (c *leaseTestLiveCarrier) Code() string { return c.code }
func (c *leaseTestLiveCarrier) Name() string { return "Lease Test Live" }
func (c *leaseTestLiveCarrier) IsMock() bool { return false }
func (c *leaseTestLiveCarrier) CalculateFee(_ context.Context, _ carrier.FeeRequest) ([]carrier.Quote, error) {
	return nil, nil
}
func (c *leaseTestLiveCarrier) CreateShipment(_ context.Context, req carrier.ShipmentRequest) (*carrier.ShipmentResult, error) {
	return &carrier.ShipmentResult{
		CarrierCode:  c.code,
		ServiceCode:  "STANDARD",
		TrackingCode: "LEASE-" + req.OrderID,
		Status:       carrier.StatusCreated,
	}, nil
}
func (c *leaseTestLiveCarrier) UpdateShipment(_ context.Context, _ carrier.UpdateShipmentRequest) (*carrier.UpdateShipmentResult, error) {
	return &carrier.UpdateShipmentResult{FeeVND: 22000}, nil
}
func (c *leaseTestLiveCarrier) SupportsPickup(_ context.Context, _ carrier.Address) (bool, string) {
	return true, ""
}
func (c *leaseTestLiveCarrier) CancelShipment(_ context.Context, _, _ string) error { return nil }
func (c *leaseTestLiveCarrier) GetStatus(ctx context.Context, trackingCode string) (*carrier.TrackingStatus, error) {
	if c.statusFn != nil {
		return c.statusFn(ctx, trackingCode)
	}
	return &carrier.TrackingStatus{TrackingCode: trackingCode, Changed: false}, nil
}
func (c *leaseTestLiveCarrier) RequestRedelivery(_ context.Context, _, _, _ string) error { return nil }
func (c *leaseTestLiveCarrier) TestConnection(_ context.Context, _ string) error          { return nil }
func (c *leaseTestLiveCarrier) SetToken(_ string)                                         {}

func TestPollActiveShipments_LeasePreventsConcurrentReplicaReclaim(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := newMemRepo()

	var (
		clockMu sync.Mutex
		now     = time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	)
	getNow := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	inFlight := make(chan struct{})
	release := make(chan struct{})
	var firstStarted sync.Once
	var calls atomic.Int32

	live := &leaseTestLiveCarrier{
		code: carrier.CodeGHN,
		statusFn: func(ctx context.Context, tracking string) (*carrier.TrackingStatus, error) {
			n := calls.Add(1)
			if n == 1 {
				firstStarted.Do(func() { close(inFlight) })
				select {
				case <-release:
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			return &carrier.TrackingStatus{TrackingCode: tracking, Changed: false}, nil
		},
	}

	agg := carrier.NewAggregator(logger, live)
	replicaA := NewShippingService(repo, agg, nil, nil, logger)
	replicaB := NewShippingService(repo, agg, nil, nil, logger)
	replicaA.nowFn = getNow
	replicaB.nowFn = getNow

	if _, _, err := replicaA.CreateShipment(context.Background(), CreateShipmentInput{
		OrderID:     "ord-lease-1",
		ShopID:      "shop-1",
		CarrierCode: carrier.CodeGHN,
	}); err != nil {
		t.Fatalf("CreateShipment failed: %v", err)
	}

	// Replica A claims shipment at T and holds it in-flight during a slow carrier HTTP call.
	errA := make(chan error, 1)
	go func() {
		errA <- replicaA.PollActiveShipments(context.Background())
	}()

	select {
	case <-inFlight:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for replica A to start polling")
	}

	// Replica B ticks 1ms later (still within lease window): must NOT re-claim or duplicate carrier poll.
	advance(1 * time.Millisecond)
	if err := replicaB.PollActiveShipments(context.Background()); err != nil {
		t.Fatalf("replica B PollActiveShipments failed: %v", err)
	}
	if got := calls.Load(); got != 1 {
		close(release)
		<-errA
		t.Fatalf("replica B re-claimed in-flight shipment during lease window: carrier calls = %d, want 1", got)
	}

	// Finish replica A.
	close(release)
	if err := <-errA; err != nil {
		t.Fatalf("replica A PollActiveShipments failed: %v", err)
	}

	// Still inside lease window (T + 10s): must not re-claim yet.
	advance(10 * time.Second)
	if err := replicaB.PollActiveShipments(context.Background()); err != nil {
		t.Fatalf("replica B mid-lease PollActiveShipments failed: %v", err)
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("shipment re-claimed before lease expiry: carrier calls = %d, want 1", got)
	}

	// After default lease expires (> 30s from T): replica B must re-claim and poll again.
	advance(21 * time.Second)
	if err := replicaB.PollActiveShipments(context.Background()); err != nil {
		t.Fatalf("replica B post-lease PollActiveShipments failed: %v", err)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("shipment not re-claimed after lease expiry: carrier calls = %d, want 2", got)
	}
}
