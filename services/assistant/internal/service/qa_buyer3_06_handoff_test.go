package service

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

var (
	qaHandoffUUIDRe       = regexp.MustCompile(`[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}`)
	qaHandoffTicketCodeRe = regexp.MustCompile(`^#HT-[0-9A-F]{8}$`)
)

type qaBuyer306FakeGW struct {
	createCalls    int
	lastBearer     string
	lastShopID     string
	lastInitialMsg string
	chatConvID     string
	createErr      error
}

func (g *qaBuyer306FakeGW) ListBuyerOrders(context.Context, string, string, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) GetOrder(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) AddCartItem(context.Context, string, string, int32) (map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) GetCart(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) ListShopVouchers(context.Context, string, string, int64) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) ListSellerOrders(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) GetSellerBalance(context.Context, string) (map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) ListSellerProducts(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *qaBuyer306FakeGW) CreateChatConversation(ctx context.Context, rawBearer, shopID string) (map[string]any, error) {
	return g.CreateChatConversationWithMessage(ctx, rawBearer, shopID, "")
}
func (g *qaBuyer306FakeGW) CreateChatConversationWithMessage(_ context.Context, rawBearer, shopID, initialMsg string) (map[string]any, error) {
	g.createCalls++
	g.lastBearer = rawBearer
	g.lastShopID = shopID
	g.lastInitialMsg = initialMsg
	if g.createErr != nil {
		return nil, g.createErr
	}
	return map[string]any{
		"conversation": map[string]any{
			"id":      g.chatConvID,
			"shop_id": shopID,
		},
		"created": true,
	}, nil
}

func expectedTicketCodeFromUUID(raw string) string {
	hexOnly := strings.ReplaceAll(strings.TrimSpace(raw), "-", "")
	if len(hexOnly) < 8 {
		return ""
	}
	return "#HT-" + strings.ToUpper(hexOnly[len(hexOnly)-8:])
}

func TestQABuyer306_ChatTextHandoffMatchesButtonTicketFlow(t *testing.T) {
	const (
		shopID     = "shop-nha-co-be"
		chatConvID = "5ac8378c-16d9-4567-9902-89af6c884e4d"
	)

	newSvc := func(gw *qaBuyer306FakeGW, now time.Time) (*Service, *store.MemoryStore) {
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
		return svc, memStore
	}

	vnLoc := time.FixedZone("ICT", 7*3600)

	t.Run("authenticated buyer typing 'Tôi cần gặp nhân viên' returns handoff_offer without side effects, and explicit button Handoff creates #HT-... ticket", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
		svc, memStore := newSvc(gw, time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc))

		cc := tools.CallContext{
			UserID:    "buyer-06",
			UserRole:  "buyer",
			ShopID:    shopID,
			RawBearer: "Bearer buyer-06-jwt",
		}
		var (
			textBuilder strings.Builder
			handoffRes  *ToolResultEventData
		)
		err := svc.StreamChat(context.Background(), cc, ChatRequest{
			ShopID: shopID,
			Messages: []ChatMessage{
				{Role: "user", Content: "Tôi cần gặp nhân viên"},
			},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					textBuilder.WriteString(tok.Text)
				}
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
					cp := tr
					handoffRes = &cp
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat error: %v", err)
		}
		if handoffRes == nil || !handoffRes.OK || handoffRes.RequiresAuth {
			t.Fatalf("expected OK=true RequiresAuth=false handoff_offer tool_result, got %+v", handoffRes)
		}
		if len(handoffRes.Data) != 1 || handoffRes.Data["handoff_offer"] != true {
			t.Fatalf("v-10: handoff_to_agent must return exact {handoff_offer: true}, got %+v", handoffRes.Data)
		}
		if gw.createCalls != 0 {
			t.Fatalf("v-10: StreamChat handoff_to_agent must NOT call gateway, got %d calls", gw.createCalls)
		}
		if _, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-06", shopID, time.Date(2026, 12, 2, 13, 0, 0, 0, vnLoc).UTC()); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("v-10: StreamChat handoff_to_agent must NOT save ticket, got err=%v", err)
		}
		if !strings.Contains(textBuilder.String(), "Chuyển cho nhân viên cửa hàng") {
			t.Errorf("assistant offer reply must instruct buyer to click button, got %q", textBuilder.String())
		}

		// Explicit button click calls Service.Handoff -> opens chat + saves #HT-... ticket.
		btnRes, err := svc.Handoff(context.Background(), cc, HandoffRequest{
			ShopID:   shopID,
			Reason:   "Tôi cần gặp nhân viên",
			Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
		})
		if err != nil {
			t.Fatalf("Service.Handoff error: %v", err)
		}
		saved, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-06", shopID, time.Date(2026, 12, 2, 13, 0, 0, 0, vnLoc).UTC())
		if err != nil || saved == nil {
			t.Fatalf("expected persisted HandoffTicket, got ticket=%+v err=%v", saved, err)
		}
		if _, err := uuid.Parse(saved.ID); err != nil {
			t.Fatalf("expected valid UUID saved ticket ID, got %q", saved.ID)
		}
		wantTicketCode := expectedTicketCodeFromUUID(saved.ID)
		if btnRes.TicketCode != wantTicketCode || !qaHandoffTicketCodeRe.MatchString(btnRes.TicketCode) {
			t.Fatalf("Handoff ticket_code = %q, want %q", btnRes.TicketCode, wantTicketCode)
		}
		if btnRes.ChatConversationID != chatConvID || btnRes.Status != "connected" || !btnRes.WithinBusinessHours || btnRes.EstimatedResponse != "" {
			t.Errorf("unexpected HandoffResult: %+v", btnRes)
		}
		if saved.UserID != "buyer-06" || saved.ShopID != shopID || saved.ChatConversationID != chatConvID || saved.Status != "connected" || strings.TrimSpace(saved.Summary) == "" {
			t.Errorf("unexpected persisted HandoffTicket: %+v", saved)
		}
		if gw.createCalls != 1 || gw.lastBearer != "Bearer buyer-06-jwt" || gw.lastShopID != shopID || strings.TrimSpace(gw.lastInitialMsg) == "" {
			t.Errorf("unexpected gateway CreateChatConversationWithMessage call: %+v", gw)
		}
		if qaHandoffUUIDRe.MatchString(btnRes.TicketCode) {
			t.Errorf("ticket_code must not leak raw UUID: %q", btnRes.TicketCode)
		}
	})

	t.Run("offline chat fallback via Service.Handoff still creates #HT-... ticket and leaves chat_conversation_id empty", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{createErr: errors.New("chat unavailable")}
		svc, memStore := newSvc(gw, time.Date(2026, 12, 2, 23, 30, 0, 0, vnLoc))

		btnRes, err := svc.Handoff(context.Background(), tools.CallContext{
			UserID:    "buyer-10",
			UserRole:  "buyer",
			ShopID:    shopID,
			RawBearer: "Bearer buyer-10-jwt",
		}, HandoffRequest{
			ShopID:   shopID,
			Reason:   "Tôi cần gặp nhân viên hỗ trợ",
			Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên hỗ trợ"}},
		})
		if err != nil {
			t.Fatalf("Service.Handoff offline error: %v", err)
		}
		saved, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-10", shopID, time.Date(2026, 12, 2, 22, 30, 0, 0, vnLoc).UTC())
		if err != nil || saved == nil {
			t.Fatalf("expected offline HandoffTicket persisted, got ticket=%+v err=%v", saved, err)
		}
		wantTicketCode := expectedTicketCodeFromUUID(saved.ID)
		if btnRes.TicketCode != wantTicketCode {
			t.Fatalf("offline ticket_code = %q, want %q", btnRes.TicketCode, wantTicketCode)
		}
		if btnRes.ChatConversationID != "" || btnRes.ConversationID != "" {
			t.Errorf("offline handoff must leave chat_conversation_id empty (never AI conv ID), got %+v", btnRes)
		}
		if btnRes.Status != "queued_offline" || !btnRes.WithinBusinessHours {
			t.Errorf("unexpected offline status/hours: %+v", btnRes)
		}
	})

	t.Run("unauthenticated buyer typing 'Tôi cần gặp nhân viên' requires auth and creates no ticket", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
		svc, _ := newSvc(gw, time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc))

		var (
			textBuilder strings.Builder
			handoffRes  *ToolResultEventData
		)
		err := svc.StreamChat(context.Background(), tools.CallContext{
			ShopID: shopID,
		}, ChatRequest{
			ShopID: shopID,
			Messages: []ChatMessage{
				{Role: "user", Content: "Tôi cần gặp nhân viên"},
			},
		}, func(ev SSEEvent) error {
			switch ev.Type {
			case "token":
				if tok, ok := ev.Data.(TokenEventData); ok {
					textBuilder.WriteString(tok.Text)
				}
			case "tool_result":
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
					cp := tr
					handoffRes = &cp
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat error: %v", err)
		}
		if handoffRes == nil || handoffRes.OK || !handoffRes.RequiresAuth {
			t.Fatalf("expected RequiresAuth=true OK=false, got %+v", handoffRes)
		}
		if gw.createCalls != 0 {
			t.Errorf("expected 0 chat gateway calls for unauthenticated user, got %d", gw.createCalls)
		}
		if !strings.Contains(strings.ToLower(textBuilder.String()), "đăng nhập") {
			t.Errorf("expected login prompt in reply, got %q", textBuilder.String())
		}
	})
}

func TestFormatHandoffTicketCode(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"97e5ef7b-0f75-4da8-babf-624723ca3676", "#HT-23CA3676"},
		{"5AC8378C-16D9-4567-9902-89AF6C884E4D", "#HT-6C884E4D"},
		{"HT-1234", "#HT-1234"},
		{"#HT-ABCD", "#HT-ABCD"},
		{"", ""},
		{"   ", ""},
		{"ab", ""},
		{"invalid space code", ""},
	}
	for _, tc := range cases {
		if got := FormatHandoffTicketCode(tc.in); got != tc.want {
			t.Errorf("FormatHandoffTicketCode(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
