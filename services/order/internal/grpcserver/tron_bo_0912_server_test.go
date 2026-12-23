package grpcserver

import (
	"context"
	"io"
	"net"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/clients"
	"github.com/nexusmart/core/services/order/internal/config"
	"github.com/nexusmart/core/services/order/internal/service"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

func TestTronBo_Server_NewRPCsWiredOverBufconn(t *testing.T) {
	st := store.NewMemoryStore()
	cfg := config.Config{
		ServiceName:               "order",
		CODMaxRejectedCount:       3,
		FlashPaymentExpiryMinutes: 5,
		RewardCoinsBPS:            100,
		GRPCCallTimeout:           5 * time.Second,
	}
	log := logger.New("order-grpc-tronbo-test", logger.WithWriter(io.Discard))
	svc := service.NewOrderService(cfg, st, &clients.Bundle{}, log)

	userMgr, err := authtest.NewManager("grpc-tronbo-user-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager user: %v", err)
	}
	promoSvcMgr, err := authtest.NewServiceManager("promotion-service", "grpc-tronbo-promo-secret", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager promo: %v", err)
	}

	lis := bufconn.Listen(1 << 20)
	gs := grpc.NewServer(grpc.ChainUnaryInterceptor(auth.GRPCUnaryServerInterceptor(userMgr, promoSvcMgr)))
	orderv1.RegisterOrderServiceServer(gs, New(svc))
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)

	conn, err := grpc.NewClient(
		"passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return lis.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("dial bufconn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	client := orderv1.NewOrderServiceClient(conn)

	adminTok, _, _, err := userMgr.SignAccessToken("admin-1", "admin", "")
	if err != nil {
		t.Fatalf("sign admin token: %v", err)
	}
	promoTok, err := promoSvcMgr.SignServiceToken("promotion-service")
	if err != nil {
		t.Fatalf("sign promo service token: %v", err)
	}
	adminCtx := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", "Bearer "+adminTok))
	promoCtx := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", "Bearer "+promoTok))

	// 1. HasBuyerOrders wired: accepts promotion-service token, rejects admin end-user JWT.
	hasResp, err := client.HasBuyerOrders(promoCtx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1", ShopId: "shop-1"})
	if err != nil {
		t.Fatalf("HasBuyerOrders(promotion-service) = %v, want nil", err)
	}
	if hasResp.GetHasOrders() {
		t.Fatalf("HasBuyerOrders(empty store) = true, want false")
	}
	if _, err := client.HasBuyerOrders(adminCtx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1"}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("HasBuyerOrders(admin JWT) = %v, want PermissionDenied", err)
	}

	// 2. GetFlashSaleOrderStats wired: accepts admin (flash_sales.read), rejects service token.
	fsResp, err := client.GetFlashSaleOrderStats(adminCtx, &orderv1.GetFlashSaleOrderStatsRequest{
		FlashSaleId:      "fs-1",
		FlashSaleItemIds: []string{"fsi-1"},
	})
	if err != nil {
		t.Fatalf("GetFlashSaleOrderStats(admin) = %v, want nil", err)
	}
	if fsResp.GetFlashSaleId() != "fs-1" || fsResp.GetOrdersCount() != 0 {
		t.Fatalf("unexpected GetFlashSaleOrderStats response: %+v", fsResp)
	}
	if _, err := client.GetFlashSaleOrderStats(promoCtx, &orderv1.GetFlashSaleOrderStatsRequest{FlashSaleId: "fs-1"}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("GetFlashSaleOrderStats(service token) = %v, want PermissionDenied", err)
	}

	// 3. VAT rate wired: an admin sets it, an anonymous checkout reads it, service tokens cannot set it.
	if _, err := client.SetVatRate(adminCtx, &orderv1.SetVatRateRequest{VatBps: 800}); err != nil {
		t.Fatalf("SetVatRate(admin) = %v, want nil", err)
	}
	if cfg, err := client.GetVatConfig(context.Background(), &orderv1.GetVatConfigRequest{}); err != nil || cfg.GetCurrentVatBps() != 800 {
		t.Fatalf("GetVatConfig(anonymous) = %d bps, %v, want 800", cfg.GetCurrentVatBps(), err)
	}
	if _, err := client.SetVatRate(promoCtx, &orderv1.SetVatRateRequest{VatBps: 900}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("SetVatRate(service token) = %v, want PermissionDenied", err)
	}
}
