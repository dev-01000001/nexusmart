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
	now = t0.Add(6*time.Minute + 32*time.Second)
	out3, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cho mình hỏi phí vận chuyển nhé",
	})
	if err != nil || out3.AutoReply == nil || out3.AutoReply.Metadata["trigger"] != "keyword" {
		t.Fatalf("msg 3 (keyword): expected keyword auto-reply, got auto=%+v err=%v", out3.AutoReply, err)
	}

	// 4. Normal message at 23h59m59s after first greeting -> STILL within 24h window -> no greeting.
	now = t0.Add(24*time.Hour - time.Second)
	out4, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cảm ơn cửa hàng",
	})
	if err != nil {
		t.Fatalf("msg 4 err: %v", err)
	}
	if out4.AutoReply != nil {
		t.Fatalf("msg 4 (+23h59m59s): expected no greeting within 24h window, got %+v", out4.AutoReply)
	}

	// 5. Normal message at exactly +24h -> sliding window elapsed -> greeting fires again.
	now = t0.Add(24 * time.Hour)
	out5, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Hôm nay có mẫu mới không?",
	})
	if err != nil || out5.AutoReply == nil || out5.AutoReply.Metadata["trigger"] != "greeting" {
		t.Fatalf("msg 5 (+24h): expected greeting auto-reply after 24h window, got auto=%+v err=%v", out5.AutoReply, err)
	}

	// 6. Another normal message 7s after the second greeting -> suppressed again.
	now = t0.Add(24*time.Hour + 7*time.Second)
	out6, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Mình cần tư vấn thêm",
	})
	if err != nil {
		t.Fatalf("msg 6 err: %v", err)
	}
	if out6.AutoReply != nil {
		t.Fatalf("msg 6 (+24h7s): expected no repeated greeting, got %+v", out6.AutoReply)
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

	// 4. Inside work hours next morning (10:00 ICT): greeting fires once, independent of cooldown.
	now = time.Date(2026, 12, 13, 3, 0, 0, 0, time.UTC)
	out4, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Chào buổi sáng",
	})
	if err != nil || out4.AutoReply == nil || out4.AutoReply.Metadata["trigger"] != "greeting" {
		t.Fatalf("morning greeting: want greeting auto-reply, got auto=%+v err=%v", out4.AutoReply, err)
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
