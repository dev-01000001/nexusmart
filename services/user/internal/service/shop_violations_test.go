package service

import (
	"context"
	"net"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

// In-memory ShopViolation storage attached per *memStore without modifying server_test.go.
var memShopViolationsRegistry sync.Map // map[*memStore]*memShopViolationBucket

type memShopViolationBucket struct {
	mu   sync.Mutex
	rows []db.ShopViolation
}

func (m *memStore) violationBucket() *memShopViolationBucket {
	v, _ := memShopViolationsRegistry.LoadOrStore(m, &memShopViolationBucket{})
	return v.(*memShopViolationBucket)
}

func (m *memStore) InsertShopViolation(_ context.Context, arg db.InsertShopViolationParams) (int64, error) {
	b := m.violationBucket()
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, existing := range b.rows {
		if existing.Kind == arg.Kind && existing.RefID == arg.RefID {
			return 0, nil
		}
	}
	b.rows = append(b.rows, db.ShopViolation(arg))
	return 1, nil
}

func (m *memStore) GetShopViolationByKindAndRef(_ context.Context, arg db.GetShopViolationByKindAndRefParams) (db.ShopViolation, error) {
	b := m.violationBucket()
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, row := range b.rows {
		if row.Kind == arg.Kind && row.RefID == arg.RefID {
			return row, nil
		}
	}
	return db.ShopViolation{}, pgx.ErrNoRows
}

func (m *memStore) ListShopViolations(_ context.Context, arg db.ListShopViolationsParams) ([]db.ShopViolation, error) {
	b := m.violationBucket()
	b.mu.Lock()
	defer b.mu.Unlock()
	filtered := make([]db.ShopViolation, 0)
	for _, row := range b.rows {
		if row.ShopID == arg.ShopID {
			filtered = append(filtered, row)
		}
	}
	sort.Slice(filtered, func(i, j int) bool {
		if !filtered[i].CreatedAt.Equal(filtered[j].CreatedAt) {
			return filtered[i].CreatedAt.After(filtered[j].CreatedAt)
		}
		return filtered[i].ID > filtered[j].ID
	})
	start := int(arg.Offset)
	if start >= len(filtered) {
		return []db.ShopViolation{}, nil
	}
	end := start + int(arg.Limit)
	if end > len(filtered) {
		end = len(filtered)
	}
	out := make([]db.ShopViolation, end-start)
	copy(out, filtered[start:end])
	return out, nil
}

func (m *memStore) CountShopViolations(_ context.Context, shopID string) (int64, error) {
	b := m.violationBucket()
	b.mu.Lock()
	defer b.mu.Unlock()
	var n int64
	for _, row := range b.rows {
		if row.ShopID == shopID {
			n++
		}
	}
	return n, nil
}

func TestB1_ShopViolations_StoreAndServer(t *testing.T) {
	srv, store, _, _, _ := newTestHarness(t)
	ctx := context.Background()

	shopA := uuid.NewString()
	shopB := uuid.NewString()
	now := time.Now().UTC()
	store.mu.Lock()
	store.shops[shopA] = db.Shop{ID: shopA, OwnerUserID: uuid.NewString(), Name: "Shop A", Slug: "shop-a", Status: ShopStatusActive, CreatedAt: now, UpdatedAt: now}
	store.shops[shopB] = db.Shop{ID: shopB, OwnerUserID: uuid.NewString(), Name: "Shop B", Slug: "shop-b", Status: ShopStatusActive, CreatedAt: now, UpdatedAt: now}
	store.mu.Unlock()

	svcCtx := func(svcName string) context.Context {
		return auth.WithClaims(ctx, &auth.Claims{
			Role:             auth.ServiceRole,
			Service:          svcName,
			RegisteredClaims: jwt.RegisteredClaims{Subject: svcName},
		})
	}
	prodSvcCtx := svcCtx("product-service")
	orderSvcCtx := svcCtx("order-service")
	otherSvcCtx := svcCtx("shipping-service")
	adminCtx := ctxWithUser(uuid.NewString(), RoleAdmin, "")
	moderatorCtx := ctxWithUser(uuid.NewString(), RoleModerator, "")
	sellerACtx := ctxWithUser(uuid.NewString(), RoleSeller, shopA)
	sellerBCtx := ctxWithUser(uuid.NewString(), RoleSeller, shopB)
	buyerCtx := ctxWithUser(uuid.NewString(), RoleBuyer, "")

	// 1. Auth & validation checks on RecordShopViolation.
	if _, err := srv.RecordShopViolation(ctx, &userv1.RecordShopViolationRequest{ShopId: shopA, Kind: ShopViolationKindProhibitedCategoryProduct, RefType: "product", RefId: "p-1"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous RecordShopViolation: want Unauthenticated, got %v", err)
	}
	if _, err := srv.RecordShopViolation(adminCtx, &userv1.RecordShopViolationRequest{ShopId: shopA, Kind: ShopViolationKindProhibitedCategoryProduct, RefType: "product", RefId: "p-1"}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("end-user admin RecordShopViolation: want PermissionDenied, got %v", err)
	}
	if _, err := srv.RecordShopViolation(otherSvcCtx, &userv1.RecordShopViolationRequest{ShopId: shopA, Kind: ShopViolationKindProhibitedCategoryProduct, RefType: "product", RefId: "p-1"}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("non-allowlisted service RecordShopViolation: want PermissionDenied, got %v", err)
	}
	if _, err := srv.RecordShopViolation(prodSvcCtx, &userv1.RecordShopViolationRequest{ShopId: shopA, Kind: "UNKNOWN_KIND", RefType: "product", RefId: "p-1"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("invalid kind: want InvalidArgument, got %v", err)
	}
	if _, err := srv.RecordShopViolation(prodSvcCtx, &userv1.RecordShopViolationRequest{ShopId: shopA, Kind: ShopViolationKindProhibitedCategoryProduct, RefType: "order", RefId: "p-1"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("mismatched ref_type: want InvalidArgument, got %v", err)
	}
	if _, err := srv.RecordShopViolation(prodSvcCtx, &userv1.RecordShopViolationRequest{ShopId: uuid.NewString(), Kind: ShopViolationKindProhibitedCategoryProduct, RefType: "product", RefId: "p-1"}); status.Code(err) != codes.NotFound {
		t.Fatalf("missing shop: want NotFound, got %v", err)
	}

	// 2. Record first violation + idempotent replay.
	r1, err := srv.RecordShopViolation(prodSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopA,
		Kind:    ShopViolationKindProhibitedCategoryProduct,
		RefType: "product",
		RefId:   "prod-100",
		Note:    "Danh mục hàng cấm",
	})
	if err != nil {
		t.Fatalf("first RecordShopViolation: %v", err)
	}
	if r1.GetAlreadyExisted() || r1.GetViolation().GetId() == "" || r1.GetViolation().GetCreatedByService() != "product-service" {
		t.Fatalf("unexpected first response: %+v", r1)
	}

	r1Replay, err := srv.RecordShopViolation(prodSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopA,
		Kind:    ShopViolationKindProhibitedCategoryProduct,
		RefType: "product",
		RefId:   "prod-100",
		Note:    "Different note ignored on replay",
	})
	if err != nil {
		t.Fatalf("replay RecordShopViolation: %v", err)
	}
	if !r1Replay.GetAlreadyExisted() || r1Replay.GetViolation().GetId() != r1.GetViolation().GetId() {
		t.Fatalf("replay should be no-op returning original row: first=%+v replay=%+v", r1, r1Replay)
	}

	// 3. Record second violation (order timeout) for shopA and one for shopB.
	r2, err := srv.RecordShopViolation(orderSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopA,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "ord-200",
		Note:    "Quá hạn xác nhận 48 giờ",
	})
	if err != nil || r2.GetAlreadyExisted() || r2.GetViolation().GetCreatedByService() != "order-service" {
		t.Fatalf("second RecordShopViolation: resp=%+v err=%v", r2, err)
	}
	if _, err := srv.RecordShopViolation(orderSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopB,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "ord-201",
		Note:    "Shop B timeout",
	}); err != nil {
		t.Fatalf("shopB RecordShopViolation: %v", err)
	}

	// 4. ListShopViolations RBAC + pagination + object isolation.
	if _, err := srv.ListShopViolations(ctx, &userv1.ListShopViolationsRequest{ShopId: shopA}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous ListShopViolations: want Unauthenticated, got %v", err)
	}
	if _, err := srv.ListShopViolations(buyerCtx, &userv1.ListShopViolationsRequest{ShopId: shopA}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("buyer ListShopViolations: want PermissionDenied, got %v", err)
	}
	if _, err := srv.ListShopViolations(prodSvcCtx, &userv1.ListShopViolationsRequest{ShopId: shopA}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token ListShopViolations: want PermissionDenied, got %v", err)
	}
	if _, err := srv.ListShopViolations(sellerACtx, &userv1.ListShopViolationsRequest{ShopId: shopB}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("cross-shop seller ListShopViolations: want PermissionDenied, got %v", err)
	}
	if _, err := srv.ListShopViolations(adminCtx, &userv1.ListShopViolationsRequest{ShopId: uuid.NewString()}); status.Code(err) != codes.NotFound {
		t.Fatalf("admin ListShopViolations missing shop: want NotFound, got %v", err)
	}

	// Staff with shops.read (moderator) sees shopA paginated.
	modPage1, err := srv.ListShopViolations(moderatorCtx, &userv1.ListShopViolationsRequest{ShopId: shopA, Page: 1, PageSize: 1})
	if err != nil {
		t.Fatalf("moderator ListShopViolations page 1: %v", err)
	}
	if modPage1.GetTotal() != 2 || len(modPage1.GetViolations()) != 1 {
		t.Fatalf("want total=2 len=1, got total=%d len=%d", modPage1.GetTotal(), len(modPage1.GetViolations()))
	}

	// Seller A with omitted shop_id gets strictly shop A's violations (not shop B).
	sellerAResp, err := srv.ListShopViolations(sellerACtx, &userv1.ListShopViolationsRequest{Page: 1, PageSize: 20})
	if err != nil {
		t.Fatalf("sellerA ListShopViolations: %v", err)
	}
	if sellerAResp.GetTotal() != 2 || len(sellerAResp.GetViolations()) != 2 {
		t.Fatalf("sellerA want 2 violations, got total=%d len=%d", sellerAResp.GetTotal(), len(sellerAResp.GetViolations()))
	}
	for _, v := range sellerAResp.GetViolations() {
		if v.GetShopId() != shopA {
			t.Fatalf("sellerA leaked violation from shop %s", v.GetShopId())
		}
	}

	// Seller B only sees shop B's 1 violation.
	sellerBResp, err := srv.ListShopViolations(sellerBCtx, &userv1.ListShopViolationsRequest{Page: 1, PageSize: 20})
	if err != nil || sellerBResp.GetTotal() != 1 || len(sellerBResp.GetViolations()) != 1 || sellerBResp.GetViolations()[0].GetRefId() != "ord-201" {
		t.Fatalf("sellerB ListShopViolations: resp=%+v err=%v", sellerBResp, err)
	}
	// ORDER_SHIP_TIMEOUT passes the shop_violations_kind_check constraint (migration 0022).
	if _, err := srv.RecordShopViolation(orderSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId: shopB, Kind: ShopViolationKindOrderShipTimeout, RefType: "order", RefId: "ord-201",
	}); err != nil {
		t.Fatalf("shopB ORDER_SHIP_TIMEOUT: %v", err)
	}

}

func TestB1_ShopViolations_GRPCInterceptorTrust(t *testing.T) {
	srv, store, _, _, userAuthMgr := newTestHarness(t)
	shopID := uuid.NewString()
	now := time.Now().UTC()
	store.mu.Lock()
	store.shops[shopID] = db.Shop{ID: shopID, OwnerUserID: uuid.NewString(), Name: "Interceptor Shop", Slug: "interceptor-shop", Status: ShopStatusActive, CreatedAt: now, UpdatedAt: now}
	store.mu.Unlock()

	svcVerifier, err := authtest.NewServiceVerifier("b1-violation-svc-secret")
	if err != nil {
		t.Fatalf("NewServiceVerifier: %v", err)
	}
	prodSigner, err := authtest.NewServiceManager("product-service", "b1-violation-svc-secret", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager(product-service): %v", err)
	}
	orderSigner, err := authtest.NewServiceManager("order-service", "b1-violation-svc-secret", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager(order-service): %v", err)
	}
	chatSigner, err := authtest.NewServiceManager("chat-service", "b1-violation-svc-secret", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager(chat-service): %v", err)
	}

	lis := bufconn.Listen(1 << 20)
	grpcSrv := grpc.NewServer(grpc.UnaryInterceptor(auth.GRPCUnaryServerInterceptor(userAuthMgr, svcVerifier)))
	userv1.RegisterUserServiceServer(grpcSrv, srv)
	go func() { _ = grpcSrv.Serve(lis) }()
	t.Cleanup(func() {
		grpcSrv.Stop()
		_ = lis.Close()
	})

	conn, err := grpc.NewClient("passthrough:///bufnet",
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("grpc.NewClient: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	client := userv1.NewUserServiceClient(conn)

	prodTok, _ := prodSigner.SignServiceToken("product-service")
	orderTok, _ := orderSigner.SignServiceToken("order-service")
	chatTok, _ := chatSigner.SignServiceToken("chat-service")

	// Allowlisted product-service succeeds.
	ctx := auth.InjectOutgoingGRPC(context.Background(), prodTok)
	if resp, err := client.RecordShopViolation(ctx, &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindProhibitedCategoryProduct,
		RefType: "product",
		RefId:   "bufconn-prod-1",
	}); err != nil || resp.GetAlreadyExisted() {
		t.Fatalf("product-service RecordShopViolation: resp=%+v err=%v", resp, err)
	}

	// Allowlisted order-service succeeds.
	ctx = auth.InjectOutgoingGRPC(context.Background(), orderTok)
	if resp, err := client.RecordShopViolation(ctx, &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "bufconn-ord-1",
	}); err != nil || resp.GetAlreadyExisted() {
		t.Fatalf("order-service RecordShopViolation: resp=%+v err=%v", resp, err)
	}

	// Non-allowlisted chat-service rejected at interceptor with PermissionDenied.
	ctx = auth.InjectOutgoingGRPC(context.Background(), chatTok)
	if _, err := client.RecordShopViolation(ctx, &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "bufconn-ord-2",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("chat-service RecordShopViolation: want PermissionDenied, got %v", err)
	}

	// Service token rejected on ListShopViolations (user-only RPC).
	ctx = auth.InjectOutgoingGRPC(context.Background(), prodTok)
	if _, err := client.ListShopViolations(ctx, &userv1.ListShopViolationsRequest{ShopId: shopID}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token ListShopViolations: want PermissionDenied, got %v", err)
	}
}

func TestB1_ShopViolations_Postgres(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_USER_DB_URL")) == "" {
		t.Skip("set TEST_USER_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}

	box := newTestBankAccountBox(t)
	srv, _, _ := newPGServerWithLog(t, pool, box, nil)

	ownerID := insertPGUserWithRole(ctx, t, pool, "PG Shop Owner", "pg-viol-owner@example.com", RoleSeller)
	shopID := uuid.NewString()
	if _, err := pool.Exec(ctx, `
		INSERT INTO shops (id, owner_user_id, name, slug, status)
		VALUES ($1, $2, 'PG Violation Shop', 'pg-violation-shop', 'ACTIVE')
	`, shopID, ownerID); err != nil {
		t.Fatalf("insert shop: %v", err)
	}

	prodSvcCtx := auth.WithClaims(ctx, &auth.Claims{
		Role:             auth.ServiceRole,
		Service:          "product-service",
		RegisteredClaims: jwt.RegisteredClaims{Subject: "product-service"},
	})
	orderSvcCtx := auth.WithClaims(ctx, &auth.Claims{
		Role:             auth.ServiceRole,
		Service:          "order-service",
		RegisteredClaims: jwt.RegisteredClaims{Subject: "order-service"},
	})

	first, err := srv.RecordShopViolation(prodSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindProhibitedCategoryProduct,
		RefType: "product",
		RefId:   "pg-prod-1",
		Note:    "Danh mục hàng cấm",
	})
	if err != nil || first.GetAlreadyExisted() {
		t.Fatalf("PG first RecordShopViolation: resp=%+v err=%v", first, err)
	}

	// Duplicate (kind, ref_id) hits UNIQUE constraint -> ON CONFLICT DO NOTHING -> already_existed=true.
	dup, err := srv.RecordShopViolation(prodSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindProhibitedCategoryProduct,
		RefType: "product",
		RefId:   "pg-prod-1",
		Note:    "Duplicate call",
	})
	if err != nil || !dup.GetAlreadyExisted() || dup.GetViolation().GetId() != first.GetViolation().GetId() {
		t.Fatalf("PG duplicate RecordShopViolation: first=%+v dup=%+v err=%v", first, dup, err)
	}

	if _, err := srv.RecordShopViolation(orderSvcCtx, &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "pg-ord-1",
		Note:    "Quá hạn xác nhận 48 giờ",
	}); err != nil {
		t.Fatalf("PG second RecordShopViolation: %v", err)
	}

	// DB CHECK constraint rejects invalid kind directly at SQL level.
	if _, err := pool.Exec(ctx, `
		INSERT INTO shop_violations (id, shop_id, kind, ref_type, ref_id, note, created_by_service)
		VALUES ($1, $2, 'INVALID_KIND', 'product', 'pg-bad', '', 'product-service')
	`, uuid.NewString(), shopID); err == nil {
		t.Fatal("expected CHECK constraint failure for invalid kind")
	}

	sellerCtx := ctxWithUser(ownerID, RoleSeller, shopID)
	listResp, err := srv.ListShopViolations(sellerCtx, &userv1.ListShopViolationsRequest{Page: 1, PageSize: 10})
	if err != nil || listResp.GetTotal() != 2 || len(listResp.GetViolations()) != 2 {
		t.Fatalf("PG ListShopViolations: resp=%+v err=%v", listResp, err)
	}
}
