package service_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/events"
)

type stubOrderClient struct {
	mu       sync.Mutex
	hasOrder map[string]bool // key: userID + "|" + shopID
	err      error
	calls    []string
}

func (c *stubOrderClient) HasBuyerOrders(_ context.Context, userID, shopID string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	key := userID + "|" + shopID
	c.calls = append(c.calls, key)
	if c.err != nil {
		return false, c.err
	}
	return c.hasOrder[key], nil
}

type violationRecord struct {
	shopID  string
	kind    string
	refType string
	refID   string
	note    string
}

type stubUserClient struct {
	mu      sync.Mutex
	records []violationRecord
	err     error
}

func (c *stubUserClient) RecordShopViolation(_ context.Context, shopID, kind, refType, refID, note string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.records = append(c.records, violationRecord{
		shopID:  shopID,
		kind:    kind,
		refType: refType,
		refID:   refID,
		note:    note,
	})
	return c.err
}

type stubPromoProductClient struct {
	skus map[string]*productv1.SKU
}

func (c *stubPromoProductClient) GetSKUsBatch(_ context.Context, skuIDs []string) (map[string]*productv1.SKU, error) {
	out := make(map[string]*productv1.SKU, len(skuIDs))
	for _, id := range skuIDs {
		if sku, ok := c.skus[id]; ok {
			out[id] = sku
		}
	}
	return out, nil
}

func (c *stubPromoProductClient) GetCategoryDescendants(_ context.Context, categoryIDs []string) ([]string, error) {
	return categoryIDs, nil
}

func TestB16_FlashSaleQueue_JoinStatusConsumeAndDisabledBypass(t *testing.T) {
	svc, _, _ := setupService(t)
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })
	svc.SetFlashQueueConfig(1, 5, 60)

	adminCtx := ctxWithRole("admin-1", "admin", "")
	sellerCtx := ctxWithRole("seller-1", "seller", "shop-1")
	buyer1Ctx := ctxWithRole("buyer-1", "buyer", "")
	buyer2Ctx := ctxWithRole("buyer-2", "buyer", "")
	orderSvcCtx := ctxWithService("order-service")

	// 1. Create queue-disabled flash sale -> ConsumeFlashSaleAdmission bypasses queue.
	fsNoQueue, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name:         "No Queue Flash",
		StartsAt:     timestamppb.New(now.Add(-5 * time.Minute)),
		EndsAt:       timestamppb.New(now.Add(1 * time.Hour)),
		QueueEnabled: false,
	})
	if err != nil {
		t.Fatalf("CreateFlashSale no-queue: %v", err)
	}
	if fsNoQueue.FlashSale.QueueEnabled {
		t.Fatal("expected queue_enabled=false")
	}
	regNoQ, err := svc.RegisterFlashSaleItem(sellerCtx, &promotionv1.RegisterFlashSaleItemRequest{
		FlashSaleId:   fsNoQueue.FlashSale.Id,
		ShopId:        "shop-1",
		SkuId:         "sku-nq-1",
		FlashPriceVnd: 50000,
		TotalSlots:    10,
		PerUserLimit:  1,
	})
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem no-queue: %v", err)
	}
	consumeNoQ, err := svc.ConsumeFlashSaleAdmission(orderSvcCtx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:           "buyer-1",
		FlashSaleItemIds: []string{regNoQ.Item.Id},
	})
	if err != nil || !consumeNoQ.Admitted || consumeNoQ.QueueRequired {
		t.Fatalf("disabled queue must allow checkout without token: resp=%+v err=%v", consumeNoQ, err)
	}

	// 2. Create queue-enabled flash sale.
	fsQueued, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name:         "Queued Flash",
		StartsAt:     timestamppb.New(now.Add(-5 * time.Minute)),
		EndsAt:       timestamppb.New(now.Add(1 * time.Hour)),
		QueueEnabled: true,
	})
	if err != nil {
		t.Fatalf("CreateFlashSale queued: %v", err)
	}
	if !fsQueued.FlashSale.QueueEnabled {
		t.Fatal("expected queue_enabled=true")
	}
	regQ, err := svc.RegisterFlashSaleItem(sellerCtx, &promotionv1.RegisterFlashSaleItemRequest{
		FlashSaleId:   fsQueued.FlashSale.Id,
		ShopId:        "shop-1",
		SkuId:         "sku-q-1",
		FlashPriceVnd: 49000,
		TotalSlots:    10,
		PerUserLimit:  1,
	})
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem queued: %v", err)
	}

	// 3. Auth checks: non-order-service cannot call ConsumeFlashSaleAdmission.
	if _, err := svc.ConsumeFlashSaleAdmission(buyer1Ctx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:      "buyer-1",
		FlashSaleId: fsQueued.FlashSale.Id,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("buyer calling ConsumeFlashSaleAdmission: want PermissionDenied, got %v", err)
	}
	if _, err := svc.ConsumeFlashSaleAdmission(ctxWithService("payment-service"), &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:      "buyer-1",
		FlashSaleId: fsQueued.FlashSale.Id,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("wrong service calling ConsumeFlashSaleAdmission: want PermissionDenied, got %v", err)
	}

	// 4. Missing admission token -> FailedPrecondition FLASH_SALE_ADMISSION_REQUIRED.
	if _, err := svc.ConsumeFlashSaleAdmission(orderSvcCtx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:           "buyer-1",
		FlashSaleItemIds: []string{regQ.Item.Id},
	}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "FLASH_SALE_ADMISSION_REQUIRED") {
		t.Fatalf("missing token: want FLASH_SALE_ADMISSION_REQUIRED, got %v", err)
	}

	// 5. Buyer 1 joins -> immediately admitted (rate = 1/s initial burst).
	join1, err := svc.JoinFlashSaleQueue(buyer1Ctx, &promotionv1.JoinFlashSaleQueueRequest{FlashSaleId: fsQueued.FlashSale.Id})
	if err != nil {
		t.Fatalf("buyer1 JoinFlashSaleQueue: %v", err)
	}
	if join1.Status != promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED || join1.AdmissionToken == "" || join1.AdmissionExpiresAt == nil {
		t.Fatalf("expected buyer1 ADMITTED with token & expires_at, got %+v", join1)
	}

	// Buyer 2 joins immediately after -> WAITING at position 1.
	join2, err := svc.JoinFlashSaleQueue(buyer2Ctx, &promotionv1.JoinFlashSaleQueueRequest{FlashSaleId: fsQueued.FlashSale.Id})
	if err != nil {
		t.Fatalf("buyer2 JoinFlashSaleQueue: %v", err)
	}
	if join2.Status != promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_WAITING || join2.Position != 1 {
		t.Fatalf("expected buyer2 WAITING pos=1, got %+v", join2)
	}

	// Cross-user consume using buyer1's token for buyer2 -> FLASH_SALE_ADMISSION_INVALID.
	if _, err := svc.ConsumeFlashSaleAdmission(orderSvcCtx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:           "buyer-2",
		FlashSaleItemIds: []string{regQ.Item.Id},
		AdmissionToken:   join1.AdmissionToken,
	}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "FLASH_SALE_ADMISSION_INVALID") {
		t.Fatalf("cross-user token must fail with FLASH_SALE_ADMISSION_INVALID, got %v", err)
	}

	// Valid consume succeeds ONCE, replay fails.
	okResp, err := svc.ConsumeFlashSaleAdmission(orderSvcCtx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:           "buyer-1",
		FlashSaleItemIds: []string{regQ.Item.Id},
		AdmissionToken:   join1.AdmissionToken,
	})
	if err != nil || !okResp.Admitted || !okResp.QueueRequired || okResp.FlashSaleId != fsQueued.FlashSale.Id {
		t.Fatalf("valid consume failed: resp=%+v err=%v", okResp, err)
	}
	if _, err := svc.ConsumeFlashSaleAdmission(orderSvcCtx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:           "buyer-1",
		FlashSaleItemIds: []string{regQ.Item.Id},
		AdmissionToken:   join1.AdmissionToken,
	}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "FLASH_SALE_ADMISSION_INVALID") {
		t.Fatalf("replayed token must fail with FLASH_SALE_ADMISSION_INVALID, got %v", err)
	}

	// Advance clock 1s -> buyer2 polls GetFlashSaleQueueStatus -> promoted to ADMITTED!
	now = now.Add(1 * time.Second)
	stat2, err := svc.GetFlashSaleQueueStatus(buyer2Ctx, &promotionv1.GetFlashSaleQueueStatusRequest{FlashSaleId: fsQueued.FlashSale.Id})
	if err != nil || stat2.Status != promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED || stat2.AdmissionToken == "" {
		t.Fatalf("expected buyer2 promoted to ADMITTED, got resp=%+v err=%v", stat2, err)
	}

	// End window -> Join returns FLASH_SALE_NOT_ACTIVE, Status returns ENDED.
	if _, err := svc.EndFlashSaleWindow(adminCtx, &promotionv1.EndFlashSaleWindowRequest{WindowId: fsQueued.FlashSale.Id}); err != nil {
		t.Fatalf("EndFlashSaleWindow: %v", err)
	}
	if _, err := svc.JoinFlashSaleQueue(buyer1Ctx, &promotionv1.JoinFlashSaleQueueRequest{FlashSaleId: fsQueued.FlashSale.Id}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "FLASH_SALE_NOT_ACTIVE") {
		t.Fatalf("join after end: want FLASH_SALE_NOT_ACTIVE, got %v", err)
	}
	endedStat, err := svc.GetFlashSaleQueueStatus(buyer1Ctx, &promotionv1.GetFlashSaleQueueStatusRequest{FlashSaleId: fsQueued.FlashSale.Id})
	if err != nil || endedStat.Status != promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ENDED {
		t.Fatalf("status after end: want ENDED, got resp=%+v err=%v", endedStat, err)
	}
}

func TestB22_VoucherNewUserOnly_SaveListPreviewReserveAndFailClosed(t *testing.T) {
	svc, _, _ := setupService(t)
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })

	prodClient := &stubPromoProductClient{
		skus: map[string]*productv1.SKU{
			"sku-1": {
				Id: "sku-1", ProductId: "prod-1", ShopId: "shop-1",
				PriceVnd: 200000, IsActive: true, AvailableStock: 50,
			},
		},
	}
	ordClient := &stubOrderClient{
		hasOrder: map[string]bool{
			"old-buyer|shop-1": true,
			"new-buyer|shop-1": false,
		},
	}
	svc.SetProductClient(prodClient)
	svc.SetOrderClient(ordClient)

	sellerCtx := ctxWithRole("seller-1", "seller", "shop-1")
	oldBuyerCtx := ctxWithRole("old-buyer", "buyer", "")
	newBuyerCtx := ctxWithRole("new-buyer", "buyer", "")
	orderSvcCtx := ctxWithService("order-service")

	vResp, err := svc.CreateVoucher(sellerCtx, &promotionv1.CreateVoucherRequest{
		Code:         "WELCOME50K",
		Name:         "Ưu đãi khách mới",
		Scope:        promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP,
		ShopId:       "shop-1",
		DiscountType: promotionv1.DiscountType_DISCOUNT_TYPE_FIXED,
		ValueVnd:     50000,
		MinOrderVnd:  100000,
		Quota:        100,
		PerUserLimit: 1,
		StartsAt:     timestamppb.New(now.Add(-1 * time.Hour)),
		EndsAt:       timestamppb.New(now.Add(24 * time.Hour)),
		NewUserOnly:  true,
	})
	if err != nil {
		t.Fatalf("CreateVoucher: %v", err)
	}
	if !vResp.Voucher.NewUserOnly {
		t.Fatal("expected NewUserOnly=true on created voucher")
	}
	voucherID := vResp.Voucher.Id

	// 1. Existing buyer sees eligible=false, ineligible_reason="VOUCHER_NEW_USER_ONLY" in ListAvailableVouchers.
	listOld, err := svc.ListAvailableVouchers(oldBuyerCtx, &promotionv1.ListAvailableVouchersRequest{
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
		OrderAmountVnd:   200000,
	})
	if err != nil || len(listOld.Vouchers) != 1 {
		t.Fatalf("ListAvailableVouchers old-buyer: resp=%+v err=%v", listOld, err)
	}
	if listOld.Vouchers[0].Eligible || listOld.Vouchers[0].IneligibleReason != "VOUCHER_NEW_USER_ONLY" {
		t.Fatalf("expected old-buyer ineligible VOUCHER_NEW_USER_ONLY, got eligible=%v reason=%q",
			listOld.Vouchers[0].Eligible, listOld.Vouchers[0].IneligibleReason)
	}

	// 2. Existing buyer rejected by SaveVoucher with VOUCHER_NEW_USER_ONLY.
	if _, err := svc.SaveVoucher(oldBuyerCtx, &promotionv1.SaveVoucherRequest{VoucherId: voucherID}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "VOUCHER_NEW_USER_ONLY") {
		t.Fatalf("SaveVoucher old-buyer: want FailedPrecondition VOUCHER_NEW_USER_ONLY, got %v", err)
	}

	// 3. Existing buyer PreviewDiscounts applies 0 discount + VOUCHER_NEW_USER_ONLY warning.
	prevOld, err := svc.PreviewDiscounts(oldBuyerCtx, &promotionv1.PreviewDiscountsRequest{
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
		ShopVoucherIds:   map[string]string{"shop-1": voucherID},
		ShopItems: []*promotionv1.ShopDiscountInput{
			{ShopId: "shop-1", Items: []*promotionv1.DiscountLineItem{{SkuId: "sku-1", Quantity: 1}}},
		},
	})
	if err != nil {
		t.Fatalf("PreviewDiscounts old-buyer: %v", err)
	}
	if prevOld.Breakdown.TotalShopVoucherDiscountVnd != 0 {
		t.Fatalf("expected 0 shop voucher discount for old buyer, got %d", prevOld.Breakdown.TotalShopVoucherDiscountVnd)
	}
	if len(prevOld.Breakdown.Warnings) == 0 || !strings.Contains(prevOld.Breakdown.Warnings[0], "VOUCHER_NEW_USER_ONLY") {
		t.Fatalf("expected VOUCHER_NEW_USER_ONLY warning in preview, got %v", prevOld.Breakdown.Warnings)
	}

	// 4. Existing buyer ReservePromotion rejects with FailedPrecondition VOUCHER_NEW_USER_ONLY.
	if _, err := svc.ReservePromotion(orderSvcCtx, &promotionv1.ReservePromotionRequest{
		OrderId:          "ord-old-1",
		UserId:           "old-buyer",
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
		ShopVoucherIds:   map[string]string{"shop-1": voucherID},
		ShopItems: []*promotionv1.ShopDiscountInput{
			{ShopId: "shop-1", SubtotalVnd: 200000, Items: []*promotionv1.DiscountLineItem{{SkuId: "sku-1", Quantity: 1, UnitPriceVnd: 200000}}},
		},
	}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "VOUCHER_NEW_USER_ONLY") {
		t.Fatalf("ReservePromotion old-buyer: want FailedPrecondition VOUCHER_NEW_USER_ONLY, got %v", err)
	}

	// 5. Order service error -> fail-closed Unavailable on SaveVoucher, Preview, and Reserve;
	// ListAvailableVouchers marks the new_user_only voucher ineligible fail-closed without breaking other vouchers.
	ordClient.err = errors.New("order service down")
	if _, err := svc.SaveVoucher(newBuyerCtx, &promotionv1.SaveVoucherRequest{VoucherId: voucherID}); status.Code(err) != codes.Unavailable {
		t.Fatalf("SaveVoucher on order error: want Unavailable, got %v", err)
	}
	if _, err := svc.PreviewDiscounts(newBuyerCtx, &promotionv1.PreviewDiscountsRequest{
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
		ShopVoucherIds:   map[string]string{"shop-1": voucherID},
		ShopItems: []*promotionv1.ShopDiscountInput{
			{ShopId: "shop-1", Items: []*promotionv1.DiscountLineItem{{SkuId: "sku-1", Quantity: 1}}},
		},
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("PreviewDiscounts on order error: want Unavailable, got %v", err)
	}
	listErrResp, err := svc.ListAvailableVouchers(newBuyerCtx, &promotionv1.ListAvailableVouchersRequest{
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
	})
	if err != nil || len(listErrResp.Vouchers) != 1 || listErrResp.Vouchers[0].Eligible || listErrResp.Vouchers[0].IneligibleReason != "ORDER_HISTORY_CHECK_UNAVAILABLE" {
		t.Fatalf("ListAvailableVouchers on order error: want eligible=false ORDER_HISTORY_CHECK_UNAVAILABLE, got resp=%+v err=%v", listErrResp, err)
	}
	if _, err := svc.ReservePromotion(orderSvcCtx, &promotionv1.ReservePromotionRequest{
		OrderId:          "ord-err-1",
		UserId:           "new-buyer",
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
		ShopVoucherIds:   map[string]string{"shop-1": voucherID},
		ShopItems: []*promotionv1.ShopDiscountInput{
			{ShopId: "shop-1", SubtotalVnd: 200000, Items: []*promotionv1.DiscountLineItem{{SkuId: "sku-1", Quantity: 1, UnitPriceVnd: 200000}}},
		},
	}); status.Code(err) != codes.Unavailable {
		t.Fatalf("ReservePromotion on order error: want Unavailable, got %v", err)
	}
	ordClient.err = nil

	// 6. New buyer succeeds on SaveVoucher, Preview, and Reserve.
	if saveNew, err := svc.SaveVoucher(newBuyerCtx, &promotionv1.SaveVoucherRequest{VoucherId: voucherID}); err != nil || !saveNew.Saved {
		t.Fatalf("SaveVoucher new-buyer failed: resp=%+v err=%v", saveNew, err)
	}
	resNew, err := svc.ReservePromotion(orderSvcCtx, &promotionv1.ReservePromotionRequest{
		OrderId:          "ord-new-1",
		UserId:           "new-buyer",
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
		ShopVoucherIds:   map[string]string{"shop-1": voucherID},
		ShopItems: []*promotionv1.ShopDiscountInput{
			{ShopId: "shop-1", SubtotalVnd: 200000, Items: []*promotionv1.DiscountLineItem{{SkuId: "sku-1", Quantity: 1, UnitPriceVnd: 200000}}},
		},
	})
	if err != nil || !resNew.Reserved || resNew.Breakdown.TotalShopVoucherDiscountVnd != 50000 {
		t.Fatalf("ReservePromotion new-buyer failed: resp=%+v err=%v", resNew, err)
	}

	// 7. After voucher is used, toggling new_user_only in UpdateVoucher is rejected.
	falseVal := false
	if _, err := svc.UpdateVoucher(sellerCtx, &promotionv1.UpdateVoucherRequest{
		VoucherId:   voucherID,
		NewUserOnly: &falseVal,
	}); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("UpdateVoucher changing new_user_only after use: want FailedPrecondition, got %v", err)
	}
}

func TestA07_GetFlashSaleCampaignReport_RBACAndLiveSlots(t *testing.T) {
	svc, _, _ := setupService(t)
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })

	prodClient := &stubPromoProductClient{
		skus: map[string]*productv1.SKU{
			"sku-a": {Id: "sku-a", ProductId: "p-a", ShopId: "shop-1", PriceVnd: 100000, MinPrice_30DVnd: 100000, IsActive: true, AvailableStock: 50},
			"sku-b": {Id: "sku-b", ProductId: "p-b", ShopId: "shop-1", PriceVnd: 200000, MinPrice_30DVnd: 200000, IsActive: true, AvailableStock: 50},
			"sku-c": {Id: "sku-c", ProductId: "p-c", ShopId: "shop-1", PriceVnd: 150000, MinPrice_30DVnd: 150000, IsActive: true, AvailableStock: 50},
			"sku-d": {Id: "sku-d", ProductId: "p-d", ShopId: "shop-1", PriceVnd: 120000, MinPrice_30DVnd: 120000, IsActive: true, AvailableStock: 50},
		},
	}
	svc.SetProductClient(prodClient)

	adminCtx := ctxWithRole("admin-1", "admin", "")
	modCtx := ctxWithRole("mod-1", "moderator", "")
	sellerCtx := ctxWithRole("seller-1", "seller", "shop-1")
	buyerCtx := ctxWithRole("buyer-1", "buyer", "")
	orderSvcCtx := ctxWithService("order-service")

	fsResp, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name:     "Campaign A07",
		StartsAt: timestamppb.New(now.Add(-5 * time.Minute)),
		EndsAt:   timestamppb.New(now.Add(2 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("CreateFlashSale: %v", err)
	}
	fsID := fsResp.FlashSale.Id

	// Register 4 items: 2 approved (10 slots + 20 slots), 1 rejected (5 slots), 1 pending (8 slots).
	reg := func(sku string, price int64, slots int32) string {
		r, rErr := svc.RegisterFlashSaleItem(sellerCtx, &promotionv1.RegisterFlashSaleItemRequest{
			FlashSaleId: fsID, ShopId: "shop-1", SkuId: sku,
			FlashPriceVnd: price, TotalSlots: slots, PerUserLimit: 5,
		})
		if rErr != nil {
			t.Fatalf("RegisterFlashSaleItem %s: %v", sku, rErr)
		}
		return r.Item.Id
	}
	itemA := reg("sku-a", 70000, 10)
	itemB := reg("sku-b", 140000, 20)
	itemC := reg("sku-c", 100000, 5)
	_ = reg("sku-d", 80000, 8) // remains PENDING

	if _, err := svc.ApproveFlashSaleItem(adminCtx, &promotionv1.ApproveFlashSaleItemRequest{ItemId: itemA, Approve: true}); err != nil {
		t.Fatalf("approve A: %v", err)
	}
	if _, err := svc.ApproveFlashSaleItem(adminCtx, &promotionv1.ApproveFlashSaleItemRequest{ItemId: itemB, Approve: true}); err != nil {
		t.Fatalf("approve B: %v", err)
	}
	if _, err := svc.ApproveFlashSaleItem(adminCtx, &promotionv1.ApproveFlashSaleItemRequest{ItemId: itemC, Approve: false, Reason: "low margin"}); err != nil {
		t.Fatalf("reject C: %v", err)
	}

	// Reserve 3 slots of itemA.
	if _, err := svc.ReservePromotion(orderSvcCtx, &promotionv1.ReservePromotionRequest{
		OrderId:          "ord-a07-1",
		UserId:           "buyer-1",
		SalesChannel:     domain.SalesChannelStorefront,
		StorefrontShopId: "shop-1",
		ShopItems: []*promotionv1.ShopDiscountInput{
			{ShopId: "shop-1", Items: []*promotionv1.DiscountLineItem{{SkuId: "sku-a", Quantity: 3, FlashSaleItemId: itemA}}},
		},
	}); err != nil {
		t.Fatalf("ReservePromotion itemA: %v", err)
	}

	// RBAC checks.
	if _, err := svc.GetFlashSaleCampaignReport(buyerCtx, &promotionv1.GetFlashSaleCampaignReportRequest{FlashSaleId: fsID}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("buyer report: want PermissionDenied, got %v", err)
	}
	if _, err := svc.GetFlashSaleCampaignReport(sellerCtx, &promotionv1.GetFlashSaleCampaignReportRequest{FlashSaleId: fsID}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("seller report: want PermissionDenied, got %v", err)
	}
	if _, err := svc.GetFlashSaleCampaignReport(orderSvcCtx, &promotionv1.GetFlashSaleCampaignReportRequest{FlashSaleId: fsID}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token report: want PermissionDenied, got %v", err)
	}
	if _, err := svc.GetFlashSaleCampaignReport(modCtx, &promotionv1.GetFlashSaleCampaignReportRequest{FlashSaleId: "does-not-exist"}); status.Code(err) != codes.NotFound {
		t.Fatalf("missing campaign report: want NotFound, got %v", err)
	}

	// Moderator (has flash_sales.read) gets exact campaign report.
	rep, err := svc.GetFlashSaleCampaignReport(modCtx, &promotionv1.GetFlashSaleCampaignReportRequest{FlashSaleId: fsID})
	if err != nil {
		t.Fatalf("GetFlashSaleCampaignReport: %v", err)
	}
	if rep.TotalItems != 4 || rep.ApprovedItems != 2 {
		t.Fatalf("want total_items=4 approved_items=2, got total=%d approved=%d", rep.TotalItems, rep.ApprovedItems)
	}
	if rep.TotalSlots != 30 || rep.SoldSlots != 3 || rep.RemainingSlots != 27 {
		t.Fatalf("want slots total=30 sold=3 rem=27, got total=%d sold=%d rem=%d", rep.TotalSlots, rep.SoldSlots, rep.RemainingSlots)
	}
	if len(rep.Items) != 4 {
		t.Fatalf("expected 4 items in report, got %d", len(rep.Items))
	}
	foundA := false
	for _, it := range rep.Items {
		if it.ItemId == itemA {
			foundA = true
			if it.SoldSlots != 3 || it.RemainingSlots != 7 {
				t.Fatalf("itemA: want sold=3 rem=7, got sold=%d rem=%d", it.SoldSlots, it.RemainingSlots)
			}
		}
	}
	if !foundA {
		t.Fatal("itemA missing from report")
	}
}

func TestS18_PriceInflationViolation_AndOutboxShopDiscountChanged(t *testing.T) {
	svc, mem, _ := setupService(t)
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })

	prodClient := &stubPromoProductClient{
		skus: map[string]*productv1.SKU{
			"sku-inflated": {
				Id: "sku-inflated", ProductId: "prod-1", ShopId: "shop-1",
				PriceVnd: 250000, MinPrice_30DVnd: 180000, IsActive: true, AvailableStock: 20,
			},
			"sku-clean": {
				Id: "sku-clean", ProductId: "prod-1", ShopId: "shop-1",
				PriceVnd: 200000, MinPrice_30DVnd: 200000, IsActive: true, AvailableStock: 20,
			},
		},
	}
	usrClient := &stubUserClient{}
	triggered := 0
	svc.SetProductClient(prodClient)
	svc.SetUserClient(usrClient)
	svc.SetOutboxTrigger(func() { triggered++ })

	sellerCtx := ctxWithRole("seller-1", "seller", "shop-1")

	// 1. Inflated SKU creates active program -> records PRICE_INFLATION violation + emits ACTIVATED outbox event.
	resp, err := svc.CreateShopDiscountProgram(sellerCtx, &promotionv1.CreateShopDiscountProgramRequest{
		ShopId:   "shop-1",
		Name:     "Sale Cuối Năm",
		StartsAt: timestamppb.New(now.Add(-1 * time.Minute)),
		EndsAt:   timestamppb.New(now.Add(2 * time.Hour)),
		Items: []*promotionv1.ShopDiscountProgramItemInput{
			{SkuId: "sku-inflated", DiscountedPriceVnd: 190000},
			{SkuId: "sku-clean", DiscountedPriceVnd: 150000},
		},
	})
	if err != nil {
		t.Fatalf("CreateShopDiscountProgram: %v", err)
	}
	if len(usrClient.records) != 1 {
		t.Fatalf("expected 1 PRICE_INFLATION violation call, got %d", len(usrClient.records))
	}
	rec := usrClient.records[0]
	if rec.shopID != "shop-1" || rec.kind != "PRICE_INFLATION" || rec.refType != "shop_discount_program" || rec.refID != resp.Program.Id {
		t.Fatalf("unexpected violation payload: %+v", rec)
	}
	if triggered == 0 {
		t.Fatal("expected outbox trigger callback to fire")
	}

	// Verify outbox event carries lowest effective_price_vnd (150000 / 200000) for prod-1.
	pending := mem.PendingOutboxEvents()
	if len(pending) != 1 {
		t.Fatalf("expected 1 outbox event, got %d", len(pending))
	}
	if pending[0].EventType != events.SubjectShopDiscountChanged || pending[0].AggregateID != resp.Program.Id {
		t.Fatalf("unexpected outbox metadata: %+v", pending[0])
	}
	var p1 domain.ShopDiscountChangedPayload
	if err := json.Unmarshal(pending[0].PayloadJSON, &p1); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if p1.Action != "ACTIVATED" || p1.Version != 1 || len(p1.Products) != 1 ||
		p1.Products[0].ProductID != "prod-1" || p1.Products[0].EffectivePriceVND != 150000 || p1.Products[0].OriginalPriceVND != 200000 {
		t.Fatalf("unexpected ACTIVATED payload: %+v", p1)
	}

	// 2. When user service fails on RecordShopViolation, UpdateShopDiscountProgram STILL succeeds (non-blocking).
	usrClient.err = errors.New("user service unavailable")
	if _, err := svc.UpdateShopDiscountProgram(sellerCtx, &promotionv1.UpdateShopDiscountProgramRequest{
		ProgramId:    resp.Program.Id,
		ReplaceItems: true,
		Items: []*promotionv1.ShopDiscountProgramItemInput{
			{SkuId: "sku-inflated", DiscountedPriceVnd: 185000},
		},
	}); err != nil {
		t.Fatalf("UpdateShopDiscountProgram must not block on RecordShopViolation failure: %v", err)
	}
	if len(usrClient.records) != 2 {
		t.Fatalf("expected second RecordShopViolation attempt, got %d", len(usrClient.records))
	}
	usrClient.err = nil

	// 3. Ending program emits ENDED with effective_price_vnd=0, original_price_vnd=0.
	if _, err := svc.EndShopDiscountProgram(sellerCtx, &promotionv1.EndShopDiscountProgramRequest{
		ProgramId: resp.Program.Id,
	}); err != nil {
		t.Fatalf("EndShopDiscountProgram: %v", err)
	}
	pending = mem.PendingOutboxEvents()
	if len(pending) != 3 {
		t.Fatalf("expected 3 outbox events (ACTIVATED, UPDATED, ENDED), got %d", len(pending))
	}
	var p3 domain.ShopDiscountChangedPayload
	if err := json.Unmarshal(pending[2].PayloadJSON, &p3); err != nil {
		t.Fatalf("unmarshal ENDED payload: %v", err)
	}
	if p3.Action != "ENDED" || p3.Version != 3 || len(p3.Products) != 1 ||
		p3.Products[0].EffectivePriceVND != 0 || p3.Products[0].OriginalPriceVND != 0 {
		t.Fatalf("unexpected ENDED payload: %+v", p3)
	}

	// 4. Scheduled clean program does NOT record violation or emit outbox on create; sweeper activates & ends it.
	schedResp, err := svc.CreateShopDiscountProgram(sellerCtx, &promotionv1.CreateShopDiscountProgramRequest{
		ShopId:   "shop-1",
		Name:     "Scheduled Clean",
		StartsAt: timestamppb.New(now.Add(10 * time.Minute)),
		EndsAt:   timestamppb.New(now.Add(20 * time.Minute)),
		Items:    []*promotionv1.ShopDiscountProgramItemInput{{SkuId: "sku-clean", DiscountedPriceVnd: 160000}},
	})
	if err != nil {
		t.Fatalf("CreateShopDiscountProgram scheduled: %v", err)
	}
	if len(usrClient.records) != 2 {
		t.Fatalf("clean program must not call RecordShopViolation, got %d", len(usrClient.records))
	}
	if len(mem.PendingOutboxEvents()) != 3 {
		t.Fatalf("scheduled program must not emit outbox before start, got %d", len(mem.PendingOutboxEvents()))
	}

	sweeper := events.NewShopDiscountSweeper(mem, prodClient, nil, nil)
	sweeper.SetClock(func() time.Time { return now.Add(12 * time.Minute) })
	nAct, err := sweeper.SweepOnce(context.Background())
	if err != nil || nAct != 1 {
		t.Fatalf("sweeper activate: n=%d err=%v", nAct, err)
	}
	sweeper.SetClock(func() time.Time { return now.Add(25 * time.Minute) })
	nEnd, err := sweeper.SweepOnce(context.Background())
	if err != nil || nEnd != 1 {
		t.Fatalf("sweeper end: n=%d err=%v", nEnd, err)
	}
	pending = mem.PendingOutboxEvents()
	if len(pending) != 5 {
		t.Fatalf("expected 5 total outbox events after sweep activate+end, got %d", len(pending))
	}
	var pAct, pEnd domain.ShopDiscountChangedPayload
	_ = json.Unmarshal(pending[3].PayloadJSON, &pAct)
	_ = json.Unmarshal(pending[4].PayloadJSON, &pEnd)
	if pAct.ProgramID != schedResp.Program.Id || pAct.Action != "ACTIVATED" || pAct.Products[0].EffectivePriceVND != 160000 {
		t.Fatalf("unexpected swept ACTIVATED event: %+v", pAct)
	}
	if pEnd.ProgramID != schedResp.Program.Id || pEnd.Action != "ENDED" || pEnd.Products[0].EffectivePriceVND != 0 {
		t.Fatalf("unexpected swept ENDED event: %+v", pEnd)
	}
}
