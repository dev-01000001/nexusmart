package service_test

import (
	"context"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
)

func TestQAOps13_UnlimitedBudgetVoucherReportsUsedBudgetVND(t *testing.T) {
	svc, _, _ := setupService(t)
	now := time.Now().UTC()

	adminCtx := ctxWithRole("admin-1", "admin", "")
	sellerCtx := ctxWithRole("seller-bd", "seller", "shop-bd")
	orderSvcCtx := ctxWithService("order-service")

	// 1. Create SHOP, PLATFORM, FREESHIP vouchers with budget_vnd=0 (unlimited budget, like BACHDANG20)
	//    plus a finite-budget SHOP voucher.
	shopUnlim, err := svc.CreateVoucher(sellerCtx, &promotionv1.CreateVoucherRequest{
		Code:         "BACHDANG20",
		Name:         "Giảm 20k",
		Scope:        promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP,
		ShopId:       "shop-bd",
		DiscountType: promotionv1.DiscountType_DISCOUNT_TYPE_FIXED,
		ValueVnd:     20000,
		MinOrderVnd:  300000,
		Quota:        120,
		PerUserLimit: 5,
		BudgetVnd:    0,
		StartsAt:     timestamppb.New(now.Add(-time.Hour)),
		EndsAt:       timestamppb.New(now.Add(24 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("CreateVoucher(BACHDANG20): %v", err)
	}
	platUnlim, err := svc.CreateVoucher(adminCtx, &promotionv1.CreateVoucherRequest{
		Code:         "PLATUNLIM15",
		Name:         "Sàn giảm 15k",
		Scope:        promotionv1.VoucherScope_VOUCHER_SCOPE_PLATFORM,
		DiscountType: promotionv1.DiscountType_DISCOUNT_TYPE_FIXED,
		ValueVnd:     15000,
		MinOrderVnd:  100000,
		Quota:        50,
		PerUserLimit: 5,
		BudgetVnd:    0,
		StartsAt:     timestamppb.New(now.Add(-time.Hour)),
		EndsAt:       timestamppb.New(now.Add(24 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("CreateVoucher(PLATUNLIM15): %v", err)
	}
	shipUnlim, err := svc.CreateVoucher(adminCtx, &promotionv1.CreateVoucherRequest{
		Code:         "SHIPUNLIM12",
		Name:         "Miễn phí vận chuyển 12k",
		Scope:        promotionv1.VoucherScope_VOUCHER_SCOPE_FREESHIP,
		DiscountType: promotionv1.DiscountType_DISCOUNT_TYPE_FIXED,
		ValueVnd:     12000,
		MinOrderVnd:  100000,
		Quota:        50,
		PerUserLimit: 5,
		BudgetVnd:    0,
		StartsAt:     timestamppb.New(now.Add(-time.Hour)),
		EndsAt:       timestamppb.New(now.Add(24 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("CreateVoucher(SHIPUNLIM12): %v", err)
	}
	shopCapped, err := svc.CreateVoucher(sellerCtx, &promotionv1.CreateVoucherRequest{
		Code:         "BDCAPPED20",
		Name:         "Giảm 20k có hạn mức",
		Scope:        promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP,
		ShopId:       "shop-bd",
		DiscountType: promotionv1.DiscountType_DISCOUNT_TYPE_FIXED,
		ValueVnd:     20000,
		MinOrderVnd:  100000,
		Quota:        10,
		PerUserLimit: 5,
		BudgetVnd:    100000,
		StartsAt:     timestamppb.New(now.Add(-time.Hour)),
		EndsAt:       timestamppb.New(now.Add(24 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("CreateVoucher(BDCAPPED20): %v", err)
	}

	findVoucher := func(ctx context.Context, shopID, code string) *promotionv1.Voucher {
		t.Helper()
		resp, lErr := svc.ListAvailableVouchers(ctx, &promotionv1.ListAvailableVouchersRequest{
			ShopId:          shopID,
			IncludeInactive: true,
		})
		if lErr != nil {
			t.Fatalf("ListAvailableVouchers(%s): %v", code, lErr)
		}
		for _, v := range resp.GetVouchers() {
			if v.GetCode() == code {
				return v
			}
		}
		t.Fatalf("voucher %s not found in ListAvailableVouchers", code)
		return nil
	}

	// 2. Reserve all 3 unlimited-budget vouchers in one order.
	resResp, err := svc.ReservePromotion(orderSvcCtx, &promotionv1.ReservePromotionRequest{
		OrderId: "ord-qa13-unlim",
		UserId:  "buyer-qa13",
		ShopItems: []*promotionv1.ShopDiscountInput{{
			ShopId:         "shop-bd",
			SubtotalVnd:    400000,
			ShippingFeeVnd: 25000,
			Items: []*promotionv1.DiscountLineItem{{
				SkuId:        "sku-bd-1",
				Quantity:     2,
				UnitPriceVnd: 200000,
			}},
		}},
		ShopVoucherIds:    map[string]string{"shop-bd": shopUnlim.GetVoucher().GetId()},
		PlatformVoucherId: platUnlim.GetVoucher().GetId(),
		FreeshipVoucherId: shipUnlim.GetVoucher().GetId(),
		SalesChannel:      "MARKETPLACE",
	})
	if err != nil || !resResp.GetReserved() {
		t.Fatalf("ReservePromotion(unlim): resp=%+v err=%v", resResp, err)
	}

	if got := findVoucher(sellerCtx, "shop-bd", "BACHDANG20"); got.GetUsedCount() != 1 || got.GetUsedBudgetVnd() != 20000 {
		t.Fatalf("BACHDANG20 after commit: used_count=%d used_budget_vnd=%d, want 1 / 20000", got.GetUsedCount(), got.GetUsedBudgetVnd())
	}
	if got := findVoucher(adminCtx, "", "PLATUNLIM15"); got.GetUsedCount() != 1 || got.GetUsedBudgetVnd() != 15000 {
		t.Fatalf("PLATUNLIM15 after commit: used_count=%d used_budget_vnd=%d, want 1 / 15000", got.GetUsedCount(), got.GetUsedBudgetVnd())
	}
	if got := findVoucher(adminCtx, "", "SHIPUNLIM12"); got.GetUsedCount() != 1 || got.GetUsedBudgetVnd() != 12000 {
		t.Fatalf("SHIPUNLIM12 after commit: used_count=%d used_budget_vnd=%d, want 1 / 12000", got.GetUsedCount(), got.GetUsedBudgetVnd())
	}

	// 3. Release order -> all used_count and used_budget_vnd return to 0.
	if _, err := svc.ReleasePromotion(orderSvcCtx, &promotionv1.ReleasePromotionRequest{
		OrderId: "ord-qa13-unlim",
	}); err != nil {
		t.Fatalf("ReleasePromotion(unlim): %v", err)
	}
	for _, tc := range []struct {
		ctx    context.Context
		shopID string
		code   string
	}{
		{sellerCtx, "shop-bd", "BACHDANG20"},
		{adminCtx, "", "PLATUNLIM15"},
		{adminCtx, "", "SHIPUNLIM12"},
	} {
		if got := findVoucher(tc.ctx, tc.shopID, tc.code); got.GetUsedCount() != 0 || got.GetUsedBudgetVnd() != 0 {
			t.Fatalf("%s after release: used_count=%d used_budget_vnd=%d, want 0 / 0", tc.code, got.GetUsedCount(), got.GetUsedBudgetVnd())
		}
	}

	// 4. Finite-budget shop voucher continues to report exact used_budget_vnd on commit and release.
	if _, err := svc.ReservePromotion(orderSvcCtx, &promotionv1.ReservePromotionRequest{
		OrderId: "ord-qa13-cap",
		UserId:  "buyer-qa13",
		ShopItems: []*promotionv1.ShopDiscountInput{{
			ShopId:         "shop-bd",
			SubtotalVnd:    200000,
			ShippingFeeVnd: 20000,
			Items: []*promotionv1.DiscountLineItem{{
				SkuId:        "sku-bd-1",
				Quantity:     1,
				UnitPriceVnd: 200000,
			}},
		}},
		ShopVoucherIds:   map[string]string{"shop-bd": shopCapped.GetVoucher().GetId()},
		SalesChannel:     "STOREFRONT",
		StorefrontShopId: "shop-bd",
	}); err != nil {
		t.Fatalf("ReservePromotion(capped): %v", err)
	}
	if got := findVoucher(sellerCtx, "shop-bd", "BDCAPPED20"); got.GetUsedCount() != 1 || got.GetUsedBudgetVnd() != 20000 {
		t.Fatalf("BDCAPPED20 after commit: used_count=%d used_budget_vnd=%d, want 1 / 20000", got.GetUsedCount(), got.GetUsedBudgetVnd())
	}
	if _, err := svc.ReleasePromotion(orderSvcCtx, &promotionv1.ReleasePromotionRequest{
		OrderId: "ord-qa13-cap",
	}); err != nil {
		t.Fatalf("ReleasePromotion(capped): %v", err)
	}
	if got := findVoucher(sellerCtx, "shop-bd", "BDCAPPED20"); got.GetUsedCount() != 0 || got.GetUsedBudgetVnd() != 0 {
		t.Fatalf("BDCAPPED20 after release: used_count=%d used_budget_vnd=%d, want 0 / 0", got.GetUsedCount(), got.GetUsedBudgetVnd())
	}
}
