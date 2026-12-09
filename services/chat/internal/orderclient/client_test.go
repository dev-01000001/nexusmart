package orderclient

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type fakeOrderClient struct {
	orderv1.OrderServiceClient
	calls   atomic.Int32
	handler func(ctx context.Context, req *orderv1.GetReturnRequestRequest) (*orderv1.GetReturnRequestResponse, error)
}

func (f *fakeOrderClient) GetReturnRequest(
	ctx context.Context,
	in *orderv1.GetReturnRequestRequest,
	_ ...grpc.CallOption,
) (*orderv1.GetReturnRequestResponse, error) {
	f.calls.Add(1)
	return f.handler(ctx, in)
}

func TestGetReturnRequest_ForwardsJWTAndRetriesTransient(t *testing.T) {
	fake := &fakeOrderClient{}
	fake.handler = func(ctx context.Context, req *orderv1.GetReturnRequestRequest) (*orderv1.GetReturnRequestResponse, error) {
		md, _ := metadata.FromOutgoingContext(ctx)
		if got := md.Get(auth.MDAuthorization); len(got) != 1 || got[0] != "Bearer admin-jwt-123" {
			t.Errorf("expected forwarded Bearer JWT, got %v", got)
		}
		if fake.calls.Load() == 1 {
			return nil, status.Error(codes.Unavailable, "temporary outage")
		}
		return &orderv1.GetReturnRequestResponse{
			ReturnRequest: &orderv1.ReturnRequest{
				Id:      req.GetReturnRequestId(),
				OrderId: "order-1",
				BuyerId: "buyer-1",
				ShopId:  "shop-1",
				Status:  orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
			},
		}, nil
	}

	c := NewWithClient(fake)
	c.baseBackoff = time.Millisecond

	// Missing raw token -> ErrUnauthenticated without calling upstream.
	if _, err := c.GetReturnRequest(context.Background(), "ret-1"); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("missing token: got %v, want ErrUnauthenticated", err)
	}
	if fake.calls.Load() != 0 {
		t.Fatalf("expected 0 upstream calls without JWT, got %d", fake.calls.Load())
	}

	ctx := auth.WithRawToken(context.Background(), "admin-jwt-123")
	got, err := c.GetReturnRequest(ctx, "ret-1")
	if err != nil {
		t.Fatalf("GetReturnRequest: %v", err)
	}
	if fake.calls.Load() != 2 {
		t.Fatalf("expected 2 attempts (1 retry), got %d", fake.calls.Load())
	}
	if got.BuyerID != "buyer-1" || got.ShopID != "shop-1" || !got.IsOpen() {
		t.Fatalf("unexpected return case: %+v", got)
	}
}

func TestGetReturnRequest_NoRetryOnNotFoundAndCircuitBreaker(t *testing.T) {
	fake := &fakeOrderClient{
		handler: func(_ context.Context, req *orderv1.GetReturnRequestRequest) (*orderv1.GetReturnRequestResponse, error) {
			if req.GetReturnRequestId() == "missing" {
				return nil, status.Error(codes.NotFound, "not found")
			}
			return nil, status.Error(codes.DeadlineExceeded, "timeout")
		},
	}
	c := NewWithClient(fake)
	c.baseBackoff = time.Millisecond
	c.maxAttempts = 1
	c.maxFailures = 2

	ctx := auth.WithRawToken(context.Background(), "Bearer jwt")
	if _, err := c.GetReturnRequest(ctx, "missing"); !errors.Is(err, ErrReturnNotFound) {
		t.Fatalf("missing: got %v, want ErrReturnNotFound", err)
	}
	if fake.calls.Load() != 1 {
		t.Fatalf("NotFound must not retry, got %d calls", fake.calls.Load())
	}

	// Two failures open the circuit.
	_, _ = c.GetReturnRequest(ctx, "slow-1")
	_, _ = c.GetReturnRequest(ctx, "slow-2")
	if _, err := c.GetReturnRequest(ctx, "slow-3"); !errors.Is(err, ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen, got %v", err)
	}

	// Verify ReturnCase.IsOpen() terminal states.
	for _, st := range []orderv1.ReturnStatus{
		orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED,
		orderv1.ReturnStatus_RETURN_STATUS_CLOSED,
		orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED,
	} {
		if (ReturnCase{Status: st}).IsOpen() {
			t.Errorf("status %s must not be open", st)
		}
	}
	for _, st := range []orderv1.ReturnStatus{
		orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		orderv1.ReturnStatus_RETURN_STATUS_EVIDENCE_REQUESTED,
	} {
		if !(ReturnCase{Status: st}).IsOpen() {
			t.Errorf("status %s must be open", st)
		}
	}
}
