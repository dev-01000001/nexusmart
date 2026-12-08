package server

import (
	"context"
	"sync"
	"testing"

	"github.com/google/uuid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/product/internal/store"
)

// Keep existing *fakeUserClient (w3b_product_test.go) satisfying UserClient without touching that file.
func (f *fakeUserClient) RecordShopViolation(_ context.Context, _ *userv1.RecordShopViolationRequest, _ ...grpc.CallOption) (*userv1.RecordShopViolationResponse, error) {
	return &userv1.RecordShopViolationResponse{}, nil
}

type violationSpyUserClient struct {
	mu          sync.Mutex
	calls       []*userv1.RecordShopViolationRequest
	authHeaders []string
	failErr     error
	onCall      func(req *userv1.RecordShopViolationRequest)
}

func (c *violationSpyUserClient) GetProfile(_ context.Context, _ *userv1.GetProfileRequest, _ ...grpc.CallOption) (*userv1.GetProfileResponse, error) {
	return nil, status.Error(codes.NotFound, "not implemented")
}

func (c *violationSpyUserClient) RecordShopViolation(ctx context.Context, in *userv1.RecordShopViolationRequest, _ ...grpc.CallOption) (*userv1.RecordShopViolationResponse, error) {
	c.mu.Lock()
	c.calls = append(c.calls, in)
	var hdr string
	if md, ok := metadata.FromOutgoingContext(ctx); ok {
		if vals := md.Get(auth.MDAuthorization); len(vals) > 0 {
			hdr = vals[0]
		}
	}
	c.authHeaders = append(c.authHeaders, hdr)
	err := c.failErr
	cb := c.onCall
	c.mu.Unlock()
	if cb != nil {
		cb(in)
	}
	if err != nil {
		return nil, err
	}
	return &userv1.RecordShopViolationResponse{
		Violation: &userv1.ShopViolation{
			Id:               uuid.NewString(),
			ShopId:           in.GetShopId(),
			Kind:             in.GetKind(),
			RefType:          in.GetRefType(),
			RefId:            in.GetRefId(),
			Note:             in.GetNote(),
			CreatedByService: productInternalServiceName,
		},
	}, nil
}

func TestB1_ProductRejectProhibitedCategory_RecordsViolationFirst(t *testing.T) {
	mem := store.NewMemoryStore()
	srv := New(mem, nil)

	svcMgr, err := authtest.NewServiceManager(productInternalServiceName, "b1-product-svc-secret", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager: %v", err)
	}
	spy := &violationSpyUserClient{}
	srv.SetUserClient(spy)
	srv.SetServiceAuth(svcMgr)

	adminCtx := ctxWithRole("admin-b1", "admin", "")
	shopID := uuid.NewString()
	sellerCtx := ctxWithRole("seller-b1", "seller", shopID)

	normalCat, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: "Gốm sứ", Slug: "gom-su-b1", CommissionRateBps: 500})
	if err != nil {
		t.Fatalf("CreateCategory normal: %v", err)
	}
	prohibCat, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: "Danh mục sau bị cấm", Slug: "prohib-b1", CommissionRateBps: 500})
	if err != nil {
		t.Fatalf("CreateCategory prohib: %v", err)
	}

	normalProd, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: normalCat.GetCategory().GetId(),
		Name:       "Bình gốm sạch",
		Skus:       []*productv1.SKUInput{{SkuCode: "NORM-B1", PriceVnd: 100000, Stock: 5}},
	})
	if err != nil {
		t.Fatalf("CreateProduct normal: %v", err)
	}
	prohibProd, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: prohibCat.GetCategory().GetId(),
		Name:       "Sản phẩm danh mục sắp cấm",
		Skus:       []*productv1.SKUInput{{SkuCode: "PROH-B1", PriceVnd: 150000, Stock: 5}},
	})
	if err != nil {
		t.Fatalf("CreateProduct prohib: %v", err)
	}

	// Mark category prohibited after product creation (so product sits in PENDING moderation queue).
	if _, err := srv.UpdateCategory(adminCtx, &productv1.UpdateCategoryRequest{
		Id: prohibCat.GetCategory().GetId(), IsProhibited: true, HasIsProhibited: true,
	}); err != nil {
		t.Fatalf("UpdateCategory prohibited: %v", err)
	}

	// 1. Rejecting a normal-category product must NOT record a shop violation.
	if resp, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: normalProd.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_REJECT,
		Reason:    "Ảnh mờ",
	}); err != nil || resp.GetProduct().GetStatus() != productv1.ProductStatus_PRODUCT_STATUS_REJECTED {
		t.Fatalf("reject normal product: resp=%+v err=%v", resp, err)
	}
	if len(spy.calls) != 0 {
		t.Fatalf("rejecting non-prohibited product must not record violation, got %d calls", len(spy.calls))
	}

	// 2. When RecordShopViolation fails, AdminReviewProduct(REJECT) MUST fail and keep product PENDING.
	spy.failErr = status.Error(codes.Unavailable, "user service down")
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: prohibProd.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_REJECT,
		Reason:    "Sản phẩm thuộc danh mục cấm",
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("want Unavailable when RecordShopViolation fails, got %v", err)
	}
	stillPending, err := mem.GetProductByID(context.Background(), prohibProd.GetProduct().GetId())
	if err != nil || stillPending.Status != store.ProductStatusPending {
		t.Fatalf("product must stay PENDING when violation RPC fails, got status=%q err=%v", stillPending.Status, err)
	}

	// 3. Once user service recovers, retry records violation BEFORE committing REJECTED and sends valid product-service JWT.
	spy.mu.Lock()
	spy.calls = nil
	spy.authHeaders = nil
	spy.failErr = nil
	var statusDuringViolationRPC string
	spy.onCall = func(req *userv1.RecordShopViolationRequest) {
		p, gErr := mem.GetProductByID(context.Background(), req.GetRefId())
		if gErr == nil {
			statusDuringViolationRPC = p.Status
		}
	}
	spy.mu.Unlock()

	rejResp, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: prohibProd.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_REJECT,
		Reason:    "Sản phẩm thuộc danh mục cấm",
	})
	if err != nil {
		t.Fatalf("retry AdminReviewProduct(REJECT): %v", err)
	}
	if rejResp.GetProduct().GetStatus() != productv1.ProductStatus_PRODUCT_STATUS_REJECTED {
		t.Fatalf("want REJECTED, got %v", rejResp.GetProduct().GetStatus())
	}
	if statusDuringViolationRPC != store.ProductStatusPending {
		t.Fatalf("violation must be recorded BEFORE rejecting product, saw product status=%q during RPC", statusDuringViolationRPC)
	}
	if len(spy.calls) != 1 {
		t.Fatalf("want 1 RecordShopViolation call, got %d", len(spy.calls))
	}
	call := spy.calls[0]
	if call.GetShopId() != shopID || call.GetKind() != shopViolationKindProhibitedCat || call.GetRefType() != "product" || call.GetRefId() != prohibProd.GetProduct().GetId() {
		t.Fatalf("unexpected RecordShopViolation payload: %+v", call)
	}
	claims, err := svcMgr.VerifyServiceToken(spy.authHeaders[0])
	if err != nil || claims.Service != productInternalServiceName {
		t.Fatalf("expected valid product-service token, claims=%+v err=%v", claims, err)
	}
}

func TestB1_ProductRescanProhibitedCategory_RecordsViolationFirst(t *testing.T) {
	mem := store.NewMemoryStore()
	srv := New(mem, nil)

	svcMgr, err := authtest.NewServiceManager(productInternalServiceName, "b1-rescan-svc-secret", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager: %v", err)
	}
	spy := &violationSpyUserClient{}
	srv.SetUserClient(spy)
	srv.SetServiceAuth(svcMgr)

	adminCtx := ctxWithRole("admin-rescan-b1", "admin", "")
	shopID := uuid.NewString()
	sellerCtx := ctxWithRole("seller-rescan-b1", "seller", shopID)

	cat, _ := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: "Cat Rescan", Slug: "cat-rescan-b1", CommissionRateBps: 500})
	prod, _ := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: cat.GetCategory().GetId(),
		Name:       "Hàng chờ quét lại",
		Skus:       []*productv1.SKUInput{{SkuCode: "RS-B1", PriceVnd: 120000, Stock: 4}},
	})
	_, _ = srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: prod.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	})
	_, _ = srv.UpdateCategory(adminCtx, &productv1.UpdateCategoryRequest{
		Id: cat.GetCategory().GetId(), IsProhibited: true, HasIsProhibited: true,
	})

	// Dry run must NOT record a violation.
	if resp, err := srv.RescanProductsForBannedContent(adminCtx, &productv1.RescanProductsForBannedContentRequest{DryRun: true}); err != nil || resp.GetBlockedCount() != 1 {
		t.Fatalf("dry run rescan: resp=%+v err=%v", resp, err)
	}
	if len(spy.calls) != 0 {
		t.Fatalf("dry run must not call RecordShopViolation, got %d", len(spy.calls))
	}

	// Failing violation RPC aborts rescan without rejecting the product.
	spy.failErr = status.Error(codes.Unavailable, "user down")
	if _, err := srv.RescanProductsForBannedContent(adminCtx, &productv1.RescanProductsForBannedContentRequest{}); status.Code(err) != codes.Unavailable {
		t.Fatalf("want Unavailable from rescan on violation RPC failure, got %v", err)
	}
	pAfterFail, _ := mem.GetProductByID(context.Background(), prod.GetProduct().GetId())
	if pAfterFail.Status != store.ProductStatusApproved {
		t.Fatalf("product must stay APPROVED when rescan violation RPC fails, got %q", pAfterFail.Status)
	}

	// Succeeding violation RPC records violation first and then rejects product.
	spy.mu.Lock()
	spy.calls = nil
	spy.failErr = nil
	spy.mu.Unlock()
	resp, err := srv.RescanProductsForBannedContent(adminCtx, &productv1.RescanProductsForBannedContentRequest{})
	if err != nil || resp.GetBlockedCount() != 1 {
		t.Fatalf("rescan retry: resp=%+v err=%v", resp, err)
	}
	if len(spy.calls) != 1 || spy.calls[0].GetRefId() != prod.GetProduct().GetId() || spy.calls[0].GetKind() != shopViolationKindProhibitedCat {
		t.Fatalf("unexpected rescan violation calls: %+v", spy.calls)
	}
	pAfterOK, _ := mem.GetProductByID(context.Background(), prod.GetProduct().GetId())
	if pAfterOK.Status != store.ProductStatusRejected {
		t.Fatalf("product must be REJECTED after rescan, got %q", pAfterOK.Status)
	}
}
