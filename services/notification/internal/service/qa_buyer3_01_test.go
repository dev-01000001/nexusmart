package service

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"regexp"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/notification/internal/store"
)

var uuidLeakRe = regexp.MustCompile(`[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}`)

func TestQABuyer301_PaymentNotificationsNeverLeakTechnicalIDsOrUUIDs(t *testing.T) {
	repo := newMemRepo()
	mail := &recordingMailer{}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"buyer-05": "b05@nexusmart.local",
		},
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx := context.Background()

	// Seed single-shop order participant and multi-shop checkout group.
	repo.participants["ord-single-1"] = store.OrderParticipant{
		OrderID:          "ord-single-1",
		BuyerID:          "buyer-05",
		ShopID:           "shop-tra",
		OrderCode:        "NM-20261202-65D26E51",
		CheckoutGroupID:  "grp-single-1",
		StorefrontShopID: "shop-tra",
	}
	repo.participants["ord-multi-1"] = store.OrderParticipant{
		OrderID:          "ord-multi-1",
		BuyerID:          "buyer-05",
		ShopID:           "shop-a",
		OrderCode:        "NM-20261202-MULTI01",
		CheckoutGroupID:  "grp-multi-1",
		StorefrontShopID: "shop-a",
	}
	repo.participants["ord-multi-2"] = store.OrderParticipant{
		OrderID:          "ord-multi-2",
		BuyerID:          "buyer-05",
		ShopID:           "shop-b",
		OrderCode:        "NM-20261202-MULTI02",
		CheckoutGroupID:  "grp-multi-1",
		StorefrontShopID: "shop-a",
	}

	// Under L2, normal checkout/COD payment.succeeded and payment.expired emit 0 duplicate buyer alerts.
	suppressedPaymentEvents := []struct {
		name      string
		eventID   string
		eventType string
		payload   map[string]any
	}{
		{
			name:      "COD payment.succeeded suppressed under L2",
			eventID:   "evt-qa01-cod",
			eventType: "payment.succeeded",
			payload: map[string]any{
				"payment_id":     "5ac8378c-16d9-4567-9902-89af6c884e4d",
				"order_id":       "ord-single-1",
				"order_group_id": "grp-single-1",
				"user_id":        "buyer-05",
				"amount_vnd":     206320,
				"method":         "COD",
				"provider_tx_id": "NM65D26E5121:5ac8378c-16d9-4567-9902-89af6c884e4d",
			},
		},
		{
			name:      "Online single-shop payment.succeeded suppressed under L2",
			eventID:   "evt-qa01-online-single",
			eventType: "payment.succeeded",
			payload: map[string]any{
				"payment_id":     "97e5ef7b-0f75-4da8-babf-624723ca3676",
				"order_id":       "grp-single-1",
				"order_group_id": "grp-single-1",
				"user_id":        "buyer-05",
				"amount_vnd":     450000,
				"method":         "ZALOPAY",
				"provider_tx_id": "SEED-ACT-PAY-97e5ef7b-0f75-4da8-babf-624723ca3676",
			},
		},
		{
			name:      "Multi-shop payment.succeeded suppressed under L2",
			eventID:   "evt-qa01-online-multi",
			eventType: "payment.succeeded",
			payload: map[string]any{
				"payment_id":     "e2b2a5c1-1e3d-4436-afb2-f6c1413957f2",
				"order_id":       "grp-multi-1",
				"order_group_id": "grp-multi-1",
				"user_id":        "buyer-05",
				"amount_vnd":     890000,
				"method":         "VIETQR",
				"provider_tx_id": "NMF4652EB35E:e2b2a5c1-1e3d-4436-afb2-f6c1413957f2",
			},
		},
		{
			name:      "Normal checkout payment.expired suppressed under L2",
			eventID:   "evt-qa01-expired",
			eventType: "payment.expired",
			payload: map[string]any{
				"payment_id":     "22222222-3333-4444-8555-666666666666",
				"order_id":       "grp-single-1",
				"order_group_id": "grp-single-1",
				"user_id":        "buyer-05",
			},
		},
	}
	for _, sc := range suppressedPaymentEvents {
		t.Run(sc.name, func(t *testing.T) {
			beforeNotifs := len(repo.notifs)
			beforeMails := len(mail.sent)
			raw, err := json.Marshal(sc.payload)
			if err != nil {
				t.Fatalf("marshal payload: %v", err)
			}
			if dup, err := svc.ProcessEvent(ctx, sc.eventType, Envelope{
				EventID:   sc.eventID,
				EventType: sc.eventType,
				Payload:   raw,
			}); err != nil || dup {
				t.Fatalf("ProcessEvent(%s) failed: dup=%v err=%v", sc.eventType, dup, err)
			}
			if len(repo.notifs) != beforeNotifs || len(mail.sent) != beforeMails {
				t.Fatalf("L2: %s must emit 0 buyer notifications/emails, got notifs=%d mails=%d",
					sc.name, len(repo.notifs)-beforeNotifs, len(mail.sent)-beforeMails)
			}
		})
	}

	cases := []struct {
		name           string
		eventID        string
		eventType      string
		payload        map[string]any
		wantSubstrings []string
		banSubstrings  []string
	}{
		{
			name:      "Address-surcharge payment.succeeded hides composite provider_tx_id and shows amount + Ví ZaloPay",
			eventID:   "evt-qa01-surcharge-paid",
			eventType: "payment.succeeded",
			payload: map[string]any{
				"payment_id":     "97e5ef7b-0f75-4da8-babf-624723ca3676",
				"order_id":       "address-surcharge:97e5ef7b-0f75-4da8-babf-624723ca3676",
				"order_group_id": "address-surcharge:97e5ef7b-0f75-4da8-babf-624723ca3676",
				"user_id":        "buyer-05",
				"amount_vnd":     45000,
				"method":         "ZALOPAY",
				"provider_tx_id": "SEED-ACT-PAY-97e5ef7b-0f75-4da8-babf-624723ca3676",
			},
			wantSubstrings: []string{"45.000₫", "Ví ZaloPay", "phụ phí"},
			banSubstrings:  []string{"SEED-ACT-PAY", "97e5ef7b-0f75-4da8-babf-624723ca3676", "address-surcharge:", "mã giao dịch"},
		},
		{
			name:      "Address-surcharge payment.expired hides UUID payment_id and surcharge prefix",
			eventID:   "evt-qa01-surcharge-expired",
			eventType: "payment.expired",
			payload: map[string]any{
				"payment_id":     "22222222-3333-4444-8555-666666666666",
				"order_id":       "address-surcharge:22222222-3333-4444-8555-666666666666",
				"order_group_id": "address-surcharge:22222222-3333-4444-8555-666666666666",
				"user_id":        "buyer-05",
			},
			wantSubstrings: []string{"hết hạn", "phụ phí"},
			banSubstrings:  []string{"22222222-3333-4444-8555-666666666666", "address-surcharge:"},
		},
		{
			name:      "payment.failed hides UUID payment_id and shows resolved order_code",
			eventID:   "evt-qa01-failed",
			eventType: "payment.failed",
			payload: map[string]any{
				"payment_id":     "11111111-2222-4333-8444-555555555555",
				"order_id":       "grp-single-1",
				"order_group_id": "grp-single-1",
				"user_id":        "buyer-05",
				"reason":         "insufficient_funds",
			},
			wantSubstrings: []string{"NM-20261202-65D26E51", "không thành công"},
			banSubstrings:  []string{"11111111-2222-4333-8444-555555555555"},
		},
		{
			name:      "payment.refunded hides UUID refund_id and shows order_code + amount",
			eventID:   "evt-qa01-refunded",
			eventType: "payment.refunded",
			payload: map[string]any{
				"refund_id":  "33333333-4444-4555-8666-777777777777",
				"payment_id": "44444444-5555-4666-8777-888888888888",
				"order_id":   "ord-single-1",
				"user_id":    "buyer-05",
				"amount_vnd": 150000,
			},
			wantSubstrings: []string{"NM-20261202-65D26E51", "150.000₫"},
			banSubstrings:  []string{"33333333-4444-4555-8666-777777777777", "44444444-5555-4666-8777-888888888888", "mã hoàn tiền"},
		},
		{
			name:      "payment.refund_settled hides UUID refund_id and provider_refund_id",
			eventID:   "evt-qa01-refund-settled",
			eventType: "payment.refund_settled",
			payload: map[string]any{
				"refund_id":          "55555555-6666-4777-8888-999999999999",
				"payment_id":         "66666666-7777-4888-8999-aaaaaaaaaaaa",
				"order_id":           "ord-single-1",
				"user_id":            "buyer-05",
				"amount_vnd":         150000,
				"provider_refund_id": "VNP-REF-9999:55555555-6666-4777-8888-999999999999",
			},
			wantSubstrings: []string{"NM-20261202-65D26E51", "150.000₫"},
			banSubstrings:  []string{"55555555-6666-4777-8888-999999999999", "VNP-REF-9999", "mã hoàn tiền", "Mã giao dịch chuyển khoản"},
		},
		{
			name:      "payment.failed without cached order falls back cleanly without UUID",
			eventID:   "evt-qa01-failed-nocache",
			eventType: "payment.failed",
			payload: map[string]any{
				"payment_id":     "77777777-8888-4999-8aaa-bbbbbbbbbbbb",
				"order_id":       "88888888-9999-4aaa-8bbb-cccccccccccc",
				"order_group_id": "88888888-9999-4aaa-8bbb-cccccccccccc",
				"user_id":        "buyer-05",
			},
			wantSubstrings: []string{"đơn hàng của bạn", "không thành công"},
			banSubstrings:  []string{"77777777-8888-4999-8aaa-bbbbbbbbbbbb", "88888888-9999-4aaa-8bbb-cccccccccccc"},
		},
		{
			name:      "order.delivered with UUID order_id and empty order_code/tracking_code never leaks raw UUID or empty parens",
			eventID:   "evt-qa01-delivered-uuid",
			eventType: "order.delivered",
			payload: map[string]any{
				"order_id": "99999999-aaaa-4bbb-8ccc-dddddddd1234",
				"buyer_id": "buyer-05",
				"shop_id":  "shop-tra",
			},
			wantSubstrings: []string{"#DDDD1234", "đã giao thành công"},
			banSubstrings:  []string{"99999999-aaaa-4bbb-8ccc-dddddddd1234", "(mã vận đơn )"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			beforeNotifs := len(repo.notifs)
			beforeMails := len(mail.sent)

			raw, err := json.Marshal(tc.payload)
			if err != nil {
				t.Fatalf("marshal payload: %v", err)
			}
			dup, err := svc.ProcessEvent(ctx, tc.eventType, Envelope{
				EventID:   tc.eventID,
				EventType: tc.eventType,
				Payload:   raw,
			})
			if err != nil || dup {
				t.Fatalf("ProcessEvent(%s) failed: dup=%v err=%v", tc.eventType, dup, err)
			}
			if len(repo.notifs) != beforeNotifs+1 {
				t.Fatalf("expected 1 new in-app notification, got %d", len(repo.notifs)-beforeNotifs)
			}
			if len(mail.sent) != beforeMails+1 {
				t.Fatalf("expected 1 new email, got %d", len(mail.sent)-beforeMails)
			}

			notif := repo.notifs[len(repo.notifs)-1]
			sentMail := mail.sent[len(mail.sent)-1]
			inAppText := notif.Title + "\n" + notif.Body
			emailText := sentMail.Subject + "\n" + sentMail.Body

			for _, want := range tc.wantSubstrings {
				if !strings.Contains(inAppText, want) {
					t.Errorf("in-app notification missing %q: title=%q body=%q", want, notif.Title, notif.Body)
				}
				if !strings.Contains(emailText, want) {
					t.Errorf("email missing %q: subject=%q body=%q", want, sentMail.Subject, sentMail.Body)
				}
			}
			for _, ban := range tc.banSubstrings {
				if strings.Contains(inAppText, ban) {
					t.Errorf("in-app notification leaked forbidden %q: title=%q body=%q", ban, notif.Title, notif.Body)
				}
				if strings.Contains(emailText, ban) {
					t.Errorf("email leaked forbidden %q: subject=%q body=%q", ban, sentMail.Subject, sentMail.Body)
				}
			}
			if uuidLeakRe.MatchString(inAppText) {
				t.Errorf("in-app notification leaked raw UUID: title=%q body=%q", notif.Title, notif.Body)
			}
			if uuidLeakRe.MatchString(emailText) {
				t.Errorf("email leaked raw UUID: subject=%q body=%q", sentMail.Subject, sentMail.Body)
			}
		})
	}
}
