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

func TestTurn19Item3_LocalizeReasonTableAndSuppression(t *testing.T) {
	cases := []struct {
		name      string
		in        string
		want      string
		forbidden []string
	}{
		{
			name:      "Order return refund",
			in:        "Order return refund",
			want:      "Hoàn tiền trả hàng cho đơn hàng",
			forbidden: []string{"Order", "refund"},
		},
		{
			name:      "Order returned to seller",
			in:        "Order returned to seller",
			want:      "Đơn hàng đã hoàn về cửa hàng",
			forbidden: []string{"Order", "seller"},
		},
		{
			name:      "Checkout group orders cancelled",
			in:        "Checkout group orders cancelled",
			want:      "Đơn hàng trong nhóm thanh toán đã hủy",
			forbidden: []string{"Checkout", "cancelled"},
		},
		{
			name:      "Retry payment DB sync conflict",
			in:        "Retry payment DB sync conflict",
			want:      "Giao dịch thanh toán cần đồng bộ lại",
			forbidden: []string{"Retry", "DB", "conflict"},
		},
		{
			name:      "Payment succeeded with tx ID hides tx ID",
			in:        "Payment succeeded (NM65D26E5121:5ac8378c-16d9-4567-9902-89af6c884e4d)",
			want:      "Thanh toán thành công",
			forbidden: []string{"Payment", "NM65D26E5121", "5ac8378c"},
		},
		{
			name:      "Late payment succeeded for superseded checkout payment",
			in:        "Late payment succeeded for superseded checkout payment",
			want:      "Thanh toán muộn cho giao dịch đã được thay thế",
			forbidden: []string{"Late", "superseded"},
		},
		{
			name:      "Payment expired",
			in:        "Payment expired",
			want:      "Quá thời hạn thanh toán",
			forbidden: []string{"Payment", "expired"},
		},
		{
			name:      "provider_tx_id_collision is translated",
			in:        "provider_tx_id_collision",
			want:      "Giao dịch không thành công",
			forbidden: []string{"provider_tx_id_collision"},
		},
		{
			name:      "insufficient_funds",
			in:        "insufficient_funds",
			want:      "Số dư tài khoản không đủ",
			forbidden: []string{"insufficient"},
		},
		{
			name:      "amount_mismatch",
			in:        "amount_mismatch",
			want:      "Số tiền thanh toán không khớp với đơn hàng",
			forbidden: []string{"amount_mismatch"},
		},
		{
			name:      "late_payment_after_expired_or_cancelled",
			in:        "late_payment_after_expired_or_cancelled",
			want:      "Thanh toán muộn sau khi đơn hàng đã hết hạn hoặc đã hủy",
			forbidden: []string{"late_payment"},
		},
		{
			name: "unaccented Vietnamese user/seller reason is preserved",
			in:   "khong dung mo ta",
			want: "khong dung mo ta",
		},
		{
			name: "accented Vietnamese reason is preserved",
			in:   "Sản phẩm lỗi",
			want: "Sản phẩm lỗi",
		},
		{
			name:      "unknown snake_case technical code is suppressed",
			in:        "some_new_code",
			want:      "",
			forbidden: []string{"some_new_code"},
		},
		{
			name:      "unknown uppercase snake/kebab provider error code is suppressed",
			in:        "PROVIDER_ERR_502",
			want:      "",
			forbidden: []string{"PROVIDER"},
		},
		{
			name:      "unknown colon/dot technical code is suppressed",
			in:        "gateway.err:timeout-504",
			want:      "",
			forbidden: []string{"gateway"},
		},
		{
			name:      "system English prefix with parenthesized tx code is suppressed",
			in:        "Payment declined (SEED-ACT-PAY-9999)",
			want:      "",
			forbidden: []string{"SEED-ACT-PAY", "Payment"},
		},
		{
			name:      "Admin rejected return dispute with technical code suffix drops suffix",
			in:        "Admin rejected return dispute (internal_code_42)",
			want:      "Quản trị viên từ chối khiếu nại trả hàng/hoàn tiền",
			forbidden: []string{"internal_code_42", "Admin"},
		},
		{
			name: "Admin rejected return dispute with unaccented Vietnamese note keeps note",
			in:   "Admin rejected return dispute (khong du bang chung)",
			want: "Quản trị viên từ chối khiếu nại trả hàng/hoàn tiền (khong du bang chung)",
		},
		{
			name:      "reason leaking raw UUID is suppressed",
			in:        "Lỗi đồng bộ 5ac8378c-16d9-4567-9902-89af6c884e4d",
			want:      "",
			forbidden: []string{"5ac8378c"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := localizeReason(tc.in)
			if got != tc.want {
				t.Errorf("localizeReason(%q) = %q, want %q", tc.in, got, tc.want)
			}
			for _, bad := range tc.forbidden {
				if strings.Contains(got, bad) {
					t.Errorf("localizeReason(%q) = %q leaked %q", tc.in, got, bad)
				}
			}
		})
	}
}

func TestTurn19Item3_AllReasonCallSitesInAppAndEmail(t *testing.T) {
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
	ctx := context.Background()

	repo.participants["ord-1"] = store.OrderParticipant{
		OrderID:   "ord-1",
		BuyerID:   "buyer-1",
		ShopID:    "shop-1",
		OrderCode: "NM-20261202-0001",
	}

	t.Run("payment.refunded translates 'Order return refund' in both in-app and email", func(t *testing.T) {
		beforeNotifs := len(repo.notifs)
		beforeMails := len(mail.sent)
		raw, _ := json.Marshal(map[string]any{
			"refund_id":  "ref-1",
			"payment_id": "pay-1",
			"order_id":   "ord-1",
			"user_id":    "buyer-1",
			"amount_vnd": 250000,
			"reason":     "Order return refund",
		})
		if _, err := svc.ProcessEvent(ctx, "payment.refunded", Envelope{
			EventID:   "evt-t19-refund-known",
			EventType: "payment.refunded",
			Payload:   raw,
		}); err != nil {
			t.Fatalf("ProcessEvent: %v", err)
		}
		n := repo.notifs[beforeNotifs]
		m := mail.sent[beforeMails]
		for _, text := range []string{n.Body, m.Body} {
			if !strings.Contains(text, "Lý do: Hoàn tiền trả hàng cho đơn hàng") {
				t.Errorf("expected localized Vietnamese reason, got %q", text)
			}
			if strings.Contains(text, "Order return refund") {
				t.Errorf("leaked English reason: %q", text)
			}
		}
	})

	t.Run("order.return_updated preserves unaccented Vietnamese seller reject note 'khong dung mo ta'", func(t *testing.T) {
		beforeNotifs := len(repo.notifs)
		beforeMails := len(mail.sent)
		raw, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-unaccent",
			"order_id":          "ord-1",
			"order_code":        "NM-20261202-0001",
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            "REJECTED",
			"reason":            "khong dung mo ta",
		})
		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-t19-ret-unaccent",
			EventType: "order.return_updated",
			Payload:   raw,
		}); err != nil {
			t.Fatalf("ProcessEvent: %v", err)
		}
		for _, n := range repo.notifs[beforeNotifs:] {
			if !strings.Contains(n.Body, "Lý do: khong dung mo ta.") {
				t.Errorf("in-app dropped unaccented Vietnamese reason: %q", n.Body)
			}
		}
		for _, m := range mail.sent[beforeMails:] {
			if !strings.Contains(m.Body, "Lý do: khong dung mo ta.") {
				t.Errorf("email dropped unaccented Vietnamese reason: %q", m.Body)
			}
		}
	})

	// Test every call site of localizeReason omits "Lý do:" when given a technical code, UUID, or system English paren code.
	suppressedCases := []struct {
		eventID   string
		eventType string
		payload   map[string]any
	}{
		{
			eventID:   "evt-t19-cancel-code",
			eventType: "order.cancelled",
			payload: map[string]any{
				"order_id":   "ord-1",
				"order_code": "NM-20261202-0001",
				"buyer_id":   "buyer-1",
				"shop_id":    "shop-1",
				"reason":     "some_new_code",
			},
		},
		{
			eventID:   "evt-t19-returned-uuid",
			eventType: "order.returned",
			payload: map[string]any{
				"order_id":   "ord-1",
				"order_code": "NM-20261202-0001",
				"buyer_id":   "buyer-1",
				"shop_id":    "shop-1",
				"reason":     "return sync 5ac8378c-16d9-4567-9902-89af6c884e4d",
			},
		},
		{
			eventID:   "evt-t19-payfail-code",
			eventType: "payment.failed",
			payload: map[string]any{
				"payment_id": "pay-2",
				"order_id":   "ord-1",
				"user_id":    "buyer-1",
				"reason":     "gateway_err_bank_502",
			},
		},
		{
			eventID:   "evt-t19-refund-paren",
			eventType: "payment.refunded",
			payload: map[string]any{
				"refund_id":  "ref-2",
				"payment_id": "pay-2",
				"order_id":   "ord-1",
				"user_id":    "buyer-1",
				"amount_vnd": 100000,
				"reason":     "Refund failed (VNP-REF-8812)",
			},
		},
		{
			eventID:   "evt-t19-retupd-code",
			eventType: "order.return_updated",
			payload: map[string]any{
				"return_request_id": "rr-1",
				"order_id":          "ord-1",
				"order_code":        "NM-20261202-0001",
				"buyer_id":          "buyer-1",
				"shop_id":           "shop-1",
				"status":            "REJECTED",
				"reason":            "reject_code_internal",
			},
		},
	}

	for _, tc := range suppressedCases {
		t.Run(tc.eventType+" omits 'Lý do:' for technical/UUID reason in in-app and email", func(t *testing.T) {
			beforeNotifs := len(repo.notifs)
			beforeMails := len(mail.sent)
			raw, _ := json.Marshal(tc.payload)
			if _, err := svc.ProcessEvent(ctx, tc.eventType, Envelope{
				EventID:   tc.eventID,
				EventType: tc.eventType,
				Payload:   raw,
			}); err != nil {
				t.Fatalf("ProcessEvent(%s): %v", tc.eventType, err)
			}
			if len(repo.notifs) <= beforeNotifs || len(mail.sent) <= beforeMails {
				t.Fatalf("expected both in-app and email generated for %s", tc.eventType)
			}
			for _, n := range repo.notifs[beforeNotifs:] {
				if strings.Contains(n.Body, "Lý do:") || strings.Contains(n.Body, tc.payload["reason"].(string)) {
					t.Errorf("%s in-app leaked raw/empty reason: %q", tc.eventType, n.Body)
				}
			}
			for _, m := range mail.sent[beforeMails:] {
				if strings.Contains(m.Body, "Lý do:") || strings.Contains(m.Body, tc.payload["reason"].(string)) {
					t.Errorf("%s email leaked raw/empty reason: %q", tc.eventType, m.Body)
				}
			}
		})
	}
}

func TestRun9Item2_ShipmentUpdatePrefixesLocalization(t *testing.T) {
	table := []struct {
		name      string
		in        string
		want      string
		forbidden []string
	}{
		{"Shipment update returned", "Shipment update: returned", "Cập nhật vận đơn: Đã hoàn về kho", []string{"Shipment", "returned"}},
		{"Shipment update delivered", "Shipment update: delivered", "Cập nhật vận đơn: Giao thành công", []string{"Shipment", "delivered"}},
		{"Shipment update failed", "Shipment update: failed", "Cập nhật vận đơn: Giao thất bại", []string{"Shipment", "failed"}},
		{"Shipment update delivering", "Shipment update: delivering", "Cập nhật vận đơn: Đang vận chuyển", []string{"Shipment", "delivering"}},
		{"Shipment update cancelled", "Shipment update: cancelled", "Cập nhật vận đơn: Đã hủy vận đơn", []string{"Shipment", "cancelled"}},
		{"Shipment update unknown status omitted", "Shipment update: custom_mystery_state", "", []string{"Shipment", "custom_mystery_state"}},
		{"Return shipment VN prefix delivered", "Cập nhật vận đơn trả hàng: delivered", "Cập nhật vận đơn trả hàng: Hàng trả đã về kho cửa hàng", []string{"delivered"}},
		{"Return shipment VN prefix returned", "Cập nhật vận đơn trả hàng: returned", "Cập nhật vận đơn trả hàng: Hàng trả đã hoàn lại người gửi", []string{"returned"}},
		{"Return shipment VN prefix failed", "Cập nhật vận đơn trả hàng: failed", "Cập nhật vận đơn trả hàng: Lấy hoặc giao hàng trả không thành công", []string{"failed"}},
		{"Return shipment VN prefix delivering", "Cập nhật vận đơn trả hàng: delivering", "Cập nhật vận đơn trả hàng: Hàng trả đang vận chuyển về cửa hàng", []string{"delivering"}},
		{"Return shipment VN prefix cancelled", "Cập nhật vận đơn trả hàng: cancelled", "Cập nhật vận đơn trả hàng: Đã hủy vận đơn trả hàng", []string{"cancelled"}},
		{"Return shipment VN prefix unknown status omitted", "Cập nhật vận đơn trả hàng: mystery_hold", "", []string{"mystery_hold"}},
		{"Return shipment EN prefix unknown status omitted", "Return shipment update: mystery_hold", "", []string{"Return", "mystery_hold"}},
	}
	for _, tc := range table {
		t.Run(tc.name, func(t *testing.T) {
			got := localizeReason(tc.in)
			if got != tc.want {
				t.Errorf("localizeReason(%q) = %q, want %q", tc.in, got, tc.want)
			}
			for _, bad := range tc.forbidden {
				if strings.Contains(got, bad) {
					t.Errorf("localizeReason(%q) = %q leaked %q", tc.in, got, bad)
				}
			}
		})
	}

	// End-to-end ProcessEvent verification on order.returned and order.return_updated.
	repo := newMemRepo()
	mail := &recordingMailer{}
	resolver := &stubUserResolver{
		emails:     map[string]string{"buyer-1": "buyer1@nexusmart.local", "seller-1": "seller1@nexusmart.local"},
		shopOwners: map[string]string{"shop-1": "seller-1"},
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx := context.Background()

	t.Run("order.returned with 'Shipment update: returned' translates in-app and email", func(t *testing.T) {
		beforeN, beforeM := len(repo.notifs), len(mail.sent)
		raw, _ := json.Marshal(map[string]any{
			"order_id":   "ord-r9-1",
			"order_code": "NM-20261202-R901",
			"buyer_id":   "buyer-1",
			"shop_id":    "shop-1",
			"reason":     "Shipment update: returned",
		})
		if _, err := svc.ProcessEvent(ctx, "order.returned", Envelope{EventID: "evt-r9-returned", EventType: "order.returned", Payload: raw}); err != nil {
			t.Fatalf("ProcessEvent: %v", err)
		}
		for _, text := range []string{repo.notifs[beforeN].Body, mail.sent[beforeM].Body} {
			if !strings.Contains(text, "Lý do: Cập nhật vận đơn: Đã hoàn về kho") {
				t.Errorf("expected translated shipment update reason, got %q", text)
			}
			if strings.Contains(text, "Shipment update") || strings.Contains(text, "returned") {
				t.Errorf("leaked raw English shipment update: %q", text)
			}
		}
	})

	t.Run("order.returned with unknown 'Shipment update: mystery_state' omits Lý do", func(t *testing.T) {
		beforeN, beforeM := len(repo.notifs), len(mail.sent)
		raw, _ := json.Marshal(map[string]any{
			"order_id":   "ord-r9-2",
			"order_code": "NM-20261202-R902",
			"buyer_id":   "buyer-1",
			"shop_id":    "shop-1",
			"reason":     "Shipment update: mystery_state",
		})
		if _, err := svc.ProcessEvent(ctx, "order.returned", Envelope{EventID: "evt-r9-returned-unk", EventType: "order.returned", Payload: raw}); err != nil {
			t.Fatalf("ProcessEvent: %v", err)
		}
		for _, text := range []string{repo.notifs[beforeN].Body, mail.sent[beforeM].Body} {
			if strings.Contains(text, "Lý do:") || strings.Contains(text, "mystery_state") {
				t.Errorf("unknown status must omit Lý do completely, got %q", text)
			}
		}
	})

	t.Run("order.return_updated with 'Cập nhật vận đơn trả hàng: delivered' translates in-app and email", func(t *testing.T) {
		beforeN, beforeM := len(repo.notifs), len(mail.sent)
		raw, _ := json.Marshal(map[string]any{
			"return_request_id": "rr-r9-1",
			"order_id":          "ord-r9-3",
			"order_code":        "NM-20261202-R903",
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            "RETURNED_TO_SELLER",
			"reason":            "Cập nhật vận đơn trả hàng: delivered",
		})
		if _, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{EventID: "evt-r9-retupd", EventType: "order.return_updated", Payload: raw}); err != nil {
			t.Fatalf("ProcessEvent: %v", err)
		}
		for _, text := range []string{repo.notifs[beforeN].Body, mail.sent[beforeM].Body} {
			if !strings.Contains(text, "Lý do: Cập nhật vận đơn trả hàng: Hàng trả đã về kho cửa hàng") {
				t.Errorf("expected translated return shipment status, got %q", text)
			}
			if strings.Contains(text, "delivered") {
				t.Errorf("leaked raw English status: %q", text)
			}
		}
	})
}

func TestManager07_OrderConfirmedSellerWording(t *testing.T) {
	repo := newMemRepo()
	mail := &recordingMailer{}
	resolver := &stubUserResolver{
		emails:     map[string]string{"buyer-m07": "buyer@nexusmart.local", "seller-m07": "seller@nexusmart.local"},
		shopOwners: map[string]string{"shop-m07": "seller-m07"},
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx := context.Background()

	for _, tc := range []struct {
		name   string
		evtID  string
		method string
	}{
		{"COD", "evt-m07-cod", "COD"},
		{"Online VietQR", "evt-m07-vietqr", "VIETQR"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			beforeN, beforeM := len(repo.notifs), len(mail.sent)
			raw, _ := json.Marshal(map[string]any{
				"order_id":          "ord-" + tc.evtID,
				"order_code":        "NM-20261202-" + tc.name,
				"buyer_id":          "buyer-m07",
				"shop_id":           "shop-m07",
				"payment_method":    tc.method,
				"total_payable_vnd": 350000,
			})
			if _, err := svc.ProcessEvent(ctx, "order.confirmed", Envelope{EventID: tc.evtID, EventType: "order.confirmed", Payload: raw}); err != nil {
				t.Fatalf("ProcessEvent: %v", err)
			}
			var foundSellerNotif bool
			for _, n := range repo.notifs[beforeN:] {
				if n.UserID != "seller-m07" {
					continue
				}
				foundSellerNotif = true
				if !strings.Contains(n.Body, "Vui lòng chuẩn bị hàng.") {
					t.Errorf("seller in-app body = %q, want 'Vui lòng chuẩn bị hàng.'", n.Body)
				}
				if strings.Contains(n.Body, "Vui lòng xác nhận và chuẩn bị hàng") {
					t.Errorf("seller in-app body still has old wording: %q", n.Body)
				}
			}
			if !foundSellerNotif {
				t.Fatalf("expected seller in-app notification for %s", tc.name)
			}
			var foundSellerEmail bool
			for _, m := range mail.sent[beforeM:] {
				if m.To != "seller@nexusmart.local" {
					continue
				}
				foundSellerEmail = true
				if !strings.Contains(m.Body, "Vui lòng chuẩn bị hàng.") || strings.Contains(m.Body, "Vui lòng xác nhận và chuẩn bị hàng") {
					t.Errorf("seller email body unexpected: %q", m.Body)
				}
			}
			if !foundSellerEmail {
				t.Fatalf("expected seller email for %s", tc.name)
			}
		})
	}
}
