package events

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
)

func TestPhoneOTPRequestedPayloadJSONContract(t *testing.T) {
	payload := PhoneOTPRequestedPayload{
		UserID:      "u-123",
		Email:       "buyer@example.com",
		FullName:    "Nguyen Van A",
		Phone:       "0901234789",
		PhoneMasked: "090****789",
		OTP:         "654321",
		ExpiresAt:   "2026-11-24T10:05:00Z",
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	var decoded map[string]string
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("json.Unmarshal: %v", err)
	}
	want := map[string]string{
		"user_id":      "u-123",
		"email":        "buyer@example.com",
		"full_name":    "Nguyen Van A",
		"phone":        "0901234789",
		"phone_masked": "090****789",
		"otp":          "654321",
		"expires_at":   "2026-11-24T10:05:00Z",
	}
	if len(decoded) != len(want) {
		t.Fatalf("field count = %d, want %d: %v", len(decoded), len(want), decoded)
	}
	for k, v := range want {
		if decoded[k] != v {
			t.Fatalf("field %q = %q, want %q", k, decoded[k], v)
		}
	}
}

type stubJSPublisher struct {
	calls    int
	msgs     []*nats.Msg
	publishF func(call int, m *nats.Msg, opts ...nats.PubOpt) (*nats.PubAck, error)
}

func (f *stubJSPublisher) PublishMsg(m *nats.Msg, opts ...nats.PubOpt) (*nats.PubAck, error) {
	f.calls++
	f.msgs = append(f.msgs, m)
	if f.publishF != nil {
		return f.publishF(f.calls, m, opts...)
	}
	return &nats.PubAck{Stream: "NEXUSMART", Sequence: uint64(f.calls)}, nil
}

func TestNATSPublisherAutoReEnsuresStreamAndRetriesOnNoStreamResponse(t *testing.T) {
	ensureCalls := 0
	fakeJS := &stubJSPublisher{
		publishF: func(call int, m *nats.Msg, _ ...nats.PubOpt) (*nats.PubAck, error) {
			if call == 1 {
				return nil, nats.ErrNoStreamResponse
			}
			return &nats.PubAck{Stream: "NEXUSMART", Sequence: 1}, nil
		},
	}
	pub := &NATSPublisher{
		pubJS:          fakeJS,
		stream:         "NEXUSMART",
		publishTimeout: 2 * time.Second,
		ensureStreamFn: func() error {
			ensureCalls++
			return nil
		},
	}

	err := pub.PublishUserRegistered(context.Background(), UserRegisteredPayload{
		UserID:    "user-1",
		Email:     "buyer@example.com",
		FullName:  "Buyer One",
		OTP:       "123456",
		ExpiresAt: "2026-12-07T04:20:00Z",
	})
	if err != nil {
		t.Fatalf("PublishUserRegistered returned error after stream recovery: %v", err)
	}
	if ensureCalls != 1 {
		t.Fatalf("ensureStream calls = %d, want 1", ensureCalls)
	}
	if fakeJS.calls != 2 {
		t.Fatalf("PublishMsg calls = %d, want 2", fakeJS.calls)
	}
	firstID := fakeJS.msgs[0].Header.Get(nats.MsgIdHdr)
	retryID := fakeJS.msgs[1].Header.Get(nats.MsgIdHdr)
	if firstID == "" || firstID != retryID {
		t.Fatalf("expected identical non-empty Nats-Msg-Id across retry, got %q vs %q", firstID, retryID)
	}
	if fakeJS.msgs[1].Subject != "user.registered" {
		t.Fatalf("subject = %q, want user.registered", fakeJS.msgs[1].Subject)
	}
}

func TestNATSPublisherDoesNotReEnsureOnNonStreamError(t *testing.T) {
	ensureCalls := 0
	fakeJS := &stubJSPublisher{
		publishF: func(_ int, _ *nats.Msg, _ ...nats.PubOpt) (*nats.PubAck, error) {
			return nil, errors.New("nats: connection closed")
		},
	}
	pub := &NATSPublisher{
		pubJS:          fakeJS,
		stream:         "NEXUSMART",
		publishTimeout: 2 * time.Second,
		ensureStreamFn: func() error {
			ensureCalls++
			return nil
		},
	}

	err := pub.PublishUserRegistered(context.Background(), UserRegisteredPayload{
		UserID: "user-2",
		Email:  "buyer2@example.com",
	})
	if err == nil {
		t.Fatal("expected error when publish fails with connection error")
	}
	if ensureCalls != 0 {
		t.Fatalf("ensureStream calls = %d, want 0", ensureCalls)
	}
	if fakeJS.calls != 1 {
		t.Fatalf("PublishMsg calls = %d, want 1", fakeJS.calls)
	}
}

func TestNATSPublisherPropagatesReEnsureStreamError(t *testing.T) {
	ensureCalls := 0
	fakeJS := &stubJSPublisher{
		publishF: func(_ int, _ *nats.Msg, _ ...nats.PubOpt) (*nats.PubAck, error) {
			return nil, nats.ErrNoStreamResponse
		},
	}
	pub := &NATSPublisher{
		pubJS:          fakeJS,
		stream:         "NEXUSMART",
		publishTimeout: 2 * time.Second,
		ensureStreamFn: func() error {
			ensureCalls++
			return errors.New("jetstream disabled")
		},
	}

	err := pub.PublishUserRegistered(context.Background(), UserRegisteredPayload{
		UserID: "user-3",
		Email:  "buyer3@example.com",
	})
	if err == nil {
		t.Fatal("expected error when re-ensuring stream fails")
	}
	if !errors.Is(err, nats.ErrNoStreamResponse) {
		t.Fatalf("expected wrapped nats.ErrNoStreamResponse, got %v", err)
	}
	if !strings.Contains(err.Error(), "jetstream disabled") {
		t.Fatalf("expected ensure error context in %v", err)
	}
	if ensureCalls != 1 {
		t.Fatalf("ensureStream calls = %d, want 1", ensureCalls)
	}
	if fakeJS.calls != 1 {
		t.Fatalf("PublishMsg calls = %d, want 1 (no blind retry when ensure fails)", fakeJS.calls)
	}
}
