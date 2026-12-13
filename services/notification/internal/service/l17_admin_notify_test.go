package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/notification/internal/push"
	"github.com/nexusmart/core/services/notification/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type l17RecordingPusher struct {
	mu       sync.Mutex
	sentByID map[string][]push.Payload
}

func newL17RecordingPusher() *l17RecordingPusher {
	return &l17RecordingPusher{sentByID: make(map[string][]push.Payload)}
}

func (p *l17RecordingPusher) Enabled() bool          { return true }
func (p *l17RecordingPusher) VAPIDPublicKey() string { return "test-vapid-public-key" }
func (p *l17RecordingPusher) ValidateEndpoint(raw string) (string, error) {
	return raw, nil
}
func (p *l17RecordingPusher) Send(_ context.Context, sub store.PushSubscription, payload push.Payload) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sentByID[sub.UserID] = append(p.sentByID[sub.UserID], payload)
	return nil
}

func (p *l17RecordingPusher) countFor(userID string) int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.sentByID[userID])
}

func TestL17_ReturnEscalatedNotifiesReturnsResolveStaff(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	mail := &recordingMailer{txChecker: &repo.inTx}
	pusher := newL17RecordingPusher()
	resolver := &stubUserResolver{
		emails: map[string]string{
			"buyer-1":  "buyer1@example.com",
			"seller-1": "seller1@example.com",
			"admin-1":  "admin1@example.com",
			"cskh-1":   "cskh1@example.com",
			"ops-1":    "ops1@example.com",
		},
		shopOwners: map[string]string{"shop-1": "seller-1"},
		shopNames:  map[string]string{"shop-1": "Xưởng Gốm Bạch Đằng"},
		staffByCapability: map[string][]string{
			// Include buyer, shop owner, duplicate, and blank to verify deduplication & exclusions.
			auth.CapReturnsResolve: {"admin-1", "cskh-1", "buyer-1", "seller-1", "cskh-1", "  ", "ops-1"},
		},
		txChecker: &repo.inTx,
	}

	svc := NewNotificationService(
		repo,
		mail,
		resolver,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithPushSender(pusher),
	)

	p256, authKey := genClientPushKeys(t)
	if _, err := svc.RegisterPushSubscription(ctx, "admin-1", "https://push.example.test/admin-1", p256, authKey, "TestBrowser/1.0"); err != nil {
		t.Fatalf("RegisterPushSubscription(admin-1): %v", err)
	}

	payload, _ := json.Marshal(map[string]any{
		"return_request_id": "ret-esc-001",
		"order_id":          "ord-esc-001",
		"order_code":        "NM-20261213-ESC001",
		"buyer_id":          "buyer-1",
		"shop_id":           "shop-1",
		"status":            "ESCALATED",
		"previous_status":   "REJECTED",
		"reason":            "Người mua khiếu nại từ chối trả hàng",
	})
	env := Envelope{
		EventID:   "evt-return-esc-1",
		EventType: "order.return_updated",
		Payload:   payload,
	}

	dup, err := svc.ProcessEvent(ctx, "order.return_updated", env)
	if err != nil || dup {
		t.Fatalf("ProcessEvent(ESCALATED): dup=%v err=%v", dup, err)
	}
	if resolver.calledInTx {
		t.Fatalf("ListStaffByCapability must execute strictly OUTSIDE DB transaction")
	}
	if len(resolver.listStaffCalls) != 1 || resolver.listStaffCalls[0] != auth.CapReturnsResolve {
		t.Fatalf("expected 1 ListStaffByCapability(%q) call, got %v", auth.CapReturnsResolve, resolver.listStaffCalls)
	}

	// Buyer and seller keep receiving their normal in-app notifications (1 each) and emails (2 total, 0 for staff).
	for _, participant := range []string{"buyer-1", "seller-1"} {
		items, _, total, listErr := svc.ListNotifications(ctx, participant, "", false, 1, 20)
		if listErr != nil || total != 1 {
			t.Fatalf("participant %s: want 1 notification (no duplicate staff notice), got total=%d err=%v items=%+v", participant, total, listErr, items)
		}
		if items[0].Category != store.CategoryOrder {
			t.Fatalf("participant %s: want category ORDER, got %q", participant, items[0].Category)
		}
	}
	if len(mail.sent) != 2 {
		t.Fatalf("expected exactly 2 emails (buyer + seller, 0 to staff), got %d: %+v", len(mail.sent), mail.sent)
	}
	for _, m := range mail.sent {
		if m.To == "admin1@example.com" || m.To == "cskh1@example.com" || m.To == "ops1@example.com" {
			t.Fatalf("staff must not receive email for ESCALATED return, got email to %q", m.To)
		}
	}

	// Each eligible staff member gets 1 SYSTEM in-app notification with distinct DedupKey and /admin/disputes?selected=... link.
	seenDedup := make(map[string]bool)
	for _, staffID := range []string{"admin-1", "cskh-1", "ops-1"} {
		items, _, total, listErr := svc.ListNotifications(ctx, staffID, "", false, 1, 20)
		if listErr != nil || total != 1 {
			t.Fatalf("staff %s: want 1 notification, got total=%d err=%v", staffID, total, listErr)
		}
		n := items[0]
		if n.Category != store.CategorySystem {
			t.Fatalf("staff %s: want category SYSTEM, got %q", staffID, n.Category)
		}
		if n.Title != "Khiếu nại trả hàng cần xử lý" {
			t.Fatalf("staff %s: unexpected title %q", staffID, n.Title)
		}
		if !strings.Contains(n.Body, "NM-20261213-ESC001") || !strings.Contains(n.Body, "ret-esc-001") {
			t.Fatalf("staff %s: body must contain order code and return_request_id, got %q", staffID, n.Body)
		}
		if n.Link != "/admin/disputes?selected=ret-esc-001" {
			t.Fatalf("staff %s: want link /admin/disputes?selected=ret-esc-001, got %q", staffID, n.Link)
		}
		if n.DedupKey == "" || !strings.Contains(n.DedupKey, env.EventID) || !strings.Contains(n.DedupKey, staffID) {
			t.Fatalf("staff %s: want per-recipient event dedup key, got %q", staffID, n.DedupKey)
		}
		if seenDedup[n.DedupKey] {
			t.Fatalf("duplicate dedup key across staff recipients: %q", n.DedupKey)
		}
		seenDedup[n.DedupKey] = true
	}

	// Subscribed staff receives Web Push.
	if got := pusher.countFor("admin-1"); got != 1 {
		t.Fatalf("expected 1 Web Push for subscribed staff admin-1, got %d", got)
	}

	// Refund-rejected and exchange ESCALATED variants + fallback link when return_request_id is empty.
	exchPayload, _ := json.Marshal(map[string]any{
		"return_request_id":      "",
		"order_id":               "ord-esc-002",
		"order_code":             "NM-20261213-ESC002",
		"buyer_id":               "buyer-1",
		"shop_id":                "shop-1",
		"return_type":            "EXCHANGE",
		"status":                 "ESCALATED",
		"previous_status":        "REFUNDING",
		"reason":                 "refund_rejected",
		"refund_approval_status": "REJECTED",
	})
	if dup, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
		EventID:   "evt-return-esc-2",
		EventType: "order.return_updated",
		Payload:   exchPayload,
	}); err != nil || dup {
		t.Fatalf("ProcessEvent(ESCALATED exchange refund_rejected): dup=%v err=%v", dup, err)
	}
	adminItems, _, _, _ := svc.ListNotifications(ctx, "admin-1", "", false, 1, 20)
	if len(adminItems) != 2 {
		t.Fatalf("admin-1 want 2 notifications after 2nd escalated event, got %d", len(adminItems))
	}
	if adminItems[1].Link != "/admin/disputes" {
		t.Fatalf("empty return_request_id should fall back to /admin/disputes, got %q", adminItems[1].Link)
	}
	if !strings.Contains(adminItems[1].Body, "NM-20261213-ESC002") {
		t.Fatalf("2nd escalated body missing order code: %q", adminItems[1].Body)
	}
}

func TestL17_ReturnNonEscalatedDoesNotCallListStaffByCapability(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	resolver := &stubUserResolver{
		shopOwners: map[string]string{"shop-1": "seller-1"},
		staffByCapability: map[string][]string{
			auth.CapReturnsResolve: {"admin-1", "cskh-1"},
		},
	}
	svc := NewNotificationService(repo, nil, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)))

	statuses := []string{
		"PENDING",
		"AWAITING_SHIPMENT",
		"IN_TRANSIT",
		"RECEIVED",
		"REJECTED",
		"EVIDENCE_REQUESTED",
		"REFUNDING",
		"REFUNDED",
		"EXCHANGED",
		"CLOSED",
	}
	for i, st := range statuses {
		payload, _ := json.Marshal(map[string]any{
			"return_request_id": "ret-non-esc",
			"order_id":          "ord-non-esc",
			"order_code":        "NM-20261213-NON",
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            st,
		})
		if dup, err := svc.ProcessEvent(ctx, "order.return_updated", Envelope{
			EventID:   "evt-non-esc-" + st + "-" + string(rune('a'+i)),
			EventType: "order.return_updated",
			Payload:   payload,
		}); err != nil || dup {
			t.Fatalf("status=%s: dup=%v err=%v", st, dup, err)
		}
	}

	if len(resolver.listStaffCalls) != 0 {
		t.Fatalf("non-ESCALATED return statuses must NOT call ListStaffByCapability, got calls=%v", resolver.listStaffCalls)
	}
	if _, _, total, _ := svc.ListNotifications(ctx, "admin-1", "", false, 1, 20); total != 0 {
		t.Fatalf("admin-1 must receive 0 notifications for non-ESCALATED return statuses, got %d", total)
	}
}

func TestL17_HandoffCreatedAssignedKeepsExistingBehaviorWithoutRPC(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	mail := &recordingMailer{}
	resolver := &stubUserResolver{
		shopOwners: map[string]string{"shop-1": "seller-1"},
		staffByCapability: map[string][]string{
			auth.CapSupportTicketsWrite: {"cskh-1", "cskh-2", "admin-1"},
		},
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)))

	payload, _ := json.Marshal(map[string]any{
		"ticket_id":   "tkt-assigned-1",
		"ticket_code": "#HT-ASS1",
		"user_id":     "buyer-1",
		"shop_id":     "shop-1",
		"status":      "in_progress",
		"assigned_to": "cskh-1",
		"actor_id":    "buyer-1",
		"occurred_at": time.Now().UTC().Format(time.RFC3339),
	})
	dup, err := svc.ProcessEvent(ctx, "assistant.handoff.created", Envelope{
		EventID:   "evt-handoff-assigned-keep-1",
		EventType: "assistant.handoff.created",
		Payload:   payload,
	})
	if err != nil || dup {
		t.Fatalf("ProcessEvent(handoff created with assigned_to): dup=%v err=%v", dup, err)
	}
	if len(resolver.listStaffCalls) != 0 {
		t.Fatalf("assigned handoff must NOT call ListStaffByCapability, got %v", resolver.listStaffCalls)
	}
	if _, _, total, _ := svc.ListNotifications(ctx, "cskh-1", "", false, 1, 20); total != 1 {
		t.Fatalf("assigned cskh-1: want 1 notification, got %d", total)
	}
	if _, _, total, _ := svc.ListNotifications(ctx, "cskh-2", "", false, 1, 20); total != 0 {
		t.Fatalf("unassigned cskh-2: want 0 notifications when ticket already assigned, got %d", total)
	}
	if _, _, total, _ := svc.ListNotifications(ctx, "admin-1", "", false, 1, 20); total != 0 {
		t.Fatalf("admin-1: want 0 notifications when ticket already assigned, got %d", total)
	}
	if len(mail.sent) != 0 {
		t.Fatalf("expected 0 emails for handoff, got %d", len(mail.sent))
	}
}

func TestL17_HandoffCreatedUnassignedNotifiesSupportTicketsWriteStaff(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	mail := &recordingMailer{}
	pusher := newL17RecordingPusher()
	resolver := &stubUserResolver{
		emails: map[string]string{
			"cskh-1":  "cskh1@example.com",
			"admin-1": "admin1@example.com",
		},
		shopOwners: map[string]string{"shop-1": "seller-1"},
		shopNames:  map[string]string{"shop-1": "Cửa hàng Bạch Đằng"},
		staffByCapability: map[string][]string{
			// Includes buyer and shop owner to verify exclusion, plus duplicate.
			auth.CapSupportTicketsWrite: {"cskh-1", "admin-1", "buyer-1", "seller-1", "cskh-1"},
		},
		txChecker: &repo.inTx,
	}
	svc := NewNotificationService(
		repo,
		mail,
		resolver,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithPushSender(pusher),
	)

	p256, authKey := genClientPushKeys(t)
	if _, err := svc.RegisterPushSubscription(ctx, "cskh-1", "https://push.example.test/cskh-1", p256, authKey, "TestBrowser/1.0"); err != nil {
		t.Fatalf("RegisterPushSubscription(cskh-1): %v", err)
	}

	// Case 1: unassigned ticket WITH shop_id -> buyer + seller + support_tickets.write staff (excluding buyer & shop owner).
	payloadWithShop, _ := json.Marshal(map[string]any{
		"ticket_id":            "tkt-unassigned-1",
		"ticket_code":          "#HT-UN1",
		"user_id":              "buyer-1",
		"shop_id":              "shop-1",
		"chat_conversation_id": "conv-1",
		"status":               "open",
		"assigned_to":          "",
		"occurred_at":          time.Now().UTC().Format(time.RFC3339),
	})
	env1 := Envelope{
		EventID:   "evt-handoff-unassigned-1",
		EventType: "assistant.handoff.created",
		Payload:   payloadWithShop,
	}
	if dup, err := svc.ProcessEvent(ctx, "assistant.handoff.created", env1); err != nil || dup {
		t.Fatalf("ProcessEvent(unassigned with shop): dup=%v err=%v", dup, err)
	}
	if resolver.calledInTx {
		t.Fatalf("ListStaffByCapability must execute strictly OUTSIDE DB transaction")
	}
	if len(resolver.listStaffCalls) != 1 || resolver.listStaffCalls[0] != auth.CapSupportTicketsWrite {
		t.Fatalf("expected 1 ListStaffByCapability(%q) call, got %v", auth.CapSupportTicketsWrite, resolver.listStaffCalls)
	}

	// Buyer & seller still get exactly 1 notification each (not duplicated by staff broadcast).
	if _, _, total, _ := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20); total != 1 {
		t.Fatalf("buyer-1: want 1 notification, got %d", total)
	}
	if _, _, total, _ := svc.ListNotifications(ctx, "seller-1", "", false, 1, 20); total != 1 {
		t.Fatalf("seller-1: want 1 notification, got %d", total)
	}

	wantLink := "/admin/support?ticket_id=tkt-unassigned-1"
	seenDedup := make(map[string]bool)
	for _, staffID := range []string{"cskh-1", "admin-1"} {
		items, _, total, err := svc.ListNotifications(ctx, staffID, "", false, 1, 20)
		if err != nil || total != 1 {
			t.Fatalf("staff %s: want 1 notification, got total=%d err=%v", staffID, total, err)
		}
		n := items[0]
		if n.Category != store.CategorySystem {
			t.Fatalf("staff %s: want category SYSTEM, got %q", staffID, n.Category)
		}
		if n.Link != wantLink {
			t.Fatalf("staff %s: want link %q, got %q", staffID, wantLink, n.Link)
		}
		if !strings.Contains(n.Title, "#HT-UN1") || !strings.Contains(n.Body, "#HT-UN1") {
			t.Fatalf("staff %s: expected ticket code in title/body, got title=%q body=%q", staffID, n.Title, n.Body)
		}
		if n.DedupKey == "" || !strings.Contains(n.DedupKey, env1.EventID) || !strings.Contains(n.DedupKey, staffID) {
			t.Fatalf("staff %s: want per-recipient event dedup key, got %q", staffID, n.DedupKey)
		}
		if seenDedup[n.DedupKey] {
			t.Fatalf("duplicate dedup key %q", n.DedupKey)
		}
		seenDedup[n.DedupKey] = true
	}
	if len(mail.sent) != 0 {
		t.Fatalf("expected 0 emails for unassigned handoff, got %d", len(mail.sent))
	}
	if got := pusher.countFor("cskh-1"); got != 1 {
		t.Fatalf("expected 1 Web Push for cskh-1, got %d", got)
	}

	// Case 2: unassigned ticket WITHOUT shop_id (platform-level) -> buyer + support_tickets.write staff.
	payloadNoShop, _ := json.Marshal(map[string]any{
		"ticket_id":   "tkt-unassigned-2",
		"ticket_code": "#HT-UN2",
		"user_id":     "buyer-2",
		"shop_id":     "",
		"status":      "queued_offline",
		"assigned_to": "",
		"occurred_at": time.Now().UTC().Format(time.RFC3339),
	})
	if dup, err := svc.ProcessEvent(ctx, "assistant.handoff.created", Envelope{
		EventID:   "evt-handoff-unassigned-2",
		EventType: "assistant.handoff.created",
		Payload:   payloadNoShop,
	}); err != nil || dup {
		t.Fatalf("ProcessEvent(unassigned without shop): dup=%v err=%v", dup, err)
	}
	for _, staffID := range []string{"cskh-1", "admin-1"} {
		if _, _, total, _ := svc.ListNotifications(ctx, staffID, "", false, 1, 20); total != 2 {
			t.Fatalf("staff %s after 2nd unassigned ticket: want 2 notifications, got %d", staffID, total)
		}
	}
}

func TestL17_ReplayDoesNotDuplicateStaffNotifications(t *testing.T) {
	ctx := context.Background()
	repo := newMemRepo()
	pusher := newL17RecordingPusher()
	resolver := &stubUserResolver{
		shopOwners: map[string]string{"shop-1": "seller-1"},
		staffByCapability: map[string][]string{
			auth.CapReturnsResolve:      {"admin-1", "cskh-1"},
			auth.CapSupportTicketsWrite: {"admin-1", "cskh-1"},
		},
	}
	svc := NewNotificationService(
		repo,
		nil,
		resolver,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		WithPushSender(pusher),
	)

	p256, authKey := genClientPushKeys(t)
	if _, err := svc.RegisterPushSubscription(ctx, "admin-1", "https://push.example.test/admin-replay", p256, authKey, "TestBrowser/1.0"); err != nil {
		t.Fatalf("RegisterPushSubscription: %v", err)
	}

	escPayload, _ := json.Marshal(map[string]any{
		"return_request_id": "ret-replay-1",
		"order_id":          "ord-replay-1",
		"order_code":        "NM-20261213-REP1",
		"buyer_id":          "buyer-1",
		"shop_id":           "shop-1",
		"status":            "ESCALATED",
	})
	escEnv := Envelope{EventID: "evt-replay-esc-1", EventType: "order.return_updated", Payload: escPayload}

	if dup, err := svc.ProcessEvent(ctx, "order.return_updated", escEnv); err != nil || dup {
		t.Fatalf("first delivery: dup=%v err=%v", dup, err)
	}
	// Normal NATS redelivery hits processed_events fast path (no duplicate, no extra RPC).
	if dup, err := svc.ProcessEvent(ctx, "order.return_updated", escEnv); err != nil || !dup {
		t.Fatalf("second delivery: want dup=true err=nil, got dup=%v err=%v", dup, err)
	}
	if len(resolver.listStaffCalls) != 1 {
		t.Fatalf("fast-path dedup should avoid second ListStaffByCapability call, got %d", len(resolver.listStaffCalls))
	}
	// Defense-in-depth: even if processed_events is cleared, HasNotificationForEvent + DedupKey + sentPushDedupKey prevent duplicates.
	if err := repo.DeleteProcessedEvent(ctx, escEnv.EventID); err != nil {
		t.Fatalf("DeleteProcessedEvent: %v", err)
	}
	if dup, err := svc.ProcessEvent(ctx, "order.return_updated", escEnv); err != nil || dup {
		t.Fatalf("forced replay: dup=%v err=%v", dup, err)
	}
	for _, staffID := range []string{"admin-1", "cskh-1"} {
		if _, _, total, _ := svc.ListNotifications(ctx, staffID, "", false, 1, 20); total != 1 {
			t.Fatalf("staff %s after forced replay: want 1 notification, got %d", staffID, total)
		}
	}
	if got := pusher.countFor("admin-1"); got != 1 {
		t.Fatalf("admin-1 push count after forced replay: want 1, got %d", got)
	}
}

func TestL17_ListStaffByCapabilityErrorsPreserveBuyerAndSellerNotifications(t *testing.T) {
	t.Run("transient Unavailable delivers buyer and seller immediately then retries staff without duplicates", func(t *testing.T) {
		ctx := context.Background()
		repo := newMemRepo()
		mail := &recordingMailer{}
		pusher := newL17RecordingPusher()
		var logBuf bytes.Buffer
		resolver := &stubUserResolver{
			emails: map[string]string{
				"buyer-1":  "buyer1@example.com",
				"seller-1": "seller1@example.com",
			},
			shopOwners: map[string]string{"shop-1": "seller-1"},
			shopNames:  map[string]string{"shop-1": "Cửa hàng Bạch Đằng"},
			staffByCapability: map[string][]string{
				auth.CapReturnsResolve: {"admin-1", "cskh-1"},
			},
			staffErr: status.Error(codes.Unavailable, "user service temporarily unavailable"),
		}
		svc := NewNotificationService(
			repo,
			mail,
			resolver,
			slog.New(slog.NewJSONHandler(&logBuf, nil)),
			WithPushSender(pusher),
		)

		p256, authKey := genClientPushKeys(t)
		if _, err := svc.RegisterPushSubscription(ctx, "buyer-1", "https://push.example.test/buyer-err", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription(buyer): %v", err)
		}
		if _, err := svc.RegisterPushSubscription(ctx, "admin-1", "https://push.example.test/admin-err", p256, authKey, "TestBrowser/1.0"); err != nil {
			t.Fatalf("RegisterPushSubscription(admin): %v", err)
		}

		payload, _ := json.Marshal(map[string]any{
			"return_request_id": "ret-err-1",
			"order_id":          "ord-err-1",
			"order_code":        "NM-20261213-ERR1",
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            "ESCALATED",
		})
		env := Envelope{EventID: "evt-esc-err-1", EventType: "order.return_updated", Payload: payload}

		// Attempt 1: ListStaffByCapability returns Unavailable -> returns error for NATS retry,
		// clears processed_events, AND buyer & seller notifications/emails/pushes are already delivered.
		dup, err := svc.ProcessEvent(ctx, "order.return_updated", env)
		if err == nil || dup {
			t.Fatalf("attempt 1: want transient error and dup=false, got dup=%v err=%v", dup, err)
		}
		if processed, _ := repo.IsEventProcessed(ctx, env.EventID); processed {
			t.Fatalf("attempt 1: processed_events must be cleared for NATS retry")
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 1: buyer notification must not be lost on user error, got %d", total)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "seller-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 1: seller notification must not be lost on user error, got %d", total)
		}
		if len(mail.sent) != 2 {
			t.Fatalf("attempt 1: buyer and seller emails must not be lost on user error, got %d", len(mail.sent))
		}
		if got := pusher.countFor("buyer-1"); got != 1 {
			t.Fatalf("attempt 1: buyer push must not be lost, got %d", got)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "admin-1", "", false, 1, 20); total != 0 {
			t.Fatalf("attempt 1: expected 0 staff notifications while user service failed, got %d", total)
		}

		// Attempt 2: UserService recovers -> staff receive notifications + push; buyer & seller get 0 duplicates.
		resolver.staffErr = nil
		dup2, err2 := svc.ProcessEvent(ctx, "order.return_updated", env)
		if err2 != nil || dup2 {
			t.Fatalf("attempt 2: want dup=false err=nil, got dup=%v err=%v", dup2, err2)
		}
		if processed, _ := repo.IsEventProcessed(ctx, env.EventID); !processed {
			t.Fatalf("attempt 2: expected processed_events recorded")
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 2: buyer must still have 1 notification, got %d", total)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "seller-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 2: seller must still have 1 notification, got %d", total)
		}
		if len(mail.sent) != 2 {
			t.Fatalf("attempt 2: buyer and seller must not receive duplicate emails, got %d", len(mail.sent))
		}
		if got := pusher.countFor("buyer-1"); got != 1 {
			t.Fatalf("attempt 2: buyer must not receive duplicate push, got %d", got)
		}
		for _, staffID := range []string{"admin-1", "cskh-1"} {
			if _, _, total, _ := svc.ListNotifications(ctx, staffID, "", false, 1, 20); total != 1 {
				t.Fatalf("attempt 2: staff %s want 1 notification, got %d", staffID, total)
			}
		}
		if got := pusher.countFor("admin-1"); got != 1 {
			t.Fatalf("attempt 2: admin-1 want 1 push, got %d", got)
		}
	})

	t.Run("permanent InvalidArgument logs warning, skips staff, delivers buyer and seller without retry", func(t *testing.T) {
		ctx := context.Background()
		repo := newMemRepo()
		mail := &recordingMailer{}
		var logBuf bytes.Buffer
		resolver := &stubUserResolver{
			emails: map[string]string{
				"buyer-1":  "buyer1@example.com",
				"seller-1": "seller1@example.com",
			},
			shopOwners: map[string]string{"shop-1": "seller-1"},
			staffErr:   status.Error(codes.InvalidArgument, "unknown capability"),
		}
		svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewJSONHandler(&logBuf, nil)))

		payload, _ := json.Marshal(map[string]any{
			"return_request_id": "ret-perm-1",
			"order_id":          "ord-perm-1",
			"order_code":        "NM-20261213-PRM1",
			"buyer_id":          "buyer-1",
			"shop_id":           "shop-1",
			"status":            "ESCALATED",
		})
		env := Envelope{EventID: "evt-esc-perm-1", EventType: "order.return_updated", Payload: payload}

		dup, err := svc.ProcessEvent(ctx, "order.return_updated", env)
		if err != nil || dup {
			t.Fatalf("permanent lookup error should not retry: dup=%v err=%v", dup, err)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20); total != 1 {
			t.Fatalf("buyer notification missing: got %d", total)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "seller-1", "", false, 1, 20); total != 1 {
			t.Fatalf("seller notification missing: got %d", total)
		}
		if !strings.Contains(logBuf.String(), "returns.resolve") {
			t.Fatalf("expected warning log mentioning capability, got %s", logBuf.String())
		}
	})

	t.Run("unassigned handoff transient error preserves buyer and seller then retries staff", func(t *testing.T) {
		ctx := context.Background()
		repo := newMemRepo()
		resolver := &stubUserResolver{
			shopOwners: map[string]string{"shop-1": "seller-1"},
			staffByCapability: map[string][]string{
				auth.CapSupportTicketsWrite: {"cskh-1"},
			},
			staffErr: status.Error(codes.Unavailable, "user service down"),
		}
		svc := NewNotificationService(repo, nil, resolver, slog.New(slog.NewTextHandler(io.Discard, nil)))

		payload, _ := json.Marshal(map[string]any{
			"ticket_id":   "tkt-err-1",
			"ticket_code": "#HT-ERR1",
			"user_id":     "buyer-1",
			"shop_id":     "shop-1",
			"status":      "open",
			"assigned_to": "",
		})
		env := Envelope{EventID: "evt-handoff-err-1", EventType: "assistant.handoff.created", Payload: payload}

		if dup, err := svc.ProcessEvent(ctx, "assistant.handoff.created", env); err == nil || dup {
			t.Fatalf("attempt 1: want error for NATS retry, got dup=%v err=%v", dup, err)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 1: buyer notification must not be lost, got %d", total)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "seller-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 1: seller notification must not be lost, got %d", total)
		}

		resolver.staffErr = nil
		if dup, err := svc.ProcessEvent(ctx, "assistant.handoff.created", env); err != nil || dup {
			t.Fatalf("attempt 2: want success, got dup=%v err=%v", dup, err)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "buyer-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 2: buyer must still have 1 notification, got %d", total)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "seller-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 2: seller must still have 1 notification, got %d", total)
		}
		if _, _, total, _ := svc.ListNotifications(ctx, "cskh-1", "", false, 1, 20); total != 1 {
			t.Fatalf("attempt 2: cskh-1 want 1 notification, got %d", total)
		}
	})
}
