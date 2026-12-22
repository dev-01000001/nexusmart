package service

import (
	"context"
	"math"
	"sort"
	"strings"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/order/internal/statemachine"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	maxReportRangeDays                = 366
	maxPlatformReportRangeDays        = 1825
	platformReportRollupThresholdDays = 90
	defaultReportDays                 = 30
	defaultReportTopLimit             = 10
	maxReportTopLimit                 = 50
	rollupJobMinInterval              = 5 * time.Minute
	rollupMaxBackfillDaysPerTick      = 400
)

// vietnamReportLocation returns Asia/Ho_Chi_Minh (fixed UTC+7, no DST).
// Uses time.FixedZone fallback so minimal container images without tzdata never fail.
func vietnamReportLocation() *time.Location {
	if loc, err := time.LoadLocation("Asia/Ho_Chi_Minh"); err == nil && loc != nil {
		return loc
	}
	return time.FixedZone("Asia/Ho_Chi_Minh", 7*3600)
}

type reportDateRange struct {
	fromDateStr string
	toDateStr   string
	fromVN      time.Time
	toVN        time.Time
	startTS     time.Time // inclusive UTC timestamp of from_date 00:00:00 +07:00
	endTS       time.Time // exclusive UTC timestamp of (to_date + 1 day) 00:00:00 +07:00
	days        int
}

func parseReportDateRange(fromRaw, toRaw string, now time.Time) (reportDateRange, error) {
	return parseReportDateRangeWithMax(fromRaw, toRaw, now, maxReportRangeDays)
}

func parseReportDateRangeWithMax(fromRaw, toRaw string, now time.Time, maxDays int) (reportDateRange, error) {
	loc := vietnamReportLocation()
	nowVN := now.In(loc)
	todayVN := time.Date(nowVN.Year(), nowVN.Month(), nowVN.Day(), 0, 0, 0, 0, loc)

	fromStr := strings.TrimSpace(fromRaw)
	toStr := strings.TrimSpace(toRaw)

	var fromVN, toVN time.Time
	var err error
	if toStr == "" {
		toVN = todayVN
		toStr = toVN.Format("2006-01-02")
	} else {
		toVN, err = time.ParseInLocation("2006-01-02", toStr, loc)
		if err != nil {
			return reportDateRange{}, status.Errorf(codes.InvalidArgument, "invalid to_date %q (expected YYYY-MM-DD)", toStr)
		}
	}

	if fromStr == "" {
		fromVN = toVN.AddDate(0, 0, -(defaultReportDays - 1))
		fromStr = fromVN.Format("2006-01-02")
	} else {
		fromVN, err = time.ParseInLocation("2006-01-02", fromStr, loc)
		if err != nil {
			return reportDateRange{}, status.Errorf(codes.InvalidArgument, "invalid from_date %q (expected YYYY-MM-DD)", fromStr)
		}
	}

	if toVN.Before(fromVN) {
		return reportDateRange{}, status.Error(codes.InvalidArgument, "to_date must be on or after from_date")
	}

	days := int(toVN.Sub(fromVN)/(24*time.Hour)) + 1
	if days > maxDays {
		return reportDateRange{}, status.Errorf(codes.InvalidArgument, "date range cannot exceed %d days (requested %d days)", maxDays, days)
	}

	endExclusiveVN := toVN.AddDate(0, 0, 1)
	return reportDateRange{
		fromDateStr: fromStr,
		toDateStr:   toStr,
		fromVN:      fromVN,
		toVN:        toVN,
		startTS:     fromVN.UTC(),
		endTS:       endExclusiveVN.UTC(),
		days:        days,
	}, nil
}

func normalizeTopLimit(limit int32) int32 {
	if limit <= 0 {
		return defaultReportTopLimit
	}
	if limit > maxReportTopLimit {
		return maxReportTopLimit
	}
	return limit
}

// Report metric definitions (Asia/Ho_Chi_Minh calendar days, inclusive [from_date, to_date]):
//   - Created cohort (orders.created_at in range):
//   - total_orders: total sub-orders created in range across all statuses.
//   - orders_by_status: breakdown of created orders by current order status.
//   - cancelled_orders: created orders in status CANCELLED.
//   - returned_orders: created orders in status RETURNED.
//   - gmv_vnd: sum of (P + D) = total_payable_vnd + platform_voucher_discount_vnd + freeship_discount_vnd + coins_discount_vnd
//     for created orders NOT in (PENDING, CANCELLED, RETURNED).
//   - cancel_rate_bps: cancelled_orders * 10000 / total_orders (0 when total_orders == 0).
//   - return_rate_bps: returned_orders * 10000 / total_orders (0 when total_orders == 0).
//   - Completed cohort (orders.status = COMPLETED and orders.completed_at in range):
//   - completed_orders: count of orders completed in range (grouped by VN completion date).
//   - Aligned with payment's compute_settlement_split waterfall using pre = min(settlement_refunded_vnd, refunded_vnd),
//     post = refunded_vnd - pre, raw_net = R - C_total (C_cat capped at R, C_pay capped at R - C_cat):
//   - net_revenue_vnd: sum of max(0, raw_net - pre) - post.
//   - fee excess rem = max(0, pre - raw_net) reduces effective fees in deterministic order payment_fee -> commission
//     so eff_commission + eff_payment_fee == C_total - min(rem, C_total) matches payment ledger platform_fee_revenue.
//   - platform_subsidy_vnd (platform report, summary & daily): sum of D = max(0, R + Ship - P) for COMPLETED orders;
//     always 0 on GetSellerReport.
//   - top_products: top products ranked by SUM(order_items.line_total_vnd) DESC, units_sold DESC
//     across COMPLETED orders in range.
type assembledReport struct {
	gmvVND             int64
	netRevenueVND      int64
	commissionVND      int64
	paymentFeeVND      int64
	platformSubsidyVND int64
	totalOrders        int64
	completedOrders    int64
	cancelledOrders    int64
	returnedOrders     int64
	cancelRateBPS      int32
	returnRateBPS      int32
	ordersByStatus     []*orderv1.OrderStatusCount
	daily              []*orderv1.DailyReportPoint
	topProducts        []*orderv1.TopProductStat
}

func assembleOrderReport(dr reportDateRange, raw *store.OrderReportData, includeDailySubsidy bool) assembledReport {
	var res assembledReport

	createdByDate := make(map[string]store.CreatedDailyStat, len(raw.CreatedDaily))
	for _, r := range raw.CreatedDaily {
		createdByDate[r.Date] = r
	}
	completedByDate := make(map[string]store.CompletedDailyStat, len(raw.CompletedDaily))
	for _, r := range raw.CompletedDaily {
		completedByDate[r.Date] = r
	}

	res.daily = make([]*orderv1.DailyReportPoint, 0, dr.days)
	for i := 0; i < dr.days; i++ {
		dateStr := dr.fromVN.AddDate(0, 0, i).Format("2006-01-02")
		cr := createdByDate[dateStr]
		cp := completedByDate[dateStr]

		res.totalOrders += cr.OrderCount
		res.cancelledOrders += cr.CancelledCount
		res.returnedOrders += cr.ReturnedCount
		res.gmvVND += cr.GMVVND

		res.completedOrders += cp.CompletedCount
		res.netRevenueVND += cp.NetRevenueVND
		res.commissionVND += cp.CommissionVND
		res.paymentFeeVND += cp.PaymentFeeVND
		res.platformSubsidyVND += cp.PlatformSubsidyVND

		var dailySubsidy int64
		if includeDailySubsidy {
			dailySubsidy = cp.PlatformSubsidyVND
		}
		res.daily = append(res.daily, &orderv1.DailyReportPoint{
			Date:               dateStr,
			OrderCount:         cr.OrderCount,
			CompletedCount:     cp.CompletedCount,
			CancelledCount:     cr.CancelledCount,
			ReturnedCount:      cr.ReturnedCount,
			GmvVnd:             cr.GMVVND,
			NetRevenueVnd:      cp.NetRevenueVND,
			CommissionVnd:      cp.CommissionVND,
			PaymentFeeVnd:      cp.PaymentFeeVND,
			PlatformSubsidyVnd: dailySubsidy,
		})
	}

	if res.totalOrders > 0 {
		res.cancelRateBPS = int32((res.cancelledOrders * 10000) / res.totalOrders)
		res.returnRateBPS = int32((res.returnedOrders * 10000) / res.totalOrders)
	}

	res.ordersByStatus = make([]*orderv1.OrderStatusCount, 0, len(raw.StatusCounts))
	for stStr, cnt := range raw.StatusCounts {
		res.ordersByStatus = append(res.ordersByStatus, &orderv1.OrderStatusCount{
			Status: statemachine.StringToStatus(stStr),
			Count:  cnt,
		})
	}
	sort.Slice(res.ordersByStatus, func(i, j int) bool {
		return res.ordersByStatus[i].Status < res.ordersByStatus[j].Status
	})

	res.topProducts = make([]*orderv1.TopProductStat, 0, len(raw.TopProducts))
	for _, tp := range raw.TopProducts {
		res.topProducts = append(res.topProducts, &orderv1.TopProductStat{
			ProductId:   tp.ProductID,
			ProductName: tp.ProductName,
			UnitsSold:   tp.UnitsSold,
			RevenueVnd:  tp.RevenueVND,
			OrderCount:  tp.OrderCount,
		})
	}

	return res
}

// GetSellerReport returns server-side financial and operational metrics for a single shop (UC-S06).
// Sellers are strictly scoped to their verified JWT shop_id; admins may query any shop_id.
func (s *OrderService) GetSellerReport(ctx context.Context, req *orderv1.GetSellerReportRequest) (*orderv1.GetSellerReportResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}

	var shopID string
	if caller.IsFullAdmin() {
		shopID = strings.TrimSpace(req.GetShopId())
		if shopID == "" {
			return nil, status.Error(codes.InvalidArgument, "shop_id is required")
		}
	} else if caller.Role == auth.RoleSeller && caller.ShopID != "" {
		if reqShop := strings.TrimSpace(req.GetShopId()); reqShop != "" && reqShop != caller.ShopID {
			return nil, status.Error(codes.PermissionDenied, "cannot view report for another shop")
		}
		shopID = caller.ShopID
	} else {
		return nil, status.Error(codes.PermissionDenied, "seller or admin role required")
	}

	dr, err := parseReportDateRange(req.GetFromDate(), req.GetToDate(), s.nowFn())
	if err != nil {
		return nil, err
	}
	topLimit := normalizeTopLimit(req.GetTopLimit())

	raw, err := s.store.QueryOrderReport(ctx, store.OrderReportParams{
		ShopID:   shopID,
		StartTS:  dr.startTS,
		EndTS:    dr.endTS,
		TopLimit: topLimit,
	})
	if err != nil {
		return nil, mapStoreError(err)
	}

	rep := assembleOrderReport(dr, raw, false)
	return &orderv1.GetSellerReportResponse{
		ShopId:          shopID,
		FromDate:        dr.fromDateStr,
		ToDate:          dr.toDateStr,
		GmvVnd:          rep.gmvVND,
		NetRevenueVnd:   rep.netRevenueVND,
		CommissionVnd:   rep.commissionVND,
		PaymentFeeVnd:   rep.paymentFeeVND,
		TotalOrders:     rep.totalOrders,
		CompletedOrders: rep.completedOrders,
		CancelledOrders: rep.cancelledOrders,
		ReturnedOrders:  rep.returnedOrders,
		CancelRateBps:   rep.cancelRateBPS,
		ReturnRateBps:   rep.returnRateBPS,
		OrdersByStatus:  rep.ordersByStatus,
		Daily:           rep.daily,
		TopProducts:     rep.topProducts,
	}, nil
}

// GetPlatformReport returns platform-wide GMV, net revenue, fees, platform subsidy, and top products (UC-A06).
// Supports ranges up to 1,825 days (~5 years); spans > 90 days read pre-aggregated daily rollups for past VN days
// combined with live orders for today when today falls in range.
func (s *OrderService) GetPlatformReport(ctx context.Context, req *orderv1.GetPlatformReportRequest) (*orderv1.GetPlatformReportResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !caller.HasCapability(auth.CapReportsRead) {
		return nil, status.Error(codes.PermissionDenied, "reports.read capability required to view platform report")
	}

	now := s.nowFn()
	dr, err := parseReportDateRangeWithMax(req.GetFromDate(), req.GetToDate(), now, maxPlatformReportRangeDays)
	if err != nil {
		return nil, err
	}
	topLimit := normalizeTopLimit(req.GetTopLimit())

	var raw *store.OrderReportData
	if dr.days > platformReportRollupThresholdDays {
		loc := vietnamReportLocation()
		nowVN := now.In(loc)
		todayVN := time.Date(nowVN.Year(), nowVN.Month(), nowVN.Day(), 0, 0, 0, 0, loc)
		if err := s.ensureRollupsForPastRange(ctx, dr.fromVN, dr.toVN, todayVN); err != nil {
			return nil, mapStoreError(err)
		}
		raw, err = s.store.QueryPlatformReportFromRollups(ctx, store.PlatformRollupReportParams{
			FromDate:   dr.fromDateStr,
			ToDate:     dr.toDateStr,
			TodayDate:  todayVN.Format("2006-01-02"),
			StartTS:    dr.startTS,
			EndTS:      dr.endTS,
			TodayStart: todayVN.UTC(),
			TodayEnd:   todayVN.AddDate(0, 0, 1).UTC(),
			TopLimit:   topLimit,
		})
	} else {
		raw, err = s.store.QueryOrderReport(ctx, store.OrderReportParams{
			ShopID:   "",
			StartTS:  dr.startTS,
			EndTS:    dr.endTS,
			TopLimit: topLimit,
		})
	}
	if err != nil {
		return nil, mapStoreError(err)
	}

	rep := assembleOrderReport(dr, raw, true)
	return &orderv1.GetPlatformReportResponse{
		FromDate:           dr.fromDateStr,
		ToDate:             dr.toDateStr,
		GmvVnd:             rep.gmvVND,
		NetRevenueVnd:      rep.netRevenueVND,
		CommissionVnd:      rep.commissionVND,
		PaymentFeeVnd:      rep.paymentFeeVND,
		PlatformSubsidyVnd: rep.platformSubsidyVND,
		TotalOrders:        rep.totalOrders,
		CompletedOrders:    rep.completedOrders,
		CancelledOrders:    rep.cancelledOrders,
		ReturnedOrders:     rep.returnedOrders,
		CancelRateBps:      rep.cancelRateBPS,
		ReturnRateBps:      rep.returnRateBPS,
		OrdersByStatus:     rep.ordersByStatus,
		Daily:              rep.daily,
		TopProducts:        rep.topProducts,
	}, nil
}

// ensureRollupsForPastRange idempotently populates any unfinalized past Vietnam calendar dates (< todayVN)
// within [fromVN, toVN] that may contain orders before serving a >90-day platform report from rollups (UC-A06).
func (s *OrderService) ensureRollupsForPastRange(ctx context.Context, fromVN, toVN, todayVN time.Time) error {
	yesterdayVN := todayVN.AddDate(0, 0, -1)
	if fromVN.After(yesterdayVN) {
		return nil
	}
	earliestStr, err := s.store.GetEarliestOrderDateVN(ctx)
	if err != nil {
		return err
	}
	if strings.TrimSpace(earliestStr) == "" {
		return nil
	}
	loc := vietnamReportLocation()
	earliestVN, err := time.ParseInLocation("2006-01-02", earliestStr, loc)
	if err != nil {
		return err
	}

	startVN := fromVN
	if earliestVN.After(startVN) {
		startVN = earliestVN
	}
	endVN := toVN
	if yesterdayVN.Before(endVN) {
		endVN = yesterdayVN
	}
	if startVN.After(endVN) {
		return nil
	}

	finalizedList, err := s.store.ListFinalizedRollupDates(ctx, startVN.Format("2006-01-02"), endVN.Format("2006-01-02"))
	if err != nil {
		return err
	}
	finalized := make(map[string]struct{}, len(finalizedList))
	for _, d := range finalizedList {
		finalized[d] = struct{}{}
	}
	for d := startVN; !d.After(endVN); d = d.AddDate(0, 0, 1) {
		dStr := d.Format("2006-01-02")
		if _, ok := finalized[dStr]; ok {
			continue
		}
		if err := s.store.RefreshOrderDailyRollupForDate(ctx, dStr, d.UTC(), d.AddDate(0, 0, 1).UTC(), true); err != nil {
			return err
		}
	}
	return nil
}

// ScanOrderDailyRollups idempotently materializes unfinalized past Vietnam calendar days (< todayVN)
// and refreshes today's partial rollup (finalized=false) in order_daily_rollups (UC-A06).
func (s *OrderService) ScanOrderDailyRollups(ctx context.Context) (int, error) {
	loc := vietnamReportLocation()
	nowVN := s.nowFn().In(loc)
	todayVN := time.Date(nowVN.Year(), nowVN.Month(), nowVN.Day(), 0, 0, 0, 0, loc)
	todayStr := todayVN.Format("2006-01-02")
	yesterdayVN := todayVN.AddDate(0, 0, -1)
	yesterdayStr := yesterdayVN.Format("2006-01-02")

	earliestStr, err := s.store.GetEarliestOrderDateVN(ctx)
	if err != nil {
		return 0, err
	}
	if strings.TrimSpace(earliestStr) == "" {
		return 0, nil
	}
	earliestVN, err := time.ParseInLocation("2006-01-02", earliestStr, loc)
	if err != nil {
		return 0, err
	}

	refreshed := 0
	if !earliestVN.After(yesterdayVN) {
		finalizedList, err := s.store.ListFinalizedRollupDates(ctx, earliestStr, yesterdayStr)
		if err != nil {
			return 0, err
		}
		finalized := make(map[string]struct{}, len(finalizedList))
		for _, d := range finalizedList {
			finalized[d] = struct{}{}
		}
		for d := earliestVN; !d.After(yesterdayVN) && refreshed < rollupMaxBackfillDaysPerTick; d = d.AddDate(0, 0, 1) {
			dStr := d.Format("2006-01-02")
			if _, ok := finalized[dStr]; ok {
				continue
			}
			if err := s.store.RefreshOrderDailyRollupForDate(ctx, dStr, d.UTC(), d.AddDate(0, 0, 1).UTC(), true); err != nil {
				return refreshed, err
			}
			refreshed++
		}
	}

	if err := s.store.RefreshOrderDailyRollupForDate(ctx, todayStr, todayVN.UTC(), todayVN.AddDate(0, 0, 1).UTC(), false); err != nil {
		return refreshed, err
	}
	refreshed++
	return refreshed, nil
}

// runThrottledDailyRollupSweep gates periodic watchdog invocations to rollupJobMinInterval.
func (s *OrderService) runThrottledDailyRollupSweep(ctx context.Context) (int, error) {
	now := s.nowFn()
	s.rollupMu.Lock()
	if !s.lastRollupAt.IsZero() && now.Sub(s.lastRollupAt) < rollupJobMinInterval {
		s.rollupMu.Unlock()
		return 0, nil
	}
	s.rollupMu.Unlock()

	n, err := s.ScanOrderDailyRollups(ctx)
	if err == nil {
		s.rollupMu.Lock()
		s.lastRollupAt = now
		s.rollupMu.Unlock()
	}
	return n, err
}

// GetFlashSaleOrderStats aggregates net/gross Flash Sale order metrics for admin reports (UC-A07).
// Restricted to staff with flash_sales.read capability (service tokens rejected).
func (s *OrderService) GetFlashSaleOrderStats(ctx context.Context, req *orderv1.GetFlashSaleOrderStatsRequest) (*orderv1.GetFlashSaleOrderStatsResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !caller.HasCapability(auth.CapFlashSalesRead) {
		return nil, status.Error(codes.PermissionDenied, "flash_sales.read capability required to view flash sale order stats")
	}

	flashSaleID := strings.TrimSpace(req.GetFlashSaleId())
	if flashSaleID == "" {
		return nil, status.Error(codes.InvalidArgument, "flash_sale_id is required")
	}

	seen := make(map[string]struct{}, len(req.GetFlashSaleItemIds()))
	itemIDs := make([]string, 0, len(req.GetFlashSaleItemIds()))
	for _, raw := range req.GetFlashSaleItemIds() {
		id := strings.TrimSpace(raw)
		if id == "" {
			continue
		}
		if _, dup := seen[id]; !dup {
			seen[id] = struct{}{}
			itemIDs = append(itemIDs, id)
		}
	}
	if len(itemIDs) == 0 {
		return &orderv1.GetFlashSaleOrderStatsResponse{
			FlashSaleId: flashSaleID,
			Items:       []*orderv1.FlashSaleItemOrderStat{},
		}, nil
	}

	stats, err := s.store.GetFlashSaleOrderStats(ctx, itemIDs)
	if err != nil {
		return nil, mapStoreError(err)
	}

	items := make([]*orderv1.FlashSaleItemOrderStat, 0, len(stats.Items))
	for _, it := range stats.Items {
		items = append(items, &orderv1.FlashSaleItemOrderStat{
			FlashSaleItemId: it.FlashSaleItemID,
			SkuId:           it.SKUID,
			OrdersCount:     it.OrdersCount,
			UnitsSold:       it.UnitsSold,
			GrossVnd:        it.GrossVND,
			NetVnd:          it.NetVND,
			SubsidyVnd:      it.SubsidyVND,
		})
	}
	return &orderv1.GetFlashSaleOrderStatsResponse{
		FlashSaleId:  flashSaleID,
		OrdersCount:  stats.OrdersCount,
		UnitsSold:    stats.UnitsSold,
		GrossVnd:     stats.GrossVND,
		NetVnd:       stats.NetVND,
		UniqueBuyers: stats.UniqueBuyers,
		SubsidyVnd:   stats.SubsidyVND,
		Items:        items,
	}, nil
}

// ListOrdersNeedingReview lists orders flagged with orphan_shipment_needs_manual_review = true (admin only).
func (s *OrderService) ListOrdersNeedingReview(ctx context.Context, req *orderv1.ListOrdersNeedingReviewRequest) (*orderv1.ListOrdersNeedingReviewResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !caller.HasCapability(auth.CapOrdersRead) {
		return nil, status.Error(codes.PermissionDenied, "orders.read capability required to list orders needing manual review")
	}

	page := req.GetPage()
	if page < 1 {
		page = 1
	}
	pageSize := req.GetPageSize()
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	offset64 := int64(page-1) * int64(pageSize)
	if offset64 > math.MaxInt32 {
		return nil, status.Error(codes.InvalidArgument, "page offset exceeds supported range")
	}
	offset := int32(offset64)

	aggs, total, err := s.store.ListOrdersNeedingManualReview(ctx, pageSize, offset)
	if err != nil {
		return nil, mapStoreError(err)
	}

	orders := make([]*orderv1.Order, 0, len(aggs))
	for _, agg := range aggs {
		ordProto := s.aggregateToProtoForCaller(agg, caller)
		maskOrderRecipientPhone(ordProto)
		orders = append(orders, ordProto)
	}
	return &orderv1.ListOrdersNeedingReviewResponse{
		Orders: orders,
		Total:  total,
	}, nil
}

// ResolveOrderReview clears orphan_shipment_needs_manual_review on a flagged order and appends a timeline audit note (admin only).
func (s *OrderService) ResolveOrderReview(ctx context.Context, req *orderv1.ResolveOrderReviewRequest) (*orderv1.ResolveOrderReviewResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !caller.HasCapability(auth.CapOrdersReviewResolve) {
		return nil, status.Error(codes.PermissionDenied, "orders.review.resolve capability required to resolve order manual review")
	}
	orderID := strings.TrimSpace(req.GetOrderId())
	if orderID == "" {
		return nil, status.Error(codes.InvalidArgument, "order_id is required")
	}

	note := strings.TrimSpace(req.GetNote())
	if note == "" {
		note = "MANUAL_REVIEW_RESOLVED: Quản trị viên đã xác nhận xử lý xong sự cố vận đơn."
	} else {
		note = "MANUAL_REVIEW_RESOLVED: " + note
	}

	agg, err := s.store.ResolveOrderManualReview(ctx, orderID, caller.UserID, fallbackStr(caller.Role, "admin"), note, s.nowFn())
	if err != nil {
		return nil, mapStoreError(err)
	}
	return &orderv1.ResolveOrderReviewResponse{
		Order: s.aggregateToProtoForCaller(*agg, caller),
	}, nil
}
