package service

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/notification/internal/store"
)

func newSellerProgressFixture() (*NotificationService, *memRepo, *recordingMailer) {
	repo := newMemRepo()
	mail := &recordingMailer{txChecker: &repo.inTx}
	resolver := &stubUserResolver{
		emails:     map[string]string{"buyer-1": "b@example.com", "seller-1": "s@example.com"},
		shopOwners: map[string]string{"shop-1": "seller-1"},
		shopNames:  map[string]string{"shop-1": "Gốm Bát Tràng"},
		txChecker:  &repo.inTx,
	}
	return NewNotificationService(repo, mail, resolver, slog.New(slog.NewTextHandler(io.Discard, nil))), repo, mail
}

func notices(t *testing.T, svc *NotificationService, userID string) []store.Notification {
	t.Helper()
	list, _, _, err := svc.ListNotifications(context.Background(), userID, store.CategoryOrder, false, 1, 20)
	if err != nil {
		t.Fatalf("ListNotifications(%s): %v", userID, err)
	}
	return list
}

func TestSellerIsToldOrderDeliveredAndCompleted(t *testing.T) {
	for event, want := range map[string]struct{ title, body string }{
		"order.delivered": {"Đơn hàng NM-1 đã giao thành công", "Đơn hàng NM-1 đã được giao tới khách hàng."},
		"order.completed": {"Đơn hàng NM-1 đã hoàn tất", "Đơn hàng NM-1 đã hoàn tất."},
	} {
		t.Run(event, func(t *testing.T) {
			svc, _, mail := newSellerProgressFixture()
			payload := map[string]any{"order_id": "ord-1", "order_code": "NM-1", "buyer_id": "buyer-1", "shop_id": "shop-1"}
			sendJSONEvent(t, svc, "evt-1", event, payload)
			sendJSONEvent(t, svc, "evt-1", event, payload) // redelivered by NATS

			got := notices(t, svc, "seller-1")
			if len(got) != 1 || got[0].Title != want.title || got[0].Body != want.body || got[0].Link != "/seller/orders/ord-1" {
				t.Fatalf("seller notices = %+v", got)
			}
			if n := len(notices(t, svc, "buyer-1")); n != 1 {
				t.Fatalf("buyer notices = %d, want 1", n)
			}
			if len(mail.sent) != 1 || mail.sent[0].To != "b@example.com" {
				t.Fatalf("only the buyer gets an email, got %+v", mail.sent)
			}

			delete(payload, "shop_id")
			payload["order_id"] = "ord-2"
			sendJSONEvent(t, svc, "evt-2", event, payload)
			if n := len(notices(t, svc, "seller-1")); n != 1 {
				t.Fatalf("an event without shop_id must not notify a seller, got %d notices", n)
			}
		})
	}
}

func TestParcelExceptionNotices(t *testing.T) {
	for kind, label := range map[string]string{"LOST": "Kiện hàng bị thất lạc", "DAMAGED": "Kiện hàng bị hư hỏng", "": ""} {
		t.Run("kind="+kind, func(t *testing.T) {
			svc, _, _ := newSellerProgressFixture()
			payload := map[string]any{
				"order_id": "ord-1", "order_code": "NM-1", "buyer_id": "buyer-1", "shop_id": "shop-1",
				"tracking_code": "GHN1", "carrier_code": "ghn", "status": "failed", "direction": "FORWARD",
				"description": label, "failed_attempts": 1,
			}
			if kind != "" {
				payload["exception_kind"] = kind
			}
			sendJSONEvent(t, svc, "evt-1", "shipment.updated", payload)
			buyer, seller := notices(t, svc, "buyer-1"), notices(t, svc, "seller-1")
			if len(buyer) != 1 || len(seller) != 1 {
				t.Fatalf("buyer=%d seller=%d notices, want 1 each", len(buyer), len(seller))
			}
			offersRedelivery := strings.Contains(buyer[0].Body, "yêu cầu giao lại")
			if kind == "" {
				if !offersRedelivery {
					t.Fatalf("ordinary failure must still offer redelivery: %q", buyer[0].Body)
				}
				return
			}
			if offersRedelivery || !strings.Contains(buyer[0].Body, "liên hệ cửa hàng") {
				t.Fatalf("buyer body = %q", buyer[0].Body)
			}
			for who, n := range map[string]store.Notification{"buyer": buyer[0], "seller": seller[0]} {
				if !strings.Contains(n.Title, label) || strings.Count(n.Body, label) != 1 || strings.Contains(n.Title+n.Body, "thất bại") {
					t.Errorf("%s notice = %q / %q", who, n.Title, n.Body)
				}
			}
		})
	}
}

func TestLocalizeReason_SellerShipTimeout(t *testing.T) {
	if got := localizeReason("seller_ship_timeout"); got != "Cửa hàng quá thời hạn bàn giao đơn hàng cho đơn vị vận chuyển" {
		t.Fatalf("localizeReason = %q", got)
	}
}
