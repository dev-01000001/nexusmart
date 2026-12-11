package service_test

import (
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
)

func TestUCB16_ServiceRejoinIssuesNewTokenAndInvalidatesPrevious(t *testing.T) {
	svc, _, _ := setupService(t)
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })
	svc.SetFlashQueueConfig(1, 5, 90)

	adminCtx := ctxWithRole("admin-1", "ADMIN", "")
	sellerCtx := ctxWithRole("seller-1", "SELLER", "shop-1")
	buyerCtx := ctxWithRole("buyer-rejoin", "BUYER", "")
	orderSvcCtx := ctxWithService("order-service")

	fsQueued, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name:         "B16 Rejoin Flash",
		StartsAt:     timestamppb.New(now.Add(-5 * time.Minute)),
		EndsAt:       timestamppb.New(now.Add(1 * time.Hour)),
		QueueEnabled: true,
	})
	if err != nil {
		t.Fatalf("CreateFlashSale: %v", err)
	}
	regQ, err := svc.RegisterFlashSaleItem(sellerCtx, &promotionv1.RegisterFlashSaleItemRequest{
		FlashSaleId:   fsQueued.FlashSale.Id,
		ShopId:        "shop-1",
		SkuId:         "sku-b16-rejoin",
		FlashPriceVnd: 59000,
		TotalSlots:    10,
		PerUserLimit:  2,
	})
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem: %v", err)
	}

	// First join -> ADMITTED with token1.
	join1, err := svc.JoinFlashSaleQueue(buyerCtx, &promotionv1.JoinFlashSaleQueueRequest{FlashSaleId: fsQueued.FlashSale.Id})
	if err != nil {
		t.Fatalf("first JoinFlashSaleQueue: %v", err)
	}
	if join1.Status != promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED || join1.AdmissionToken == "" {
		t.Fatalf("expected ADMITTED with token1, got %+v", join1)
	}

	// Status while admitted -> ADMITTED without issuing token.
	stat, err := svc.GetFlashSaleQueueStatus(buyerCtx, &promotionv1.GetFlashSaleQueueStatusRequest{FlashSaleId: fsQueued.FlashSale.Id})
	if err != nil {
		t.Fatalf("GetFlashSaleQueueStatus: %v", err)
	}
	if stat.Status != promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED || stat.AdmissionToken != "" {
		t.Fatalf("expected ADMITTED with empty token on status poll, got %+v", stat)
	}

	// Second join within 120s -> ADMITTED with a new non-empty token2.
	join2, err := svc.JoinFlashSaleQueue(buyerCtx, &promotionv1.JoinFlashSaleQueueRequest{FlashSaleId: fsQueued.FlashSale.Id})
	if err != nil {
		t.Fatalf("second JoinFlashSaleQueue: %v", err)
	}
	if join2.Status != promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED || join2.AdmissionToken == "" {
		t.Fatalf("expected ADMITTED with new token on second join, got %+v", join2)
	}
	if join2.AdmissionToken == join1.AdmissionToken {
		t.Fatalf("expected second join to rotate token, got identical token")
	}

	// Token1 is now invalid; token2 is accepted once.
	if _, err := svc.ConsumeFlashSaleAdmission(orderSvcCtx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:           "buyer-rejoin",
		FlashSaleItemIds: []string{regQ.Item.Id},
		AdmissionToken:   join1.AdmissionToken,
	}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "FLASH_SALE_ADMISSION_INVALID") {
		t.Fatalf("old token must fail with FLASH_SALE_ADMISSION_INVALID, got %v", err)
	}

	okResp, err := svc.ConsumeFlashSaleAdmission(orderSvcCtx, &promotionv1.ConsumeFlashSaleAdmissionRequest{
		UserId:           "buyer-rejoin",
		FlashSaleItemIds: []string{regQ.Item.Id},
		AdmissionToken:   join2.AdmissionToken,
	})
	if err != nil || !okResp.Admitted || !okResp.QueueRequired {
		t.Fatalf("rotated token consume failed: resp=%+v err=%v", okResp, err)
	}
}
