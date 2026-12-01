package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func TestQAOps11_BuildSellerReportNarrativeNoUUIDAndVietnamesePercent(t *testing.T) {
	const (
		shopUUID = "290edd42-2eb7-4641-9bb6-997ed72765ef"
		prodUUID = "641e6ea6-25f9-4e3d-a445-589413332388"
	)

	t.Run("uses shop name and Vietnamese comma decimal", func(t *testing.T) {
		out := buildSellerReportNarrative("Xưởng Dệt Bạch Đằng", "30d", "Tóm tắt doanh thu tháng này", SellerReportMetrics{
			TotalOrders:         12,
			CompletedOrders:     12,
			CancelledOrders:     0,
			CancelRatePct:       0.0,
			GrossRevenueVND:     4200000,
			AvailableBalanceVND: 3500000,
			PendingBalanceVND:   700000,
			TopProducts: []TopProductStat{
				{
					ProductID:   prodUUID,
					ProductName: "Áo Sơ Mi Oxford",
					UnitsSold:   8,
					RevenueVND:  2800000,
				},
			},
		})

		if !strings.Contains(out, "Báo cáo kinh doanh cửa hàng Xưởng Dệt Bạch Đằng (30 ngày qua):") {
			t.Fatalf("expected shop name in header, got:\n%s", out)
		}
		if !strings.Contains(out, "tỷ lệ hủy: 0,0%") {
			t.Fatalf("expected Vietnamese percent 0,0%%, got:\n%s", out)
		}
		if strings.Contains(out, "0.0%") {
			t.Fatalf("must not render English percent 0.0%%, got:\n%s", out)
		}
		if !strings.Contains(out, "Áo Sơ Mi Oxford") {
			t.Fatalf("expected product name in narrative, got:\n%s", out)
		}
		if strings.Contains(out, prodUUID) {
			t.Fatalf("must not leak product UUID in narrative, got:\n%s", out)
		}
	})

	t.Run("omits UUID shop and UUID/empty product names, formats non-zero percent with comma", func(t *testing.T) {
		out := buildSellerReportNarrative(shopUUID, "7d", "", SellerReportMetrics{
			TotalOrders:     21,
			CompletedOrders: 20,
			CancelledOrders: 1,
			CancelRatePct:   4.8,
			TopProducts: []TopProductStat{
				{
					ProductID:   prodUUID,
					ProductName: prodUUID,
					UnitsSold:   3,
					RevenueVND:  900000,
				},
				{
					ProductID:   "prod-2",
					ProductName: "   ",
					UnitsSold:   2,
					RevenueVND:  500000,
				},
			},
		})

		if !strings.Contains(out, "Báo cáo kinh doanh cửa hàng (7 ngày qua):") {
			t.Fatalf("expected header without shop UUID, got:\n%s", out)
		}
		if strings.Contains(out, shopUUID) {
			t.Fatalf("must not leak shop UUID in narrative, got:\n%s", out)
		}
		if strings.Contains(out, prodUUID) {
			t.Fatalf("must not leak product UUID in narrative, got:\n%s", out)
		}
		if !strings.Contains(out, "1. Sản phẩm — 3 sản phẩm") || !strings.Contains(out, "2. Sản phẩm — 2 sản phẩm") {
			t.Fatalf("expected fallback product label when name is UUID/empty, got:\n%s", out)
		}
		if !strings.Contains(out, "tỷ lệ hủy: 4,8%") || strings.Contains(out, "4.8%") {
			t.Fatalf("expected Vietnamese percent 4,8%% without 4.8%%, got:\n%s", out)
		}
	})
}

func TestQAOps11_SellerReportNeverLeaksShopUUIDInAnswer(t *testing.T) {
	const (
		shopUUID = "290edd42-2eb7-4641-9bb6-997ed72765ef"
		prodUUID = "641e6ea6-25f9-4e3d-a445-589413332388"
	)

	makeSvc := func(toolData map[string]any) *Service {
		ft := &fakeTools{
			execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
				return tools.Result{Name: name, OK: true, Private: true, Data: toolData}
			},
		}
		return New(Deps{
			Config:    config.Load(),
			LLM:       &fakeLLM{},
			Guardrail: &fakeGuardrail{},
			Tools:     ft,
			Quota:     newFakeQuota(),
			Store:     store.NewMemoryStore(),
		})
	}

	cc := tools.CallContext{
		UserID:       "seller-u1",
		UserRole:     "seller",
		SellerShopID: shopUUID,
		RawBearer:    "Bearer seller-jwt",
	}

	t.Run("tool without shop_name omits shop UUID from answer", func(t *testing.T) {
		svc := makeSvc(map[string]any{
			"shop_id": shopUUID,
			"period":  "30d",
			"metrics": SellerReportMetrics{
				TotalOrders:     5,
				CompletedOrders: 5,
				CancelledOrders: 0,
				CancelRatePct:   0.0,
				GrossRevenueVND: 1500000,
				TopProducts: []TopProductStat{
					{ProductID: prodUUID, ProductName: "Áo Thun Compact", UnitsSold: 5, RevenueVND: 1500000},
				},
			},
		})
		res, err := svc.SellerReport(context.Background(), cc, "Tóm tắt doanh thu tháng này", "30d")
		if err != nil {
			t.Fatalf("SellerReport: %v", err)
		}
		if res.ShopID != shopUUID {
			t.Fatalf("structured ShopID must be preserved: got %q", res.ShopID)
		}
		if strings.Contains(res.Answer, shopUUID) {
			t.Fatalf("Answer must not contain raw shop UUID %s:\n%s", shopUUID, res.Answer)
		}
		if !strings.Contains(res.Answer, "Báo cáo kinh doanh cửa hàng (30 ngày qua):") {
			t.Fatalf("expected clean header without shop ID:\n%s", res.Answer)
		}
		if !strings.Contains(res.Answer, "0,0%") || strings.Contains(res.Answer, "0.0%") {
			t.Fatalf("expected 0,0%% instead of 0.0%%:\n%s", res.Answer)
		}
	})

	t.Run("tool with shop_name renders shop name in answer", func(t *testing.T) {
		svc := makeSvc(map[string]any{
			"shop_id":   shopUUID,
			"shop_name": "Xưởng Dệt Bạch Đằng",
			"period":    "30d",
			"metrics": SellerReportMetrics{
				TotalOrders:     5,
				CompletedOrders: 5,
				CancelRatePct:   0.0,
				GrossRevenueVND: 1500000,
			},
		})
		res, err := svc.SellerReport(context.Background(), cc, "Tóm tắt doanh thu tháng này", "30d")
		if err != nil {
			t.Fatalf("SellerReport: %v", err)
		}
		if strings.Contains(res.Answer, shopUUID) {
			t.Fatalf("Answer must not contain raw shop UUID %s:\n%s", shopUUID, res.Answer)
		}
		if !strings.Contains(res.Answer, "Báo cáo kinh doanh cửa hàng Xưởng Dệt Bạch Đằng (30 ngày qua):") {
			t.Fatalf("expected shop name in header:\n%s", res.Answer)
		}
	})
}
