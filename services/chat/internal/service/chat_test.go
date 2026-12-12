package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/userclient"
	"github.com/nexusmart/core/services/chat/internal/validator"
)

func makeClaims(userID, role, shopID string) *auth.Claims {
	return &auth.Claims{
		Role:   role,
		ShopID: shopID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: userID,
			ID:      "jti-" + userID,
		},
	}
}

type fakeShopChecker struct {
	err error
}

func (f fakeShopChecker) VerifyActiveShop(_ context.Context, _ string) error { return f.err }

func TestChatServicePermissionsAllMessageKindsAndWarnings(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-test", nil, nil)
	imgVal := validator.NewImageValidator(validator.ImageValidatorConfig{Mode: validator.ModeMetadata})
	svc := NewChatService(st, h, nil, imgVal, nil, WithSiteRootDomain("nexusmart.localhost"))

	buyer := makeClaims("buyer-1", "buyer", "")
	otherBuyer := makeClaims("buyer-2", "buyer", "")
	seller := makeClaims("seller-1", "seller", "shop-1")
	staff := makeClaims("staff-1", "seller", "shop-1")
	otherSeller := makeClaims("seller-2", "seller", "shop-2")
	admin := makeClaims("admin-1", "admin", "")

	conv, created, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-1", "shop1.nexusmart.localhost", "")
	if err != nil || !created {
		t.Fatalf("create conversation failed: created=%v err=%v", created, err)
	}

	// Strictly enforce object-level access: only buyer-1 and shop-1 members allowed.
	for name, c := range map[string]*auth.Claims{
		"otherBuyer":  otherBuyer,
		"otherSeller": otherSeller,
		"admin":       admin,
	} {
		if _, err := svc.GetConversation(ctx, c, conv.ID); !errors.Is(err, ErrForbidden) {
			t.Errorf("%s GetConversation: expected ErrForbidden, got %v", name, err)
		}
		if _, err := svc.SendMessage(ctx, c, SendMessageInput{ConversationID: conv.ID, Kind: store.KindText, Body: "hi"}); !errors.Is(err, ErrForbidden) {
			t.Errorf("%s SendMessage: expected ErrForbidden, got %v", name, err)
		}
		if _, err := svc.MarkRead(ctx, c, conv.ID, 1, ""); !errors.Is(err, ErrForbidden) {
			t.Errorf("%s MarkRead: expected ErrForbidden, got %v", name, err)
		}
	}

	// Buyer sends text with VN phone -> non-blocking external_transaction_warning attached!
	outText, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Goi cho minh 0901234567 nhe",
	})
	if err != nil {
		t.Fatalf("send text failed: %v", err)
	}
	if outText.Message.Metadata["warning"] != "external_transaction_warning" {
		t.Fatalf("expected external_transaction_warning in metadata, got %+v", outText.Message.Metadata)
	}

	// Valid image passes; SSRF / svg / oversized rejected.
	outImg, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindImage,
		Body:           "https://cdn.example.com/photo.jpg",
		Metadata:       map[string]any{"content_type": "image/jpeg", "size_bytes": 4096},
	})
	if err != nil || outImg.Message.Metadata["content_type"] != "image/jpeg" {
		t.Fatalf("valid image failed: out=%+v err=%v", outImg, err)
	}
	if _, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindImage,
		Body:           "http://169.254.169.254/latest/meta-data/img.png",
		Metadata:       map[string]any{"content_type": "image/png", "size_bytes": 100},
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("expected SSRF image rejection, got %v", err)
	}

	// Product card & order reference kinds.
	outProd, err := svc.SendMessage(ctx, staff, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindProduct,
		RefID:          "prod-99",
		Body:           "Ao khoac kaki",
	})
	if err != nil || outProd.Message.SenderRole != store.RoleSeller || outProd.Message.RefID != "prod-99" {
		t.Fatalf("product message failed: out=%+v err=%v", outProd, err)
	}
	if _, err := svc.SendMessage(ctx, seller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindOrder,
		RefID:          "",
	}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("expected order message without ref_id to fail, got %v", err)
	}
	outOrd, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindOrder,
		RefID:          "ORD-2026-001",
		Body:           "Kiem tra don giup minh",
	})
	if err != nil || outOrd.Message.RefID != "ORD-2026-001" {
		t.Fatalf("order message failed: out=%+v err=%v", outOrd, err)
	}

	// ShopChecker rejects inactive shop.
	svcInactive := NewChatService(st, h, nil, imgVal, nil, WithShopChecker(fakeShopChecker{err: userclient.ErrShopInactive}))
	if _, _, _, err := svcInactive.CreateOrGetConversation(ctx, buyer, "shop-suspended", "", ""); !errors.Is(err, ErrShopInactive) {
		t.Fatalf("expected ErrShopInactive, got %v", err)
	}
}

func TestChatServiceAutoReplyEngine(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-auto", nil, nil)

	// Start at 23:30 ICT (16:30 UTC) -> outside 08:00..22:00 ICT work hours!
	now := time.Date(2026, 11, 21, 16, 30, 0, 0, time.UTC)
	svc := NewChatService(st, h, nil, nil, nil, WithNowFunc(func() time.Time { return now }))

	buyer := makeClaims("buyer-1", "buyer", "")
	seller := makeClaims("seller-1", "seller", "shop-1")
	otherSeller := makeClaims("seller-2", "seller", "shop-2")

	// Unauthorized shop config update rejected.
	if _, err := svc.UpsertAutoReplyConfig(ctx, buyer, store.AutoReplyConfig{ShopID: "shop-1", Enabled: true}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("buyer updating auto-reply must be forbidden, got %v", err)
	}
	if _, err := svc.UpsertAutoReplyConfig(ctx, otherSeller, store.AutoReplyConfig{ShopID: "shop-1", Enabled: true}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("other seller updating auto-reply must be forbidden, got %v", err)
	}

	_, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:          "shop-1",
		Enabled:         true,
		GreetingMessage: "Chao ban, shop se tra loi ngay!",
		OfflineEnabled:  true,
		OfflineMessage:  "Shop dang ngoai gio lam viec (08:00-22:00).",
		WorkStartHour:   8,
		WorkEndHour:     22,
		Timezone:        "Asia/Ho_Chi_Minh",
		CooldownMinutes: 30,
		KeywordRules: []store.KeywordRule{
			{Keywords: []string{"ship", "giao hàng"}, Reply: "Shop giao hang toan quoc 2-3 ngay a!"},
		},
	})
	if err != nil {
		t.Fatalf("upsert auto reply config: %v", err)
	}

	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-1", "", "")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	// 1. Keyword rule takes priority even during offline hours.
	out1, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Shop co Giao Hàng nhanh khong?",
	})
	if err != nil || out1.AutoReply == nil || out1.AutoReply.Body != "Shop giao hang toan quoc 2-3 ngay a!" || !out1.AutoReply.IsAutoReply || out1.AutoReply.SenderID != "shop:shop-1" {
		t.Fatalf("expected keyword auto-reply, got out=%+v err=%v", out1, err)
	}

	// 2. Within 30m cooldown -> NO auto-reply fired!
	now = now.Add(10 * time.Minute)
	out2, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Alo shop oi",
	})
	if err != nil || out2.AutoReply != nil {
		t.Fatalf("expected no auto-reply during cooldown, got auto=%+v err=%v", out2.AutoReply, err)
	}

	// 3. After cooldown (still 23:59+ -> 00:15 ICT offline) -> offline message fires!
	now = now.Add(35 * time.Minute)
	out3, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cho minh hoi gia",
	})
	if err != nil || out3.AutoReply == nil || out3.AutoReply.Body != "Shop dang ngoai gio lam viec (08:00-22:00)." {
		t.Fatalf("expected offline auto-reply, got auto=%+v err=%v", out3.AutoReply, err)
	}

	// 4. Seller message NEVER triggers auto-reply.
	now = now.Add(10 * time.Hour) // 10:15 ICT (inside work hours)
	outSeller, err := svc.SendMessage(ctx, seller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Chao khach a",
	})
	if err != nil || outSeller.AutoReply != nil {
		t.Fatalf("seller message must never trigger auto-reply, got auto=%+v err=%v", outSeller.AutoReply, err)
	}

	// 5. Buyer message 10h after offline auto-reply (inside work hours, no keyword) -> NO greeting (within 24h of prior auto-reply).
	out4, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Cam on shop",
	})
	if err != nil || out4.AutoReply != nil {
		t.Fatalf("expected no greeting within 24h of offline auto-reply, got auto=%+v err=%v", out4.AutoReply, err)
	}

	// 6. Next day (>24h after offline auto-reply, inside work hours, no keyword) -> greeting fires!
	now = now.Add(24 * time.Hour)
	out5, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Chao shop ngay moi",
	})
	if err != nil || out5.AutoReply == nil || out5.AutoReply.Body != "Chao ban, shop se tra loi ngay!" {
		t.Fatalf("expected greeting auto-reply after 24h without auto-replies, got auto=%+v err=%v", out5.AutoReply, err)
	}
}

func TestChatServiceUnrepliedWithAutoReply(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-unreplied", nil, nil)

	now := time.Date(2026, 12, 2, 3, 30, 0, 0, time.UTC) // 10:30 ICT (inside work hours)
	svc := NewChatService(st, h, nil, nil, nil, WithNowFunc(func() time.Time { return now }))

	buyer := makeClaims("buyer-u1", "buyer", "")
	seller := makeClaims("seller-u1", "seller", "shop-u1")

	const greeting = "Chào bạn, cửa hàng đã nhận tin nhắn và sẽ phản hồi ngay."
	if _, err := svc.UpsertAutoReplyConfig(ctx, seller, store.AutoReplyConfig{
		ShopID:          "shop-u1",
		Enabled:         true,
		GreetingMessage: greeting,
		WorkStartHour:   8,
		WorkEndHour:     22,
		Timezone:        "Asia/Ho_Chi_Minh",
		CooldownMinutes: 30,
		KeywordRules: []store.KeywordRule{
			{Keywords: []string{"đặt"}, Reply: "Cửa hàng đã ghi nhận thông tin đặt hàng."},
		},
	}); err != nil {
		t.Fatalf("UpsertAutoReplyConfig: %v", err)
	}

	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-u1", "", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// 1. Buyer sends message -> auto-reply fires automatically -> MUST remain in seller's UnrepliedOnly tab!
	out1, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Áo này còn size L không?",
	})
	if err != nil || out1.AutoReply == nil || !out1.AutoReply.IsAutoReply {
		t.Fatalf("expected auto-reply on buyer message 1, got out=%+v err=%v", out1, err)
	}

	unreplied1, err := svc.ListConversations(ctx, seller, store.ScopeSeller, "", true, 1, 20)
	if err != nil || unreplied1.Total != 1 || len(unreplied1.Conversations) != 1 {
		t.Fatalf("seller UnrepliedOnly after auto-reply: want 1, got res=%+v err=%v", unreplied1, err)
	}
	if unreplied1.Conversations[0].LastMessagePreview != greeting {
		t.Fatalf("preview must preserve latest auto-reply text: got %q, want %q", unreplied1.Conversations[0].LastMessagePreview, greeting)
	}
	if unreplied1.Conversations[0].UnreadCount != 1 || unreplied1.TotalUnread != 1 {
		t.Fatalf("seller unread count after buyer+auto-reply: want 1, got conv=%d total=%d", unreplied1.Conversations[0].UnreadCount, unreplied1.TotalUnread)
	}

	// 2. Seller sends a real human reply -> leaves UnrepliedOnly.
	now = now.Add(2 * time.Minute)
	outSeller, err := svc.SendMessage(ctx, seller, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Chào bạn, mẫu này hiện còn size L.",
	})
	if err != nil || outSeller.AutoReply != nil {
		t.Fatalf("seller real reply failed: out=%+v err=%v", outSeller, err)
	}
	unreplied2, err := svc.ListConversations(ctx, seller, store.ScopeSeller, "", true, 1, 20)
	if err != nil || unreplied2.Total != 0 || len(unreplied2.Conversations) != 0 {
		t.Fatalf("seller UnrepliedOnly after human reply: want 0, got res=%+v err=%v", unreplied2, err)
	}

	// 3. Buyer sends follow-up after cooldown (2nd auto-reply fires) -> re-enters UnrepliedOnly.
	now = now.Add(40 * time.Minute)
	outBuyer2, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Mình đặt 2 chiếc nhé",
	})
	if err != nil || outBuyer2.AutoReply == nil || !outBuyer2.AutoReply.IsAutoReply {
		t.Fatalf("expected 2nd auto-reply after cooldown, got out=%+v err=%v", outBuyer2, err)
	}
	unreplied3, err := svc.ListConversations(ctx, seller, store.ScopeSeller, "", true, 1, 20)
	if err != nil || unreplied3.Total != 1 || len(unreplied3.Conversations) != 1 {
		t.Fatalf("seller UnrepliedOnly after buyer follow-up + auto-reply: want 1, got res=%+v err=%v", unreplied3, err)
	}
	if unreplied3.Conversations[0].UnreadCount != 2 {
		t.Fatalf("seller unread count after 2 buyer messages: want 2, got %d", unreplied3.Conversations[0].UnreadCount)
	}
}

func TestChatServiceM23_WarningAcrossKindsAndMetadataAllowlist(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-m23", nil, nil)
	imgVal := validator.NewImageValidator(validator.ImageValidatorConfig{Mode: validator.ModeMetadata})
	svc := NewChatService(st, h, nil, imgVal, nil, WithSiteRootDomain("nexusmart.localhost"))

	buyer := makeClaims("buyer-m23", "buyer", "")
	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-m23", "", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// 1. Clean text with spoofed warning/warning_type metadata -> stripped!
	outClean, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Shop cho mình hỏi size M ạ",
		Metadata: map[string]any{
			"warning":      "spoofed_warning",
			"warning_type": "fake_type",
			"evil":         true,
		},
	})
	if err != nil {
		t.Fatalf("send clean text: %v", err)
	}
	if len(outClean.Message.Metadata) != 0 {
		t.Fatalf("M-23: spoofed metadata on KindText must be stripped, got %+v", outClean.Message.Metadata)
	}

	// 2. KindProduct with off-platform contact in body + spoofed keys -> warning attached, spoofed keys stripped, allowed keys kept!
	outProd, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindProduct,
		RefID:          "prod-1",
		Body:           "Mua ngoai qua shopee.vn/myshop giam 20%",
		Metadata: map[string]any{
			"name":         "Áo sơ mi",
			"slug":         "ao-so-mi",
			"price_vnd":    250000,
			"warning_type": "spoofed",
			"admin_note":   "spoofed",
		},
	})
	if err != nil {
		t.Fatalf("send product with external link: %v", err)
	}
	if outProd.Message.Metadata["warning"] != "external_transaction_warning" {
		t.Fatalf("M-23: expected external_transaction_warning on KindProduct, got %+v", outProd.Message.Metadata)
	}
	if _, hasSpoof := outProd.Message.Metadata["warning_type"]; hasSpoof {
		t.Fatalf("M-23: spoofed warning_type must be stripped on KindProduct")
	}
	if _, hasAdmin := outProd.Message.Metadata["admin_note"]; hasAdmin {
		t.Fatalf("M-23: non-allowlisted key must be stripped on KindProduct")
	}
	if outProd.Message.Metadata["name"] != "Áo sơ mi" || outProd.Message.Metadata["slug"] != "ao-so-mi" {
		t.Fatalf("M-23: legitimate product metadata keys lost: %+v", outProd.Message.Metadata)
	}

	// 3. KindOrder with off-platform contact (wa.me/) + spoofed keys -> warning attached, order_code kept, spoofed stripped!
	outOrd, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindOrder,
		RefID:          "ord-1",
		Body:           "Nhan wa.me/84901234567 de doi dia chi",
		Metadata: map[string]any{
			"order_code":   "ORD-100",
			"warning_type": "spoofed",
		},
	})
	if err != nil {
		t.Fatalf("send order with external link: %v", err)
	}
	if outOrd.Message.Metadata["warning"] != "external_transaction_warning" {
		t.Fatalf("M-23: expected external_transaction_warning on KindOrder, got %+v", outOrd.Message.Metadata)
	}
	if _, hasSpoof := outOrd.Message.Metadata["warning_type"]; hasSpoof {
		t.Fatalf("M-23: spoofed warning_type must be stripped on KindOrder")
	}
	if outOrd.Message.Metadata["order_code"] != "ORD-100" {
		t.Fatalf("M-23: order_code metadata lost: %+v", outOrd.Message.Metadata)
	}

	// 4. KindImage strips spoofed warning/warning_type while keeping server-validated content_type/size_bytes.
	outImg, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindImage,
		Body:           "https://cdn.example.com/ok.png",
		Metadata: map[string]any{
			"content_type": "image/png",
			"size_bytes":   2048,
			"warning":      "spoofed",
			"warning_type": "spoofed",
		},
	})
	if err != nil {
		t.Fatalf("send image: %v", err)
	}
	if _, hasWarn := outImg.Message.Metadata["warning"]; hasWarn {
		t.Fatalf("M-23: spoofed warning must be stripped on KindImage")
	}
	if outImg.Message.Metadata["content_type"] != "image/png" {
		t.Fatalf("expected validated image content_type, got %+v", outImg.Message.Metadata)
	}
}
