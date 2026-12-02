package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/notification/internal/store"
)

func TestUCS04_OrderPreparingNotification(t *testing.T) {
	var logBuf bytes.Buffer
	repo := newMemRepo()
	mail := &recordingMailer{txChecker: &repo.inTx}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"buyer-prep":  "buyer-prep@nexusmart.local",
			"seller-prep": "seller-prep@nexusmart.local",
		},
		shopOwners: map[string]string{
			"shop-prep": "seller-prep",
		},
		txChecker: &repo.inTx,
	}
	siteResolver := &stubSiteResolver{
		subdomains: map[string]string{"shop-prep": "gomsuprep"},
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewJSONHandler(&logBuf, nil)),
		WithSiteLinks(siteResolver, SiteLinkConfig{RootDomain: "nexusmart.vn"}))

	payload, _ := json.Marshal(map[string]any{
		"order_id":           "ord-prep-1",
		"order_code":         "NM-2026-PREP1",
		"buyer_id":           "buyer-prep",
		"shop_id":            "shop-prep",
		"storefront_shop_id": "shop-prep",
		"payment_method":     "COD",
		"total_payable_vnd":  250000,
	})
	env := Envelope{
		EventID:   "evt-order-preparing-1",
		EventType: "order.preparing",
		Payload:   payload,
	}

	dup, err := svc.ProcessEvent(context.Background(), "order.preparing", env)
	if err != nil || dup {
		t.Fatalf("ProcessEvent(order.preparing): dup=%v err=%v", dup, err)
	}

	// Buyer receives 1 ORDER in-app notification with expected text and site link.
	buyerNotifs, unread, total, err := svc.ListNotifications(context.Background(), "buyer-prep", store.CategoryOrder, false, 1, 20)
	if err != nil || total != 1 || unread != 1 || len(buyerNotifs) != 1 {
		t.Fatalf("buyer notifications: len=%d unread=%d total=%d err=%v", len(buyerNotifs), unread, total, err)
	}
	bn := buyerNotifs[0]
	if bn.Link != "https://gomsuprep.nexusmart.vn/orders/ord-prep-1" {
		t.Errorf("buyer link = %q, want https://gomsuprep.nexusmart.vn/orders/ord-prep-1", bn.Link)
	}
	if !strings.Contains(bn.Body, "Cửa hàng đang chuẩn bị đơn hàng NM-2026-PREP1") {
		t.Errorf("buyer body = %q, want to contain %q", bn.Body, "Cửa hàng đang chuẩn bị đơn hàng NM-2026-PREP1")
	}
	if strings.Contains(bn.Body, "Người bán") {
		t.Errorf("buyer body must use 'Cửa hàng', not 'Người bán': %q", bn.Body)
	}

	// Same channels as order.shipped: buyer gets email too; seller gets nothing.
	if len(mail.sent) != 1 || mail.sent[0].To != "buyer-prep@nexusmart.local" {
		t.Fatalf("emails sent = %+v, want 1 email to buyer-prep@nexusmart.local", mail.sent)
	}
	sellerNotifs, _, sellerTotal, err := svc.ListNotifications(context.Background(), "seller-prep", "", false, 1, 20)
	if err != nil || sellerTotal != 0 || len(sellerNotifs) != 0 {
		t.Fatalf("seller must not receive order.preparing notification: len=%d total=%d err=%v", len(sellerNotifs), sellerTotal, err)
	}

	// Duplicate delivery with same event_id must be idempotent.
	dup, err = svc.ProcessEvent(context.Background(), "order.preparing", env)
	if err != nil || !dup {
		t.Fatalf("duplicate ProcessEvent(order.preparing): dup=%v err=%v, want dup=true err=nil", dup, err)
	}
	_, _, total, _ = svc.ListNotifications(context.Background(), "buyer-prep", store.CategoryOrder, false, 1, 20)
	if total != 1 || len(mail.sent) != 1 {
		t.Fatalf("duplicate event caused extra delivery: total=%d emails=%d", total, len(mail.sent))
	}

	// Malformed payload missing buyer_id/order_id -> ErrMalformedPayload.
	badEnv := Envelope{
		EventID:   "evt-order-preparing-bad",
		EventType: "order.preparing",
		Payload:   json.RawMessage(`{"order_id":"ord-1"}`),
	}
	if _, err := svc.ProcessEvent(context.Background(), "order.preparing", badEnv); !errors.Is(err, ErrMalformedPayload) {
		t.Fatalf("malformed order.preparing err = %v, want ErrMalformedPayload", err)
	}
}
