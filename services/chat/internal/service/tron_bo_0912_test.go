package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/chat/internal/assistantclient"
	"github.com/nexusmart/core/services/chat/internal/events"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/orderclient"
	"github.com/nexusmart/core/services/chat/internal/promotionclient"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/validator"
)

type stubVoucherVerifier struct {
	fn func(ctx context.Context, shopID, voucherID, code string) (promotionclient.VerifiedVoucher, error)
}

func (s stubVoucherVerifier) VerifyShopVoucher(ctx context.Context, shopID, voucherID, code string) (promotionclient.VerifiedVoucher, error) {
	return s.fn(ctx, shopID, voucherID, code)
}

type termBannedChecker struct {
	blockedTerm string
}

func (s termBannedChecker) CheckBannedKeyword(_ context.Context, text string) (bool, bool, error) {
	if s.blockedTerm != "" && strings.Contains(strings.ToLower(text), strings.ToLower(s.blockedTerm)) {
		return true, false, nil
	}
	return false, false, nil
}

type stubReturnReader struct {
	fn func(ctx context.Context, returnID string) (orderclient.ReturnCase, error)
}

func (s stubReturnReader) GetReturnRequest(ctx context.Context, returnID string) (orderclient.ReturnCase, error) {
	return s.fn(ctx, returnID)
}

type stubTicketReader struct {
	fn func(ctx context.Context, ticketID string) (assistantclient.SupportTicket, error)
}

func (s stubTicketReader) GetSupportTicket(ctx context.Context, ticketID string) (assistantclient.SupportTicket, error) {
	return s.fn(ctx, ticketID)
}

func TestUC_S09_B22_VoucherMessageCard(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-voucher", nil, nil)

	buyer := makeClaims(uuid.NewString(), auth.RoleBuyer, "")
	seller := makeClaims(uuid.NewString(), auth.RoleSeller, "shop-voucher-1")
	otherSeller := makeClaims(uuid.NewString(), auth.RoleSeller, "shop-voucher-2")

	vv := stubVoucherVerifier{
		fn: func(_ context.Context, shopID, voucherID, _ string) (promotionclient.VerifiedVoucher, error) {
			if shopID != "shop-voucher-1" {
				return promotionclient.VerifiedVoucher{}, promotionclient.ErrVoucherUnavailable
			}
			switch voucherID {
			case "v-good":
				return promotionclient.VerifiedVoucher{
					ID:            "v-good",
					Code:          "GIAM50K",
					Title:         "Giảm 50.000₫ cho khách quen",
					DiscountLabel: "Giảm 50.000₫",
					MinOrderVND:   200000,
					EndsAt:        "2026-12-31T23:59:59Z",
				}, nil
			case "v-banned":
				return promotionclient.VerifiedVoucher{
					ID:            "v-banned",
					Code:          "BADCODE",
					Title:         "Voucher hàng giả đặc biệt",
					DiscountLabel: "Giảm 10%",
				}, nil
			default:
				return promotionclient.VerifiedVoucher{}, promotionclient.ErrVoucherUnavailable
			}
		},
	}

	svc := NewChatService(st, h, nil, nil, nil,
		WithVoucherVerifier(vv),
		WithBannedKeywordChecker(termBannedChecker{blockedTerm: "hàng giả"}),
		WithOutboxEnabled(false),
	)

	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-voucher-1", "s1.nexusmart.localhost", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// Buyer cannot send voucher card -> ErrVoucherMessageSellerOnly.
	if _, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindVoucher,
		RefID:          "v-good",
		Body:           "GIAM50K",
	}); !errors.Is(err, ErrVoucherMessageSellerOnly) {
		t.Fatalf("buyer voucher send = %v, want ErrVoucherMessageSellerOnly", err)
	}

	// Seller from another shop cannot access conversation -> ErrForbidden.
	if _, err := svc.SendMessage(ctx, otherSeller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindVoucher,
		RefID:          "v-good",
	}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("other seller voucher send = %v, want ErrForbidden", err)
	}

	// Expired / unknown / wrong-shop voucher -> ErrVoucherUnavailable.
	if _, err := svc.SendMessage(ctx, seller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindVoucher,
		RefID:          "v-expired",
	}); !errors.Is(err, ErrVoucherUnavailable) {
		t.Fatalf("expired voucher send = %v, want ErrVoucherUnavailable", err)
	}

	// Banned keyword in voucher title -> ErrBannedContent.
	if _, err := svc.SendMessage(ctx, seller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindVoucher,
		RefID:          "v-banned",
	}); !errors.Is(err, ErrBannedContent) {
		t.Fatalf("banned title voucher send = %v, want ErrBannedContent", err)
	}

	// Valid seller voucher card persists authoritative metadata and broadcasts to buyer.
	buyerWS := hub.NewClient("c-buyer", buyer.UserID(), "")
	h.Register(buyerWS)
	defer h.Unregister(buyerWS)

	out, err := svc.SendMessage(ctx, seller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindVoucher,
		RefID:          "v-good",
		Body:           "giam50k",
		Metadata:       map[string]any{"discount_label": "SPOOFED 99%"},
	})
	if err != nil {
		t.Fatalf("valid seller voucher send: %v", err)
	}
	m := out.Message
	if m.Kind != store.KindVoucher || m.RefID != "v-good" || m.Body != "GIAM50K" {
		t.Fatalf("unexpected voucher message: %+v", m)
	}
	if m.Metadata["voucher_id"] != "v-good" ||
		m.Metadata["code"] != "GIAM50K" ||
		m.Metadata["title"] != "Giảm 50.000₫ cho khách quen" ||
		m.Metadata["discount_label"] != "Giảm 50.000₫" ||
		m.Metadata["min_order_vnd"] != int64(200000) ||
		m.Metadata["ends_at"] != "2026-12-31T23:59:59Z" {
		t.Fatalf("unexpected authoritative voucher metadata: %+v", m.Metadata)
	}
	select {
	case raw := <-buyerWS.Send:
		if !strings.Contains(string(raw), `"kind":"voucher"`) || !strings.Contains(string(raw), `"GIAM50K"`) {
			t.Fatalf("unexpected WS voucher frame: %s", string(raw))
		}
	case <-time.After(time.Second):
		t.Fatal("buyer did not receive voucher card over Hub/WS")
	}

	// Missing voucher verifier fails closed.
	svcNoPromo := NewChatService(st, h, nil, nil, nil, WithOutboxEnabled(false))
	if _, err := svcNoPromo.SendMessage(ctx, seller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindVoucher,
		RefID:          "v-good",
	}); !errors.Is(err, ErrServiceUnavailable) {
		t.Fatalf("missing verifier = %v, want ErrServiceUnavailable", err)
	}
}

func TestUC_S09_QuickRepliesValidationAndBannedKeywords(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	seller := makeClaims(uuid.NewString(), auth.RoleSeller, "shop-qr-1")

	svc := NewChatService(st, nil, nil, nil, nil,
		WithBannedKeywordChecker(termBannedChecker{blockedTerm: "hàng cấm"}),
	)

	// > 20 quick replies rejected.
	tooMany := make([]store.QuickReply, MaxQuickReplies+1)
	for i := range tooMany {
		tooMany[i] = store.QuickReply{Title: "Mẫu", Text: "Nội dung mẫu"}
	}
	if _, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:       "shop-qr-1",
		QuickReplies: tooMany,
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf(">20 quick replies = %v, want ErrInvalidArgument", err)
	}

	// Title > 40 runes rejected.
	if _, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:       "shop-qr-1",
		QuickReplies: []store.QuickReply{{Title: strings.Repeat("a", MaxQuickReplyTitleRunes+1), Text: "ok"}},
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("title >40 runes = %v, want ErrInvalidArgument", err)
	}

	// Text > 1000 runes rejected.
	if _, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:       "shop-qr-1",
		QuickReplies: []store.QuickReply{{Title: "ok", Text: strings.Repeat("b", MaxQuickReplyTextRunes+1)}},
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("text >1000 runes = %v, want ErrInvalidArgument", err)
	}

	// Banned keyword in title or text rejected with ErrBannedContent.
	if _, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:       "shop-qr-1",
		QuickReplies: []store.QuickReply{{Title: "Bán hàng cấm", Text: "Xin chào"}},
	}); !errors.Is(err, ErrBannedContent) {
		t.Fatalf("banned title = %v, want ErrBannedContent", err)
	}
	if _, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:       "shop-qr-1",
		QuickReplies: []store.QuickReply{{Title: "Chào khách", Text: "Mình có hàng cấm giá rẻ"}},
	}); !errors.Is(err, ErrBannedContent) {
		t.Fatalf("banned text = %v, want ErrBannedContent", err)
	}

	// Valid quick replies persisted (including auto-generated ID when omitted).
	saved, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID: "shop-qr-1",
		QuickReplies: []store.QuickReply{
			{ID: "qr-1", Title: "Chào hỏi", Text: "Xin chào quý khách!"},
			{Title: "Giao hàng", Text: "Đơn hàng giao trong 2-3 ngày làm việc."},
		},
	})
	if err != nil {
		t.Fatalf("valid quick replies upsert: %v", err)
	}
	if len(saved.QuickReplies) != 2 || saved.QuickReplies[0].ID != "qr-1" || saved.QuickReplies[1].ID == "" {
		t.Fatalf("unexpected saved quick replies: %+v", saved.QuickReplies)
	}

	loaded, err := svc.GetAutoReplyConfig(ctx, seller, "shop-qr-1")
	if err != nil || len(loaded.QuickReplies) != 2 || loaded.QuickReplies[1].Title != "Giao hàng" {
		t.Fatalf("loaded quick replies mismatch: %+v err=%v", loaded.QuickReplies, err)
	}
}

func TestUC_S09_BuyerBlockingAndAutoReplySuppression(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-block", nil, nil)
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	svc := NewChatService(st, h, nil, nil, nil,
		WithNowFunc(func() time.Time { return now }),
		WithOutboxEnabled(false),
	)

	buyerID := uuid.NewString()
	buyer := makeClaims(buyerID, auth.RoleBuyer, "")
	sellerA := makeClaims(uuid.NewString(), auth.RoleSeller, "shop-a")
	sellerB := makeClaims(uuid.NewString(), auth.RoleSeller, "shop-b")

	// Enable auto-reply on shop-a.
	if _, err := svc.UpsertAutoReplyConfig(ctx, sellerA, store.AutoReplyConfig{
		ShopID:          "shop-a",
		Enabled:         true,
		GreetingMessage: "Cửa hàng A xin chào!",
		CooldownMinutes: 0,
	}); err != nil {
		t.Fatalf("UpsertAutoReplyConfig: %v", err)
	}

	convA, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-a", "a.nexusmart.localhost", "")
	if err != nil {
		t.Fatalf("convA: %v", err)
	}
	convB, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-b", "b.nexusmart.localhost", "")
	if err != nil {
		t.Fatalf("convB: %v", err)
	}

	// Non-seller rejected from blocking.
	if _, _, err := svc.BlockBuyer(ctx, buyer, buyerID, "spam"); !errors.Is(err, ErrForbidden) {
		t.Fatalf("buyer calling BlockBuyer = %v, want ErrForbidden", err)
	}
	// Invalid UUID rejected.
	if _, _, err := svc.BlockBuyer(ctx, sellerA, "not-a-uuid", "spam"); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("invalid buyer_id = %v, want ErrInvalidArgument", err)
	}

	// Seller A blocks buyer (first time already_blocked=false, second time already_blocked=true).
	rec, already, err := svc.BlockBuyer(ctx, sellerA, buyerID, "Spam liên tục")
	if err != nil || already || rec.ShopID != "shop-a" || rec.BuyerID != buyerID || rec.BlockedBy != sellerA.UserID() {
		t.Fatalf("BlockBuyer 1st: rec=%+v already=%v err=%v", rec, already, err)
	}
	_, already2, err := svc.BlockBuyer(ctx, sellerA, buyerID, "Spam lần 2")
	if err != nil || !already2 {
		t.Fatalf("BlockBuyer 2nd idempotent: already=%v err=%v", already2, err)
	}

	// ListBlockedBuyers returns blocked buyer scoped to shop-a only.
	listA, err := svc.ListBlockedBuyers(ctx, sellerA, 1, 20)
	if err != nil || listA.Total != 1 || len(listA.Items) != 1 || listA.Items[0].BuyerID != buyerID {
		t.Fatalf("ListBlockedBuyers(shop-a): %+v err=%v", listA, err)
	}
	listB, err := svc.ListBlockedBuyers(ctx, sellerB, 1, 20)
	if err != nil || listB.Total != 0 {
		t.Fatalf("ListBlockedBuyers(shop-b): %+v err=%v", listB, err)
	}

	// Blocked buyer sending to shop-a -> ErrBuyerBlockedByShop (both SendMessage and CreateOrGetConversation initial_message).
	if _, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: convA.ID,
		Kind:           store.KindText,
		Body:           "Spam nè",
	}); !errors.Is(err, ErrBuyerBlockedByShop) {
		t.Fatalf("blocked buyer SendMessage = %v, want ErrBuyerBlockedByShop", err)
	}
	if _, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-a", "", "Initial spam"); !errors.Is(err, ErrBuyerBlockedByShop) {
		t.Fatalf("blocked buyer initial_message = %v, want ErrBuyerBlockedByShop", err)
	}

	// Auto-reply MUST NOT be sent to a blocked conversation even if invoked directly.
	if auto := svc.maybeSendAutoReply(ctx, convA, store.Message{Body: "hello"}, now); auto != nil {
		t.Fatalf("expected auto-reply suppressed for blocked buyer, got %+v", auto)
	}

	// Blocked buyer in shop-a can still message shop-b.
	if _, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: convB.ID,
		Kind:           store.KindText,
		Body:           "Xin chào shop B",
	}); err != nil {
		t.Fatalf("blocked in shop-a should still message shop-b: %v", err)
	}

	// Unblock restores buyer messaging and auto-reply.
	wasBlocked, err := svc.UnblockBuyer(ctx, sellerA, buyerID)
	if err != nil || !wasBlocked {
		t.Fatalf("UnblockBuyer 1st: wasBlocked=%v err=%v", wasBlocked, err)
	}
	wasBlocked2, err := svc.UnblockBuyer(ctx, sellerA, buyerID)
	if err != nil || wasBlocked2 {
		t.Fatalf("UnblockBuyer 2nd: wasBlocked=%v err=%v", wasBlocked2, err)
	}

	out, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: convA.ID,
		Kind:           store.KindText,
		Body:           "Chào shop A sau khi mở chặn",
	})
	if err != nil || out.AutoReply == nil {
		t.Fatalf("post-unblock SendMessage failed: out=%+v err=%v", out, err)
	}
}

func TestUC_B21_S09_GetShopResponseStatsAndShortCache(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)

	svc := NewChatService(st, nil, nil, nil, nil,
		WithNowFunc(func() time.Time { return now }),
		WithResponseStatsCacheTTL(2*time.Minute),
	)

	// Invalid UUID rejected.
	if _, err := svc.GetShopResponseStats(ctx, "not-a-uuid"); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("invalid shop_id = %v, want ErrInvalidArgument", err)
	}

	shopID := uuid.NewString()

	// Empty shop defaults to 0 / 30d.
	emptyStats, err := svc.GetShopResponseStats(ctx, shopID)
	if err != nil {
		t.Fatalf("empty stats: %v", err)
	}
	if emptyStats.ResponseRatePct != 0 || emptyStats.AvgFirstResponseSeconds != 0 ||
		emptyStats.WindowDays != 30 || emptyStats.ConversationsConsidered != 0 {
		t.Fatalf("unexpected empty stats: %+v", emptyStats)
	}

	// Advance past cache TTL so next call recomputes from seeded conversations.
	now = now.Add(3 * time.Minute)

	// Conv 1: buyer msg + auto-reply (1s) + human seller reply (120s) -> replied within 24h, 120s.
	c1, _, _ := st.CreateOrGetConversation(ctx, "b1", shopID, "")
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c1.ID, SenderID: "b1", SenderRole: store.RoleBuyer, Kind: store.KindText, Body: "hi", Now: now.Add(-48 * time.Hour)})
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c1.ID, SenderID: "shop:" + shopID, SenderRole: store.RoleSeller, Kind: store.KindText, Body: "auto", IsAutoReply: true, Now: now.Add(-48*time.Hour + time.Second)})
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c1.ID, SenderID: "s1", SenderRole: store.RoleSeller, Kind: store.KindText, Body: "hello", Now: now.Add(-48*time.Hour + 120*time.Second)})

	// Conv 2: NexusMart support answers first (240s), the shop after it (600s) -> the shop replied, in 600s.
	c2, _, _ := st.CreateOrGetConversation(ctx, "b2", shopID, "")
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c2.ID, SenderID: "b2", SenderRole: store.RoleBuyer, Kind: store.KindText, Body: "help", Now: now.Add(-24 * time.Hour)})
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c2.ID, SenderID: "cskh-1", SenderRole: store.RoleSupport, Kind: store.KindText, Body: "support here", Now: now.Add(-24*time.Hour + 240*time.Second)})
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c2.ID, SenderID: "s1", SenderRole: store.RoleSeller, Kind: store.KindText, Body: "shop here", Now: now.Add(-24*time.Hour + 600*time.Second)})

	// Conv 3: buyer msg + auto-reply + support reply, nothing from the shop itself -> NOT replied.
	c3, _, _ := st.CreateOrGetConversation(ctx, "b3", shopID, "")
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c3.ID, SenderID: "b3", SenderRole: store.RoleBuyer, Kind: store.KindText, Body: "anyone?", Now: now.Add(-12 * time.Hour)})
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c3.ID, SenderID: "shop:" + shopID, SenderRole: store.RoleSeller, Kind: store.KindText, Body: "auto", IsAutoReply: true, Now: now.Add(-12*time.Hour + 2*time.Second)})
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c3.ID, SenderID: "cskh-1", SenderRole: store.RoleSupport, Kind: store.KindText, Body: "support here", Now: now.Add(-12*time.Hour + 60*time.Second)})

	// Conv 4: buyer msg OLDER than 30d -> excluded from 30d window.
	c4, _, _ := st.CreateOrGetConversation(ctx, "b4", shopID, "")
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c4.ID, SenderID: "b4", SenderRole: store.RoleBuyer, Kind: store.KindText, Body: "old", Now: now.Add(-35 * 24 * time.Hour)})

	// Expected: 3 considered, 2 replied by the shop within 24h -> 67%, avg=(120+600)/2 = 360s.
	stats, err := svc.GetShopResponseStats(ctx, shopID)
	if err != nil {
		t.Fatalf("GetShopResponseStats: %v", err)
	}
	if stats.ConversationsConsidered != 3 || stats.ResponseRatePct != 67 || stats.AvgFirstResponseSeconds != 360 || stats.WindowDays != 30 {
		t.Fatalf("unexpected stats: %+v", stats)
	}

	// Add human reply to c3 -> within cache TTL still returns cached 67%.
	_, _, _ = st.CreateMessage(ctx, store.CreateMessageInput{ConversationID: c3.ID, SenderID: "s1", SenderRole: store.RoleSeller, Kind: store.KindText, Body: "late reply", Now: now.Add(-11 * time.Hour)})
	cached, err := svc.GetShopResponseStats(ctx, shopID)
	if err != nil || cached.ResponseRatePct != 67 {
		t.Fatalf("expected cached stats (67%%), got %+v err=%v", cached, err)
	}

	// After cache TTL expires -> recomputes 100%.
	now = now.Add(3 * time.Minute)
	fresh, err := svc.GetShopResponseStats(ctx, shopID)
	if err != nil || fresh.ResponseRatePct != 100 || fresh.ConversationsConsidered != 3 {
		t.Fatalf("expected refreshed stats (100%%), got %+v err=%v", fresh, err)
	}
}

func TestUC_A05_AdminListCaseMessages(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()

	buyer := makeClaims("buyer-a05", auth.RoleBuyer, "")
	seller := makeClaims("seller-a05", auth.RoleSeller, "shop-a05")
	cskh := makeClaims("cskh-a05", auth.RoleCSKH, "")          // has returns.read
	moderator := makeClaims("mod-a05", auth.RoleModerator, "") // lacks returns.read

	cases := map[string]orderclient.ReturnCase{
		"ret-open": {
			ReturnID: "ret-open",
			BuyerID:  "buyer-a05",
			ShopID:   "shop-a05",
			Status:   orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		},
		"ret-no-chat": {
			ReturnID: "ret-no-chat",
			BuyerID:  "buyer-never-chatted",
			ShopID:   "shop-a05",
			Status:   orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		},
		"ret-closed": {
			ReturnID: "ret-closed",
			BuyerID:  "buyer-a05",
			ShopID:   "shop-a05",
			Status:   orderv1.ReturnStatus_RETURN_STATUS_CLOSED,
		},
		"ret-refunded": {
			ReturnID: "ret-refunded",
			BuyerID:  "buyer-a05",
			ShopID:   "shop-a05",
			Status:   orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		},
	}

	svc := NewChatService(st, nil, nil, nil, nil,
		WithReturnCaseReader(stubReturnReader{
			fn: func(_ context.Context, returnID string) (orderclient.ReturnCase, error) {
				rc, ok := cases[returnID]
				if !ok {
					return orderclient.ReturnCase{}, orderclient.ErrReturnNotFound
				}
				return rc, nil
			},
		}),
		WithOutboxEnabled(false),
	)

	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-a05", "", "")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}
	for i := 1; i <= 3; i++ {
		sender := buyer
		if i == 2 {
			sender = seller
		}
		if _, err := svc.SendMessage(ctx, sender, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "msg",
		}); err != nil {
			t.Fatalf("send msg %d: %v", i, err)
		}
	}

	// Non-returns.read roles denied.
	for _, actor := range []*auth.Claims{buyer, seller, moderator} {
		if _, _, err := svc.AdminListCaseMessages(ctx, actor, "ret-open", "", 10); !errors.Is(err, ErrForbidden) {
			t.Errorf("role %s expected ErrForbidden, got %v", actor.Role, err)
		}
	}

	// Closed / refunded cases rejected with ErrCaseNotOpen.
	for _, id := range []string{"ret-closed", "ret-refunded"} {
		if _, _, err := svc.AdminListCaseMessages(ctx, cskh, id, "", 10); !errors.Is(err, ErrCaseNotOpen) {
			t.Errorf("%s expected ErrCaseNotOpen, got %v", id, err)
		}
	}

	// Open case with no conversation yet returns nil conversation + empty items (no error).
	emptyConv, emptyRes, err := svc.AdminListCaseMessages(ctx, cskh, "ret-no-chat", "", 10)
	if err != nil || emptyConv != nil || len(emptyRes.Messages) != 0 {
		t.Fatalf("ret-no-chat: conv=%+v res=%+v err=%v", emptyConv, emptyRes, err)
	}

	// Open case returns paginated messages (page_size=2 -> 2 newest + has_more=true, then 1 oldest).
	gotConv, page1, err := svc.AdminListCaseMessages(ctx, cskh, "ret-open", "", 2)
	if err != nil || gotConv == nil || gotConv.ID != conv.ID || len(page1.Messages) != 2 || !page1.HasMore || page1.NextBefore == "" {
		t.Fatalf("page1 unexpected: conv=%+v res=%+v err=%v", gotConv, page1, err)
	}
	_, page2, err := svc.AdminListCaseMessages(ctx, cskh, "ret-open", page1.NextBefore, 2)
	if err != nil || len(page2.Messages) != 1 || page2.HasMore {
		t.Fatalf("page2 unexpected: res=%+v err=%v", page2, err)
	}

	// Strictly read-only: read cursors MUST remain untouched (0).
	afterConv, err := st.GetConversation(ctx, conv.ID)
	if err != nil || afterConv.BuyerLastReadSeq != 0 || afterConv.SellerLastReadSeq != 0 {
		t.Fatalf("AdminListCaseMessages mutated read cursors: %+v", afterConv)
	}

	// CanAccessConversation MUST NOT be relaxed for admin/cskh.
	if CanAccessConversation(cskh, afterConv) {
		t.Fatal("CanAccessConversation must remain false for CSKH/admin")
	}
}

func TestUC_AI12_SupportListAndSendMessages(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-ai12", nil, nil)
	pres := &fakePresence{users: map[string]bool{}, shops: map[string]bool{}}
	imgVal := validator.NewImageValidator(validator.ImageValidatorConfig{Mode: validator.ModeMetadata})

	buyer := makeClaims("buyer-ai12", auth.RoleBuyer, "")
	seller := makeClaims("seller-ai12", auth.RoleSeller, "shop-ai12")
	cskhAssigned := makeClaims("cskh-1", auth.RoleCSKH, "")
	cskhOther := makeClaims("cskh-2", auth.RoleCSKH, "")
	opsAssigned := makeClaims("ops-1", auth.RoleOps, "") // has support_tickets.read, lacks support_tickets.write

	conv, _, err := st.CreateOrGetConversation(ctx, buyer.UserID(), seller.ShopID, "ai12.nexusmart.localhost")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	tickets := map[string]assistantclient.SupportTicket{
		"tk-open": {
			ID:                 "tk-open",
			UserID:             buyer.UserID(),
			ShopID:             seller.ShopID,
			ChatConversationID: conv.ID,
			Status:             "in_progress",
			AssignedTo:         cskhAssigned.UserID(),
		},
		"tk-ops": {
			ID:                 "tk-ops",
			UserID:             buyer.UserID(),
			ShopID:             seller.ShopID,
			ChatConversationID: conv.ID,
			Status:             "in_progress",
			AssignedTo:         opsAssigned.UserID(),
		},
		"tk-closed": {
			ID:                 "tk-closed",
			UserID:             buyer.UserID(),
			ShopID:             seller.ShopID,
			ChatConversationID: conv.ID,
			Status:             "closed",
			AssignedTo:         cskhAssigned.UserID(),
		},
		"tk-noconv": {
			ID:                 "tk-noconv",
			UserID:             buyer.UserID(),
			ShopID:             seller.ShopID,
			ChatConversationID: "",
			Status:             "in_progress",
			AssignedTo:         cskhAssigned.UserID(),
		},
	}

	wakes := 0
	svc := NewChatService(st, h, nil, imgVal, nil,
		WithSupportTicketReader(stubTicketReader{
			fn: func(_ context.Context, ticketID string) (assistantclient.SupportTicket, error) {
				tk, ok := tickets[ticketID]
				if !ok {
					return assistantclient.SupportTicket{}, assistantclient.ErrTicketNotFound
				}
				return tk, nil
			},
		}),
		WithBannedKeywordChecker(termBannedChecker{blockedTerm: "lừa đảo"}),
		WithPresenceChecker(pres),
		WithOutboxNotify(func() { wakes++ }),
	)

	// CanAccessConversation MUST STILL reject CSKH/admin on normal RPCs.
	if _, err := svc.GetConversation(ctx, cskhAssigned, conv.ID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("normal GetConversation for CSKH = %v, want ErrForbidden", err)
	}

	// Closed ticket -> ErrSupportTicketClosed.
	if _, _, err := svc.SupportListMessages(ctx, cskhAssigned, "tk-closed", "", "", 20); !errors.Is(err, ErrSupportTicketClosed) {
		t.Fatalf("closed ticket = %v, want ErrSupportTicketClosed", err)
	}
	// Wrong assignee -> ErrSupportTicketNotAssigned.
	if _, _, err := svc.SupportListMessages(ctx, cskhOther, "tk-open", "", "", 20); !errors.Is(err, ErrSupportTicketNotAssigned) {
		t.Fatalf("wrong assignee = %v, want ErrSupportTicketNotAssigned", err)
	}
	// Missing chat_conversation_id -> ErrSupportTicketNoConv.
	if _, _, err := svc.SupportListMessages(ctx, cskhAssigned, "tk-noconv", "", "", 20); !errors.Is(err, ErrSupportTicketNoConv) {
		t.Fatalf("missing conv = %v, want ErrSupportTicketNoConv", err)
	}
	// ops can read if assigned, CANNOT send (lacks support_tickets.write).
	if _, _, err := svc.SupportListMessages(ctx, opsAssigned, "tk-ops", "", "", 20); err != nil {
		t.Fatalf("ops read assigned ticket failed: %v", err)
	}
	if _, err := svc.SupportSendMessage(ctx, opsAssigned, "tk-ops", SendMessageInput{Kind: store.KindText, Body: "hi"}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("ops SupportSendMessage = %v, want ErrForbidden", err)
	}

	// Banned keyword rejected in SupportSendMessage.
	if _, err := svc.SupportSendMessage(ctx, cskhAssigned, "tk-open", SendMessageInput{
		Kind: store.KindText,
		Body: "Đừng tin lừa đảo",
	}); !errors.Is(err, ErrBannedContent) {
		t.Fatalf("banned support text = %v, want ErrBannedContent", err)
	}

	// Register live WS clients for BOTH buyer and seller (presence fake says buyer offline to also verify outbox).
	buyerWS := hub.NewClient("ws-buyer", buyer.UserID(), "")
	sellerWS := hub.NewClient("ws-seller", seller.UserID(), seller.ShopID)
	h.Register(buyerWS)
	h.Register(sellerWS)
	defer h.Unregister(buyerWS)
	defer h.Unregister(sellerWS)

	msg, err := svc.SupportSendMessage(ctx, cskhAssigned, "tk-open", SendMessageInput{
		Kind:        store.KindText,
		Body:        "CSKH đã tiếp nhận yêu cầu của bạn.",
		ClientMsgID: "sup-1",
	})
	if err != nil {
		t.Fatalf("SupportSendMessage: %v", err)
	}
	if msg.SenderRole != store.RoleSupport || msg.SenderID != cskhAssigned.UserID() {
		t.Fatalf("unexpected support message: %+v", msg)
	}

	// Both buyer and seller receive WS broadcast.
	for name, cl := range map[string]*hub.Client{"buyer": buyerWS, "seller": sellerWS} {
		select {
		case raw := <-cl.Send:
			if !strings.Contains(string(raw), `"sender_role":"support"`) {
				t.Fatalf("%s received unexpected frame: %s", name, string(raw))
			}
		case <-time.After(time.Second):
			t.Fatalf("%s did not receive support WS frame", name)
		}
	}

	// Offline buyer outbox event emitted with sender_role="support", recipient_role="buyer".
	pending := st.PendingOutboxEvents()
	if len(pending) != 1 || wakes != 1 {
		t.Fatalf("expected 1 outbox event and 1 wake, got pending=%d wakes=%d", len(pending), wakes)
	}
	var payload events.MessageCreatedPayload
	if err := json.Unmarshal(pending[0].PayloadJSON, &payload); err != nil {
		t.Fatalf("unmarshal outbox payload: %v", err)
	}
	if payload.SenderRole != store.RoleSupport || payload.RecipientRole != store.RoleBuyer || !payload.RecipientOffline {
		t.Fatalf("unexpected support outbox payload: %+v", payload)
	}

	// Both buyer and seller see the support message via ListMessages.
	_, buyerRes, err := svc.ListMessages(ctx, buyer, conv.ID, "", "", 20)
	if err != nil || len(buyerRes.Messages) != 1 || buyerRes.Messages[0].SenderRole != store.RoleSupport {
		t.Fatalf("buyer ListMessages: %+v err=%v", buyerRes, err)
	}
	_, sellerRes, err := svc.ListMessages(ctx, seller, conv.ID, "", "", 20)
	if err != nil || len(sellerRes.Messages) != 1 || sellerRes.Messages[0].SenderRole != store.RoleSupport {
		t.Fatalf("seller ListMessages: %+v err=%v", sellerRes, err)
	}
}
