package service

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/notification/internal/store"
)

func newQAOrder4NotifTestEnv() (*NotificationService, *memRepo, *recordingMailer) {
	repo := newMemRepo()
	mail := &recordingMailer{}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"buyer-1":  "buyer1@nexusmart.local",
			"seller-1": "seller1@nexusmart.local",
		},
		shopOwners: map[string]string{
			"shop-1": "seller-1",
		},
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)))
	repo.participants["ord-1"] = store.OrderParticipant{
		OrderID:          "ord-1",
		BuyerID:          "buyer-1",
		ShopID:           "shop-1",
		OrderCode:        "NM-20261202-EA6F8376",
		StorefrontShopID: "shop-1",
	}
	return svc, repo, mail
}

func TestQAOrder4_06_PendingRefundSuppressedAndSettledNotifiesOnce(t *testing.T) {
	svc, repo, mail := newQAOrder4NotifTestEnv()
	ctx := context.Background()

	// 1. payment.refunded with status="pending" (and "manual_review") must NOT notify "Đã hoàn tiền".
	for _, st := range []string{"pending", "manual_review"} {
		beforeN, beforeM := len(repo.notifs), len(mail.sent)
		raw, _ := json.Marshal(map[string]any{
			"refund_id":  "1be3dc87-0000-0000-0000-000000000001",
			"payment_id": "pay-1",
			"order_id":   "ord-1",
			"user_id":    "buyer-1",
			"amount_vnd": 489000,
			"reason":     "Order return refund",
			"status":     st,
		})
		if _, err := svc.ProcessEvent(ctx, "payment.refunded", Envelope{
			EventID:   "evt-qa4-06-ref-" + st,
			EventType: "payment.refunded",
			Payload:   raw,
		}); err != nil {
			t.Fatalf("ProcessEvent(payment.refunded %s): %v", st, err)
		}
		if len(repo.notifs) != beforeN || len(mail.sent) != beforeM {
			t.Fatalf("payment.refunded(status=%s) must send 0 notifications/emails, got notifs=%d mails=%d",
				st, len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
		}
	}

	// 2. payment.refund_settled (VietQR bank transfer) notifies buyer ONCE (idempotent on duplicate event_id).
	beforeN, beforeM := len(repo.notifs), len(mail.sent)
	settledRaw, _ := json.Marshal(map[string]any{
		"refund_id":  "1be3dc87-0000-0000-0000-000000000001",
		"payment_id": "pay-1",
		"order_id":   "ord-1",
		"user_id":    "buyer-1",
		"amount_vnd": 489000,
		"method":     "VIETQR",
	})
	settledEnv := Envelope{
		EventID:   "evt-qa4-06-settled-vq",
		EventType: "payment.refund_settled",
		Payload:   settledRaw,
	}
	if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", settledEnv); err != nil {
		t.Fatalf("ProcessEvent(payment.refund_settled VIETQR): %v", err)
	}
	if len(repo.notifs)-beforeN != 1 || len(mail.sent)-beforeM != 1 {
		t.Fatalf("expected 1 in-app + 1 email on VietQR refund_settled, got notifs=%d mails=%d",
			len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
	}
	if !strings.Contains(repo.notifs[beforeN].Body, "489.000") || !strings.Contains(repo.notifs[beforeN].Body, "NM-20261202-EA6F8376") {
		t.Errorf("unexpected VietQR settled body: %q", repo.notifs[beforeN].Body)
	}
	if dup, err := svc.ProcessEvent(ctx, "payment.refund_settled", settledEnv); err != nil || !dup {
		t.Fatalf("duplicate payment.refund_settled: dup=%v err=%v", dup, err)
	}
	if len(repo.notifs)-beforeN != 1 || len(mail.sent)-beforeM != 1 {
		t.Fatalf("duplicate payment.refund_settled caused extra delivery")
	}

	// 3. payment.refund_settled (ZaloPay) uses ZaloPay wallet wording (not bank transfer).
	beforeN, beforeM = len(repo.notifs), len(mail.sent)
	zpRaw, _ := json.Marshal(map[string]any{
		"refund_id":  "256dea71-0000-0000-0000-000000000002",
		"payment_id": "pay-zp",
		"order_id":   "ord-1",
		"user_id":    "buyer-1",
		"amount_vnd": 291000,
		"method":     "ZALOPAY",
	})
	if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", Envelope{
		EventID:   "evt-qa4-06-settled-zp",
		EventType: "payment.refund_settled",
		Payload:   zpRaw,
	}); err != nil {
		t.Fatalf("ProcessEvent(payment.refund_settled ZALOPAY): %v", err)
	}
	if len(repo.notifs)-beforeN != 1 || len(mail.sent)-beforeM != 1 {
		t.Fatalf("expected 1 in-app + 1 email on ZaloPay refund_settled, got notifs=%d mails=%d",
			len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
	}
	if !strings.Contains(repo.notifs[beforeN].Body, "ví ZaloPay") || strings.Contains(repo.notifs[beforeN].Body, "chuyển khoản") {
		t.Errorf("ZaloPay settled body should mention ví ZaloPay, got %q", repo.notifs[beforeN].Body)
	}
}

func TestQAOrder4_07_RefundOnlySuppressesWarehouseReturnWording(t *testing.T) {
	svc, repo, mail := newQAOrder4NotifTestEnv()
	ctx := context.Background()

	// 1. order.returned with refund_only=true sends NO "đã hoàn về kho" notification/email.
	beforeN, beforeM := len(repo.notifs), len(mail.sent)
	rawRetOnly, _ := json.Marshal(map[string]any{
		"order_id":    "ord-1",
		"order_code":  "NM-20261202-EA6F8376",
		"buyer_id":    "buyer-1",
		"shop_id":     "shop-1",
		"reason":      "Admin approved refund without return shipment",
		"refund_only": true,
	})
	if _, err := svc.ProcessEvent(ctx, "order.returned", Envelope{
		EventID:   "evt-qa4-07-ret-only",
		EventType: "order.returned",
		Payload:   rawRetOnly,
	}); err != nil {
		t.Fatalf("ProcessEvent(order.returned refund_only): %v", err)
	}
	if len(repo.notifs) != beforeN || len(mail.sent) != beforeM {
		t.Fatalf("order.returned(refund_only=true) must NOT send 'đã hoàn về kho' alerts, got notifs=%d mails=%d",
			len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
	}

	// 2. Physical order.returned (refund_only=false) STILL sends "đã hoàn về kho".
	rawPhys, _ := json.Marshal(map[string]any{
		"order_id":    "ord-1",
		"order_code":  "NM-20261202-EA6F8376",
		"buyer_id":    "buyer-1",
		"shop_id":     "shop-1",
		"reason":      "Shipment update: returned",
		"refund_only": false,
	})
	if _, err := svc.ProcessEvent(ctx, "order.returned", Envelope{
		EventID:   "evt-qa4-07-ret-phys",
		EventType: "order.returned",
		Payload:   rawPhys,
	}); err != nil {
		t.Fatalf("ProcessEvent(order.returned physical): %v", err)
	}
	if len(repo.notifs)-beforeN != 1 || !strings.Contains(repo.notifs[beforeN].Title, "hoàn về kho") {
		t.Fatalf("physical order.returned must still send 'hoàn về kho', got %+v", repo.notifs[beforeN:])
	}

	// 3. order.return_updated(REFUNDING & REFUNDED) with refund_only=true uses "hoàn tiền không cần trả hàng".
	for _, st := range []string{"REFUNDING", "REFUNDED"} {
		bn, bm := len(repo.notifs), len(mail.sent)
		rawUpd, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-qa4-07",
			"order_id":          "ord-1",
			"order_code":        "NM-20261202-EA6F8376",
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            st,
			"reason":            "Admin approved refund without return shipment",
			"refund_only":       true,
		})
		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-qa4-07-upd-" + st,
			EventType: "order.return_updated",
			Payload:   rawUpd,
		}); err != nil {
			t.Fatalf("ProcessEvent(order.return_updated %s): %v", st, err)
		}
		for _, n := range repo.notifs[bn:] {
			if !strings.Contains(n.Body, "hoàn tiền không cần trả hàng") {
				t.Errorf("%s in-app body missing 'hoàn tiền không cần trả hàng': %q", st, n.Body)
			}
			if strings.Contains(n.Title, "hoàn về kho") || strings.Contains(n.Body, "hoàn về kho") || strings.Contains(n.Body, "nhận lại") {
				t.Errorf("%s in-app leaked physical return wording: title=%q body=%q", st, n.Title, n.Body)
			}
		}
		for _, m := range mail.sent[bm:] {
			if strings.Contains(m.Subject, "hoàn về kho") || strings.Contains(m.Body, "hoàn về kho") {
				t.Errorf("%s email leaked warehouse wording: subj=%q body=%q", st, m.Subject, m.Body)
			}
		}
	}
}

func TestQAOrder4_01_CancelledPaymentFailedSuppressedRealFailureNotifies(t *testing.T) {
	svc, repo, mail := newQAOrder4NotifTestEnv()
	ctx := context.Background()

	// 1. Voluntary cancellation (cancelled=true) sends ZERO "Thanh toán thất bại" alerts.
	beforeN, beforeM := len(repo.notifs), len(mail.sent)
	cancelRaw, _ := json.Marshal(map[string]any{
		"payment_id": "pay-cancel-1",
		"order_id":   "ord-1",
		"user_id":    "buyer-1",
		"reason":     "Đổi địa chỉ nhận hàng",
		"cancelled":  true,
	})
	if _, err := svc.ProcessEvent(ctx, "payment.failed", Envelope{
		EventID:   "evt-qa4-01-cancel",
		EventType: "payment.failed",
		Payload:   cancelRaw,
	}); err != nil {
		t.Fatalf("ProcessEvent(payment.failed cancelled=true): %v", err)
	}
	if len(repo.notifs) != beforeN || len(mail.sent) != beforeM {
		t.Fatalf("payment.failed(cancelled=true) must NOT send 'Thanh toán thất bại', got notifs=%d mails=%d",
			len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
	}

	// 2. Real bank/gateway failure (cancelled omitted/false) STILL sends "Thanh toán thất bại".
	failRaw, _ := json.Marshal(map[string]any{
		"payment_id": "pay-fail-1",
		"order_id":   "ord-1",
		"user_id":    "buyer-1",
		"reason":     "insufficient_funds",
	})
	if _, err := svc.ProcessEvent(ctx, "payment.failed", Envelope{
		EventID:   "evt-qa4-01-real-fail",
		EventType: "payment.failed",
		Payload:   failRaw,
	}); err != nil {
		t.Fatalf("ProcessEvent(payment.failed real failure): %v", err)
	}
	if len(repo.notifs)-beforeN != 1 || len(mail.sent)-beforeM != 1 {
		t.Fatalf("real payment.failed must still deliver in-app + email, got notifs=%d mails=%d",
			len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
	}
	if repo.notifs[beforeN].Title != "Thanh toán thất bại" {
		t.Errorf("title = %q, want 'Thanh toán thất bại'", repo.notifs[beforeN].Title)
	}
}

func TestQAOrder4_05_StorefrontOrderCompletedNeverPromisesCoins(t *testing.T) {
	svc, repo, mail := newQAOrder4NotifTestEnv()
	ctx := context.Background()

	// 1. STOREFRONT order (both coins_reward=0 and defense-in-depth coins_reward>0) never mentions Xu.
	for _, coins := range []int64{0, 6255} {
		beforeN, beforeM := len(repo.notifs), len(mail.sent)
		raw, _ := json.Marshal(map[string]any{
			"order_id":           "ord-1",
			"order_code":         "NM-20261202-AFC06DDC",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"coins_reward":       coins,
		})
		if _, err := svc.ProcessEvent(ctx, "order.completed", Envelope{
			EventID:   "evt-qa4-05-sf-" + string(rune('a'+coins%26)),
			EventType: "order.completed",
			Payload:   raw,
		}); err != nil {
			t.Fatalf("ProcessEvent(STOREFRONT coins=%d): %v", coins, err)
		}
		for _, text := range []string{repo.notifs[beforeN].Body, mail.sent[beforeM].Body} {
			if strings.Contains(text, "Xu") {
				t.Errorf("STOREFRONT order.completed (coins=%d) must not mention Xu: %q", coins, text)
			}
			if !strings.Contains(text, "Đơn hàng NM-20261202-AFC06DDC đã hoàn tất.") {
				t.Errorf("unexpected completion text: %q", text)
			}
		}
	}

	// 2. MARKETPLACE order (storefront_shop_id="") still rewards and mentions Xu.
	beforeN, beforeM := len(repo.notifs), len(mail.sent)
	mpRaw, _ := json.Marshal(map[string]any{
		"order_id":     "ord-mp-1",
		"order_code":   "NM-20261202-MP01",
		"buyer_id":     "buyer-1",
		"shop_id":      "shop-1",
		"coins_reward": 2650,
	})
	if _, err := svc.ProcessEvent(ctx, "order.completed", Envelope{
		EventID:   "evt-qa4-05-mp",
		EventType: "order.completed",
		Payload:   mpRaw,
	}); err != nil {
		t.Fatalf("ProcessEvent(MARKETPLACE): %v", err)
	}
	for _, text := range []string{repo.notifs[beforeN].Body, mail.sent[beforeM].Body} {
		if !strings.Contains(text, "2.650 Xu thưởng") {
			t.Errorf("MARKETPLACE order.completed must still mention reward coins, got %q", text)
		}
	}
}
