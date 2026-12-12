package router

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestSellerShellReturnsUnreadChatAndUnreadConversationsCounts(t *testing.T) {
	h := newShellTestHarness(t, 180)
	h.chat.resp = &chatv1.ListConversationsResponse{
		Conversations: []*chatv1.Conversation{
			{Id: "conv-1", ShopId: "shop-a", UnreadCount: 3},
		},
		Total:               3,
		TotalUnread:         4,
		UnreadConversations: 2,
	}

	tok, _, _, err := h.authMgr.SignAccessToken("seller-a", "seller", "shop-a")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	rec := h.doGet("/api/v1/seller/shell", tok)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/seller/shell: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	var raw map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("decode raw JSON: %v", err)
	}
	if _, hasDegraded := raw["degraded"]; hasDegraded {
		t.Fatalf("expected no degraded field, got %v", raw["degraded"])
	}

	gotUnreadChat, okChat := raw["unread_chat_count"].(float64)
	if !okChat || int64(gotUnreadChat) != 4 {
		t.Fatalf("unread_chat_count: want 4, got %v (present=%v)", raw["unread_chat_count"], okChat)
	}
	gotUnreadConvs, okConvs := raw["unread_conversations_count"].(float64)
	if !okConvs || int64(gotUnreadConvs) != 2 {
		t.Fatalf("unread_conversations_count: want 2, got %v (present=%v)", raw["unread_conversations_count"], okConvs)
	}
}

func TestSellerShellClampsNegativeUnreadConversationsCount(t *testing.T) {
	h := newShellTestHarness(t, 180)
	h.chat.resp = &chatv1.ListConversationsResponse{
		Total:               1,
		TotalUnread:         -3,
		UnreadConversations: -1,
	}

	tok, _, _, err := h.authMgr.SignAccessToken("seller-a", "seller", "shop-a")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	rec := h.doGet("/api/v1/seller/shell", tok)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/seller/shell: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	var raw map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("decode raw JSON: %v", err)
	}
	gotUnreadChat, okChat := raw["unread_chat_count"].(float64)
	if !okChat || int64(gotUnreadChat) != 0 {
		t.Fatalf("unread_chat_count: want clamped 0, got %v (present=%v)", raw["unread_chat_count"], okChat)
	}
	gotUnreadConvs, okConvs := raw["unread_conversations_count"].(float64)
	if !okConvs || int64(gotUnreadConvs) != 0 {
		t.Fatalf("unread_conversations_count: want clamped 0, got %v (present=%v)", raw["unread_conversations_count"], okConvs)
	}
}

func TestSellerShellChatErrorDegradesUnreadCountsGracefully(t *testing.T) {
	h := newShellTestHarness(t, 180)
	h.chat.err = status.Error(codes.Unavailable, "chat unavailable")

	tok, _, _, err := h.authMgr.SignAccessToken("seller-a", "seller", "shop-a")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	rec := h.doGet("/api/v1/seller/shell", tok)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/seller/shell on chat error: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	var raw map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("decode raw JSON: %v", err)
	}
	gotUnreadChat, okChat := raw["unread_chat_count"].(float64)
	if !okChat || int64(gotUnreadChat) != 0 {
		t.Fatalf("unread_chat_count on chat error: want 0, got %v (present=%v)", raw["unread_chat_count"], okChat)
	}
	gotUnreadConvs, okConvs := raw["unread_conversations_count"].(float64)
	if !okConvs || int64(gotUnreadConvs) != 0 {
		t.Fatalf("unread_conversations_count on chat error: want 0, got %v (present=%v)", raw["unread_conversations_count"], okConvs)
	}

	var typed sellerShellResponseDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &typed); err != nil {
		t.Fatalf("decode typed DTO: %v", err)
	}
	if !reflect.DeepEqual(typed.Degraded, []string{"chat"}) {
		t.Fatalf("degraded: want [chat], got %v", typed.Degraded)
	}
	if typed.Shop == nil || typed.Orders == nil || typed.PendingReturnsCount != 3 || typed.Site == nil {
		t.Fatalf("expected remaining 4 sections intact on chat error, got %+v", typed)
	}
}
