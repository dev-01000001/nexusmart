package service

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexusmart/core/services/notification/internal/db"
	"github.com/nexusmart/core/services/notification/internal/store"
)

func TestR2Money_A14_ReconciliationResolved_RequestTopupAndRefund(t *testing.T) {
	ctx := context.Background()
	resolver := &stubSiteResolver{subdomains: map[string]string{siteShopID: "bach-dang"}}
	svc, repo, mail := newSiteLinkService(t, resolver, SiteLinkConfig{RootDomain: "nexusmart.vn"})

	// Seed order participant via order.created so storefront shop and order_code are cached.
	processOrderEvent(t, svc, "evt-r2-ord-created", "order.created", map[string]any{
		"order_id":           siteOrder,
		"order_code":         "NM-20261211-TOP01",
		"buyer_id":           "buyer-site",
		"shop_id":            siteShopID,
		"storefront_shop_id": siteShopID,
		"payment_method":     "VIETQR",
		"total_payable_vnd":  200000,
	})
	notifsBefore := len(repo.notifs)
	mailsBefore := len(mail.sent)

	topupID := "44444444-4444-4444-4444-444444444444"
	topupPayload, _ := json.Marshal(map[string]any{
		"event_id":           "evt-r2-topup-1",
		"item_id":            "item-r2-1",
		"provider_tx_id":     "tx-short-1",
		"action":             "REQUEST_TOPUP",
		"actual_amount_vnd":  150000,
		"shortfall_vnd":      50000,
		"topup_payment_id":   topupID,
		"payment_id":         "pay-orig-1",
		"order_id":           siteOrder,
		"order_code":         "NM-20261211-TOP01",
		"user_id":            "buyer-site",
		"storefront_shop_id": siteShopID,
	})
	topupEnv := Envelope{
		EventID:   "evt-r2-topup-1",
		EventType: "payment.reconciliation.resolved",
		Payload:   topupPayload,
	}

	dup, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", topupEnv)
	if err != nil || dup {
		t.Fatalf("ProcessEvent(REQUEST_TOPUP): dup=%v err=%v", dup, err)
	}
	if len(repo.notifs) != notifsBefore+1 || len(mail.sent) != mailsBefore+1 {
		t.Fatalf("expected 1 in-app + 1 email, got notifs=%d mails=%d", len(repo.notifs)-notifsBefore, len(mail.sent)-mailsBefore)
	}
	gotNotif := lastNotification(t, repo)
	wantBody := "Bạn đã chuyển thiếu 50.000₫ cho đơn NM-20261211-TOP01. Vui lòng chuyển bù để hoàn tất đơn."
	wantLink := "https://bach-dang.nexusmart.vn/checkout/pending/" + topupID + "?order=" + siteOrder
	if gotNotif.Body != wantBody {
		t.Fatalf("in-app body = %q, want %q", gotNotif.Body, wantBody)
	}
	if gotNotif.Link != wantLink {
		t.Fatalf("in-app link = %q, want %q", gotNotif.Link, wantLink)
	}
	gotMail := mail.sent[len(mail.sent)-1]
	if !strings.Contains(gotMail.Body, wantBody) || !strings.Contains(gotMail.Body, wantLink) {
		t.Fatalf("email body missing message or topup link: %+v", gotMail)
	}
	if strings.Contains(gotNotif.Body, "RECONCILIATION") || strings.Contains(gotNotif.Body, "tx-short-1") ||
		strings.Contains(gotMail.Body, "RECONCILIATION") || strings.Contains(gotMail.Body, "tx-short-1") {
		t.Fatalf("buyer message must not expose technical identifiers: notif=%q mail=%q", gotNotif.Body, gotMail.Body)
	}

	// Idempotent replay with same event_id produces 0 extra notifications/emails.
	dup2, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", topupEnv)
	if err != nil || !dup2 {
		t.Fatalf("replay REQUEST_TOPUP: dup=%v err=%v, want dup=true nil", dup2, err)
	}
	if len(repo.notifs) != notifsBefore+1 || len(mail.sent) != mailsBefore+1 {
		t.Fatalf("duplicate event_id delivered extra notification/email")
	}

	// REFUND with user_id -> buyer in-app + email refund notice with order link.
	refundPayload, _ := json.Marshal(map[string]any{
		"event_id":           "evt-r2-refund-1",
		"item_id":            "item-r2-2",
		"action":             "REFUND",
		"actual_amount_vnd":  150000,
		"shortfall_vnd":      0,
		"topup_payment_id":   "",
		"refund_id":          "ref-r2-1",
		"order_id":           siteOrder,
		"order_code":         "NM-20261211-TOP01",
		"user_id":            "buyer-site",
		"storefront_shop_id": siteShopID,
	})
	if dup, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", Envelope{
		EventID:   "evt-r2-refund-1",
		EventType: "payment.reconciliation.resolved",
		Payload:   refundPayload,
	}); err != nil || dup {
		t.Fatalf("ProcessEvent(REFUND): dup=%v err=%v", dup, err)
	}
	if len(repo.notifs) != notifsBefore+2 || len(mail.sent) != mailsBefore+2 {
		t.Fatalf("REFUND with user_id must send 1 in-app + 1 email")
	}
	refundNotif := lastNotification(t, repo)
	if !strings.Contains(refundNotif.Body, "150.000₫") || !strings.Contains(refundNotif.Body, "NM-20261211-TOP01") {
		t.Fatalf("unexpected REFUND notif body: %q", refundNotif.Body)
	}
	wantOrderLink := "https://bach-dang.nexusmart.vn/orders/" + siteOrder
	if refundNotif.Link != wantOrderLink {
		t.Fatalf("REFUND link = %q, want %q", refundNotif.Link, wantOrderLink)
	}

	// Missing user_id -> ack (no-op), 0 new notifications/emails.
	for i, action := range []string{"REFUND", "REQUEST_TOPUP", "ASSIGN"} {
		noUserPayload, _ := json.Marshal(map[string]any{
			"item_id":           "item-nouser",
			"action":            action,
			"actual_amount_vnd": 100000,
			"user_id":           "",
		})
		if _, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", Envelope{
			EventID:   "evt-r2-nouser-" + string(rune('a'+i)),
			EventType: "payment.reconciliation.resolved",
			Payload:   noUserPayload,
		}); err != nil {
			t.Fatalf("action=%s without user_id must ack, got err=%v", action, err)
		}
	}
	// ASSIGN and SUSPEND with user_id -> ack (no-op).
	for i, action := range []string{"ASSIGN", "SUSPEND"} {
		noopPayload, _ := json.Marshal(map[string]any{
			"item_id": "item-noop",
			"action":  action,
			"user_id": "buyer-site",
		})
		if _, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", Envelope{
			EventID:   "evt-r2-noop-" + string(rune('a'+i)),
			EventType: "payment.reconciliation.resolved",
			Payload:   noopPayload,
		}); err != nil {
			t.Fatalf("action=%s must ack, got err=%v", action, err)
		}
	}
	if len(repo.notifs) != notifsBefore+2 || len(mail.sent) != mailsBefore+2 {
		t.Fatalf("no-op reconciliation actions produced unexpected notifications/emails")
	}

	// Malformed payload (invalid JSON or REQUEST_TOPUP missing shortfall/topup_payment_id) -> ErrMalformedPayload.
	if _, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", Envelope{
		EventID:   "evt-r2-bad-json",
		EventType: "payment.reconciliation.resolved",
		Payload:   []byte("{invalid"),
	}); !errors.Is(err, ErrMalformedPayload) {
		t.Fatalf("invalid JSON err = %v, want ErrMalformedPayload", err)
	}
	badTopupPayload, _ := json.Marshal(map[string]any{
		"action":        "REQUEST_TOPUP",
		"user_id":       "buyer-site",
		"shortfall_vnd": 0,
	})
	if _, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", Envelope{
		EventID:   "evt-r2-bad-topup",
		EventType: "payment.reconciliation.resolved",
		Payload:   badTopupPayload,
	}); !errors.Is(err, ErrMalformedPayload) {
		t.Fatalf("incomplete REQUEST_TOPUP err = %v, want ErrMalformedPayload", err)
	}
}

func TestR2Money_A14_ReconciliationResolved_PGIdempotency(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_NOTIFICATION_DB_URL"))
	if dsn == "" {
		t.Skip("TEST_NOTIFICATION_DB_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("db.Migrate: %v", err)
	}

	pgStore := store.NewPGStore(pool)
	buyerID := "pg-r2-topup-buyer-" + uuid.NewString()
	orderID := uuid.NewString()
	topupID := uuid.NewString()
	shopID := uuid.NewString()
	mail := &recordingMailer{}
	resolver := &stubSiteResolver{subdomains: map[string]string{shopID: "shop-r2"}}
	svc := NewNotificationService(pgStore, mail, nil, slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithSiteLinks(resolver, SiteLinkConfig{RootDomain: "nexusmart.vn"}))

	regPayload, _ := json.Marshal(map[string]any{
		"user_id":   buyerID,
		"email":     "buyer-r2@example.com",
		"full_name": "Buyer R2",
	})
	if _, err := svc.ProcessEvent(ctx, "user.registered", Envelope{
		EventID:   "evt-pg-r2-reg-" + uuid.NewString(),
		EventType: "user.registered",
		Payload:   regPayload,
	}); err != nil {
		t.Fatalf("seed user contact via user.registered: %v", err)
	}

	evID := "evt-pg-r2-topup-" + uuid.NewString()
	payload, _ := json.Marshal(map[string]any{
		"event_id":           evID,
		"action":             "REQUEST_TOPUP",
		"actual_amount_vnd":  150000,
		"shortfall_vnd":      50000,
		"topup_payment_id":   topupID,
		"order_id":           orderID,
		"order_code":         "NM-PG-TOP01",
		"user_id":            buyerID,
		"storefront_shop_id": shopID,
	})
	env := Envelope{
		EventID:   evID,
		EventType: "payment.reconciliation.resolved",
		Payload:   payload,
	}

	dup1, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", env)
	if err != nil || dup1 {
		t.Fatalf("first ProcessEvent: dup=%v err=%v", dup1, err)
	}
	dup2, err := svc.ProcessEvent(ctx, "payment.reconciliation.resolved", env)
	if err != nil || !dup2 {
		t.Fatalf("second ProcessEvent (idempotency): dup=%v err=%v, want dup=true", dup2, err)
	}
	items, _, total, err := pgStore.ListNotifications(ctx, buyerID, store.CategoryOrder, false, 10, 0)
	if err != nil || total != 1 || len(items) != 1 {
		t.Fatalf("ListNotifications = (len=%d, total=%d, err=%v), want 1", len(items), total, err)
	}
	wantLink := "https://shop-r2.nexusmart.vn/checkout/pending/" + topupID + "?order=" + orderID
	if items[0].Link != wantLink {
		t.Fatalf("PG notification link = %q, want %q", items[0].Link, wantLink)
	}
}
