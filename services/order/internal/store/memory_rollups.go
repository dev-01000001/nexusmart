package store

import (
	"context"
	"math/big"
	"sort"
	"strings"
	"time"

	"github.com/nexusmart/core/services/order/internal/db"
)

func (m *MemoryStore) HasBuyerNonCancelledOrders(_ context.Context, buyerID, shopID string) (bool, error) {
	bID := strings.TrimSpace(buyerID)
	sID := strings.TrimSpace(shopID)
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, ord := range m.orders {
		if ord.BuyerID != bID {
			continue
		}
		if sID != "" && ord.ShopID != sID {
			continue
		}
		if ord.Status != "CANCELLED" {
			return true, nil
		}
	}
	return false, nil
}

// proratedLineRefundTrunc computes trunc((lineTotal * min(refunded, totalPayable)) / totalPayable)
// using arbitrary-precision integer math to mirror the Postgres numeric calculation without overflow.
func proratedLineRefundTrunc(lineTotal, refunded, totalPayable int64) int64 {
	if lineTotal <= 0 || refunded <= 0 || totalPayable <= 0 {
		return 0
	}
	effRefund := min64(refunded, totalPayable)
	num := new(big.Int).Mul(big.NewInt(lineTotal), big.NewInt(effRefund))
	q := new(big.Int).Quo(num, big.NewInt(totalPayable))
	return min64(lineTotal, q.Int64())
}

func (m *MemoryStore) GetFlashSaleOrderStats(_ context.Context, flashSaleItemIDs []string) (*FlashSaleOrderStatsData, error) {
	out := &FlashSaleOrderStatsData{
		Items: []FlashSaleItemOrderStatData{},
	}
	if len(flashSaleItemIDs) == 0 {
		return out, nil
	}
	target := make(map[string]struct{}, len(flashSaleItemIDs))
	for _, id := range flashSaleItemIDs {
		target[id] = struct{}{}
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	type itemAcc struct {
		stat     FlashSaleItemOrderStatData
		orderIDs map[string]struct{}
	}
	byItem := make(map[string]*itemAcc)
	totalOrders := make(map[string]struct{})
	uniqueBuyers := make(map[string]struct{})

	for _, ord := range m.orders {
		if ord.Status == "PENDING" {
			continue
		}
		isActive := ord.Status != "CANCELLED" && ord.Status != "RETURNED"
		for _, it := range m.items[ord.ID] {
			if _, ok := target[it.FlashSaleItemID]; !ok {
				continue
			}
			acc := byItem[it.FlashSaleItemID]
			if acc == nil {
				acc = &itemAcc{
					stat: FlashSaleItemOrderStatData{
						FlashSaleItemID: it.FlashSaleItemID,
						SKUID:           it.SKUID,
					},
					orderIDs: make(map[string]struct{}),
				}
				byItem[it.FlashSaleItemID] = acc
			}
			if it.SKUID > acc.stat.SKUID {
				acc.stat.SKUID = it.SKUID
			}
			acc.stat.GrossVND += it.LineTotalVND
			if isActive {
				totalOrders[ord.ID] = struct{}{}
				uniqueBuyers[ord.BuyerID] = struct{}{}
				acc.orderIDs[ord.ID] = struct{}{}
				acc.stat.UnitsSold += int64(it.Quantity)
				netLine := it.LineTotalVND
				if ord.TotalPayableVND > 0 && ord.RefundedVND > 0 {
					deduct := proratedLineRefundTrunc(it.LineTotalVND, ord.RefundedVND, ord.TotalPayableVND)
					netLine = max64(0, it.LineTotalVND-deduct)
				}
				acc.stat.NetVND += netLine
				if !(ord.TotalPayableVND > 0 && ord.RefundedVND >= ord.TotalPayableVND) {
					acc.stat.SubsidyVND += max64(0, it.UnitPriceVND-it.EffectiveUnitPriceVND) * int64(it.Quantity)
				}
			}
		}
	}

	out.OrdersCount = int64(len(totalOrders))
	out.UniqueBuyers = int64(len(uniqueBuyers))
	out.Items = make([]FlashSaleItemOrderStatData, 0, len(byItem))
	for _, acc := range byItem {
		acc.stat.OrdersCount = int64(len(acc.orderIDs))
		out.UnitsSold += acc.stat.UnitsSold
		out.GrossVND += acc.stat.GrossVND
		out.NetVND += acc.stat.NetVND
		out.SubsidyVND += acc.stat.SubsidyVND
		out.Items = append(out.Items, acc.stat)
	}
	sort.Slice(out.Items, func(i, j int) bool {
		return out.Items[i].FlashSaleItemID < out.Items[j].FlashSaleItemID
	})
	return out, nil
}

func (m *MemoryStore) GetEarliestOrderDateVN(_ context.Context) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var earliest time.Time
	for _, ord := range m.orders {
		t := ord.CreatedAt
		if ord.CompletedAt != nil && ord.CompletedAt.Before(t) {
			t = *ord.CompletedAt
		}
		if earliest.IsZero() || t.Before(earliest) {
			earliest = t
		}
	}
	if earliest.IsZero() {
		return "", nil
	}
	return earliest.In(vnReportLoc).Format("2006-01-02"), nil
}

func (m *MemoryStore) ListFinalizedRollupDates(_ context.Context, fromDate, toDate string) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []string
	for d, finalized := range m.dailyRollupDays {
		if finalized && d >= fromDate && d <= toDate {
			out = append(out, d)
		}
	}
	sort.Strings(out)
	return out, nil
}

func (m *MemoryStore) RefreshOrderDailyRollupForDate(_ context.Context, reportDate string, startTS, endTS time.Time, finalized bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	type key struct {
		shopID       string
		salesChannel string
	}
	byKey := make(map[key]*db.ReportPlatformRollupDailyRow)
	getRow := func(shopID, ch string) *db.ReportPlatformRollupDailyRow {
		if strings.TrimSpace(ch) == "" {
			ch = "MARKETPLACE"
		}
		k := key{shopID: shopID, salesChannel: ch}
		r := byKey[k]
		if r == nil {
			r = &db.ReportPlatformRollupDailyRow{ReportDate: reportDate}
			byKey[k] = r
		}
		return r
	}

	for _, ord := range m.orders {
		if !ord.CreatedAt.Before(startTS) && ord.CreatedAt.Before(endTS) {
			r := getRow(ord.ShopID, ord.SalesChannel)
			r.OrderCount++
			switch ord.Status {
			case "PENDING":
				r.PendingCount++
			case "CONFIRMED":
				r.ConfirmedCount++
			case "PREPARING":
				r.PreparingCount++
			case "SHIPPING":
				r.ShippingCount++
			case "DELIVERED":
				r.DeliveredCount++
			case "COMPLETED":
				r.CompletedStatusCount++
			case "CANCELLED":
				r.CancelledCount++
			case "RETURN_REQUESTED":
				r.ReturnRequestedCount++
			case "RETURNED":
				r.ReturnedCount++
			}
			if ord.Status != "PENDING" && ord.Status != "CANCELLED" && ord.Status != "RETURNED" {
				dPlat := max64(0, ord.PlatformVoucherDiscountVND) + max64(0, ord.FreeshipDiscountVND) + max64(0, ord.CoinsDiscountVND)
				r.GMVVND += ord.TotalPayableVND + dPlat
			}
		}

		if ord.Status == "COMPLETED" && ord.CompletedAt != nil &&
			!ord.CompletedAt.Before(startTS) && ord.CompletedAt.Before(endTS) {
			r := getRow(ord.ShopID, ord.SalesChannel)
			r.CompletedCount++

			rev := max64(0, ord.SubtotalVND-ord.FlashSaleDiscountVND-ord.ShopProgramDiscountVND-ord.ShopVoucherDiscountVND-ord.ShopFreeshipDiscountVND)
			cCat := min64(max64(0, ord.CommissionVND), rev)
			cPay := min64(max64(0, ord.PaymentFeeVND), max64(0, rev-cCat))
			rawNet := rev - cCat - cPay
			refunded := max64(0, ord.RefundedVND)
			pre := min64(max64(0, ord.SettlementRefundedVND), refunded)
			post := refunded - pre

			sellerNetAtSettle := max64(0, rawNet-pre)
			remAfterSeller := max64(0, pre-rawNet)
			payFeeDeduct := min64(remAfterSeller, cPay)
			effPayFee := cPay - payFeeDeduct
			remAfterPayFee := remAfterSeller - payFeeDeduct
			commDeduct := min64(remAfterPayFee, cCat)
			effComm := cCat - commDeduct

			r.NetRevenueVND += sellerNetAtSettle - post
			r.CommissionVND += effComm
			r.PaymentFeeVND += effPayFee
			r.PlatformSubsidyVND += max64(0, rev+max64(0, ord.ShippingFeeVND)-ord.TotalPayableVND)
		}
	}

	rows := make([]db.ReportPlatformRollupDailyRow, 0, len(byKey))
	for _, r := range byKey {
		rows = append(rows, *r)
	}
	m.dailyRollups[reportDate] = rows
	m.dailyRollupDays[reportDate] = m.dailyRollupDays[reportDate] || finalized
	return nil
}

func (m *MemoryStore) QueryPlatformReportFromRollups(ctx context.Context, params PlatformRollupReportParams) (*OrderReportData, error) {
	data := &OrderReportData{
		StatusCounts: make(map[string]int64),
	}
	createdByDate := make(map[string]CreatedDailyStat)
	completedByDate := make(map[string]CompletedDailyStat)

	includeTodayLive := params.TodayDate != "" &&
		params.FromDate <= params.TodayDate &&
		params.ToDate >= params.TodayDate

	rollupToDate := params.ToDate
	if includeTodayLive {
		if t, err := time.Parse("2006-01-02", params.TodayDate); err == nil {
			rollupToDate = t.AddDate(0, 0, -1).Format("2006-01-02")
		}
	}

	m.mu.Lock()
	if params.FromDate <= rollupToDate {
		for d, rows := range m.dailyRollups {
			if d < params.FromDate || d > rollupToDate {
				continue
			}
			var agg db.ReportPlatformRollupDailyRow
			agg.ReportDate = d
			for _, r := range rows {
				agg.OrderCount += r.OrderCount
				agg.PendingCount += r.PendingCount
				agg.ConfirmedCount += r.ConfirmedCount
				agg.PreparingCount += r.PreparingCount
				agg.ShippingCount += r.ShippingCount
				agg.DeliveredCount += r.DeliveredCount
				agg.CompletedStatusCount += r.CompletedStatusCount
				agg.CancelledCount += r.CancelledCount
				agg.ReturnRequestedCount += r.ReturnRequestedCount
				agg.ReturnedCount += r.ReturnedCount
				agg.GMVVND += r.GMVVND
				agg.CompletedCount += r.CompletedCount
				agg.NetRevenueVND += r.NetRevenueVND
				agg.CommissionVND += r.CommissionVND
				agg.PaymentFeeVND += r.PaymentFeeVND
				agg.PlatformSubsidyVND += r.PlatformSubsidyVND
			}
			addRollupStatusCounts(data.StatusCounts, agg)
			if agg.OrderCount > 0 || agg.CancelledCount > 0 || agg.ReturnedCount > 0 || agg.GMVVND > 0 {
				createdByDate[d] = CreatedDailyStat{
					Date:           d,
					OrderCount:     agg.OrderCount,
					CancelledCount: agg.CancelledCount,
					ReturnedCount:  agg.ReturnedCount,
					GMVVND:         agg.GMVVND,
				}
			}
			if agg.CompletedCount > 0 || agg.NetRevenueVND != 0 || agg.CommissionVND != 0 || agg.PaymentFeeVND != 0 || agg.PlatformSubsidyVND != 0 {
				completedByDate[d] = CompletedDailyStat{
					Date:               d,
					CompletedCount:     agg.CompletedCount,
					NetRevenueVND:      agg.NetRevenueVND,
					CommissionVND:      agg.CommissionVND,
					PaymentFeeVND:      agg.PaymentFeeVND,
					PlatformSubsidyVND: agg.PlatformSubsidyVND,
				}
			}
		}
	}
	m.mu.Unlock()

	if includeTodayLive && !params.TodayStart.IsZero() && params.TodayEnd.After(params.TodayStart) {
		todayData, err := m.QueryOrderReport(ctx, OrderReportParams{
			StartTS:  params.TodayStart,
			EndTS:    params.TodayEnd,
			TopLimit: 0,
		})
		if err != nil {
			return nil, err
		}
		for st, cnt := range todayData.StatusCounts {
			data.StatusCounts[st] += cnt
		}
		for _, cr := range todayData.CreatedDaily {
			createdByDate[cr.Date] = cr
		}
		for _, cp := range todayData.CompletedDaily {
			completedByDate[cp.Date] = cp
		}
	}

	fullForTop, err := m.QueryOrderReport(ctx, OrderReportParams{
		StartTS:  params.StartTS,
		EndTS:    params.EndTS,
		TopLimit: params.TopLimit,
	})
	if err != nil {
		return nil, err
	}
	data.TopProducts = fullForTop.TopProducts

	data.CreatedDaily = make([]CreatedDailyStat, 0, len(createdByDate))
	for _, v := range createdByDate {
		data.CreatedDaily = append(data.CreatedDaily, v)
	}
	sort.Slice(data.CreatedDaily, func(i, j int) bool { return data.CreatedDaily[i].Date < data.CreatedDaily[j].Date })

	data.CompletedDaily = make([]CompletedDailyStat, 0, len(completedByDate))
	for _, v := range completedByDate {
		data.CompletedDaily = append(data.CompletedDaily, v)
	}
	sort.Slice(data.CompletedDaily, func(i, j int) bool { return data.CompletedDaily[i].Date < data.CompletedDaily[j].Date })

	return data, nil
}
