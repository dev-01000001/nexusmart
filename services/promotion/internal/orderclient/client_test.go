package orderclient_test

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/promotion/internal/orderclient"
)

type stubOrderGRPC struct {
	orderv1.OrderServiceClient
	svcMgr        *auth.Manager
	calls         atomic.Int32
	failFirstN    int32
	validSvcToken atomic.Bool
	hasOrders     bool
}

func (s *stubOrderGRPC) HasBuyerOrders(ctx context.Context, _ *orderv1.HasBuyerOrdersRequest, _ ...grpc.CallOption) (*orderv1.HasBuyerOrdersResponse, error) {
	n := s.calls.Add(1)
	if md, ok := metadata.FromOutgoingContext(ctx); ok {
		if vals := md.Get(auth.MDAuthorization); len(vals) > 0 {
			if claims, err := s.svcMgr.VerifyServiceToken(vals[0]); err == nil && claims.Service == "promotion-service" {
				s.validSvcToken.Store(true)
			}
		}
	}
	if n <= s.failFirstN {
		return nil, status.Error(codes.Unavailable, "transient order error")
	}
	return &orderv1.HasBuyerOrdersResponse{HasOrders: s.hasOrders}, nil
}

func TestOrderClient_HasBuyerOrders_ServiceTokenAndRetry(t *testing.T) {
	svcMgr, err := authtest.NewServiceManager("promotion-service", "test-order-client-key", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatal(err)
	}
	stub := &stubOrderGRPC{svcMgr: svcMgr, failFirstN: 1, hasOrders: true}
	cl := orderclient.NewWithClient(stub, svcMgr, 2*time.Second)

	has, err := cl.HasBuyerOrders(context.Background(), "buyer-1", "shop-1")
	if err != nil {
		t.Fatalf("HasBuyerOrders should succeed after retry: %v", err)
	}
	if !has {
		t.Fatal("expected has_orders=true")
	}
	if stub.calls.Load() != 2 {
		t.Fatalf("expected 2 attempts (1 transient failure + 1 retry), got %d", stub.calls.Load())
	}
	if !stub.validSvcToken.Load() {
		t.Fatal("expected valid promotion-service EdDSA token on outgoing gRPC call")
	}
}
