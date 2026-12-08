package server

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/services/product/internal/store"
)

type hookProductStore struct {
	store.Store
	onGetForUpdate      func(ctx context.Context, q store.Queries, id string) error
	failUpdateReviewErr error
}

type hookProductQueries struct {
	store.Queries
	parent *hookProductStore
}

func (s *hookProductStore) WithTx(ctx context.Context, fn func(q store.Queries) error) error {
	return s.Store.WithTx(ctx, func(q store.Queries) error {
		return fn(&hookProductQueries{Queries: q, parent: s})
	})
}

func (q *hookProductQueries) GetProductByIDForUpdate(ctx context.Context, id string) (store.Product, error) {
	if q.parent.onGetForUpdate != nil {
		if err := q.parent.onGetForUpdate(ctx, q.Queries, id); err != nil {
			return store.Product{}, err
		}
	}
	return q.Queries.GetProductByIDForUpdate(ctx, id)
}

func (q *hookProductQueries) UpdateProductReview(ctx context.Context, id, statusStr, rejectionReason string, flaggedKeywords []string) (store.Product, error) {
	if q.parent.failUpdateReviewErr != nil {
		return store.Product{}, q.parent.failUpdateReviewErr
	}
	return q.Queries.UpdateProductReview(ctx, id, statusStr, rejectionReason, flaggedKeywords)
}

func TestReviewR3_F04_F05_ProductViolationAfterCommitOnly(t *testing.T) {
	adminCtx := ctxWithRole("admin-r3", auth.RoleAdmin, "")

	t.Run("Rescan_ProductMovedToLegalCategoryBeforeLock_DoesNotRecordViolation", func(t *testing.T) {
		mem := store.NewMemoryStore()
		var once sync.Once
		wrapped := &hookProductStore{Store: mem}
		srv := New(wrapped, nil)

		svcMgr, err := authtest.NewServiceManager(productInternalServiceName, "r3-rescan-secret", auth.ServiceTokenTTL)
		if err != nil {
			t.Fatalf("NewServiceManager: %v", err)
		}
		spy := &violationSpyUserClient{}
		srv.SetUserClient(spy)
		srv.SetServiceAuth(svcMgr)

		shopID := uuid.NewString()
		sellerCtx := ctxWithRole("seller-r3", auth.RoleSeller, shopID)

		legalCat, _ := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: "Hợp lệ", Slug: "r3-legal", CommissionRateBps: 500})
		prohibCat, _ := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: "Sắp cấm", Slug: "r3-prohib", CommissionRateBps: 500})

		prod, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
			CategoryId: prohibCat.GetCategory().GetId(),
			Name:       "Sản phẩm chuyển danh mục",
			Skus:       []*productv1.SKUInput{{SkuCode: "R3-MV-1", PriceVnd: 100000, Stock: 5}},
		})
		if err != nil {
			t.Fatalf("CreateProduct: %v", err)
		}
		_, _ = srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
			ProductId: prod.GetProduct().GetId(),
			Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
		})
		_, _ = srv.UpdateCategory(adminCtx, &productv1.UpdateCategoryRequest{
			Id: prohibCat.GetCategory().GetId(), IsProhibited: true, HasIsProhibited: true,
		})

		// Simulate seller concurrently moving product to legal category right before rescan locks the row.
		wrapped.onGetForUpdate = func(ctx context.Context, q store.Queries, id string) error {
			if id == prod.GetProduct().GetId() {
				once.Do(func() {
					cur, gErr := q.GetProductByID(ctx, id)
					if gErr == nil {
						cur.CategoryID = legalCat.GetCategory().GetId()
						_, _ = q.UpdateProduct(ctx, cur)
					}
				})
			}
			return nil
		}

		res, err := srv.RescanProductsForBannedContent(adminCtx, &productv1.RescanProductsForBannedContentRequest{})
		if err != nil {
			t.Fatalf("RescanProductsForBannedContent: %v", err)
		}
		if res.GetBlockedCount() != 0 {
			t.Fatalf("want blocked_count=0 after concurrent move to legal category, got %d", res.GetBlockedCount())
		}
		if len(spy.calls) != 0 {
			t.Fatalf("F-04: RecordShopViolation must NOT be called when product moved to legal category before lock, got %d calls", len(spy.calls))
		}
	})

	t.Run("AdminReviewProduct_TxFails_DoesNotRecordViolation", func(t *testing.T) {
		mem := store.NewMemoryStore()
		wrapped := &hookProductStore{Store: mem}
		srv := New(wrapped, nil)

		svcMgr, err := authtest.NewServiceManager(productInternalServiceName, "r3-admin-txfail-secret", auth.ServiceTokenTTL)
		if err != nil {
			t.Fatalf("NewServiceManager: %v", err)
		}
		spy := &violationSpyUserClient{}
		srv.SetUserClient(spy)
		srv.SetServiceAuth(svcMgr)

		shopID := uuid.NewString()
		sellerCtx := ctxWithRole("seller-r3-tx", auth.RoleSeller, shopID)

		prohibCat, _ := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: "Cấm TX", Slug: "r3-prohib-tx", CommissionRateBps: 500})
		prod, _ := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
			CategoryId: prohibCat.GetCategory().GetId(),
			Name:       "Sản phẩm lỗi tx",
			Skus:       []*productv1.SKUInput{{SkuCode: "R3-TX-1", PriceVnd: 100000, Stock: 5}},
		})
		_, _ = srv.UpdateCategory(adminCtx, &productv1.UpdateCategoryRequest{
			Id: prohibCat.GetCategory().GetId(), IsProhibited: true, HasIsProhibited: true,
		})

		wrapped.failUpdateReviewErr = errors.New("simulated db write error")
		_, err = srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
			ProductId: prod.GetProduct().GetId(),
			Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_REJECT,
			Reason:    "Danh mục cấm",
		})
		if err == nil {
			t.Fatalf("expected error when tx fails")
		}
		if len(spy.calls) != 0 {
			t.Fatalf("F-04: RecordShopViolation must NOT be called when AdminReviewProduct tx fails, got %d calls", len(spy.calls))
		}
	})

	t.Run("AdminReviewProduct_ViolationRPCErrorDoesNotBlockReject", func(t *testing.T) {
		mem := store.NewMemoryStore()
		srv := New(mem, nil)
		red, reg := metrics.NewIsolatedRED("product")
		srv.SetMetrics(red)

		svcMgr, err := authtest.NewServiceManager(productInternalServiceName, "r3-admin-vfail-secret", auth.ServiceTokenTTL)
		if err != nil {
			t.Fatalf("NewServiceManager: %v", err)
		}
		spy := &violationSpyUserClient{failErr: status.Error(codes.PermissionDenied, "permanent violation error")}
		srv.SetUserClient(spy)
		srv.SetServiceAuth(svcMgr)

		shopID := uuid.NewString()
		sellerCtx := ctxWithRole("seller-r3-vf", auth.RoleSeller, shopID)

		prohibCat, _ := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: "Cấm VF", Slug: "r3-prohib-vf", CommissionRateBps: 500})
		prod, _ := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
			CategoryId: prohibCat.GetCategory().GetId(),
			Name:       "Sản phẩm lỗi violation RPC",
			Skus:       []*productv1.SKUInput{{SkuCode: "R3-VF-1", PriceVnd: 100000, Stock: 5}},
		})
		_, _ = srv.UpdateCategory(adminCtx, &productv1.UpdateCategoryRequest{
			Id: prohibCat.GetCategory().GetId(), IsProhibited: true, HasIsProhibited: true,
		})

		resp, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
			ProductId: prod.GetProduct().GetId(),
			Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_REJECT,
			Reason:    "Danh mục cấm",
		})
		if err != nil {
			t.Fatalf("F-04/F-05: AdminReviewProduct(REJECT) must succeed even when RecordShopViolation fails, got %v", err)
		}
		if resp.GetProduct().GetStatus() != productv1.ProductStatus_PRODUCT_STATUS_REJECTED {
			t.Fatalf("want REJECTED, got %v", resp.GetProduct().GetStatus())
		}
		families, err := reg.Gather()
		if err != nil {
			t.Fatalf("Gather metrics: %v", err)
		}
		var got float64
		for _, fam := range families {
			if fam.GetName() != "shop_violation_record_errors_total" {
				continue
			}
			for _, m := range fam.GetMetric() {
				var svcLabel, kindLabel string
				for _, lp := range m.GetLabel() {
					switch lp.GetName() {
					case "service":
						svcLabel = lp.GetValue()
					case "kind":
						kindLabel = lp.GetValue()
					}
				}
				if svcLabel == "product" && kindLabel == shopViolationKindProhibitedCat {
					got = m.GetCounter().GetValue()
				}
			}
		}
		if got != 1 {
			t.Fatalf("F-04/F-05: shop_violation_record_errors_total = %v, want 1", got)
		}
	})
}
