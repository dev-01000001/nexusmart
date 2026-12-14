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
	if !strings.Contains(repo.notifs[beforeN].Body, "Ví ZaloPay") || strings.Contains(repo.notifs[beforeN].Body, "chuyển khoản") {
		t.Errorf("ZaloPay settled body should mention Ví ZaloPay, got %q", repo.notifs[beforeN].Body)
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
	if len(repo.notifs)-beforeN != 1 || !strings.Contains(repo.notifs[beforeN].Title, "đã được hoàn trả về cửa hàng") || strings.Contains(repo.notifs[beforeN].Title+repo.notifs[beforeN].Body, "hoàn về kho") {
		t.Fatalf("physical order.returned must say 'đã được hoàn trả về cửa hàng' without warehouse jargon, got %+v", repo.notifs[beforeN:])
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
		if !strings.Contains(text, "2.650 xu thưởng") {
			t.Errorf("MARKETPLACE order.completed must still mention reward coins, got %q", text)
		}
	}
}

func TestQAOrder4_13_ShipmentNotificationsSingleWithOrderCodeAndNoRedundantDesc(t *testing.T) {
	ctx := context.Background()

	t.Run("initial delivering + order.shipped sends 1 buyer notif and 1 email with NM order code", func(t *testing.T) {
		for _, shipFirst := range []bool{true, false} {
			svc, repo, mail := newQAOrder4NotifTestEnv()
			orderCode := "NM-20261202-AFC06DDC"
			repo.participants["ord-deliv-1"] = store.OrderParticipant{
				OrderID:          "ord-deliv-1",
				BuyerID:          "buyer-1",
				ShopID:           "shop-1",
				OrderCode:        orderCode,
				StorefrontShopID: "shop-1",
			}

			shipUpdRaw, _ := json.Marshal(map[string]any{
				"shipment_id":   "sh-1",
				"order_id":      "ord-deliv-1",
				"shop_id":       "shop-1",
				"carrier_code":  "mock_express",
				"tracking_code": "MOCK-26DB4BF0CDF4",
				"status":        "delivering",
				"direction":     "FORWARD",
				"description":   "Đang vận chuyển",
			})
			ordShippedRaw, _ := json.Marshal(map[string]any{
				"order_id":           "ord-deliv-1",
				"order_code":         orderCode,
				"buyer_id":           "buyer-1",
				"shop_id":            "shop-1",
				"storefront_shop_id": "shop-1",
				"carrier_code":       "mock_express",
				"tracking_code":      "MOCK-26DB4BF0CDF4",
			})

			events := []struct {
				id, subj string
				raw      []byte
			}{
				{"evt-sh-delivering", "shipment.updated", shipUpdRaw},
				{"evt-ord-shipped", "order.shipped", ordShippedRaw},
			}
			if !shipFirst {
				events[0], events[1] = events[1], events[0]
			}
			for _, ev := range events {
				if _, err := svc.ProcessEvent(ctx, ev.subj, Envelope{
					EventID:   ev.id,
					EventType: ev.subj,
					Payload:   ev.raw,
				}); err != nil {
					t.Fatalf("shipFirst=%v ProcessEvent(%s): %v", shipFirst, ev.subj, err)
				}
			}

			buyerNotifs, _, total, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
			if total != 1 || len(buyerNotifs) != 1 {
				t.Fatalf("shipFirst=%v expected 1 buyer in-app notification on delivering, got %d: %+v", shipFirst, total, buyerNotifs)
			}
			if len(mail.sent) != 1 {
				t.Fatalf("shipFirst=%v expected 1 buyer email on delivering, got %d: %+v", shipFirst, len(mail.sent), mail.sent)
			}
			for _, text := range []string{
				buyerNotifs[0].Title,
				buyerNotifs[0].Body,
				mail.sent[0].Subject,
				mail.sent[0].Body,
			} {
				if !strings.Contains(text, orderCode) {
					t.Errorf("shipFirst=%v missing order code %s in %q", shipFirst, orderCode, text)
				}
			}
		}
	})

	t.Run("delivered + order.delivered sends 1 buyer notif and 1 email with NM code and no repeated sentence", func(t *testing.T) {
		for _, shipFirst := range []bool{true, false} {
			svc, repo, mail := newQAOrder4NotifTestEnv()
			orderCode := "NM-20261202-3149847A"
			repo.participants["ord-done-1"] = store.OrderParticipant{
				OrderID:          "ord-done-1",
				BuyerID:          "buyer-1",
				ShopID:           "shop-1",
				OrderCode:        orderCode,
				StorefrontShopID: "shop-1",
			}

			shipDelivRaw, _ := json.Marshal(map[string]any{
				"shipment_id":   "sh-done-1",
				"order_id":      "ord-done-1",
				"shop_id":       "shop-1",
				"carrier_code":  "mock_express",
				"tracking_code": "MOCK-F85417E88B13",
				"status":        "delivered",
				"direction":     "FORWARD",
				"description":   "Giao hàng thành công",
			})
			ordDelivRaw, _ := json.Marshal(map[string]any{
				"order_id":           "ord-done-1",
				"order_code":         orderCode,
				"buyer_id":           "buyer-1",
				"shop_id":            "shop-1",
				"storefront_shop_id": "shop-1",
				"tracking_code":      "MOCK-F85417E88B13",
			})

			events := []struct {
				id, subj string
				raw      []byte
			}{
				{"evt-sh-delivered", "shipment.updated", shipDelivRaw},
				{"evt-ord-delivered", "order.delivered", ordDelivRaw},
			}
			if !shipFirst {
				events[0], events[1] = events[1], events[0]
			}
			for _, ev := range events {
				if _, err := svc.ProcessEvent(ctx, ev.subj, Envelope{
					EventID:   ev.id,
					EventType: ev.subj,
					Payload:   ev.raw,
				}); err != nil {
					t.Fatalf("shipFirst=%v ProcessEvent(%s): %v", shipFirst, ev.subj, err)
				}
			}

			buyerNotifs, _, total, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
			if total != 1 || len(buyerNotifs) != 1 {
				t.Fatalf("shipFirst=%v expected 1 buyer in-app notification on delivered, got %d: %+v", shipFirst, total, buyerNotifs)
			}
			if len(mail.sent) != 1 {
				t.Fatalf("shipFirst=%v expected 1 buyer email on delivered, got %d: %+v", shipFirst, len(mail.sent), mail.sent)
			}
			for _, text := range []string{
				buyerNotifs[0].Title,
				buyerNotifs[0].Body,
				mail.sent[0].Subject,
				mail.sent[0].Body,
			} {
				if !strings.Contains(text, orderCode) {
					t.Errorf("shipFirst=%v delivered message missing order code %s: %q", shipFirst, orderCode, text)
				}
				if strings.Contains(text, "Giao thành công. Giao hàng thành công") || strings.Contains(text, "Giao thành công. Giao thành công") {
					t.Errorf("shipFirst=%v delivered message repeated status sentence: %q", shipFirst, text)
				}
			}
		}
	})

	t.Run("forward returned suppresses buyer duplicate while preserving seller alert", func(t *testing.T) {
		svc, _, mail := newQAOrder4NotifTestEnv()
		orderCode := "NM-20261202-EA6F8376"

		shipRetRaw, _ := json.Marshal(map[string]any{
			"shipment_id":   "sh-ret-fwd",
			"order_id":      "ord-1",
			"shop_id":       "shop-1",
			"carrier_code":  "ghn",
			"tracking_code": "GHN-RET-FWD",
			"status":        "returned",
			"direction":     "FORWARD",
			"description":   "Đã hoàn về kho",
		})
		ordRetRaw, _ := json.Marshal(map[string]any{
			"order_id":    "ord-1",
			"order_code":  orderCode,
			"buyer_id":    "buyer-1",
			"shop_id":     "shop-1",
			"reason":      "Shipment update: returned",
			"refund_only": false,
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID: "evt-sh-fwd-ret", EventType: "shipment.updated", Payload: shipRetRaw,
		}); err != nil {
			t.Fatalf("shipment.updated returned: %v", err)
		}
		if _, err := svc.ProcessEvent(ctx, "order.returned", Envelope{
			EventID: "evt-ord-fwd-ret", EventType: "order.returned", Payload: ordRetRaw,
		}); err != nil {
			t.Fatalf("order.returned: %v", err)
		}

		buyerNotifs, _, bTotal, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
		if bTotal != 1 || len(buyerNotifs) != 1 {
			t.Fatalf("expected 1 buyer notification on forward returned, got %d: %+v", bTotal, buyerNotifs)
		}
		sellerNotifs, _, sTotal, _ := svc.ListNotifications(ctx, "seller-1", store.CategoryOrder, false, 1, 20)
		if sTotal != 1 || len(sellerNotifs) != 1 {
			t.Fatalf("expected 1 seller notification on forward returned, got %d: %+v", sTotal, sellerNotifs)
		}
		if !strings.Contains(sellerNotifs[0].Body, orderCode) {
			t.Errorf("seller returned body missing order code %s: %q", orderCode, sellerNotifs[0].Body)
		}
		if strings.Contains(sellerNotifs[0].Body, "của bạn. Đã hoàn về kho") {
			t.Errorf("seller returned body kept redundant description: %q", sellerNotifs[0].Body)
		}
		if len(mail.sent) != 2 {
			t.Fatalf("expected 2 emails (1 buyer from order.returned + 1 seller from shipment.updated), got %d: %+v", len(mail.sent), mail.sent)
		}
	})

	t.Run("shipping-only forward milestones keep NM code and drop only redundant description", func(t *testing.T) {
		svc, repo, mail := newQAOrder4NotifTestEnv()
		orderCode := "NM-20261202-EA6F8376"

		// 1. picking with redundant description -> 1 buyer in-app with NM code, 0 email, no duplicate phrase.
		pickRaw, _ := json.Marshal(map[string]any{
			"shipment_id":   "sh-pick",
			"order_id":      "ord-1",
			"shop_id":       "shop-1",
			"carrier_code":  "mock_express",
			"tracking_code": "MOCK-PICK-1",
			"status":        "picking",
			"direction":     "FORWARD",
			"description":   "Đang lấy hàng",
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID: "evt-sh-pick", EventType: "shipment.updated", Payload: pickRaw,
		}); err != nil {
			t.Fatalf("picking: %v", err)
		}
		if len(mail.sent) != 0 {
			t.Fatalf("picking must send 0 emails, got %d", len(mail.sent))
		}
		pickN := repo.notifs[len(repo.notifs)-1]
		if !strings.Contains(pickN.Title, orderCode) || !strings.Contains(pickN.Body, orderCode) {
			t.Errorf("picking missing order code %s: title=%q body=%q", orderCode, pickN.Title, pickN.Body)
		}
		if strings.Contains(pickN.Body, "Đang lấy hàng. Đang lấy hàng") {
			t.Errorf("picking repeated status description: %q", pickN.Body)
		}

		// 2. failed with redundant description -> drops redundant phrase, keeps NM code in buyer + seller notifs & emails.
		beforeM := len(mail.sent)
		beforeN := len(repo.notifs)
		failRedundantRaw, _ := json.Marshal(map[string]any{
			"shipment_id":   "sh-fail-1",
			"order_id":      "ord-1",
			"shop_id":       "shop-1",
			"carrier_code":  "ghn",
			"tracking_code": "GHN-FAIL-1",
			"status":        "failed",
			"direction":     "FORWARD",
			"description":   "Giao hàng không thành công",
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID: "evt-sh-fail-redundant", EventType: "shipment.updated", Payload: failRedundantRaw,
		}); err != nil {
			t.Fatalf("failed redundant: %v", err)
		}
		if len(repo.notifs)-beforeN != 2 || len(mail.sent)-beforeM != 2 {
			t.Fatalf("failed must send 2 notifs + 2 emails (buyer+seller), got notifs=%d mails=%d",
				len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
		}
		for _, n := range repo.notifs[beforeN:] {
			if !strings.Contains(n.Title, orderCode) || !strings.Contains(n.Body, orderCode) {
				t.Errorf("failed notif missing order code %s: title=%q body=%q", orderCode, n.Title, n.Body)
			}
			if strings.Count(strings.ToLower(n.Body), "không thành công") != 1 {
				t.Errorf("failed notif repeated failure status: %q", n.Body)
			}
		}
		for _, m := range mail.sent[beforeM:] {
			if !strings.Contains(m.Subject, orderCode) || !strings.Contains(m.Body, orderCode) {
				t.Errorf("failed email missing order code %s: subj=%q body=%q", orderCode, m.Subject, m.Body)
			}
		}

		// 3. failed with meaningful carrier detail -> preserves detail + NM code.
		beforeN = len(repo.notifs)
		failDetailRaw, _ := json.Marshal(map[string]any{
			"shipment_id":   "sh-fail-2",
			"order_id":      "ord-1",
			"shop_id":       "shop-1",
			"carrier_code":  "ghn",
			"tracking_code": "GHN-FAIL-1",
			"status":        "failed",
			"direction":     "FORWARD",
			"description":   "Khách không nghe máy",
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID: "evt-sh-fail-detail", EventType: "shipment.updated", Payload: failDetailRaw,
		}); err != nil {
			t.Fatalf("failed detail: %v", err)
		}
		for _, n := range repo.notifs[beforeN:] {
			if !strings.Contains(n.Body, "Khách không nghe máy") || !strings.Contains(n.Body, orderCode) {
				t.Errorf("failed notif must preserve meaningful carrier detail and NM code: %q", n.Body)
			}
		}

		// 4. redelivery delivering (redelivery_count > 0) -> notifies buyer once with NM code (no order.shipped emitted).
		beforeN = len(repo.notifs)
		beforeM = len(mail.sent)
		redelivRaw, _ := json.Marshal(map[string]any{
			"shipment_id":      "sh-redeliv",
			"order_id":         "ord-1",
			"shop_id":          "shop-1",
			"carrier_code":     "ghn",
			"tracking_code":    "GHN-FAIL-1",
			"status":           "delivering",
			"direction":        "FORWARD",
			"redelivery_count": 1,
			"description":      "Đang giao hàng",
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID: "evt-sh-redeliv", EventType: "shipment.updated", Payload: redelivRaw,
		}); err != nil {
			t.Fatalf("redelivery delivering: %v", err)
		}
		if len(repo.notifs)-beforeN != 1 || len(mail.sent)-beforeM != 1 {
			t.Fatalf("redelivery delivering must send 1 buyer notif + 1 email, got notifs=%d mails=%d",
				len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
		}
		redelivN := repo.notifs[beforeN]
		if !strings.Contains(redelivN.Title, orderCode) || !strings.Contains(redelivN.Body, orderCode) {
			t.Errorf("redelivery notif missing NM code: title=%q body=%q", redelivN.Title, redelivN.Body)
		}
		if strings.Contains(redelivN.Body, "Đang giao hàng") {
			t.Errorf("redelivery body kept redundant carrier description: %q", redelivN.Body)
		}
		if !strings.Contains(mail.sent[beforeM].Subject, orderCode) {
			t.Errorf("redelivery email subject missing NM code: %q", mail.sent[beforeM].Subject)
		}

		// 5. returning -> keeps buyer in-app + seller in-app & email with NM code, drops redundant "Đang hoàn hàng".
		beforeN = len(repo.notifs)
		beforeM = len(mail.sent)
		returningRaw, _ := json.Marshal(map[string]any{
			"shipment_id":   "sh-returning",
			"order_id":      "ord-1",
			"shop_id":       "shop-1",
			"carrier_code":  "ghn",
			"tracking_code": "GHN-FAIL-1",
			"status":        "returning",
			"direction":     "FORWARD",
			"description":   "Đang hoàn hàng",
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID: "evt-sh-returning", EventType: "shipment.updated", Payload: returningRaw,
		}); err != nil {
			t.Fatalf("returning: %v", err)
		}
		if len(repo.notifs)-beforeN != 2 || len(mail.sent)-beforeM != 1 {
			t.Fatalf("returning must send 2 notifs (buyer+seller) and 1 seller email, got notifs=%d mails=%d",
				len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
		}
		for _, n := range repo.notifs[beforeN:] {
			if !strings.Contains(n.Title, orderCode) || !strings.Contains(n.Body, orderCode) {
				t.Errorf("returning notif missing NM code: title=%q body=%q", n.Title, n.Body)
			}
			if strings.Contains(n.Body, "Đang hoàn hàng. Đang hoàn hàng") || strings.Contains(n.Body, "của bạn. Đang hoàn hàng") {
				t.Errorf("returning body kept redundant description: %q", n.Body)
			}
		}
	})

	t.Run("RETURN direction stays notified with NM code and drops redundant status descriptions", func(t *testing.T) {
		svc, repo, mail := newQAOrder4NotifTestEnv()
		orderCode := "NM-20261202-EA6F8376"

		for _, tc := range []struct {
			id, status, desc string
			wantKeepDesc     bool
			wantEmails       int
		}{
			{"evt-ret-deliv", "delivering", "Đang giao hàng", false, 0},
			{"evt-ret-done", "delivered", "Giao thành công", false, 0},
			{"evt-ret-fail", "failed", "Không liên hệ được người gửi", true, 2},
		} {
			beforeN, beforeM := len(repo.notifs), len(mail.sent)
			raw, _ := json.Marshal(map[string]any{
				"shipment_id":       "sh-ret-" + tc.status,
				"order_id":          "ord-1",
				"shop_id":           "shop-1",
				"carrier_code":      "ghn",
				"tracking_code":     "GHN-RET-1",
				"status":            tc.status,
				"direction":         "RETURN",
				"return_request_id": "rr-1",
				"description":       tc.desc,
			})
			if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
				EventID: tc.id, EventType: "shipment.updated", Payload: raw,
			}); err != nil {
				t.Fatalf("RETURN %s: %v", tc.status, err)
			}
			if len(repo.notifs) == beforeN {
				t.Fatalf("RETURN %s must still produce in-app notification(s)", tc.status)
			}
			if len(mail.sent)-beforeM != tc.wantEmails {
				t.Fatalf("RETURN %s emails = %d, want %d", tc.status, len(mail.sent)-beforeM, tc.wantEmails)
			}
			for _, n := range repo.notifs[beforeN:] {
				if !strings.Contains(n.Title, orderCode) || !strings.Contains(n.Body, orderCode) {
					t.Errorf("RETURN %s notif missing NM code: title=%q body=%q", tc.status, n.Title, n.Body)
				}
				if tc.wantKeepDesc && !strings.Contains(n.Body, tc.desc) {
					t.Errorf("RETURN %s must keep meaningful description %q: %q", tc.status, tc.desc, n.Body)
				}
				if !tc.wantKeepDesc && strings.Contains(n.Body, tc.desc) {
					t.Errorf("RETURN %s must drop redundant description %q: %q", tc.status, tc.desc, n.Body)
				}
			}
			for _, m := range mail.sent[beforeM:] {
				if !strings.Contains(m.Subject, orderCode) {
					t.Errorf("RETURN %s email subject missing NM code: %q", tc.status, m.Subject)
				}
			}
		}
	})

	t.Run("missing cached OrderCode falls back cleanly via friendlyOrderCode without leaking raw UUID", func(t *testing.T) {
		svc, repo, _ := newQAOrder4NotifTestEnv()
		rawUUID := "c440a4b1-1111-4222-8333-444444445555"
		repo.participants[rawUUID] = store.OrderParticipant{
			OrderID:   rawUUID,
			BuyerID:   "buyer-1",
			ShopID:    "shop-1",
			OrderCode: "", // legacy participant missing NM code
		}
		raw, _ := json.Marshal(map[string]any{
			"shipment_id":   "sh-legacy",
			"order_id":      rawUUID,
			"shop_id":       "shop-1",
			"carrier_code":  "ghn",
			"tracking_code": "GHN-LEG-1",
			"status":        "picking",
			"direction":     "FORWARD",
			"description":   "Đang lấy hàng",
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID: "evt-sh-legacy", EventType: "shipment.updated", Payload: raw,
		}); err != nil {
			t.Fatalf("legacy picking: %v", err)
		}
		n := repo.notifs[len(repo.notifs)-1]
		if strings.Contains(n.Title+n.Body, rawUUID) {
			t.Errorf("must not leak raw UUID: title=%q body=%q", n.Title, n.Body)
		}
		if !strings.Contains(n.Title, "#44445555") || !strings.Contains(n.Body, "#44445555") {
			t.Errorf("expected friendlyOrderCode fallback #44445555, got title=%q body=%q", n.Title, n.Body)
		}
	})
}

func TestManager09_SameCreatedAtOrderBySeqDesc(t *testing.T) {
	svc, repo, _ := newQAOrder4NotifTestEnv()
	repo.sortDesc = true
	ctx := context.Background()

	sameOccurredAt := "2026-12-02T08:30:00Z"
	createdPayload, _ := json.Marshal(map[string]any{
		"checkout_group_id": "grp-cod-seq",
		"order_id":          "ord-cod-seq",
		"order_code":        "NM-20261202-CODSEQ",
		"buyer_id":          "buyer-1",
		"shop_id":           "shop-1",
		"payment_method":    "VIETQR",
		"total_payable_vnd": 250000,
	})
	if _, err := svc.ProcessEvent(ctx, "order.created", Envelope{
		EventID:    "evt-m09-created",
		EventType:  "order.created",
		OccurredAt: sameOccurredAt,
		Payload:    createdPayload,
	}); err != nil {
		t.Fatalf("order.created: %v", err)
	}

	confirmedPayload, _ := json.Marshal(map[string]any{
		"checkout_group_id": "grp-cod-seq",
		"order_id":          "ord-cod-seq",
		"order_code":        "NM-20261202-CODSEQ",
		"buyer_id":          "buyer-1",
		"shop_id":           "shop-1",
		"payment_method":    "VIETQR",
		"total_payable_vnd": 250000,
	})
	if _, err := svc.ProcessEvent(ctx, "order.confirmed", Envelope{
		EventID:    "evt-m09-confirmed",
		EventType:  "order.confirmed",
		OccurredAt: sameOccurredAt,
		Payload:    confirmedPayload,
	}); err != nil {
		t.Fatalf("order.confirmed: %v", err)
	}

	// Simulate UUIDv4 inversion: created gets a higher UUID than confirmed while sharing CreatedAt.
	repo.mu.Lock()
	for i := range repo.notifs {
		if repo.notifs[i].UserID != "buyer-1" {
			continue
		}
		switch repo.notifs[i].EventID {
		case "evt-m09-created":
			repo.notifs[i].ID = "ffffffff-ffff-4fff-8fff-ffffffffffff"
		case "evt-m09-confirmed":
			repo.notifs[i].ID = "00000000-0000-4000-8000-000000000001"
		}
	}
	repo.mu.Unlock()

	notifs, unread, total, err := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
	if err != nil {
		t.Fatalf("ListNotifications: %v", err)
	}
	if total != 2 || unread != 2 || len(notifs) != 2 {
		t.Fatalf("expected 2 buyer notifications, got len=%d unread=%d total=%d", len(notifs), unread, total)
	}
	if !notifs[0].CreatedAt.Equal(notifs[1].CreatedAt) {
		t.Fatalf("expected identical CreatedAt, got %v vs %v", notifs[0].CreatedAt, notifs[1].CreatedAt)
	}
	if notifs[0].Seq <= notifs[1].Seq {
		t.Fatalf("expected confirmed notification to have higher Seq, got [0].Seq=%d [1].Seq=%d", notifs[0].Seq, notifs[1].Seq)
	}
	if notifs[0].EventID != "evt-m09-confirmed" || notifs[1].EventID != "evt-m09-created" {
		t.Fatalf("same created_at must return confirmed before created, got [%q, %q]", notifs[0].Title, notifs[1].Title)
	}

	// Page 1 and page 2 with pageSize=1 remain deterministic across offset pagination.
	p1, _, _, err := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 1)
	if err != nil || len(p1) != 1 || p1[0].EventID != "evt-m09-confirmed" {
		t.Fatalf("page 1 mismatch: %+v err=%v", p1, err)
	}
	p2, _, _, err := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 2, 1)
	if err != nil || len(p2) != 1 || p2[0].EventID != "evt-m09-created" {
		t.Fatalf("page 2 mismatch: %+v err=%v", p2, err)
	}
}

func TestQARecheck5_01_ReturnRefundSettledAndReturnUpdatedDedup(t *testing.T) {
	ctx := context.Background()

	t.Run("payment.refund_settled first then order.return_updated REFUNDED sends 1 buyer notif+email with total amount and keeps seller alert", func(t *testing.T) {
		svc, _, mail := newQAOrder4NotifTestEnv()
		orderCode := "NM-20261202-81A52FF7"
		orderID := "ord-rc5-a"
		svc.repo.(*memRepo).participants[orderID] = store.OrderParticipant{
			OrderID:          orderID,
			BuyerID:          "buyer-1",
			ShopID:           "shop-1",
			OrderCode:        orderCode,
			StorefrontShopID: "shop-1",
		}

		settledRaw, _ := json.Marshal(map[string]any{
			"refund_id":       "ref-rc5-a",
			"payment_id":      "pay-rc5-a",
			"order_id":        orderID,
			"user_id":         "buyer-1",
			"amount_vnd":      537000,
			"idempotency_key": "order-return-refund:" + orderID,
			"method":          "BANK_TRANSFER",
		})
		if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", Envelope{
			EventID:   "evt-rc5-a-settled",
			EventType: "payment.refund_settled",
			Payload:   settledRaw,
		}); err != nil {
			t.Fatalf("payment.refund_settled: %v", err)
		}

		// R3-svc-03: Return refund payment.refund_settled emits zero buyer alerts;
		// order.return_updated(REFUNDED) is the sole buyer notification source.
		if _, _, preTotal, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20); preTotal != 0 {
			t.Fatalf("expected 0 buyer notifications from return payment.refund_settled, got %d", preTotal)
		}

		retRefundedRaw, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-rc5-a",
			"order_id":          orderID,
			"order_code":        orderCode,
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            "REFUNDED",
			"reason":            "return refund and compensations completed",
			"refund_only":       true,
			"refund_amount_vnd": 537000,
			"refund_method":     "BANK_TRANSFER",
		})
		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-rc5-a-ret-refunded",
			EventType: "order.return_updated",
			Payload:   retRefundedRaw,
		}); err != nil {
			t.Fatalf("order.return_updated REFUNDED: %v", err)
		}

		buyerNotifs, _, bTotal, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
		if bTotal != 1 || len(buyerNotifs) != 1 {
			t.Fatalf("expected exactly 1 buyer in-app notification, got %d: %+v", bTotal, buyerNotifs)
		}
		if !strings.Contains(buyerNotifs[0].Body, "537.000₫") || !strings.Contains(buyerNotifs[0].Body, orderCode) || !strings.Contains(buyerNotifs[0].Body, "tài khoản ngân hàng của bạn") {
			t.Errorf("expected buyer notification to include 537.000₫, method, and order code, got %q", buyerNotifs[0].Body)
		}

		sellerNotifs, _, sTotal, _ := svc.ListNotifications(ctx, "seller-1", store.CategoryOrder, false, 1, 20)
		if sTotal != 1 || len(sellerNotifs) != 1 {
			t.Fatalf("expected seller to still receive 1 REFUNDED in-app notification, got %d: %+v", sTotal, sellerNotifs)
		}

		buyerMails, sellerMails := 0, 0
		for _, m := range mail.sent {
			switch m.To {
			case "buyer1@nexusmart.local":
				buyerMails++
				if !strings.Contains(m.Subject, "537.000₫") || !strings.Contains(m.Body, orderCode) || !strings.Contains(m.Body, "537.000₫") {
					t.Errorf("expected buyer email to include 537.000₫ and %s, got subj=%q body=%q", orderCode, m.Subject, m.Body)
				}
			case "seller1@nexusmart.local":
				sellerMails++
			}
		}
		if buyerMails != 1 || sellerMails != 1 {
			t.Fatalf("expected 1 buyer email and 1 seller email, got buyer=%d seller=%d sent=%+v", buyerMails, sellerMails, mail.sent)
		}
	})

	t.Run("order.return_updated REFUNDED first then payment.refund_settled (including retry/leg suffixes) still sends 1 buyer notif+email and 1 seller notif+email", func(t *testing.T) {
		for _, tc := range []struct {
			name    string
			orderID string
			suffix  string
		}{
			{"initial attempt", "ord-rc5-b-0", ""},
			{"retry attempt :r1", "ord-rc5-b-1", ":r1"},
			{"surcharge leg :<paymentID>", "ord-rc5-b-2", ":pay-sur-1"},
		} {
			svc, repo, mail := newQAOrder4NotifTestEnv()
			orderCode := "NM-20261202-453291E3"
			orderID := tc.orderID
			repo.participants[orderID] = store.OrderParticipant{
				OrderID:          orderID,
				BuyerID:          "buyer-1",
				ShopID:           "shop-1",
				OrderCode:        orderCode,
				StorefrontShopID: "shop-1",
			}

			retRefundedRaw, _ := json.Marshal(map[string]any{
				"return_request_id": "rr-rc5-b",
				"order_id":          orderID,
				"order_code":        orderCode,
				"buyer_id":          "buyer-1",
				"shop_id":           "shop-1",
				"status":            "REFUNDED",
				"refund_only":       false,
				"refund_amount_vnd": 537000,
				"refund_method":     "BANK_TRANSFER",
			})
			if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
				EventID:   "evt-rc5-b-ret-" + orderID,
				EventType: "order.return_updated",
				Payload:   retRefundedRaw,
			}); err != nil {
				t.Fatalf("%s order.return_updated: %v", tc.name, err)
			}

			settledRaw, _ := json.Marshal(map[string]any{
				"refund_id":       "ref-rc5-b",
				"payment_id":      "pay-rc5-b",
				"order_id":        orderID,
				"user_id":         "buyer-1",
				"amount_vnd":      537000,
				"idempotency_key": "order-return-refund:" + orderID + tc.suffix,
				"method":          "BANK_TRANSFER",
			})
			if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", Envelope{
				EventID:   "evt-rc5-b-settled-" + orderID,
				EventType: "payment.refund_settled",
				Payload:   settledRaw,
			}); err != nil {
				t.Fatalf("%s payment.refund_settled: %v", tc.name, err)
			}

			buyerNotifs, _, bTotal, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
			if bTotal != 1 || len(buyerNotifs) != 1 {
				t.Fatalf("%s expected 1 buyer notification, got %d: %+v", tc.name, bTotal, buyerNotifs)
			}
			if !strings.Contains(buyerNotifs[0].Body, "537.000₫") {
				t.Errorf("%s expected buyer notification body to include 537.000₫, got %q", tc.name, buyerNotifs[0].Body)
			}
			sellerNotifs, _, sTotal, _ := svc.ListNotifications(ctx, "seller-1", store.CategoryOrder, false, 1, 20)
			if sTotal != 1 || len(sellerNotifs) != 1 {
				t.Fatalf("%s expected 1 seller notification, got %d: %+v", tc.name, sTotal, sellerNotifs)
			}
			buyerMails, sellerMails := 0, 0
			for _, m := range mail.sent {
				switch m.To {
				case "buyer1@nexusmart.local":
					buyerMails++
				case "seller1@nexusmart.local":
					sellerMails++
				}
			}
			if buyerMails != 1 || sellerMails != 1 {
				t.Fatalf("%s expected 1 buyer email and 1 seller email, got buyer=%d seller=%d", tc.name, buyerMails, sellerMails)
			}
		}
	})

	t.Run("non-return refunds (cancel, manual partial) and REFUNDING status remain unaffected", func(t *testing.T) {
		svc, _, mail := newQAOrder4NotifTestEnv()

		// 1. order.return_updated REFUNDING does not claim return-refund-done:<order_id>.
		retRefundingRaw, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-rc5-c",
			"order_id":          "ord-1",
			"order_code":        "NM-20261202-EA6F8376",
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            "REFUNDING",
			"refund_only":       true,
		})
		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-rc5-c-refunding",
			EventType: "order.return_updated",
			Payload:   retRefundingRaw,
		}); err != nil {
			t.Fatalf("order.return_updated REFUNDING: %v", err)
		}

		// 2. Cancel refund and 2 manual partial refunds on the same order all notify buyer normally.
		for _, tc := range []struct {
			eventID string
			idemKey string
			amount  int64
		}{
			{"evt-rc5-cancel-ref", "order-cancel-refund:ord-1", 100000},
			{"evt-rc5-manual-1", "manual-refund:ord-1:1", 50000},
			{"evt-rc5-manual-2", "manual-refund:ord-1:2", 75000},
		} {
			raw, _ := json.Marshal(map[string]any{
				"refund_id":       "ref-" + tc.eventID,
				"payment_id":      "pay-1",
				"order_id":        "ord-1",
				"user_id":         "buyer-1",
				"amount_vnd":      tc.amount,
				"idempotency_key": tc.idemKey,
				"method":          "VIETQR",
			})
			if _, err := svc.ProcessEvent(ctx, "payment.refund_settled", Envelope{
				EventID:   tc.eventID,
				EventType: "payment.refund_settled",
				Payload:   raw,
			}); err != nil {
				t.Fatalf("payment.refund_settled %s: %v", tc.eventID, err)
			}
		}

		// Expect 1 (REFUNDING) + 3 (non-return settled refunds) = 4 buyer in-app and 4 buyer emails.
		_, _, bTotal, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
		if bTotal != 4 {
			t.Fatalf("expected 4 buyer notifications (REFUNDING + 3 non-return refunds), got %d", bTotal)
		}
		buyerMails := 0
		for _, m := range mail.sent {
			if m.To == "buyer1@nexusmart.local" {
				buyerMails++
			}
		}
		if buyerMails != 4 {
			t.Fatalf("expected 4 buyer emails (REFUNDING + 3 non-return refunds), got %d", buyerMails)
		}
	})
}

func TestReviewRun12_05_CarrierAutoRedeliveryNotifiesBuyerOnce(t *testing.T) {
	ctx := context.Background()

	t.Run("initial delivering (redelivery_count=0, failed_attempts=0 or omitted) still skipped for buyer", func(t *testing.T) {
		svc, repo, mail := newQAOrder4NotifTestEnv()

		for _, tc := range []struct {
			eventID string
			payload map[string]any
		}{
			{
				eventID: "evt-r12-05-init-zero",
				payload: map[string]any{
					"shipment_id":      "sh-1",
					"order_id":         "ord-1",
					"shop_id":          "shop-1",
					"carrier_code":     "mock_express",
					"tracking_code":    "MOCK-INIT-01",
					"status":           "delivering",
					"direction":        "FORWARD",
					"redelivery_count": 0,
					"failed_attempts":  0,
				},
			},
			{
				eventID: "evt-r12-05-init-legacy",
				payload: map[string]any{
					"shipment_id":      "sh-1",
					"order_id":         "ord-1",
					"shop_id":          "shop-1",
					"carrier_code":     "mock_express",
					"tracking_code":    "MOCK-INIT-01",
					"status":           "delivering",
					"direction":        "FORWARD",
					"redelivery_count": 0,
				},
			},
		} {
			raw, _ := json.Marshal(tc.payload)
			if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
				EventID:   tc.eventID,
				EventType: "shipment.updated",
				Payload:   raw,
			}); err != nil {
				t.Fatalf("%s: %v", tc.eventID, err)
			}
		}

		if len(repo.notifs) != 0 || len(mail.sent) != 0 {
			t.Fatalf("initial delivering must skip buyer notification/email, got notifs=%d mails=%d", len(repo.notifs), len(mail.sent))
		}
	})

	t.Run("carrier auto-redelivery after failed (redelivery_count=0, failed_attempts=1) notifies buyer once with NM order code", func(t *testing.T) {
		svc, _, mail := newQAOrder4NotifTestEnv()

		raw, _ := json.Marshal(map[string]any{
			"shipment_id":      "sh-1",
			"order_id":         "ord-1",
			"shop_id":          "shop-1",
			"carrier_code":     "mock_express",
			"tracking_code":    "MOCK-AUTO-01",
			"status":           "delivering",
			"description":      "Đang giao hàng",
			"direction":        "FORWARD",
			"redelivery_count": 0,
			"failed_attempts":  1,
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID:   "evt-r12-05-auto-redeliv",
			EventType: "shipment.updated",
			Payload:   raw,
		}); err != nil {
			t.Fatalf("ProcessEvent(auto-redelivery): %v", err)
		}

		buyerNotifs, _, bTotal, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
		if bTotal != 1 || len(buyerNotifs) != 1 {
			t.Fatalf("expected 1 buyer in-app notification for auto-redelivery, got %d: %+v", bTotal, buyerNotifs)
		}
		if !strings.Contains(buyerNotifs[0].Title, "NM-20261202-EA6F8376") || !strings.Contains(buyerNotifs[0].Title, "đang được giao lại") {
			t.Errorf("unexpected auto-redelivery title: %q", buyerNotifs[0].Title)
		}
		if !strings.Contains(buyerNotifs[0].Body, "NM-20261202-EA6F8376") || strings.Contains(buyerNotifs[0].Body, "lần 0") {
			t.Errorf("auto-redelivery body must include NM code and never say 'lần 0', got %q", buyerNotifs[0].Body)
		}

		buyerMails := 0
		for _, m := range mail.sent {
			if m.To == "buyer1@nexusmart.local" {
				buyerMails++
				if !strings.Contains(m.Subject, "NM-20261202-EA6F8376") || strings.Contains(m.Body, "lần 0") {
					t.Errorf("unexpected auto-redelivery email: subj=%q body=%q", m.Subject, m.Body)
				}
			}
		}
		if buyerMails != 1 {
			t.Fatalf("expected 1 buyer email for auto-redelivery, got %d (sent=%+v)", buyerMails, mail.sent)
		}
	})

	t.Run("buyer-requested redelivery (redelivery_count=1, failed_attempts=1) keeps attempt count wording", func(t *testing.T) {
		svc, _, mail := newQAOrder4NotifTestEnv()

		raw, _ := json.Marshal(map[string]any{
			"shipment_id":      "sh-1",
			"order_id":         "ord-1",
			"shop_id":          "shop-1",
			"carrier_code":     "mock_express",
			"tracking_code":    "MOCK-REQ-01",
			"status":           "delivering",
			"direction":        "FORWARD",
			"redelivery_count": 1,
			"failed_attempts":  1,
		})
		if _, err := svc.ProcessEvent(ctx, "shipment.updated", Envelope{
			EventID:   "evt-r12-05-req-redeliv",
			EventType: "shipment.updated",
			Payload:   raw,
		}); err != nil {
			t.Fatalf("ProcessEvent(buyer redelivery): %v", err)
		}

		buyerNotifs, _, bTotal, _ := svc.ListNotifications(ctx, "buyer-1", store.CategoryOrder, false, 1, 20)
		if bTotal != 1 || len(buyerNotifs) != 1 {
			t.Fatalf("expected 1 buyer notification, got %d", bTotal)
		}
		if !strings.Contains(buyerNotifs[0].Body, "(lần 1)") {
			t.Errorf("expected '(lần 1)' in buyer-requested redelivery body, got %q", buyerNotifs[0].Body)
		}
		if len(mail.sent) != 1 {
			t.Fatalf("expected 1 email, got %d", len(mail.sent))
		}
	})
}
