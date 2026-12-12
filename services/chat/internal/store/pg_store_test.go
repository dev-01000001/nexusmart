package store

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"strings"
	"sync"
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

	// Non-default search_path check (run9 #10): leading empty schema != table schema must still detect column/index via to_regclass.
	leadSchemaName := "chat_lead_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	safeLeadSchema := pgx.Identifier{leadSchemaName}.Sanitize()
	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+safeLeadSchema); err != nil {
		t.Fatalf("create leading empty schema %s: %v", leadSchemaName, err)
	}
	defer func() {
		_, _ = conn.Exec(context.Background(), "SET search_path TO public")
		_, _ = conn.Exec(context.Background(), "DROP SCHEMA IF EXISTS "+safeLeadSchema+" CASCADE")
	}()
	if _, err := conn.Exec(ctx, "SET search_path TO "+safeLeadSchema+", "+safeSchema); err != nil {
		t.Fatalf("set multi-schema search_path: %v", err)
	}
	if _, err := conn.Exec(ctx, string(mig002)); err != nil {
		t.Fatalf("apply 000002 with leading empty schema in search_path: %v", err)
	}

	// Concurrent 2-replica startup check (run9 #10): two connections applying 000002 simultaneously on a fresh 000001 schema.
	testMigration000002ConcurrentStart(ctx, t, pool, string(mig001), string(mig002))
}

func testMigration000002ConcurrentStart(ctx context.Context, t *testing.T, pool *pgxpool.Pool, mig001, mig002 string) {
	t.Helper()

	schemaName := "chat_conc_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	safeSchema := pgx.Identifier{schemaName}.Sanitize()

	setupConn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire setup conn: %v", err)
	}
	defer setupConn.Release()

	if _, err := setupConn.Exec(ctx, "CREATE SCHEMA "+safeSchema); err != nil {
		t.Fatalf("create concurrent test schema: %v", err)
	}
	defer func() {
		_, _ = setupConn.Exec(context.Background(), "SET search_path TO public")
		_, _ = setupConn.Exec(context.Background(), "DROP SCHEMA IF EXISTS "+safeSchema+" CASCADE")
	}()
	if _, err := setupConn.Exec(ctx, "SET search_path TO "+safeSchema); err != nil {
		t.Fatalf("set setup search_path: %v", err)
	}
	if _, err := setupConn.Exec(ctx, mig001); err != nil {
		t.Fatalf("apply 000001 in concurrent schema: %v", err)
	}
	convID := uuid.NewString()
	if _, err := setupConn.Exec(ctx, `
		INSERT INTO chat_conversations (id, buyer_id, shop_id, last_message_seq, last_message_sender_role)
		VALUES ($1, 'buyer-conc', 'shop-conc', 2, 'seller')
	`, convID); err != nil {
		t.Fatalf("seed concurrent conversation: %v", err)
	}
	if _, err := setupConn.Exec(ctx, `
		INSERT INTO chat_messages (id, conversation_id, seq, sender_id, sender_role, kind, body, is_auto_reply)
		VALUES
			($1, $2, 1, 'buyer-conc', 'buyer', 'text', 'Xin chào', FALSE),
			($3, $2, 2, 'shop:shop-conc', 'seller', 'text', 'Auto reply', TRUE)
	`, uuid.NewString(), convID, uuid.NewString()); err != nil {
		t.Fatalf("seed concurrent messages: %v", err)
	}

	c1, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire conn 1: %v", err)
	}
	defer func() {
		_, _ = c1.Exec(context.Background(), "SET search_path TO public")
		c1.Release()
	}()
	c2, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire conn 2: %v", err)
	}
	defer func() {
		_, _ = c2.Exec(context.Background(), "SET search_path TO public")
		c2.Release()
	}()
	if _, err := c1.Exec(ctx, "SET search_path TO "+safeSchema); err != nil {
		t.Fatalf("set c1 search_path: %v", err)
	}
	if _, err := c2.Exec(ctx, "SET search_path TO "+safeSchema); err != nil {
		t.Fatalf("set c2 search_path: %v", err)
	}

	startGate := make(chan struct{})
	var (
		wg   sync.WaitGroup
		errs [2]error
	)
	conns := []*pgxpool.Conn{c1, c2}
	for i := 0; i < 2; i++ {
		idx := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startGate
			_, errs[idx] = conns[idx].Exec(ctx, mig002)
		}()
	}
	close(startGate)
	wg.Wait()

	for i, execErr := range errs {
		if execErr != nil {
			t.Fatalf("concurrent replica %d failed applying 000002: %v", i, execErr)
		}
	}

	var role string
	if err := setupConn.QueryRow(ctx, `SELECT last_human_sender_role FROM chat_conversations WHERE id = $1`, convID).Scan(&role); err != nil {
		t.Fatalf("query backfilled role after concurrent migration: %v", err)
	}
	if role != RoleBuyer {
		t.Fatalf("concurrent backfill last_human_sender_role = %q, want %q", role, RoleBuyer)
	}
}

func TestPGStoreClaimGreetingSlot_Postgres(t *testing.T) {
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

	// Verify 000005 applies cleanly and is idempotent on repeat runs.
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (1st pass): %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (2nd pass): %v", err)
	}

	shopID := "shop-pg-greeting-" + uuid.NewString()
	buyerID := "buyer-pg-greeting-" + uuid.NewString()
	defer func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM chat_conversations WHERE shop_id = $1`, shopID)
	}()

	st := NewPGStore(pool)
	conv, created, err := st.CreateOrGetConversation(ctx, buyerID, shopID, "pg-greeting.nexusmart.localhost")
	if err != nil || !created {
		t.Fatalf("CreateOrGetConversation: created=%v err=%v", created, err)
	}

	t0 := time.Date(2026, 12, 12, 5, 40, 59, 0, time.UTC)

	// 1. Concurrent atomic claim: exactly 1 of N concurrent callers wins.
	const workers = 6
	startGate := make(chan struct{})
	var (
		wg   sync.WaitGroup
		wins [workers]bool
		errs [workers]error
	)
	for i := 0; i < workers; i++ {
		idx := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startGate
			wins[idx], errs[idx] = st.ClaimGreetingSlot(ctx, conv.ID, t0, 24*time.Hour)
		}()
	}
	close(startGate)
	wg.Wait()

	winCount := 0
	for i := 0; i < workers; i++ {
		if errs[i] != nil {
			t.Fatalf("concurrent ClaimGreetingSlot worker %d: %v", i, errs[i])
		}
		if wins[i] {
			winCount++
		}
	}
	if winCount != 1 {
		t.Fatalf("concurrent ClaimGreetingSlot winners = %d, want 1", winCount)
	}

	// 2. Claiming greeting within 24h fails, while ClaimAutoReplySlot right after greeting STILL succeeds
	// because ClaimGreetingSlot only sets last_greeting_at (leaves last_auto_reply_at untouched).
	ok7s, err := st.ClaimGreetingSlot(ctx, conv.ID, t0.Add(7*time.Second), 24*time.Hour)
	if err != nil || ok7s {
		t.Fatalf("ClaimGreetingSlot (+7s): ok=%v err=%v, want false", ok7s, err)
	}
	tAuto := t0.Add(7 * time.Second)
	okAuto, err := st.ClaimAutoReplySlot(ctx, conv.ID, tAuto, 30*time.Minute)
	if err != nil || !okAuto {
		t.Fatalf("ClaimAutoReplySlot right after greeting must succeed: ok=%v err=%v", okAuto, err)
	}
	// At t0+24h, last_greeting_at is 24h old but last_auto_reply_at is 23h59m53s old -> STILL blocked.
	okBefore24h, err := st.ClaimGreetingSlot(ctx, conv.ID, t0.Add(24*time.Hour), 24*time.Hour)
	if err != nil || okBefore24h {
		t.Fatalf("ClaimGreetingSlot (t0+24h, 7s inside auto-reply 24h window): ok=%v err=%v, want false", okBefore24h, err)
	}

	// 3. Sliding 24h window elapsed for BOTH last_greeting_at and last_auto_reply_at -> greeting can be claimed again.
	tReopen := tAuto.Add(24 * time.Hour)
	okAt24h, err := st.ClaimGreetingSlot(ctx, conv.ID, tReopen, 24*time.Hour)
	if err != nil || !okAt24h {
		t.Fatalf("ClaimGreetingSlot (tAuto+24h): ok=%v err=%v, want true", okAt24h, err)
	}
	loaded, err := st.GetConversation(ctx, conv.ID)
	if err != nil || loaded.LastGreetingAt == nil || !loaded.LastGreetingAt.Equal(tReopen) {
		t.Fatalf("GetConversation LastGreetingAt = %v, want %v (err=%v)", loaded.LastGreetingAt, tReopen, err)
	}

	// 4. Separate conversation: keyword/auto-reply FIRST (cooldown=0) -> greeting 1s later MUST fail;
	// greeting succeeds only once >24h has passed since last_auto_reply_at.
	buyerID2 := "buyer-pg-greeting-kw-" + uuid.NewString()
	conv2, created2, err := st.CreateOrGetConversation(ctx, buyerID2, shopID, "pg-greeting.nexusmart.localhost")
	if err != nil || !created2 {
		t.Fatalf("CreateOrGetConversation conv2: created=%v err=%v", created2, err)
	}
	okKw, err := st.ClaimAutoReplySlot(ctx, conv2.ID, t0, 0)
	if err != nil || !okKw {
		t.Fatalf("conv2 ClaimAutoReplySlot (cooldown=0): ok=%v err=%v, want true", okKw, err)
	}
	okGreet1s, err := st.ClaimGreetingSlot(ctx, conv2.ID, t0.Add(time.Second), 24*time.Hour)
	if err != nil || okGreet1s {
		t.Fatalf("conv2 ClaimGreetingSlot (+1s after keyword): ok=%v err=%v, want false", okGreet1s, err)
	}
	okGreet23h, err := st.ClaimGreetingSlot(ctx, conv2.ID, t0.Add(24*time.Hour-time.Second), 24*time.Hour)
	if err != nil || okGreet23h {
		t.Fatalf("conv2 ClaimGreetingSlot (+23h59m59s after keyword): ok=%v err=%v, want false", okGreet23h, err)
	}
	tAfter24h := t0.Add(24*time.Hour + time.Minute)
	okGreetAfter24h, err := st.ClaimGreetingSlot(ctx, conv2.ID, tAfter24h, 24*time.Hour)
	if err != nil || !okGreetAfter24h {
		t.Fatalf("conv2 ClaimGreetingSlot (>24h after keyword): ok=%v err=%v, want true", okGreetAfter24h, err)
	}

	// 5. Invalid conversation ID -> ErrNotFound.
	if _, err := st.ClaimGreetingSlot(ctx, "not-a-uuid", t0, 24*time.Hour); !errors.Is(err, ErrNotFound) {
		t.Fatalf("invalid UUID ClaimGreetingSlot: want ErrNotFound, got %v", err)
	}
}
