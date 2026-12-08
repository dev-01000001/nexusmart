package service

import (
	"context"
	"testing"

	"github.com/golang-jwt/jwt/v5"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/promotion/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestReviewR3_F06_GetCoinBalanceCapabilityAuthorization(t *testing.T) {
	ms := store.NewMemoryStore()
	svc := NewPromotionService(ms, nil, nil)

	ctxFor := func(sub, role string) context.Context {
		return auth.WithClaims(context.Background(), &auth.Claims{
			Role: role,
			RegisteredClaims: jwt.RegisteredClaims{
				Subject: sub,
			},
		})
	}

	adminCtx := ctxFor("admin-1", auth.RoleAdmin)
	if _, err := svc.CreditCoins(adminCtx, &promotionv1.CreditCoinsRequest{
		UserId:      "buyer-1",
		Amount:      10000,
		Reason:      "seed",
		ReferenceId: "r3-f06-seed",
	}); err != nil {
		t.Fatalf("seed CreditCoins: %v", err)
	}

	// 1. Accountant (holds CapCoinsCredit in capabilities.json) can read buyer-1's coin balance.
	accResp, err := svc.GetCoinBalance(ctxFor("acc-1", auth.RoleAccountant), &promotionv1.GetCoinBalanceRequest{
		UserId: "buyer-1",
	})
	if err != nil {
		t.Fatalf("F-06: accountant GetCoinBalance(buyer-1) must succeed, got %v", err)
	}
	if accResp.GetUserId() != "buyer-1" || accResp.GetBalance() != 10000 {
		t.Fatalf("F-06: unexpected accountant balance response: %+v", accResp)
	}

	// 2. Owner buyer-1 can read own balance.
	ownResp, err := svc.GetCoinBalance(ctxFor("buyer-1", auth.RoleBuyer), &promotionv1.GetCoinBalanceRequest{
		UserId: "buyer-1",
	})
	if err != nil || ownResp.GetBalance() != 10000 {
		t.Fatalf("owner GetCoinBalance: resp=%+v err=%v", ownResp, err)
	}

	// 3. Other buyer and staff roles without CapCoinsCredit MUST get PermissionDenied.
	deniedCallers := []struct {
		name string
		ctx  context.Context
	}{
		{"other_buyer", ctxFor("buyer-2", auth.RoleBuyer)},
		{"seller", ctxFor("seller-1", auth.RoleSeller)},
		{"moderator", ctxFor("mod-1", auth.RoleModerator)},
		{"cskh", ctxFor("cskh-1", auth.RoleCSKH)},
		{"ops", ctxFor("ops-1", auth.RoleOps)},
	}
	for _, tc := range deniedCallers {
		if _, err := svc.GetCoinBalance(tc.ctx, &promotionv1.GetCoinBalanceRequest{UserId: "buyer-1"}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("F-06: %s GetCoinBalance(buyer-1) = %v, want PermissionDenied", tc.name, err)
		}
	}

	// 4. Least privilege: accountant still cannot call SaveVoucher on another user's behalf.
	if _, err := svc.SaveVoucher(ctxFor("acc-1", auth.RoleAccountant), &promotionv1.SaveVoucherRequest{
		UserId: "buyer-1",
		Code:   "ANY",
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("F-06: accountant SaveVoucher(buyer-1) must stay PermissionDenied, got %v", err)
	}
}
