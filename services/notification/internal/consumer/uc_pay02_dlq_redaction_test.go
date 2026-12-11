package consumer

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/services/notification/internal/service"
)

type pay02DLQEntry struct {
	eventID string
	subject string
	payload []byte
	errMsg  string
}

type pay02DLQStore struct {
	entries []pay02DLQEntry
}

func (s *pay02DLQStore) InsertDeadLetter(_ context.Context, eventID, subject string, payload []byte, errMsg string, _ int) error {
	s.entries = append(s.entries, pay02DLQEntry{eventID: eventID, subject: subject, payload: append([]byte(nil), payload...), errMsg: errMsg})
	return nil
}

type pay02DLQPub struct {
	published []struct {
		subject string
		data    []byte
	}
}

func (p *pay02DLQPub) PublishDLQ(_ context.Context, subject string, data []byte) error {
	p.published = append(p.published, struct {
		subject string
		data    []byte
	}{subject: subject, data: append([]byte(nil), data...)})
	return nil
}

type pay02ErrProcessor struct {
	err error
}

func (p pay02ErrProcessor) ProcessEvent(_ context.Context, _ string, _ service.Envelope) (bool, error) {
	return false, p.err
}

type pay02FakeMsg struct {
	subject   string
	data      []byte
	delivered uint64
	acked     bool
	naked     bool
}

func (m *pay02FakeMsg) Subject() string                  { return m.subject }
func (m *pay02FakeMsg) Data() []byte                     { return m.data }
func (m *pay02FakeMsg) Header(string) string             { return "" }
func (m *pay02FakeMsg) NumDelivered() uint64             { return m.delivered }
func (m *pay02FakeMsg) Ack() error                       { m.acked = true; return nil }
func (m *pay02FakeMsg) NakWithDelay(time.Duration) error { m.naked = true; return nil }

func TestUCPAY02_SanitizeDLQRedactsPhoneAndOTP(t *testing.T) {
	// 1. Valid JSON user.phone_otp_requested payload must redact BOTH raw phone and OTP.
	validJSON := []byte(`{"event_id":"evt-otp-dlq-1","event_type":"user.phone_otp_requested","payload":{"user_id":"u-1","email":"buyer@example.com","full_name":"Nguyen Van A","phone":"0901234789","phone_masked":"090****789","otp":"654321"}}`)
	sanitized := string(sanitizeDLQPayload("user.phone_otp_requested", validJSON))
	for _, secret := range []string{"0901234789", "654321", "Nguyen Van A"} {
		if strings.Contains(sanitized, secret) {
			t.Fatalf("sanitized valid JSON DLQ payload leaked %q: %s", secret, sanitized)
		}
	}

	// 2. Malformed/truncated JSON on any subject must also redact raw phone and OTP via regex fallback.
	malformed := []byte(`{"event_id":"evt-2","payload":{"phone":"0901234789","alt":"+84912345678","otp":"654321"`)
	sanitizedOther := string(sanitizeDLQPayload("order.unknown", malformed))
	for _, secret := range []string{"0901234789", "+84912345678", "654321"} {
		if strings.Contains(sanitizedOther, secret) {
			t.Fatalf("sanitized malformed DLQ payload leaked %q: %s", secret, sanitizedOther)
		}
	}

	// 3. End-to-end Consumer.HandleMessage routes malformed phone OTP event to DLQ without leaking phone/OTP in DB, NATS DLQ, or logs.
	var logBuf bytes.Buffer
	dlqStore := &pay02DLQStore{}
	dlqPub := &pay02DLQPub{}
	c := NewTestableConsumer(pay02ErrProcessor{err: service.ErrMalformedPayload}, dlqStore, dlqPub, 3, slog.New(slog.NewJSONHandler(&logBuf, nil)))

	msg := &pay02FakeMsg{
		subject:   "user.phone_otp_requested",
		data:      validJSON,
		delivered: 1,
	}
	c.HandleMessage(context.Background(), msg)

	if !msg.acked {
		t.Fatalf("expected DLQ-routed message to be acked")
	}
	if len(dlqStore.entries) != 1 || len(dlqPub.published) != 1 {
		t.Fatalf("expected 1 DB DLQ entry and 1 NATS DLQ message, got db=%d nats=%d", len(dlqStore.entries), len(dlqPub.published))
	}
	for _, secret := range []string{"0901234789", "654321"} {
		if strings.Contains(string(dlqStore.entries[0].payload), secret) {
			t.Fatalf("dead_letter_events leaked %q", secret)
		}
		if strings.Contains(string(dlqPub.published[0].data), secret) {
			t.Fatalf("NEXUSMART_DLQ leaked %q", secret)
		}
		if strings.Contains(logBuf.String(), secret) {
			t.Fatalf("consumer logs leaked %q", secret)
		}
	}
}
