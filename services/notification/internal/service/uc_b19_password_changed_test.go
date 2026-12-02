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

func TestUCB19_PasswordChanged_EmailInAppAndIdempotency(t *testing.T) {
	var logBuf bytes.Buffer
	repo := newMemRepo()
	mail := &recordingMailer{txChecker: &repo.inTx}
	resolver := &stubUserResolver{
		emails: map[string]string{
			"u-pw-1": "buyer-sec@nexusmart.local",
			"u-pw-2": "reset-sec@nexusmart.local",
		},
		txChecker: &repo.inTx,
	}
	svc := NewNotificationService(repo, mail, resolver, slog.New(slog.NewJSONHandler(&logBuf, nil)))
	svc.SetWebBaseURL("https://shop.nexusmart.vn/")

	// Even when the user disables system_email, security alert email MUST still send.
	if _, err := svc.UpdatePreferences(context.Background(), store.Preferences{
		UserID:      "u-pw-1",
		OrderInApp:  true,
		SystemInApp: true,
		SystemEmail: false,
	}); err != nil {
		t.Fatalf("UpdatePreferences: %v", err)
	}

	const wantTitle = "Mật khẩu tài khoản NexusMart đã được thay đổi"
	const wantWarning = "Nếu không phải bạn, hãy đặt lại mật khẩu ngay"
	const wantLink = "https://shop.nexusmart.vn/forgot-password"

	t.Run("via change sends 1 email + 1 in-app, resolves email via UserService, and deduplicates duplicate event_id", func(t *testing.T) {
		payload, _ := json.Marshal(map[string]any{
			"user_id":    "u-pw-1",
			"changed_at": "2026-12-02T01:30:00Z", // 02/12/2026 08:30 (GMT+7)
			"via":        "change",
		})
		env := Envelope{
			EventID:    "evt-pw-changed-1",
			EventType:  "user.password_changed",
			OccurredAt: "2026-12-02T01:30:00Z",
			Payload:    payload,
		}

		// Simulate transient SMTP failure first, then recover -> still exactly 1 email & 1 in-app.
		mail.err = errors.New("smtp dial timeout")
		if _, err := svc.ProcessEvent(context.Background(), "user.password_changed", env); err == nil {
			t.Fatalf("expected error on SMTP failure")
		}
		mail.err = nil

		dup, err := svc.ProcessEvent(context.Background(), "user.password_changed", env)
		if err != nil || dup {
			t.Fatalf("ProcessEvent retry: dup=%v err=%v", dup, err)
		}

		// Re-delivering exact same event_id MUST be a duplicate no-op (no second email, no second in-app).
		dup2, err := svc.ProcessEvent(context.Background(), "user.password_changed", env)
		if err != nil || !dup2 {
			t.Fatalf("ProcessEvent duplicate redelivery: want dup=true err=nil, got dup=%v err=%v", dup2, err)
		}

		if len(mail.sent) != 1 {
			t.Fatalf("sent emails = %d, want 1", len(mail.sent))
		}
		msg := mail.sent[0]
		if msg.To != "buyer-sec@nexusmart.local" {
			t.Errorf("email To = %q, want buyer-sec@nexusmart.local", msg.To)
		}
		if msg.Subject != wantTitle {
			t.Errorf("email Subject = %q, want %q", msg.Subject, wantTitle)
		}
		for _, want := range []string{"02/12/2026 08:30 (GMT+7)", wantWarning, wantLink} {
			if !strings.Contains(msg.Body, want) {
				t.Errorf("email Body missing %q; got:\n%s", want, msg.Body)
			}
		}
		for _, forbidden := range []string{"token=", "reset_token", "password="} {
			if strings.Contains(strings.ToLower(msg.Subject+"\n"+msg.Body), forbidden) {
				t.Errorf("SECURITY: email must not contain %q; got:\n%s", forbidden, msg.Body)
			}
		}

		notifs, _, total, err := svc.ListNotifications(context.Background(), "u-pw-1", store.CategorySystem, false, 1, 20)
		if err != nil {
			t.Fatalf("ListNotifications: %v", err)
		}
		if total != 1 || len(notifs) != 1 {
			t.Fatalf("in-app notifications = %d (total=%d), want 1", len(notifs), total)
		}
		n := notifs[0]
		if n.Title != wantTitle {
			t.Errorf("in-app Title = %q, want %q", n.Title, wantTitle)
		}
		for _, want := range []string{"02/12/2026 08:30 (GMT+7)", wantWarning} {
			if !strings.Contains(n.Body, want) {
				t.Errorf("in-app Body missing %q; got: %q", want, n.Body)
			}
		}
		for _, forbidden := range []string{"http://", "https://", wantLink} {
			if strings.Contains(n.Body, forbidden) {
				t.Errorf("in-app Body must not contain raw URL %q (button uses Link); got: %q", forbidden, n.Body)
			}
		}
		if n.Link != "/forgot-password" {
			t.Errorf("in-app Link = %q, want /forgot-password", n.Link)
		}
		if strings.Contains(strings.ToLower(n.Title+n.Body+n.Link), "token=") {
			t.Errorf("SECURITY: in-app notification must not contain token: %+v", n)
		}
		if resolver.calledInTx || mail.calledInTx {
			t.Fatalf("external gRPC/SMTP I/O must never run inside DB tx")
		}
	})

	t.Run("via reset formats Vietnam time and includes reset link without token", func(t *testing.T) {
		beforeMails := len(mail.sent)
		payload, _ := json.Marshal(map[string]any{
			"user_id":    "u-pw-2",
			"changed_at": "2026-12-02T17:45:00Z", // 03/12/2026 00:45 (GMT+7)
			"via":        "reset",
		})
		env := Envelope{
			EventID:    "evt-pw-changed-reset-1",
			EventType:  "user.password_changed",
			OccurredAt: "2026-12-02T17:45:00Z",
			Payload:    payload,
		}
		dup, err := svc.ProcessEvent(context.Background(), "user.password_changed", env)
		if err != nil || dup {
			t.Fatalf("ProcessEvent(via=reset): dup=%v err=%v", dup, err)
		}
		if len(mail.sent) != beforeMails+1 {
			t.Fatalf("expected 1 new email, got %d", len(mail.sent)-beforeMails)
		}
		msg := mail.sent[len(mail.sent)-1]
		if msg.To != "reset-sec@nexusmart.local" || msg.Subject != wantTitle {
			t.Fatalf("unexpected reset email header: to=%q subj=%q", msg.To, msg.Subject)
		}
		for _, want := range []string{"03/12/2026 00:45 (GMT+7)", wantWarning, wantLink} {
			if !strings.Contains(msg.Body, want) {
				t.Errorf("reset email Body missing %q; got:\n%s", want, msg.Body)
			}
		}
		notifs, _, total, _ := svc.ListNotifications(context.Background(), "u-pw-2", store.CategorySystem, false, 1, 20)
		if total != 1 || len(notifs) != 1 || !strings.Contains(notifs[0].Body, "03/12/2026 00:45 (GMT+7)") || !strings.Contains(notifs[0].Body, wantWarning) {
			t.Fatalf("unexpected reset in-app notifications: %+v", notifs)
		}
		for _, forbidden := range []string{"http://", "https://", wantLink} {
			if strings.Contains(notifs[0].Body, forbidden) {
				t.Errorf("reset in-app Body must not contain raw URL %q; got: %q", forbidden, notifs[0].Body)
			}
		}
		if notifs[0].Link != "/forgot-password" {
			t.Errorf("reset in-app Link = %q, want /forgot-password", notifs[0].Link)
		}
	})

	t.Run("malformed payload without user_id returns ErrMalformedPayload", func(t *testing.T) {
		env := Envelope{
			EventID:   "evt-pw-changed-bad",
			EventType: "user.password_changed",
			Payload:   []byte(`{"changed_at":"2026-12-02T01:30:00Z","via":"change"}`),
		}
		if _, err := svc.ProcessEvent(context.Background(), "user.password_changed", env); !errors.Is(err, ErrMalformedPayload) {
			t.Fatalf("missing user_id: want ErrMalformedPayload, got %v", err)
		}
	})

	t.Run("transient UserService lookup failure does not mark processed_events", func(t *testing.T) {
		resolver.userErr = status.Error(codes.Unavailable, "user service down")
		defer func() { resolver.userErr = nil }()

		payload, _ := json.Marshal(map[string]any{
			"user_id":    "u-pw-transient",
			"changed_at": "2026-12-02T01:30:00Z",
			"via":        "change",
		})
		env := Envelope{
			EventID:   "evt-pw-changed-transient",
			EventType: "user.password_changed",
			Payload:   payload,
		}
		if _, err := svc.ProcessEvent(context.Background(), "user.password_changed", env); err == nil {
			t.Fatalf("expected error on transient UserService failure")
		}
		if processed, _ := repo.IsEventProcessed(context.Background(), env.EventID); processed {
			t.Fatalf("transient failure must not write processed_events")
		}
	})
}
