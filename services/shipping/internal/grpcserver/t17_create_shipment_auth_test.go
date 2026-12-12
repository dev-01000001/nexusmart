package grpcserver

import (
	"context"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/service"
	"github.com/nexusmart/core/services/shipping/internal/store"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

// TestT17_V16_CreateShipment_OrderServiceOnly reproduces v-16 over the real gRPC
// auth interceptor + ShippingService stack:
//  1. A rival seller (shop-a) MUST NOT read or replay shop-b's active forward shipment
//     or queued shipment_create_job via CreateShipment(shop_id=shop-a, order_id=orderB1).
//  2. All end-user JWTs (rival seller, owning seller, ops, admin, super_admin, buyer,
//     cskh, moderator, accountant) and non-order service tokens MUST be rejected with
//     PermissionDenied and MUST NOT squat an unshipped order's (order_id, FORWARD) slot.
//  3. Only a verified order-service token may call CreateShipment.
func TestT17_V16_CreateShipment_OrderServiceOnly(t *testing.T) {
	const svcSecret = "t17-v16-shipping-service-secret"
	repo := newStubRepo()
	agg := carrier.NewAggregator(
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		carrier.NewMockExpressAdapter(),
	)
	svc := service.NewShippingService(repo, agg, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	srv := New(svc)

	userMgr, err := authtest.NewManager("t17-v16-shipping-user-secret", auth.DefaultAccessTTL)
	if err != nil {
		t.Fatalf("NewManager(user): %v", err)
	}
	svcMgr, err := authtest.NewServiceVerifier(svcSecret)
	if err != nil {
		t.Fatalf("NewServiceVerifier: %v", err)
	}

	lis := bufconn.Listen(1 << 20)
	gs := grpc.NewServer(grpc.UnaryInterceptor(auth.GRPCUnaryServerInterceptor(userMgr, svcMgr)))
	shippingv1.RegisterShippingServiceServer(gs, srv)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(func() {
		gs.Stop()
		_ = lis.Close()
	})

	conn, err := grpc.NewClient(
		"passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) {
			return lis.DialContext(ctx)
		}),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("grpc.NewClient: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	client := shippingv1.NewShippingServiceClient(conn)

	signUser := func(uid, role, shopID string) context.Context {
		tok, _, _, sErr := userMgr.SignAccessToken(uid, role, shopID)
		if sErr != nil {
			t.Fatalf("SignAccessToken(%s): %v", role, sErr)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		t.Cleanup(cancel)
		return auth.InjectOutgoingGRPC(ctx, tok)
	}
	signSvc := func(name string) context.Context {
		tok, sErr := authtest.SignServiceToken(svcSecret, name, auth.ServiceTokenTTL)
		if sErr != nil {
			t.Fatalf("SignServiceToken(%s): %v", name, sErr)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		t.Cleanup(cancel)
		return auth.InjectOutgoingGRPC(ctx, tok)
	}

	orderSvcCtx := signSvc("order-service")

	// 1. Seed shop-b's active forward shipment and queued job via order-service token.
	shB, err := client.CreateShipment(orderSvcCtx, &shippingv1.CreateShipmentRequest{
		OrderId:     "ord-shop-b-1",
		ShopId:      "shop-b",
		BuyerId:     "buyer-b-1",
		CarrierCode: carrier.CodeMockExpress,
		ServiceCode: "STANDARD",
		WeightGrams: 500,
	})
	if err != nil || shB.GetShipment() == nil || shB.GetShipment().GetTrackingCode() == "" {
		t.Fatalf("seed shop-b shipment via order-service: resp=%+v err=%v", shB, err)
	}
	jobB, err := client.CreateShipment(orderSvcCtx, &shippingv1.CreateShipmentRequest{
		OrderId:     "ord-shop-b-queued",
		ShopId:      "shop-b",
		BuyerId:     "buyer-b-1",
		CarrierCode: carrier.CodeMockExpress,
		ServiceCode: "STANDARD",
		WeightGrams: 500,
		EnqueueOnly: true,
	})
	if err != nil || !jobB.GetQueued() || jobB.GetJobId() == "" {
		t.Fatalf("seed shop-b queued job via order-service: resp=%+v err=%v", jobB, err)
	}

	// Rival seller (shop-a) MUST NOT disclose shop-b's shipment or queued job.
	sellerACtx := signUser("seller-a", auth.RoleSeller, "shop-a")
	if resp, err := client.CreateShipment(sellerACtx, &shippingv1.CreateShipmentRequest{
		OrderId:     "ord-shop-b-1",
		ShopId:      "shop-a",
		BuyerId:     "attacker",
		CarrierCode: carrier.CodeMockExpress,
		WeightGrams: 500,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("rival seller CreateShipment on existing shop-b order: got resp=%+v err=%v, want PermissionDenied", resp, err)
	}
	if resp, err := client.CreateShipment(sellerACtx, &shippingv1.CreateShipmentRequest{
		OrderId:     "ord-shop-b-queued",
		ShopId:      "shop-a",
		BuyerId:     "attacker",
		CarrierCode: carrier.CodeMockExpress,
		WeightGrams: 500,
		EnqueueOnly: true,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("rival seller CreateShipment on shop-b queued job: got resp=%+v err=%v, want PermissionDenied", resp, err)
	}

	// 2. Anonymous -> Unauthenticated; ALL end-user JWTs and non-order service tokens -> PermissionDenied
	//    and MUST NOT squat unshipped ord-shop-b-2's slot.
	if _, err := client.CreateShipment(context.Background(), &shippingv1.CreateShipmentRequest{
		OrderId:     "ord-shop-b-2",
		ShopId:      "shop-b",
		CarrierCode: carrier.CodeMockExpress,
		WeightGrams: 500,
	}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous CreateShipment: got %v, want Unauthenticated", err)
	}

	deniedCases := []struct {
		name   string
		ctx    context.Context
		shopID string
	}{
		{"rival_seller_jwt", sellerACtx, "shop-a"},
		{"owning_seller_jwt", signUser("seller-b", auth.RoleSeller, "shop-b"), "shop-b"},
		{"ops_jwt", signUser("ops-1", auth.RoleOps, ""), "shop-b"},
		{"admin_jwt", signUser("admin-1", auth.RoleAdmin, ""), "shop-b"},
		{"super_admin_jwt", signUser("sa-1", auth.RoleSuperAdmin, ""), "shop-b"},
		{"buyer_jwt", signUser("buyer-1", auth.RoleBuyer, ""), "shop-b"},
		{"cskh_jwt", signUser("cskh-1", auth.RoleCSKH, ""), "shop-b"},
		{"moderator_jwt", signUser("mod-1", auth.RoleModerator, ""), "shop-b"},
		{"accountant_jwt", signUser("acc-1", auth.RoleAccountant, ""), "shop-b"},
		{"product_service_token", signSvc("product-service"), "shop-b"},
		{"payment_service_token", signSvc("payment-service"), "shop-b"},
	}
	for _, tc := range deniedCases {
		if resp, err := client.CreateShipment(tc.ctx, &shippingv1.CreateShipmentRequest{
			OrderId:     "ord-shop-b-2",
			ShopId:      tc.shopID,
			BuyerId:     "buyer-b-2",
			CarrierCode: carrier.CodeMockExpress,
			WeightGrams: 500,
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("CreateShipment with %s: got resp=%+v err=%v, want PermissionDenied", tc.name, resp, err)
		}
	}

	// Confirm ord-shop-b-2 was NOT squatted in shipments or shipment_create_jobs.
	if existing, err := repo.GetActiveShipmentByOrderID(context.Background(), "ord-shop-b-2", store.DirectionForward); err == nil && existing != nil {
		t.Fatalf("ord-shop-b-2 shipment slot was squatted by denied caller: %+v", existing)
	}
	if job, err := repo.GetActiveShipmentCreateJob(context.Background(), "ord-shop-b-2", store.DirectionForward); err == nil && job != nil {
		t.Fatalf("ord-shop-b-2 job slot was squatted by denied caller: %+v", job)
	}

	// 3. Verified order-service token creates shipment cleanly for ord-shop-b-2.
	okResp, err := client.CreateShipment(orderSvcCtx, &shippingv1.CreateShipmentRequest{
		OrderId:     "ord-shop-b-2",
		ShopId:      "shop-b",
		BuyerId:     "buyer-b-2",
		CarrierCode: carrier.CodeMockExpress,
		ServiceCode: "STANDARD",
		WeightGrams: 600,
	})
	if err != nil || okResp.GetShipment() == nil || okResp.GetShipment().GetShopId() != "shop-b" {
		t.Fatalf("order-service CreateShipment(ord-shop-b-2): resp=%+v err=%v", okResp, err)
	}
}
