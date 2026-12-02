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
