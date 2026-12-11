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

func b09ListNotifs(t *testing.T, repo *memRepo, userID string) []store.Notification {
	t.Helper()
	items, _, _, err := repo.ListNotifications(context.Background(), userID, "", false, 50, 0)
	if err != nil {
		t.Fatalf("ListNotifications(%s): %v", userID, err)
	}
	return items
}

func newB09ExchangeTestService() (*NotificationService, *memRepo, *recordingMailer) {
	repo := newMemRepo()
	mail := &recordingMailer{}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"buyer-ex":  "buyer-ex@nexusmart.local",
			"seller-ex": "seller-ex@nexusmart.local",
		},
		shopOwners: map[string]string{
			"shop-ex": "seller-ex",
		},
		shopNames: map[string]string{
			"shop-ex": "Cửa hàng Thời trang B09",
		},
		txChecker: &repo.inTx,
	}
	siteResolver := &stubSiteResolver{
		subdomains: map[string]string{"shop-ex": "thoi-trang-b09"},
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithSiteLinks(siteResolver, SiteLinkConfig{RootDomain: "nexusmart.vn"}))
	return svc, repo, mail
}

func TestR8_B09_ExchangeNotificationsPendingExchangedAndLegacyFallback(t *testing.T) {
	ctx := context.Background()

	t.Run("EXCHANGE_Pending_UsesExchangeWordingForBuyerAndSellerAndIsIdempotent", func(t *testing.T) {
		svc, repo, mail := newB09ExchangeTestService()

		payload, _ := json.Marshal(map[string]any{
			"return_request_id":  "ret-ex-pending",
			"order_id":           "ord-ex-1",
			"order_code":         "NM-EX-001",
			"checkout_group_id":  "grp-ex-1",
			"buyer_id":           "buyer-ex",
			"shop_id":            "shop-ex",
			"storefront_shop_id": "shop-ex",
			"return_type":        "EXCHANGE",
			"status":             "PENDING",
			"reason":             "Không vừa kích cỡ",
		})
		env := Envelope{EventID: "evt-r8-ex-pending", EventType: "order.return_updated", Payload: payload}
		dup, err := svc.ProcessEvent(ctx, "order.return_updated", env)
		if err != nil || dup {
			t.Fatalf("ProcessEvent(EXCHANGE PENDING) = (dup=%v, err=%v), want (false, nil)", dup, err)
		}

		buyerNotifs := b09ListNotifs(t, repo, "buyer-ex")
		sellerNotifs := b09ListNotifs(t, repo, "seller-ex")
		if len(buyerNotifs) != 1 || len(sellerNotifs) != 1 {
			t.Fatalf("expected 1 buyer and 1 seller notification, got buyer=%d seller=%d", len(buyerNotifs), len(sellerNotifs))
		}
		if len(mail.sent) != 2 {
			t.Fatalf("expected 2 emails (buyer + seller), got %d", len(mail.sent))
		}

		for label, text := range map[string]string{
			"buyer.title":  buyerNotifs[0].Title,
			"buyer.body":   buyerNotifs[0].Body,
			"seller.title": sellerNotifs[0].Title,
			"seller.body":  sellerNotifs[0].Body,
			"buyer.subj":   mail.sent[0].Subject,
			"buyer.email":  mail.sent[0].Body,
			"seller.subj":  mail.sent[1].Subject,
			"seller.email": mail.sent[1].Body,
		} {
			lower := strings.ToLower(text)
			if !strings.Contains(lower, "đổi hàng") {
				t.Errorf("%s = %q, want to contain 'đổi hàng'", label, text)
			}
			if strings.Contains(lower, "trả hàng/hoàn tiền") || strings.Contains(lower, "trả hàng") {
				t.Errorf("%s = %q, must NOT contain 'trả hàng' phrasing for EXCHANGE", label, text)
			}
		}

		// Replay same event_id -> idempotent no-op.
		dup2, err := svc.ProcessEvent(ctx, "order.return_updated", env)
		if err != nil || !dup2 {
			t.Fatalf("replay ProcessEvent = (dup=%v, err=%v), want (true, nil)", dup2, err)
		}
		if len(b09ListNotifs(t, repo, "buyer-ex")) != 1 || len(b09ListNotifs(t, repo, "seller-ex")) != 1 || len(mail.sent) != 2 {
			t.Fatalf("idempotent replay must not duplicate notifications/emails")
		}
	})

	t.Run("EXCHANGE_Exchanged_UsesDedicatedApprovedReplacementWording", func(t *testing.T) {
		svc, repo, mail := newB09ExchangeTestService()

		payload, _ := json.Marshal(map[string]any{
			"return_request_id":  "ret-ex-done",
			"order_id":           "ord-ex-2",
			"order_code":         "NM-EX-002",
			"checkout_group_id":  "grp-ex-2",
			"buyer_id":           "buyer-ex",
			"shop_id":            "shop-ex",
			"storefront_shop_id": "shop-ex",
			"return_type":        "EXCHANGE",
			"status":             "EXCHANGED",
			"previous_status":    "PENDING",
			"reason":             "Người bán chấp nhận đổi hàng và tạo đơn thay thế 0 đồng.",
		})
		dup, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-r8-ex-exchanged",
			EventType: "order.return_updated",
			Payload:   payload,
		})
		if err != nil || dup {
			t.Fatalf("ProcessEvent(EXCHANGED) = (dup=%v, err=%v), want (false, nil)", dup, err)
		}

		buyerNotifs := b09ListNotifs(t, repo, "buyer-ex")
		sellerNotifs := b09ListNotifs(t, repo, "seller-ex")
		if len(buyerNotifs) != 1 || len(sellerNotifs) != 1 || len(mail.sent) != 2 {
			t.Fatalf("expected 1 buyer notif, 1 seller notif, 2 emails; got %d/%d/%d",
				len(buyerNotifs), len(sellerNotifs), len(mail.sent))
		}

		wantBuyerFragment := "Yêu cầu đổi hàng đơn NM-EX-002 đã được duyệt, đơn thay thế đã được tạo."
		if !strings.Contains(buyerNotifs[0].Body, wantBuyerFragment) {
			t.Errorf("buyer body = %q, want to contain %q", buyerNotifs[0].Body, wantBuyerFragment)
		}
		if !strings.Contains(sellerNotifs[0].Body, "đơn thay thế đã được tạo") ||
			!strings.Contains(strings.ToLower(sellerNotifs[0].Title), "đổi hàng") {
			t.Errorf("seller EXCHANGED notif mismatch: title=%q body=%q", sellerNotifs[0].Title, sellerNotifs[0].Body)
		}
		for _, text := range []string{
			buyerNotifs[0].Title, buyerNotifs[0].Body,
			sellerNotifs[0].Title, sellerNotifs[0].Body,
			mail.sent[0].Subject, mail.sent[1].Subject,
		} {
			lower := strings.ToLower(text)
			if strings.Contains(lower, "trả hàng") || strings.Contains(text, "EXCHANGED") {
				t.Errorf("EXCHANGED text must not leak 'trả hàng' or raw enum: %q", text)
			}
			if !strings.Contains(lower, "đổi hàng") {
				t.Errorf("EXCHANGED text must mention 'đổi hàng': %q", text)
			}
		}
	})

	t.Run("EXCHANGE_AllStatusesUseExchangeWordingAcrossBuyerAndSeller", func(t *testing.T) {
		statuses := []struct {
			status       string
			reason       string
			approvalStat string
		}{
			{"PENDING", "Không vừa kích cỡ", ""},
			{"AWAITING_SHIPMENT", "", ""},
			{"IN_TRANSIT", "", ""},
			{"RECEIVED", "", ""},
			{"REJECTED", "Đã qua sử dụng", ""},
			{"ESCALATED", "Khiếu nại đổi hàng", ""},
			{"ESCALATED", "refund_rejected", "REJECTED"},
			{"EVIDENCE_REQUESTED", "Cần ảnh tem mác", ""},
			{"EXCHANGED", "Đồng ý đổi hàng", ""},
			{"REFUNDING", "", ""},
			{"REFUNDING", "", "PENDING_APPROVAL"},
			{"REFUNDING", "", "APPROVED"},
			{"REFUNDED", "", ""},
			{"CLOSED", "Quá hạn gửi hàng", ""},
			{"UNKNOWN_FUTURE_STATUS", "", ""},
		}
		for _, tc := range statuses {
			bTitle, bBody, bSubj, sTitle, sBody, sSubj := formatReturnMessages(returnUpdatedPayload{
				OrderID:              "ord-ex-all",
				OrderCode:            "NM-EX-ALL",
				ReturnType:           "EXCHANGE",
				Status:               tc.status,
				Reason:               tc.reason,
				ReturnTrackingCode:   "EX-TRK-1",
				RefundApprovalStatus: tc.approvalStat,
			}, "NM-EX-ALL")
			for field, val := range map[string]string{
				"buyerTitle":  bTitle,
				"buyerBody":   bBody,
				"buyerSubj":   bSubj,
				"sellerTitle": sTitle,
				"sellerBody":  sBody,
				"sellerSubj":  sSubj,
			} {
				lower := strings.ToLower(val)
				if !strings.Contains(lower, "đổi hàng") && !strings.Contains(lower, "hàng đổi") {
					t.Errorf("status=%s approval=%s %s = %q must use 'đổi hàng'/'hàng đổi'", tc.status, tc.approvalStat, field, val)
				}
				if strings.Contains(lower, "trả hàng/hoàn tiền") || strings.Contains(lower, "trả hàng") {
					t.Errorf("status=%s approval=%s %s = %q must NOT contain 'trả hàng'", tc.status, tc.approvalStat, field, val)
				}
			}
		}
	})

	t.Run("LegacyEventWithoutReturnType_PreservesExistingReturnRefundWording", func(t *testing.T) {
		svc, repo, mail := newB09ExchangeTestService()

		// Omitting return_type altogether (legacy event emitted before run8).
		payload, _ := json.Marshal(map[string]any{
			"return_request_id":  "ret-legacy-1",
			"order_id":           "ord-leg-1",
			"order_code":         "NM-LEG-001",
			"checkout_group_id":  "grp-leg-1",
			"buyer_id":           "buyer-ex",
			"shop_id":            "shop-ex",
			"storefront_shop_id": "shop-ex",
			"status":             "PENDING",
			"reason":             "Sản phẩm lỗi",
		})
		dup, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-r8-legacy-pending",
			EventType: "order.return_updated",
			Payload:   payload,
		})
		if err != nil || dup {
			t.Fatalf("ProcessEvent(legacy PENDING) = (dup=%v, err=%v), want (false, nil)", dup, err)
		}

		buyerNotifs := b09ListNotifs(t, repo, "buyer-ex")
		sellerNotifs := b09ListNotifs(t, repo, "seller-ex")
		if len(buyerNotifs) != 1 || len(sellerNotifs) != 1 || len(mail.sent) != 2 {
			t.Fatalf("expected 1 buyer notif, 1 seller notif, 2 emails; got %d/%d/%d",
				len(buyerNotifs), len(sellerNotifs), len(mail.sent))
		}
		if buyerNotifs[0].Title != "Đã gửi yêu cầu trả hàng/hoàn tiền đơn hàng NM-LEG-001" {
			t.Errorf("legacy buyer title = %q, want legacy trả hàng/hoàn tiền wording", buyerNotifs[0].Title)
		}
		if sellerNotifs[0].Title != "Yêu cầu trả hàng/hoàn tiền mới cho đơn hàng NM-LEG-001" {
			t.Errorf("legacy seller title = %q, want legacy trả hàng/hoàn tiền wording", sellerNotifs[0].Title)
		}
		if mail.sent[0].Subject != "NexusMart - Đã gửi yêu cầu trả hàng/hoàn tiền đơn hàng NM-LEG-001" {
			t.Errorf("legacy buyer email subject = %q", mail.sent[0].Subject)
		}
		if mail.sent[1].Subject != "NexusMart - Yêu cầu trả hàng/hoàn tiền mới đơn hàng NM-LEG-001" {
			t.Errorf("legacy seller email subject = %q", mail.sent[1].Subject)
		}
	})
}
