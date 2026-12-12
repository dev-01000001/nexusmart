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
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func TestSearchProductsFlashSale_CompactSSEAndGrounding(t *testing.T) {
	t.Parallel()

	const (
		shopID         = "shop-bach-dang"
		endsAtStr      = "2026-12-12T09:01:59Z"
		endsAtLocalStr = "16:01 12/12/2026"
	)

	hits := []retriever.ProductHit{
		{
			ID:              "prod-flash-1",
			ShopID:          shopID,
			ShopName:        "Xưởng Dệt Bạch Đằng",
			Category:        "Áo thun",
			Name:            "Áo thun Cotton Compact",
			Slug:            "ao-thun-cotton-compact",
			MinPriceVND:     199000,
			MaxPriceVND:     229000,
			FlashSaleEndsAt: endsAtStr,
			InStock:         true,
			DefaultSKUID:    "sku-sale",
			SKUs: []retriever.SKUHit{
				{
					ID:               "sku-sale",
					SKUCode:          "BD-AT-DEN-M",
					Name:             "Đen / M",
					PriceVND:         199000,
					FlashPriceVND:    149000,
					OriginalPriceVND: 199000,
					AvailableStock:   10,
					Attributes:       map[string]string{"color": "Đen", "size": "M"},
				},
				{
					ID:             "sku-regular",
					SKUCode:        "BD-AT-TRANG-L",
					Name:           "Trắng / L",
					PriceVND:       229000,
					AvailableStock: 8,
					Attributes:     map[string]string{"color": "Trắng", "size": "L"},
				},
			},
		},
		{
			ID:           "prod-regular-2",
			ShopID:       shopID,
			ShopName:     "Xưởng Dệt Bạch Đằng",
			Category:     "Áo polo",
			Name:         "Áo Polo Pique",
			Slug:         "ao-polo-pique",
			MinPriceVND:  299000,
			MaxPriceVND:  299000,
			InStock:      true,
			DefaultSKUID: "sku-polo-1",
			SKUs: []retriever.SKUHit{
				{
					ID:             "sku-polo-1",
					SKUCode:        "BD-PL-XANH-M",
					Name:           "Xanh / M",
					PriceVND:       299000,
					AvailableStock: 5,
				},
			},
		},
	}

	var (
		round         int
		compactToLLM  string
		emittedResult *ToolResultEventData
		streamedText  strings.Builder
		convID        string
	)
	fl := &fakeLLM{
		streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
			round++
			if round == 1 {
				_ = onEvent(llm.StreamEvent{
					Type: llm.EventToolCall,
					ToolCall: &llm.ToolCall{
						ID:        "tc-fs-1",
						Name:      tools.ToolSearchProducts,
						Arguments: map[string]any{"query": "áo"},
					},
				})
				return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
			}
			for _, m := range req.Messages {
				if m.Role == llm.RoleTool && m.ToolName == tools.ToolSearchProducts {
					compactToLLM = m.Content
				}
			}
			// Sentence 1: grounded Flash Sale price (149.000₫) + original price (199.000₫) -> ALLOWED
			// Sentence 2: grounded non-sale SKU price (229.000₫) -> ALLOWED
			// Sentence 3: fabricated price (88.000₫) -> MUST BE BLOCKED
			_ = onEvent(llm.StreamEvent{
				Type: llm.EventToken,
				Text: "- **Áo thun Cotton Compact** (Đen / M): **Giá Flash Sale** 149.000₫ (giá gốc 199.000₫).\n" +
					"- Phiên bản Trắng / L giá thường 229.000₫.\n" +
					"- Phiên bản đặc biệt chỉ 88.000₫.",
			})
			return llm.Usage{InputTokens: 40, OutputTokens: 30, TotalTokens: 70}, nil
		},
	}

	searchTool := &fakeTools{
		execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{
				Name: name,
				OK:   true,
				Data: map[string]any{
					"shop_id":  shopID,
					"products": hits,
					"total":    int64(len(hits)),
					"count":    len(hits),
				},
			}
		},
	}

	memStore := store.NewMemoryStore()
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       fl,
		Guardrail: guardrail.New(),
		Tools:     searchTool,
		Store:     memStore,
	})

	err := svc.StreamChat(context.Background(), tools.CallContext{
		UserID:   "buyer-fs-1",
		UserRole: "buyer",
		ShopID:   shopID,
	}, ChatRequest{
		ShopID:   shopID,
		Messages: []ChatMessage{{Role: "user", Content: "Áo thun Cotton Compact giá bao nhiêu?"}},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "tool_result":
			tr := ev.Data.(ToolResultEventData)
			emittedResult = &tr
		case "token":
			streamedText.WriteString(ev.Data.(TokenEventData).Text)
		case "done":
			convID = ev.Data.(DoneEventData).ConversationID
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat: %v", err)
	}

	// 1. Verify compact JSON sent to LLM (tool_compact.go).
	var compactPayload struct {
		OK   bool `json:"ok"`
		Data struct {
			Products []map[string]any `json:"products"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(compactToLLM), &compactPayload); err != nil {
		t.Fatalf("unmarshal compact JSON %q: %v", compactToLLM, err)
	}
	if len(compactPayload.Data.Products) != 2 {
		t.Fatalf("expected 2 compact products, got %d: %s", len(compactPayload.Data.Products), compactToLLM)
	}
	p0 := compactPayload.Data.Products[0]
	if p0["flash_sale_ends_at_local"] != endsAtLocalStr {
		t.Errorf("compact product[0] expected flash_sale_ends_at_local=%q, got %v", endsAtLocalStr, p0["flash_sale_ends_at_local"])
	}
	if _, hasRawEnds := p0["flash_sale_ends_at"]; hasRawEnds {
		t.Errorf("compact product[0] must omit raw UTC flash_sale_ends_at, got %v", p0["flash_sale_ends_at"])
	}
	if int64(p0["min_price_vnd"].(float64)) != 199000 || int64(p0["max_price_vnd"].(float64)) != 229000 {
		t.Errorf("compact product[0] regular min/max changed: %v", p0)
	}
	skus0 := p0["skus"].([]any)
	saleSKUCompact := skus0[0].(map[string]any)
	regSKUCompact := skus0[1].(map[string]any)
	if int64(saleSKUCompact["price_vnd"].(float64)) != 199000 ||
		int64(saleSKUCompact["flash_price_vnd"].(float64)) != 149000 ||
		int64(saleSKUCompact["original_price_vnd"].(float64)) != 199000 {
		t.Errorf("compact sale SKU unexpected: %v", saleSKUCompact)
	}
	if _, hasFlash := regSKUCompact["flash_price_vnd"]; hasFlash {
		t.Errorf("compact non-sale SKU must omit flash_price_vnd, got %v", regSKUCompact)
	}
	if _, hasOrig := regSKUCompact["original_price_vnd"]; hasOrig {
		t.Errorf("compact non-sale SKU must omit original_price_vnd, got %v", regSKUCompact)
	}
	if int64(regSKUCompact["price_vnd"].(float64)) != 229000 {
		t.Errorf("compact non-sale SKU price_vnd changed: %v", regSKUCompact)
	}
	p1 := compactPayload.Data.Products[1]
	if _, hasEnds := p1["flash_sale_ends_at_local"]; hasEnds {
		t.Errorf("compact non-sale product must omit flash_sale_ends_at_local, got %v", p1)
	}
	if _, hasRawEnds := p1["flash_sale_ends_at"]; hasRawEnds {
		t.Errorf("compact non-sale product must omit flash_sale_ends_at, got %v", p1)
	}

	// 2. Verify SSE tool_result JSON sent to widget.
	if emittedResult == nil {
		t.Fatalf("expected SSE tool_result event")
	}
	sseBytes, err := json.Marshal(emittedResult)
	if err != nil {
		t.Fatalf("marshal SSE tool_result: %v", err)
	}
	var ssePayload struct {
		Data struct {
			Products []map[string]any `json:"products"`
		} `json:"data"`
	}
	if err := json.Unmarshal(sseBytes, &ssePayload); err != nil {
		t.Fatalf("unmarshal SSE tool_result: %v", err)
	}
	sseP0 := ssePayload.Data.Products[0]
	if sseP0["flash_sale_ends_at"] != endsAtStr {
		t.Errorf("SSE product[0] expected flash_sale_ends_at=%q, got %v", endsAtStr, sseP0["flash_sale_ends_at"])
	}
	if int64(sseP0["min_price_vnd"].(float64)) != 199000 || int64(sseP0["max_price_vnd"].(float64)) != 229000 {
		t.Errorf("SSE product[0] regular min/max changed: %v", sseP0)
	}
	sseSKUs0 := sseP0["skus"].([]any)
	sseSale := sseSKUs0[0].(map[string]any)
	sseReg := sseSKUs0[1].(map[string]any)
	if int64(sseSale["price_vnd"].(float64)) != 199000 ||
		int64(sseSale["flash_price_vnd"].(float64)) != 149000 ||
		int64(sseSale["original_price_vnd"].(float64)) != 199000 {
		t.Errorf("SSE sale SKU unexpected: %v", sseSale)
	}
	if _, hasFlash := sseReg["flash_price_vnd"]; hasFlash {
		t.Errorf("SSE non-sale SKU must omit flash_price_vnd: %v", sseReg)
	}
	if _, hasOrig := sseReg["original_price_vnd"]; hasOrig {
		t.Errorf("SSE non-sale SKU must omit original_price_vnd: %v", sseReg)
	}
	if _, hasEnds := ssePayload.Data.Products[1]["flash_sale_ends_at"]; hasEnds {
		t.Errorf("SSE non-sale product must omit flash_sale_ends_at: %v", ssePayload.Data.Products[1])
	}

	// 3. Verify grounding allowed Flash Sale + original + regular SKU prices and blocked fabricated price.
	gotText := streamedText.String()
	if !strings.Contains(gotText, "149.000₫") || !strings.Contains(gotText, "199.000₫") {
		t.Errorf("expected grounded Flash Sale (149.000₫) and original (199.000₫) prices preserved, got %q", gotText)
	}
	if !strings.Contains(gotText, "229.000₫") {
		t.Errorf("expected grounded regular SKU price (229.000₫) preserved, got %q", gotText)
	}
	if strings.Contains(gotText, "88.000₫") || strings.Contains(gotText, "Phiên bản đặc biệt") {
		t.Errorf("expected fabricated price 88.000₫ blocked by grounding, got %q", gotText)
	}

	// 4. Verify multi-turn follow-up keeps Flash Sale price 149.000₫ grounded via persisted snapshot.
	followUpLLM := &fakeLLM{
		streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
			_ = onEvent(llm.StreamEvent{
				Type: llm.EventToken,
				Text: "Phiên bản Đen / M đang áp dụng giá Flash Sale 149.000₫ (giá gốc 199.000₫).",
			})
			return llm.Usage{InputTokens: 20, OutputTokens: 15, TotalTokens: 35}, nil
		},
	}
	svcFollow := New(Deps{
		Config:    config.Load(),
		LLM:       followUpLLM,
		Guardrail: guardrail.New(),
		Tools:     searchTool,
		Store:     memStore,
	})
	var followOut strings.Builder
	err = svcFollow.StreamChat(context.Background(), tools.CallContext{
		UserID:   "buyer-fs-1",
		UserRole: "buyer",
		ShopID:   shopID,
	}, ChatRequest{
		ConversationID: convID,
		ShopID:         shopID,
		Messages: []ChatMessage{
			{Role: "user", Content: "Áo thun Cotton Compact giá bao nhiêu?"},
			{Role: "assistant", Content: gotText},
			{Role: "user", Content: "Nhắc lại giúp tôi giá Flash Sale của màu Đen size M"},
		},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			followOut.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("follow-up StreamChat: %v", err)
	}
	if !strings.Contains(followOut.String(), "149.000₫") || !strings.Contains(followOut.String(), "199.000₫") {
		t.Errorf("expected multi-turn follow-up Flash Sale price grounded, got %q", followOut.String())
	}
}

func TestSearchProductsFlashSale_MockProviderDisplaysFlashPriceFirst(t *testing.T) {
	t.Parallel()

	const shopID = "shop-bach-dang"
	guard := guardrail.New()
	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{
			ID:              "prod-fs-mock",
			ShopID:          shopID,
			ShopName:        "Xưởng Dệt Bạch Đằng",
			Category:        "Áo thun",
			Name:            "Áo thun Cotton Compact",
			MinPriceVND:     199000,
			MaxPriceVND:     229000,
			FlashSaleEndsAt: "2026-12-12T16:59:59Z",
			InStock:         true,
			SKUs: []retriever.SKUHit{
				{
					ID:               "sku-sale",
					Name:             "Đen / M",
					PriceVND:         199000,
					FlashPriceVND:    149000,
					OriginalPriceVND: 199000,
					AvailableStock:   10,
				},
				{
					ID:             "sku-regular",
					Name:           "Trắng / L",
					PriceVND:       229000,
					AvailableStock: 8,
				},
			},
		},
	}, guard)
	toolReg := tools.NewRegistry(memRet, nil, nil, guard, nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guard,
		Tools:     toolReg,
		Products:  memRet,
	})

	var out strings.Builder
	err := svc.StreamChat(context.Background(), tools.CallContext{
		UserRole: "buyer",
		ShopID:   shopID,
	}, ChatRequest{
		ShopID:   shopID,
		Messages: []ChatMessage{{Role: "user", Content: "Tìm áo thun Cotton Compact"}},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			out.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat with MockProvider: %v", err)
	}

	got := out.String()
	flashIdx := strings.Index(got, "149.000₫")
	origIdx := strings.Index(got, "199.000₫")
	if flashIdx < 0 || origIdx < 0 {
		t.Fatalf("expected mock response to include Flash Sale 149.000₫ and original 199.000₫, got %q", got)
	}
	if flashIdx >= origIdx {
		t.Errorf("expected Flash Sale price (149.000₫) reported BEFORE original price (199.000₫), got %q", got)
	}
	if !strings.Contains(got, "229.000₫") {
		t.Errorf("expected non-sale SKU price (229.000₫) in mock response, got %q", got)
	}

	// Verify active Flash Sale search turns are never cached across requests.
	qMgr := quota.NewMemoryManager(quota.Config{DailyUserTokenLimit: 100000, DailyCostLimitVND: 1000000})
	svcCached := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guard,
		Tools:     toolReg,
		Products:  memRet,
		Quota:     qMgr,
	})
	for attempt := 1; attempt <= 2; attempt++ {
		var hit bool
		if err := svcCached.StreamChat(context.Background(), tools.CallContext{
			UserRole: "buyer",
			ShopID:   shopID,
		}, ChatRequest{
			ShopID:   shopID,
			Messages: []ChatMessage{{Role: "user", Content: "Tìm áo thun Cotton Compact"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "done" {
				hit = ev.Data.(DoneEventData).CacheHit
			}
			return nil
		}); err != nil {
			t.Fatalf("attempt %d StreamChat: %v", attempt, err)
		}
		if hit {
			t.Fatalf("attempt %d: expected CacheHit=false for active Flash Sale product search", attempt)
		}
	}
}

func TestFormatFlashSaleEndsAtLocal(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		in   string
		want string
	}{
		{name: "utc_same_day", in: "2026-12-12T09:01:59Z", want: "16:01 12/12/2026"},
		{name: "utc_day_rollover", in: "2026-12-12T18:30:00Z", want: "01:30 13/12/2026"},
		{name: "rfc3339_nano", in: "2026-12-12T09:01:59.500Z", want: "16:01 12/12/2026"},
		{name: "empty", in: "  ", want: ""},
	}
	for _, tc := range cases {
		if got := formatFlashSaleEndsAtLocal(tc.in); got != tc.want {
			t.Errorf("%s: formatFlashSaleEndsAtLocal(%q) = %q, want %q", tc.name, tc.in, got, tc.want)
		}
	}
}
