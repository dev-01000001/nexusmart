package consumer

import (
	"strings"
	"testing"
)

func TestSanitizeDLQPayloadRedactsNewSensitiveSubjectsAndTruncatedOTPH06(t *testing.T) {
	// 1. Valid JSON for user.email_otp_requested, user.email_changed, chat.message_created
	cases := []struct {
		name     string
		subject  string
		raw      string
		forbid   []string
		wantText string
	}{
		{
			name:    "email_otp_requested JSON",
			subject: "user.email_otp_requested",
			raw:     `{"data":{"otp":"654321","new_email":"victim@example.com","old_email":"old@example.com","full_name":"Nguyen Van A"}}`,
			forbid:  []string{"654321", "victim@example.com", "old@example.com", "Nguyen Van A"},
		},
		{
			name:    "chat_message_created JSON",
			subject: "chat.message_created",
			raw:     `{"data":{"preview":"secret chat message content","sender_name":"Tran B","conversation_id":"conv-1"}}`,
			forbid:  []string{"secret chat message content", "Tran B"},
		},
		{
			name:     "truncated email_otp_requested raw",
			subject:  "user.email_otp_requested",
			raw:      `{"data":{"otp":"987654`,
			forbid:   []string{"987654"},
			wantText: `{"redacted":true}`,
		},
		{
			name:     "truncated email_changed raw",
			subject:  "user.email_changed",
			raw:      `{"data":{"new_email":"secret@example.com`,
			forbid:   []string{"secret@example.com"},
			wantText: `{"redacted":true}`,
		},
		{
			name:     "truncated chat_message_created raw",
			subject:  "chat.message_created",
			raw:      `{"data":{"preview":"private bank pin 1234`,
			forbid:   []string{"private bank pin 1234"},
			wantText: `{"redacted":true}`,
		},
		{
			name:    "truncated unknown subject with unclosed otp quote",
			subject: "custom.unknown.event",
			raw:     `{"data":{"otp":"112233`,
			forbid:  []string{"112233"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			out := string(sanitizeDLQPayload(tc.subject, []byte(tc.raw)))
			if tc.wantText != "" && out != tc.wantText {
				t.Fatalf("expected %q, got %q", tc.wantText, out)
			}
			for _, bad := range tc.forbid {
				if strings.Contains(out, bad) {
					t.Fatalf("sanitized DLQ payload leaked %q: %s", bad, out)
				}
			}
		})
	}
}
