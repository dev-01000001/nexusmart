package server

import (
	"context"
	"net"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/product/internal/store"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

// TestT17_V07_ReserveStock_OrderServiceOnly reproduces v-07 over the real gRPC
// auth interceptor + ProductService stack:
//   - End-user JWTs (buyer, rival seller, owning seller, admin, super_admin) and
//     non-order service tokens MUST be rejected with PermissionDenied without
//     mutating reserved_stock or available_stock.
//   - Only a verified order-service token may call ReserveStock, and the
//     resulting RESERVE stock_history row records ActorID == "order-service".
func TestT17_V07_ReserveStock_OrderServiceOnly(t *testing.T) {
	const svcSecret = "t17-v07-product-service-secret"
	users, err := authtest.NewManager("t17-v07-product-user-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager(users): %v", err)
	}
	svcVerifier, err := authtest.NewServiceVerifier(svcSecret)
	if err != nil {
		t.Fatalf("NewServiceVerifier: %v", err)
	}

	mem := store.NewMemoryStore()
	lis := bufconn.Listen(1 << 20)
	gs := grpc.NewServer(grpc.ChainUnaryInterceptor(auth.GRPCUnaryServerInterceptor(users, svcVerifier)))
	productv1.RegisterProductServiceServer(gs, New(mem, nil))
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(func() {
		gs.Stop()
		_ = lis.Close()
	})

	conn, err := grpc.NewClient("passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return lis.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatalf("dial bufconn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	client := productv1.NewProductServiceClient(conn)

	signUser := func(uid, role, shopID string) context.Context {
		tok, _, _, sErr := users.SignAccessToken(uid, role, shopID)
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

	adminCtx := signUser("admin-1", auth.RoleAdmin, "")
	sellerBCtx := signUser("seller-b", auth.RoleSeller, "shop-b")

	// Seed an approved SKU belonging to shop-b with stock=5.
	cat, err := client.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name:              "T17 V07 Electronics",
		CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	created, err := client.CreateProduct(sellerBCtx, &productv1.CreateProductRequest{
		ShopId:     "shop-b",
		CategoryId: cat.GetCategory().GetId(),
		Name:       "Shop B Phone",
		Skus:       []*productv1.SKUInput{{SkuCode: "SB-1", PriceVnd: 500000, Stock: 5}},
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	if _, err := client.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: created.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewProduct: %v", err)
	}
	skuID := created.GetProduct().GetSkus()[0].GetId()

	// Anonymous call -> Unauthenticated.
	if _, err := client.ReserveStock(context.Background(), &productv1.ReserveStockRequest{
		OrderId: "ord-anon",
		Items:   []*productv1.StockReservationItem{{SkuId: skuID, Quantity: 5}},
	}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous ReserveStock: got %v, want Unauthenticated", err)
	}

	// All end-user JWTs and non-order service tokens MUST be rejected with PermissionDenied.
	deniedCases := []struct {
		name string
		ctx  context.Context
	}{
		{"buyer_jwt", signUser("buyer-1", auth.RoleBuyer, "")},
		{"rival_seller_jwt", signUser("seller-a", auth.RoleSeller, "shop-a")},
		{"owning_seller_jwt", sellerBCtx},
		{"admin_jwt", adminCtx},
		{"super_admin_jwt", signUser("sa-1", auth.RoleSuperAdmin, "")},
		{"payment_service_token", signSvc("payment-service")},
		{"chat_service_token", signSvc("chat-service")},
	}
	for _, tc := range deniedCases {
		if _, err := client.ReserveStock(tc.ctx, &productv1.ReserveStockRequest{
			OrderId: "ord-attack-" + tc.name,
			Items:   []*productv1.StockReservationItem{{SkuId: skuID, Quantity: 5}},
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("ReserveStock with %s: got %v, want PermissionDenied", tc.name, err)
		}
	}

	// Verify stock was NOT locked by any rejected caller.
	batchBefore, err := client.GetSKUsBatch(context.Background(), &productv1.GetSKUsBatchRequest{SkuIds: []string{skuID}})
	if err != nil || len(batchBefore.GetSkus()) != 1 {
		t.Fatalf("GetSKUsBatch before: resp=%+v err=%v", batchBefore, err)
	}
	if got := batchBefore.GetSkus()[0]; got.GetReservedStock() != 0 || got.GetAvailableStock() != 5 {
		t.Fatalf("rejected callers mutated stock: reserved=%d available=%d, want 0/5", got.GetReservedStock(), got.GetAvailableStock())
	}

	// Verified order-service token MUST succeed and record ActorID == "order-service".
	orderSvcCtx := signSvc("order-service")
	res, err := client.ReserveStock(orderSvcCtx, &productv1.ReserveStockRequest{
		OrderId: "ord-valid-1",
		Items:   []*productv1.StockReservationItem{{SkuId: skuID, Quantity: 5}},
	})
	if err != nil {
		t.Fatalf("ReserveStock with order-service token: got %v, want nil", err)
	}
	if !res.GetReserved() || res.GetAlreadyReserved() {
		t.Fatalf("ReserveStock response = %+v, want Reserved=true AlreadyReserved=false", res)
	}

	// Idempotent replay with order-service token succeeds with AlreadyReserved=true.
	replay, err := client.ReserveStock(orderSvcCtx, &productv1.ReserveStockRequest{
		OrderId: "ord-valid-1",
		Items:   []*productv1.StockReservationItem{{SkuId: skuID, Quantity: 5}},
	})
	if err != nil || !replay.GetReserved() || !replay.GetAlreadyReserved() {
		t.Fatalf("ReserveStock replay = %+v err=%v, want Reserved=true AlreadyReserved=true", replay, err)
	}

	// Stock reflects the order-service reservation and stock_history carries ActorID="order-service".
	batchAfter, err := client.GetSKUsBatch(context.Background(), &productv1.GetSKUsBatchRequest{SkuIds: []string{skuID}})
	if err != nil || len(batchAfter.GetSkus()) != 1 {
		t.Fatalf("GetSKUsBatch after: resp=%+v err=%v", batchAfter, err)
	}
	if got := batchAfter.GetSkus()[0]; got.GetReservedStock() != 5 || got.GetAvailableStock() != 0 {
		t.Fatalf("after order-service ReserveStock: reserved=%d available=%d, want 5/0", got.GetReservedStock(), got.GetAvailableStock())
	}

	histResp, err := client.ListStockHistory(sellerBCtx, &productv1.ListStockHistoryRequest{
		ShopId: "shop-b",
		SkuId:  skuID,
	})
	if err != nil {
		t.Fatalf("ListStockHistory: %v", err)
	}
	var foundReserveActor bool
	for _, entry := range histResp.GetItems() {
		if entry.GetChangeType() == "RESERVE" && entry.GetOrderId() == "ord-valid-1" {
			if entry.GetActorId() != "order-service" {
				t.Fatalf("RESERVE stock_history actor_id = %q, want %q", entry.GetActorId(), "order-service")
			}
			foundReserveActor = true
		}
	}
	if !foundReserveActor {
		t.Fatalf("expected RESERVE stock_history row for ord-valid-1, got %+v", histResp.GetItems())
	}
}
