package server

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/product/internal/store"
	"github.com/nexusmart/core/services/product/migrations"
)

func TestA06_GetPlatformProductStats_RBACAndDateRangeValidation(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	srv.SetClock(func() time.Time {
		return time.Date(2026, 6, 15, 5, 0, 0, 0, time.UTC) // 2026-06-15 12:00+07
	})

	// Unauthenticated -> Unauthenticated.
	if _, err := srv.GetPlatformProductStats(context.Background(), &productv1.GetPlatformProductStatsRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauthenticated: want Unauthenticated, got %v", err)
	}

	// Non-entitled roles and service tokens -> PermissionDenied.
	denied := []struct {
		name string
		ctx  context.Context
	}{
		{"buyer", ctxWithRole("buyer-a06", auth.RoleBuyer, "")},
		{"seller", ctxWithRole("seller-a06", auth.RoleSeller, "shop-a06")},
		{"moderator", ctxWithRole("mod-a06", auth.RoleModerator, "")},
		{"cskh", ctxWithRole("cskh-a06", auth.RoleCSKH, "")},
		{"service_token", auth.WithClaims(context.Background(), &auth.Claims{Role: auth.ServiceRole, Service: "order-service"})},
	}
	for _, tc := range denied {
		if _, err := srv.GetPlatformProductStats(tc.ctx, &productv1.GetPlatformProductStatsRequest{}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s: want PermissionDenied, got %v", tc.name, err)
		}
	}

	// Entitled roles (super_admin, admin, accountant, ops) succeed.
	for _, role := range []string{auth.RoleSuperAdmin, auth.RoleAdmin, auth.RoleAccountant, auth.RoleOps} {
		ctx := ctxWithRole("staff-"+role, role, "")
		if _, err := srv.GetPlatformProductStats(ctx, &productv1.GetPlatformProductStatsRequest{}); err != nil {
			t.Fatalf("role %s should have reports.read: %v", role, err)
		}
	}

	adminCtx := ctxWithRole("admin-a06", auth.RoleAdmin, "")
	// Bad date format / reversed range / span > 1825 days -> InvalidArgument.
	badReqs := []*productv1.GetPlatformProductStatsRequest{
		{FromDate: "2026/06/01", ToDate: "2026-06-15"},
		{FromDate: "2026-06-01", ToDate: "15-06-2026"},
		{FromDate: "2026-06-20", ToDate: "2026-06-15"},
		{FromDate: "2021-06-15", ToDate: "2026-06-15"}, // 1827 days > 1825
	}
	for i, req := range badReqs {
		if _, err := srv.GetPlatformProductStats(adminCtx, req); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("badReq[%d] %+v: want InvalidArgument, got %v", i, req, err)
		}
	}

	// Exact 1825-day span (inclusive) is accepted.
	if _, err := srv.GetPlatformProductStats(adminCtx, &productv1.GetPlatformProductStatsRequest{
		FromDate: "2021-06-17",
		ToDate:   "2026-06-15", // 1825 days inclusive
	}); err != nil {
		t.Fatalf("1825-day span should succeed, got %v", err)
	}
}

func TestA06_GetPlatformProductStats_CountsAndVNTimezoneBoundaries(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	ctx := context.Background()
	adminCtx := ctxWithRole("admin-a06-cnt", auth.RoleAdmin, "")
	seller1Ctx := ctxWithRole("seller-a06-1", auth.RoleSeller, "shop-a06-1")
	seller2Ctx := ctxWithRole("seller-a06-2", auth.RoleSeller, "shop-a06-2")

	// Fixed clock helpers around Vietnam date 2026-06-10:
	// 2026-06-10 00:00:00+07:00 == 2026-06-09 17:00:00Z
	// 2026-06-10 23:59:59+07:00 == 2026-06-10 16:59:59Z
	curTime := time.Date(2026, 6, 9, 16, 59, 59, 0, time.UTC) // 2026-06-09 23:59:59+07 (before range)
	srv.SetClock(func() time.Time { return curTime })

	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Cat A06", Slug: "cat-a06", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	makeProd := func(sCtx context.Context, name, sku string, stock int32) string {
		t.Helper()
		resp, createErr := srv.CreateProduct(sCtx, &productv1.CreateProductRequest{
			CategoryId: catID,
			Name:       name,
			Skus:       []*productv1.SKUInput{{SkuCode: sku, Name: "M", PriceVnd: 100000, Stock: stock}},
		})
		if createErr != nil {
			t.Fatalf("CreateProduct %s: %v", name, createErr)
		}
		return resp.GetProduct().GetId()
	}

	// 1. Created 1s BEFORE 2026-06-10 VN midnight -> APPROVED (active=1, total=1, in_range=0).
	pBefore := makeProd(seller1Ctx, "SP Before VN Midnight", "A06-1", 10)
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pBefore, Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("approve pBefore: %v", err)
	}

	// 2. Created AT exact 2026-06-10 00:00:00+07 (17:00:00Z) -> APPROVED (active=2, total=2, in_range=1).
	curTime = time.Date(2026, 6, 9, 17, 0, 0, 0, time.UTC)
	pInApproved := makeProd(seller1Ctx, "SP In Range Approved", "A06-2", 5)
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pInApproved, Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("approve pInApproved: %v", err)
	}

	// 3. Created in range -> stays PENDING (pending=1, total=3, in_range=2).
	curTime = time.Date(2026, 6, 10, 5, 0, 0, 0, time.UTC)
	_ = makeProd(seller1Ctx, "SP Pending", "A06-3", 5)

	// 4. Created in range -> REJECTED (total=4, in_range=3, not active, not pending).
	pRejected := makeProd(seller1Ctx, "SP Rejected", "A06-4", 5)
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pRejected, Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_REJECT, Reason: "test",
	}); err != nil {
		t.Fatalf("reject pRejected: %v", err)
	}

	// 5. Created in range -> APPROVED then HIDDEN (total=5, in_range=4, not active).
	pHidden := makeProd(seller1Ctx, "SP Hidden", "A06-5", 5)
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pHidden, Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("approve pHidden: %v", err)
	}
	if _, err := srv.UpdateProduct(seller1Ctx, &productv1.UpdateProductRequest{
		Id: pHidden, Status: productv1.ProductStatus_PRODUCT_STATUS_HIDDEN,
	}); err != nil {
		t.Fatalf("hide pHidden: %v", err)
	}

	// 6. Created in range in shop-a06-2 -> APPROVED, then shop-a06-2 suspended (total=6, in_range=5, NOT counted in active_products).
	pSusp := makeProd(seller2Ctx, "SP Suspended Shop", "A06-6", 5)
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pSusp, Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("approve pSusp: %v", err)
	}
	if err := st.SetProductsShopSuspendedByShop(ctx, "shop-a06-2", true); err != nil {
		t.Fatalf("SetProductsShopSuspendedByShop: %v", err)
	}

	// 7. Created in range then soft-deleted -> excluded from ALL counts.
	pDel := makeProd(seller1Ctx, "SP Deleted", "A06-7", 5)
	if _, err := srv.DeleteProduct(seller1Ctx, &productv1.DeleteProductRequest{Id: pDel}); err != nil {
		t.Fatalf("DeleteProduct: %v", err)
	}

	// 8. Created AT exact 2026-06-11 00:00:00+07 (2026-06-10 17:00:00Z, exclusive end) -> PENDING (pending=2, total=7, NOT in 2026-06-10 range).
	curTime = time.Date(2026, 6, 10, 17, 0, 0, 0, time.UTC)
	_ = makeProd(seller1Ctx, "SP After VN End", "A06-8", 5)

	resp, err := srv.GetPlatformProductStats(adminCtx, &productv1.GetPlatformProductStatsRequest{
		FromDate: "2026-06-10",
		ToDate:   "2026-06-10",
	})
	if err != nil {
		t.Fatalf("GetPlatformProductStats: %v", err)
	}
	if resp.GetActiveProducts() != 2 ||
		resp.GetNewProductsInRange() != 5 ||
		resp.GetPendingModeration() != 2 ||
		resp.GetTotalProducts() != 7 {
		t.Fatalf("stats mismatch: got active=%d new=%d pending=%d total=%d; want 2, 5, 2, 7",
			resp.GetActiveProducts(), resp.GetNewProductsInRange(), resp.GetPendingModeration(), resp.GetTotalProducts())
	}
}

func TestPG_A06_GetPlatformProductStats(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_PRODUCT_DB_URL"))
	if dsn == "" {
		t.Skip("set TEST_PRODUCT_DB_URL to run real Postgres A06 test")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatalf("migrations.Apply: %v", err)
	}

	pgStore := store.NewPgStore(pool)
	srv := New(pgStore, nil)
	adminCtx := ctxWithRole("pg-admin-a06-"+uuid.NewString()[:8], auth.RoleAdmin, "")

	before, err := srv.GetPlatformProductStats(adminCtx, &productv1.GetPlatformProductStatsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformProductStats before: %v", err)
	}

	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:8]
	sellerCtx := ctxWithRole("pg-seller-a06-"+suffix, auth.RoleSeller, "pg-shop-a06-"+suffix)
	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "PG A06 Cat " + suffix, Slug: "pg-a06-cat-" + suffix, CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	pResp, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: catResp.GetCategory().GetId(),
		Name:       "PG A06 Product " + suffix,
		Skus:       []*productv1.SKUInput{{SkuCode: "PGA06-" + suffix, Name: "M", PriceVnd: 100000, Stock: 5}},
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}

	afterPending, err := srv.GetPlatformProductStats(adminCtx, &productv1.GetPlatformProductStatsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformProductStats after pending: %v", err)
	}
	if afterPending.GetTotalProducts() != before.GetTotalProducts()+1 ||
		afterPending.GetPendingModeration() != before.GetPendingModeration()+1 ||
		afterPending.GetNewProductsInRange() != before.GetNewProductsInRange()+1 {
		t.Fatalf("expected +1 total/pending/new after create: before=%+v after=%+v", before, afterPending)
	}

	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pResp.GetProduct().GetId(), Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewProduct: %v", err)
	}

	afterApprove, err := srv.GetPlatformProductStats(adminCtx, &productv1.GetPlatformProductStatsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformProductStats after approve: %v", err)
	}
	if afterApprove.GetActiveProducts() != before.GetActiveProducts()+1 ||
		afterApprove.GetPendingModeration() != before.GetPendingModeration() {
		t.Fatalf("expected +1 active and pending restored after approve: before=%+v after=%+v", before, afterApprove)
	}
}
