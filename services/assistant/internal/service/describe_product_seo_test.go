package service

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

var describeSeoSeller = tools.CallContext{
	UserID:       "seller-describe-seo",
	UserRole:     "seller",
	SellerShopID: "shop-describe-seo",
	RawBearer:    "Bearer seller-jwt",
}

func newDescribeSeoService(provider llm.Provider) *Service {
	return New(Deps{
		Config:    config.Load(),
		LLM:       provider,
		Guardrail: guardrail.New(),
		Quota:     newFakeQuota(),
		Store:     store.NewMemoryStore(),
	})
}

func describeSeoRequest(keyword string) DescribeProductRequest {
	req := DescribeProductRequest{
		Name:       "Áo thun Cotton",
		Category:   "Thời trang nam",
		Attributes: map[string]string{"Chất liệu": "Cotton"},
	}
	if keyword != "" {
		req.Attributes[describeSeoKeywordAttribute] = keyword
	}
	return req
}

func TestDescribeProduct_SeoKeywordIsNotAnAttribute(t *testing.T) {
	ctx := context.Background()

	t.Run("mock draft prints real attributes only", func(t *testing.T) {
		svc := newDescribeSeoService(llm.NewMockProvider(380, 1900))
		res, err := svc.DescribeProduct(ctx, describeSeoSeller, describeSeoRequest("áo phông mùa hè"))
		if err != nil {
			t.Fatalf("DescribeProduct: %v", err)
		}
		text := strings.Join(append(res.Highlights, res.TitleSuggestion, res.Description), "\n")
		if !strings.Contains(text, "Chất liệu") {
			t.Fatalf("draft lost the real attribute:\n%s", text)
		}
		if strings.Contains(strings.ToLower(text), "từ khóa") || strings.Contains(text, "áo phông mùa hè") {
			t.Fatalf("draft prints the search phrase as a property:\n%s", text)
		}
	})

	t.Run("LLM gets the phrase on its own line and each phrase has its own cache entry", func(t *testing.T) {
		var got []llm.CompleteRequest
		svc := newDescribeSeoService(&fakeLLM{
			name: "capture-llm",
			completeFn: func(_ context.Context, req llm.CompleteRequest) (llm.CompleteResponse, error) {
				got = append(got, req)
				return llm.CompleteResponse{Text: `{"title_suggestion":"Áo thun Cotton","description":"Áo thun cotton thoáng mát.","highlights":["Mềm"]}`}, nil
			},
		})
		for _, keyword := range []string{"", "áo phông mùa hè", "áo thun nam", "áo thun nam"} {
			if _, err := svc.DescribeProduct(ctx, describeSeoSeller, describeSeoRequest(keyword)); err != nil {
				t.Fatalf("DescribeProduct(%q): %v", keyword, err)
			}
		}
		if len(got) != 3 {
			t.Fatalf("LLM calls = %d, want 3 (only the repeated phrase is served from cache)", len(got))
		}
		if strings.Contains(got[0].Prompt, describeSeoKeywordAttribute) {
			t.Fatalf("prompt without a phrase must not mention one:\n%s", got[0].Prompt)
		}
		if !strings.Contains(got[1].Prompt, "Thuộc tính: Chất liệu=Cotton\nTừ khóa khách hay tìm: áo phông mùa hè") {
			t.Fatalf("phrase must stay out of the attributes line:\n%s", got[1].Prompt)
		}
		attrs, _ := got[1].Metadata["attributes"].(map[string]string)
		if _, ok := attrs[describeSeoKeywordAttribute]; ok || len(attrs) != 1 {
			t.Fatalf("metadata attributes = %v, want only Chất liệu", attrs)
		}
	})

	t.Run("phrase alone is still sparse input", func(t *testing.T) {
		fl := &fakeLLM{name: "unused-llm"}
		_, err := newDescribeSeoService(fl).DescribeProduct(ctx, describeSeoSeller, DescribeProductRequest{
			Name:       "Áo thun Cotton",
			Attributes: map[string]string{describeSeoKeywordAttribute: "áo thun nam"},
		})
		if !errors.Is(err, ErrInvalidArgument) || fl.completeCalls != 0 {
			t.Fatalf("err = %v, LLM calls = %d, want ErrInvalidArgument and 0 calls", err, fl.completeCalls)
		}
	})
}

// The numbers and the attribute name mirror scoreProductSeo in web/src/features/seller/productSeo.ts.
func TestDescribeProduct_SystemPromptMatchesSeoScore(t *testing.T) {
	for _, want := range []string{
		"25 đến 70 ký tự", "Loại hàng đứng đầu", "Không ghi tên cửa hàng, giá hay lời rao", "không viết hoa toàn bộ",
		"300 đến 900 ký tự", "ngắn hơn 160 ký tự", "hai từ đầu", describeSeoKeywordAttribute, "không bịa thông số",
	} {
		if !strings.Contains(describeProductSystemPrompt, want) {
			t.Errorf("system prompt lacks %q", want)
		}
	}
}
