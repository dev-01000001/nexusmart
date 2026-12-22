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

func TestPGStore_TronBo0912_QuickRepliesBlocksAndResponseStats_Postgres(t *testing.T) {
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

	// Verify 000004 migration applies cleanly and is idempotent on repeat runs.
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (1st): %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("Migrate (2nd idempotent): %v", err)
	}

	shopID := uuid.NewString()
	buyer1 := uuid.NewString()
	buyer2 := uuid.NewString()
	buyer3 := uuid.NewString()
	buyerOld := uuid.NewString()
	sellerID := uuid.NewString()
	defer func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM chat_conversations WHERE shop_id = $1`, shopID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM chat_shop_auto_replies WHERE shop_id = $1`, shopID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM chat_blocked_buyers WHERE shop_id = $1`, shopID)
	}()

	st := NewPGStore(pool)

	// 1. Quick replies persisted & read back cleanly.
	savedCfg, err := st.UpsertAutoReplyConfig(ctx, AutoReplyConfig{
		ShopID:          shopID,
		Enabled:         true,
		GreetingMessage: "Xin chào",
		WorkStartHour:   8,
		WorkEndHour:     22,
		Timezone:        "Asia/Ho_Chi_Minh",
		CooldownMinutes: 30,
		QuickReplies: []QuickReply{
			{ID: "qr-1", Title: "Giờ làm việc", Text: "Cửa hàng mở cửa 8h-22h."},
			{ID: "qr-2", Title: "Đổi trả", Text: "Hỗ trợ đổi trả trong 7 ngày."},
		},
	})
	if err != nil || len(savedCfg.QuickReplies) != 2 {
		t.Fatalf("UpsertAutoReplyConfig: %+v err=%v", savedCfg, err)
	}
	loadedCfg, err := st.GetAutoReplyConfig(ctx, shopID)
	if err != nil || len(loadedCfg.QuickReplies) != 2 || loadedCfg.QuickReplies[0].Title != "Giờ làm việc" {
		t.Fatalf("GetAutoReplyConfig: %+v err=%v", loadedCfg, err)
	}

	// 2. BlockBuyer / IsBuyerBlocked / ListBlockedBuyers / UnblockBuyer.
	now := time.Now().UTC().Truncate(time.Second)
	rec1, already, err := st.BlockBuyer(ctx, BlockBuyerInput{
		ShopID: shopID, BuyerID: buyer1, Reason: "Spam", BlockedBy: sellerID, Now: now.Add(-time.Minute),
	})
	if err != nil || already || rec1.BuyerID != buyer1 {
		t.Fatalf("BlockBuyer 1st: %+v already=%v err=%v", rec1, already, err)
	}
	_, already2, err := st.BlockBuyer(ctx, BlockBuyerInput{
		ShopID: shopID, BuyerID: buyer1, Reason: "Duplicate", BlockedBy: sellerID, Now: now,
	})
	if err != nil || !already2 {
		t.Fatalf("BlockBuyer duplicate: already=%v err=%v", already2, err)
	}
	if blocked, err := st.IsBuyerBlocked(ctx, shopID, buyer1); err != nil || !blocked {
		t.Fatalf("IsBuyerBlocked: blocked=%v err=%v", blocked, err)
	}
	listRes, err := st.ListBlockedBuyers(ctx, shopID, 1, 10)
	if err != nil || listRes.Total != 1 || len(listRes.Items) != 1 || listRes.Items[0].BuyerID != buyer1 {
		t.Fatalf("ListBlockedBuyers: %+v err=%v", listRes, err)
	}
	if wasBlocked, err := st.UnblockBuyer(ctx, shopID, buyer1); err != nil || !wasBlocked {
		t.Fatalf("UnblockBuyer: wasBlocked=%v err=%v", wasBlocked, err)
	}
	if blocked, err := st.IsBuyerBlocked(ctx, shopID, buyer1); err != nil || blocked {
		t.Fatalf("IsBuyerBlocked post-unblock: blocked=%v err=%v", blocked, err)
	}

	// 3. GetConversationByBuyerAndShop + GetShopResponseStats SQL with real Postgres rows.
	c1, _, err := st.CreateOrGetConversation(ctx, buyer1, shopID, "")
	if err != nil {
		t.Fatalf("c1: %v", err)
	}
	foundConv, err := st.GetConversationByBuyerAndShop(ctx, buyer1, shopID)
	if err != nil || foundConv.ID != c1.ID {
		t.Fatalf("GetConversationByBuyerAndShop: %+v err=%v", foundConv, err)
	}

	// c1: buyer + auto-reply (1s) + human seller (120s) -> within 24h, 120s.
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c1.ID, SenderID: buyer1, SenderRole: RoleBuyer, Kind: KindText, Body: "b1", Now: now.Add(-48 * time.Hour)})
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c1.ID, SenderID: "shop:" + shopID, SenderRole: RoleSeller, Kind: KindText, Body: "auto", IsAutoReply: true, Now: now.Add(-48*time.Hour + time.Second)})
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c1.ID, SenderID: sellerID, SenderRole: RoleSeller, Kind: KindText, Body: "s1", Now: now.Add(-48*time.Hour + 120*time.Second)})

	// c2: buyer + NexusMart support (240s) + the shop after it (600s) -> the shop replied, in 600s.
	c2, _, _ := st.CreateOrGetConversation(ctx, buyer2, shopID, "")
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c2.ID, SenderID: buyer2, SenderRole: RoleBuyer, Kind: KindText, Body: "b2", Now: now.Add(-24 * time.Hour)})
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c2.ID, SenderID: "cskh-1", SenderRole: RoleSupport, Kind: KindText, Body: "sup", Now: now.Add(-24*time.Hour + 240*time.Second)})
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c2.ID, SenderID: sellerID, SenderRole: RoleSeller, Kind: KindText, Body: "s2", Now: now.Add(-24*time.Hour + 600*time.Second)})

	// c3: buyer + auto-reply + support reply, nothing from the shop itself -> NOT replied.
	c3, _, _ := st.CreateOrGetConversation(ctx, buyer3, shopID, "")
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c3.ID, SenderID: buyer3, SenderRole: RoleBuyer, Kind: KindText, Body: "b3", Now: now.Add(-6 * time.Hour)})
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c3.ID, SenderID: "shop:" + shopID, SenderRole: RoleSeller, Kind: KindText, Body: "auto", IsAutoReply: true, Now: now.Add(-6*time.Hour + 2*time.Second)})
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: c3.ID, SenderID: "cskh-1", SenderRole: RoleSupport, Kind: KindText, Body: "sup", Now: now.Add(-6*time.Hour + 60*time.Second)})

	// cOld: buyer message > 30 days ago -> excluded.
	cOld, _, _ := st.CreateOrGetConversation(ctx, buyerOld, shopID, "")
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{ConversationID: cOld.ID, SenderID: buyerOld, SenderRole: RoleBuyer, Kind: KindText, Body: "old", Now: now.Add(-40 * 24 * time.Hour)})

	stats, err := st.GetShopResponseStats(ctx, shopID, now.Add(-30*24*time.Hour), 30)
	if err != nil {
		t.Fatalf("GetShopResponseStats: %v", err)
	}
	if stats.ConversationsConsidered != 3 || stats.ResponseRatePct != 67 || stats.AvgFirstResponseSeconds != 360 || stats.WindowDays != 30 {
		t.Fatalf("unexpected PG response stats: %+v", stats)
	}
}
