package service

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/notification/internal/db"
	"github.com/nexusmart/core/services/notification/internal/store"
)

func TestRV1412_WebPushRespectsInAppDedupKey(t *testing.T) {
	ctx := context.Background()

	t.Run("shared DedupKey across distinct event IDs sends one push for return refund", func(t *testing.T) {
		repo := newMemRepo()
		repo.contacts["buyer-rv1412"] = store.UserContact{
			UserID:   "buyer-rv1412",
			Email:    "buyer-rv1412@example.com",
			FullName: "Nguyen Van A",
		}
		repo.shopOwners["shop-rv1412"] = store.ShopOwner{
			ShopID:      "shop-rv1412",
			OwnerUserID: "seller-rv1412",
			ShopName:    "Shop RV1412",
		}
		repo.contacts["seller-rv1412"] = store.UserContact{
			UserID:   "seller-rv1412",
			Email:    "seller-rv1412@example.com",
			FullName: "Seller A",
		}
		mailSpy := &l18FlakyMailer{}
		pusher := &l18RecordingPusher{}
		svc := NewNotificationService(
			repo,
			mailSpy,
			nil,
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			WithPushSender(pusher),
		)

		p256, authKey := genClientPushKeys(t)
		if _, err := svc.RegisterPushSubscription(ctx, "buyer-rv1412", "https://push.example.test/sub-rv1412-ret", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription: %v", err)
		}

		orderID := "ord-rv1412-dedup-ret"
		orderCode := "NM-20261214-RET1"

		retRefundedPayload, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-rv1412-1",
			"order_id":          orderID,
			"order_code":        orderCode,
			"buyer_id":          "buyer-rv1412",
			"shop_id":           "shop-rv1412",
			"status":            "REFUNDED",
			"previous_status":   "REFUNDING",
			"refund_amount_vnd": 200000,
			"refund_method":     "BANK_TRANSFER",
		})
		for _, evID := range []string{"evt-rv1412-ret-updated-1", "evt-rv1412-ret-updated-2"} {
			if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
				EventID:   evID,
				EventType: "order.return_updated",
				Payload:   retRefundedPayload,
			}); err != nil {
				t.Fatalf("order.return_updated(REFUNDED, %s): %v", evID, err)
			}
		}

		_, _, total, err := svc.ListNotifications(ctx, "buyer-rv1412", "", false, 1, 20)
		if err != nil {
			t.Fatalf("ListNotifications: %v", err)
		}
		if total != 1 {
			t.Fatalf("expected 1 buyer in-app notification, got %d", total)
		}
		buyerMails := 0
		for _, m := range mailSpy.sent {
			if m.To == "buyer-rv1412@example.com" {
				buyerMails++
			}
		}
		if buyerMails != 1 {
			t.Fatalf("expected 1 buyer email, got %d", buyerMails)
		}
		if len(pusher.sent) != 1 {
			t.Fatalf("expected 1 buyer Web Push (deduped by in-app DedupKey), got %d: %+v", len(pusher.sent), pusher.sent)
		}
	})

	t.Run("shared DedupKey across distinct event IDs sends one push for voucher_expiring and shipment_create_failed", func(t *testing.T) {
		repo := newMemRepo()
		repo.contacts["buyer-v1"] = store.UserContact{
			UserID:   "buyer-v1",
			Email:    "buyer-v1@example.com",
			FullName: "Buyer V1",
		}
		repo.shopOwners["shop-s1"] = store.ShopOwner{
			ShopID:      "shop-s1",
			OwnerUserID: "seller-s1",
			ShopName:    "Shop S1",
		}
		repo.contacts["seller-s1"] = store.UserContact{
			UserID:   "seller-s1",
			Email:    "seller-s1@example.com",
			FullName: "Seller S1",
		}
		repo.participants["ord-ship-1"] = store.OrderParticipant{
			OrderID:   "ord-ship-1",
			BuyerID:   "buyer-v1",
			ShopID:    "shop-s1",
			OrderCode: "NM-20261214-SHP1",
		}
		mailSpy := &l18FlakyMailer{}
		pusher := &l18RecordingPusher{}
		svc := NewNotificationService(
			repo,
			mailSpy,
			nil,
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			WithPushSender(pusher),
		)

		p256, authKey := genClientPushKeys(t)
		if _, err := svc.RegisterPushSubscription(ctx, "buyer-v1", "https://push.example.test/sub-buyer-v1", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription(buyer-v1): %v", err)
		}
		if _, err := svc.RegisterPushSubscription(ctx, "seller-s1", "https://push.example.test/sub-seller-s1", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription(seller-s1): %v", err)
		}

		// Two distinct promotion.voucher_expiring events sharing voucher_expiring:<uid>:<vid>.
		vPayload, _ := json.Marshal(map[string]any{
			"user_id":    "buyer-v1",
			"voucher_id": "voucher-rv1412",
			"code":       "GIAM20K",
		})
		for _, evID := range []string{"evt-vexp-1", "evt-vexp-2"} {
			if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", Envelope{
				EventID:   evID,
				EventType: "promotion.voucher_expiring",
				Payload:   vPayload,
			}); err != nil {
				t.Fatalf("promotion.voucher_expiring(%s): %v", evID, err)
			}
		}

		// Two distinct shipment.create_failed events sharing shipment_create_failed:<jobID>.
		sPayload, _ := json.Marshal(map[string]any{
			"job_id":       "job-rv1412",
			"order_id":     "ord-ship-1",
			"shop_id":      "shop-s1",
			"carrier_code": "GHN",
			"attempts":     3,
		})
		for _, evID := range []string{"evt-shipfail-1", "evt-shipfail-2"} {
			if _, err := svc.ProcessEvent(ctx, "shipment.create_failed", Envelope{
				EventID:   evID,
				EventType: "shipment.create_failed",
				Payload:   sPayload,
			}); err != nil {
				t.Fatalf("shipment.create_failed(%s): %v", evID, err)
			}
		}

		if _, _, bTotal, err := svc.ListNotifications(ctx, "buyer-v1", "", false, 1, 20); err != nil || bTotal != 1 {
			t.Fatalf("expected 1 buyer in-app notification, got total=%d err=%v", bTotal, err)
		}
		if _, _, sTotal, err := svc.ListNotifications(ctx, "seller-s1", "", false, 1, 20); err != nil || sTotal != 1 {
			t.Fatalf("expected 1 seller in-app notification, got total=%d err=%v", sTotal, err)
		}
		if len(mailSpy.sent) != 2 {
			t.Fatalf("expected 2 total emails (1 buyer + 1 seller), got %d", len(mailSpy.sent))
		}
		if len(pusher.sent) != 2 {
			t.Fatalf("expected 2 total Web Pushes (1 buyer + 1 seller), got %d: %+v", len(pusher.sent), pusher.sent)
		}
	})

	t.Run("promotion push deduplicates by DedupKey even when promotion in-app is disabled", func(t *testing.T) {
		repo := newMemRepo()
		prefs := store.DefaultPreferences("buyer-promo-push")
		prefs.PromotionInApp = false
		prefs.PromotionPush = true
		prefs.PromotionEmail = false
		repo.prefs["buyer-promo-push"] = prefs

		pusher := &l18RecordingPusher{}
		svc := NewNotificationService(
			repo,
			nil,
			nil,
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			WithPushSender(pusher),
		)

		p256, authKey := genClientPushKeys(t)
		if _, err := svc.RegisterPushSubscription(ctx, "buyer-promo-push", "https://push.example.test/sub-promo", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription: %v", err)
		}

		vPayload, _ := json.Marshal(map[string]any{
			"user_id":    "buyer-promo-push",
			"voucher_id": "voucher-noinapp",
			"code":       "SALE10",
		})
		for _, evID := range []string{"evt-promo-1", "evt-promo-2"} {
			if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", Envelope{
				EventID:   evID,
				EventType: "promotion.voucher_expiring",
				Payload:   vPayload,
			}); err != nil {
				t.Fatalf("promotion.voucher_expiring(%s): %v", evID, err)
			}
		}

		if _, _, total, err := svc.ListNotifications(ctx, "buyer-promo-push", "", false, 1, 20); err != nil || total != 0 {
			t.Fatalf("expected 0 in-app notifications when PromotionInApp=false, got total=%d err=%v", total, err)
		}
		if len(pusher.sent) != 1 {
			t.Fatalf("expected 1 promotion Web Push across distinct event IDs, got %d: %+v", len(pusher.sent), pusher.sent)
		}
	})

	t.Run("in-app conflict skips push even when push was disabled during first event", func(t *testing.T) {
		repo := newMemRepo()
		prefs := store.DefaultPreferences("buyer-toggle")
		prefs.OrderPush = false
		prefs.OrderEmail = false
		repo.prefs["buyer-toggle"] = prefs
		repo.shopOwners["shop-toggle"] = store.ShopOwner{ShopID: "shop-toggle", OwnerUserID: "seller-toggle"}

		pusher := &l18RecordingPusher{}
		svc := NewNotificationService(
			repo,
			nil,
			nil,
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			WithPushSender(pusher),
		)

		p256, authKey := genClientPushKeys(t)
		if _, err := svc.RegisterPushSubscription(ctx, "buyer-toggle", "https://push.example.test/sub-toggle", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription: %v", err)
		}

		orderID := "ord-rv1412-toggle"
		retRefundedPayload, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-toggle-1",
			"order_id":          orderID,
			"order_code":        "NM-20261214-TGL",
			"buyer_id":          "buyer-toggle",
			"shop_id":           "shop-toggle",
			"status":            "REFUNDED",
			"previous_status":   "REFUNDING",
			"refund_amount_vnd": 100000,
			"refund_method":     "BANK_TRANSFER",
		})
		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-toggle-1",
			EventType: "order.return_updated",
			Payload:   retRefundedPayload,
		}); err != nil {
			t.Fatalf("event 1: %v", err)
		}
		if len(pusher.sent) != 0 {
			t.Fatalf("expected 0 pushes while OrderPush=false, got %d", len(pusher.sent))
		}

		// User enables OrderPush before the duplicate-DedupKey event arrives.
		prefs.OrderPush = true
		repo.prefs["buyer-toggle"] = prefs

		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-toggle-2",
			EventType: "order.return_updated",
			Payload:   retRefundedPayload,
		}); err != nil {
			t.Fatalf("event 2: %v", err)
		}

		if len(pusher.sent) != 0 {
			t.Fatalf("expected 0 pushes when InsertNotification hit DedupKey conflict, got %d: %+v", len(pusher.sent), pusher.sent)
		}
	})

	t.Run("L-18 SMTP retry still sends push once when DedupKey is set and blocks intervening duplicate", func(t *testing.T) {
		repo := newMemRepo()
		repo.contacts["buyer-l18-dedup"] = store.UserContact{
			UserID:   "buyer-l18-dedup",
			Email:    "buyer-l18-dedup@example.com",
			FullName: "Buyer L18",
		}
		flakyMail := &l18FlakyMailer{failAttempts: 1}
		pusher := &l18RecordingPusher{}
		svc := NewNotificationService(
			repo,
			flakyMail,
			nil,
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			WithPushSender(pusher),
		)

		p256, authKey := genClientPushKeys(t)
		if _, err := svc.RegisterPushSubscription(ctx, "buyer-l18-dedup", "https://push.example.test/sub-l18-dedup", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription: %v", err)
		}

		vPayload, _ := json.Marshal(map[string]any{
			"user_id":    "buyer-l18-dedup",
			"voucher_id": "voucher-l18-retry",
			"code":       "RETRY50",
		})
		env1 := Envelope{
			EventID:   "evt-l18-dedup-1",
			EventType: "promotion.voucher_expiring",
			Payload:   vPayload,
		}
		env2 := Envelope{
			EventID:   "evt-l18-dedup-2",
			EventType: "promotion.voucher_expiring",
			Payload:   vPayload,
		}

		// Attempt 1 of env1: persists in-app, claims dedup keys, SMTP fails before push.
		if dup, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", env1); err == nil || dup {
			t.Fatalf("env1 attempt 1: expected SMTP error, got dup=%v err=%v", dup, err)
		}
		if len(pusher.sent) != 0 {
			t.Fatalf("env1 attempt 1: expected 0 pushes before SMTP succeeds, got %d", len(pusher.sent))
		}

		// Intervening env2 with distinct event_id and same DedupKey must not send duplicate push or email.
		if dup, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", env2); err != nil || dup {
			t.Fatalf("env2: expected success dup=false, got dup=%v err=%v", dup, err)
		}
		if len(pusher.sent) != 0 {
			t.Fatalf("env2 with conflicting DedupKey must not send push, got %d: %+v", len(pusher.sent), pusher.sent)
		}
		if len(flakyMail.sent) != 0 {
			t.Fatalf("env2 with conflicting emailDedupKey must not send email, got %d", len(flakyMail.sent))
		}

		// Attempt 2 of env1: SMTP succeeds and push MUST be delivered once (preserving L-18).
		if dup, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", env1); err != nil || dup {
			t.Fatalf("env1 attempt 2: expected success, got dup=%v err=%v", dup, err)
		}
		if _, _, total, err := svc.ListNotifications(ctx, "buyer-l18-dedup", "", false, 1, 20); err != nil || total != 1 {
			t.Fatalf("expected 1 in-app notification, got total=%d err=%v", total, err)
		}
		if len(flakyMail.sent) != 1 {
			t.Fatalf("expected 1 delivered email, got %d", len(flakyMail.sent))
		}
		if len(pusher.sent) != 1 || pusher.sent[0].EventID != env1.EventID {
			t.Fatalf("expected 1 delivered push for %s after SMTP retry, got %+v", env1.EventID, pusher.sent)
		}

		// Forced replay of env1 must not duplicate push.
		if err := repo.DeleteProcessedEvent(ctx, env1.EventID); err != nil {
			t.Fatalf("DeleteProcessedEvent: %v", err)
		}
		if dup, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", env1); err != nil || dup {
			t.Fatalf("env1 forced replay: dup=%v err=%v", dup, err)
		}
		if len(pusher.sent) != 1 {
			t.Fatalf("forced replay must keep push count at 1, got %d", len(pusher.sent))
		}
	})
}

func TestRV1412_PG_WebPushRespectsInAppDedupKey(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_NOTIFICATION_DB_URL"))
	if dsn == "" {
		t.Skip("TEST_NOTIFICATION_DB_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("db.Migrate: %v", err)
	}

	pgStore := store.NewPGStore(pool)
	userID := "pg-rv1412-push-user-" + uuid.NewString()
	voucherID := "pg-rv1412-voucher-" + uuid.NewString()
	retryVoucherID := "pg-rv1412-retry-voucher-" + uuid.NewString()

	flakyMail := &l18FlakyMailer{failAttempts: 0}
	pusher := &l18RecordingPusher{}
	svc := NewNotificationService(
		pgStore,
		flakyMail,
		nil,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithPushSender(pusher),
	)

	regPayload, _ := json.Marshal(map[string]any{
		"user_id":   userID,
		"email":     userID + "@example.com",
		"full_name": "PG RV1412 User",
	})
	if _, err := svc.ProcessEvent(ctx, "user.registered", Envelope{
		EventID:   "evt-pg-rv1412-reg-" + uuid.NewString(),
		EventType: "user.registered",
		Payload:   regPayload,
	}); err != nil {
		t.Fatalf("seed user contact: %v", err)
	}

	// user.registered always sends a forced OTP verification email (forceEmail=true);
	// record baseline mail count before testing voucher_expiring dedup.
	if len(flakyMail.sent) != 1 {
		t.Fatalf("seed user.registered: expected 1 OTP email, got %d: %+v", len(flakyMail.sent), flakyMail.sent)
	}
	mailsBefore := len(flakyMail.sent)

	p256, authKey := genClientPushKeys(t)
	if _, err := svc.RegisterPushSubscription(ctx, userID, "https://push.example.test/pg-rv1412-"+uuid.NewString(), p256, authKey, "PGTestBrowser/1.0"); err != nil {
		t.Fatalf("RegisterPushSubscription: %v", err)
	}

	// 1. Two distinct events sharing voucher_expiring:<userID>:<voucherID> -> 1 in-app, 1 email, 1 push.
	vPayload, _ := json.Marshal(map[string]any{
		"user_id":    userID,
		"voucher_id": voucherID,
		"code":       "PGDEDUP1",
	})
	for i := 0; i < 2; i++ {
		if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", Envelope{
			EventID:   "evt-pg-rv1412-vexp-" + uuid.NewString(),
			EventType: "promotion.voucher_expiring",
			Payload:   vPayload,
		}); err != nil {
			t.Fatalf("promotion.voucher_expiring #%d: %v", i+1, err)
		}
	}

	if _, _, total, err := svc.ListNotifications(ctx, userID, store.CategoryPromotion, false, 1, 20); err != nil || total != 1 {
		t.Fatalf("PG dedup: expected 1 promotion in-app notification, got total=%d err=%v", total, err)
	}
	vexpMails := flakyMail.sent[mailsBefore:]
	if len(vexpMails) != 1 || !strings.Contains(vexpMails[0].Subject, "PGDEDUP1") {
		t.Fatalf("PG dedup: expected 1 voucher_expiring email for PGDEDUP1, got %d: %+v", len(vexpMails), vexpMails)
	}
	if len(pusher.sent) != 1 {
		t.Fatalf("PG dedup: expected 1 Web Push, got %d: %+v", len(pusher.sent), pusher.sent)
	}

	// 2. L-18 SMTP retry on a second voucher with DedupKey: intervening duplicate event_id
	// must not send push/email, and retry of winning event_id delivers exactly 1 email + 1 push.
	flakyMail.mu.Lock()
	flakyMail.attempts = 0
	flakyMail.failAttempts = 1
	flakyMail.mu.Unlock()
	mailsBeforeRetry := len(flakyMail.sent)

	retryPayload, _ := json.Marshal(map[string]any{
		"user_id":    userID,
		"voucher_id": retryVoucherID,
		"code":       "PGRETRY2",
	})
	retryEnv := Envelope{
		EventID:   "evt-pg-rv1412-retry-" + uuid.NewString(),
		EventType: "promotion.voucher_expiring",
		Payload:   retryPayload,
	}
	interveningEnv := Envelope{
		EventID:   "evt-pg-rv1412-intervening-" + uuid.NewString(),
		EventType: "promotion.voucher_expiring",
		Payload:   retryPayload,
	}
	if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", retryEnv); err == nil {
		t.Fatalf("PG L-18 retry attempt 1: expected SMTP failure")
	}
	if len(pusher.sent) != 1 || len(flakyMail.sent) != mailsBeforeRetry {
		t.Fatalf("PG L-18 retry attempt 1: expected 0 new pushes/emails, got pushes=%d newMails=%d", len(pusher.sent)-1, len(flakyMail.sent)-mailsBeforeRetry)
	}
	if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", interveningEnv); err != nil {
		t.Fatalf("PG L-18 intervening duplicate event: %v", err)
	}
	if len(pusher.sent) != 1 || len(flakyMail.sent) != mailsBeforeRetry {
		t.Fatalf("PG L-18 intervening duplicate must send 0 pushes/emails, got pushes=%d newMails=%d", len(pusher.sent)-1, len(flakyMail.sent)-mailsBeforeRetry)
	}
	if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", retryEnv); err != nil {
		t.Fatalf("PG L-18 retry attempt 2: %v", err)
	}
	if len(pusher.sent) != 2 || len(flakyMail.sent)-mailsBeforeRetry != 1 {
		t.Fatalf("PG L-18 retry attempt 2: expected push count 2 and 1 retry email, got pushes=%d newMails=%d", len(pusher.sent), len(flakyMail.sent)-mailsBeforeRetry)
	}

	// 3. PromotionInApp=false, PromotionPush=true still deduplicates Web Push across distinct event_ids on PG.
	prefs := store.DefaultPreferences(userID)
	prefs.PromotionInApp = false
	prefs.PromotionPush = true
	prefs.PromotionEmail = false
	if _, err := svc.UpdatePreferences(ctx, prefs); err != nil {
		t.Fatalf("UpdatePreferences: %v", err)
	}
	pushOnlyPayload, _ := json.Marshal(map[string]any{
		"user_id":    userID,
		"voucher_id": "pg-rv1412-pushonly-" + uuid.NewString(),
		"code":       "PGPUSH3",
	})
	for i := 0; i < 2; i++ {
		if _, err := svc.ProcessEvent(ctx, "promotion.voucher_expiring", Envelope{
			EventID:   "evt-pg-rv1412-pushonly-" + uuid.NewString(),
			EventType: "promotion.voucher_expiring",
			Payload:   pushOnlyPayload,
		}); err != nil {
			t.Fatalf("PG push-only voucher_expiring #%d: %v", i+1, err)
		}
	}
	if len(pusher.sent) != 3 {
		t.Fatalf("PG push-only dedup: expected push count 3 (1 new push), got %d", len(pusher.sent))
	}
}
