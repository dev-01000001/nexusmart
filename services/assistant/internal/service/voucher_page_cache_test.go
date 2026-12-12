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

func TestPageContextNormalizationAndFixedSystemPrompt(t *testing.T) {
	t.Run("unknown kind normalizes to other and untrusted strings never enter system prompt", func(t *testing.T) {
		var capturedPrompt string
		fl := &fakeLLM{
			streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				capturedPrompt = req.SystemPrompt
				_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Tôi có thể hỗ trợ bạn tra cứu thông tin cửa hàng."})
				return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
			},
		}
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     &fakeTools{},
		})

		err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-nha-co-be", UserRole: "buyer"}, ChatRequest{
			ShopID:   "shop-nha-co-be",
			Messages: []ChatMessage{{Role: "user", Content: "Xin chào"}},
			Page: &PageContext{
				Kind:        "CUSTOM_EVIL_KIND_IGNORE_RULES",
				ProductSlug: "EVIL_INJECTION_SLUG_123",
			},
		}, func(SSEEvent) error { return nil })
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if strings.Contains(capturedPrompt, "CUSTOM_EVIL_KIND_IGNORE_RULES") || strings.Contains(capturedPrompt, "EVIL_INJECTION_SLUG_123") {
			t.Fatalf("client untrusted strings leaked into system prompt:\n%s", capturedPrompt)
		}
		if !strings.Contains(capturedPrompt, "trang khác trên website cửa hàng") {
			t.Fatalf("expected fixed 'other' page prompt line, got:\n%s", capturedPrompt)
		}
	})

	t.Run("invalid product_slug or non-product kind drops slug while valid product slug is preserved", func(t *testing.T) {
		normInvalidSlug := normalizePageContext(&PageContext{
			Kind:        "product",
			ProductSlug: "Invalid_Slug/Inject",
		})
		if normInvalidSlug.Kind != "product" || normInvalidSlug.ProductSlug != "" {
			t.Fatalf("expected invalid slug dropped, got %+v", normInvalidSlug)
		}

		normTooLong := normalizePageContext(&PageContext{
			Kind:        "product",
			ProductSlug: strings.Repeat("a", 121),
		})
		if normTooLong.Kind != "product" || normTooLong.ProductSlug != "" {
			t.Fatalf("expected >120 char slug dropped, got %+v", normTooLong)
		}

		normCartWithSlug := normalizePageContext(&PageContext{
			Kind:        "cart",
			ProductSlug: "bo-but-chi-mau-go-24-sac",
		})
		if normCartWithSlug.Kind != "cart" || normCartWithSlug.ProductSlug != "" {
			t.Fatalf("expected slug dropped when kind != product, got %+v", normCartWithSlug)
		}

		normValidProduct := normalizePageContext(&PageContext{
			Kind:        "product",
			ProductSlug: "bo-but-chi-mau-go-24-sac",
		})
		if normValidProduct.Kind != "product" || normValidProduct.ProductSlug != "bo-but-chi-mau-go-24-sac" {
			t.Fatalf("expected valid product slug kept, got %+v", normValidProduct)
		}
		prompt := buildChatSystemPrompt(tools.CallContext{ShopID: "shop-nha-co-be"}, normValidProduct)
		if !strings.Contains(prompt, `"bo-but-chi-mau-go-24-sac"`) {
			t.Fatalf("expected validated product slug in system prompt:\n%s", prompt)
		}

		promptNoPage := buildChatSystemPrompt(tools.CallContext{ShopID: "shop-nha-co-be"}, nil)
		if strings.Contains(promptNoPage, "Ngữ cảnh trang hiện tại:") {
			t.Fatalf("missing page should not add page context line")
		}
	})
}

func TestStreamChatCacheKeyIncludesModelAndPageAndSkipsListVouchers(t *testing.T) {
	ctx := context.Background()

	t.Run("different model or provider or page.kind or product_slug produces distinct cache keys", func(t *testing.T) {
		sharedQuota := newFakeQuota()

		newSvc := func(providerName, model string) (*Service, *fakeLLM) {
			cfg := config.Load()
			cfg.LLMModel = model
			fl := &fakeLLM{
				name: providerName,
				streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
					_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Trả lời từ " + providerName + ":" + model})
					return llm.Usage{InputTokens: 10, OutputTokens: 10, TotalTokens: 20}, nil
				},
			}
			svc := New(Deps{
				Config:    cfg,
				LLM:       fl,
				Guardrail: &fakeGuardrail{},
				Tools:     &fakeTools{},
				Quota:     sharedQuota,
				Store:     store.NewMemoryStore(),
			})
			return svc, fl
		}

		svcMock, llmMock := newSvc("mock", "mock")
		svcAnthropicA, llmAnthropicA := newSvc("anthropic", "claude-sonnet-4-6")
		svcAnthropicB, llmAnthropicB := newSvc("anthropic", "claude-opus-5-5")

		cc := tools.CallContext{ShopID: "shop-nha-co-be", UserRole: "buyer"}
		ask := func(svc *Service, page *PageContext) (string, bool) {
			var txt strings.Builder
			var cacheHit bool
			err := svc.StreamChat(ctx, cc, ChatRequest{
				ShopID:   "shop-nha-co-be",
				Messages: []ChatMessage{{Role: "user", Content: "Cửa hàng có gì mới?"}},
				Page:     page,
			}, func(ev SSEEvent) error {
				switch ev.Type {
				case "token":
					txt.WriteString(ev.Data.(TokenEventData).Text)
				case "done":
					cacheHit = ev.Data.(DoneEventData).CacheHit
				}
				return nil
			})
			if err != nil {
				t.Fatalf("StreamChat: %v", err)
			}
			return txt.String(), cacheHit
		}

		// 1. Mock call populates cache for mock + cart.
		t1, hit1 := ask(svcMock, &PageContext{Kind: "cart"})
		if hit1 || llmMock.streamCalls != 1 {
			t.Fatalf("first mock call should miss cache: hit=%v calls=%d", hit1, llmMock.streamCalls)
		}
		// 2. Identical mock + cart hits cache.
		t2, hit2 := ask(svcMock, &PageContext{Kind: "cart"})
		if !hit2 || t2 != t1 || llmMock.streamCalls != 1 {
			t.Fatalf("second identical mock+cart call should hit cache: hit=%v calls=%d", hit2, llmMock.streamCalls)
		}
		// 3. Switching mock -> anthropic MUST NOT replay mock cache.
		t3, hit3 := ask(svcAnthropicA, &PageContext{Kind: "cart"})
		if hit3 || llmAnthropicA.streamCalls != 1 || !strings.Contains(t3, "anthropic:claude-sonnet-4-6") {
			t.Fatalf("mock->anthropic switch replayed stale cache: hit=%v text=%q calls=%d", hit3, t3, llmAnthropicA.streamCalls)
		}
		// 4. Switching anthropic model MUST NOT replay previous model cache.
		t4, hit4 := ask(svcAnthropicB, &PageContext{Kind: "cart"})
		if hit4 || llmAnthropicB.streamCalls != 1 || !strings.Contains(t4, "anthropic:claude-opus-5-5") {
			t.Fatalf("model switch replayed stale cache: hit=%v text=%q calls=%d", hit4, t4, llmAnthropicB.streamCalls)
		}
		// 5. Same model, different page.kind (cart -> product) MUST miss cache.
		_, hit5 := ask(svcAnthropicA, &PageContext{Kind: "product", ProductSlug: "sp-a"})
		if hit5 || llmAnthropicA.streamCalls != 2 {
			t.Fatalf("different page.kind should miss cache: hit=%v calls=%d", hit5, llmAnthropicA.streamCalls)
		}
		// 6. Same model, same page.kind=product, different product_slug MUST miss cache.
		_, hit6 := ask(svcAnthropicA, &PageContext{Kind: "product", ProductSlug: "sp-b"})
		if hit6 || llmAnthropicA.streamCalls != 3 {
			t.Fatalf("different product_slug should miss cache: hit=%v calls=%d", hit6, llmAnthropicA.streamCalls)
		}
	})

	t.Run("turn calling list_vouchers never writes cache even for anonymous callers", func(t *testing.T) {
		fq := newFakeQuota()
		fl := &fakeLLM{
			streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				if req.Messages[len(req.Messages)-1].Role == llm.RoleUser {
					_ = onEvent(llm.StreamEvent{
						Type: llm.EventToolCall,
						ToolCall: &llm.ToolCall{
							ID:   "tc-v1",
							Name: tools.ToolListVouchers,
						},
					})
					return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
				}
				_ = onEvent(llm.StreamEvent{
					Type: llm.EventToken,
					Text: "Mã NHACOBE10 giảm 10%, tối đa 40.000₫ cho đơn từ 250.000₫. Bạn bấm \"Áp dụng\" trên thẻ mã bên dưới.",
				})
				return llm.Usage{InputTokens: 30, OutputTokens: 20, TotalTokens: 50}, nil
			},
		}
		ft := &fakeTools{
			execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
				if name == tools.ToolListVouchers {
					return tools.Result{
						Name:    tools.ToolListVouchers,
						OK:      true,
						Private: false, // anonymous caller without cart_subtotal_vnd
						Data: map[string]any{
							"vouchers": []tools.VoucherItem{
								{
									ID:              "v-1",
									Code:            "NHACOBE10",
									DiscountType:    "PERCENT",
									DiscountPercent: 10,
									MaxDiscountVND:  40000,
									MinOrderVND:     250000,
									IsActive:        true,
									Eligible:        true,
								},
							},
						},
					}
				}
				return tools.Result{Name: name, OK: true}
			},
		}

		svc := New(Deps{
			Config:    config.Load(),
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     ft,
			Quota:     fq,
			Store:     store.NewMemoryStore(),
		})

		var out1 strings.Builder
		err := svc.StreamChat(ctx, tools.CallContext{ShopID: "shop-nha-co-be"}, ChatRequest{
			ShopID:   "shop-nha-co-be",
			Messages: []ChatMessage{{Role: "user", Content: "Cửa hàng có mã giảm giá nào?"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "token" {
				out1.WriteString(ev.Data.(TokenEventData).Text)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat 1: %v", err)
		}
		if !strings.Contains(out1.String(), "NHACOBE10") || !strings.Contains(out1.String(), "40.000₫") || !strings.Contains(out1.String(), "250.000₫") {
			t.Fatalf("grounded voucher answer was altered/blocked: %q", out1.String())
		}
		if len(fq.cache) != 0 {
			t.Fatalf("list_vouchers turn MUST NOT write cache, got %d cache entries", len(fq.cache))
		}

		// Repeat identical query -> must still miss cache and invoke LLM again.
		var cacheHit bool
		err = svc.StreamChat(ctx, tools.CallContext{ShopID: "shop-nha-co-be"}, ChatRequest{
			ShopID:   "shop-nha-co-be",
			Messages: []ChatMessage{{Role: "user", Content: "Cửa hàng có mã giảm giá nào?"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "done" {
				cacheHit = ev.Data.(DoneEventData).CacheHit
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat 2: %v", err)
		}
		if cacheHit || fl.streamCalls != 4 {
			t.Fatalf("expected cache miss on repeat list_vouchers turn, cacheHit=%v llmCalls=%d", cacheHit, fl.streamCalls)
		}
	})
}

func TestStreamChatListVouchersGroundingAllowsKnownAndBlocksFakeAmounts(t *testing.T) {
	fl := &fakeLLM{
		streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
			if req.Messages[len(req.Messages)-1].Role == llm.RoleUser {
				_ = onEvent(llm.StreamEvent{
					Type:     llm.EventToolCall,
					ToolCall: &llm.ToolCall{ID: "tc-v", Name: tools.ToolListVouchers},
				})
				return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, nil
			}
			// Sentence 1: grounded voucher amounts & bold voucher code -> allowed.
			// Sentence 2: fabricated voucher discount 99.000₫ -> blocked!
			text := "- **NHACOBE10** — giảm 10%, tối đa 40.000₫ cho đơn từ 250.000₫.\n" +
				"Mã NHACOBE10 giảm tối đa 99.000₫ cho đơn từ 250.000₫.\n" +
				"Bạn bấm \"Áp dụng\" trên thẻ mã bên dưới."
			_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: text})
			return llm.Usage{InputTokens: 30, OutputTokens: 30, TotalTokens: 60}, nil
		},
	}
	ft := &fakeTools{
		execFn: func(_ context.Context, _ tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{
				Name:    name,
				OK:      true,
				Private: true,
				Data: map[string]any{
					"vouchers": []tools.VoucherItem{
						{
							ID:                   "v-1",
							Code:                 "NHACOBE10",
							DiscountType:         "PERCENT",
							DiscountPercent:      10,
							MaxDiscountVND:       40000,
							MinOrderVND:          250000,
							IsActive:             true,
							Eligible:             true,
							EstimatedDiscountVND: 40000,
						},
					},
					"cart_subtotal_vnd": int64(500000),
				},
			}
		},
	}

	svc := New(Deps{
		Config:    config.Load(),
		LLM:       fl,
		Guardrail: guardrail.New(),
		Tools:     ft,
	})

	var out strings.Builder
	err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-nha-co-be", UserID: "u-1", UserRole: "buyer"}, ChatRequest{
		ShopID:   "shop-nha-co-be",
		Messages: []ChatMessage{{Role: "user", Content: "Có mã nào?"}},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			out.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat: %v", err)
	}
	got := out.String()
	if !strings.Contains(got, "NHACOBE10") || !strings.Contains(got, "40.000₫") || !strings.Contains(got, "250.000₫") {
		t.Fatalf("expected grounded voucher line preserved, got:\n%s", got)
	}
	if strings.Contains(got, "99.000₫") {
		t.Fatalf("expected fabricated voucher amount 99.000₫ blocked, got:\n%s", got)
	}
}
