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

func newRV1412ReturnRefundEnv(t *testing.T, buyerID, sellerID, shopID string) (*NotificationService, *memRepo, *l18FlakyMailer, *l18RecordingPusher) {
	t.Helper()
	repo := newMemRepo()
	repo.contacts[buyerID] = store.UserContact{
		UserID:   buyerID,
		Email:    buyerID + "@example.com",
		FullName: "Nguyen Van A",
	}
	repo.contacts[sellerID] = store.UserContact{
		UserID:   sellerID,
		Email:    sellerID + "@example.com",
		FullName: "Shop Owner",
	}
	repo.shopOwners[shopID] = store.ShopOwner{
		ShopID:      shopID,
		OwnerUserID: sellerID,
		ShopName:    "Cua Hang A",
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
	if _, err := svc.RegisterPushSubscription(context.Background(), buyerID, "https://push.example.test/"+buyerID, p256, authKey, "TestBrowser/1.0"); err != nil {
		t.Fatalf("RegisterPushSubscription(%s): %v", buyerID, err)
	}
	return svc, repo, mailSpy, pusher
}

func TestRV1412_MultiLegReturnRefundSingleSummaryNotification(t *testing.T) {
	ctx := context.Background()

	runMultiLeg := func(t *testing.T, order []string) {
		t.Helper()
		svc, _, mailSpy, pusher := newRV1412ReturnRefundEnv(t, "buyer-t27", "seller-t27", "shop-t27")
		orderID := "ord-rv1412-t27"
		orderCode := "NM-20261214-T27"

		surchargePayload, _ := json.Marshal(map[string]any{
			"refund_id":       "ref-surcharge-1",
			"payment_id":      "pay-surcharge-1",
			"order_id":        "address-surcharge:ch-1",
			"order_code":      orderCode,
			"user_id":         "buyer-t27",
			"amount_vnd":      15000,
			"idempotency_key": "order-return-refund:" + orderID + ":pay-surcharge-1",
			"method":          "BANK_TRANSFER",
		})
		mainPayload, _ := json.Marshal(map[string]any{
			"refund_id":       "ref-main-1",
			"payment_id":      "pay-main-1",
			"order_id":        orderID,
			"order_code":      orderCode,
			"user_id":         "buyer-t27",
			"amount_vnd":      200000,
			"idempotency_key": "order-return-refund:" + orderID,
			"method":          "BANK_TRANSFER",
		})
		retRefundedPayload, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-rv1412-1",
			"order_id":          orderID,
			"order_code":        orderCode,
			"buyer_id":          "buyer-t27",
			"shop_id":           "shop-t27",
			"status":            "REFUNDED",
			"previous_status":   "REFUNDING",
			"refund_amount_vnd": 215000,
			"refund_method":     "BANK_TRANSFER",
		})

		events := map[string]struct {
			subject string
			env     Envelope
		}{
			"surcharge": {
				subject: "payment.refund_settled",
				env: Envelope{
					EventID:   "evt-rv1412-sur-settled",
					EventType: "payment.refund_settled",
					Payload:   surchargePayload,
				},
			},
			"main": {
				subject: "payment.refund_settled",
				env: Envelope{
					EventID:   "evt-rv1412-main-settled",
					EventType: "payment.refund_settled",
					Payload:   mainPayload,
				},
			},
			"refunded": {
				subject: "order.return_updated",
				env: Envelope{
					EventID:   "evt-rv1412-ret-refunded",
					EventType: "order.return_updated",
					Payload:   retRefundedPayload,
				},
			},
		}

		for _, step := range order {
			ev := events[step]
			if _, err := svc.ProcessEvent(ctx, ev.subject, ev.env); err != nil {
				t.Fatalf("step %s (%s): %v", step, ev.subject, err)
			}
		}

		// Buyer must see strictly 1 in-app, 1 email, 1 Web Push with total 215.000₫ (not 15.000₫ or 200.000₫).
		buyerNotifs, _, bTotal, err := svc.ListNotifications(ctx, "buyer-t27", "", false, 1, 20)
		if err != nil {
			t.Fatalf("ListNotifications(buyer): %v", err)
		}
		if bTotal != 1 || len(buyerNotifs) != 1 {
			t.Fatalf("expected 1 buyer in-app notification, got %d: %+v", bTotal, buyerNotifs)
		}
		if !strings.Contains(buyerNotifs[0].Body, "215.000₫") ||
			!strings.Contains(buyerNotifs[0].Body, "tài khoản ngân hàng của bạn") ||
			!strings.Contains(buyerNotifs[0].Body, orderCode) {
			t.Fatalf("unexpected buyer in-app body: %q", buyerNotifs[0].Body)
		}
		if strings.Contains(buyerNotifs[0].Body, " 15.000₫") || strings.Contains(buyerNotifs[0].Body, " 200.000₫") {
			t.Fatalf("buyer in-app body must show combined total 215.000₫, not single leg: %q", buyerNotifs[0].Body)
		}

		var buyerMails, sellerMails []string
		var buyerSubjects []string
		for _, m := range mailSpy.sent {
			switch m.To {
			case "buyer-t27@example.com":
				buyerMails = append(buyerMails, m.Body)
				buyerSubjects = append(buyerSubjects, m.Subject)
			case "seller-t27@example.com":
				sellerMails = append(sellerMails, m.Body)
			}
		}
		if len(buyerMails) != 1 {
			t.Fatalf("expected 1 buyer email, got %d: %+v", len(buyerMails), buyerMails)
		}
		if !strings.Contains(buyerMails[0], "215.000₫") || !strings.Contains(buyerMails[0], "tài khoản ngân hàng của bạn") {
			t.Fatalf("unexpected buyer email body: %q", buyerMails[0])
		}
		if !strings.Contains(buyerSubjects[0], "215.000₫") {
			t.Fatalf("expected buyer email subject to include 215.000₫, got %q", buyerSubjects[0])
		}
		if len(pusher.sent) != 1 {
			t.Fatalf("expected 1 buyer Web Push, got %d: %+v", len(pusher.sent), pusher.sent)
		}
		if !strings.Contains(pusher.sent[0].Body, "215.000₫") {
			t.Fatalf("expected buyer Web Push body to include 215.000₫, got %q", pusher.sent[0].Body)
		}

		// Seller must still receive 1 in-app + 1 email with total 215.000₫ and without buyer pronoun "bạn".
		sellerNotifs, _, sTotal, err := svc.ListNotifications(ctx, "seller-t27", "", false, 1, 20)
		if err != nil {
			t.Fatalf("ListNotifications(seller): %v", err)
		}
		if sTotal != 1 || len(sellerNotifs) != 1 || len(sellerMails) != 1 {
			t.Fatalf("expected 1 seller in-app + 1 seller email, got inApp=%d mails=%d", sTotal, len(sellerMails))
		}
		if !strings.Contains(sellerNotifs[0].Body, "215.000₫") || strings.Contains(sellerNotifs[0].Body, "bạn") {
			t.Fatalf("unexpected seller in-app body: %q", sellerNotifs[0].Body)
		}
	}

	t.Run("surcharge leg 15k settles first then main leg 200k then REFUNDED 215k", func(t *testing.T) {
		runMultiLeg(t, []string{"surcharge", "main", "refunded"})
	})

	t.Run("main leg 200k settles first then surcharge leg 15k then REFUNDED 215k", func(t *testing.T) {
		runMultiLeg(t, []string{"main", "surcharge", "refunded"})
	})

	t.Run("REFUNDED arrives before payment.refund_settled legs (out-of-order NATS)", func(t *testing.T) {
		runMultiLeg(t, []string{"refunded", "surcharge", "main"})
	})

	t.Run("return refund legs with retry suffix :r1 and :r1:<paymentID> emit zero buyer notifications", func(t *testing.T) {
		svc, _, mailSpy, pusher := newRV1412ReturnRefundEnv(t, "buyer-r1", "seller-r1", "shop-r1")
		for i, key := range []string{
			"order-return-refund:ord-r1",
			"order-return-refund:ord-r1:r1",
			"order-return-refund:ord-r1:pay-sur-1",
			"order-return-refund:ord-r1:r1:pay-sur-1",
		} {
			raw, _ := json.Marshal(map[string]any{
				"refund_id":       "ref-r1-" + key,
				"payment_id":      "pay-r1",
				"order_id":        "ord-r1",
				"order_code":      "NM-20261214-R1",
				"user_id":         "buyer-r1",
				"amount_vnd":      50000,
				"idempotency_key": key,
				"method":          "BANK_TRANSFER",
			})
			if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", Envelope{
				EventID:   "evt-r1-leg-" + string(rune('a'+i)),
				EventType: "payment.refund_settled",
				Payload:   raw,
			}); err != nil {
				t.Fatalf("payment.refund_settled(%s): %v", key, err)
			}
		}
		_, _, total, _ := svc.ListNotifications(ctx, "buyer-r1", "", false, 1, 20)
		if total != 0 || len(mailSpy.sent) != 0 || len(pusher.sent) != 0 {
			t.Fatalf("order-return-refund: payment.refund_settled must send 0 alerts, got notifs=%d mails=%d pushes=%d",
				total, len(mailSpy.sent), len(pusher.sent))
		}
	})

	t.Run("REFUNDED with ZALOPAY method, empty method, and explicit 0 VND buyer-borne fee", func(t *testing.T) {
		cases := []struct {
			name         string
			payload      map[string]any
			wantContains []string
			wantAbsent   []string
		}{
			{
				name: "zalopay_method",
				payload: map[string]any{
					"return_request_id": "rr-zp",
					"order_id":          "ord-zp",
					"order_code":        "NM-20261214-ZP",
					"buyer_id":          "buyer-var",
					"shop_id":           "shop-var",
					"status":            "REFUNDED",
					"refund_amount_vnd": 215000,
					"refund_method":     "ZALOPAY",
				},
				wantContains: []string{"215.000₫", "Ví ZaloPay của bạn"},
				wantAbsent:   []string{"tài khoản ngân hàng"},
			},
			{
				name: "empty_method_generic_wording",
				payload: map[string]any{
					"return_request_id": "rr-mixed",
					"order_id":          "ord-mixed",
					"order_code":        "NM-20261214-MIX",
					"buyer_id":          "buyer-var",
					"shop_id":           "shop-var",
					"status":            "REFUNDED",
					"refund_amount_vnd": 215000,
					"refund_method":     "",
				},
				wantContains: []string{"215.000₫", "bạn"},
				wantAbsent:   []string{"ngân hàng", "ZaloPay", "VietQR"},
			},
			{
				name: "zero_vnd_buyer_borne_shipping_fee",
				payload: map[string]any{
					"return_request_id": "rr-zero",
					"order_id":          "ord-zero",
					"order_code":        "NM-20261214-ZERO",
					"buyer_id":          "buyer-var",
					"shop_id":           "shop-var",
					"status":            "REFUNDED",
					"refund_amount_vnd": 0,
				},
				wantContains: []string{"0₫", "phí vận chuyển", "bạn"},
				wantAbsent:   []string{"phí ship", "kiểm tra tài khoản nhận hoàn tiền", "ngân hàng", "ZaloPay"},
			},
		}

		for i, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				svc, _, mailSpy, pusher := newRV1412ReturnRefundEnv(t, "buyer-var", "seller-var", "shop-var")
				raw, _ := json.Marshal(tc.payload)
				if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
					EventID:   "evt-var-" + string(rune('a'+i)),
					EventType: "order.return_updated",
					Payload:   raw,
				}); err != nil {
					t.Fatalf("ProcessEvent: %v", err)
				}
				notifs, _, total, _ := svc.ListNotifications(ctx, "buyer-var", "", false, 1, 20)
				if total != 1 || len(notifs) != 1 {
					t.Fatalf("expected 1 buyer in-app notification, got %d", total)
				}
				if len(pusher.sent) != 1 {
					t.Fatalf("expected 1 buyer Web Push, got %d", len(pusher.sent))
				}
				var buyerMailBody string
				for _, m := range mailSpy.sent {
					if m.To == "buyer-var@example.com" {
						buyerMailBody = m.Body
					}
				}
				if buyerMailBody == "" {
					t.Fatalf("expected buyer email to be sent")
				}
				for _, want := range tc.wantContains {
					if !strings.Contains(notifs[0].Body, want) {
						t.Errorf("in-app body missing %q: %q", want, notifs[0].Body)
					}
					if !strings.Contains(buyerMailBody, want) {
						t.Errorf("email body missing %q: %q", want, buyerMailBody)
					}
				}
				for _, bad := range tc.wantAbsent {
					if strings.Contains(notifs[0].Body, bad) {
						t.Errorf("in-app body must not contain %q: %q", bad, notifs[0].Body)
					}
					if strings.Contains(buyerMailBody, bad) {
						t.Errorf("email body must not contain %q: %q", bad, buyerMailBody)
					}
				}
			})
		}
	})

	t.Run("duplicate REFUNDED event IDs stay deduplicated across in-app, email, and push", func(t *testing.T) {
		svc, _, mailSpy, pusher := newRV1412ReturnRefundEnv(t, "buyer-dup", "seller-dup", "shop-dup")
		raw, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-dup-1",
			"order_id":          "ord-dup-1",
			"order_code":        "NM-20261214-DUP",
			"buyer_id":          "buyer-dup",
			"shop_id":           "shop-dup",
			"status":            "REFUNDED",
			"refund_amount_vnd": 215000,
			"refund_method":     "BANK_TRANSFER",
		})
		for _, evID := range []string{"evt-dup-ret-1", "evt-dup-ret-2"} {
			if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
				EventID:   evID,
				EventType: "order.return_updated",
				Payload:   raw,
			}); err != nil {
				t.Fatalf("ProcessEvent(%s): %v", evID, err)
			}
		}
		_, _, bTotal, _ := svc.ListNotifications(ctx, "buyer-dup", "", false, 1, 20)
		buyerMails := 0
		for _, m := range mailSpy.sent {
			if m.To == "buyer-dup@example.com" {
				buyerMails++
			}
		}
		if bTotal != 1 || buyerMails != 1 || len(pusher.sent) != 1 {
			t.Fatalf("expected 1 buyer in-app, 1 buyer email, 1 buyer push; got inApp=%d mails=%d pushes=%d",
				bTotal, buyerMails, len(pusher.sent))
		}
	})

	t.Run("cancel and manual refunds keep existing payment.refund_settled buyer alerts", func(t *testing.T) {
		svc, repo, mailSpy, pusher := newRV1412ReturnRefundEnv(t, "buyer-nonret", "seller-nonret", "shop-nonret")
		repo.participants["ord-nonret"] = store.OrderParticipant{
			OrderID:   "ord-nonret",
			BuyerID:   "buyer-nonret",
			ShopID:    "shop-nonret",
			OrderCode: "NM-20261214-NRT",
		}
		for _, tc := range []struct {
			eventID string
			idemKey string
			amount  int64
			method  string
		}{
			{"evt-nonret-cancel", "order-cancel-refund:ord-nonret", 120000, "BANK_TRANSFER"},
			{"evt-nonret-manual", "manual-refund:ord-nonret:1", 45000, "ZALOPAY"},
		} {
			raw, _ := json.Marshal(map[string]any{
				"refund_id":       "ref-" + tc.eventID,
				"payment_id":      "pay-nonret",
				"order_id":        "ord-nonret",
				"user_id":         "buyer-nonret",
				"amount_vnd":      tc.amount,
				"idempotency_key": tc.idemKey,
				"method":          tc.method,
			})
			if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", Envelope{
				EventID:   tc.eventID,
				EventType: "payment.refund_settled",
				Payload:   raw,
			}); err != nil {
				t.Fatalf("payment.refund_settled(%s): %v", tc.eventID, err)
			}
		}
		_, _, total, _ := svc.ListNotifications(ctx, "buyer-nonret", "", false, 1, 20)
		if total != 2 || len(mailSpy.sent) != 2 || len(pusher.sent) != 2 {
			t.Fatalf("cancel + manual refunds must each deliver in-app+email+push, got inApp=%d mails=%d pushes=%d",
				total, len(mailSpy.sent), len(pusher.sent))
		}
	})
}

func TestRV1412_PG_MultiLegReturnRefundSingleSummaryNotification(t *testing.T) {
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
	buyerID := "pg-rv1412-ret-buyer-" + uuid.NewString()
	sellerID := "pg-rv1412-ret-seller-" + uuid.NewString()
	shopID := "pg-rv1412-ret-shop-" + uuid.NewString()
	orderID := "pg-rv1412-ret-ord-" + uuid.NewString()
	orderCode := "NM-PG-T27-01"

	mailSpy := &l18FlakyMailer{}
	pusher := &l18RecordingPusher{}
	resolver := &stubUserResolver{
		emails: map[string]string{
			buyerID:  buyerID + "@example.com",
			sellerID: sellerID + "@example.com",
		},
		shopOwners: map[string]string{shopID: sellerID},
		shopNames:  map[string]string{shopID: "Cua Hang PG"},
	}
	svc := NewNotificationService(
		pgStore,
		mailSpy,
		resolver,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithPushSender(pusher),
	)

	p256, authKey := genClientPushKeys(t)
	if _, err := svc.RegisterPushSubscription(ctx, buyerID, "https://push.example.test/pg-ret-"+uuid.NewString(), p256, authKey, "PGTestBrowser/1.0"); err != nil {
		t.Fatalf("RegisterPushSubscription: %v", err)
	}

	// 1. Surcharge leg 15.000₫ settles first, then main leg 200.000₫ -> 0 buyer notifications.
	surRaw, _ := json.Marshal(map[string]any{
		"refund_id":       "pg-ref-sur-" + uuid.NewString(),
		"payment_id":      "pg-pay-sur",
		"order_id":        "address-surcharge:pg-ch-1",
		"order_code":      orderCode,
		"user_id":         buyerID,
		"amount_vnd":      15000,
		"idempotency_key": "order-return-refund:" + orderID + ":pg-pay-sur",
		"method":          "BANK_TRANSFER",
	})
	mainRaw, _ := json.Marshal(map[string]any{
		"refund_id":       "pg-ref-main-" + uuid.NewString(),
		"payment_id":      "pg-pay-main",
		"order_id":        orderID,
		"order_code":      orderCode,
		"user_id":         buyerID,
		"amount_vnd":      200000,
		"idempotency_key": "order-return-refund:" + orderID,
		"method":          "BANK_TRANSFER",
	})
	for i, raw := range [][]byte{surRaw, mainRaw} {
		if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", Envelope{
			EventID:   "evt-pg-ret-leg-" + string(rune('a'+i)) + "-" + uuid.NewString(),
			EventType: "payment.refund_settled",
			Payload:   raw,
		}); err != nil {
			t.Fatalf("payment.refund_settled leg %d: %v", i+1, err)
		}
	}

	// 2. order.return_updated(REFUNDED) with combined 215.000₫ (plus a duplicate distinct event_id).
	retRaw, _ := json.Marshal(map[string]any{
		"return_request_id": "pg-rr-" + uuid.NewString(),
		"order_id":          orderID,
		"order_code":        orderCode,
		"buyer_id":          buyerID,
		"shop_id":           shopID,
		"status":            "REFUNDED",
		"previous_status":   "REFUNDING",
		"refund_amount_vnd": 215000,
		"refund_method":     "BANK_TRANSFER",
	})
	for i := 0; i < 2; i++ {
		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-pg-ret-done-" + string(rune('a'+i)) + "-" + uuid.NewString(),
			EventType: "order.return_updated",
			Payload:   retRaw,
		}); err != nil {
			t.Fatalf("order.return_updated(REFUNDED) #%d: %v", i+1, err)
		}
	}

	buyerNotifs, _, bTotal, err := svc.ListNotifications(ctx, buyerID, store.CategoryOrder, false, 1, 20)
	if err != nil {
		t.Fatalf("ListNotifications(buyer): %v", err)
	}
	if bTotal != 1 || len(buyerNotifs) != 1 {
		t.Fatalf("PG: expected 1 buyer in-app notification, got %d: %+v", bTotal, buyerNotifs)
	}
	if !strings.Contains(buyerNotifs[0].Body, "215.000₫") || !strings.Contains(buyerNotifs[0].Body, "tài khoản ngân hàng của bạn") {
		t.Fatalf("PG: unexpected buyer in-app body: %q", buyerNotifs[0].Body)
	}
	buyerMails := 0
	for _, m := range mailSpy.sent {
		if m.To == buyerID+"@example.com" {
			buyerMails++
		}
	}
	if buyerMails != 1 || len(pusher.sent) != 1 {
		t.Fatalf("PG: expected 1 buyer email + 1 buyer push, got mails=%d pushes=%d", buyerMails, len(pusher.sent))
	}
}
