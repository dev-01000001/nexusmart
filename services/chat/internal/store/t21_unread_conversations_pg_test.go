package store

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/chat/internal/db"
)

func TestPGStoreListConversationsUnreadConversations_Postgres(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_CHAT_DB_URL"))
	if dsn == "" {
		t.Skip("set TEST_CHAT_DB_URL to run real Postgres store tests")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if err := db.EnsureDatabase(ctx, dsn); err != nil {
		t.Fatalf("EnsureDatabase: %v", err)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	shopID := "shop-pg-t21-" + uuid.NewString()
	otherShopID := "shop-pg-t21-other-" + uuid.NewString()
	sellerID := "seller-pg-t21-" + uuid.NewString()
	otherSellerID := "seller-pg-t21-other-" + uuid.NewString()
	buyer1 := "buyer1-pg-t21-" + uuid.NewString()
	buyer2 := "buyer2-pg-t21-" + uuid.NewString()
	buyer3 := "buyer3-pg-t21-" + uuid.NewString()
	defer func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM chat_conversations WHERE shop_id IN ($1, $2)`, shopID, otherShopID)
	}()

	st := NewPGStore(pool)

	// 0. Empty shop: COUNT(*) FILTER must return 0 cleanly without NULL scan error.
	emptyRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:       sellerID,
		CallerShopID: shopID,
		Scope:        ScopeSeller,
		Page:         1,
		PageSize:     20,
	})
	if err != nil {
		t.Fatalf("empty shop ListConversations: %v", err)
	}
	if emptyRes.Total != 0 || emptyRes.TotalUnread != 0 || emptyRes.UnreadConversations != 0 {
		t.Fatalf("empty shop: want 0/0/0, got total=%d total_unread=%d unread_conversations=%d",
			emptyRes.Total, emptyRes.TotalUnread, emptyRes.UnreadConversations)
	}

	// 1. Seed 3 conversations for shopID:
	//    - c1: 3 unread buyer messages
	//    - c2: 1 unread buyer message + 1 seller auto-reply (seller unread = 1)
	//    - c3: 2 buyer messages, marked read by seller (seller unread = 0)
	c1, _, err := st.CreateOrGetConversation(ctx, buyer1, shopID, "")
	if err != nil {
		t.Fatalf("create c1: %v", err)
	}
	for i := 0; i < 3; i++ {
		if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: c1.ID,
			SenderID:       buyer1,
			SenderRole:     RoleBuyer,
			Kind:           KindText,
			Body:           "buyer1 msg",
		}); err != nil {
			t.Fatalf("c1 msg %d: %v", i, err)
		}
	}

	c2, _, err := st.CreateOrGetConversation(ctx, buyer2, shopID, "")
	if err != nil {
		t.Fatalf("create c2: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: c2.ID,
		SenderID:       buyer2,
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "buyer2 msg",
	}); err != nil {
		t.Fatalf("c2 buyer msg: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: c2.ID,
		SenderID:       "shop:" + shopID,
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "auto reply",
		IsAutoReply:    true,
	}); err != nil {
		t.Fatalf("c2 auto reply: %v", err)
	}

	c3, _, err := st.CreateOrGetConversation(ctx, buyer3, shopID, "")
	if err != nil {
		t.Fatalf("create c3: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: c3.ID,
			SenderID:       buyer3,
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

	// Unrelated shop conversation must stay isolated.
	cOther, _, err := st.CreateOrGetConversation(ctx, buyer1, otherShopID, "")
	if err != nil {
		t.Fatalf("create cOther: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: cOther.ID,
		SenderID:       buyer1,
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "other shop msg",
	}); err != nil {
		t.Fatalf("cOther msg: %v", err)
	}

	// 2. Seller scope (full page, page_size=1, and past-the-end page): total=3, total_unread=4, unread_conversations=2.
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
			UserID:       sellerID,
			CallerShopID: shopID,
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

	// 3. UnrepliedOnly applies equally to total_unread and unread_conversations.
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: c1.ID,
		SenderID:       sellerID,
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "seller reply c1",
	}); err != nil {
		t.Fatalf("c1 seller reply: %v", err)
	}
	unrepliedRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:        sellerID,
		CallerShopID:  shopID,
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

	// 4. MarkRead on c2 drops unread_conversations to 1 and total_unread to 3.
	if _, err := st.MarkRead(ctx, c2.ID, RoleSeller, 0, ""); err != nil {
		t.Fatalf("mark c2 read: %v", err)
	}
	afterReadRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:       sellerID,
		CallerShopID: shopID,
		Scope:        ScopeSeller,
		Page:         1,
		PageSize:     20,
	})
	if err != nil {
		t.Fatalf("after read ListConversations: %v", err)
	}
	if afterReadRes.Total != 3 || afterReadRes.TotalUnread != 3 || afterReadRes.UnreadConversations != 1 {
		t.Fatalf("after read: want total=3 total_unread=3 unread_conversations=1, got total=%d total_unread=%d unread_conversations=%d",
			afterReadRes.Total, afterReadRes.TotalUnread, afterReadRes.UnreadConversations)
	}

	// 5. Buyer scope & mixed default scope ("") with buyer + seller conversations.
	for i := 0; i < 2; i++ {
		if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: cOther.ID,
			SenderID:       otherSellerID,
			SenderRole:     RoleSeller,
			Kind:           KindText,
			Body:           "other shop reply",
		}); err != nil {
			t.Fatalf("cOther reply %d: %v", i, err)
		}
	}
	buyerRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:   buyer1,
		Scope:    ScopeBuyer,
		Page:     1,
		PageSize: 20,
	})
	if err != nil {
		t.Fatalf("buyer ListConversations: %v", err)
	}
	if buyerRes.Total != 2 || buyerRes.TotalUnread != 3 || buyerRes.UnreadConversations != 2 {
		t.Fatalf("buyer scope: want total=2 total_unread=3 unread_conversations=2, got total=%d total_unread=%d unread_conversations=%d",
			buyerRes.Total, buyerRes.TotalUnread, buyerRes.UnreadConversations)
	}

	cSellerAsBuyer, _, err := st.CreateOrGetConversation(ctx, sellerID, otherShopID, "")
	if err != nil {
		t.Fatalf("create cSellerAsBuyer: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: cSellerAsBuyer.ID,
			SenderID:       otherSellerID,
			SenderRole:     RoleSeller,
			Kind:           KindText,
			Body:           "reply to seller as buyer",
		}); err != nil {
			t.Fatalf("cSellerAsBuyer reply %d: %v", i, err)
		}
	}
	mixedRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:       sellerID,
		CallerShopID: shopID,
		Scope:        "",
		Page:         1,
		PageSize:     20,
	})
	if err != nil {
		t.Fatalf("mixed scope ListConversations: %v", err)
	}
	if mixedRes.Total != 4 || mixedRes.TotalUnread != 5 || mixedRes.UnreadConversations != 2 {
		t.Fatalf("mixed scope: want total=4 total_unread=5 unread_conversations=2, got total=%d total_unread=%d unread_conversations=%d",
			mixedRes.Total, mixedRes.TotalUnread, mixedRes.UnreadConversations)
	}
}
