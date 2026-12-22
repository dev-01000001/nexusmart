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

func newCauChuTestService(t *testing.T) (*NotificationService, *memRepo, *recordingMailer, *stubUserResolver, *stubSiteResolver) {
	t.Helper()
	repo := newMemRepo()
	mail := &recordingMailer{}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"buyer-1":  "buyer@nexusmart.local",
			"seller-1": "seller@nexusmart.local",
			"seller-2": "seller2@nexusmart.local",
		},
		shopOwners: map[string]string{
			"shop-1": "seller-1",
			"shop-2": "seller-2",
		},
		shopNames: map[string]string{
			"shop-1": "Xưởng Dệt Bạch Đằng",
			"shop-2": "Gốm Bát Tràng",
		},
	}
	siteResolver := &stubSiteResolver{
		subdomains: map[string]string{
			"shop-1": "bach-dang",
			"shop-2": "bat-trang",
		},
	}
	svc := NewNotificationService(
		repo,
		mail,
		resolver,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithSiteLinks(siteResolver, SiteLinkConfig{
			Scheme:     "https",
			RootDomain: "nexusmart.vn",
		}),
	)
	svc.SetWebBaseURL("https://nexusmart.vn")
	return svc, repo, mail, resolver, siteResolver
}

func sendJSONEvent(t *testing.T, svc *NotificationService, eventID, eventType string, payload map[string]any) {
	t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal %s: %v", eventType, err)
	}
	if _, err := svc.ProcessEvent(context.Background(), eventType, Envelope{
		EventID:   eventID,
		EventType: eventType,
		Payload:   raw,
	}); err != nil {
		t.Fatalf("ProcessEvent(%s): %v", eventType, err)
	}
}

func TestCauChuP5_L1_ReturnTrackingIssuedSingleBuyerOnly(t *testing.T) {
	svc, repo, mail, _, _ := newCauChuTestService(t)

	// Step 1: Seller accepts return (PENDING -> AWAITING_SHIPMENT) without tracking code.
	sendJSONEvent(t, svc, "evt-l1-accept", "order.return_updated", map[string]any{
		"return_request_id":  "rr-l1-1",
		"order_id":           "ord-l1-1",
		"order_code":         "NM-20261212-L101",
		"buyer_id":           "buyer-1",
		"shop_id":            "shop-1",
		"storefront_shop_id": "shop-1",
		"status":             "AWAITING_SHIPMENT",
		"previous_status":    "PENDING",
		"reason":             "Đồng ý nhận lại hàng",
		"deadline_at":        "2026-12-17T14:34:00Z",
	})

	notifsAfterAccept := len(repo.notifs)
	mailsAfterAccept := len(mail.sent)

	// Step 2: System persists return tracking code (AWAITING_SHIPMENT -> AWAITING_SHIPMENT).
	sendJSONEvent(t, svc, "evt-l1-tracking", "order.return_updated", map[string]any{
		"return_request_id":    "rr-l1-1",
		"order_id":             "ord-l1-1",
		"order_code":           "NM-20261212-L101",
		"buyer_id":             "buyer-1",
		"shop_id":              "shop-1",
		"storefront_shop_id":   "shop-1",
		"status":               "AWAITING_SHIPMENT",
		"previous_status":      "AWAITING_SHIPMENT",
		"return_tracking_code": "MOCK-RET-998877",
		"reason":               "Đã tạo phiếu vận đơn trả hàng.",
		"deadline_at":          "2026-12-17T14:34:00Z",
	})

	newNotifs := repo.notifs[notifsAfterAccept:]
	newMails := mail.sent[mailsAfterAccept:]

	if len(newNotifs) != 1 {
		t.Fatalf("L1: expected strictly 1 in-app notification (buyer only) for tracking issuance, got %d: %+v", len(newNotifs), newNotifs)
	}
	if newNotifs[0].UserID != "buyer-1" {
		t.Fatalf("L1: expected buyer-1 notification, got user=%q", newNotifs[0].UserID)
	}
	if newNotifs[0].Title != "Mã vận đơn trả hàng đơn NM-20261212-L101" {
		t.Errorf("L1: buyer in-app title = %q, want %q", newNotifs[0].Title, "Mã vận đơn trả hàng đơn NM-20261212-L101")
	}
	if !strings.Contains(newNotifs[0].Body, "MOCK-RET-998877") {
		t.Errorf("L1: buyer in-app body missing tracking code: %q", newNotifs[0].Body)
	}
	if strings.Contains(newNotifs[0].Body, "Lý do:") {
		t.Errorf("L1: buyer in-app body must not print system note after 'Lý do:': %q", newNotifs[0].Body)
	}
	if !strings.Contains(newNotifs[0].Body, "21:34, 17/12/2026") {
		t.Errorf("L1: buyer in-app body missing formatted deadline: %q", newNotifs[0].Body)
	}
	if newNotifs[0].Link != "https://bach-dang.nexusmart.vn/orders/ord-l1-1" {
		t.Errorf("L1: buyer in-app link = %q, want absolute storefront order URL", newNotifs[0].Link)
	}

	if len(newMails) != 1 {
		t.Fatalf("L1: expected strictly 1 email (buyer only) for tracking issuance, got %d: %+v", len(newMails), newMails)
	}
	if newMails[0].To != "buyer@nexusmart.local" {
		t.Fatalf("L1: expected email to buyer only, got %q", newMails[0].To)
	}
	if newMails[0].Subject != "Mã vận đơn trả hàng đơn NM-20261212-L101" {
		t.Errorf("L1: buyer email subject = %q, want %q", newMails[0].Subject, "Mã vận đơn trả hàng đơn NM-20261212-L101")
	}
	if !strings.Contains(newMails[0].Body, "MOCK-RET-998877") || !strings.Contains(newMails[0].Body, "https://bach-dang.nexusmart.vn/orders/ord-l1-1") {
		t.Errorf("L1: buyer email body missing tracking code or order link: %q", newMails[0].Body)
	}
	if strings.Contains(newMails[0].Body, "Lý do:") {
		t.Errorf("L1: buyer email body must not print system note after 'Lý do:': %q", newMails[0].Body)
	}

	// Exchange variant must use "Mã vận đơn đổi hàng đơn X".
	beforeExchMails := len(mail.sent)
	sendJSONEvent(t, svc, "evt-l1-exch-tracking", "order.return_updated", map[string]any{
		"return_request_id":    "rr-l1-2",
		"order_id":             "ord-l1-2",
		"order_code":           "NM-20261212-L102",
		"buyer_id":             "buyer-1",
		"shop_id":              "shop-1",
		"storefront_shop_id":   "shop-1",
		"return_type":          "EXCHANGE",
		"status":               "AWAITING_SHIPMENT",
		"previous_status":      "AWAITING_SHIPMENT",
		"return_tracking_code": "MOCK-EXCH-5566",
		"reason":               "Đã tạo phiếu vận đơn trả hàng.",
	})
	exchMails := mail.sent[beforeExchMails:]
	if len(exchMails) != 1 || exchMails[0].Subject != "Mã vận đơn đổi hàng đơn NM-20261212-L102" {
		t.Fatalf("L1 exchange: expected 1 buyer email with subject 'Mã vận đơn đổi hàng đơn NM-20261212-L102', got %+v", exchMails)
	}

	// Other same-status events (e.g. EVIDENCE_REQUESTED -> EVIDENCE_REQUESTED) must still notify both buyer and seller.
	beforeSameOther := len(mail.sent)
	sendJSONEvent(t, svc, "evt-l1-same-evidence", "order.return_updated", map[string]any{
		"return_request_id":  "rr-l1-3",
		"order_id":           "ord-l1-3",
		"order_code":         "NM-20261212-L103",
		"buyer_id":           "buyer-1",
		"shop_id":            "shop-1",
		"storefront_shop_id": "shop-1",
		"status":             "EVIDENCE_REQUESTED",
		"previous_status":    "EVIDENCE_REQUESTED",
		"reason":             "Cần thêm ảnh tem niêm phong",
	})
	if len(mail.sent)-beforeSameOther != 2 {
		t.Fatalf("L1: other same-status transitions must keep notifying buyer+seller, got %d emails", len(mail.sent)-beforeSameOther)
	}
}

func TestCauChuP5_L2_OneEventOneEmail(t *testing.T) {
	t.Run("COD checkout sends 1 buyer email+in-app from order.confirmed only", func(t *testing.T) {
		svc, repo, mail, _, _ := newCauChuTestService(t)
		sendJSONEvent(t, svc, "evt-l2-cod-created", "order.created", map[string]any{
			"checkout_group_id":  "grp-l2-cod",
			"order_id":           "ord-l2-cod",
			"order_code":         "NM-20261212-COD1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "COD",
			"total_payable_vnd":  224500,
		})
		// order_participants MUST still be cached even though COD order.created sends no notification.
		if _, found := repo.participants["ord-l2-cod"]; !found {
			t.Fatalf("L2 COD: order.created must still cache order_participants")
		}
		if len(repo.notifs) != 0 || len(mail.sent) != 0 {
			t.Fatalf("L2 COD: order.created must send 0 buyer notifs/emails, got notifs=%d mails=%d", len(repo.notifs), len(mail.sent))
		}

		sendJSONEvent(t, svc, "evt-l2-cod-confirmed", "order.confirmed", map[string]any{
			"checkout_group_id":  "grp-l2-cod",
			"order_id":           "ord-l2-cod",
			"order_code":         "NM-20261212-COD1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "COD",
			"total_payable_vnd":  224500,
		})

		var buyerMails, sellerMails int
		for _, m := range mail.sent {
			if m.To == "buyer@nexusmart.local" {
				buyerMails++
				if m.Subject != "Đã xác nhận đơn hàng NM-20261212-COD1" {
					t.Errorf("L2 COD buyer subject = %q, want %q", m.Subject, "Đã xác nhận đơn hàng NM-20261212-COD1")
				}
			} else if m.To == "seller@nexusmart.local" {
				sellerMails++
			}
		}
		if buyerMails != 1 || sellerMails != 1 {
			t.Fatalf("L2 COD: want 1 buyer + 1 seller email, got buyer=%d seller=%d", buyerMails, sellerMails)
		}
	})

	t.Run("VietQR checkout + payment sends 2 buyer emails (created + confirmed), 0 from payment.succeeded", func(t *testing.T) {
		svc, repo, mail, _, _ := newCauChuTestService(t)
		sendJSONEvent(t, svc, "evt-l2-qr-created", "order.created", map[string]any{
			"checkout_group_id":  "grp-l2-qr",
			"order_id":           "ord-l2-qr",
			"order_code":         "NM-20261212-VQR1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  350000,
			"payment_expires_at": "2026-12-12T15:00:00Z",
		})
		sendJSONEvent(t, svc, "evt-l2-qr-paid", "payment.succeeded", map[string]any{
			"payment_id":         "pay-l2-qr",
			"order_group_id":     "grp-l2-qr",
			"order_id":           "ord-l2-qr",
			"order_code":         "NM-20261212-VQR1",
			"user_id":            "buyer-1",
			"amount_vnd":         350000,
			"method":             "VIETQR",
			"storefront_shop_id": "shop-1",
		})
		sendJSONEvent(t, svc, "evt-l2-qr-confirmed", "order.confirmed", map[string]any{
			"checkout_group_id":  "grp-l2-qr",
			"order_id":           "ord-l2-qr",
			"order_code":         "NM-20261212-VQR1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  350000,
		})

		var buyerSubjects, buyerBodies []string
		for _, m := range mail.sent {
			if m.To == "buyer@nexusmart.local" {
				buyerSubjects = append(buyerSubjects, m.Subject)
				buyerBodies = append(buyerBodies, m.Body)
			}
		}
		if len(buyerSubjects) != 2 {
			t.Fatalf("L2 VietQR: want 2 buyer emails, got %d: %v", len(buyerSubjects), buyerSubjects)
		}
		if buyerSubjects[0] != "Chờ thanh toán đơn hàng NM-20261212-VQR1" {
			t.Errorf("L2 VietQR first subject = %q, want 'Chờ thanh toán đơn hàng NM-20261212-VQR1'", buyerSubjects[0])
		}
		if !strings.Contains(buyerBodies[0], "350.000₫") || !strings.Contains(buyerBodies[0], "22:00, 12/12/2026") || !strings.Contains(buyerBodies[0], "https://bach-dang.nexusmart.vn/orders/ord-l2-qr") {
			t.Errorf("L2 VietQR first body missing amount, deadline, or link: %q", buyerBodies[0])
		}
		if buyerSubjects[1] != "Đã xác nhận đơn hàng NM-20261212-VQR1" {
			t.Errorf("L2 VietQR second subject = %q, want 'Đã xác nhận đơn hàng NM-20261212-VQR1'", buyerSubjects[1])
		}
		if !strings.Contains(buyerBodies[1], "đã thanh toán") && !strings.Contains(buyerBodies[1], "Đã thanh toán") {
			t.Errorf("L2 VietQR confirmed body must state paid amount: %q", buyerBodies[1])
		}
		if !strings.Contains(buyerBodies[1], "350.000₫") {
			t.Errorf("L2 VietQR confirmed body missing 350.000₫: %q", buyerBodies[1])
		}

		buyerNotifCount := 0
		for _, n := range repo.notifs {
			if n.UserID == "buyer-1" {
				buyerNotifCount++
			}
		}
		if buyerNotifCount != 2 {
			t.Fatalf("L2 VietQR: want 2 buyer in-app notifications, got %d", buyerNotifCount)
		}
	})

	t.Run("Payment timeout sends 1 buyer email+in-app from order.cancelled only, 0 from payment.expired", func(t *testing.T) {
		svc, repo, mail, _, _ := newCauChuTestService(t)
		repo.participants["ord-l2-exp"] = store.OrderParticipant{
			OrderID:          "ord-l2-exp",
			BuyerID:          "buyer-1",
			ShopID:           "shop-1",
			OrderCode:        "NM-20261212-EXP1",
			CheckoutGroupID:  "grp-l2-exp",
			StorefrontShopID: "shop-1",
		}
		sendJSONEvent(t, svc, "evt-l2-pay-exp", "payment.expired", map[string]any{
			"payment_id":         "pay-l2-exp",
			"order_group_id":     "grp-l2-exp",
			"order_id":           "ord-l2-exp",
			"order_code":         "NM-20261212-EXP1",
			"user_id":            "buyer-1",
			"reason":             "payment_timeout_expired",
			"storefront_shop_id": "shop-1",
		})
		if len(repo.notifs) != 0 || len(mail.sent) != 0 {
			t.Fatalf("L2 timeout: payment.expired must send 0 buyer notifs/emails, got notifs=%d mails=%d", len(repo.notifs), len(mail.sent))
		}

		sendJSONEvent(t, svc, "evt-l2-ord-cancel", "order.cancelled", map[string]any{
			"order_id":           "ord-l2-exp",
			"order_code":         "NM-20261212-EXP1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"reason":             "payment_timeout_expired",
		})
		buyerMails := 0
		sellerMails := 0
		for _, m := range mail.sent {
			if m.To == "buyer@nexusmart.local" {
				buyerMails++
				if m.Subject != "Đơn hàng NM-20261212-EXP1 đã hủy" {
					t.Errorf("L2 timeout cancel buyer subject = %q, want 'Đơn hàng NM-20261212-EXP1 đã hủy'", m.Subject)
				}
				if !strings.Contains(m.Body, "Lý do: Quá thời hạn thanh toán.") {
					t.Errorf("L2 timeout cancel body missing period after reason: %q", m.Body)
				}
				if !strings.Contains(m.Body, "Mua lại đơn hàng: https://bach-dang.nexusmart.vn/orders/ord-l2-exp?action=reorder") {
					t.Errorf("L2 timeout cancel body missing reorder link: %q", m.Body)
				}
			} else if m.To == "seller@nexusmart.local" {
				sellerMails++
				if m.Subject != "Đơn hàng NM-20261212-EXP1 đã hủy" {
					t.Errorf("L2 timeout cancel seller subject = %q, want 'Đơn hàng NM-20261212-EXP1 đã hủy'", m.Subject)
				}
				if !strings.HasPrefix(m.Body, "Đơn hàng NM-20261212-EXP1 đã hủy. Lý do: Quá thời hạn thanh toán.") || strings.Contains(m.Body, "của cửa hàng") {
					t.Errorf("L2 timeout cancel seller body mismatch: %q", m.Body)
				}
			}
		}
		if buyerMails != 1 || sellerMails != 1 {
			t.Fatalf("L2 timeout: want 1 buyer + 1 seller email from order.cancelled, got buyer=%d seller=%d", buyerMails, sellerMails)
		}
	})

	t.Run("COD delivery sends 1 buyer email from order.delivered only, 0 from COD payment.succeeded", func(t *testing.T) {
		svc, repo, mail, _, _ := newCauChuTestService(t)
		sendJSONEvent(t, svc, "evt-l2-deliv", "order.delivered", map[string]any{
			"order_id":           "ord-l2-deliv",
			"order_code":         "NM-20261212-DLV1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"tracking_code":      "GHN-1122",
		})
		sendJSONEvent(t, svc, "evt-l2-cod-pay", "payment.succeeded", map[string]any{
			"payment_id":         "pay-l2-cod",
			"order_group_id":     "grp-l2-deliv",
			"order_id":           "ord-l2-deliv",
			"order_code":         "NM-20261212-DLV1",
			"user_id":            "buyer-1",
			"amount_vnd":         473500,
			"method":             "COD",
			"storefront_shop_id": "shop-1",
		})
		perUser := map[string]int{}
		for _, n := range repo.notifs {
			perUser[n.UserID]++
		}
		// The shop owner also gets one in-app notice from order.delivered, without an email.
		if perUser["buyer-1"] != 1 || len(repo.notifs) != 2 || len(mail.sent) != 1 {
			t.Fatalf("L2 COD delivery: want 1 buyer + 1 seller notif and 1 email, got notifs=%v mails=%d", perUser, len(mail.sent))
		}
		if !strings.Contains(mail.sent[0].Subject, "đã giao thành công") {
			t.Errorf("L2 COD delivery email subject = %q, want delivered notice", mail.sent[0].Subject)
		}
	})
}

func TestCauChuP5_L3_RegistrationEmailAndInApp(t *testing.T) {
	svc, repo, mail, _, _ := newCauChuTestService(t)

	// Without shop/site name in payload -> neutral sentence (no "tại NexusMart").
	sendJSONEvent(t, svc, "evt-l3-reg-1", "user.registered", map[string]any{
		"user_id":    "buyer-reg-1",
		"email":      "reg1@nexusmart.local",
		"full_name":  "Nguyễn Văn A",
		"otp":        "654321",
		"expires_at": "2026-12-12T10:15:00Z",
	})
	if len(mail.sent) != 1 {
		t.Fatalf("L3: expected 1 OTP email, got %d", len(mail.sent))
	}
	if !strings.Contains(mail.sent[0].Body, "Cảm ơn bạn đã đăng ký tài khoản.") {
		t.Errorf("L3: OTP email without shop_name should say 'Cảm ơn bạn đã đăng ký tài khoản.', got:\n%s", mail.sent[0].Body)
	}
	if strings.Contains(mail.sent[0].Body, "đăng ký tài khoản tại NexusMart") {
		t.Errorf("L3: OTP email must not hardcode 'tại NexusMart', got:\n%s", mail.sent[0].Body)
	}
	if len(repo.notifs) != 1 {
		t.Fatalf("L3: expected 1 in-app notif, got %d", len(repo.notifs))
	}
	if repo.notifs[0].Title != "Đã tạo tài khoản" {
		t.Errorf("L3: in-app title = %q, want 'Đã tạo tài khoản'", repo.notifs[0].Title)
	}
	if repo.notifs[0].Body != "Tài khoản của bạn đã được tạo." {
		t.Errorf("L3: in-app body = %q, want 'Tài khoản của bạn đã được tạo.'", repo.notifs[0].Body)
	}
	if repo.notifs[0].Link != "" {
		t.Errorf("L3: in-app link = %q, want empty (no /register)", repo.notifs[0].Link)
	}

	// With shop_name in payload -> uses shop name.
	sendJSONEvent(t, svc, "evt-l3-reg-2", "user.registered", map[string]any{
		"user_id":    "buyer-reg-2",
		"email":      "reg2@nexusmart.local",
		"full_name":  "Trần Thị B",
		"otp":        "123456",
		"expires_at": "2026-12-12T10:15:00Z",
		"shop_name":  "Xưởng Dệt Bạch Đằng",
	})
	if len(mail.sent) != 2 {
		t.Fatalf("L3: expected 2nd OTP email, got %d", len(mail.sent))
	}
	if !strings.Contains(mail.sent[1].Body, "Cảm ơn bạn đã đăng ký tài khoản tại Xưởng Dệt Bạch Đằng.") {
		t.Errorf("L3: OTP email with shop_name should use shop name, got:\n%s", mail.sent[1].Body)
	}
}

func TestCauChuP5_L8_ReconciliationRefundPendingWording(t *testing.T) {
	svc, repo, mail, _, _ := newCauChuTestService(t)
	repo.participants["ord-l8-1"] = store.OrderParticipant{
		OrderID:          "ord-l8-1",
		BuyerID:          "buyer-1",
		ShopID:           "shop-1",
		OrderCode:        "NM-20261212-L801",
		StorefrontShopID: "shop-1",
	}

	sendJSONEvent(t, svc, "evt-l8-recon-refund", "payment.reconciliation.resolved", map[string]any{
		"event_id":           "evt-l8-recon-refund",
		"item_id":            "recon-1",
		"provider_tx_id":     "VQR-999",
		"action":             "REFUND",
		"actual_amount_vnd":  199000,
		"refund_id":          "ref-l8-1",
		"order_id":           "ord-l8-1",
		"order_code":         "NM-20261212-L801",
		"user_id":            "buyer-1",
		"storefront_shop_id": "shop-1",
	})

	if len(repo.notifs) != 1 || len(mail.sent) != 1 {
		t.Fatalf("L8: expected 1 in-app + 1 email, got notifs=%d mails=%d", len(repo.notifs), len(mail.sent))
	}
	if repo.notifs[0].Title != "Đang hoàn tiền" {
		t.Errorf("L8: in-app title = %q, want 'Đang hoàn tiền'", repo.notifs[0].Title)
	}
	wantBody := "Đang hoàn tiền 199.000₫ cho đơn hàng NM-20261212-L801."
	if repo.notifs[0].Body != wantBody {
		t.Errorf("L8: in-app body = %q, want %q", repo.notifs[0].Body, wantBody)
	}
	if strings.Contains(mail.sent[0].Subject, "Đã hoàn tiền") || strings.Contains(mail.sent[0].Body, "Đã hoàn tiền") {
		t.Errorf("L8: reconciliation REFUND must NOT say 'Đã hoàn tiền' while refund is pending: subj=%q body=%q", mail.sent[0].Subject, mail.sent[0].Body)
	}
	if !strings.Contains(mail.sent[0].Subject, "Đang hoàn tiền") || !strings.Contains(mail.sent[0].Body, wantBody) {
		t.Errorf("L8: reconciliation REFUND must say 'Đang hoàn tiền': subj=%q body=%q", mail.sent[0].Subject, mail.sent[0].Body)
	}
}

func TestCauChuP5_L10_VoucherExpiringAbsoluteOrEmptyLink(t *testing.T) {
	svc, repo, mail, _, _ := newCauChuTestService(t)

	// Case 1: Shop voucher (shop_id known with published site) -> absolute storefront link.
	sendJSONEvent(t, svc, "evt-l10-shop", "promotion.voucher_expiring", map[string]any{
		"user_id":    "buyer-1",
		"voucher_id": "vch-shop-1",
		"code":       "GIAM50K",
		"ends_at":    "2026-12-20T16:59:00Z",
		"shop_id":    "shop-1",
	})
	if len(repo.notifs) != 1 || len(mail.sent) != 1 {
		t.Fatalf("L10 shop voucher: want 1 notif + 1 email, got %d / %d", len(repo.notifs), len(mail.sent))
	}
	wantLink := "https://bach-dang.nexusmart.vn/account?tab=vouchers"
	if repo.notifs[0].Link != wantLink {
		t.Errorf("L10 shop voucher in-app link = %q, want %q", repo.notifs[0].Link, wantLink)
	}
	if mail.sent[0].FromName != "Xưởng Dệt Bạch Đằng" {
		t.Errorf("L10 shop voucher email FromName = %q, want 'Xưởng Dệt Bạch Đằng'", mail.sent[0].FromName)
	}
	if mail.sent[0].Subject != "Mã giảm giá GIAM50K sắp hết hạn" {
		t.Errorf("L10 shop voucher email Subject = %q, want 'Mã giảm giá GIAM50K sắp hết hạn' (no NexusMart prefix)", mail.sent[0].Subject)
	}
	if !strings.Contains(mail.sent[0].Body, wantLink) {
		t.Errorf("L10 shop voucher email missing link %q: %q", wantLink, mail.sent[0].Body)
	}

	// Case 2: Voucher without resolvable shop site -> empty link (NEVER relative /account?tab=vouchers)
	// and platform email Subject retains "NexusMart - " prefix.
	sendJSONEvent(t, svc, "evt-l10-nosite", "promotion.voucher_expiring", map[string]any{
		"user_id":    "buyer-1",
		"voucher_id": "vch-nosite-1",
		"code":       "GIAM20K",
		"ends_at":    "2026-12-20T16:59:00Z",
	})
	if len(repo.notifs) != 2 || len(mail.sent) != 2 {
		t.Fatalf("L10 no-site voucher: want 2nd notif + 2nd email, got %d / %d", len(repo.notifs), len(mail.sent))
	}
	if repo.notifs[1].Link != "" {
		t.Errorf("L10 no-site voucher link = %q, want empty string (must not use relative /account?tab=vouchers)", repo.notifs[1].Link)
	}
	if mail.sent[1].FromName != "" {
		t.Errorf("L10 platform voucher email FromName = %q, want empty (default NexusMart sender)", mail.sent[1].FromName)
	}
	if mail.sent[1].Subject != "NexusMart - Mã giảm giá GIAM20K sắp hết hạn" {
		t.Errorf("L10 platform voucher email Subject = %q, want 'NexusMart - Mã giảm giá GIAM20K sắp hết hạn'", mail.sent[1].Subject)
	}
}

func TestCauChuP5_L2_SpecialCases(t *testing.T) {
	t.Run("multi-shop VietQR checkout sends 1 pending + 1 confirmed per sub-order and 0 from payment.succeeded", func(t *testing.T) {
		svc, repo, mail, _, _ := newCauChuTestService(t)
		sendJSONEvent(t, svc, "evt-ms-c1", "order.created", map[string]any{
			"checkout_group_id":  "grp-ms-1",
			"order_id":           "ord-ms-1",
			"order_code":         "NM-MS-1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  200000,
		})
		sendJSONEvent(t, svc, "evt-ms-c2", "order.created", map[string]any{
			"checkout_group_id":  "grp-ms-1",
			"order_id":           "ord-ms-2",
			"order_code":         "NM-MS-2",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-2",
			"storefront_shop_id": "shop-2",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  300000,
		})
		sendJSONEvent(t, svc, "evt-ms-pay", "payment.succeeded", map[string]any{
			"payment_id":     "pay-ms-1",
			"order_group_id": "grp-ms-1",
			"order_id":       "grp-ms-1",
			"user_id":        "buyer-1",
			"amount_vnd":     500000,
			"method":         "VIETQR",
		})
		sendJSONEvent(t, svc, "evt-ms-ok1", "order.confirmed", map[string]any{
			"checkout_group_id":  "grp-ms-1",
			"order_id":           "ord-ms-1",
			"order_code":         "NM-MS-1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  200000,
		})
		sendJSONEvent(t, svc, "evt-ms-ok2", "order.confirmed", map[string]any{
			"checkout_group_id":  "grp-ms-1",
			"order_id":           "ord-ms-2",
			"order_code":         "NM-MS-2",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-2",
			"storefront_shop_id": "shop-2",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  300000,
		})

		buyerMails, s1Mails, s2Mails := 0, 0, 0
		for _, m := range mail.sent {
			switch m.To {
			case "buyer@nexusmart.local":
				buyerMails++
			case "seller@nexusmart.local":
				s1Mails++
			case "seller2@nexusmart.local":
				s2Mails++
			}
		}
		if buyerMails != 4 || s1Mails != 1 || s2Mails != 1 {
			t.Fatalf("multi-shop emails mismatch: buyer=%d s1=%d s2=%d, want 4/1/1", buyerMails, s1Mails, s2Mails)
		}
		buyerNotifs := 0
		for _, n := range repo.notifs {
			if n.UserID == "buyer-1" {
				buyerNotifs++
			}
		}
		if buyerNotifs != 4 {
			t.Fatalf("multi-shop buyer in-app count = %d, want 4", buyerNotifs)
		}
	})

	t.Run("retry payment / switch VietQR to COD suppresses superseded payment.expired", func(t *testing.T) {
		svc, _, mail, _, _ := newCauChuTestService(t)
		sendJSONEvent(t, svc, "evt-sw-c", "order.created", map[string]any{
			"checkout_group_id":  "grp-sw-1",
			"order_id":           "ord-sw-1",
			"order_code":         "NM-SW-1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  180000,
		})
		sendJSONEvent(t, svc, "evt-sw-exp", "payment.expired", map[string]any{
			"payment_id":     "pay-sw-old",
			"order_group_id": "grp-sw-1",
			"order_id":       "ord-sw-1",
			"user_id":        "buyer-1",
		})
		sendJSONEvent(t, svc, "evt-sw-cod", "order.confirmed", map[string]any{
			"checkout_group_id":  "grp-sw-1",
			"order_id":           "ord-sw-1",
			"order_code":         "NM-SW-1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "COD",
			"total_payable_vnd":  180000,
		})
		buyerMails := 0
		for _, m := range mail.sent {
			if m.To == "buyer@nexusmart.local" {
				buyerMails++
			}
		}
		if buyerMails != 2 {
			t.Fatalf("switch VietQR->COD want 2 buyer emails (pending + confirmed), got %d", buyerMails)
		}
	})

	t.Run("0-VND order suppresses order.created pending notice and sends order.confirmed only", func(t *testing.T) {
		svc, repo, mail, _, _ := newCauChuTestService(t)
		sendJSONEvent(t, svc, "evt-0-c", "order.created", map[string]any{
			"order_id":           "ord-zero-1",
			"order_code":         "NM-ZERO-1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  0,
		})
		if _, cached := repo.participants["ord-zero-1"]; !cached {
			t.Fatalf("0-VND order.created must still cache order_participants")
		}
		if len(repo.notifs) != 0 || len(mail.sent) != 0 {
			t.Fatalf("0-VND order.created must not send pending-payment notice, got notifs=%d mails=%d", len(repo.notifs), len(mail.sent))
		}
		sendJSONEvent(t, svc, "evt-0-ok", "order.confirmed", map[string]any{
			"order_id":           "ord-zero-1",
			"order_code":         "NM-ZERO-1",
			"buyer_id":           "buyer-1",
			"shop_id":            "shop-1",
			"storefront_shop_id": "shop-1",
			"payment_method":     "VIETQR",
			"total_payable_vnd":  0,
		})
		buyerMails := 0
		for _, m := range mail.sent {
			if m.To == "buyer@nexusmart.local" {
				buyerMails++
			}
		}
		if buyerMails != 1 {
			t.Fatalf("0-VND order.confirmed want 1 buyer email, got %d", buyerMails)
		}
	})

	t.Run("address-surcharge payment.succeeded and payment.expired remain active for buyer", func(t *testing.T) {
		svc, repo, mail, _, _ := newCauChuTestService(t)
		sendJSONEvent(t, svc, "evt-sur-paid", "payment.succeeded", map[string]any{
			"payment_id":     "pay-sur-1",
			"order_id":       "address-surcharge:intent-1",
			"order_group_id": "address-surcharge:intent-1",
			"user_id":        "buyer-1",
			"amount_vnd":     25000,
			"method":         "ZALOPAY",
		})
		sendJSONEvent(t, svc, "evt-sur-exp", "payment.expired", map[string]any{
			"payment_id":     "pay-sur-2",
			"order_id":       "address-surcharge:intent-2",
			"order_group_id": "address-surcharge:intent-2",
			"user_id":        "buyer-1",
		})
		if len(repo.notifs) != 2 || len(mail.sent) != 2 {
			t.Fatalf("address-surcharge want 2 notifs + 2 emails, got %d / %d", len(repo.notifs), len(mail.sent))
		}
		if !strings.Contains(mail.sent[0].Body, "25.000₫") || !strings.Contains(mail.sent[0].Body, "Ví ZaloPay") || !strings.Contains(mail.sent[0].Body, "phụ phí") {
			t.Errorf("address-surcharge paid email mismatch: %q", mail.sent[0].Body)
		}
		if !strings.Contains(mail.sent[1].Body, "phụ phí") || strings.Contains(mail.sent[1].Body, "action=reorder") {
			t.Errorf("address-surcharge expired email mismatch: %q", mail.sent[1].Body)
		}
	})
}

func TestCauChuP5_C1_SenderFromNameAndSubjectPrefixRules(t *testing.T) {
	svc, _, mail, _, _ := newCauChuTestService(t)

	// Buyer order email with known shop -> FromName == shop name, no "NexusMart - " prefix, no prepended shop line.
	sendJSONEvent(t, svc, "evt-c1-confirmed", "order.confirmed", map[string]any{
		"order_id":           "ord-c1-1",
		"order_code":         "NM-C1-01",
		"buyer_id":           "buyer-1",
		"shop_id":            "shop-1",
		"storefront_shop_id": "shop-1",
		"payment_method":     "COD",
		"total_payable_vnd":  120000,
	})
	if len(mail.sent) != 2 {
		t.Fatalf("expected buyer+seller emails, got %d", len(mail.sent))
	}
	buyerMail, sellerMail := mail.sent[0], mail.sent[1]
	if buyerMail.To != "buyer@nexusmart.local" || sellerMail.To != "seller@nexusmart.local" {
		t.Fatalf("unexpected recipients: %+v", mail.sent)
	}
	if buyerMail.FromName != "Xưởng Dệt Bạch Đằng" {
		t.Errorf("C1 buyer FromName = %q, want 'Xưởng Dệt Bạch Đằng'", buyerMail.FromName)
	}
	if strings.HasPrefix(buyerMail.Subject, "NexusMart - ") {
		t.Errorf("C1 buyer subject must not start with 'NexusMart - ': %q", buyerMail.Subject)
	}
	if strings.HasPrefix(strings.TrimSpace(buyerMail.Body), "Xưởng Dệt Bạch Đằng") {
		t.Errorf("C1 must not prepend shop name line to body: %q", buyerMail.Body)
	}
	if sellerMail.FromName != "NexusMart" {
		t.Errorf("C1 seller FromName = %q, want 'NexusMart'", sellerMail.FromName)
	}
	if strings.HasPrefix(sellerMail.Subject, "NexusMart - ") {
		t.Errorf("C1 seller order subject must not start with 'NexusMart - ': %q", sellerMail.Subject)
	}

	// Buyer email when shop name cannot be resolved -> fallback FromName = "NexusMart".
	before := len(mail.sent)
	sendJSONEvent(t, svc, "evt-c1-unknown-shop", "order.delivered", map[string]any{
		"order_id":   "ord-c1-unk",
		"order_code": "NM-C1-UNK",
		"buyer_id":   "buyer-1",
		"shop_id":    "shop-unknown",
	})
	if len(mail.sent)-before != 1 {
		t.Fatalf("expected 1 buyer email for unknown shop, got %d", len(mail.sent)-before)
	}
	if mail.sent[before].FromName != "NexusMart" {
		t.Errorf("C1 unknown-shop buyer FromName = %q, want fallback 'NexusMart'", mail.sent[before].FromName)
	}

	// Account emails preserve existing FromName=="" and existing Subjects.
	before = len(mail.sent)
	sendJSONEvent(t, svc, "evt-c1-otp", "user.registered", map[string]any{
		"user_id": "buyer-1", "email": "buyer@nexusmart.local", "full_name": "An", "otp": "123456", "expires_at": "2026-12-12T10:00:00Z",
	})
	sendJSONEvent(t, svc, "evt-c1-reset", "user.password_reset_requested", map[string]any{
		"user_id": "buyer-1", "email": "buyer@nexusmart.local", "full_name": "An", "reset_token": "tok-1", "expires_at": "2026-12-12T10:00:00Z",
	})
	sendJSONEvent(t, svc, "evt-c1-pwchg", "user.password_changed", map[string]any{
		"user_id": "buyer-1", "changed_at": "2026-12-12T10:00:00Z", "via": "change",
	})
	sendJSONEvent(t, svc, "evt-c1-emailchg", "user.email_otp_requested", map[string]any{
		"user_id": "buyer-1", "new_email": "new@nexusmart.local", "full_name": "An", "otp": "654321", "expires_at": "2026-12-12T10:00:00Z",
	})
	sendJSONEvent(t, svc, "evt-c1-bankotp", "user.shop_bank_account_otp", map[string]any{
		"user_id": "seller-1", "shop_id": "shop-1", "email": "seller@nexusmart.local", "full_name": "Chủ shop", "otp": "999888", "expires_at": "2026-12-12T10:00:00Z",
	})
	wantAccountSubjects := []string{
		"NexusMart - Mã xác thực tài khoản",
		"NexusMart - Đặt lại mật khẩu tài khoản",
		"Mật khẩu tài khoản NexusMart đã được thay đổi",
		"NexusMart - Mã xác thực thay đổi địa chỉ email",
		"NexusMart - Mã xác thực tài khoản ngân hàng cửa hàng",
	}
	if got := len(mail.sent) - before; got != len(wantAccountSubjects) {
		t.Fatalf("C1 account emails count = %d, want %d", got, len(wantAccountSubjects))
	}
	for i, m := range mail.sent[before:] {
		if m.FromName != "" {
			t.Errorf("C1 account email %q must keep default sender (empty FromName), got %q", m.Subject, m.FromName)
		}
		if m.Subject != wantAccountSubjects[i] {
			t.Errorf("C1 account email[%d] Subject = %q, want %q", i, m.Subject, wantAccountSubjects[i])
		}
	}
}

func TestCauChuP5_C2_AllSellerEmailsCarrySingleAbsoluteLink(t *testing.T) {
	svc, repo, mail, _, _ := newCauChuTestService(t)
	repo.participants["ord-c2-1"] = store.OrderParticipant{
		OrderID:          "ord-c2-1",
		BuyerID:          "buyer-1",
		ShopID:           "shop-1",
		OrderCode:        "NM-C2-01",
		StorefrontShopID: "shop-1",
	}

	cases := []struct {
		name      string
		eventID   string
		eventType string
		payload   map[string]any
		wantURL   string
	}{
		{
			name:      "order.confirmed -> /seller/orders/<id>",
			eventID:   "evt-c2-ord-conf",
			eventType: "order.confirmed",
			payload: map[string]any{
				"order_id": "ord-c2-1", "order_code": "NM-C2-01", "buyer_id": "buyer-1", "shop_id": "shop-1", "payment_method": "COD", "total_payable_vnd": 100000,
			},
			wantURL: "https://nexusmart.vn/seller/orders/ord-c2-1",
		},
		{
			name:      "order.address_updated -> /seller/orders/<id>",
			eventID:   "evt-c2-ord-addr",
			eventType: "order.address_updated",
			payload: map[string]any{
				"order_id": "ord-c2-1", "order_code": "NM-C2-01", "buyer_id": "buyer-1", "shop_id": "shop-1",
				"old_province_name": "Hà Nội", "new_province_name": "TP.HCM", "shipment_recreated": true,
			},
			wantURL: "https://nexusmart.vn/seller/orders/ord-c2-1",
		},
		{
			name:      "order.cancelled -> /seller/orders/<id>",
			eventID:   "evt-c2-ord-cancel",
			eventType: "order.cancelled",
			payload: map[string]any{
				"order_id": "ord-c2-1", "order_code": "NM-C2-01", "buyer_id": "buyer-1", "shop_id": "shop-1", "reason": "Khách đổi ý",
			},
			wantURL: "https://nexusmart.vn/seller/orders/ord-c2-1",
		},
		{
			name:      "order.return_updated -> /seller/returns",
			eventID:   "evt-c2-ret",
			eventType: "order.return_updated",
			payload: map[string]any{
				"return_request_id": "rr-c2-1", "order_id": "ord-c2-1", "order_code": "NM-C2-01", "buyer_id": "buyer-1", "shop_id": "shop-1", "status": "PENDING",
			},
			wantURL: "https://nexusmart.vn/seller/returns",
		},
		{
			name:      "shipment.updated FORWARD -> /seller/orders/<id>",
			eventID:   "evt-c2-ship-fwd",
			eventType: "shipment.updated",
			payload: map[string]any{
				"shipment_id": "sh-c2-1", "order_id": "ord-c2-1", "shop_id": "shop-1", "tracking_code": "GHN-C2", "status": "failed", "direction": "FORWARD",
			},
			wantURL: "https://nexusmart.vn/seller/orders/ord-c2-1",
		},
		{
			name:      "shipment.updated RETURN -> /seller/returns",
			eventID:   "evt-c2-ship-ret",
			eventType: "shipment.updated",
			payload: map[string]any{
				"shipment_id": "sh-c2-2", "order_id": "ord-c2-1", "shop_id": "shop-1", "tracking_code": "GHN-RET-C2", "status": "failed", "direction": "RETURN",
			},
			wantURL: "https://nexusmart.vn/seller/returns",
		},
		{
			name:      "shipment.create_failed -> /seller/orders/<id>",
			eventID:   "evt-c2-ship-fail",
			eventType: "shipment.create_failed",
			payload: map[string]any{
				"order_id": "ord-c2-1", "order_code": "NM-C2-01", "shop_id": "shop-1", "reason": "Lỗi kết nối hãng vận chuyển",
			},
			wantURL: "https://nexusmart.vn/seller/orders/ord-c2-1",
		},
		{
			name:      "product.reviewed -> /seller/products/<id>",
			eventID:   "evt-c2-prod",
			eventType: "product.reviewed",
			payload: map[string]any{
				"product_id": "prod-c2-9", "shop_id": "shop-1", "product_name": "Áo linen", "decision": "APPROVED",
			},
			wantURL: "https://nexusmart.vn/seller/products/prod-c2-9",
		},
		{
			name:      "user.shop_reviewed -> /seller",
			eventID:   "evt-c2-shop-rev",
			eventType: "user.shop_reviewed",
			payload: map[string]any{
				"shop_id": "shop-1", "owner_user_id": "seller-1", "shop_name": "Xưởng Dệt Bạch Đằng", "decision": "APPROVED",
			},
			wantURL: "https://nexusmart.vn/seller",
		},
		{
			name:      "user.shop_status_changed -> /seller",
			eventID:   "evt-c2-shop-st",
			eventType: "user.shop_status_changed",
			payload: map[string]any{
				"shop_id": "shop-1", "owner_user_id": "seller-1", "shop_name": "Xưởng Dệt Bạch Đằng", "from_status": "ACTIVE", "to_status": "SUSPENDED", "reason": "Vi phạm", "version": 2,
			},
			wantURL: "https://nexusmart.vn/seller",
		},
		{
			name:      "payment.payout_decided -> /seller/finance",
			eventID:   "evt-c2-payout",
			eventType: "payment.payout_decided",
			payload: map[string]any{
				"payout_id": "po-c2-1", "shop_id": "shop-1", "user_id": "seller-1", "amount_vnd": 500000, "decision": "APPROVED",
			},
			wantURL: "https://nexusmart.vn/seller/finance",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			before := len(mail.sent)
			sendJSONEvent(t, svc, tc.eventID, tc.eventType, tc.payload)
			var sellerEmails []int
			for i := before; i < len(mail.sent); i++ {
				if mail.sent[i].To == "seller@nexusmart.local" {
					sellerEmails = append(sellerEmails, i)
				}
			}
			if len(sellerEmails) != 1 {
				t.Fatalf("expected 1 seller email, got %d (%+v)", len(sellerEmails), mail.sent[before:])
			}
			m := mail.sent[sellerEmails[0]]
			if m.FromName != "NexusMart" {
				t.Errorf("seller email FromName = %q, want 'NexusMart'", m.FromName)
			}
			if strings.Count(m.Body, "https://nexusmart.vn/") != 1 {
				t.Errorf("seller email must contain strictly 1 absolute link, got:\n%s", m.Body)
			}
			if !strings.Contains(m.Body, tc.wantURL) {
				t.Errorf("seller email missing link %q, got:\n%s", tc.wantURL, m.Body)
			}
		})
	}
}

func TestCauChuP5_C3_RefundDetailsWithoutFabricatedETA(t *testing.T) {
	svc, repo, mail, _, _ := newCauChuTestService(t)
	repo.participants["ord-c3-1"] = store.OrderParticipant{
		OrderID: "ord-c3-1", BuyerID: "buyer-1", ShopID: "shop-1", OrderCode: "NM-C3-01", StorefrontShopID: "shop-1",
	}

	// 1. payment.refunded with method
	sendJSONEvent(t, svc, "evt-c3-ref-method", "payment.refunded", map[string]any{
		"refund_id": "ref-c3-1", "payment_id": "pay-c3-1", "order_id": "ord-c3-1",
		"user_id": "buyer-1", "amount_vnd": 250000, "method": "ZALOPAY",
	})
	if !strings.Contains(mail.sent[0].Body, "250.000₫") || !strings.Contains(mail.sent[0].Body, "về Ví ZaloPay") {
		t.Errorf("C3 payment.refunded with method mismatch: %q", mail.sent[0].Body)
	}

	// 2. payment.refund_settled BANK_TRANSFER vs ZALOPAY
	sendJSONEvent(t, svc, "evt-c3-settled-bank", "payment.refund_settled", map[string]any{
		"refund_id": "ref-c3-2", "payment_id": "pay-c3-2", "order_id": "ord-c3-1",
		"user_id": "buyer-1", "amount_vnd": 310000, "method": "BANK_TRANSFER",
	})
	if !strings.Contains(mail.sent[1].Body, "310.000₫") || !strings.Contains(mail.sent[1].Body, "tài khoản ngân hàng") {
		t.Errorf("C3 payment.refund_settled BANK_TRANSFER mismatch: %q", mail.sent[1].Body)
	}

	// 3. order.return_updated REFUNDED with optional refund_amount_vnd + refund_method
	before := len(mail.sent)
	sendJSONEvent(t, svc, "evt-c3-ret-refunded", "order.return_updated", map[string]any{
		"return_request_id": "rr-c3-1", "order_id": "ord-c3-2", "order_code": "NM-C3-02",
		"buyer_id": "buyer-1", "shop_id": "shop-1", "storefront_shop_id": "shop-1",
		"status": "REFUNDED", "refund_amount_vnd": 420000, "refund_method": "ZALOPAY",
	})
	buyerMail := mail.sent[before]
	if !strings.Contains(buyerMail.Body, "420.000₫") || !strings.Contains(buyerMail.Body, "về Ví ZaloPay") {
		t.Errorf("C3 order.return_updated REFUNDED missing amount/method: %q", buyerMail.Body)
	}

	// Verify NO refund email fabricates arrival time.
	for _, m := range mail.sent {
		lower := strings.ToLower(m.Body)
		for _, banned := range []string{"ngày làm việc", "trong vòng", "24 giờ", "3-5 ngày"} {
			if strings.Contains(lower, banned) {
				t.Errorf("C3 refund email must not fabricate ETA (%q): %q", banned, m.Body)
			}
		}
	}
}

func TestCauChuP5_C6_C7_C8_CopyVoiceReasonDateAndGlossary(t *testing.T) {
	svc, repo, mail, _, _ := newCauChuTestService(t)

	// C6: No repetition "trả hàng/hoàn tiền ... hoàn tiền" in the same sentence across return statuses.
	for _, st := range []string{"PENDING", "AWAITING_SHIPMENT", "IN_TRANSIT", "RECEIVED", "REJECTED", "ESCALATED", "EVIDENCE_REQUESTED", "REFUNDING", "REFUNDED"} {
		for _, approval := range []string{"", "PENDING_APPROVAL", "APPROVED"} {
			if st != "REFUNDING" && approval != "" {
				continue
			}
			bT, bB, bS, sT, sB, sS := formatReturnMessages(returnUpdatedPayload{
				OrderCode:            "NM-C6-01",
				Status:               st,
				RefundApprovalStatus: approval,
			}, "NM-C6-01")
			for _, text := range []string{bT, bB, bS, sT, sB, sS} {
				for _, sent := range strings.Split(text, ".") {
					idx := strings.Index(strings.ToLower(sent), "trả hàng/hoàn tiền")
					if idx >= 0 {
						rest := strings.ToLower(sent[idx+len("trả hàng/hoàn tiền"):])
						if strings.Contains(rest, "hoàn tiền") {
							t.Errorf("C6 repetition in status=%s approval=%s: %q", st, approval, sent)
						}
					}
				}
			}
		}
	}

	// C7: Seller notifications use "cửa hàng", never "của bạn" / "đến bạn".
	for _, st := range []string{"IN_TRANSIT", "RECEIVED", "REJECTED"} {
		_, _, _, sT, sB, sS := formatReturnMessages(returnUpdatedPayload{
			OrderCode: "NM-C7-01",
			Status:    st,
		}, "NM-C7-01")
		combined := strings.ToLower(sT + " " + sB + " " + sS)
		if strings.Contains(combined, "của bạn") || strings.Contains(combined, "bạn đã từ chối") {
			t.Errorf("C7 seller return status=%s used second-person 'bạn': %q", st, combined)
		}
	}

	// C7: System notes suppressed from "Lý do:", user reasons preserved with trailing period.
	before := len(repo.notifs)
	sendJSONEvent(t, svc, "evt-c7-sysnote", "order.return_updated", map[string]any{
		"return_request_id": "rr-c7-sys", "order_id": "ord-c7-1", "order_code": "NM-C7-01",
		"buyer_id": "buyer-1", "shop_id": "shop-1", "status": "RECEIVED",
		"reason": "Seller confirmed returned goods received in good condition",
	})
	for _, n := range repo.notifs[before:] {
		if strings.Contains(n.Body, "Lý do:") {
			t.Errorf("C7 system note must not appear after 'Lý do:': %q", n.Body)
		}
	}

	before = len(repo.notifs)
	sendJSONEvent(t, svc, "evt-c7-userreason", "order.return_updated", map[string]any{
		"return_request_id": "rr-c7-usr", "order_id": "ord-c7-2", "order_code": "NM-C7-02",
		"buyer_id": "buyer-1", "shop_id": "shop-1", "status": "REJECTED",
		"reason": "Sản phẩm đã qua sử dụng",
	})
	for _, n := range repo.notifs[before:] {
		if !strings.Contains(n.Body, "Lý do: Sản phẩm đã qua sử dụng.") {
			t.Errorf("C7 user reason must be printed with trailing period: %q", n.Body)
		}
	}

	// C7: order.completed uses shop name when available, falls back to "cửa hàng" (never "NexusMart").
	before = len(mail.sent)
	sendJSONEvent(t, svc, "evt-c7-comp-shop", "order.completed", map[string]any{
		"order_id": "ord-c7-3", "order_code": "NM-C7-03", "buyer_id": "buyer-1", "shop_id": "shop-1", "storefront_shop_id": "shop-1",
	})
	if !strings.Contains(mail.sent[before].Body, "Cảm ơn bạn đã mua sắm tại Xưởng Dệt Bạch Đằng.") {
		t.Errorf("C7 order.completed with known shop must thank using shop name: %q", mail.sent[before].Body)
	}
	before = len(mail.sent)
	sendJSONEvent(t, svc, "evt-c7-comp-fallback", "order.completed", map[string]any{
		"order_id": "ord-c7-4", "order_code": "NM-C7-04", "buyer_id": "buyer-1", "shop_id": "shop-unknown", "storefront_shop_id": "shop-unknown",
	})
	if !strings.Contains(mail.sent[before].Body, "Cảm ơn bạn đã mua sắm tại cửa hàng.") || strings.Contains(mail.sent[before].Body, "NexusMart") {
		t.Errorf("C7 order.completed fallback must say 'cửa hàng' (never NexusMart): %q", mail.sent[before].Body)
	}

	// C7: buyer order.returned never says "hoàn về kho" / "kho cửa hàng".
	before = len(mail.sent)
	sendJSONEvent(t, svc, "evt-c7-returned", "order.returned", map[string]any{
		"order_id": "ord-c7-5", "order_code": "NM-C7-05", "buyer_id": "buyer-1", "shop_id": "shop-1", "storefront_shop_id": "shop-1",
	})
	if strings.Contains(mail.sent[before].Subject+mail.sent[before].Body, "hoàn về kho") || strings.Contains(mail.sent[before].Body, "kho cửa hàng") {
		t.Errorf("C7 buyer order.returned leaked warehouse jargon: subj=%q body=%q", mail.sent[before].Subject, mail.sent[before].Body)
	}

	// order.cancelled (buyer & seller): both titles/subjects use "Đơn hàng X đã hủy",
	// and seller body omits "của cửa hàng" ("Đơn hàng X đã hủy. Lý do: ...").
	beforeN, beforeM := len(repo.notifs), len(mail.sent)
	sendJSONEvent(t, svc, "evt-c7-cancelled", "order.cancelled", map[string]any{
		"order_id": "ord-c7-6", "order_code": "NM-C7-06", "buyer_id": "buyer-1", "shop_id": "shop-1",
		"storefront_shop_id": "shop-1", "reason": "Đổi ý không mua nữa",
	})
	if len(repo.notifs)-beforeN != 2 || len(mail.sent)-beforeM != 2 {
		t.Fatalf("order.cancelled want 2 in-app + 2 emails (buyer+seller), got %d / %d", len(repo.notifs)-beforeN, len(mail.sent)-beforeM)
	}
	wantCancelTitle := "Đơn hàng NM-C7-06 đã hủy"
	wantCancelBody := "Đơn hàng NM-C7-06 đã hủy. Lý do: Đổi ý không mua nữa."
	for _, n := range repo.notifs[beforeN:] {
		if n.Title != wantCancelTitle {
			t.Errorf("order.cancelled in-app (%s) title = %q, want %q", n.UserID, n.Title, wantCancelTitle)
		}
		if n.Body != wantCancelBody || strings.Contains(n.Body, "của cửa hàng") {
			t.Errorf("order.cancelled in-app (%s) body = %q, want %q", n.UserID, n.Body, wantCancelBody)
		}
	}
	for _, m := range mail.sent[beforeM:] {
		if m.Subject != wantCancelTitle {
			t.Errorf("order.cancelled email (%s) subject = %q, want %q", m.To, m.Subject, wantCancelTitle)
		}
		if !strings.HasPrefix(m.Body, wantCancelBody) || strings.Contains(m.Body, "của cửa hàng") || strings.Contains(m.Body, "Người mua đã hủy") {
			t.Errorf("order.cancelled email (%s) body = %q, want prefix %q without 'của cửa hàng'", m.To, m.Body, wantCancelBody)
		}
	}

	// C8: Date format 15:04, 02/01/2006 (no GMT+7).
	if got := formatVietnamTime("2026-12-12T08:05:00Z"); got != "15:05, 12/12/2026" {
		t.Errorf("C8 formatVietnamTime = %q, want '15:05, 12/12/2026'", got)
	}
}
