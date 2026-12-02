package store

import (
	"context"
	"io/fs"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/chat/internal/db"
	"github.com/nexusmart/core/services/chat/migrations"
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

	// 2. Re-running db.Migrate twice consecutively when column + index already exist MUST succeed as a true no-op
	// (no table lock / no repeated backfill UPDATE scan).
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (2nd pass): %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (3rd pass): %v", err)
	}
	stillBuyer, err := st.GetConversation(ctx, conv.ID)
	if err != nil || stillBuyer.LastHumanSenderRole != RoleBuyer {
		t.Fatalf("expected last_human_sender_role='buyer' preserved after repeat Migrate, got conv=%+v err=%v", stillBuyer, err)
	}

	// 2b. Verify one-time upgrade + backfill + idempotent no-op in a fresh isolated schema (000001 -> data -> 000002 x2).
	testMigration000002IsolatedSchema(ctx, t, pool)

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

func testMigration000002IsolatedSchema(ctx context.Context, t *testing.T, pool *pgxpool.Pool) {
	t.Helper()

	schemaName := "chat_mig_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	safeSchema := pgx.Identifier{schemaName}.Sanitize()

	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire conn for isolated schema test: %v", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+safeSchema); err != nil {
		t.Fatalf("create isolated schema %s: %v", schemaName, err)
	}
	defer func() {
		_, _ = conn.Exec(context.Background(), "SET search_path TO public")
		_, _ = conn.Exec(context.Background(), "DROP SCHEMA IF EXISTS "+safeSchema+" CASCADE")
	}()

	if _, err := conn.Exec(ctx, "SET search_path TO "+safeSchema); err != nil {
		t.Fatalf("set search_path: %v", err)
	}

	mig001, err := fs.ReadFile(migrations.FS, "000001_init.sql")
	if err != nil {
		t.Fatalf("read 000001_init.sql: %v", err)
	}
	mig002, err := fs.ReadFile(migrations.FS, "000002_last_human_sender_role.sql")
	if err != nil {
		t.Fatalf("read 000002_last_human_sender_role.sql: %v", err)
	}

	// Apply 000001 only and seed a pre-000002 conversation with buyer message + seller auto-reply.
	if _, err := conn.Exec(ctx, string(mig001)); err != nil {
		t.Fatalf("apply 000001_init.sql: %v", err)
	}
	convID := uuid.NewString()
	if _, err := conn.Exec(ctx, `
		INSERT INTO chat_conversations (id, buyer_id, shop_id, last_message_seq, last_message_sender_role)
		VALUES ($1, 'buyer-mig', 'shop-mig', 2, 'seller')
	`, convID); err != nil {
		t.Fatalf("seed pre-000002 conversation: %v", err)
	}
	if _, err := conn.Exec(ctx, `
		INSERT INTO chat_messages (id, conversation_id, seq, sender_id, sender_role, kind, body, is_auto_reply)
		VALUES
			($1, $2, 1, 'buyer-mig', 'buyer', 'text', 'Hello', FALSE),
			($3, $2, 2, 'shop:shop-mig', 'seller', 'text', 'Auto reply', TRUE)
	`, uuid.NewString(), convID, uuid.NewString()); err != nil {
		t.Fatalf("seed pre-000002 messages: %v", err)
	}

	// First application of 000002 adds column, backfills 'buyer', and creates partial index.
	if _, err := conn.Exec(ctx, string(mig002)); err != nil {
		t.Fatalf("apply 000002 (1st pass): %v", err)
	}
	var role string
	if err := conn.QueryRow(ctx, `SELECT last_human_sender_role FROM chat_conversations WHERE id = $1`, convID).Scan(&role); err != nil {
		t.Fatalf("query backfilled last_human_sender_role: %v", err)
	}
	if role != RoleBuyer {
		t.Fatalf("1st pass backfill last_human_sender_role = %q, want %q", role, RoleBuyer)
	}

	// Reset column value to '' and re-apply 000002 twice -> must succeed AND be a true no-op (no re-backfill scan).
	if _, err := conn.Exec(ctx, `UPDATE chat_conversations SET last_human_sender_role = '' WHERE id = $1`, convID); err != nil {
		t.Fatalf("reset column for no-op check: %v", err)
	}
	if _, err := conn.Exec(ctx, string(mig002)); err != nil {
		t.Fatalf("apply 000002 (2nd pass): %v", err)
	}
	if _, err := conn.Exec(ctx, string(mig002)); err != nil {
		t.Fatalf("apply 000002 (3rd pass): %v", err)
	}
	if err := conn.QueryRow(ctx, `SELECT last_human_sender_role FROM chat_conversations WHERE id = $1`, convID).Scan(&role); err != nil {
		t.Fatalf("query role after no-op re-runs: %v", err)
	}
	if role != "" {
		t.Fatalf("2nd/3rd pass of 000002 must be a no-op (not re-run backfill UPDATE), got %q", role)
	}
}
