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
		cfg.BusinessHourStart = 8
		cfg.BusinessHourEnd = 22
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

	t.Run("authenticated buyer typing 'Tôi cần gặp nhân viên' creates HandoffTicket, emits full tool_result, and shows #HT-... code", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
		svc, memStore := newSvc(gw, time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc))

		var (
			textBuilder strings.Builder
			handoffRes  *ToolResultEventData
		)
		err := svc.StreamChat(context.Background(), tools.CallContext{
			UserID:    "buyer-06",
			UserRole:  "buyer",
			ShopID:    shopID,
			RawBearer: "Bearer buyer-06-jwt",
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
		if handoffRes == nil {
			t.Fatalf("expected tool_result for handoff_to_agent")
		}
		if !handoffRes.OK || handoffRes.RequiresAuth {
			t.Fatalf("expected OK=true RequiresAuth=false, got %+v", handoffRes)
		}

		ticketID, _ := handoffRes.Data["ticket_id"].(string)
		if _, err := uuid.Parse(ticketID); err != nil {
			t.Fatalf("expected valid UUID ticket_id in tool_result.Data, got %q (data=%+v)", ticketID, handoffRes.Data)
		}
		wantTicketCode := expectedTicketCodeFromUUID(ticketID)
		gotTicketCode, _ := handoffRes.Data["ticket_code"].(string)
		if gotTicketCode != wantTicketCode || !qaHandoffTicketCodeRe.MatchString(gotTicketCode) {
			t.Fatalf("tool_result ticket_code = %q, want %q (data=%+v)", gotTicketCode, wantTicketCode, handoffRes.Data)
		}
		if gotConv, _ := handoffRes.Data["conversation_id"].(string); gotConv != chatConvID {
			t.Errorf("tool_result conversation_id = %q, want %q", gotConv, chatConvID)
		}
		if gotChatConv, _ := handoffRes.Data["chat_conversation_id"].(string); gotChatConv != chatConvID {
			t.Errorf("tool_result chat_conversation_id = %q, want %q", gotChatConv, chatConvID)
		}
		if gotShop, _ := handoffRes.Data["shop_id"].(string); gotShop != shopID {
			t.Errorf("tool_result shop_id = %q, want %q", gotShop, shopID)
		}
		if gotStatus, _ := handoffRes.Data["status"].(string); gotStatus != "connected" {
			t.Errorf("tool_result status = %q, want connected", gotStatus)
		}
		if within, ok := handoffRes.Data["within_business_hours"].(bool); !ok || !within {
			t.Errorf("tool_result within_business_hours = %v (ok=%v), want true", handoffRes.Data["within_business_hours"], ok)
		}
		if est, _ := handoffRes.Data["estimated_response"].(string); strings.TrimSpace(est) == "" {
			t.Errorf("tool_result estimated_response must not be empty: %+v", handoffRes.Data)
		}
		if sum, _ := handoffRes.Data["summary"].(string); strings.TrimSpace(sum) == "" {
			t.Errorf("tool_result summary must not be empty: %+v", handoffRes.Data)
		}

		// Verify HandoffTicket was persisted in store (same as Service.Handoff button).
		saved, err := memStore.GetHandoffTicket(context.Background(), ticketID)
		if err != nil || saved == nil {
			t.Fatalf("expected persisted HandoffTicket id=%s, got ticket=%+v err=%v", ticketID, saved, err)
		}
		if saved.UserID != "buyer-06" || saved.ShopID != shopID || saved.ChatConversationID != chatConvID || saved.Status != "connected" {
			t.Errorf("unexpected persisted HandoffTicket: %+v", saved)
		}

		// Verify gateway received buyer JWT + shop_id + summary message.
		if gw.createCalls != 1 || gw.lastBearer != "Bearer buyer-06-jwt" || gw.lastShopID != shopID || strings.TrimSpace(gw.lastInitialMsg) == "" {
			t.Errorf("unexpected gateway CreateChatConversationWithMessage call: %+v", gw)
		}

		// Verify assistant reply text shows #HT-... ticket code and never leaks raw UUIDs.
		reply := textBuilder.String()
		if !strings.Contains(reply, wantTicketCode) {
			t.Errorf("assistant reply must include ticket code %q, got %q", wantTicketCode, reply)
		}
		if qaHandoffUUIDRe.MatchString(reply) {
			t.Errorf("assistant reply must not leak raw UUID, got %q", reply)
		}
		if strings.Contains(reply, "..") {
			t.Errorf("assistant reply must not contain double period, got %q", reply)
		}
	})

	t.Run("offline chat fallback still creates #HT-... ticket and leaves conversation_id empty", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{createErr: errors.New("chat unavailable")}
		svc, memStore := newSvc(gw, time.Date(2026, 12, 2, 23, 30, 0, 0, vnLoc))

		var (
			textBuilder strings.Builder
			handoffRes  *ToolResultEventData
		)
		err := svc.StreamChat(context.Background(), tools.CallContext{
			UserID:    "buyer-10",
			UserRole:  "buyer",
			ShopID:    shopID,
			RawBearer: "Bearer buyer-10-jwt",
		}, ChatRequest{
			ShopID: shopID,
			Messages: []ChatMessage{
				{Role: "user", Content: "Tôi cần gặp nhân viên hỗ trợ"},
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
		if handoffRes == nil || !handoffRes.OK {
			t.Fatalf("expected OK handoff tool_result, got %+v", handoffRes)
		}
		ticketID, _ := handoffRes.Data["ticket_id"].(string)
		wantTicketCode := expectedTicketCodeFromUUID(ticketID)
		if gotCode, _ := handoffRes.Data["ticket_code"].(string); gotCode != wantTicketCode {
			t.Fatalf("offline ticket_code = %q, want %q", gotCode, wantTicketCode)
		}
		if gotConv, _ := handoffRes.Data["conversation_id"].(string); gotConv != "" {
			t.Errorf("offline handoff must leave conversation_id empty (never AI conv ID), got %q", gotConv)
		}
		if gotStatus, _ := handoffRes.Data["status"].(string); gotStatus != "queued_offline" {
			t.Errorf("offline status = %q, want queued_offline", gotStatus)
		}
		if within, ok := handoffRes.Data["within_business_hours"].(bool); !ok || within {
			t.Errorf("expected within_business_hours=false at 23:30 VN, got %v (ok=%v)", handoffRes.Data["within_business_hours"], ok)
		}
		saved, err := memStore.GetHandoffTicket(context.Background(), ticketID)
		if err != nil || saved == nil {
			t.Fatalf("expected offline HandoffTicket persisted, got ticket=%+v err=%v", saved, err)
		}
		reply := textBuilder.String()
		if !strings.Contains(reply, wantTicketCode) {
			t.Errorf("offline reply must include %q, got %q", wantTicketCode, reply)
		}
		if qaHandoffUUIDRe.MatchString(reply) {
			t.Errorf("offline reply must not leak raw UUID, got %q", reply)
		}
		if strings.Contains(reply, "..") {
			t.Errorf("offline reply must not contain double period, got %q", reply)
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
