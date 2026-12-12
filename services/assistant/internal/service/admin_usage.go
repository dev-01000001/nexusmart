package service

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/store"
)

// ShopAssistantUsageRecord is the admin-facing per-shop AI usage & control summary.
type ShopAssistantUsageRecord struct {
	ShopID            string
	ShopName          string
	Conversations     int64
	Requests          int64
	CostVND           int64
	TodayCostVND      int64
	DailyCostLimitVND int64
	DislikedRatePct   float64
	Blocked           int64
	KnowledgeItems    int32
	KnowledgeDisabled bool
}

// AdminListShopAssistantUsageResult is returned by Service.AdminListShopAssistantUsage.
type AdminListShopAssistantUsageResult struct {
	Items                    []ShopAssistantUsageRecord
	Total                    int32
	Page                     int32
	PageSize                 int32
	DefaultDailyCostLimitVND int64
}

// AdminShopControlsResult is returned by Service.AdminUpdateShopAssistantControls.
type AdminShopControlsResult struct {
	ShopID            string
	DailyCostLimitVND int64
	KnowledgeDisabled bool
}

// AdminListShopAssistantUsage aggregates per-shop AI usage, cost, disliked rate,
// blocked count, and knowledge controls over [now - days, now] sorted by cost_vnd DESC.
func (s *Service) AdminListShopAssistantUsage(ctx context.Context, days, page, pageSize int32) (*AdminListShopAssistantUsageResult, error) {
	d := int(days)
	if d <= 0 {
		d = 7
	}
	if d > 30 {
		d = 30
	}
	p := int(page)
	if p < 1 {
		p = 1
	}
	ps := int(pageSize)
	if ps <= 0 {
		ps = 20
	}
	if ps > 100 {
		ps = 100
	}

	defaultLimit := s.cfg.ShopDailyCostLimitVND
	if defaultLimit <= 0 {
		defaultLimit = 50000
	}

	if s.store == nil {
		return &AdminListShopAssistantUsageResult{
			Items:                    []ShopAssistantUsageRecord{},
			Total:                    0,
			Page:                     int32(p),
			PageSize:                 int32(ps),
			DefaultDailyCostLimitVND: defaultLimit,
		}, nil
	}

	now := s.now()
	since := now.UTC().Add(-time.Duration(d) * 24 * time.Hour)
	nowVN := now.In(vietnamLocation)
	todayStartVN := time.Date(nowVN.Year(), nowVN.Month(), nowVN.Day(), 0, 0, 0, 0, vietnamLocation).UTC()

	rows, total, err := s.store.AdminListShopAssistantUsage(ctx, store.AdminShopUsageFilter{
		Since:      since,
		TodayStart: todayStartVN,
		Page:       p,
		PageSize:   ps,
	})
	if err != nil {
		return nil, fmt.Errorf("admin list shop assistant usage: %w", err)
	}

	items := make([]ShopAssistantUsageRecord, 0, len(rows))
	for _, r := range rows {
		shopName := ""
		if s.publicShops != nil {
			if name, nameErr := s.publicShops.GetShopName(ctx, r.ShopID); nameErr == nil {
				shopName = strings.TrimSpace(name)
			}
		}
		items = append(items, ShopAssistantUsageRecord{
			ShopID:            r.ShopID,
			ShopName:          shopName,
			Conversations:     r.Conversations,
			Requests:          r.Requests,
			CostVND:           r.CostVND,
			TodayCostVND:      r.TodayCostVND,
			DailyCostLimitVND: r.DailyCostLimitVND,
			DislikedRatePct:   computePercent(r.DislikedCount, r.FeedbackTotal),
			Blocked:           r.Blocked,
			KnowledgeItems:    r.KnowledgeItems,
			KnowledgeDisabled: r.KnowledgeDisabled,
		})
	}

	return &AdminListShopAssistantUsageResult{
		Items:                    items,
		Total:                    int32(total),
		Page:                     int32(p),
		PageSize:                 int32(ps),
		DefaultDailyCostLimitVND: defaultLimit,
	}, nil
}

// AdminUpdateShopAssistantControls updates a shop's per-day cost ceiling (0 = platform default)
// and admin knowledge-disabled kill switch. Creates a default profile row if none exists.
func (s *Service) AdminUpdateShopAssistantControls(ctx context.Context, shopID string, dailyCostLimitVND int64, knowledgeDisabled bool) (*AdminShopControlsResult, error) {
	shopID = strings.TrimSpace(shopID)
	if !isValidSafeIdentifier(shopID) {
		return nil, newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "Mã cửa hàng không hợp lệ.", 0)
	}
	if dailyCostLimitVND < 0 {
		return nil, newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "Hạn mức chi phí ngày phải lớn hơn hoặc bằng 0.", 0)
	}
	if s.store == nil {
		return &AdminShopControlsResult{
			ShopID:            shopID,
			DailyCostLimitVND: dailyCostLimitVND,
			KnowledgeDisabled: knowledgeDisabled,
		}, nil
	}
	saved, err := s.store.UpdateShopAssistantControls(ctx, shopID, dailyCostLimitVND, knowledgeDisabled, s.now().UTC())
	if err != nil {
		return nil, fmt.Errorf("admin update shop assistant controls: %w", err)
	}
	return &AdminShopControlsResult{
		ShopID:            saved.ShopID,
		DailyCostLimitVND: saved.DailyCostLimitVND,
		KnowledgeDisabled: saved.KnowledgeDisabled,
	}, nil
}
