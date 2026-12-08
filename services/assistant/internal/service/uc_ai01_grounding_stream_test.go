package service

import (
	"context"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type scriptedStreamLLM struct {
	rounds []func(req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error)
	calls  int
}

func (m *scriptedStreamLLM) Name() string { return "scripted-mock" }

func (m *scriptedStreamLLM) Complete(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
	return llm.CompleteResponse{Text: "ok"}, nil
}

func (m *scriptedStreamLLM) StreamChat(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
	idx := m.calls
	m.calls++
	if idx < len(m.rounds) {
		return m.rounds[idx](req, onEvent)
	}
	return llm.Usage{}, nil
}

func TestUCAI01_MidStreamHallucinatedSentenceBlockedBeforeSSE(t *testing.T) {
	reg := prometheus.NewRegistry()
	metrics := NewMetrics(reg)

	mockLLM := &scriptedStreamLLM{
		rounds: []func(req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error){
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				err := onEvent(llm.StreamEvent{
					Type: llm.EventToolCall,
					ToolCall: &llm.ToolCall{
						ID:        "tc_search",
						Name:      tools.ToolSearchProducts,
						Arguments: map[string]any{"query": "áo thun"},
					},
				})
				return llm.Usage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}, err
			},
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				// Stream small chunks containing:
				// 1. Valid intro sentence
				// 2. Valid retrieved product sentence
				// 3. Hallucinated mid-stream sentence with fake product ID & fake price
				// 4. Hallucinated mid-stream sentence with wrong price (no prod ID)
				// 5. Valid closing sentence
				text := "Dưới đây là sản phẩm phù hợp tại cửa hàng:\n" +
					"- **Áo Thun Compact Đen** (Mã: `prod-bd-01`) — Giá: 249.000₫ (Còn hàng)\n" +
					"- **Áo Khoác Siêu Nhân** (Mã: `prod-fake-999`) — Giá: 999.000₫ (Còn hàng)\n" +
					"Ngoài ra bạn có thể mua **Giày Gucci Bịa** giá 15.000.000₫.\n" +
					"Vui lòng cho biết mã SKU nếu bạn muốn thêm vào giỏ hàng."
				runes := []rune(text)
				for i := 0; i < len(runes); i += 7 {
					end := i + 7
					if end > len(runes) {
						end = len(runes)
					}
					if err := onEvent(llm.StreamEvent{Type: llm.EventToken, Text: string(runes[i:end])}); err != nil {
						return llm.Usage{}, err
					}
				}
				return llm.Usage{InputTokens: 40, OutputTokens: 80, TotalTokens: 120}, nil
			},
		},
	}

	ft := &fakeTools{
		execFn: func(_ context.Context, cc tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{
				Name: name,
				OK:   true,
				Data: map[string]any{
					"shop_id": cc.ShopID,
					"products": []retriever.ProductHit{
						{
							ID:          "prod-bd-01",
							ShopID:      "shop-bach-dang",
							Name:        "Áo Thun Compact Đen",
							MinPriceVND: 249000,
							MaxPriceVND: 249000,
							InStock:     true,
							SKUs: []retriever.SKUHit{
								{ID: "sku-bd-01-m", SKUCode: "BD-01-M", Name: "Size M", PriceVND: 249000, AvailableStock: 5},
							},
						},
						// Simulate a stray cross-shop hit from a buggy backend: must NOT leak into product cards.
						{
							ID:          "prod-other-99",
							ShopID:      "shop-other",
							Name:        "Áo Khác Shop",
							MinPriceVND: 199000,
							MaxPriceVND: 199000,
							InStock:     true,
						},
					},
				},
			}
		},
	}

	svc := New(Deps{
		LLM:       mockLLM,
		Guardrail: guardrail.New(),
		Tools:     ft,
		Metrics:   metrics,
	})

	var tokens []string
	var doneData DoneEventData
	err := svc.StreamChat(context.Background(), tools.CallContext{
		ShopID:   "shop-bach-dang",
		UserRole: "buyer",
	}, ChatRequest{
		ShopID: "shop-bach-dang",
		Messages: []ChatMessage{
			{Role: "user", Content: "Tìm áo thun màu đen"},
		},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "token":
			tokens = append(tokens, ev.Data.(TokenEventData).Text)
		case "done":
			doneData = ev.Data.(DoneEventData)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat error: %v", err)
	}

	full := strings.Join(tokens, "")
	if strings.Contains(full, "prod-fake-999") || strings.Contains(full, "Áo Khoác Siêu Nhân") || strings.Contains(full, "999.000") {
		t.Fatalf("hallucinated product ID sentence leaked to SSE client:\n%s", full)
	}
	if strings.Contains(full, "Giày Gucci Bịa") || strings.Contains(full, "15.000.000") {
		t.Fatalf("hallucinated price/name sentence leaked to SSE client:\n%s", full)
	}
	if strings.Contains(full, "[Lưu ý xác thực]") {
		t.Fatalf("should drop hallucinated sentence pre-emission instead of appending post-hoc warning:\n%s", full)
	}
	if !strings.Contains(full, "Áo Thun Compact Đen") || !strings.Contains(full, "249.000₫") {
		t.Fatalf("expected grounded product sentence to be preserved, got:\n%s", full)
	}
	if !strings.Contains(full, "Vui lòng cho biết mã SKU") {
		t.Fatalf("expected valid closing sentence to be preserved, got:\n%s", full)
	}

	// Verify hallucination guardrail metric incremented.
	gotMetric := counterMetricValue(t, reg, "assistant_guardrail_blocks_total", map[string]string{
		"category": "hallucination",
		"stage":    "grounding",
	})
	if gotMetric < 1 {
		t.Fatalf("expected hallucination grounding metric >= 1, got %v", gotMetric)
	}

	// Verify product cards in DoneEventData strictly come from retrieved products of the allowed shop.
	if len(doneData.Products) != 1 || doneData.Products[0].ID != "prod-bd-01" {
		t.Fatalf("expected DoneEventData.Products to contain only allowed-shop retrieved product, got %+v", doneData.Products)
	}
}

func TestUCAI01_AllHallucinatedEmptyRetrievalReplacedWithSafeNoResult(t *testing.T) {
	mockLLM := &scriptedStreamLLM{
		rounds: []func(req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error){
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				err := onEvent(llm.StreamEvent{
					Type: llm.EventToken,
					Text: "Cửa hàng có sẵn iPhone 16 Pro Max giá 28.990.000₫ ngay hôm nay.",
				})
				return llm.Usage{InputTokens: 15, OutputTokens: 20, TotalTokens: 35}, err
			},
		},
	}

	svc := New(Deps{
		LLM:       mockLLM,
		Guardrail: guardrail.New(),
		Tools:     &fakeTools{},
	})

	var tokens []string
	var doneData DoneEventData
	err := svc.StreamChat(context.Background(), tools.CallContext{
		ShopID:   "shop-bach-dang",
		UserRole: "buyer",
	}, ChatRequest{
		ShopID: "shop-bach-dang",
		Messages: []ChatMessage{
			{Role: "user", Content: "Cửa hàng có bán iPhone 16 Pro Max không?"},
		},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "token":
			tokens = append(tokens, ev.Data.(TokenEventData).Text)
		case "done":
			doneData = ev.Data.(DoneEventData)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat error: %v", err)
	}

	full := strings.Join(tokens, "")
	if strings.Contains(full, "28.990.000") || strings.Contains(full, "iPhone 16") {
		t.Fatalf("hallucinated empty-retrieval sentence must not reach client:\n%s", full)
	}
	if !strings.Contains(full, "chưa có sản phẩm phù hợp") {
		t.Fatalf("expected safe no-products message, got:\n%s", full)
	}
	if len(doneData.Products) != 0 {
		t.Fatalf("expected 0 product cards on empty retrieval, got %+v", doneData.Products)
	}
}

func TestUCAI01_ValidGroundedResponseUnchanged(t *testing.T) {
	expected := "Dưới đây là các sản phẩm phù hợp hiện có tại cửa hàng:\n" +
		"- **Áo Thun Compact Đen** (Mã: `prod-bd-01`) — Giá: 249.000₫ (Còn hàng)\n" +
		"Nếu bạn muốn thêm sản phẩm vào giỏ hàng, vui lòng cung cấp mã SKU và số lượng mong muốn."

	mockLLM := &scriptedStreamLLM{
		rounds: []func(req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error){
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				err := onEvent(llm.StreamEvent{
					Type: llm.EventToolCall,
					ToolCall: &llm.ToolCall{
						ID:   "tc_1",
						Name: tools.ToolSearchProducts,
					},
				})
				return llm.Usage{TotalTokens: 10}, err
			},
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				runes := []rune(expected)
				for i := 0; i < len(runes); i += 5 {
					end := i + 5
					if end > len(runes) {
						end = len(runes)
					}
					if err := onEvent(llm.StreamEvent{Type: llm.EventToken, Text: string(runes[i:end])}); err != nil {
						return llm.Usage{}, err
					}
				}
				return llm.Usage{TotalTokens: 40}, nil
			},
		},
	}

	ft := &fakeTools{
		execFn: func(_ context.Context, cc tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{
				Name: name,
				OK:   true,
				Data: map[string]any{
					"products": []retriever.ProductHit{
						{
							ID:          "prod-bd-01",
							ShopID:      cc.ShopID,
							Name:        "Áo Thun Compact Đen",
							MinPriceVND: 249000,
							MaxPriceVND: 249000,
							InStock:     true,
						},
					},
				},
			}
		},
	}

	svc := New(Deps{
		LLM:       mockLLM,
		Guardrail: guardrail.New(),
		Tools:     ft,
	})

	var tokens []string
	err := svc.StreamChat(context.Background(), tools.CallContext{
		ShopID:   "shop-bach-dang",
		UserRole: "buyer",
	}, ChatRequest{
		ShopID:   "shop-bach-dang",
		Messages: []ChatMessage{{Role: "user", Content: "Tìm áo thun"}},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			tokens = append(tokens, ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat error: %v", err)
	}
	if got := strings.Join(tokens, ""); got != expected {
		t.Fatalf("valid grounded response was altered:\ngot:  %q\nwant: %q", got, expected)
	}
	if len(tokens) < 2 {
		t.Fatalf("expected incremental sentence streaming (>=2 token events), got %d", len(tokens))
	}
}

func counterMetricValue(t *testing.T, reg *prometheus.Registry, name string, wantLabels map[string]string) float64 {
	t.Helper()
	mfs, err := reg.Gather()
	if err != nil {
		t.Fatalf("Gather metrics: %v", err)
	}
	for _, mf := range mfs {
		if mf.GetName() != name {
			continue
		}
		for _, m := range mf.GetMetric() {
			matched := true
			for k, v := range wantLabels {
				found := false
				for _, lp := range m.GetLabel() {
					if lp.GetName() == k && lp.GetValue() == v {
						found = true
						break
					}
				}
				if !found {
					matched = false
					break
				}
			}
			if matched {
				return m.GetCounter().GetValue()
			}
		}
	}
	return 0
}

func TestUCAI01_BlocksWrongPriceAndUngroundedBoldNameWithoutID(t *testing.T) {
	mockLLM := &scriptedStreamLLM{
		rounds: []func(req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error){
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				return llm.Usage{TotalTokens: 10}, onEvent(llm.StreamEvent{
					Type:     llm.EventToolCall,
					ToolCall: &llm.ToolCall{ID: "tc_1", Name: tools.ToolSearchProducts},
				})
			},
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				text := "Cửa hàng có sản phẩm phù hợp dưới 300.000₫:\n" +
					"- **Áo Thun Compact Đen** — Giá: 249.000₫ (Còn hàng)\n" +
					"Áo Thun Compact Đen đang khuyến mãi chỉ 10.000₫.\n" +
					"- **Áo Khoác Bịa Không Có Giá** (Còn hàng)\n" +
					"Bạn cần thêm thông tin gì không?"
				return llm.Usage{TotalTokens: 50}, onEvent(llm.StreamEvent{Type: llm.EventToken, Text: text})
			},
		},
	}

	ft := &fakeTools{
		execFn: func(_ context.Context, cc tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{
				Name: name,
				OK:   true,
				Data: map[string]any{
					"products": []retriever.ProductHit{{
						ID:          "prod-bd-01",
						ShopID:      cc.ShopID,
						Name:        "Áo Thun Compact Đen",
						MinPriceVND: 249000,
						MaxPriceVND: 249000,
						InStock:     true,
					}},
				},
			}
		},
	}

	svc := New(Deps{LLM: mockLLM, Guardrail: guardrail.New(), Tools: ft})
	var out strings.Builder
	err := svc.StreamChat(context.Background(), tools.CallContext{ShopID: "shop-bach-dang", UserRole: "buyer"}, ChatRequest{
		ShopID:   "shop-bach-dang",
		Messages: []ChatMessage{{Role: "user", Content: "Tìm áo thun dưới 300.000đ"}},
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
	if strings.Contains(got, "10.000₫") {
		t.Fatalf("wrong price leaked to user:\n%s", got)
	}
	if strings.Contains(got, "Áo Khoác Bịa Không Có Giá") {
		t.Fatalf("ungrounded bold product name leaked to user:\n%s", got)
	}
	if !strings.Contains(got, "dưới 300.000₫") {
		t.Fatalf("valid budget echo sentence was falsely blocked:\n%s", got)
	}
	if !strings.Contains(got, "Áo Thun Compact Đen") || !strings.Contains(got, "249.000₫") {
		t.Fatalf("valid grounded product sentence was lost:\n%s", got)
	}
}
