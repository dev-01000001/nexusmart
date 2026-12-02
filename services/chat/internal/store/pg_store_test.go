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

func TestPGStoreUnrepliedIgnoresAutoReply_Postgres(t *testing.T) {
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
		t.Fatalf("Migrate (1st pass): %v", err)
	}

	shopID := "shop-pg-unreplied-" + uuid.NewString()
	buyerID := "buyer-pg-unreplied-" + uuid.NewString()
	sellerID := "seller-pg-unreplied-" + uuid.NewString()
	defer func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM chat_conversations WHERE shop_id = $1`, shopID)
	}()

	st := NewPGStore(pool)
	conv, created, err := st.CreateOrGetConversation(ctx, buyerID, shopID, "pg-unreplied.nexusmart.localhost")
	if err != nil || !created {
		t.Fatalf("CreateOrGetConversation: created=%v err=%v", created, err)
	}

	// 1. Buyer sends message + auto-reply fires -> MUST remain in UnrepliedOnly with preview & unread intact.
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       buyerID,
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "Sản phẩm này còn hàng không shop?",
	}); err != nil {
		t.Fatalf("buyer message 1: %v", err)
	}
	const autoReplyText = "Trả lời tự động: Shop đã nhận tin nhắn."
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "shop:" + shopID,
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           autoReplyText,
		IsAutoReply:    true,
	}); err != nil {
		t.Fatalf("auto-reply message 1: %v", err)
	}

	resAfterAuto, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:        sellerID,
		CallerShopID:  shopID,
		Scope:         ScopeSeller,
		UnrepliedOnly: true,
	})
	if err != nil || resAfterAuto.Total != 1 || len(resAfterAuto.Conversations) != 1 {
		t.Fatalf("PG UnrepliedOnly after auto-reply: want 1, got res=%+v err=%v", resAfterAuto, err)
	}
	c := resAfterAuto.Conversations[0]
	if c.LastMessagePreview != autoReplyText || c.LastMessageSenderRole != RoleSeller || c.LastHumanSenderRole != RoleBuyer || c.UnreadCount != 1 {
		t.Fatalf("unexpected PG conversation state after auto-reply: %+v", c)
	}

	// 2. Simulate pre-migration DB row (last_human_sender_role='') and run db.Migrate twice -> idempotent backfill restores 'buyer'.
	if _, err := pool.Exec(ctx, `UPDATE chat_conversations SET last_human_sender_role = '' WHERE id = $1`, conv.ID); err != nil {
		t.Fatalf("reset last_human_sender_role: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (backfill pass): %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (idempotent repeat pass): %v", err)
	}
	backfilled, err := st.GetConversation(ctx, conv.ID)
	if err != nil || backfilled.LastHumanSenderRole != RoleBuyer {
		t.Fatalf("expected idempotent migration backfill last_human_sender_role='buyer', got conv=%+v err=%v", backfilled, err)
	}

	// 3. Human seller replies -> exits UnrepliedOnly.
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       sellerID,
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "Chào bạn, sản phẩm vẫn còn hàng.",
		IsAutoReply:    false,
	}); err != nil {
		t.Fatalf("seller reply: %v", err)
	}
	resAfterSeller, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:        sellerID,
		CallerShopID:  shopID,
		Scope:         ScopeSeller,
		UnrepliedOnly: true,
	})
	if err != nil || resAfterSeller.Total != 0 || len(resAfterSeller.Conversations) != 0 {
		t.Fatalf("PG UnrepliedOnly after real seller reply: want 0, got res=%+v err=%v", resAfterSeller, err)
	}

	// 4. Buyer sends another message -> re-enters UnrepliedOnly (even if followed by another auto-reply).
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       buyerID,
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "Giao trong hôm nay được không?",
	}); err != nil {
		t.Fatalf("buyer message 2: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "shop:" + shopID,
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "Trả lời tự động lần 2.",
		IsAutoReply:    true,
	}); err != nil {
		t.Fatalf("auto-reply message 2: %v", err)
	}
	resAgain, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID:        sellerID,
		CallerShopID:  shopID,
		Scope:         ScopeSeller,
		UnrepliedOnly: true,
	})
	if err != nil || resAgain.Total != 1 || len(resAgain.Conversations) != 1 || resAgain.Conversations[0].UnreadCount != 2 {
		t.Fatalf("PG UnrepliedOnly after buyer follow-up + auto-reply: want 1 (unread=2), got res=%+v err=%v", resAgain, err)
	}
}
