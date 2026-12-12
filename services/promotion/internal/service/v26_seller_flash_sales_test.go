package service_test

import (
	"context"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
)

func TestV26_ListAllFlashSales_SellerSeesOnlyOwnItemsAcrossWindowsAndSuspendedShops(t *testing.T) {
	svc, mem, _ := setupBurstService(t)
	pc := newFakeProductClient()
	pc.setSKU(&productv1.SKU{Id: "sku-a-1", ShopId: "shop-a", CategoryId: "cat-1", PriceVnd: 200000, MinPrice_30DVnd: 200000, AvailableStock: 50, IsActive: true})
	pc.setSKU(&productv1.SKU{Id: "sku-b-active", ShopId: "shop-b", CategoryId: "cat-1", PriceVnd: 200000, MinPrice_30DVnd: 200000, AvailableStock: 50, IsActive: true})
	pc.setSKU(&productv1.SKU{Id: "sku-b-ended", ShopId: "shop-b", CategoryId: "cat-1", PriceVnd: 300000, MinPrice_30DVnd: 300000, AvailableStock: 50, IsActive: true})
	pc.setSKU(&productv1.SKU{Id: "sku-c-susp", ShopId: "shop-c", CategoryId: "cat-1", PriceVnd: 250000, MinPrice_30DVnd: 250000, AvailableStock: 50, IsActive: true})
	svc.SetProductClient(pc)

	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })

	adminCtx := ctxWithRole("admin-v26", auth.RoleAdmin, "")
	sellerACtx := ctxWithRole("seller-a", auth.RoleSeller, "shop-a")
	sellerBCtx := ctxWithRole("seller-b", auth.RoleSeller, "shop-b")
	sellerCCtx := ctxWithRole("seller-c", auth.RoleSeller, "shop-c")
	sellerEmptyCtx := ctxWithRole("seller-empty", auth.RoleSeller, "")
	svcCtx := ctxWithService("order-service")

	// 1. Create ACTIVE, UPCOMING, and to-be-ENDED flash sale windows.
	fsActive, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name: "Active Window", StartsAt: timestamppb.New(now.Add(-time.Hour)), EndsAt: timestamppb.New(now.Add(2 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("create active flash sale: %v", err)
	}
	fsUpcoming, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name: "Upcoming Window", StartsAt: timestamppb.New(now.Add(3 * time.Hour)), EndsAt: timestamppb.New(now.Add(5 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("create upcoming flash sale: %v", err)
	}
	fsEnded, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name: "Ended Window", StartsAt: timestamppb.New(now.Add(-30 * time.Minute)), EndsAt: timestamppb.New(now.Add(30 * time.Minute)),
	})
	if err != nil {
		t.Fatalf("create ended flash sale: %v", err)
	}

	registerAndApprove := func(sellerCtx context.Context, fsID, skuID string, flashPrice int64, slots int32) string {
		t.Helper()
		reg, regErr := svc.RegisterFlashSaleItem(sellerCtx, &promotionv1.RegisterFlashSaleItemRequest{
			FlashSaleId: fsID, SkuId: skuID, FlashPriceVnd: flashPrice, TotalSlots: slots, PerUserLimit: 5,
		})
		if regErr != nil {
			t.Fatalf("register %s in %s: %v", skuID, fsID, regErr)
		}
		if _, appErr := svc.ApproveFlashSaleItem(adminCtx, &promotionv1.ApproveFlashSaleItemRequest{
			ItemId: reg.GetItem().GetId(), Approve: true,
		}); appErr != nil {
			t.Fatalf("approve %s: %v", skuID, appErr)
		}
		return reg.GetItem().GetId()
	}

	itemAActive := registerAndApprove(sellerACtx, fsActive.GetFlashSale().GetId(), "sku-a-1", 100000, 10)
	_ = registerAndApprove(sellerBCtx, fsActive.GetFlashSale().GetId(), "sku-b-active", 110000, 20)
	_ = registerAndApprove(sellerCCtx, fsUpcoming.GetFlashSale().GetId(), "sku-c-susp", 120000, 15)
	itemBEnded := registerAndApprove(sellerBCtx, fsEnded.GetFlashSale().GetId(), "sku-b-ended", 150000, 10)

	// Reserve 3 slots on shop-b's ended campaign item before ending the window (so remaining_slots=7).
	if _, err := svc.ReservePromotion(svcCtx, &promotionv1.ReservePromotionRequest{
		OrderId: "ord-v26-1",
		UserId:  "buyer-1",
		ShopItems: []*promotionv1.ShopDiscountInput{
			{
				ShopId: "shop-b",
				Items: []*promotionv1.DiscountLineItem{
					{SkuId: "sku-b-ended", Quantity: 3, UnitPriceVnd: 300000, FlashSaleItemId: itemBEnded},
				},
			},
		},
		FlashSaleItems: []*promotionv1.FlashSaleReservationItem{
			{FlashSaleItemId: itemBEnded, SkuId: "sku-b-ended", Quantity: 3},
		},
	}); err != nil {
		t.Fatalf("reserve shop-b flash item: %v", err)
	}
	if _, err := svc.EndFlashSaleWindow(adminCtx, &promotionv1.EndFlashSaleWindowRequest{
		WindowId: fsEnded.GetFlashSale().GetId(),
	}); err != nil {
		t.Fatalf("end flash sale window: %v", err)
	}

	// Suspend shop-c.
	if _, _, err := mem.ProcessShopStatusChangedEvent(context.Background(), "ev-v26-susp-c", "shop.suspended", "shop-c", true, 1); err != nil {
		t.Fatalf("suspend shop-c: %v", err)
	}

	// 2. Seller A calls ListAllFlashSales (all windows): must see all 3 shared windows, ONLY shop-a's item.
	sellerResp, err := svc.ListAllFlashSales(sellerACtx, &promotionv1.ListAllFlashSalesRequest{})
	if err != nil {
		t.Fatalf("seller A ListAllFlashSales: %v", err)
	}
	if sellerResp.GetTotal() != 3 || len(sellerResp.GetFlashSales()) != 3 {
		t.Fatalf("seller A must still receive all 3 shared windows, got total=%d len=%d", sellerResp.GetTotal(), len(sellerResp.GetFlashSales()))
	}

	byID := make(map[string]*promotionv1.FlashSale, len(sellerResp.GetFlashSales()))
	for _, fs := range sellerResp.GetFlashSales() {
		byID[fs.GetId()] = fs
		for _, it := range fs.GetItems() {
			if it.GetShopId() != "shop-a" {
				t.Fatalf("seller A leaked competitor/suspended item in %s (%s): shop=%s sku=%s remaining=%d",
					fs.GetId(), fs.GetStatus(), it.GetShopId(), it.GetSkuId(), it.GetRemainingSlots())
			}
		}
	}
	if activeFS := byID[fsActive.GetFlashSale().GetId()]; activeFS == nil || len(activeFS.GetItems()) != 1 || activeFS.GetItems()[0].GetId() != itemAActive {
		t.Fatalf("seller A active window items unexpected: %+v", activeFS)
	}
	if upcomingFS := byID[fsUpcoming.GetFlashSale().GetId()]; upcomingFS == nil || len(upcomingFS.GetItems()) != 0 {
		t.Fatalf("seller A upcoming window must hide suspended shop-c item: %+v", upcomingFS)
	}
	if endedFS := byID[fsEnded.GetFlashSale().GetId()]; endedFS == nil || len(endedFS.GetItems()) != 0 {
		t.Fatalf("seller A ended window must hide shop-b sell-through item: %+v", endedFS)
	}

	// 3. Seller without shop_id claim must be rejected with PermissionDenied.
	if _, err := svc.ListAllFlashSales(sellerEmptyCtx, &promotionv1.ListAllFlashSalesRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("seller with empty shop_id: want PermissionDenied, got %v", err)
	}

	// 4. Admin retains full cross-shop visibility across all windows.
	adminResp, err := svc.ListAllFlashSales(adminCtx, &promotionv1.ListAllFlashSalesRequest{})
	if err != nil {
		t.Fatalf("admin ListAllFlashSales: %v", err)
	}
	adminByID := make(map[string]*promotionv1.FlashSale, len(adminResp.GetFlashSales()))
	for _, fs := range adminResp.GetFlashSales() {
		adminByID[fs.GetId()] = fs
	}
	if len(adminByID[fsActive.GetFlashSale().GetId()].GetItems()) != 2 {
		t.Fatalf("admin active window: want 2 items, got %+v", adminByID[fsActive.GetFlashSale().GetId()].GetItems())
	}
	if len(adminByID[fsUpcoming.GetFlashSale().GetId()].GetItems()) != 1 {
		t.Fatalf("admin upcoming window: want 1 item (shop-c), got %+v", adminByID[fsUpcoming.GetFlashSale().GetId()].GetItems())
	}
	if len(adminByID[fsEnded.GetFlashSale().GetId()].GetItems()) != 1 {
		t.Fatalf("admin ended window: want 1 item (shop-b), got %+v", adminByID[fsEnded.GetFlashSale().GetId()].GetItems())
	}
}
