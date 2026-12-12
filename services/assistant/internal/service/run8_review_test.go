package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type run8CartGW struct {
	addCalls   int
	lastQty    int32
	existing   int32
	stock      int32
	shopID     string
	prodName   string
	clampForce bool
}

func (g *run8CartGW) ListBuyerOrders(context.Context, string, string, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) GetOrder(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) GetCart(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) ListShopVouchers(context.Context, string, string, int64) ([]map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) ListSellerOrders(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) GetSellerBalance(context.Context, string) (map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) ListSellerProducts(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) CreateChatConversation(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *run8CartGW) AddCartItem(_ context.Context, _ string, skuID string, qty int32) (map[string]any, error) {
	g.addCalls++
	g.lastQty = qty
	nextQty := g.existing + qty
	clamped := g.clampForce
	if g.stock > 0 && nextQty > g.stock {
		nextQty = g.stock
		clamped = true
	}
	g.existing = nextQty
	return map[string]any{
		"cart": map[string]any{
			"user_id": "buyer-1",
			"shop_groups": []map[string]any{
				{
					"shop_id": g.shopID,
					"items": []map[string]any{
						{
							"sku_id":          skuID,
							"product_name":    g.prodName,
							"quantity":        nextQty,
							"available_stock": g.stock,
							"price_vnd":       int64(250000),
						},
					},
				},
			},
		},
		"clamped_to_stock": clamped,
	}, nil
}

func TestRun8Item1_AddToCartClampedToStockReporting(t *testing.T) {
	const (
		shopID  = "shop-bach-dang"
		skuUUID = "641e6ea6-25f9-4e3d-a445-589413332388"
		skuCode = "BD-AT01-M"
	)

	t.Run("turn 1 confirmation clamps qty > stock and warns buyer before pending save", func(t *testing.T) {
		gw := &run8CartGW{shopID: shopID, prodName: "Áo Thun Compact", stock: 3}
		memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{{
			ID:          "prod-1",
			ShopID:      shopID,
			Slug:        "ao-thun-compact",
			Name:        "Áo Thun Compact",
			MinPriceVND: 250000,
			InStock:     true,
			SKUs:        []retriever.SKUHit{{ID: skuUUID, SKUCode: skuCode, Name: "M", PriceVND: 250000, AvailableStock: 3}},
		}}, guardrail.New())
		pending := tools.NewMemoryPendingCartStore(nil)
		reg := tools.NewRegistry(memRet, nil, gw, guardrail.New(), nil, tools.WithPendingCartStore(pending))
		cfg := config.Load()
		cfg.CacheTTL = 0
		svc := New(Deps{
			Config:    cfg,
			LLM:       llm.NewMockProvider(380, 1900),
			Guardrail: guardrail.New(),
			Tools:     reg,
			Products:  memRet,
			Store:     store.NewMemoryStore(),
		})

		cc := tools.CallContext{UserID: "buyer-1", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-1"}
		var (
			turn1Res  *ToolResultEventData
			turn1Text strings.Builder
		)
		err := svc.StreamChat(context.Background(), cc, ChatRequest{
			ShopID:   shopID,
			Messages: []ChatMessage{{Role: "user", Content: "Thêm 5 chiếc áo thun mã " + skuCode + " vào giỏ"}},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolAddToCart {
					cp := tr
					turn1Res = &cp
				}
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					turn1Text.WriteString(tok.Text)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("turn 1 StreamChat: %v", err)
		}
		if turn1Res == nil || !turn1Res.RequiresConfirmation {
			t.Fatalf("expected requires_confirmation tool_result, got %+v", turn1Res)
		}
		if gotQty := int32FromAny(turn1Res.Data["quantity"]); gotQty != 3 {
			t.Errorf("turn 1 clamped quantity = %d, want 3 (data=%+v)", gotQty, turn1Res.Data)
		}
		if clamped, _ := turn1Res.Data["clamped_to_stock"].(bool); !clamped {
			t.Errorf("turn 1 expected clamped_to_stock=true, got %+v", turn1Res.Data)
		}
		if !strings.Contains(turn1Text.String(), "tối đa 3") {
			t.Errorf("turn 1 text should warn about stock cap 3, got %q", turn1Text.String())
		}
		if gw.addCalls != 0 {
			t.Fatalf("turn 1 must not call gateway AddCartItem, got %d", gw.addCalls)
		}
	})

	t.Run("turn 2 confirmed add when stock dropped from 5 to 3 reports clamped cart qty 3, never 'Đã thêm 5'", func(t *testing.T) {
		gw := &run8CartGW{shopID: shopID, prodName: "Áo Thun Compact", stock: 3}
		// Retriever has stale stock 5 while gateway enforces live stock 3.
		memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{{
			ID:          "prod-1",
			ShopID:      shopID,
			Slug:        "ao-thun-compact",
			Name:        "Áo Thun Compact",
			MinPriceVND: 250000,
			InStock:     true,
			SKUs:        []retriever.SKUHit{{ID: skuUUID, SKUCode: skuCode, Name: "M", PriceVND: 250000, AvailableStock: 5}},
		}}, guardrail.New())
		pending := tools.NewMemoryPendingCartStore(nil)
		_ = pending.SavePendingCart(context.Background(), "buyer-1", shopID, tools.PendingCartAction{SKUID: skuUUID, Quantity: 5}, 10*time.Minute)
		reg := tools.NewRegistry(memRet, nil, gw, guardrail.New(), nil, tools.WithPendingCartStore(pending))
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       llm.NewMockProvider(380, 1900),
			Guardrail: guardrail.New(),
			Tools:     reg,
			Products:  memRet,
			Store:     store.NewMemoryStore(),
		})

		cc := tools.CallContext{UserID: "buyer-1", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-1", Confirmed: true}
		var (
			turn2Res  *ToolResultEventData
			turn2Text strings.Builder
		)
		err := svc.StreamChat(context.Background(), cc, ChatRequest{
			ShopID:    shopID,
			Confirmed: true,
			Messages:  []ChatMessage{{Role: "user", Content: "có"}},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolAddToCart {
					cp := tr
					turn2Res = &cp
				}
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					turn2Text.WriteString(tok.Text)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("turn 2 StreamChat: %v", err)
		}
		if turn2Res == nil || !turn2Res.OK {
			t.Fatalf("expected OK add_to_cart tool_result, got %+v", turn2Res)
		}
		if gotQty := int32FromAny(turn2Res.Data["quantity"]); gotQty != 3 {
			t.Errorf("data[quantity] = %d, want 3 (must not report 5)", gotQty)
		}
		if gotCartQty := int32FromAny(turn2Res.Data["cart_quantity"]); gotCartQty != 3 {
			t.Errorf("data[cart_quantity] = %d, want 3", gotCartQty)
		}
		if clamped, _ := turn2Res.Data["clamped_to_stock"].(bool); !clamped {
			t.Errorf("expected clamped_to_stock=true, got %+v", turn2Res.Data)
		}
		reply := turn2Text.String()
		if strings.Contains(reply, "Đã thêm 5") || !strings.Contains(reply, "chỉ còn 3") || !strings.Contains(reply, "tối đa 3 ×") {
			t.Errorf("unexpected clamped confirmation text: %q", reply)
		}
	})

	t.Run("turn 2 confirmed add when cart already has 2 and stock is 3 reports capped cart total 3, never 'Đã thêm 2'", func(t *testing.T) {
		gw := &run8CartGW{shopID: shopID, prodName: "Áo Thun Compact", existing: 2, stock: 3}
		memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{{
			ID:          "prod-1",
			ShopID:      shopID,
			Slug:        "ao-thun-compact",
			Name:        "Áo Thun Compact",
			MinPriceVND: 250000,
			InStock:     true,
			SKUs:        []retriever.SKUHit{{ID: skuUUID, SKUCode: skuCode, Name: "M", PriceVND: 250000, AvailableStock: 3}},
		}}, guardrail.New())
		pending := tools.NewMemoryPendingCartStore(nil)
		_ = pending.SavePendingCart(context.Background(), "buyer-1", shopID, tools.PendingCartAction{SKUID: skuUUID, Quantity: 2}, 10*time.Minute)
		reg := tools.NewRegistry(memRet, nil, gw, guardrail.New(), nil, tools.WithPendingCartStore(pending))
		svc := New(Deps{
			Config:    config.Load(),
			LLM:       llm.NewMockProvider(380, 1900),
			Guardrail: guardrail.New(),
			Tools:     reg,
			Products:  memRet,
			Store:     store.NewMemoryStore(),
		})

		cc := tools.CallContext{UserID: "buyer-1", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-1", Confirmed: true}
		var (
			turn2Res  *ToolResultEventData
			turn2Text strings.Builder
		)
		if err := svc.StreamChat(context.Background(), cc, ChatRequest{
			ShopID:    shopID,
			Confirmed: true,
			Messages:  []ChatMessage{{Role: "user", Content: "đồng ý"}},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolAddToCart {
					cp := tr
					turn2Res = &cp
				}
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					turn2Text.WriteString(tok.Text)
				}
			}
			return nil
		}); err != nil {
			t.Fatalf("turn 2 StreamChat: %v", err)
		}
		if turn2Res == nil || !turn2Res.OK {
			t.Fatalf("expected OK tool_result, got %+v", turn2Res)
		}
		if gotCartQty := int32FromAny(turn2Res.Data["cart_quantity"]); gotCartQty != 3 {
			t.Errorf("data[cart_quantity] = %d, want 3", gotCartQty)
		}
		reply := turn2Text.String()
		if strings.Contains(reply, "Đã thêm 2") || !strings.Contains(reply, "tối đa 3 ×") {
			t.Errorf("expected truthful capped message when cart already had 2, got %q", reply)
		}
	})
}

func TestRun8Item2_HandoffDeduplicationPerTurnAndWindow(t *testing.T) {
	const (
		shopID     = "shop-bach-dang"
		chatConvID = "5ac8378c-16d9-4567-9902-89af6c884e4d"
	)
	vnLoc := time.FixedZone("ICT", 7*3600)
	currentNow := time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc)

	t.Run("max 1 handoff per StreamChat turn when LLM emits multiple handoff_to_agent calls", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
		memStore := store.NewMemoryStore()
		reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)

		var round int
		var capturedToolContents []string
		fl := &fakeLLM{
			streamFn: func(_ context.Context, req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				round++
				switch round {
				case 1:
					// Emit TWO handoff_to_agent tool calls in the same round!
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-1", Name: tools.ToolHandoffToAgent, Arguments: map[string]any{"reason": "cần gặp nhân viên lần 1"}}})
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-2", Name: tools.ToolHandoffToAgent, Arguments: map[string]any{"reason": "cần gặp nhân viên lần 2"}}})
				case 2:
					for _, m := range req.Messages {
						if m.Role == llm.RoleTool {
							capturedToolContents = append(capturedToolContents, m.Content)
						}
					}
					// Emit a 3rd call in round 2!
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-3", Name: tools.ToolHandoffToAgent, Arguments: map[string]any{"reason": "cần gặp nhân viên lần 3"}}})
				default:
					_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Đã chuyển tiếp yêu cầu của bạn."})
				}
				return llm.Usage{InputTokens: 10, OutputTokens: 10, TotalTokens: 20}, nil
			},
		}

		cfg := config.Load()
		cfg.CacheTTL = 0
		svc := New(Deps{
			Config:    cfg,
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     reg,
			Store:     memStore,
			Now:       func() time.Time { return currentNow },
		})

		var results []ToolResultEventData
		err := svc.StreamChat(context.Background(), tools.CallContext{
			UserID:    "buyer-dup-turn",
			UserRole:  "buyer",
			ShopID:    shopID,
			RawBearer: "Bearer tok-dup",
		}, ChatRequest{
			ShopID:   shopID,
			Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "tool_result" {
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
					results = append(results, tr)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if len(results) != 3 {
			t.Fatalf("expected 3 tool_result events for 3 tool calls, got %d", len(results))
		}
		if gw.createCalls != 1 {
			t.Fatalf("gateway CreateChatConversationWithMessage must be called ONCE per turn, got %d", gw.createCalls)
		}
		firstCode := results[0].Data["ticket_code"]
		for i := 1; i < len(results); i++ {
			if results[i].Data["ticket_code"] != firstCode || results[i].Data["chat_conversation_id"] != chatConvID {
				t.Errorf("call %d returned different handoff result: got %+v want code=%v", i, results[i].Data, firstCode)
			}
		}
		// Item 4 check: llm.RoleTool content must NOT leak internal ticket_id, shop_id, or duplicate conversation_id.
		if len(capturedToolContents) == 0 {
			t.Fatalf("expected captured tool message passed to LLM")
		}
		var parsed struct {
			Data map[string]any `json:"data"`
		}
		if err := json.Unmarshal([]byte(capturedToolContents[0]), &parsed); err != nil {
			t.Fatalf("unmarshal RoleTool JSON: %v", err)
		}
		for _, forbidden := range []string{"ticket_id", "shop_id", "conversation_id", "summary"} {
			if _, exists := parsed.Data[forbidden]; exists {
				t.Errorf("llm.RoleTool must not expose internal field %q: %s", forbidden, capturedToolContents[0])
			}
		}
	})

	t.Run("cross-call dedup within 10m across text handoff and button Handoff, expires after 10m", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
		memStore := store.NewMemoryStore()
		reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
		now := time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc)
		cfg := config.Load()
		cfg.CacheTTL = 0
		svc := New(Deps{
			Config:    cfg,
			LLM:       llm.NewMockProvider(380, 1900),
			Guardrail: guardrail.New(),
			Tools:     reg,
			Store:     memStore,
			Now:       func() time.Time { return now },
		})

		cc := tools.CallContext{UserID: "buyer-dup-window", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-win"}

		// 1. Text handoff via StreamChat.
		var textCode string
		if err := svc.StreamChat(context.Background(), cc, ChatRequest{
			ShopID:   shopID,
			Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "tool_result" {
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
					textCode, _ = tr.Data["ticket_code"].(string)
				}
			}
			return nil
		}); err != nil {
			t.Fatalf("first text handoff: %v", err)
		}
		if textCode == "" || gw.createCalls != 1 {
			t.Fatalf("expected 1st handoff ticket_code & 1 gateway call, got code=%q calls=%d", textCode, gw.createCalls)
		}

		// 2. Button click 3 minutes later -> MUST reuse same ticket without calling gateway again.
		now = now.Add(3 * time.Minute)
		btnRes, err := svc.Handoff(context.Background(), cc, HandoffRequest{
			ShopID: shopID,
			Reason: "Bấm nút gặp nhân viên",
		})
		if err != nil {
			t.Fatalf("button Handoff within 10m: %v", err)
		}
		if btnRes.TicketCode != textCode || btnRes.ChatConversationID != chatConvID {
			t.Errorf("button Handoff within 10m created different ticket: got code=%q conv=%q, want code=%q conv=%q",
				btnRes.TicketCode, btnRes.ChatConversationID, textCode, chatConvID)
		}
		if gw.createCalls != 1 {
			t.Errorf("deduped button Handoff must NOT post another chat summary, got createCalls=%d", gw.createCalls)
		}

		// 3. After 11 minutes -> window expired, creates a fresh ticket.
		now = now.Add(8 * time.Minute) // total +11m from initial ticket
		afterRes, err := svc.Handoff(context.Background(), cc, HandoffRequest{
			ShopID: shopID,
			Reason: "Yêu cầu mới sau 11 phút",
		})
		if err != nil {
			t.Fatalf("Handoff after 10m window: %v", err)
		}
		if afterRes.TicketID == btnRes.TicketID {
			t.Errorf("expected new ticket after 10m window expired, still got %q", afterRes.TicketID)
		}
		if gw.createCalls != 2 {
			t.Errorf("expected 2nd gateway call after window expired, got %d", gw.createCalls)
		}
	})
}

func TestRun8Item3_OwnershipBeforeToolsShopIDTrustAndBusinessErrors(t *testing.T) {
	const (
		shopID     = "shop-bach-dang"
		chatConvID = "5ac8378c-16d9-4567-9902-89af6c884e4d"
	)
	vnLoc := time.FixedZone("ICT", 7*3600)
	now := time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc)

	t.Run("foreign conversation_id is replaced BEFORE handoff tool runs so ticket never links to User A conv", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
		memStore := store.NewMemoryStore()
		reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
		cfg := config.Load()
		cfg.CacheTTL = 0
		svc := New(Deps{
			Config:    cfg,
			LLM:       llm.NewMockProvider(380, 1900),
			Guardrail: guardrail.New(),
			Tools:     reg,
			Store:     memStore,
			Now:       func() time.Time { return now },
		})

		// User A creates convA.
		convA := uuid.NewString()
		if _, err := memStore.EnsureConversation(context.Background(), store.Conversation{
			ID:     convA,
			UserID: "user-a",
			ShopID: shopID,
		}); err != nil {
			t.Fatalf("seed convA: %v", err)
		}

		// User B sends User A's convA and requests handoff.
		var doneConvID string
		err := svc.StreamChat(context.Background(), tools.CallContext{
			UserID:    "user-b",
			UserRole:  "buyer",
			ShopID:    shopID,
			RawBearer: "Bearer tok-b",
		}, ChatRequest{
			ShopID:         shopID,
			ConversationID: convA,
			Messages:       []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "done" {
				if d, ok := ev.Data.(DoneEventData); ok {
					doneConvID = d.ConversationID
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("User B StreamChat: %v", err)
		}
		if doneConvID == "" || doneConvID == convA {
			t.Fatalf("User B must get fresh conversation_id != convA, got %q", doneConvID)
		}
		ticket, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "user-b", shopID, now.Add(-time.Minute).UTC())
		if err != nil || ticket == nil {
			t.Fatalf("expected User B ticket persisted, got %+v err=%v", ticket, err)
		}
		if ticket.ConversationID == convA {
			t.Fatalf("security violation: User B handoff ticket linked to User A's conversation_id %q", convA)
		}
		if ticket.ConversationID != doneConvID {
			t.Errorf("expected ticket.ConversationID == doneConvID (%q), got %q", doneConvID, ticket.ConversationID)
		}
	})

	t.Run("empty cc.ShopID ignores LLM-generated args[shop_id], returns friendly error, creates no ticket", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
		memStore := store.NewMemoryStore()
		reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)

		var round int
		fl := &fakeLLM{
			streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				round++
				if round == 1 {
					_ = onEvent(llm.StreamEvent{
						Type: llm.EventToolCall,
						ToolCall: &llm.ToolCall{
							ID:   "tc-spoof-shop",
							Name: tools.ToolHandoffToAgent,
							Arguments: map[string]any{
								"shop_id": "shop-hallucinated-by-llm",
								"reason":  "cần gặp nhân viên",
							},
						},
					})
				} else {
					_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Vui lòng mở trợ lý từ website cửa hàng."})
				}
				return llm.Usage{InputTokens: 10, OutputTokens: 10, TotalTokens: 20}, nil
			},
		}

		svc := New(Deps{
			Config:    config.Load(),
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     reg,
			Store:     memStore,
			Now:       func() time.Time { return now },
		})

		var handoffRes *ToolResultEventData
		err := svc.StreamChat(context.Background(), tools.CallContext{
			UserID:    "buyer-noshop",
			UserRole:  "buyer",
			ShopID:    "", // Verified context has no shop!
			RawBearer: "Bearer tok-noshop",
		}, ChatRequest{
			Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "tool_result" {
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
					cp := tr
					handoffRes = &cp
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if handoffRes == nil || handoffRes.OK {
			t.Fatalf("expected failed handoff tool_result when cc.ShopID is empty, got %+v", handoffRes)
		}
		if !strings.Contains(strings.ToLower(handoffRes.Error), "website") {
			t.Errorf("expected friendly error mentioning website cửa hàng, got %q", handoffRes.Error)
		}
		if gw.createCalls != 0 {
			t.Errorf("must not call chat gateway with LLM-hallucinated shop_id, got %d calls", gw.createCalls)
		}
		if _, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-noshop", "shop-hallucinated-by-llm", now.Add(-time.Hour).UTC()); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("must not persist ticket for LLM-hallucinated shop_id, got err=%v", err)
		}
	})

	t.Run("chat 400/403/404 business errors fail cleanly without queued_offline or saving ticket", func(t *testing.T) {
		for _, tc := range []struct {
			code    int
			wantErr error
		}{
			{http.StatusBadRequest, ErrInvalidArgument},
			{http.StatusForbidden, ErrForbidden},
			{http.StatusNotFound, ErrNotFound},
		} {
			gw := &qaBuyer306FakeGW{createErr: &resilience.HTTPStatusError{StatusCode: tc.code, Body: "rejected"}}
			memStore := store.NewMemoryStore()
			reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
			cfg := config.Load()
			cfg.CacheTTL = 0
			svc := New(Deps{
				Config:    cfg,
				LLM:       llm.NewMockProvider(380, 1900),
				Guardrail: guardrail.New(),
				Tools:     reg,
				Store:     memStore,
				Now:       func() time.Time { return now },
			})

			cc := tools.CallContext{UserID: "buyer-4xx", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-4xx"}

			// Direct Service.Handoff must fail with mapped domain error and save NO ticket.
			if res, err := svc.Handoff(context.Background(), cc, HandoffRequest{ShopID: shopID, Reason: "test"}); !errors.Is(err, tc.wantErr) || res != nil {
				t.Errorf("HTTP %d direct Handoff: want %v, got res=%+v err=%v", tc.code, tc.wantErr, res, err)
			}

			// Text handoff via StreamChat must emit OK=false (not queued_offline) and save NO ticket.
			var handoffRes *ToolResultEventData
			if err := svc.StreamChat(context.Background(), cc, ChatRequest{
				ShopID:   shopID,
				Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
			}, func(ev SSEEvent) error {
				if ev.Type == "tool_result" {
					if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
						cp := tr
						handoffRes = &cp
					}
				}
				return nil
			}); err != nil {
				t.Fatalf("HTTP %d StreamChat: %v", tc.code, err)
			}
			if handoffRes == nil || handoffRes.OK {
				t.Errorf("HTTP %d StreamChat handoff must have OK=false, got %+v", tc.code, handoffRes)
			}
			if _, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-4xx", shopID, now.Add(-time.Hour).UTC()); !errors.Is(err, store.ErrNotFound) {
				t.Errorf("HTTP %d must NOT save handoff ticket, got err=%v", tc.code, err)
			}
		}
	})

	t.Run("chat 503 and DeadlineExceeded still degrade gracefully to queued_offline", func(t *testing.T) {
		for i, transientErr := range []error{
			&resilience.HTTPStatusError{StatusCode: http.StatusServiceUnavailable},
			context.DeadlineExceeded,
		} {
			gw := &qaBuyer306FakeGW{createErr: transientErr}
			memStore := store.NewMemoryStore()
			reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
			svc := New(Deps{
				Config:    config.Load(),
				LLM:       llm.NewMockProvider(380, 1900),
				Guardrail: guardrail.New(),
				Tools:     reg,
				Store:     memStore,
				Now:       func() time.Time { return now },
			})
			res, err := svc.Handoff(context.Background(), tools.CallContext{
				UserID:    "buyer-5xx-" + string(rune('a'+i)),
				UserRole:  "buyer",
				ShopID:    shopID,
				RawBearer: "Bearer tok-5xx",
			}, HandoffRequest{ShopID: shopID, Reason: "test"})
			if err != nil || res == nil || res.Status != "queued_offline" {
				t.Errorf("transient error %v: expected queued_offline, got res=%+v err=%v", transientErr, res, err)
			}
		}
	})
}

func TestRun8Item5_AfterHoursHealthyChatUsesConnectedWithoutPlatformHours(t *testing.T) {
	const (
		shopID     = "shop-bach-dang"
		chatConvID = "5ac8378c-16d9-4567-9902-89af6c884e4d"
	)
	vnLoc := time.FixedZone("ICT", 7*3600)
	// 23:30 VN (L2: platform business hours removed; healthy chat is always connected without 08:00–22:00 copy).
	afterHoursTime := time.Date(2026, 12, 2, 23, 30, 0, 0, vnLoc)

	gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
	memStore := store.NewMemoryStore()
	reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
	cfg := config.Load()
	cfg.CacheTTL = 0
	svc := New(Deps{
		Config:    cfg,
		LLM:       llm.NewMockProvider(0, 0),
		Guardrail: guardrail.New(),
		Tools:     reg,
		Store:     memStore,
		Now:       func() time.Time { return afterHoursTime },
	})

	var (
		handoffRes  *ToolResultEventData
		textBuilder strings.Builder
	)
	err := svc.StreamChat(context.Background(), tools.CallContext{
		UserID:    "buyer-night",
		UserRole:  "buyer",
		ShopID:    shopID,
		RawBearer: "Bearer tok-night",
	}, ChatRequest{
		ShopID:   shopID,
		Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
	}, func(ev SSEEvent) error {
		switch ev.Type {
		case "tool_result":
			if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
				cp := tr
				handoffRes = &cp
			}
		case "token":
			if tok, ok := ev.Data.(TokenEventData); ok {
				textBuilder.WriteString(tok.Text)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("after-hours StreamChat: %v", err)
	}
	if handoffRes == nil || !handoffRes.OK {
		t.Fatalf("expected OK handoff tool_result, got %+v", handoffRes)
	}
	if statusVal, _ := handoffRes.Data["status"].(string); statusVal != "connected" {
		t.Errorf("L2: healthy chat status at 23:30 VN = %q, want connected", statusVal)
	}
	if within, ok := handoffRes.Data["within_business_hours"].(bool); !ok || !within {
		t.Errorf("L2: within_business_hours = %v (ok=%v), want true", handoffRes.Data["within_business_hours"], ok)
	}
	if est, _ := handoffRes.Data["estimated_response"].(string); est != "" {
		t.Errorf("L2: estimated_response = %q, want empty", est)
	}
	if gotChatConv, _ := handoffRes.Data["chat_conversation_id"].(string); gotChatConv != chatConvID {
		t.Errorf("healthy chat should keep chat_conversation_id=%q, got %q", chatConvID, gotChatConv)
	}
	saved, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-night", shopID, afterHoursTime.Add(-time.Minute).UTC())
	if err != nil || saved == nil {
		t.Fatalf("expected saved ticket, got %+v err=%v", saved, err)
	}
	if saved.Status != "connected" {
		t.Errorf("saved ticket status = %q, want connected", saved.Status)
	}
	reply := textBuilder.String()
	for _, forbidden := range []string{"08:00", "22:00", "giờ hỗ trợ", "Ngoài giờ làm việc"} {
		if strings.Contains(reply, forbidden) {
			t.Errorf("L2: reply must not mention platform hours %q: %q", forbidden, reply)
		}
	}
	if !strings.Contains(reply, "nhân viên cửa hàng") || !strings.Contains(reply, "Tin nhắn") {
		t.Errorf("L2: reply missing expected handoff copy: %q", reply)
	}
}
