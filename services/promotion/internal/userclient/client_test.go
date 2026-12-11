package userclient_test

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/promotion/internal/userclient"
)

type stubUserGRPC struct {
	userv1.UserServiceClient
	svcMgr        *auth.Manager
	calls         atomic.Int32
	failFirstN    int32
	validSvcToken atomic.Bool
	lastReq       *userv1.RecordShopViolationRequest
}

func (s *stubUserGRPC) RecordShopViolation(ctx context.Context, req *userv1.RecordShopViolationRequest, _ ...grpc.CallOption) (*userv1.RecordShopViolationResponse, error) {
	n := s.calls.Add(1)
	s.lastReq = req
	if md, ok := metadata.FromOutgoingContext(ctx); ok {
		if vals := md.Get(auth.MDAuthorization); len(vals) > 0 {
			if claims, err := s.svcMgr.VerifyServiceToken(vals[0]); err == nil && claims.Service == "promotion-service" {
				s.validSvcToken.Store(true)
			}
		}
	}
	if n <= s.failFirstN {
		return nil, status.Error(codes.Unavailable, "transient user error")
	}
	return &userv1.RecordShopViolationResponse{}, nil
}

func TestUserClient_RecordShopViolation_ServiceTokenAndRetry(t *testing.T) {
	svcMgr, err := authtest.NewServiceManager("promotion-service", "test-user-client-key", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatal(err)
	}
	stub := &stubUserGRPC{svcMgr: svcMgr, failFirstN: 1}
	cl := userclient.NewWithClient(stub, svcMgr, 2*time.Second)

	err = cl.RecordShopViolation(context.Background(), "shop-1", "PRICE_INFLATION", "shop_discount_program", "prog-1", "inflated")
	if err != nil {
		t.Fatalf("RecordShopViolation should succeed after retry: %v", err)
	}
	if stub.calls.Load() != 2 {
		t.Fatalf("expected 2 attempts, got %d", stub.calls.Load())
	}
	if !stub.validSvcToken.Load() {
		t.Fatal("expected valid promotion-service EdDSA token")
	}
	if stub.lastReq == nil || stub.lastReq.Kind != "PRICE_INFLATION" || stub.lastReq.RefType != "shop_discount_program" {
		t.Fatalf("unexpected request: %+v", stub.lastReq)
	}
}
