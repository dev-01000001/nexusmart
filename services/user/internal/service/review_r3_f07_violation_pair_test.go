package service

import (
	"context"
	"testing"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestReviewR3_F07_RecordShopViolationBindsServiceToKind(t *testing.T) {
	srv, st, _, _, _ := newTestHarness(t)
	ctx := context.Background()

	shopID := uuid.NewString()
	st.mu.Lock()
	st.shops[shopID] = db.Shop{
		ID:          shopID,
		OwnerUserID: uuid.NewString(),
		Name:        "Shop F07",
		Slug:        "shop-f07",
		Status:      ShopStatusActive,
	}
	st.mu.Unlock()

	svcCtx := func(serviceName string) context.Context {
		return auth.WithClaims(ctx, &auth.Claims{
			Role:    auth.ServiceRole,
			Service: serviceName,
			RegisteredClaims: jwt.RegisteredClaims{
				Subject: serviceName,
			},
		})
	}

	// Mismatched pairs MUST fail with PermissionDenied:
	if _, err := srv.RecordShopViolation(svcCtx("product-service"), &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "ord-spoof-1",
		Note:    "spoofed from product",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("F-07: product-service recording ORDER_CONFIRM_TIMEOUT = %v, want PermissionDenied", err)
	}

	if _, err := srv.RecordShopViolation(svcCtx("order-service"), &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindProhibitedCategoryProduct,
		RefType: "product",
		RefId:   "prod-spoof-1",
		Note:    "spoofed from order",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("F-07: order-service recording PROHIBITED_CATEGORY_PRODUCT = %v, want PermissionDenied", err)
	}

	// Matched pairs MUST succeed:
	if resp, err := srv.RecordShopViolation(svcCtx("product-service"), &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindProhibitedCategoryProduct,
		RefType: "product",
		RefId:   "prod-legit-1",
		Note:    "Danh mục cấm",
	}); err != nil || resp.GetViolation().GetKind() != ShopViolationKindProhibitedCategoryProduct {
		t.Fatalf("product-service valid violation: resp=%+v err=%v", resp, err)
	}

	if resp, err := srv.RecordShopViolation(svcCtx("order-service"), &userv1.RecordShopViolationRequest{
		ShopId:  shopID,
		Kind:    ShopViolationKindOrderConfirmTimeout,
		RefType: "order",
		RefId:   "ord-legit-1",
		Note:    "Quá 48 giờ chưa xác nhận",
	}); err != nil || resp.GetViolation().GetKind() != ShopViolationKindOrderConfirmTimeout {
		t.Fatalf("order-service valid violation: resp=%+v err=%v", resp, err)
	}

	shipTimeout := &userv1.RecordShopViolationRequest{
		ShopId: shopID, Kind: ShopViolationKindOrderShipTimeout, RefType: "order", RefId: "ord-legit-1",
	}
	if resp, err := srv.RecordShopViolation(svcCtx("order-service"), shipTimeout); err != nil || resp.GetAlreadyExisted() {
		t.Fatalf("order-service ship timeout violation: resp=%+v err=%v", resp, err)
	}
	if _, err := srv.RecordShopViolation(svcCtx("product-service"), shipTimeout); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("product-service recording ORDER_SHIP_TIMEOUT = %v, want PermissionDenied", err)
	}
}
