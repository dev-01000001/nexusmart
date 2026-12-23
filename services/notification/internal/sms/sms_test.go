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

// SpeedSMS contract: https://speedsms.vn/sms-api/. Failures arrive in the JSON body, so HTTP 200 alone proves nothing.
func TestSMSSender_SpeedSMSRequestAndBodyErrors(t *testing.T) {
	const phone, otp, auth = "0901234789", "654321", "Basic dGVzdC10b2tlbjp4"
	const accepted = `{"status":"success","code":"00","data":{"tranId":1,"totalSMS":1,"totalPrice":250,"invalidPhone":[]}}`

	cases := []struct {
		name      string
		responses []string // the last one repeats
		wantCalls int
		wantErr   string // empty = delivered
		retryable bool
	}{
		{name: "accepted", responses: []string{accepted}, wantCalls: 1},
		{name: "out of balance", responses: []string{`{"status":"error","code":"300","message":"no balance for 0901234789 654321"}`}, wantCalls: 1, wantErr: "code=300"},
		{name: "numeric code", responses: []string{`{"status":"ERROR","code":105,"invalidPhone":["0901234789"]}`}, wantCalls: 1, wantErr: "code=105"},
		{name: "code that is not a code", responses: []string{`{"status":"error","code":"bad 0901234789"}`}, wantCalls: 1, wantErr: "code=unknown"},
		{name: "code that is a phone number", responses: []string{`{"status":"error","code":"0901234789"}`}, wantCalls: 1, wantErr: "code=unknown"},
		{name: "missing code", responses: []string{`{"status":"error"}`}, wantCalls: 1, wantErr: "code=unknown"},
		{name: "internal error then accepted", responses: []string{`{"status":"error","code":"500"}`, accepted}, wantCalls: 2},
		{name: "internal error every time", responses: []string{`{"status":"error","code":"500"}`}, wantCalls: 3, wantErr: "code=500", retryable: true},
		{name: "invalid phone", responses: []string{`{"status":"success","code":"00","data":{"invalidPhone":["0901234789"]}}`}, wantCalls: 1, wantErr: "invalid phone"},
		{name: "plain text", responses: []string{"OK"}, wantCalls: 1},
		{name: "empty body", responses: []string{""}, wantCalls: 1},
		{name: "status of another type", responses: []string{`{"status":true,"data":[]}`}, wantCalls: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var (
				calls  atomic.Int32
				logBuf bytes.Buffer
			)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n := int(calls.Add(1))
				var body struct {
					To      []string `json:"to"`
					Content string   `json:"content"`
					SMSType int      `json:"sms_type"`
					Sender  *string  `json:"sender"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Errorf("decode request: %v", err)
				}
				if r.Header.Get("Authorization") != auth || r.Header.Get("Content-Type") != "application/json" {
					t.Errorf("unexpected headers: %v", r.Header)
				}
				if len(body.To) != 1 || body.To[0] != phone || body.SMSType != 4 || body.Sender == nil || *body.Sender != "" ||
					!strings.Contains(body.Content, otp) {
					t.Errorf("unexpected body: %+v", body)
				}
				_, _ = w.Write([]byte(tc.responses[min(n, len(tc.responses))-1]))
			}))
			defer srv.Close()

			sender, err := NewHTTPSender(Config{
				HTTPURL:       srv.URL + "/index.php/sms/send",
				AuthValue:     auth,
				BodyTemplate:  `{"to":["{{phone}}"],"content":"{{text}}","sms_type":4,"sender":""}`,
				MaxAttempts:   3,
				BaseBackoff:   time.Millisecond,
				CBMaxFailures: tc.wantCalls, // one failure too many opens it
				Logger:        slog.New(slog.NewJSONHandler(&logBuf, nil)),
			})
			if err != nil {
				t.Fatalf("NewHTTPSender: %v", err)
			}
			err = sender.SendOTP(context.Background(), OTPMessage{ToPhone: phone, OTP: otp})

			if int(calls.Load()) != tc.wantCalls {
				t.Errorf("calls = %d, want %d", calls.Load(), tc.wantCalls)
			}
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("want delivered, got %v", err)
				}
			} else {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("error = %v, want %q", err, tc.wantErr)
				}
				if resilience.IsNonRetryable(err) == tc.retryable {
					t.Errorf("retryable = %v, want %v", !tc.retryable, tc.retryable)
				}
				if !tc.retryable && sender.CircuitState() != resilience.StateClosed {
					t.Errorf("a rejected message must not open the circuit breaker")
				}
			}
			out := logBuf.String()
			if err != nil {
				out += err.Error()
			}
			for _, secret := range []string{phone, otp, auth} {
				if strings.Contains(out, secret) {
					t.Errorf("leaked %q: %s", secret, out)
				}
			}
		})
	}
}
