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

func TestB4_PaymentTimeoutCancelledNotificationIncludesReorderLink(t *testing.T) {
	repo := newMemRepo()
	mail := &recordingMailer{txChecker: &repo.inTx}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"buyer-pay06":  "buyer-pay06@example.com",
			"seller-pay06": "seller-pay06@example.com",
		},
		shopOwners: map[string]string{
			"shop-pay06": "seller-pay06",
		},
		txChecker: &repo.inTx,
	}
	siteRes := &stubSiteResolver{
		subdomains: map[string]string{"shop-pay06": "gom-su-pay06"},
	}
	svc := NewNotificationService(
		repo,
		mail,
		resolver,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithSiteLinks(siteRes, SiteLinkConfig{Scheme: "https", RootDomain: "nexusmart.vn"}),
	)

	// 1. order.cancelled due to payment timeout -> buyer gets reorder link + "Mua lại" prompt; seller keeps normal seller link.
	timeoutPayload, _ := json.Marshal(map[string]any{
		"checkout_group_id":  "grp-pay06-1",
		"order_id":           "ord-pay06-1",
		"order_code":         "NM-20261208-PAY06001",
		"buyer_id":           "buyer-pay06",
		"shop_id":            "shop-pay06",
		"storefront_shop_id": "shop-pay06",
		"reason":             "Payment expired after timeout",
	})
	if _, err := svc.ProcessEvent(context.Background(), "order.cancelled", Envelope{
		EventID:   "evt-pay06-cancel-timeout",
		EventType: "order.cancelled",
		Payload:   timeoutPayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(order.cancelled timeout): %v", err)
	}

	buyerNotifs, _, _, err := svc.ListNotifications(context.Background(), "buyer-pay06", store.CategoryOrder, false, 1, 20)
	if err != nil || len(buyerNotifs) != 1 {
		t.Fatalf("buyer notifications: len=%d err=%v", len(buyerNotifs), err)
	}
	wantReorderURL := "https://gom-su-pay06.nexusmart.vn/orders/ord-pay06-1?action=reorder"
	if buyerNotifs[0].Link != wantReorderURL {
		t.Fatalf("timeout cancel buyer link = %q, want %q", buyerNotifs[0].Link, wantReorderURL)
	}
	if !strings.Contains(buyerNotifs[0].Body, "Mua lại") || !strings.Contains(buyerNotifs[0].Body, "Quá thời hạn thanh toán") {
		t.Fatalf("timeout cancel buyer body missing Mua lại / localized reason: %q", buyerNotifs[0].Body)
	}
	if len(mail.sent) < 1 || !strings.Contains(mail.sent[0].Body, "Mua lại đơn hàng: "+wantReorderURL) {
		t.Fatalf("timeout cancel buyer email missing reorder link: %+v", mail.sent)
	}

	// Seller notification must keep normal /seller/orders/<id> link without reorder prompt.
	sellerNotifs, _, _, err := svc.ListNotifications(context.Background(), "seller-pay06", store.CategoryOrder, false, 1, 20)
	if err != nil || len(sellerNotifs) != 1 {
		t.Fatalf("seller notifications: len=%d err=%v", len(sellerNotifs), err)
	}
	if sellerNotifs[0].Link != "/seller/orders/ord-pay06-1" || strings.Contains(sellerNotifs[0].Body, "Mua lại") {
		t.Fatalf("seller cancel notification should not include buyer reorder prompt: %+v", sellerNotifs[0])
	}

	// 2. Non-timeout order.cancelled (e.g. buyer voluntary cancel) -> normal order detail URL without ?action=reorder.
	normalPayload, _ := json.Marshal(map[string]any{
		"checkout_group_id":  "grp-pay06-2",
		"order_id":           "ord-pay06-2",
		"order_code":         "NM-20261208-PAY06002",
		"buyer_id":           "buyer-pay06",
		"shop_id":            "shop-pay06",
		"storefront_shop_id": "shop-pay06",
		"reason":             "Khách hàng đổi ý",
	})
	if _, err := svc.ProcessEvent(context.Background(), "order.cancelled", Envelope{
		EventID:   "evt-pay06-cancel-normal",
		EventType: "order.cancelled",
		Payload:   normalPayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(order.cancelled normal): %v", err)
	}
	buyerNotifs, _, _, _ = svc.ListNotifications(context.Background(), "buyer-pay06", store.CategoryOrder, false, 1, 20)
	var normalNotif *store.Notification
	for i := range buyerNotifs {
		if strings.Contains(buyerNotifs[i].Body, "NM-20261208-PAY06002") {
			normalNotif = &buyerNotifs[i]
			break
		}
	}
	if normalNotif == nil {
		t.Fatal("missing normal cancel notification")
	}
	wantNormalURL := "https://gom-su-pay06.nexusmart.vn/orders/ord-pay06-2"
	if normalNotif.Link != wantNormalURL || strings.Contains(normalNotif.Body, "Mua lại") {
		t.Fatalf("normal cancel should not append reorder link: link=%q body=%q", normalNotif.Link, normalNotif.Body)
	}

	// 3. payment.expired for single-shop order -> also links to ?action=reorder with "Mua lại" in body and email.
	expiredPayload, _ := json.Marshal(map[string]any{
		"payment_id":         "pay-expired-06",
		"order_id":           "ord-pay06-1",
		"order_group_id":     "grp-pay06-1",
		"order_code":         "NM-20261208-PAY06001",
		"user_id":            "buyer-pay06",
		"storefront_shop_id": "shop-pay06",
		"reason":             "payment_timeout_expired",
	})
	mailBefore := len(mail.sent)
	if _, err := svc.ProcessEvent(context.Background(), "payment.expired", Envelope{
		EventID:   "evt-pay06-expired",
		EventType: "payment.expired",
		Payload:   expiredPayload,
	}); err != nil {
		t.Fatalf("ProcessEvent(payment.expired): %v", err)
	}
	buyerNotifs, _, _, _ = svc.ListNotifications(context.Background(), "buyer-pay06", store.CategoryOrder, false, 1, 20)
	var expNotif *store.Notification
	for i := range buyerNotifs {
		if buyerNotifs[i].Title == "Hết hạn thanh toán" {
			expNotif = &buyerNotifs[i]
			break
		}
	}
	if expNotif == nil || expNotif.Link != wantReorderURL || !strings.Contains(expNotif.Body, "Mua lại") {
		t.Fatalf("payment.expired notification missing reorder link/prompt: %+v", expNotif)
	}
	if len(mail.sent) <= mailBefore || !strings.Contains(mail.sent[len(mail.sent)-1].Body, "Mua lại đơn hàng: "+wantReorderURL) {
		t.Fatalf("payment.expired email missing reorder link: %+v", mail.sent[mailBefore:])
	}
}
