package sms

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/notification/internal/resilience"
)

func TestSMSSender_MockDefaultAndConfigValidation(t *testing.T) {
	mock, err := NewSender(Config{})
	if err != nil {
		t.Fatalf("empty SMS config should default to mock, got %v", err)
	}
	if !mock.IsMock() || mock.Mode() != ModeMock {
		t.Fatalf("expected mock sender, got mode=%q isMock=%v", mock.Mode(), mock.IsMock())
	}
	if err := mock.SendOTP(context.Background(), OTPMessage{ToPhone: "0901234789", OTP: "654321"}); err != nil {
		t.Fatalf("mock SendOTP failed: %v", err)
	}

	if _, err := NewSender(Config{Mode: "invalid"}); err == nil {
		t.Fatalf("expected error on unsupported SMS_MODE")
	}
	if _, err := NewSender(Config{Mode: ModeHTTP}); err == nil {
		t.Fatalf("expected error on SMS_MODE=http without SMS_HTTP_URL")
	}
}

func TestSMSSender_HTTPAdapter_Template_LogRedaction_RetryAndCircuitBreaker(t *testing.T) {
	var (
		gotAuth   string
		gotMethod string
		gotBody   map[string]any
		calls     atomic.Int32
		fail503   atomic.Bool
		fail400   atomic.Bool
		logBuf    bytes.Buffer
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if fail400.Load() {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":"bad request for 0901234789 otp 654321"}`))
			return
		}
		if fail503.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"error":"upstream down"}`))
			return
		}
		gotMethod = r.Method
		gotAuth = r.Header.Get("X-SMS-Key")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Errorf("decode sms request json: %v", err)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	logger := slog.New(slog.NewJSONHandler(&logBuf, nil))
	sender, err := NewHTTPSender(Config{
		Mode:          ModeHTTP,
		HTTPURL:       srv.URL + "/send",
		HTTPMethod:    http.MethodPost,
		AuthHeader:    "X-SMS-Key",
		AuthValue:     "super-secret-sms-api-key",
		ContentType:   "application/json",
		BodyTemplate:  `{"to":"{{phone_e164}}","local":"{{phone}}","code":"{{otp}}","msg":"{{text}}","sender":"{{brandname}}"}`,
		Brandname:     "NexusMart",
		Timeout:       time.Second,
		MaxAttempts:   2,
		BaseBackoff:   5 * time.Millisecond,
		CBMaxFailures: 2,
		CBOpenTimeout: time.Minute,
		Logger:        logger,
	})
	if err != nil {
		t.Fatalf("NewHTTPSender: %v", err)
	}

	// 1. Success delivery with custom template and header.
	err = sender.SendOTP(context.Background(), OTPMessage{
		ToPhone:     "0901234789",
		PhoneMasked: "090****789",
		OTP:         "654321",
		ExpiresAt:   "2026-12-11T10:05:00Z",
	})
	if err != nil {
		t.Fatalf("SendOTP: %v", err)
	}
	if gotMethod != http.MethodPost || gotAuth != "super-secret-sms-api-key" {
		t.Fatalf("unexpected method=%q auth=%q", gotMethod, gotAuth)
	}
	if gotBody["to"] != "+84901234789" || gotBody["local"] != "0901234789" || gotBody["code"] != "654321" || gotBody["sender"] != "NexusMart" {
		t.Fatalf("unexpected SMS JSON payload: %+v", gotBody)
	}
	if msg, _ := gotBody["msg"].(string); !strings.Contains(msg, "[NexusMart]") || !strings.Contains(msg, "654321") {
		t.Fatalf("unexpected SMS message text: %q", msg)
	}

	// 2. 400 rejection does NOT retry, does NOT trip CB, and NEVER leaks raw phone/OTP from response body!
	fail400.Store(true)
	callsBefore := calls.Load()
	err = sender.SendOTP(context.Background(), OTPMessage{
		ToPhone:     "0901234789",
		PhoneMasked: "090****789",
		OTP:         "654321",
	})
	if err == nil || !resilience.IsNonRetryable(err) {
		t.Fatalf("expected NonRetryableError on 400, got %v", err)
	}
	if strings.Contains(err.Error(), "0901234789") || strings.Contains(err.Error(), "654321") {
		t.Fatalf("SMS error leaked raw phone or OTP: %q", err.Error())
	}
	if calls.Load()-callsBefore != 1 {
		t.Fatalf("400 must not retry, got %d calls", calls.Load()-callsBefore)
	}
	if sender.CircuitState() != resilience.StateClosed {
		t.Fatalf("400 must not trip CB, state=%s", sender.CircuitState())
	}

	// 3. 503 retries up to MaxAttempts=2 and trips circuit breaker.
	fail400.Store(false)
	fail503.Store(true)
	callsBefore = calls.Load()
	err = sender.SendOTP(context.Background(), OTPMessage{
		ToPhone:     "0901234789",
		PhoneMasked: "090****789",
		OTP:         "654321",
	})
	if err == nil {
		t.Fatalf("expected error on 503")
	}
	if calls.Load()-callsBefore != 2 {
		t.Fatalf("expected 2 retry attempts on 503, got %d", calls.Load()-callsBefore)
	}
	if sender.CircuitState() != resilience.StateOpen {
		t.Fatalf("expected CB open after 2 consecutive 503s, got %s", sender.CircuitState())
	}
	err = sender.SendOTP(context.Background(), OTPMessage{ToPhone: "0901234789", OTP: "654321"})
	if !errors.Is(err, resilience.ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen while open, got %v", err)
	}

	// 4. Verify logs NEVER contain raw phone, raw OTP, or API key secret.
	logged := logBuf.String()
	for _, secret := range []string{"0901234789", "654321", "super-secret-sms-api-key"} {
		if strings.Contains(logged, secret) {
			t.Fatalf("SMS logs leaked sensitive value %q:\n%s", secret, logged)
		}
	}
	if !strings.Contains(logged, "090****789") {
		t.Fatalf("expected masked phone in logs:\n%s", logged)
	}
}
