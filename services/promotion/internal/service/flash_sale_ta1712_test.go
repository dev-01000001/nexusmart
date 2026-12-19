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

func TestCreateFlashSale_MinDiscountPercentCap90(t *testing.T) {
	svc, _, _ := setupService(t)
	now := time.Date(2026, 12, 19, 6, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })
	adminCtx := ctxWithRole("admin-1", "admin", "")

	t.Run("rejects 91 percent", func(t *testing.T) {
		_, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
			Name:               "Flash 91",
			StartsAt:           timestamppb.New(now.Add(1 * time.Hour)),
			EndsAt:             timestamppb.New(now.Add(2 * time.Hour)),
			MinDiscountPercent: 91,
		})
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("CreateFlashSale(min_discount_percent=91): want InvalidArgument, got %v", err)
		}
		if !strings.Contains(err.Error(), "0 and 90") {
			t.Fatalf("CreateFlashSale(min_discount_percent=91): error %q must state range 0 and 90", err.Error())
		}
	})

	t.Run("accepts 90 percent", func(t *testing.T) {
		resp, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
			Name:               "Flash 90",
			StartsAt:           timestamppb.New(now.Add(3 * time.Hour)),
			EndsAt:             timestamppb.New(now.Add(4 * time.Hour)),
			MinDiscountPercent: 90,
		})
		if err != nil {
			t.Fatalf("CreateFlashSale(min_discount_percent=90) unexpected error: %v", err)
		}
		if resp.GetFlashSale().GetMinDiscountPercent() != 90 {
			t.Fatalf("CreateFlashSale(min_discount_percent=90): got %d, want 90", resp.GetFlashSale().GetMinDiscountPercent())
		}
	})
}
