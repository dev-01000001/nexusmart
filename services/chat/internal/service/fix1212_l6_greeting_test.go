package service

import (
	"context"
	"testing"
	"time"

	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/store"
)

func TestL6_GreetingOncePer24hWithZeroCooldown(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-l6-greeting", nil, nil)

	// Start at 12:40:59 ICT (05:40:59 UTC) — inside 08:00..22:00 ICT work hours.
	t0 := time.Date(2026, 12, 12, 5, 40, 59, 0, time.UTC)
	now := t0
	svc := NewChatService(st, h, nil, nil, nil, WithNowFunc(func() time.Time { return now }))

	buyer := makeClaims("buyer-l6-1", "buyer", "")
	seller := makeClaims("seller-l6-1", "seller", "shop-l6-1")

	_, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:          "shop-l6-1",
		Enabled:         true,
		GreetingMessage: "Xin chào bạn đã ghé Xưởng Dệt Bạch Đằng!",
		OfflineEnabled:  true,
		OfflineMessage:  "Cửa hàng đang ngoài giờ làm việc (08:00-22:00).",
		WorkStartHour:   8,
		WorkEndHour:     22,
		Timezone:        "Asia/Ho_Chi_Minh",
		CooldownMinutes: 0,
		KeywordRules: []store.KeywordRule{
			{Keywords: []string{"phí vận chuyển", "giao hàng"}, Reply: "Cửa hàng giao hàng toàn quốc từ 2-3 ngày."},
		},
	})
	if err != nil {
		t.Fatalf("UpsertAutoReplyConfig: %v", err)
	}

	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-l6-1", "", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// 1. First buyer message -> greeting fires.
	out1, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Xin chào cửa hàng",
	})
	if err != nil || out1.AutoReply == nil || out1.AutoReply.Metadata["trigger"] != "greeting" {
		t.Fatalf("msg 1: expected greeting auto-reply, got auto=%+v err=%v", out1.AutoReply, err)
	}

	// 2. Second normal message 7 seconds later with cooldown=0 -> MUST NOT repeat greeting.
	now = t0.Add(7 * time.Second)
	out2, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Áo này còn size M không?",
	})
	if err != nil {
		t.Fatalf("msg 2 err: %v", err)
	}
	if out2.AutoReply != nil {
		t.Fatalf("msg 2 (+7s, cooldown=0): expected no repeated greeting, got %+v", out2.AutoReply)
	}

	// 3. Keyword message shortly after -> keyword auto-reply STILL works normally.
	tKeyword := t0.Add(6*time.Minute + 32*time.Second)
	now = tKeyword
	out3, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cho mình hỏi phí vận chuyển nhé",
	})
	if err != nil || out3.AutoReply == nil || out3.AutoReply.Metadata["trigger"] != "keyword" {
		t.Fatalf("msg 3 (keyword): expected keyword auto-reply, got auto=%+v err=%v", out3.AutoReply, err)
	}

	// 4. Normal message at t0+24h (still <24h after keyword reply at tKeyword) -> no greeting.
	now = t0.Add(24 * time.Hour)
	out4, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cảm ơn cửa hàng",
	})
	if err != nil {
		t.Fatalf("msg 4 err: %v", err)
	}
	if out4.AutoReply != nil {
		t.Fatalf("msg 4 (within 24h of keyword reply): expected no greeting, got %+v", out4.AutoReply)
	}

	// 5. Normal message at tKeyword+24h -> both greeting and keyword sliding 24h windows elapsed -> greeting fires again.
	now = tKeyword.Add(24 * time.Hour)
	out5, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Hôm nay có mẫu mới không?",
	})
	if err != nil || out5.AutoReply == nil || out5.AutoReply.Metadata["trigger"] != "greeting" {
		t.Fatalf("msg 5 (+24h after last auto-reply): expected greeting auto-reply, got auto=%+v err=%v", out5.AutoReply, err)
	}

	// 6. Another normal message 7s after the second greeting -> suppressed again.
	now = tKeyword.Add(24*time.Hour + 7*time.Second)
	out6, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Mình cần tư vấn thêm",
	})
	if err != nil {
		t.Fatalf("msg 6 err: %v", err)
	}
	if out6.AutoReply != nil {
		t.Fatalf("msg 6 (+7s after 2nd greeting): expected no repeated greeting, got %+v", out6.AutoReply)
	}
}

func TestL6_OfflineAndKeywordKeepCooldownBehavior(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-l6-cooldown", nil, nil)

	// Start at 23:00 ICT (16:00 UTC) — outside 08:00..22:00 ICT work hours.
	now := time.Date(2026, 12, 12, 16, 0, 0, 0, time.UTC)
	svc := NewChatService(st, h, nil, nil, nil, WithNowFunc(func() time.Time { return now }))

	buyer := makeClaims("buyer-l6-2", "buyer", "")
	seller := makeClaims("seller-l6-2", "seller", "shop-l6-2")

	_, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:          "shop-l6-2",
		Enabled:         true,
		GreetingMessage: "Xin chào quý khách!",
		OfflineEnabled:  true,
		OfflineMessage:  "Cửa hàng đang ngoài giờ làm việc (08:00-22:00).",
		WorkStartHour:   8,
		WorkEndHour:     22,
		Timezone:        "Asia/Ho_Chi_Minh",
		CooldownMinutes: 30,
		KeywordRules: []store.KeywordRule{
			{Keywords: []string{"đổi trả"}, Reply: "Hỗ trợ đổi trả trong 7 ngày."},
		},
	})
	if err != nil {
		t.Fatalf("UpsertAutoReplyConfig: %v", err)
	}

	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-l6-2", "", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// 1. Offline message fires outside work hours.
	out1, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Alo cửa hàng ơi",
	})
	if err != nil || out1.AutoReply == nil || out1.AutoReply.Metadata["trigger"] != "offline" {
		t.Fatalf("offline 1: want offline auto-reply, got auto=%+v err=%v", out1.AutoReply, err)
	}

	// 2. Within 30m cooldown -> offline is suppressed.
	now = now.Add(10 * time.Minute)
	out2, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Có ai trực không?",
	})
	if err != nil || out2.AutoReply != nil {
		t.Fatalf("offline within cooldown: want nil, got auto=%+v err=%v", out2.AutoReply, err)
	}

	// 3. After 30m cooldown (still offline at 23:35 ICT) -> offline fires again.
	now = now.Add(25 * time.Minute)
	out3, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Nhắn lại lần nữa",
	})
	if err != nil || out3.AutoReply == nil || out3.AutoReply.Metadata["trigger"] != "offline" {
		t.Fatalf("offline after cooldown: want offline auto-reply, got auto=%+v err=%v", out3.AutoReply, err)
	}

	// 4a. Next morning (10:00 ICT, only 10h25m after offline auto-reply) -> NO greeting (within 24h of offline auto-reply).
	now = time.Date(2026, 12, 13, 3, 0, 0, 0, time.UTC)
	out4a, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Chào buổi sáng",
	})
	if err != nil || out4a.AutoReply != nil {
		t.Fatalf("morning within 24h of offline auto-reply: want nil, got auto=%+v err=%v", out4a.AutoReply, err)
	}

	// 4b. Following morning (>24h after offline auto-reply, 10:00 ICT inside work hours): greeting fires once.
	now = time.Date(2026, 12, 14, 3, 0, 0, 0, time.UTC)
	out4, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Chào buổi sáng hôm sau",
	})
	if err != nil || out4.AutoReply == nil || out4.AutoReply.Metadata["trigger"] != "greeting" {
		t.Fatalf("morning greeting (>24h after offline): want greeting auto-reply, got auto=%+v err=%v", out4.AutoReply, err)
	}

	// 5. After 35m (past 30m cooldown, still within 24h of greeting): normal message gets NO greeting.
	now = now.Add(35 * time.Minute)
	out5, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Mình hỏi thêm về chất liệu",
	})
	if err != nil || out5.AutoReply != nil {
		t.Fatalf("normal msg after cooldown but within 24h of greeting: want nil, got auto=%+v err=%v", out5.AutoReply, err)
	}

	// 6. Keyword rule STILL fires after cooldown even when greeting was already sent within 24h.
	out6, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Chính sách đổi trả thế nào?",
	})
	if err != nil || out6.AutoReply == nil || out6.AutoReply.Metadata["trigger"] != "keyword" {
		t.Fatalf("keyword after greeting: want keyword auto-reply, got auto=%+v err=%v", out6.AutoReply, err)
	}
}

func TestL6_GreetingOnlyOpensConversationRelativeToAutoReplies(t *testing.T) {
	ctx := context.Background()

	newSetup := func(t *testing.T, shopID, buyerID string, start time.Time) (*ChatService, *time.Time, store.Conversation) {
		t.Helper()
		st := store.NewMemStore()
		h := hub.New(nil, "inst-"+shopID, nil, nil)
		now := start
		svc := NewChatService(st, h, nil, nil, nil, WithNowFunc(func() time.Time { return now }))

		seller := makeClaims("seller-"+shopID, "seller", shopID)
		buyer := makeClaims(buyerID, "buyer", "")
		if _, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
			ShopID:          shopID,
			Enabled:         true,
			GreetingMessage: "Xin chào bạn đã ghé cửa hàng!",
			WorkStartHour:   8,
			WorkEndHour:     22,
			Timezone:        "Asia/Ho_Chi_Minh",
			CooldownMinutes: 0,
			KeywordRules: []store.KeywordRule{
				{Keywords: []string{"ship", "phí vận chuyển"}, Reply: "Cửa hàng giao hàng toàn quốc từ 2-3 ngày."},
			},
		}); err != nil {
			t.Fatalf("UpsertAutoReplyConfig: %v", err)
		}
		conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, shopID, "", "")
		if err != nil {
			t.Fatalf("CreateOrGetConversation: %v", err)
		}
		return svc, &now, conv
	}

	// (1) Keyword message then normal message 1s later with cooldown=0 -> 1 keyword reply, 0 greeting.
	t.Run("keyword_then_normal_1s_cooldown_0_no_greeting", func(t *testing.T) {
		t0 := time.Date(2026, 12, 12, 5, 0, 0, 0, time.UTC) // 12:00 ICT
		svc, now, conv := newSetup(t, "shop-l6-rev1", "buyer-l6-rev1", t0)
		buyer := makeClaims("buyer-l6-rev1", "buyer", "")

		out1, err := svc.SendMessage(ctx, buyer, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "Shop ơi phí vận chuyển bao nhiêu?",
		})
		if err != nil || out1.AutoReply == nil || out1.AutoReply.Metadata["trigger"] != "keyword" {
			t.Fatalf("msg 1 (keyword): want keyword auto-reply, got auto=%+v err=%v", out1.AutoReply, err)
		}

		*now = t0.Add(time.Second)
		out2, err := svc.SendMessage(ctx, buyer, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "Mình ở Hà Nội",
		})
		if err != nil {
			t.Fatalf("msg 2 err: %v", err)
		}
		if out2.AutoReply != nil {
			t.Fatalf("msg 2 (+1s after keyword, cooldown=0): expected 0 greeting, got %+v", out2.AutoReply)
		}
	})

	// (2) Normal message first -> greeting, then keyword message -> keyword reply still fires.
	t.Run("normal_greeting_then_keyword_still_replies", func(t *testing.T) {
		t0 := time.Date(2026, 12, 12, 5, 0, 0, 0, time.UTC) // 12:00 ICT
		svc, now, conv := newSetup(t, "shop-l6-rev2", "buyer-l6-rev2", t0)
		buyer := makeClaims("buyer-l6-rev2", "buyer", "")

		out1, err := svc.SendMessage(ctx, buyer, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "Xin chào cửa hàng",
		})
		if err != nil || out1.AutoReply == nil || out1.AutoReply.Metadata["trigger"] != "greeting" {
			t.Fatalf("msg 1 (normal): want greeting auto-reply, got auto=%+v err=%v", out1.AutoReply, err)
		}

		*now = t0.Add(time.Second)
		out2, err := svc.SendMessage(ctx, buyer, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "Cho mình hỏi phí vận chuyển",
		})
		if err != nil || out2.AutoReply == nil || out2.AutoReply.Metadata["trigger"] != "keyword" {
			t.Fatalf("msg 2 (+1s keyword after greeting): want keyword auto-reply, got auto=%+v err=%v", out2.AutoReply, err)
		}
	})

	// (3) Keyword reply >24h ago, then normal message -> greeting fires.
	t.Run("keyword_over_24h_ago_then_normal_greets", func(t *testing.T) {
		t0 := time.Date(2026, 12, 12, 5, 0, 0, 0, time.UTC) // 12:00 ICT
		svc, now, conv := newSetup(t, "shop-l6-rev3", "buyer-l6-rev3", t0)
		buyer := makeClaims("buyer-l6-rev3", "buyer", "")

		out1, err := svc.SendMessage(ctx, buyer, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "Phí vận chuyển ra sao?",
		})
		if err != nil || out1.AutoReply == nil || out1.AutoReply.Metadata["trigger"] != "keyword" {
			t.Fatalf("msg 1 (keyword): want keyword auto-reply, got auto=%+v err=%v", out1.AutoReply, err)
		}

		// Still within 24h -> suppressed.
		*now = t0.Add(24*time.Hour - time.Second)
		outMid, err := svc.SendMessage(ctx, buyer, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "Cảm ơn cửa hàng",
		})
		if err != nil || outMid.AutoReply != nil {
			t.Fatalf("msg mid (+23h59m59s after keyword): want nil, got auto=%+v err=%v", outMid.AutoReply, err)
		}

		// More than 24h after keyword reply -> greeting opens the new session.
		*now = t0.Add(24*time.Hour + time.Minute)
		out2, err := svc.SendMessage(ctx, buyer, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           "Hôm nay cửa hàng còn hàng không?",
		})
		if err != nil || out2.AutoReply == nil || out2.AutoReply.Metadata["trigger"] != "greeting" {
			t.Fatalf("msg 2 (>24h after keyword): want greeting auto-reply, got auto=%+v err=%v", out2.AutoReply, err)
		}
	})
}
