package service

import (
	"context"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

// The seller's own numbers must never be the answer to a question about another shop, or to a
// question those numbers cannot answer.

const ownReportShop = "shop-bd"

func newReportScopeService(provider llm.Provider) (*Service, *fakeQuota) {
	quota := newFakeQuota()
	return New(Deps{
		Config:    config.Load(),
		LLM:       provider,
		Guardrail: guardrail.New(),
		Tools: &fakeTools{execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{Name: name, OK: true, Private: true, Data: map[string]any{
				"shop_id": ownReportShop,
				"metrics": SellerReportMetrics{TotalOrders: 3, CompletedOrders: 3, GrossRevenueVND: 1500000},
			}}
		}},
		PublicShops: &fakePublicShops{shops: []PublicShopInfo{
			{ID: ownReportShop, Name: "Xưởng Dệt Bạch Đằng"},
			{ID: "shop-sg", Name: "Kho Basic Sài Gòn"},
			{ID: "shop-lk", Name: "Linh Kiện Số Phố Huế"},
			{ID: "shop-go", Name: "Đồ Gỗ Mộc Đồng Kỵ"},
		}},
		Quota: quota,
		Store: store.NewMemoryStore(),
	}), quota
}

func reportScopeSeller() tools.CallContext {
	return tools.CallContext{UserID: "seller-bd", UserRole: "seller", SellerShopID: ownReportShop, RawBearer: "Bearer seller-jwt"}
}

func TestSellerReportRecognisesOtherShopsInTheMiddleOfAQuestion(t *testing.T) {
	tests := []struct {
		question, want string
	}{
		{"Doanh thu của Kho Basic Sài Gòn là bao nhiêu?", sellerReportIntentOtherShop},
		{"Doanh thu của shop Kho Basic là bao nhiêu?", sellerReportIntentOtherShop},
		{"Doanh thu của cửa hàng Sài Gòn Basics là bao nhiêu?", sellerReportIntentOtherShop},
		{"Sản phẩm bán chạy của shop Kho Basic là gì?", sellerReportIntentOtherShop},
		{"Cửa hàng Kho Basic bán được bao nhiêu đơn tuần này?", sellerReportIntentOtherShop},
		{"So sánh doanh thu shop tôi với shop Kho Basic", sellerReportIntentOtherShop},

		// The seller's own shop, by name or by description, and questions that name no shop.
		{"Doanh thu của cửa hàng Bạch Đằng là bao nhiêu?", sellerReportIntentFree},
		{"Doanh thu của Xưởng Dệt Bạch Đằng là bao nhiêu?", sellerReportIntentFree},
		{"Cửa hàng linh kiện của tôi có sản phẩm nào bán chạy?", sellerReportIntentTopProducts},
		{"Cửa hàng đồ gỗ nội thất của mình có tỷ lệ hủy bao nhiêu?", sellerReportIntentRevenueCancel},
		{"Cửa hàng có doanh thu bao nhiêu?", sellerReportIntentFree},
		{"Cửa hàng bán được bao nhiêu đơn?", sellerReportIntentFree},
		{"So sánh doanh thu cửa hàng tuần này với tuần trước", sellerReportIntentCompare},
	}
	for _, tt := range tests {
		t.Run(tt.question, func(t *testing.T) {
			svc, _ := newReportScopeService(llm.NewMockProvider(0, 0))
			res, err := svc.SellerReport(context.Background(), reportScopeSeller(), tt.question, "7d")
			if err != nil {
				t.Fatalf("SellerReport: %v", err)
			}
			if res.Intent != tt.want {
				t.Fatalf("intent = %q, want %q (answer %q)", res.Intent, tt.want, res.Answer)
			}
			if ownNumbers := res.Metrics.GrossRevenueVND != 0; ownNumbers == (tt.want == sellerReportIntentOtherShop) {
				t.Fatalf("intent %q came with revenue %d", res.Intent, res.Metrics.GrossRevenueVND)
			}
		})
	}
}

func TestSellerReportLetsTheModelRefuse(t *testing.T) {
	tests := []struct {
		name, reply, want string
	}{
		{"numbers cannot answer", llm.SellerReportUnsupported + ".", sellerReportIntentUnsupported},
		{"another shop the directory does not list", llm.SellerReportOtherShop, sellerReportIntentOtherShop},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var asked llm.CompleteRequest
			svc, quota := newReportScopeService(&fakeLLM{completeFn: func(_ context.Context, req llm.CompleteRequest) (llm.CompleteResponse, error) {
				asked = req
				return llm.CompleteResponse{Text: tt.reply, Usage: llm.Usage{InputTokens: 30, OutputTokens: 5, TotalTokens: 35, CostVND: 40}}, nil
			}})
			res, err := svc.SellerReport(context.Background(), reportScopeSeller(), "Doanh thu của Tiệm Bánh Cô Ba là bao nhiêu?", "7d")
			if err != nil {
				t.Fatalf("SellerReport: %v", err)
			}
			if res.Intent != tt.want || res.Metrics.TotalOrders != 0 || res.Metrics.GrossRevenueVND != 0 {
				t.Fatalf("got intent %q with metrics %+v, want %q without numbers", res.Intent, res.Metrics, tt.want)
			}
			if res.Answer == "" || strings.Contains(res.Answer, "_") || strings.ContainsAny(res.Answer, "0123456789") {
				t.Fatalf("the seller must read a sentence, not a code or numbers: %q", res.Answer)
			}
			if !strings.Contains(asked.Prompt, "Cửa hàng: Xưởng Dệt Bạch Đằng") ||
				!strings.Contains(asked.SystemPrompt, llm.SellerReportUnsupported) || !strings.Contains(asked.SystemPrompt, llm.SellerReportOtherShop) {
				t.Fatalf("the model must know the seller's shop and both refusals:\nsystem: %s\nprompt: %s", asked.SystemPrompt, asked.Prompt)
			}
			if res.Usage.CostVND != 40 || quota.shopCostVND[ownReportShop] != 40 {
				t.Fatalf("the model call still costs: usage %d, shop %d, want 40", res.Usage.CostVND, quota.shopCostVND[ownReportShop])
			}
		})
	}
}

func TestSellerReportMockRefusesWhatTheNumbersCannotAnswer(t *testing.T) {
	for question, want := range map[string]string{
		"Thời tiết hôm nay thế nào?":                                      sellerReportIntentUnsupported,
		"Kể cho tôi một câu chuyện cười":                                  sellerReportIntentUnsupported,
		"Nhận xét chung về hiệu quả vận hành":                             sellerReportIntentFree,
		"Báo cáo doanh thu và đơn hàng 7 ngày qua":                        sellerReportIntentFree,
		"Tổng quan doanh thu và đơn hàng của gian hàng trong 30 ngày qua": sellerReportIntentFree,
		"Số dư khả dụng còn bao nhiêu?":                                   sellerReportIntentFree,
	} {
		svc, _ := newReportScopeService(llm.NewMockProvider(0, 0))
		res, err := svc.SellerReport(context.Background(), reportScopeSeller(), question, "7d")
		if err != nil {
			t.Fatalf("SellerReport(%q): %v", question, err)
		}
		if res.Intent != want {
			t.Errorf("SellerReport(%q): intent %q, want %q (answer %q)", question, res.Intent, want, res.Answer)
		}
	}
}
