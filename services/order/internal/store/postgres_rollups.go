package store

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/nexusmart/core/services/order/internal/db"
)

func (s *PostgresStore) HasBuyerNonCancelledOrders(ctx context.Context, buyerID, shopID string) (bool, error) {
	return s.queries.HasBuyerNonCancelledOrders(ctx, db.HasBuyerNonCancelledOrdersParams{
		BuyerID: strings.TrimSpace(buyerID),
		ShopID:  strings.TrimSpace(shopID),
	})
}

func (s *PostgresStore) GetFlashSaleOrderStats(ctx context.Context, flashSaleItemIDs []string) (*FlashSaleOrderStatsData, error) {
	out := &FlashSaleOrderStatsData{
		Items: []FlashSaleItemOrderStatData{},
	}
	if len(flashSaleItemIDs) == 0 {
		return out, nil
	}
	summary, err := s.queries.GetFlashSaleOrderSummaryStats(ctx, flashSaleItemIDs)
	if err != nil {
		return nil, err
	}
	rows, err := s.queries.GetFlashSaleOrderItemStats(ctx, flashSaleItemIDs)
	if err != nil {
		return nil, err
	}
	out.OrdersCount = summary.OrdersCount
	out.UniqueBuyers = summary.UniqueBuyers
	out.Items = make([]FlashSaleItemOrderStatData, 0, len(rows))
	for _, r := range rows {
		out.UnitsSold += r.UnitsSold
		out.GrossVND += r.GrossVND
		out.NetVND += r.NetVND
		out.SubsidyVND += r.SubsidyVND
		out.Items = append(out.Items, FlashSaleItemOrderStatData{
			FlashSaleItemID: r.FlashSaleItemID,
			SKUID:           r.SKUID,
			OrdersCount:     r.OrdersCount,
			UnitsSold:       r.UnitsSold,
			GrossVND:        r.GrossVND,
			NetVND:          r.NetVND,
			SubsidyVND:      r.SubsidyVND,
		})
	}
	return out, nil
}

func (s *PostgresStore) GetEarliestOrderDateVN(ctx context.Context) (string, error) {
	return s.queries.GetEarliestOrderDateVN(ctx)
}

func (s *PostgresStore) ListFinalizedRollupDates(ctx context.Context, fromDate, toDate string) ([]string, error) {
	return s.queries.ListFinalizedRollupDates(ctx, db.ListFinalizedRollupDatesParams{
		FromDate: fromDate,
		ToDate:   toDate,
	})
}

// RefreshOrderDailyRollupForDate atomically recomputes one Vietnam calendar day in order_daily_rollups
// and records its finalized marker in order_daily_rollup_days (UC-A06).
func (s *PostgresStore) RefreshOrderDailyRollupForDate(ctx context.Context, reportDate string, startTS, endTS time.Time, finalized bool) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin rollup refresh tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	if err := q.DeleteOrderDailyRollupsForDate(ctx, reportDate); err != nil {
		return err
	}
	if err := q.InsertOrderDailyRollupsForDate(ctx, db.InsertOrderDailyRollupsForDateParams{
		ReportDate: reportDate,
		StartTs:    startTS.UTC(),
		EndTs:      endTS.UTC(),
	}); err != nil {
		return err
	}
	if err := q.UpsertOrderDailyRollupDay(ctx, db.UpsertOrderDailyRollupDayParams{
		ReportDate: reportDate,
		Finalized:  finalized,
	}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func addRollupStatusCounts(dst map[string]int64, r db.ReportPlatformRollupDailyRow) {
	add := func(status string, n int64) {
		if n > 0 {
			dst[status] += n
		}
	}
	add("PENDING", r.PendingCount)
	add("CONFIRMED", r.ConfirmedCount)
	add("PREPARING", r.PreparingCount)
	add("SHIPPING", r.ShippingCount)
	add("DELIVERED", r.DeliveredCount)
	add("COMPLETED", r.CompletedStatusCount)
	add("CANCELLED", r.CancelledCount)
	add("RETURN_REQUESTED", r.ReturnRequestedCount)
	add("RETURNED", r.ReturnedCount)
}

// QueryPlatformReportFromRollups serves >90-day platform reports by reading materialized daily rollups
// for past Vietnam calendar days (< TodayDate) and live orders for TodayDate when in range (UC-A06).
func (s *PostgresStore) QueryPlatformReportFromRollups(ctx context.Context, params PlatformRollupReportParams) (*OrderReportData, error) {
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
		t, err := time.Parse("2006-01-02", params.TodayDate)
		if err == nil {
			rollupToDate = t.AddDate(0, 0, -1).Format("2006-01-02")
		}
	}

	if params.FromDate <= rollupToDate {
		rows, err := s.queries.ReportPlatformRollupDaily(ctx, db.ReportPlatformRollupDailyParams{
			FromDate: params.FromDate,
			ToDate:   rollupToDate,
		})
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			addRollupStatusCounts(data.StatusCounts, r)
			if r.OrderCount > 0 || r.CancelledCount > 0 || r.ReturnedCount > 0 || r.GMVVND > 0 {
				createdByDate[r.ReportDate] = CreatedDailyStat{
					Date:           r.ReportDate,
					OrderCount:     r.OrderCount,
					CancelledCount: r.CancelledCount,
					ReturnedCount:  r.ReturnedCount,
					GMVVND:         r.GMVVND,
				}
			}
			if r.CompletedCount > 0 || r.NetRevenueVND != 0 || r.CommissionVND != 0 || r.PaymentFeeVND != 0 || r.PlatformSubsidyVND != 0 {
				completedByDate[r.ReportDate] = CompletedDailyStat{
					Date:               r.ReportDate,
					CompletedCount:     r.CompletedCount,
					NetRevenueVND:      r.NetRevenueVND,
					CommissionVND:      r.CommissionVND,
					PaymentFeeVND:      r.PaymentFeeVND,
					PlatformSubsidyVND: r.PlatformSubsidyVND,
				}
			}
		}
	}

	if includeTodayLive && !params.TodayStart.IsZero() && params.TodayEnd.After(params.TodayStart) {
		stRows, err := s.queries.ReportPlatformStatusCounts(ctx, db.ReportPlatformStatusCountsParams{
			StartTs: params.TodayStart,
			EndTs:   params.TodayEnd,
		})
		if err != nil {
			return nil, err
		}
		for _, r := range stRows {
			data.StatusCounts[r.Status] += r.Count
		}
		crRows, err := s.queries.ReportPlatformCreatedDaily(ctx, db.ReportPlatformCreatedDailyParams{
			StartTs: params.TodayStart,
			EndTs:   params.TodayEnd,
		})
		if err != nil {
			return nil, err
		}
		for _, r := range crRows {
			createdByDate[r.ReportDate] = CreatedDailyStat{
				Date:           r.ReportDate,
				OrderCount:     r.OrderCount,
				CancelledCount: r.CancelledCount,
				ReturnedCount:  r.ReturnedCount,
				GMVVND:         r.GMVVND,
			}
		}
		cpRows, err := s.queries.ReportPlatformCompletedDaily(ctx, db.ReportPlatformCompletedDailyParams{
			StartTs: params.TodayStart,
			EndTs:   params.TodayEnd,
		})
		if err != nil {
			return nil, err
		}
		for _, r := range cpRows {
			completedByDate[r.ReportDate] = CompletedDailyStat{
				Date:               r.ReportDate,
				CompletedCount:     r.CompletedCount,
				NetRevenueVND:      r.NetRevenueVND,
				CommissionVND:      r.CommissionVND,
				PaymentFeeVND:      r.PaymentFeeVND,
				PlatformSubsidyVND: r.PlatformSubsidyVND,
			}
		}
	}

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

	tpRows, err := s.queries.ReportPlatformTopProducts(ctx, db.ReportPlatformTopProductsParams{
		StartTs:  params.StartTS,
		EndTs:    params.EndTS,
		TopLimit: params.TopLimit,
	})
	if err != nil {
		return nil, err
	}
	data.TopProducts = make([]TopProductRow, 0, len(tpRows))
	for _, r := range tpRows {
		data.TopProducts = append(data.TopProducts, TopProductRow{
			ProductID:   r.ProductID,
			ProductName: r.ProductName,
			UnitsSold:   r.UnitsSold,
			RevenueVND:  r.RevenueVND,
			OrderCount:  r.OrderCount,
		})
	}
	return data, nil
}
