package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/quota"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func TestL3_DescribeProduct_TruncatedJSONNeverLeaksRawJSON(t *testing.T) {
	ctx := context.Background()
	sellerCC := tools.CallContext{
		UserID:       "seller-l3-trunc",
		UserRole:     "seller",
		SellerShopID: "shop-l3-1",
		RawBearer:    "Bearer seller-jwt",
	}

	fq := newFakeQuota()
	fl := &fakeLLM{
		name: "truncated-llm",
		completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
			return llm.CompleteResponse{
				Text:  "```json\n{\"title_suggestion\": \"Áo\", \"description\": \"Vải dày",
				Usage: llm.Usage{InputTokens: 80, OutputTokens: 600, TotalTokens: 680, CostVND: 120},
			}, nil
		},
	}

	svc := New(Deps{
		Config:    config.Load(),
		LLM:       fl,
		Guardrail: guardrail.New(),
		Quota:     fq,
		Store:     store.NewMemoryStore(),
	})

	res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
		Name:     "Áo thun Cotton",
		Category: "Thời trang nam",
	})
	if err == nil {
		if res == nil || strings.Contains(res.Description, "{") ||
			strings.Contains(res.Description, "title_suggestion") ||
			strings.Contains(res.Description, "```") {
			t.Fatalf("truncated JSON leaked into description: res=%+v", res)
		}
		t.Fatalf("expected error for unclosed description in truncated JSON, got res=%+v", res)
	}
	if len(fq.cache) != 0 {
		t.Fatalf("failed/truncated response must NOT be cached, got %d cache entries", len(fq.cache))
	}
}

func TestL3_DescribeProduct_ValidCodeFencedJSON(t *testing.T) {
	ctx := context.Background()
	sellerCC := tools.CallContext{
		UserID:       "seller-l3-valid",
		UserRole:     "seller",
		SellerShopID: "shop-l3-1",
		RawBearer:    "Bearer seller-jwt",
	}

	fq := newFakeQuota()
	fl := &fakeLLM{
		name: "fenced-llm",
		completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
			return llm.CompleteResponse{
				Text:  "```json\n{\"title_suggestion\": \"Áo thun Cotton cổ tròn\", \"description\": \"Chất liệu vải cotton mềm mịn, thoáng khí, phù hợp mặc hằng ngày.\", \"highlights\": [\"Cotton thoáng mát\", \"Form dáng gọn gàng\"]}\n```",
				Usage: llm.Usage{InputTokens: 90, OutputTokens: 120, TotalTokens: 210, CostVND: 80},
			}, nil
		},
	}

	svc := New(Deps{
		Config:    config.Load(),
		LLM:       fl,
		Guardrail: guardrail.New(),
		Quota:     fq,
		Store:     store.NewMemoryStore(),
	})

	res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
		Name:     "Áo thun Cotton",
		Category: "Thời trang nam",
		PriceVND: 189000,
	})
	if err != nil {
		t.Fatalf("expected valid code-fenced JSON to parse, got err=%v", err)
	}
	if res.TitleSuggestion != "Áo thun Cotton cổ tròn" {
		t.Fatalf("TitleSuggestion = %q, want %q", res.TitleSuggestion, "Áo thun Cotton cổ tròn")
	}
	if res.Description != "Chất liệu vải cotton mềm mịn, thoáng khí, phù hợp mặc hằng ngày." {
		t.Fatalf("Description = %q, want clean parsed description", res.Description)
	}
	if len(res.Highlights) != 2 || res.Highlights[0] != "Cotton thoáng mát" {
		t.Fatalf("Highlights = %v, want 2 parsed highlights", res.Highlights)
	}
	if len(fq.cache) != 1 {
		t.Fatalf("valid JSON response should be cached, got %d cache entries", len(fq.cache))
	}
}

func TestL3_DescribeProduct_SalvagedCompleteDescriptionNotCached(t *testing.T) {
	ctx := context.Background()
	sellerCC := tools.CallContext{
		UserID:       "seller-l3-salvage",
		UserRole:     "seller",
		SellerShopID: "shop-l3-1",
		RawBearer:    "Bearer seller-jwt",
	}

	fq := newFakeQuota()
	fl := &fakeLLM{
		name: "salvage-llm",
		completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
			return llm.CompleteResponse{
				// Truncated inside highlights, AFTER description string closed completely.
				Text:  "```json\n{\"title_suggestion\": \"Áo thun Cotton cao cấp\", \"description\": \"Vải cotton dày dặn, thấm hút mồ hôi tốt cho mọi hoạt động.\", \"highlights\": [\"Cotton 100%\", \"Thoáng",
				Usage: llm.Usage{InputTokens: 90, OutputTokens: 300, TotalTokens: 390, CostVND: 110},
			}, nil
		},
	}

	svc := New(Deps{
		Config:    config.Load(),
		LLM:       fl,
		Guardrail: guardrail.New(),
		Quota:     fq,
		Store:     store.NewMemoryStore(),
	})

	req := DescribeProductRequest{
		Name:     "Áo thun Cotton",
		Category: "Thời trang nam",
	}
	res, err := svc.DescribeProduct(ctx, sellerCC, req)
	if err != nil {
		t.Fatalf("expected salvageable JSON (closed description) to succeed, got err=%v", err)
	}
	if res.Description != "Vải cotton dày dặn, thấm hút mồ hôi tốt cho mọi hoạt động." {
		t.Fatalf("Description = %q, want salvaged description", res.Description)
	}
	if res.TitleSuggestion != "Áo thun Cotton cao cấp" {
		t.Fatalf("TitleSuggestion = %q, want salvaged title", res.TitleSuggestion)
	}
	if strings.Contains(res.Description, "{") || strings.Contains(res.Description, "```") || strings.Contains(res.Description, "title_suggestion") {
		t.Fatalf("salvaged description must not contain JSON/fence artifacts: %q", res.Description)
	}
	if len(fq.cache) != 0 {
		t.Fatalf("salvaged response must NOT be written to cache, got %d cache entries", len(fq.cache))
	}

	// Second call must hit LLM again rather than serving from cache.
	if _, err := svc.DescribeProduct(ctx, sellerCC, req); err != nil {
		t.Fatalf("second call failed: %v", err)
	}
	if fl.completeCalls != 2 {
		t.Fatalf("expected 2 LLM calls (no cache on salvage), got %d", fl.completeCalls)
	}
}

func TestL3_DescribeProduct_PromptOmitsZeroPriceAndEmptyAttrsAndSetsMaxTokens(t *testing.T) {
	ctx := context.Background()
	sellerCC := tools.CallContext{
		UserID:       "seller-l3-prompt",
		UserRole:     "seller",
		SellerShopID: "shop-l3-1",
		RawBearer:    "Bearer seller-jwt",
	}

	var captured []llm.CompleteRequest
	fl := &fakeLLM{
		name: "capture-llm",
		completeFn: func(_ context.Context, req llm.CompleteRequest) (llm.CompleteResponse, error) {
			captured = append(captured, req)
			return llm.CompleteResponse{
				Text:  `{"title_suggestion":"Áo thun Cotton","description":"Chất liệu thoáng mát, phù hợp mặc hằng ngày.","highlights":["Thoáng mát"]}`,
				Usage: llm.Usage{InputTokens: 60, OutputTokens: 80, TotalTokens: 140, CostVND: 50},
			}, nil
		},
	}

	svc := New(Deps{
		Config:    config.Load(),
		LLM:       fl,
		Guardrail: guardrail.New(),
		Quota:     newFakeQuota(),
		Store:     store.NewMemoryStore(),
	})

	// 1. PriceVND = 0 and no attributes -> must NOT include "0₫", "Giá:", or "Thuộc tính:".
	if _, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
		Name:     "Áo thun Cotton",
		Category: "Thời trang nam",
		PriceVND: 0,
	}); err != nil {
		t.Fatalf("DescribeProduct (PriceVND=0): %v", err)
	}
	if len(captured) != 1 {
		t.Fatalf("expected 1 LLM call, got %d", len(captured))
	}
	req0 := captured[0]
	if strings.Contains(req0.Prompt, "0₫") || strings.Contains(req0.Prompt, "Giá:") || strings.Contains(req0.Prompt, "Thuộc tính:") {
		t.Fatalf("prompt with PriceVND=0 & no attrs must omit price/attributes lines, got:\n%s", req0.Prompt)
	}
	if req0.MaxTokens < 1500 {
		t.Fatalf("MaxTokens = %d, want >= 1500 for Vietnamese JSON", req0.MaxTokens)
	}
	if !strings.Contains(req0.SystemPrompt, "người mua") || !strings.Contains(req0.SystemPrompt, "không nhắc tới người bán") {
		t.Fatalf("SystemPrompt must instruct writing for buyer without addressing seller, got:\n%s", req0.SystemPrompt)
	}

	// 2. PriceVND = 189000 with attribute -> must include formatted price and attributes.
	if _, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
		Name:       "Áo thun Cotton",
		Category:   "Thời trang nam",
		PriceVND:   189000,
		Attributes: map[string]string{"Chất liệu": "Cotton"},
	}); err != nil {
		t.Fatalf("DescribeProduct (PriceVND=189000): %v", err)
	}
	if len(captured) != 2 {
		t.Fatalf("expected 2 LLM calls, got %d", len(captured))
	}
	req1 := captured[1]
	if !strings.Contains(req1.Prompt, "Giá: 189.000₫") {
		t.Fatalf("prompt with PriceVND=189000 must contain 'Giá: 189.000₫', got:\n%s", req1.Prompt)
	}
	if !strings.Contains(req1.Prompt, "Thuộc tính: Chất liệu=Cotton") {
		t.Fatalf("prompt with attrs must contain 'Thuộc tính: Chất liệu=Cotton', got:\n%s", req1.Prompt)
	}
}

func TestL3_DescribeProduct_OldCacheKeyInvalidated(t *testing.T) {
	ctx := context.Background()
	sellerCC := tools.CallContext{
		UserID:       "seller-l3-cache",
		UserRole:     "seller",
		SellerShopID: "shop-l3-1",
		RawBearer:    "Bearer seller-jwt",
	}

	fq := newFakeQuota()
	// Poison the legacy cache key (before L3 cache version bump) with raw JSON description.
	legacyKey := hashCacheKey("describe", promptVersion, normalizeCacheQuery("Áo thun Cotton"), normalizeCacheQuery("Thời trang nam"), "", "0", normalizeCacheQuery("chuyen_nghiep"))
	poisoned, _ := json.Marshal(DescribeProductResult{
		TitleSuggestion: "Áo thun Cotton",
		Description:     "```json\n{\"title_suggestion\":\"Áo\",\"description\":\"Vải dày",
		AIGenerated:     true,
	})
	fq.cache[legacyKey] = poisoned

	fl := &fakeLLM{
		name: "fresh-llm",
		completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
			return llm.CompleteResponse{
				Text:  `{"title_suggestion":"Áo thun Cotton","description":"Áo thun cotton thoáng mát.","highlights":["Thoáng mát"]}`,
				Usage: llm.Usage{InputTokens: 60, OutputTokens: 70, TotalTokens: 130, CostVND: 45},
			}, nil
		},
	}

	svc := New(Deps{
		Config:    config.Load(),
		LLM:       fl,
		Guardrail: guardrail.New(),
		Quota:     fq,
		Store:     store.NewMemoryStore(),
	})

	res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
		Name:     "Áo thun Cotton",
		Category: "Thời trang nam",
		PriceVND: 0,
	})
	if err != nil {
		t.Fatalf("DescribeProduct: %v", err)
	}
	if fl.completeCalls != 1 {
		t.Fatalf("legacy poisoned cache entry must be bypassed via new cache key, completeCalls=%d", fl.completeCalls)
	}
	if res.Description != "Áo thun cotton thoáng mát." {
		t.Fatalf("unexpected description: %q", res.Description)
	}
}

func TestL3_DescribeProduct_MockProviderAndQuotaReconciliation(t *testing.T) {
	ctx := context.Background()
	sellerCC := tools.CallContext{
		UserID:       "seller-l3-mock",
		UserRole:     "seller",
		SellerShopID: "shop-l3-1",
		RawBearer:    "Bearer seller-jwt",
	}

	qm := quota.NewMemoryManager(quota.Config{
		DailyUserTokenLimit: 50000,
		DailyCostLimitVND:   500000,
	})
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guardrail.New(),
		Quota:     qm,
		Store:     store.NewMemoryStore(),
	})

	res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
		Name:     "Áo sơ mi linen",
		Category: "Thời trang nam",
		PriceVND: 0,
	})
	if err != nil {
		t.Fatalf("mock DescribeProduct (PriceVND=0): %v", err)
	}
	if res.Description == "" || strings.Contains(res.Description, "0₫") || strings.Contains(res.Description, "{") {
		t.Fatalf("mock provider returned invalid description: %+v", res)
	}
}

func TestL3_BuildDescribeProductPrompt_Pure(t *testing.T) {
	noPriceNoAttrs := buildDescribeProductPrompt("Áo sơ mi", "Thời trang nam", 0, "chuyen_nghiep", nil, "")
	if strings.Contains(noPriceNoAttrs, "0₫") {
		t.Fatalf("prompt must not contain 0₫, got:\n%s", noPriceNoAttrs)
	}
	if strings.Contains(noPriceNoAttrs, "Giá:") {
		t.Fatalf("prompt must not contain Giá: line when price=0, got:\n%s", noPriceNoAttrs)
	}
	if strings.Contains(noPriceNoAttrs, "Thuộc tính:") {
		t.Fatalf("prompt must not contain Thuộc tính: line when attrs empty, got:\n%s", noPriceNoAttrs)
	}

	withPriceAndAttrs := buildDescribeProductPrompt("Áo sơ mi", "Thời trang nam", 189000, "ngan_gon", []string{"Chất liệu=Linen", "Màu=Trắng"}, "")
	if !strings.Contains(withPriceAndAttrs, "Giá: 189.000₫") {
		t.Fatalf("prompt must contain formatted price 189.000₫, got:\n%s", withPriceAndAttrs)
	}
	if !strings.Contains(withPriceAndAttrs, "Thuộc tính: Chất liệu=Linen, Màu=Trắng") {
		t.Fatalf("prompt must contain attributes line, got:\n%s", withPriceAndAttrs)
	}
}

func TestL3_ParseDescribeProductResponse_EdgeCases(t *testing.T) {
	t.Run("nested description object does not fool salvage when top-level description is truncated", func(t *testing.T) {
		raw := `{"meta": {"description": "nested"}, "description": "bị cắt`
		if res, salvaged, err := parseDescribeProductResponse("Áo", raw); err == nil {
			t.Fatalf("expected error, got res=%+v salvaged=%v", res, salvaged)
		}
	})

	t.Run("salvages escaped quotes in complete description after array", func(t *testing.T) {
		raw := "{\"highlights\": [\"A\", \"B\"], \"description\": \"Vải \\\"cotton\\\" thoáng mát.\", \"title_suggestion\": \"Áo"
		res, salvaged, err := parseDescribeProductResponse("Áo thun", raw)
		if err != nil {
			t.Fatalf("expected salvage success, got err=%v", err)
		}
		if !salvaged {
			t.Fatalf("expected salvaged=true")
		}
		if res.Description != `Vải "cotton" thoáng mát.` || res.TitleSuggestion != "Áo thun" {
			t.Fatalf("unexpected salvaged result: %+v", res)
		}
	})

	t.Run("rejects plain non-JSON and double-wrapped code fence", func(t *testing.T) {
		for _, raw := range []string{
			"Mô tả thuần không có JSON",
			`{"title_suggestion":"Áo","description":"` + "```json\n{\"title_suggestion\":\"Áo\"}" + `"}`,
		} {
			if res, salvaged, err := parseDescribeProductResponse("Áo", raw); err == nil {
				t.Fatalf("expected error for %q, got res=%+v salvaged=%v", raw, res, salvaged)
			}
		}
	})
}
