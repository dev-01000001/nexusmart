package service

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/notification/internal/mailer"
	"github.com/nexusmart/core/services/notification/internal/push"
	"github.com/nexusmart/core/services/notification/internal/sms"
	"github.com/nexusmart/core/services/notification/internal/store"
)

type pay02TestMailer struct {
	mu   sync.Mutex
	sent []mailer.Message
}

func (m *pay02TestMailer) Send(_ context.Context, msg mailer.Message) error {
	m.mu.Lock()
	m.sent = append(m.sent, msg)
	m.mu.Unlock()
	return nil
}

func genClientPushKeys(t *testing.T) (p256dh, auth string) {
	t.Helper()
	priv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("gen P256 client key: %v", err)
	}
	secret := make([]byte, 16)
	_, _ = io.ReadFull(rand.Reader, secret)
	return base64.RawURLEncoding.EncodeToString(priv.PublicKey().Bytes()),
		base64.RawURLEncoding.EncodeToString(secret)
}

func TestUCB23_B14_WebPushDelivery_Preferences_ChatOffline_And_410Pruning(t *testing.T) {
	ctx := context.Background()
	vapidPub, vapidPriv, err := push.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}

	var (
		mu         sync.Mutex
		hitsByPath = make(map[string]int)
	)
	pushSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hitsByPath[r.URL.Path]++
		mu.Unlock()
		switch r.URL.Path {
		case "/gone":
			w.WriteHeader(http.StatusGone)
		case "/notfound":
			w.WriteHeader(http.StatusNotFound)
		default:
			if r.Header.Get("Content-Encoding") != "aes128gcm" || !strings.HasPrefix(r.Header.Get("Authorization"), "vapid ") {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			w.WriteHeader(http.StatusCreated)
		}
	}))
	defer pushSrv.Close()

	pusher, err := push.NewWebPushSender(push.Config{
		VAPIDPublicKey:       vapidPub,
		VAPIDPrivateKey:      vapidPriv,
		Subject:              "mailto:push@nexusmart.vn",
		Timeout:              time.Second,
		MaxAttempts:          1,
		Logger:               slog.New(slog.NewTextHandler(io.Discard, nil)),
		AllowLoopbackForTest: true,
	})
	if err != nil {
		t.Fatalf("NewWebPushSender: %v", err)
	}

	repo := newMemRepo()
	svc := NewNotificationService(repo, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithPushSender(pusher))

	// GetPushConfig returns enabled=true and VAPID public key.
	gotKey, enabled := svc.GetPushConfig()
	if !enabled || gotKey != vapidPub {
		t.Fatalf("GetPushConfig = (%q, %v), want (%q, true)", gotKey, enabled, vapidPub)
	}

	// Register 2 subscriptions for buyer-1: one healthy, one returning 410 Gone.
	p256, authKey := genClientPushKeys(t)
	saved, err := svc.RegisterPushSubscription(ctx, "buyer-1", pushSrv.URL+"/active", p256, authKey, "Mozilla/5.0")
	if err != nil {
		t.Fatalf("RegisterPushSubscription(/active): %v", err)
	}
	if saved.P256DH != "" || saved.Auth != "" {
		t.Fatalf("RegisterPushSubscription must not return write-only secrets")
	}
	if _, err := svc.RegisterPushSubscription(ctx, "buyer-1", pushSrv.URL+"/gone", p256, authKey, "OldBrowser"); err != nil {
		t.Fatalf("RegisterPushSubscription(/gone): %v", err)
	}

	// 1. Order event with default prefs (order_push=true) delivers push to /active and prunes /gone on 410!
	orderPayload, _ := json.Marshal(map[string]any{
		"order_id":          "ord-push-1",
		"order_code":        "NM-20261211-PUSH01",
		"buyer_id":          "buyer-1",
		"shop_id":           "shop-1",
		"payment_method":    "VIETQR",
		"total_payable_vnd": 150000,
	})
	if _, err := svc.ProcessEvent(ctx, "order.created", Envelope{
		EventID:   "evt-push-ord-1",
		EventType: "order.created",
		Payload:   orderPayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(order.created): %v", err)
	}
	mu.Lock()
	activeHits := hitsByPath["/active"]
	goneHits := hitsByPath["/gone"]
	mu.Unlock()
	if activeHits != 1 || goneHits != 1 {
		t.Fatalf("expected 1 hit on /active and 1 on /gone, got active=%d gone=%d", activeHits, goneHits)
	}
	subsAfter, _ := repo.ListPushSubscriptions(ctx, "buyer-1")
	if len(subsAfter) != 1 || subsAfter[0].Endpoint != pushSrv.URL+"/active" {
		t.Fatalf("410 Gone subscription must be pruned, remaining=%+v", subsAfter)
	}

	// 2. Disable order_push -> next order event must NOT deliver push.
	prefs := store.DefaultPreferences("buyer-1")
	prefs.OrderPush = false
	prefs.PromotionPush = true
	prefs.SystemPush = true
	if _, err := svc.UpdatePreferences(ctx, prefs); err != nil {
		t.Fatalf("UpdatePreferences: %v", err)
	}
	if _, err := svc.ProcessEvent(ctx, "order.created", Envelope{
		EventID:   "evt-push-ord-2",
		EventType: "order.created",
		Payload:   orderPayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(order.created #2): %v", err)
	}
	mu.Lock()
	if hitsByPath["/active"] != 1 {
		mu.Unlock()
		t.Fatalf("order_push=false must suppress push, got %d hits", hitsByPath["/active"])
	}
	mu.Unlock()

	// 3. Promotion event with promotion_push=true delivers push.
	promoPayload, _ := json.Marshal(map[string]any{
		"user_id":    "buyer-1",
		"voucher_id": "v-1",
		"code":       "GIAM50K",
		"ends_at":    "2026-12-12T10:00:00Z",
	})
	if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", Envelope{
		EventID:   "evt-push-promo-1",
		EventType: "promotion.voucher_expiring",
		Payload:   promoPayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(promotion.voucher_expiring): %v", err)
	}
	mu.Lock()
	if hitsByPath["/active"] != 2 {
		mu.Unlock()
		t.Fatalf("expected push for promotion event, got %d hits", hitsByPath["/active"])
	}
	mu.Unlock()

	// 4. Chat message created when recipient is offline (and sender_role="support") delivers push,
	//    whereas recipient_offline=false suppresses push.
	chatOfflinePayload, _ := json.Marshal(map[string]any{
		"message_id":        "msg-sup-1",
		"conversation_id":   "conv-1",
		"shop_id":           "shop-1",
		"buyer_id":          "buyer-1",
		"sender_role":       "support",
		"body_preview":      "Nhân viên hỗ trợ đã tiếp nhận yêu cầu.",
		"recipient_offline": true,
	})
	if _, err := svc.ProcessEvent(ctx, "chat.message_created", Envelope{
		EventID:   "evt-push-chat-1",
		EventType: "chat.message_created",
		Payload:   chatOfflinePayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(chat support offline): %v", err)
	}
	mu.Lock()
	if hitsByPath["/active"] != 3 {
		mu.Unlock()
		t.Fatalf("expected push for offline chat message, got %d hits", hitsByPath["/active"])
	}
	mu.Unlock()

	chatOnlinePayload, _ := json.Marshal(map[string]any{
		"message_id":        "msg-online-1",
		"conversation_id":   "conv-1",
		"shop_id":           "shop-1",
		"buyer_id":          "buyer-1",
		"sender_role":       "seller",
		"preview":           "Online message",
		"recipient_offline": false,
	})
	if _, err := svc.ProcessEvent(ctx, "chat.message_created", Envelope{
		EventID:   "evt-push-chat-2",
		EventType: "chat.message_created",
		Payload:   chatOnlinePayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(chat online): %v", err)
	}
	mu.Lock()
	if hitsByPath["/active"] != 3 {
		mu.Unlock()
		t.Fatalf("recipient_offline=false must not push, got %d hits", hitsByPath["/active"])
	}
	mu.Unlock()

	// 5. Device limit (max 20 per user) + owner-scoped unregister.
	for i := 0; i < MaxPushSubscriptionsPerUser; i++ {
		ep := fmt.Sprintf("%s/dev-%d", pushSrv.URL, i)
		if _, err := svc.RegisterPushSubscription(ctx, "buyer-limit", ep, p256, authKey, "UA"); err != nil {
			t.Fatalf("register device #%d: %v", i, err)
		}
	}
	// Updating an existing endpoint at the limit still succeeds.
	if _, err := svc.RegisterPushSubscription(ctx, "buyer-limit", pushSrv.URL+"/dev-0", p256, authKey, "UA-2"); err != nil {
		t.Fatalf("updating existing endpoint at limit must succeed, got %v", err)
	}
	// 21st distinct endpoint fails with ErrPushSubscriptionLimitReached.
	if _, err := svc.RegisterPushSubscription(ctx, "buyer-limit", pushSrv.URL+"/dev-20", p256, authKey, "UA"); !errors.Is(err, ErrPushSubscriptionLimitReached) {
		t.Fatalf("expected ErrPushSubscriptionLimitReached on 21st device, got %v", err)
	}
	// Foreign user cannot unregister buyer-limit's endpoint.
	removed, err := svc.UnregisterPushSubscription(ctx, "other-user", pushSrv.URL+"/dev-0")
	if err != nil || removed {
		t.Fatalf("foreign user unregister must return removed=false, got removed=%v err=%v", removed, err)
	}
	removed, err = svc.UnregisterPushSubscription(ctx, "buyer-limit", pushSrv.URL+"/dev-0")
	if err != nil || !removed {
		t.Fatalf("owner unregister must return removed=true, got removed=%v err=%v", removed, err)
	}
}

func TestUCPAY02_PhoneOTP_MockVsHTTPSMSAndRetryIdempotency(t *testing.T) {
	ctx := context.Background()

	// 1. SMS_MODE=mock keeps Mailpit email delivery (backward compatible).
	t.Run("SMS_MODE=mock sends via Mailpit email", func(t *testing.T) {
		repo := newMemRepo()
		mail := &pay02TestMailer{}
		mockSMS, _ := sms.NewSender(sms.Config{Mode: sms.ModeMock})
		svc := NewNotificationService(repo, mail, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithSMSSender(mockSMS))

		payload, _ := json.Marshal(map[string]any{
			"user_id":      "u-mock",
			"email":        "buyer@example.com",
			"full_name":    "Nguyen Van A",
			"phone":        "0901234789",
			"phone_masked": "090****789",
			"otp":          "112233",
			"expires_at":   "2026-12-11T10:05:00Z",
		})
		if _, err := svc.ProcessEvent(ctx, "user.phone_otp_requested", Envelope{
			EventID:   "evt-otp-mock",
			EventType: "user.phone_otp_requested",
			Payload:   payload,
		}); err != nil {
			t.Fatalf("ProcessEvent(mock): %v", err)
		}
		if len(mail.sent) != 1 || mail.sent[0].To != "buyer@example.com" {
			t.Fatalf("expected 1 Mailpit OTP email in mock mode, got %+v", mail.sent)
		}
	})

	// 2. SMS_MODE=http sends via HTTP SMS adapter using payload.phone, sends 0 emails, retries on transient 503,
	//    and never logs raw phone or OTP.
	t.Run("SMS_MODE=http delivers to payload.phone with retry and redaction", func(t *testing.T) {
		var (
			calls   atomic.Int32
			gotBody map[string]any
			logBuf  bytes.Buffer
		)
		smsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			n := calls.Add(1)
			if n == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_ = json.NewDecoder(r.Body).Decode(&gotBody)
			w.WriteHeader(http.StatusOK)
		}))
		defer smsSrv.Close()

		logger := slog.New(slog.NewJSONHandler(&logBuf, nil))
		httpSMS, err := sms.NewSender(sms.Config{
			Mode:          sms.ModeHTTP,
			HTTPURL:       smsSrv.URL,
			AuthHeader:    "Authorization",
			AuthValue:     "Bearer sms-secret",
			Timeout:       time.Second,
			MaxAttempts:   1, // Let first ProcessEvent fail to prove processed_events rollback & NATS retry!
			CBMaxFailures: 5,
			Logger:        logger,
		})
		if err != nil {
			t.Fatalf("sms.NewSender: %v", err)
		}

		repo := newMemRepo()
		mail := &pay02TestMailer{}
		svc := NewNotificationService(repo, mail, nil, logger, WithSMSSender(httpSMS))

		// Missing phone in http mode -> ErrMalformedPayload.
		missingPhone, _ := json.Marshal(map[string]any{
			"user_id":      "u-http",
			"email":        "buyer@example.com",
			"phone_masked": "090****789",
			"otp":          "654321",
		})
		if _, err := svc.ProcessEvent(ctx, "user.phone_otp_requested", Envelope{
			EventID:   "evt-otp-missing-phone",
			EventType: "user.phone_otp_requested",
			Payload:   missingPhone,
		}); !errors.Is(err, ErrMalformedPayload) {
			t.Fatalf("expected ErrMalformedPayload when phone missing in http mode, got %v", err)
		}

		payload, _ := json.Marshal(map[string]any{
			"user_id":      "u-http",
			"email":        "buyer@example.com",
			"full_name":    "Nguyen Van A",
			"phone":        "0901234789",
			"phone_masked": "090****789",
			"otp":          "654321",
			"expires_at":   "2026-12-11T10:05:00Z",
		})
		env := Envelope{
			EventID:   "evt-otp-http-1",
			EventType: "user.phone_otp_requested",
			Payload:   payload,
		}

		// First call fails with 503 -> must clear processed_events so retry runs.
		if _, err := svc.ProcessEvent(ctx, "user.phone_otp_requested", env); err == nil {
			t.Fatalf("expected first call to fail on 503")
		}
		// Second call (NATS redelivery) succeeds!
		if dup, err := svc.ProcessEvent(ctx, "user.phone_otp_requested", env); err != nil || dup {
			t.Fatalf("expected retry to succeed, got dup=%v err=%v", dup, err)
		}
		// Third call (duplicate delivery) is deduplicated with 0 extra HTTP calls.
		if dup, err := svc.ProcessEvent(ctx, "user.phone_otp_requested", env); err != nil || !dup {
			t.Fatalf("expected duplicate=true on replay, got dup=%v err=%v", dup, err)
		}

		if calls.Load() != 2 {
			t.Fatalf("expected 2 total HTTP calls (1 fail + 1 success), got %d", calls.Load())
		}
		if len(mail.sent) != 0 {
			t.Fatalf("SMS_MODE=http must not send OTP via email, got %d emails", len(mail.sent))
		}
		if gotBody["phone"] != "0901234789" {
			t.Fatalf("expected destination phone 0901234789, got %+v", gotBody)
		}
		logged := logBuf.String()
		for _, secret := range []string{"0901234789", "654321", "sms-secret"} {
			if strings.Contains(logged, secret) {
				t.Fatalf("logs leaked %q:\n%s", secret, logged)
			}
		}
	})
}
