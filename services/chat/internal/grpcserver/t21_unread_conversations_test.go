package grpcserver

import (
	"testing"

	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/service"
	"github.com/nexusmart/core/services/chat/internal/store"
)

func TestListConversationsUnreadConversationsCount(t *testing.T) {
	st := store.NewMemStore()
	h := hub.New(nil, "inst-t21", nil, nil)
	svc := service.NewChatService(st, h, nil, nil, nil)
	srv := New(svc)

	sellerCtx := ctxWithClaims("seller-t21", "seller", "shop-t21")
	otherSellerCtx := ctxWithClaims("seller-other", "seller", "shop-other")
	buyer1Ctx := ctxWithClaims("buyer-1", "buyer", "")
	buyer2Ctx := ctxWithClaims("buyer-2", "buyer", "")
	buyer3Ctx := ctxWithClaims("buyer-3", "buyer", "")

	// Conversation 1 (shop-t21): 3 unread buyer messages for seller.
	c1, err := srv.CreateOrGetConversation(buyer1Ctx, &chatv1.CreateOrGetConversationRequest{
		ShopId: "shop-t21",
	})
	if err != nil {
		t.Fatalf("create conv1: %v", err)
	}
	for i := 0; i < 3; i++ {
		if _, err := srv.SendMessage(buyer1Ctx, &chatv1.SendMessageRequest{
			ConversationId: c1.GetConversation().GetId(),
			Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
			Body:           "buyer1 message",
		}); err != nil {
			t.Fatalf("send conv1 msg %d: %v", i, err)
		}
	}

	// Conversation 2 (shop-t21): 1 unread buyer message for seller.
	c2, err := srv.CreateOrGetConversation(buyer2Ctx, &chatv1.CreateOrGetConversationRequest{
		ShopId: "shop-t21",
	})
	if err != nil {
		t.Fatalf("create conv2: %v", err)
	}
	if _, err := srv.SendMessage(buyer2Ctx, &chatv1.SendMessageRequest{
		ConversationId: c2.GetConversation().GetId(),
		Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
		Body:           "buyer2 message",
	}); err != nil {
		t.Fatalf("send conv2 msg: %v", err)
	}

	// Conversation 3 (shop-t21): 2 buyer messages, all read by seller -> 0 unread.
	c3, err := srv.CreateOrGetConversation(buyer3Ctx, &chatv1.CreateOrGetConversationRequest{
		ShopId: "shop-t21",
	})
	if err != nil {
		t.Fatalf("create conv3: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, err := srv.SendMessage(buyer3Ctx, &chatv1.SendMessageRequest{
			ConversationId: c3.GetConversation().GetId(),
			Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
			Body:           "buyer3 message",
		}); err != nil {
			t.Fatalf("send conv3 msg %d: %v", i, err)
		}
	}
	if _, err := srv.MarkRead(sellerCtx, &chatv1.MarkReadRequest{
		ConversationId: c3.GetConversation().GetId(),
	}); err != nil {
		t.Fatalf("mark conv3 read: %v", err)
	}

	// Unrelated shop conversation with unread messages must not affect shop-t21 counts.
	cOther, err := srv.CreateOrGetConversation(buyer1Ctx, &chatv1.CreateOrGetConversationRequest{
		ShopId: "shop-other",
	})
	if err != nil {
		t.Fatalf("create other shop conv: %v", err)
	}
	if _, err := srv.SendMessage(buyer1Ctx, &chatv1.SendMessageRequest{
		ConversationId: cOther.GetConversation().GetId(),
		Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
		Body:           "other shop msg",
	}); err != nil {
		t.Fatalf("send other shop msg: %v", err)
	}

	// Seller scope: 3 conversations total, 2 with unread messages (3 + 1 = 4 total unread).
	resp, err := srv.ListConversations(sellerCtx, &chatv1.ListConversationsRequest{
		Scope:    "seller",
		ShopId:   "shop-t21",
		Page:     1,
		PageSize: 20,
	})
	if err != nil {
		t.Fatalf("ListConversations seller: %v", err)
	}
	if resp.GetTotal() != 3 || resp.GetTotalUnread() != 4 || resp.GetUnreadConversations() != 2 {
		t.Fatalf("seller ListConversations: want total=3 total_unread=4 unread_conversations=2, got total=%d total_unread=%d unread_conversations=%d",
			resp.GetTotal(), resp.GetTotalUnread(), resp.GetUnreadConversations())
	}

	// Pagination (page_size=1, like GET /api/v1/seller/shell, and out-of-range page) must keep full aggregate counts.
	for _, page := range []int32{1, 5} {
		paged, err := srv.ListConversations(sellerCtx, &chatv1.ListConversationsRequest{
			Scope:    "seller",
			ShopId:   "shop-t21",
			Page:     page,
			PageSize: 1,
		})
		if err != nil {
			t.Fatalf("ListConversations page=%d: %v", page, err)
		}
		if paged.GetTotal() != 3 || paged.GetTotalUnread() != 4 || paged.GetUnreadConversations() != 2 {
			t.Fatalf("seller paged (page=%d): want total=3 total_unread=4 unread_conversations=2, got total=%d total_unread=%d unread_conversations=%d",
				page, paged.GetTotal(), paged.GetTotalUnread(), paged.GetUnreadConversations())
		}
	}

	// Seller replies in conv1 (without MarkRead) -> conv1 leaves UnrepliedOnly; UnrepliedOnly filter must apply to both total_unread and unread_conversations.
	if _, err := srv.SendMessage(sellerCtx, &chatv1.SendMessageRequest{
		ConversationId: c1.GetConversation().GetId(),
		Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
		Body:           "seller reply in conv1",
	}); err != nil {
		t.Fatalf("seller reply conv1: %v", err)
	}
	unrepliedResp, err := srv.ListConversations(sellerCtx, &chatv1.ListConversationsRequest{
		Scope:         "seller",
		ShopId:        "shop-t21",
		UnrepliedOnly: true,
		Page:          1,
		PageSize:      20,
	})
	if err != nil {
		t.Fatalf("ListConversations unreplied_only: %v", err)
	}
	if unrepliedResp.GetTotal() != 2 || unrepliedResp.GetTotalUnread() != 1 || unrepliedResp.GetUnreadConversations() != 1 {
		t.Fatalf("seller unreplied_only: want total=2 total_unread=1 unread_conversations=1, got total=%d total_unread=%d unread_conversations=%d",
			unrepliedResp.GetTotal(), unrepliedResp.GetTotalUnread(), unrepliedResp.GetUnreadConversations())
	}

	// Marking conv2 read reduces unread_conversations from 2 to 1 and total_unread from 4 to 3.
	if _, err := srv.MarkRead(sellerCtx, &chatv1.MarkReadRequest{
		ConversationId: c2.GetConversation().GetId(),
	}); err != nil {
		t.Fatalf("mark conv2 read: %v", err)
	}
	afterReadResp, err := srv.ListConversations(sellerCtx, &chatv1.ListConversationsRequest{
		Scope:    "seller",
		ShopId:   "shop-t21",
		Page:     1,
		PageSize: 20,
	})
	if err != nil {
		t.Fatalf("ListConversations after read: %v", err)
	}
	if afterReadResp.GetTotal() != 3 || afterReadResp.GetTotalUnread() != 3 || afterReadResp.GetUnreadConversations() != 1 {
		t.Fatalf("seller after read: want total=3 total_unread=3 unread_conversations=1, got total=%d total_unread=%d unread_conversations=%d",
			afterReadResp.GetTotal(), afterReadResp.GetTotalUnread(), afterReadResp.GetUnreadConversations())
	}

	// Buyer scope: buyer-1 has 1 unread from shop-t21 and 2 unread from shop-other -> total_unread=3, unread_conversations=2.
	for i := 0; i < 2; i++ {
		if _, err := srv.SendMessage(otherSellerCtx, &chatv1.SendMessageRequest{
			ConversationId: cOther.GetConversation().GetId(),
			Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
			Body:           "other shop reply",
		}); err != nil {
			t.Fatalf("other seller reply %d: %v", i, err)
		}
	}
	buyerResp, err := srv.ListConversations(buyer1Ctx, &chatv1.ListConversationsRequest{
		Scope:    "buyer",
		Page:     1,
		PageSize: 20,
	})
	if err != nil {
		t.Fatalf("ListConversations buyer: %v", err)
	}
	if buyerResp.GetTotal() != 2 || buyerResp.GetTotalUnread() != 3 || buyerResp.GetUnreadConversations() != 2 {
		t.Fatalf("buyer ListConversations: want total=2 total_unread=3 unread_conversations=2, got total=%d total_unread=%d unread_conversations=%d",
			buyerResp.GetTotal(), buyerResp.GetTotalUnread(), buyerResp.GetUnreadConversations())
	}
}
