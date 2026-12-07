package service

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/notification/internal/store"
)

func TestEmailChangeOTPAndChangedEvents(t *testing.T) {
	repo := newMemRepo()
	mockMail := &recordingMailer{}
	svc := NewNotificationService(repo, mockMail, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx := context.Background()

	// Seed existing contact with old email.
	repo.contacts["user-email-1"] = store.UserContact{
		UserID:   "user-email-1",
		Email:    "old@nexusmart.vn",
		FullName: "Nguyen Van A",
	}

	// 1. user.email_otp_requested sends OTP strictly to new_email, never stored in-app, never overwrites contact cache.
	otpPayload, _ := json.Marshal(map[string]any{
		"user_id":    "user-email-1",
		"new_email":  "new-addr@nexusmart.vn",
		"full_name":  "Nguyen Van A",
		"otp":        "654321",
		"expires_at": time.Date(2026, 12, 7, 10, 5, 0, 0, time.UTC).Format(time.RFC3339),
	})
	dup, err := svc.ProcessEvent(ctx, "user.email_otp_requested", Envelope{
		EventID:    "evt-email-otp-1",
		EventType:  "user.email_otp_requested",
		OccurredAt: time.Now().UTC().Format(time.RFC3339),
		Payload:    otpPayload,
	})
	if err != nil || dup {
		t.Fatalf("ProcessEvent(user.email_otp_requested): dup=%v err=%v", dup, err)
	}
	if len(mockMail.sent) != 1 {
		t.Fatalf("want 1 OTP email sent, got %d", len(mockMail.sent))
	}
	otpMsg := mockMail.sent[0]
	if otpMsg.To != "new-addr@nexusmart.vn" || !strings.Contains(otpMsg.Body, "654321") || strings.Contains(otpMsg.Subject, "654321") {
		t.Fatalf("unexpected OTP email: %+v", otpMsg)
	}
	inAppList, _, _, _ := repo.ListNotifications(ctx, "user-email-1", "", false, 10, 0)
	if len(inAppList) != 0 {
		t.Fatalf("OTP must never create in-app notification, got %d", len(inAppList))
	}
	if got := repo.contacts["user-email-1"].Email; got != "old@nexusmart.vn" {
		t.Fatalf("OTP request must not overwrite cached email before verification, got %q", got)
	}

	// 2. user.email_changed sends security alert to old_email, creates in-app notice with masked email, and updates contact cache.
	changedPayload, _ := json.Marshal(map[string]any{
		"user_id":    "user-email-1",
		"old_email":  "old@nexusmart.vn",
		"new_email":  "new-addr@nexusmart.vn",
		"full_name":  "Nguyen Van A",
		"changed_at": time.Date(2026, 12, 7, 10, 2, 0, 0, time.UTC).Format(time.RFC3339),
	})
	dup, err = svc.ProcessEvent(ctx, "user.email_changed", Envelope{
		EventID:    "evt-email-changed-1",
		EventType:  "user.email_changed",
		OccurredAt: time.Now().UTC().Format(time.RFC3339),
		Payload:    changedPayload,
	})
	if err != nil || dup {
		t.Fatalf("ProcessEvent(user.email_changed): dup=%v err=%v", dup, err)
	}
	if len(mockMail.sent) != 2 {
		t.Fatalf("want 2 total emails sent, got %d", len(mockMail.sent))
	}
	alertMsg := mockMail.sent[1]
	if alertMsg.To != "old@nexusmart.vn" || !strings.Contains(alertMsg.Body, "ne***r@nexusmart.vn") {
		t.Fatalf("unexpected email changed alert: %+v", alertMsg)
	}
	inAppList, _, _, _ = repo.ListNotifications(ctx, "user-email-1", "", false, 10, 0)
	if len(inAppList) != 1 || !strings.Contains(inAppList[0].Body, "ne***r@nexusmart.vn") {
		t.Fatalf("expected 1 in-app email change notice, got %+v", inAppList)
	}
	if got := repo.contacts["user-email-1"].Email; got != "new-addr@nexusmart.vn" {
		t.Fatalf("expected updated cached email new-addr@nexusmart.vn, got %q", got)
	}

	// Duplicate delivery is idempotent.
	dup, err = svc.ProcessEvent(ctx, "user.email_changed", Envelope{
		EventID:    "evt-email-changed-1",
		EventType:  "user.email_changed",
		OccurredAt: time.Now().UTC().Format(time.RFC3339),
		Payload:    changedPayload,
	})
	if err != nil || !dup || len(mockMail.sent) != 2 {
		t.Fatalf("duplicate user.email_changed: dup=%v err=%v sent=%d", dup, err, len(mockMail.sent))
	}
}
