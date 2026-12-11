package store_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

func TestPGStore_TronBo0912_QueueNewUserCampaignAndOutbox(t *testing.T) {
	st, pool := openTestPGStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	suffix := uuid.NewString()[:8]

	var voucherID, flashSaleID, progID string
	t.Cleanup(func() {
		cleanCtx := context.Background()
		if voucherID != "" {
			_, _ = pool.Exec(cleanCtx, `DELETE FROM vouchers WHERE id = $1`, voucherID)
		}
		if flashSaleID != "" {
			_, _ = pool.Exec(cleanCtx, `DELETE FROM flash_sale_items WHERE flash_sale_id = $1`, flashSaleID)
			_, _ = pool.Exec(cleanCtx, `DELETE FROM flash_sales WHERE id = $1`, flashSaleID)
		}
		if progID != "" {
			_, _ = pool.Exec(cleanCtx, `DELETE FROM outbox_events WHERE aggregate_id = $1`, progID)
			_, _ = pool.Exec(cleanCtx, `DELETE FROM shop_discount_program_items WHERE program_id = $1`, progID)
			_, _ = pool.Exec(cleanCtx, `DELETE FROM shop_discount_programs WHERE id = $1`, progID)
		}
	})

	// 1. B22: vouchers.new_user_only persisted on create & update.
	v, err := st.CreateVoucher(ctx, domain.Voucher{
		Code:         "NEWUSER_" + suffix,
		Name:         "Khách mới",
		Scope:        domain.VoucherScopeShop,
		ShopID:       "shop-tb-" + suffix,
		DiscountType: domain.DiscountTypeFixed,
		ValueVND:     25000,
		MinOrderVND:  100000,
		Quota:        50,
		PerUserLimit: 1,
		StartsAt:     now.Add(-time.Hour),
		EndsAt:       now.Add(24 * time.Hour),
		IsActive:     true,
		Status:       domain.VoucherStatusActive,
		NewUserOnly:  true,
		CreatedBy:    "seller-tb",
	})
	if err != nil || !v.NewUserOnly {
		t.Fatalf("CreateVoucher new_user_only: v=%+v err=%v", v, err)
	}
	voucherID = v.ID
	fetchedV, err := st.GetVoucherByID(ctx, v.ID)
	if err != nil || !fetchedV.NewUserOnly {
		t.Fatalf("GetVoucherByID new_user_only: v=%+v err=%v", fetchedV, err)
	}

	// 2. B16 & A07: flash_sales.queue_enabled + ListAllFlashSaleItemsByCampaign.
	fs, err := st.CreateFlashSale(ctx, domain.FlashSale{
		Name:         "Flash Queue PG " + suffix,
		StartsAt:     now.Add(-5 * time.Minute),
		EndsAt:       now.Add(2 * time.Hour),
		QueueEnabled: true,
		CreatedBy:    "admin-tb",
	})
	if err != nil || !fs.QueueEnabled {
		t.Fatalf("CreateFlashSale queue_enabled: fs=%+v err=%v", fs, err)
	}
	flashSaleID = fs.ID
	fi, err := st.RegisterFlashSaleItem(ctx, domain.FlashSaleItem{
		FlashSaleID:      fs.ID,
		ShopID:           "shop-tb-" + suffix,
		SKUID:            "sku-tb-" + suffix,
		OriginalPriceVND: 200000,
		FlashPriceVND:    120000,
		TotalSlots:       15,
		PerUserLimit:     2,
	}, now)
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem: %v", err)
	}
	allItems, err := st.ListAllFlashSaleItemsByCampaign(ctx, fs.ID)
	if err != nil || len(allItems) != 1 || allItems[0].ID != fi.ID {
		t.Fatalf("ListAllFlashSaleItemsByCampaign: items=%+v err=%v", allItems, err)
	}

	// 3. S18: active shop discount program writes outbox_events in same TX and ProcessPendingOutbox publishes & marks published.
	shopID := "shop-s18-" + suffix
	prodID := "prod-s18-" + suffix
	prog, err := st.CreateShopDiscountProgram(ctx, domain.ShopDiscountProgram{
		ShopID:    shopID,
		Name:      "Discount PG " + suffix,
		StartsAt:  now.Add(-time.Minute),
		EndsAt:    now.Add(2 * time.Hour),
		CreatedBy: "seller-tb",
		Items: []domain.ShopDiscountProgramItem{
			{
				SKUID:              "sku-s18-" + suffix,
				ProductID:          prodID,
				OriginalPriceVND:   250000,
				DiscountedPriceVND: 179000,
				DiscountPercent:    28,
			},
		},
	}, now)
	if err != nil {
		t.Fatalf("CreateShopDiscountProgram: %v", err)
	}
	progID = prog.ID

	var gotPayloads []domain.ShopDiscountChangedPayload
	n, err := st.ProcessPendingOutbox(ctx, 50, func(_ context.Context, ev domain.OutboxEvent) error {
		if ev.EventType == store.SubjectShopDiscountChanged && ev.AggregateID == prog.ID {
			var p domain.ShopDiscountChangedPayload
			if uErr := json.Unmarshal(ev.PayloadJSON, &p); uErr != nil {
				return uErr
			}
			gotPayloads = append(gotPayloads, p)
		}
		return nil
	})
	if err != nil || n == 0 || len(gotPayloads) != 1 {
		t.Fatalf("ProcessPendingOutbox: n=%d payloads=%+v err=%v", n, gotPayloads, err)
	}
	if gotPayloads[0].Action != "ACTIVATED" || gotPayloads[0].Products[0].EffectivePriceVND != 179000 {
		t.Fatalf("unexpected outbox payload: %+v", gotPayloads[0])
	}
}
