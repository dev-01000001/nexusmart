package assistantclient

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type fakeAssistantClient struct {
	assistantv1.AssistantServiceClient
	calls   atomic.Int32
	handler func(ctx context.Context, req *assistantv1.GetSupportTicketRequest) (*assistantv1.GetSupportTicketResponse, error)
}

func (f *fakeAssistantClient) GetSupportTicket(
	ctx context.Context,
	in *assistantv1.GetSupportTicketRequest,
	_ ...grpc.CallOption,
) (*assistantv1.GetSupportTicketResponse, error) {
	f.calls.Add(1)
	return f.handler(ctx, in)
}

func TestGetSupportTicket_ForwardsJWTAndRetriesTransient(t *testing.T) {
	fake := &fakeAssistantClient{}
	fake.handler = func(ctx context.Context, req *assistantv1.GetSupportTicketRequest) (*assistantv1.GetSupportTicketResponse, error) {
		md, _ := metadata.FromOutgoingContext(ctx)
		if got := md.Get(auth.MDAuthorization); len(got) != 1 || got[0] != "Bearer cskh-jwt-456" {
			t.Errorf("expected forwarded Bearer JWT, got %v", got)
		}
		if fake.calls.Load() == 1 {
			return nil, status.Error(codes.Unavailable, "retry me")
		}
		return &assistantv1.GetSupportTicketResponse{
			Ticket: &assistantv1.HandoffTicketItem{
				Id:                 req.GetTicketId(),
				UserId:             "buyer-1",
				ShopId:             "shop-1",
				ChatConversationId: "conv-1",
				Status:             "in_progress",
				AssignedTo:         "cskh-1",
			},
		}, nil
	}

	c := NewWithClient(fake)
	c.baseBackoff = time.Millisecond

	if _, err := c.GetSupportTicket(context.Background(), "tk-1"); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("missing token: got %v, want ErrUnauthenticated", err)
	}

	ctx := auth.WithRawToken(context.Background(), "cskh-jwt-456")
	got, err := c.GetSupportTicket(ctx, "tk-1")
	if err != nil {
		t.Fatalf("GetSupportTicket: %v", err)
	}
	if fake.calls.Load() != 2 {
		t.Fatalf("expected 2 attempts (1 retry), got %d", fake.calls.Load())
	}
	if got.ChatConversationID != "conv-1" || got.AssignedTo != "cskh-1" || !got.IsOpen() {
		t.Fatalf("unexpected support ticket: %+v", got)
	}
}

func TestGetSupportTicket_StatusHelpersAndCircuitBreaker(t *testing.T) {
	for _, st := range []string{"open", "connected", "queued_offline", "in_progress"} {
		if !(SupportTicket{Status: st}).IsOpen() {
			t.Errorf("status %q must be open", st)
		}
	}
	for _, st := range []string{"", "closed", "resolved", "cancelled"} {
		if (SupportTicket{Status: st}).IsOpen() {
			t.Errorf("status %q must not be open", st)
		}
	}

	fake := &fakeAssistantClient{
		handler: func(_ context.Context, req *assistantv1.GetSupportTicketRequest) (*assistantv1.GetSupportTicketResponse, error) {
			if req.GetTicketId() == "denied" {
				return nil, status.Error(codes.PermissionDenied, "denied")
			}
			return nil, status.Error(codes.Unavailable, "down")
		},
	}
	c := NewWithClient(fake)
	c.baseBackoff = time.Millisecond
	c.maxAttempts = 1
	c.maxFailures = 2

	ctx := auth.WithRawToken(context.Background(), "Bearer tok")
	if _, err := c.GetSupportTicket(ctx, "denied"); !errors.Is(err, ErrPermissionDenied) {
		t.Fatalf("denied: got %v, want ErrPermissionDenied", err)
	}
	if fake.calls.Load() != 1 {
		t.Fatalf("PermissionDenied must not retry, got %d calls", fake.calls.Load())
	}

	_, _ = c.GetSupportTicket(ctx, "fail-1")
	_, _ = c.GetSupportTicket(ctx, "fail-2")
	if _, err := c.GetSupportTicket(ctx, "fail-3"); !errors.Is(err, ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen, got %v", err)
	}
}
