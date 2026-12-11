package store

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
)

// TestPostgresTronBo_0912_AllNewMigrationsAndQueries exercises migrations 0024..0026 and all
// new PostgresStore queries (B09/A05 exchange & evidence_keys, SHIP08 return fee flags, B22
// HasBuyerNonCancelledOrders, B26 surcharge & PENDING supersede & KeepShipment, A14 filters,
// A07 flash sale stats, A06 daily rollups). Auto-skips when TEST_ORDER_DB_URL is unset.
func TestPostgresTronBo_0912_AllNewMigrationsAndQueries(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 11, 3, 0, 0, 0, time.UTC)

	addrBytes, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Nguyen Van A",
		RecipientPhone: "+84 912-345-678",
		ProvinceCode:   "79",
		ProvinceName:   "TP. Ho Chi Minh",
		WardCode:       "26734",
		WardName:       "Ben Nghe",
		StreetAddress:  "123 Le Loi",
	})
	newAddrBytes, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName:  "Nguyen Van A",
		RecipientPhone: "0912345678",
		ProvinceCode:   "01",
		ProvinceName:   "Ha Noi",
		WardCode:       "00001",
		WardName:       "Hoan Kiem",
		StreetAddress:  "88 Trang Tien",
	})

	// 1. Seed a delivered order, create EXCHANGE return with evidence_keys, transition to EXCHANGED, check replacement order & fee pending queue.
	grp1 := uuid.NewString()
	ord1 := uuid.NewString()
	if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID:               grp1,
		BuyerID:          "buyer-pg-1",
		IdempotencyKey:   "idem-pg-1",
		RequestHash:      "hash-1",
		Status:           "IN_PROGRESS",
		PaymentMethod:    "VIETQR",
		TotalPayableVND:  230000,
		SalesChannel:     "STOREFRONT",
		StorefrontShopID: "shop-pg-1",
	}); err != nil {
		t.Fatalf("CreateCheckoutGroup: %v", err)
	}
	if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
		CheckoutGroupID: grp1,
		Orders: []NewOrderRecord{{
			Order: db.InsertOrderParams{
				ID:                  ord1,
				OrderCode:           "NM-20261211-PG0001",
				CheckoutGroupID:     grp1,
				BuyerID:             "buyer-pg-1",
				ShopID:              "shop-pg-1",
				Status:              "DELIVERED",
				PaymentMethod:       "VIETQR",
				PaymentID:           "pay-pg-1",
				PaymentStatus:       "SUCCEEDED",
				SubtotalVND:         200000,
				ShippingFeeVND:      30000,
				CommissionVND:       10000,
				TotalPayableVND:     230000,
				CarrierCode:         "ghn",
				ServiceCode:         "standard",
				ShippingAddressJSON: addrBytes,
				SalesChannel:        "STOREFRONT",
				StorefrontShopID:    "shop-pg-1",
				PickupProvinceCode:  "79",
				PickupWardCode:      "26734",
			},
			Items: []db.InsertOrderItemParams{{
				ID:                    uuid.NewString(),
				OrderID:               ord1,
				SKUID:                 "sku-pg-1",
				ProductID:             "prod-pg-1",
				ProductName:           "Product PG",
				SKUName:               "Size M",
				UnitPriceVND:          250000,
				EffectiveUnitPriceVND: 200000,
				Quantity:              1,
				LineTotalVND:          200000,
				WeightGrams:           500,
				FlashSaleItemID:       "fsi-pg-1",
			}},
		}},
	}); err != nil {
		t.Fatalf("PersistCheckoutBatch: %v", err)
	}

	// B22 HasBuyerNonCancelledOrders.
	hasOrd, err := st.HasBuyerNonCancelledOrders(ctx, "buyer-pg-1", "shop-pg-1")
	if err != nil || !hasOrd {
		t.Fatalf("HasBuyerNonCancelledOrders(shop-pg-1) = (%v, %v), want true", hasOrd, err)
	}
	hasOther, err := st.HasBuyerNonCancelledOrders(ctx, "buyer-pg-1", "shop-other")
	if err != nil || hasOther {
		t.Fatalf("HasBuyerNonCancelledOrders(shop-other) = (%v, %v), want false", hasOther, err)
	}

	// A14 ListOrdersWithFilter (amount_vnd, buyer_phone_suffix, order_code_prefix).
	listRes, err := st.ListOrdersWithFilter(ctx, OrderListFilter{
		AmountVND:        230000,
		BuyerPhoneSuffix: "345678",
		OrderCodePrefix:  "nm-20261211-pg",
		Limit:            10,
	})
	if err != nil || listRes.Total != 1 || listRes.Orders[0].Order.ID != ord1 || listRes.Orders[0].Order.PaymentID != "pay-pg-1" {
		t.Fatalf("A14 ListOrdersWithFilter = (%+v, %v), want ord1", listRes, err)
	}

	// A07 GetFlashSaleOrderStats.
	fsStats, err := st.GetFlashSaleOrderStats(ctx, []string{"fsi-pg-1"})
	if err != nil || fsStats.OrdersCount != 1 || fsStats.UnitsSold != 1 || fsStats.GrossVND != 200000 ||
		fsStats.NetVND != 200000 || fsStats.UniqueBuyers != 1 || fsStats.SubsidyVND != 50000 {
		t.Fatalf("A07 GetFlashSaleOrderStats = (%+v, %v)", fsStats, err)
	}

	// B09/A05 Exchange + Evidence Keys + SHIP08 Return Fee.
	retID := uuid.NewString()
	evKeysJSON := []byte(`["evidence/` + ord1 + `/` + stringsRepeat("a", 64) + `.jpg"]`)
	if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
		OrderID:          ord1,
		BuyerID:          "buyer-pg-1",
		ShopID:           "shop-pg-1",
		ReturnRequestID:  retID,
		ReturnType:       "EXCHANGE",
		ExchangeSKUID:    "sku-pg-1-alt",
		Reason:           "Đổi size L",
		EvidenceURLsJSON: []byte("[]"),
		EvidenceKeysJSON: evKeysJSON,
		RefundAmountVND:  230000,
		ActorID:          "buyer-pg-1",
		ActorRole:        "buyer",
	}); err != nil {
		t.Fatalf("TransitionOrderReturnRequested: %v", err)
	}
	// Set a return fee directly to exercise SHIP08 pending fee query on EXCHANGED.
	if _, err := pool.Exec(ctx, `UPDATE return_requests SET return_fee_vnd = 25000, return_fee_bearer = 'SELLER' WHERE id = $1`, retID); err != nil {
		t.Fatalf("set return_fee_vnd: %v", err)
	}
	replGroupID := uuid.NewString()
	replOrderID := uuid.NewString()
	exchRes, err := st.TransitionReturnExchange(ctx, ReturnExchangeParams{
		ReturnRequestID:      retID,
		ExpectedStatus:       orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		ExchangeSKUID:        "sku-pg-1-alt",
		ReplacementGroupID:   replGroupID,
		ReplacementOrderID:   replOrderID,
		ReplacementOrderCode: "NM-20261211-REPL01",
		ReplacementItem: db.InsertOrderItemParams{
			ID:          uuid.NewString(),
			OrderID:     replOrderID,
			SKUID:       "sku-pg-1-alt",
			ProductID:   "prod-pg-1",
			ProductName: "Product PG",
			SKUName:     "Size L",
			Quantity:    1,
			WeightGrams: 500,
		},
		ActorID:   "seller-pg-1",
		ActorRole: "seller",
		Note:      "Đồng ý đổi hàng",
		BuildCompletedOutboxFn: func(o db.Order) (db.InsertOutboxEventParams, error) {
			b, _ := json.Marshal(events.OrderCompletedPayload{OrderID: o.ID, ShopID: o.ShopID, BuyerID: o.BuyerID})
			return db.InsertOutboxEventParams{ID: uuid.NewString(), EventType: events.SubjectOrderCompleted, PayloadJSON: b}, nil
		},
		Now: now,
	})
	if err != nil {
		t.Fatalf("TransitionReturnExchange: %v", err)
	}
	if exchRes.Return.Request.Status != "EXCHANGED" ||
		exchRes.Return.Request.ReplacementOrderID != replOrderID ||
		exchRes.ReplacementOrder.Order.ReplacementForOrderID != ord1 ||
		exchRes.ReplacementOrder.Order.TotalPayableVND != 0 ||
		exchRes.ReplacementOrder.Order.SalesChannel != "STOREFRONT" {
		t.Fatalf("unexpected TransitionReturnExchange result: %+v", exchRes)
	}

	// SHIP08 FindReturnsPendingFeeRecord -> MarkReturnFeeRecorded.
	pendingFees, err := st.FindReturnsPendingFeeRecord(ctx, 10)
	if err != nil || len(pendingFees) != 1 || pendingFees[0] != retID {
		t.Fatalf("FindReturnsPendingFeeRecord = (%v, %v), want [%s]", pendingFees, err, retID)
	}
	if err := st.MarkReturnFeeRecorded(ctx, retID); err != nil {
		t.Fatalf("MarkReturnFeeRecorded: %v", err)
	}
	pendingFees2, err := st.FindReturnsPendingFeeRecord(ctx, 10)
	if err != nil || len(pendingFees2) != 0 {
		t.Fatalf("after MarkReturnFeeRecorded want empty, got (%v, %v)", pendingFees2, err)
	}

	// 2. B26 Surcharge payment save (ReleaseLease=true) + lookup by surcharge payment ID + PENDING address change with KeepLease + ApplyAddressChangeToOrder.
	grp2 := uuid.NewString()
	ord2 := uuid.NewString()
	if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID:              grp2,
		BuyerID:         "buyer-pg-2",
		IdempotencyKey:  "idem-pg-2",
		RequestHash:     "hash-2",
		Status:          "IN_PROGRESS",
		PaymentMethod:   "VIETQR",
		TotalPayableVND: 130000,
		SalesChannel:    "MARKETPLACE",
	}); err != nil {
		t.Fatalf("CreateCheckoutGroup #2: %v", err)
	}
	if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
		CheckoutGroupID: grp2,
		Orders: []NewOrderRecord{{
			Order: db.InsertOrderParams{
				ID:                  ord2,
				OrderCode:           "NM-20261211-PG0002",
				CheckoutGroupID:     grp2,
				BuyerID:             "buyer-pg-2",
				ShopID:              "shop-pg-1",
				Status:              "PENDING",
				PaymentMethod:       "VIETQR",
				PaymentID:           "pay-pg-old",
				PaymentStatus:       "PENDING",
				SubtotalVND:         100000,
				ShippingFeeVND:      30000,
				TotalPayableVND:     130000,
				CarrierCode:         "ghn",
				ServiceCode:         "standard",
				ShippingAddressJSON: addrBytes,
				SalesChannel:        "MARKETPLACE",
			},
		}},
	}); err != nil {
		t.Fatalf("PersistCheckoutBatch #2: %v", err)
	}
	openRes, err := st.OpenOrderAddressChange(ctx, OpenAddressChangeParams{
		OrderID:                   ord2,
		BuyerID:                   "buyer-pg-2",
		IdempotencyKey:            "idem-addr-pg-1",
		RequestHash:               "addr-hash-1",
		NewAddressJSON:            newAddrBytes,
		CarrierCode:               "ghn",
		ServiceCode:               "standard",
		ExpectedOldShippingFeeVND: 30000,
		ExpectedOldTotalPayable:   130000,
		NewShippingFeeVND:         50000,
		AppliedShippingFeeVND:     50000,
		NewTotalPayableVND:        150000,
		FeeAdjusted:               true,
		AllowPending:              true,
		ClaimToken:                "tok-pg-1",
		LeaseDuration:             30 * time.Second,
		Now:                       now,
	})
	if err != nil {
		t.Fatalf("OpenOrderAddressChange(PENDING): %v", err)
	}
	exp := now.Add(15 * time.Minute)
	savedCh, err := st.SaveAddressChangeSurchargePayment(ctx, SaveAddressChangeSurchargeParams{
		ChangeID:                 openRes.Change.ID,
		OrderID:                  ord2,
		ExpectedClaimToken:       "tok-pg-1",
		SurchargePaymentID:       "pay-pg-new",
		SurchargePaymentMethod:   "VIETQR",
		SurchargeQRURL:           "https://qr/new",
		SurchargeExpiresAt:       &exp,
		SetOrderPendingPaymentID: false,
		ReleaseLease:             false,
		Now:                      now,
	})
	if err != nil || savedCh.ClaimToken != "tok-pg-1" {
		t.Fatalf("SaveAddressChangeSurchargePayment(ReleaseLease=false) must preserve claim_token: ch=%+v err=%v", savedCh, err)
	}
	foundByPay, err := st.GetOrderAddressChangeBySurchargePaymentID(ctx, "pay-pg-new")
	if err != nil || foundByPay.ID != openRes.Change.ID {
		t.Fatalf("GetOrderAddressChangeBySurchargePaymentID = (%+v, %v)", foundByPay, err)
	}
	newGrpTotal := int64(150000)
	applyRes, err := st.ApplyAddressChangeToOrder(ctx, ApplyAddressChangeParams{
		ChangeID:                    openRes.Change.ID,
		OrderID:                     ord2,
		ClaimToken:                  "tok-pg-1",
		LeaseDuration:               30 * time.Second,
		PendingPaymentID:            "pay-pg-new",
		PendingPaymentQRURL:         "https://qr/new",
		PendingGroupTotalPayableVND: &newGrpTotal,
		Now:                         now,
	})
	if err != nil || applyRes.Aborted || applyRes.Order.Order.PaymentID != "pay-pg-new" ||
		applyRes.Order.Order.TotalPayableVND != 150000 || applyRes.Change.State != AddressChangeStateCompleted {
		t.Fatalf("ApplyAddressChangeToOrder(PENDING) = (%+v, %v)", applyRes, err)
	}

	// 3. A06 Daily Rollup refresh & long-range report query on real Postgres.
	// Backdate ord1 to VN 2025-11-02 (UTC 2025-11-01 18:00).
	pastTS := time.Date(2025, 11, 1, 18, 0, 0, 0, time.UTC)
	if _, err := pool.Exec(ctx, `UPDATE orders SET created_at = $1, completed_at = $1 WHERE id = $2`, pastTS, ord1); err != nil {
		t.Fatalf("backdate ord1: %v", err)
	}
	earliest, err := st.GetEarliestOrderDateVN(ctx)
	if err != nil || earliest != "2025-11-02" {
		t.Fatalf("GetEarliestOrderDateVN = (%q, %v), want 2025-11-02", earliest, err)
	}
	dayStart := time.Date(2025, 11, 1, 17, 0, 0, 0, time.UTC) // 2025-11-02 00:00 +07
	dayEnd := dayStart.Add(24 * time.Hour)
	if err := st.RefreshOrderDailyRollupForDate(ctx, "2025-11-02", dayStart, dayEnd, true); err != nil {
		t.Fatalf("RefreshOrderDailyRollupForDate: %v", err)
	}
	fin, err := st.ListFinalizedRollupDates(ctx, "2025-11-01", "2025-11-30")
	if err != nil || len(fin) != 1 || fin[0] != "2025-11-02" {
		t.Fatalf("ListFinalizedRollupDates = (%v, %v), want [2025-11-02]", fin, err)
	}
	todayStart := time.Date(2026, 12, 10, 17, 0, 0, 0, time.UTC) // 2026-12-11 00:00 +07
	repData, err := st.QueryPlatformReportFromRollups(ctx, PlatformRollupReportParams{
		FromDate:   "2025-11-01",
		ToDate:     "2026-12-11",
		TodayDate:  "2026-12-11",
		StartTS:    time.Date(2025, 10, 31, 17, 0, 0, 0, time.UTC),
		EndTS:      todayStart.Add(24 * time.Hour),
		TodayStart: todayStart,
		TodayEnd:   todayStart.Add(24 * time.Hour),
		TopLimit:   10,
	})
	if err != nil {
		t.Fatalf("QueryPlatformReportFromRollups: %v", err)
	}
	if len(repData.CreatedDaily) == 0 || repData.CreatedDaily[0].Date != "2025-11-02" || repData.CreatedDaily[0].GMVVND != 230000 {
		t.Fatalf("unexpected rollup report data: %+v", repData)
	}
}

func stringsRepeat(s string, n int) string {
	out := make([]byte, 0, len(s)*n)
	for i := 0; i < n; i++ {
		out = append(out, s...)
	}
	return string(out)
}
