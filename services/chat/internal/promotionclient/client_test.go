package promotionclient

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type fakePromotionClient struct {
	promotionv1.PromotionServiceClient
	calls   atomic.Int32
	handler func(ctx context.Context, req *promotionv1.ListAvailableVouchersRequest) (*promotionv1.ListAvailableVouchersResponse, error)
}

func (f *fakePromotionClient) ListAvailableVouchers(
	ctx context.Context,
	in *promotionv1.ListAvailableVouchersRequest,
	_ ...grpc.CallOption,
) (*promotionv1.ListAvailableVouchersResponse, error) {
	f.calls.Add(1)
	return f.handler(ctx, in)
}

func TestVerifyShopVoucher_PublicCallRetryAndValidation(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	endsAt := now.Add(48 * time.Hour)

	fake := &fakePromotionClient{}
	fake.handler = func(ctx context.Context, req *promotionv1.ListAvailableVouchersRequest) (*promotionv1.ListAvailableVouchersResponse, error) {
		if md, ok := metadata.FromOutgoingContext(ctx); ok && len(md.Get("authorization")) > 0 {
			t.Errorf("expected public call without authorization metadata, got %v", md.Get("authorization"))
		}
		if req.GetShopId() != "shop-1" || req.GetScope() != promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP || req.GetSalesChannel() != "STOREFRONT" {
			t.Errorf("unexpected ListAvailableVouchers request: %+v", req)
		}
		if fake.calls.Load() == 1 {
			return nil, status.Error(codes.Unavailable, "transient blip")
		}
		return &promotionv1.ListAvailableVouchersResponse{
			Vouchers: []*promotionv1.Voucher{
				{
					Id:              "v-active",
					Code:            "SALE15",
					Name:            "Giảm 15% đơn mùa đông",
					Scope:           promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP,
					ShopId:          "shop-1",
					DiscountType:    promotionv1.DiscountType_DISCOUNT_TYPE_PERCENT,
					DiscountPercent: 15,
					MaxDiscountVnd:  50000,
					MinOrderVnd:     200000,
					Quota:           100,
					RemainingQuota:  25,
					StartsAt:        timestamppb.New(now.Add(-time.Hour)),
					EndsAt:          timestamppb.New(endsAt),
					IsActive:        true,
					Status:          promotionv1.VoucherStatus_VOUCHER_STATUS_ACTIVE,
				},
				{
					Id:             "v-expired",
					Code:           "OLD10",
					Name:           "Hết hạn",
					Scope:          promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP,
					ShopId:         "shop-1",
					DiscountType:   promotionv1.DiscountType_DISCOUNT_TYPE_FIXED,
					ValueVnd:       10000,
					Quota:          10,
					RemainingQuota: 5,
					StartsAt:       timestamppb.New(now.Add(-48 * time.Hour)),
					EndsAt:         timestamppb.New(now.Add(-time.Minute)),
					IsActive:       true,
					Status:         promotionv1.VoucherStatus_VOUCHER_STATUS_ACTIVE,
				},
				{
					Id:             "v-other-shop",
					Code:           "OTHER",
					Name:           "Shop khác",
					Scope:          promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP,
					ShopId:         "shop-2",
					DiscountType:   promotionv1.DiscountType_DISCOUNT_TYPE_FIXED,
					ValueVnd:       20000,
					Quota:          10,
					RemainingQuota: 5,
					IsActive:       true,
					Status:         promotionv1.VoucherStatus_VOUCHER_STATUS_ACTIVE,
				},
			},
		}, nil
	}

	c := NewWithClient(fake)
	c.baseBackoff = time.Millisecond
	c.nowFn = func() time.Time { return now }

	// Retries transient error and resolves authoritative voucher fields.
	got, err := c.VerifyShopVoucher(context.Background(), "shop-1", "v-active", "sale15")
	if err != nil {
		t.Fatalf("VerifyShopVoucher valid: %v", err)
	}
	if fake.calls.Load() != 2 {
		t.Fatalf("expected 2 attempts (1 retry), got %d", fake.calls.Load())
	}
	if got.ID != "v-active" || got.Code != "SALE15" || got.Title != "Giảm 15% đơn mùa đông" ||
		got.DiscountLabel != "Giảm 15% (tối đa 50.000₫)" || got.MinOrderVND != 200000 ||
		got.EndsAt != endsAt.Format(time.RFC3339) {
		t.Fatalf("unexpected verified voucher: %+v", got)
	}

	// Code mismatch rejected.
	if _, err := c.VerifyShopVoucher(context.Background(), "shop-1", "v-active", "WRONG"); !errors.Is(err, ErrVoucherUnavailable) {
		t.Fatalf("code mismatch: got %v, want ErrVoucherUnavailable", err)
	}
	// Expired voucher rejected.
	if _, err := c.VerifyShopVoucher(context.Background(), "shop-1", "v-expired", "OLD10"); !errors.Is(err, ErrVoucherUnavailable) {
		t.Fatalf("expired voucher: got %v, want ErrVoucherUnavailable", err)
	}
	// Wrong-shop voucher rejected.
	if _, err := c.VerifyShopVoucher(context.Background(), "shop-1", "v-other-shop", "OTHER"); !errors.Is(err, ErrVoucherUnavailable) {
		t.Fatalf("other-shop voucher: got %v, want ErrVoucherUnavailable", err)
	}
}

func TestVerifyShopVoucher_CircuitBreaker(t *testing.T) {
	fake := &fakePromotionClient{
		handler: func(_ context.Context, _ *promotionv1.ListAvailableVouchersRequest) (*promotionv1.ListAvailableVouchersResponse, error) {
			return nil, status.Error(codes.Unavailable, "down")
		},
	}
	c := NewWithClient(fake)
	c.baseBackoff = time.Millisecond
	c.maxAttempts = 1
	c.maxFailures = 2

	for i := 0; i < 2; i++ {
		if _, err := c.VerifyShopVoucher(context.Background(), "shop-1", "v-1", ""); err == nil {
			t.Fatalf("attempt %d: expected error", i+1)
		}
	}
	if _, err := c.VerifyShopVoucher(context.Background(), "shop-1", "v-1", ""); !errors.Is(err, ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen, got %v", err)
	}
	if fake.calls.Load() != 2 {
		t.Fatalf("circuit open should skip upstream call; got %d calls", fake.calls.Load())
	}
}
