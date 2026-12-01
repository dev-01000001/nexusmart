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
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCPAY05_PaymentPayoutDecidedNotification(t *testing.T) {
	var logBuf bytes.Buffer
	repo := newMemRepo()
	mail := &recordingMailer{txChecker: &repo.inTx}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"seller-payout": "seller-payout@nexusmart.local",
		},
		shopOwners: map[string]string{
			"shop-payout": "seller-payout",
		},
		shopNames: map[string]string{
			"shop-payout": "Cửa Hàng Gốm Sứ",
		},
		txChecker: &repo.inTx,
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewJSONHandler(&logBuf, nil)))

	// 1. Transient UserService.GetShopOwner failure must return error without marking processed_events.
	approvedPayload, _ := json.Marshal(map[string]any{
		"payout_id":  "11111111-2222-3333-4444-555555555555",
		"shop_id":    "shop-payout",
		"decision":   "APPROVED",
		"amount_vnd": 500000,
		"reason":     "",
		"decided_at": "2026-12-02T03:00:00Z",
	})
	approvedEnv := Envelope{
		EventID:   "evt-payout-approved-1",
		EventType: "payment.payout_decided",
		Payload:   approvedPayload,
	}
	resolver.shopErr = status.Error(codes.Unavailable, "user service unavailable")
	if _, err := svc.ProcessEvent(context.Background(), "payment.payout_decided", approvedEnv); err == nil {
		t.Fatalf("expected error on transient GetShopOwner failure")
	}
	if processed, _ := repo.IsEventProcessed(context.Background(), "evt-payout-approved-1"); processed {
		t.Fatalf("failed payment.payout_decided must not mark processed_events")
	}
	resolver.shopErr = nil

	// 2. APPROVED delivers in-app + email to shop owner.
	dup, err := svc.ProcessEvent(context.Background(), "payment.payout_decided", approvedEnv)
	if err != nil || dup {
		t.Fatalf("ProcessEvent(APPROVED): dup=%v err=%v", dup, err)
	}
	notifs, unread, total, err := svc.ListNotifications(context.Background(), "seller-payout", store.CategorySystem, false, 1, 20)
	if err != nil || total != 1 || unread != 1 || len(notifs) != 1 {
		t.Fatalf("seller notifications after APPROVED: len=%d unread=%d total=%d err=%v", len(notifs), unread, total, err)
	}
	n := notifs[0]
	if n.Link != "/seller/finance" {
		t.Errorf("link = %q, want /seller/finance", n.Link)
	}
	if !strings.Contains(n.Body, "Yêu cầu rút tiền 500.000₫ đã được duyệt") {
		t.Errorf("APPROVED body = %q, want to contain %q", n.Body, "Yêu cầu rút tiền 500.000₫ đã được duyệt")
	}
	if len(mail.sent) != 1 || mail.sent[0].To != "seller-payout@nexusmart.local" {
		t.Fatalf("emails after APPROVED = %+v, want 1 email to seller-payout", mail.sent)
	}

	// 3. Duplicate event_id must be idempotent.
	dup, err = svc.ProcessEvent(context.Background(), "payment.payout_decided", approvedEnv)
	if err != nil || !dup {
		t.Fatalf("duplicate ProcessEvent(APPROVED): dup=%v err=%v, want dup=true err=nil", dup, err)
	}
	_, _, total, _ = svc.ListNotifications(context.Background(), "seller-payout", store.CategorySystem, false, 1, 20)
	if total != 1 || len(mail.sent) != 1 {
		t.Fatalf("duplicate payout event caused extra delivery: total=%d emails=%d", total, len(mail.sent))
	}

	// 4. REJECTED includes rejection reason.
	rejectedPayload, _ := json.Marshal(map[string]any{
		"payout_id":  "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
		"shop_id":    "shop-payout",
		"decision":   "REJECTED",
		"amount_vnd": 300000,
		"reason":     "Sai tên chủ tài khoản",
		"decided_at": "2026-12-02T03:05:00Z",
	})
	rejectedEnv := Envelope{
		EventID:   "evt-payout-rejected-1",
		EventType: "payment.payout_decided",
		Payload:   rejectedPayload,
	}
	dup, err = svc.ProcessEvent(context.Background(), "payment.payout_decided", rejectedEnv)
	if err != nil || dup {
		t.Fatalf("ProcessEvent(REJECTED): dup=%v err=%v", dup, err)
	}
	notifs, _, total, err = svc.ListNotifications(context.Background(), "seller-payout", store.CategorySystem, false, 1, 20)
	if err != nil || total != 2 || len(notifs) != 2 {
		t.Fatalf("seller notifications after REJECTED: len=%d total=%d err=%v", len(notifs), total, err)
	}
	var foundRejected bool
	for _, item := range notifs {
		if strings.Contains(item.Body, "Yêu cầu rút tiền 300.000₫ bị từ chối: Sai tên chủ tài khoản") {
			foundRejected = true
			if item.Link != "/seller/finance" {
				t.Errorf("REJECTED link = %q, want /seller/finance", item.Link)
			}
		}
	}
	if !foundRejected {
		t.Fatalf("missing REJECTED notification body in %+v", notifs)
	}
	if len(mail.sent) != 2 {
		t.Fatalf("emails after REJECTED = %d, want 2", len(mail.sent))
	}

	// 5. Malformed payloads return ErrMalformedPayload.
	badCases := []string{
		`{"shop_id":"shop-payout","decision":"APPROVED","amount_vnd":100000}`,
		`{"payout_id":"p1","decision":"APPROVED","amount_vnd":100000}`,
		`{"payout_id":"p1","shop_id":"shop-payout","decision":"APPROVED","amount_vnd":0}`,
		`{"payout_id":"p1","shop_id":"shop-payout","decision":"MAYBE","amount_vnd":100000}`,
	}
	for i, raw := range badCases {
		badEnv := Envelope{
			EventID:   "evt-payout-bad-" + string(rune('a'+i)),
			EventType: "payment.payout_decided",
			Payload:   json.RawMessage(raw),
		}
		if _, err := svc.ProcessEvent(context.Background(), "payment.payout_decided", badEnv); !errors.Is(err, ErrMalformedPayload) {
			t.Fatalf("bad payload %s: err = %v, want ErrMalformedPayload", raw, err)
		}
	}
}
