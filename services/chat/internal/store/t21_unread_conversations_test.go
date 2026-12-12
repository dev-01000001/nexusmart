package store

import (
	"context"
	"testing"
)

func TestMemStoreListConversationsUnreadConversations(t *testing.T) {
	ctx := context.Background()
	st := NewMemStore()

	// Empty shop returns all zeroes.
	emptyRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:       "seller-1",
		CallerShopID: "shop-1",
		Scope:        ScopeSeller,
		Page:         1,
		PageSize:     20,
	})
	if err != nil {
		t.Fatalf("empty ListConversations: %v", err)
	}
	if emptyRes.Total != 0 || emptyRes.TotalUnread != 0 || emptyRes.UnreadConversations != 0 {
		t.Fatalf("empty shop: want 0/0/0, got total=%d total_unread=%d unread_conversations=%d",
			emptyRes.Total, emptyRes.TotalUnread, emptyRes.UnreadConversations)
	}

	// Create 3 conversations for shop-1:
	// - conv1: 3 unread buyer messages
	// - conv2: 1 unread buyer message + 1 seller auto-reply (auto-reply does not count as unread for seller)
	// - conv3: 2 buyer messages, marked read by seller -> 0 unread
	c1, _, err := st.CreateOrGetConversation(ctx, "buyer-1", "shop-1", "")
	if err != nil {
		t.Fatalf("create c1: %v", err)
	}
	for i := 0; i < 3; i++ {
		if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: c1.ID,
			SenderID:       "buyer-1",
			SenderRole:     RoleBuyer,
			Kind:           KindText,
			Body:           "buyer1 msg",
		}); err != nil {
			t.Fatalf("c1 msg %d: %v", i, err)
		}
	}

	c2, _, err := st.CreateOrGetConversation(ctx, "buyer-2", "shop-1", "")
	if err != nil {
		t.Fatalf("create c2: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: c2.ID,
		SenderID:       "buyer-2",
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "buyer2 msg",
	}); err != nil {
		t.Fatalf("c2 buyer msg: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: c2.ID,
		SenderID:       "shop:shop-1",
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "auto reply",
		IsAutoReply:    true,
	}); err != nil {
		t.Fatalf("c2 auto reply: %v", err)
	}

	c3, _, err := st.CreateOrGetConversation(ctx, "buyer-3", "shop-1", "")
	if err != nil {
		t.Fatalf("create c3: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: c3.ID,
			SenderID:       "buyer-3",
			SenderRole:     RoleBuyer,
			Kind:           KindText,
			Body:           "buyer3 msg",
		}); err != nil {
			t.Fatalf("c3 msg %d: %v", i, err)
		}
	}
	if _, err := st.MarkRead(ctx, c3.ID, RoleSeller, 0, ""); err != nil {
		t.Fatalf("mark c3 read: %v", err)
	}

	// Unrelated shop conversation must not bleed into shop-1 counts.
	cOther, _, err := st.CreateOrGetConversation(ctx, "buyer-1", "shop-other", "")
	if err != nil {
		t.Fatalf("create cOther: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: cOther.ID,
		SenderID:       "buyer-1",
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "other shop msg",
	}); err != nil {
		t.Fatalf("cOther msg: %v", err)
	}

	// Seller view (full page, page_size=1, and past-the-end page): total=3, total_unread=4, unread_conversations=2.
	for _, tc := range []struct {
		name     string
		page     int32
		pageSize int32
	}{
		{name: "full", page: 1, pageSize: 20},
		{name: "shell_page_size_1", page: 1, pageSize: 1},
		{name: "past_last_page", page: 5, pageSize: 1},
	} {
		res, err := st.ListConversations(ctx, ListConversationsFilter{
			UserID:       "seller-1",
			CallerShopID: "shop-1",
			Scope:        ScopeSeller,
			Page:         tc.page,
			PageSize:     tc.pageSize,
		})
		if err != nil {
			t.Fatalf("%s ListConversations: %v", tc.name, err)
		}
		if res.Total != 3 || res.TotalUnread != 4 || res.UnreadConversations != 2 {
			t.Fatalf("%s: want total=3 total_unread=4 unread_conversations=2, got total=%d total_unread=%d unread_conversations=%d",
				tc.name, res.Total, res.TotalUnread, res.UnreadConversations)
		}
	}

	// Seller human reply on c1 removes c1 from UnrepliedOnly; aggregates reflect the same filter.
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: c1.ID,
		SenderID:       "seller-1",
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "seller human reply",
	}); err != nil {
		t.Fatalf("c1 seller reply: %v", err)
	}
	unrepliedRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:        "seller-1",
		CallerShopID:  "shop-1",
		Scope:         ScopeSeller,
		UnrepliedOnly: true,
		Page:          1,
		PageSize:      20,
	})
	if err != nil {
		t.Fatalf("unreplied ListConversations: %v", err)
	}
	if unrepliedRes.Total != 2 || unrepliedRes.TotalUnread != 1 || unrepliedRes.UnreadConversations != 1 {
		t.Fatalf("unreplied: want total=2 total_unread=1 unread_conversations=1, got total=%d total_unread=%d unread_conversations=%d",
			unrepliedRes.Total, unrepliedRes.TotalUnread, unrepliedRes.UnreadConversations)
	}

	// Default scope ("") combining seller conversations (shop-1: c1 has 3 unread, c2 has 1 unread, c3 has 0)
	// and a buyer conversation where seller-1 messages shop-other (2 unread seller replies).
	cSellerAsBuyer, _, err := st.CreateOrGetConversation(ctx, "seller-1", "shop-other", "")
	if err != nil {
		t.Fatalf("create cSellerAsBuyer: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: cSellerAsBuyer.ID,
			SenderID:       "seller-other",
			SenderRole:     RoleSeller,
			Kind:           KindText,
			Body:           "reply to seller-1 as buyer",
		}); err != nil {
			t.Fatalf("cSellerAsBuyer reply %d: %v", i, err)
		}
	}
	allRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:       "seller-1",
		CallerShopID: "shop-1",
		Scope:        "",
		Page:         1,
		PageSize:     20,
	})
	if err != nil {
		t.Fatalf("default scope ListConversations: %v", err)
	}
	if allRes.Total != 4 || allRes.TotalUnread != 6 || allRes.UnreadConversations != 3 {
		t.Fatalf("default scope: want total=4 total_unread=6 unread_conversations=3, got total=%d total_unread=%d unread_conversations=%d",
			allRes.Total, allRes.TotalUnread, allRes.UnreadConversations)
	}
}
