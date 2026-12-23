package sms

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/notification/internal/resilience"
)

const (
	// ModeMock delivers phone OTP via email/Mailpit fallback (default for dev/staging/E2E).
	ModeMock = "mock"
	// ModeHTTP delivers phone OTP via a configurable HTTP SMS gateway endpoint.
	ModeHTTP = "http"

	defaultBrandname   = "NexusMart"
	defaultContentType = "application/json"
	defaultAuthHeader  = "Authorization"
	maxResponseBytes   = 64 << 10
	defaultJSONBodyTpl = `{"phone":"{{phone}}","message":"{{text}}","brandname":"{{brandname}}"}`
)

var providerCodeRe = regexp.MustCompile(`^[0-9A-Za-z]{1,8}$`)

// OTPMessage carries a phone OTP delivery request.
// SECURITY: ToPhone, OTP, and Text MUST NEVER be logged or echoed in errors.
type OTPMessage struct {
	ToPhone     string
	PhoneMasked string
	OTP         string
	ExpiresAt   string
	Text        string
}

// SMSSender defines the outbound SMS OTP delivery interface (UC-PAY02).
type SMSSender interface {
	Mode() string
	IsMock() bool
	SendOTP(ctx context.Context, msg OTPMessage) error
}

// Config configures the SMS sender adapter.
type Config struct {
	Mode          string
	HTTPURL       string
	HTTPMethod    string
	AuthHeader    string
	AuthValue     string
	ContentType   string
	BodyTemplate  string
	Brandname     string
	Timeout       time.Duration
	MaxAttempts   int
	BaseBackoff   time.Duration
	CBMaxFailures int
	CBOpenTimeout time.Duration
	HTTPClient    *http.Client
	Logger        *slog.Logger
}

// ParseMode validates and normalizes SMS_MODE ("mock" default or "http").
func ParseMode(raw string) (string, error) {
	mode := strings.ToLower(strings.TrimSpace(raw))
	switch mode {
	case "", ModeMock:
		return ModeMock, nil
	case ModeHTTP:
		return ModeHTTP, nil
	default:
		return "", fmt.Errorf("unsupported SMS_MODE %q (allowed: %s, %s)", raw, ModeMock, ModeHTTP)
	}
}

// NewSender creates an SMSSender for the configured mode (fail-fast on invalid mode or missing HTTP config).
func NewSender(cfg Config) (SMSSender, error) {
	mode, err := ParseMode(cfg.Mode)
	if err != nil {
		return nil, err
	}
	if mode == ModeMock {
		return &MockSender{}, nil
	}
	return NewHTTPSender(cfg)
}

// MockSender is the default no-op mock SMS sender; NotificationService falls back to Mailpit email delivery.
type MockSender struct{}

func (m *MockSender) Mode() string { return ModeMock }
func (m *MockSender) IsMock() bool { return true }
func (m *MockSender) SendOTP(_ context.Context, _ OTPMessage) error {
	return nil
}

// HTTPSender delivers OTP SMS messages through a configurable HTTP gateway endpoint
// with timeout, exponential backoff retry, and circuit breaker protection (UC-PAY02).
type HTTPSender struct {
	endpoint    string
	method      string
	authHeader  string
	authValue   string
	contentType string
	bodyTpl     string
	brandname   string
	client      *http.Client
	exec        *resilience.Executor
	logger      *slog.Logger
}

// NewHTTPSender constructs a validated configurable HTTP SMS adapter.
func NewHTTPSender(cfg Config) (*HTTPSender, error) {
	rawURL := strings.TrimSpace(cfg.HTTPURL)
	if rawURL == "" {
		return nil, errors.New("SMS_HTTP_URL is required when SMS_MODE=http")
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed == nil || parsed.Host == "" ||
		(parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, errors.New("SMS_HTTP_URL must be a valid http(s) URL")
	}
	method := strings.ToUpper(strings.TrimSpace(cfg.HTTPMethod))
	if method == "" {
		method = http.MethodPost
	}
	if method != http.MethodPost && method != http.MethodPut {
		return nil, fmt.Errorf("unsupported SMS_HTTP_METHOD %q (allowed: POST, PUT)", method)
	}
	authHeader := strings.TrimSpace(cfg.AuthHeader)
	if authHeader == "" {
		authHeader = defaultAuthHeader
	}
	if strings.ContainsAny(authHeader, "\r\n:") {
		return nil, errors.New("SMS_HTTP_AUTH_HEADER contains invalid header characters")
	}
	authValue := strings.TrimSpace(cfg.AuthValue)
	if strings.ContainsAny(authValue, "\r\n") {
		return nil, errors.New("SMS_HTTP_AUTH_VALUE contains invalid header characters")
	}
	contentType := strings.TrimSpace(cfg.ContentType)
	if contentType == "" {
		contentType = defaultContentType
	}
	bodyTpl := strings.TrimSpace(cfg.BodyTemplate)
	if bodyTpl == "" {
		bodyTpl = defaultJSONBodyTpl
	}
	brandname := strings.TrimSpace(cfg.Brandname)
	if brandname == "" {
		brandname = defaultBrandname
	}
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	log := cfg.Logger
	if log == nil {
		log = slog.Default()
	}

	var client *http.Client
	if cfg.HTTPClient != nil {
		cp := *cfg.HTTPClient
		if cp.Timeout <= 0 {
			cp.Timeout = timeout
		}
		cp.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		client = &cp
	} else {
		client = &http.Client{
			Timeout:       timeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}
	}

	exec := resilience.NewExecutor(resilience.Config{
		Name:           "sms-http",
		AttemptTimeout: timeout,
		MaxAttempts:    cfg.MaxAttempts,
		BaseBackoff:    cfg.BaseBackoff,
		CBMaxFailures:  cfg.CBMaxFailures,
		CBOpenTimeout:  cfg.CBOpenTimeout,
		Logger:         log,
	})

	return &HTTPSender{
		endpoint:    rawURL,
		method:      method,
		authHeader:  authHeader,
		authValue:   authValue,
		contentType: contentType,
		bodyTpl:     bodyTpl,
		brandname:   brandname,
		client:      client,
		exec:        exec,
		logger:      log,
	}, nil
}

func (s *HTTPSender) Mode() string { return ModeHTTP }
func (s *HTTPSender) IsMock() bool { return false }

// CircuitState exposes the underlying circuit breaker state for diagnostics and tests.
func (s *HTTPSender) CircuitState() resilience.State {
	if s == nil || s.exec == nil {
		return resilience.StateClosed
	}
	return s.exec.State()
}

// SendOTP renders the configured request body template and posts it to the HTTP SMS gateway.
// SECURITY: Never logs or returns raw phone numbers, OTP codes, SMS text, or auth credentials.
func (s *HTTPSender) SendOTP(ctx context.Context, msg OTPMessage) error {
	phone := strings.TrimSpace(msg.ToPhone)
	otp := strings.TrimSpace(msg.OTP)
	if phone == "" || otp == "" {
		return &resilience.NonRetryableError{Err: errors.New("sms destination phone and otp are required")}
	}
	masked := strings.TrimSpace(msg.PhoneMasked)
	if masked == "" {
		masked = logger.MaskPhone(phone)
	}
	text := strings.TrimSpace(msg.Text)
	if text == "" {
		text = FormatPhoneOTPSMSText(s.brandname, otp)
	}

	bodyBytes := s.renderBody(phone, otp, text, strings.TrimSpace(msg.ExpiresAt))

	err := s.exec.Do(ctx, func(attemptCtx context.Context) error {
		req, reqErr := http.NewRequestWithContext(attemptCtx, s.method, s.endpoint, bytes.NewReader(bodyBytes))
		if reqErr != nil {
			return &resilience.NonRetryableError{Err: errors.New("build sms http request failed")}
		}
		req.Header.Set("Content-Type", s.contentType)
		if s.authValue != "" {
			req.Header.Set(s.authHeader, s.authValue)
		}

		resp, doErr := s.client.Do(req)
		if doErr != nil {
			return errors.New("sms gateway transport error")
		}
		defer func() { _ = resp.Body.Close() }()
		// A body that cannot be read stays a delivery: sending again could charge and text the buyer twice.
		respBody, _ := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))

		switch {
		case resp.StatusCode >= 200 && resp.StatusCode < 300:
			return checkResponseBody(respBody)
		case resp.StatusCode == http.StatusRequestTimeout || resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500:
			return fmt.Errorf("sms gateway transient error status=%d", resp.StatusCode)
		default:
			return &resilience.NonRetryableError{Err: fmt.Errorf("sms gateway rejected request status=%d", resp.StatusCode)}
		}
	})
	if err != nil {
		s.logger.WarnContext(ctx, "sms OTP delivery failed",
			slog.String("mode", s.Mode()),
			slog.String("phone_masked", masked),
			slog.String("error", logger.ScrubSecrets(err.Error())),
		)
		return err
	}
	s.logger.InfoContext(ctx, "sms OTP delivered",
		slog.String("mode", s.Mode()),
		slog.String("phone_masked", masked),
	)
	return nil
}

// checkResponseBody finds failures that a gateway reports in the JSON body of a 2xx response, as SpeedSMS does
// (https://speedsms.vn/sms-api/). A body without a string "status" says nothing, and the HTTP status decides.
// SECURITY: Only the provider's error code reaches the error; its message can repeat the phone number or the text.
func checkResponseBody(body []byte) error {
	var r struct {
		Status string `json:"status"`
		Code   any    `json:"code"`
		Data   struct {
			InvalidPhone []any `json:"invalidPhone"`
		} `json:"data"`
	}
	// Unmarshal fills the fields that match even when others have another type, so its error does not matter here.
	_ = json.Unmarshal(body, &r)

	switch {
	case strings.EqualFold(r.Status, "error"):
		code := fmt.Sprint(r.Code)
		if !providerCodeRe.MatchString(code) {
			code = "unknown"
		}
		err := fmt.Errorf("sms gateway reported error code=%s", code)
		if code == "500" { // "Internal error, please try again"
			return err
		}
		return &resilience.NonRetryableError{Err: err}
	case strings.EqualFold(r.Status, "success") && len(r.Data.InvalidPhone) > 0:
		return &resilience.NonRetryableError{Err: errors.New("sms gateway reported an invalid phone number")}
	default:
		return nil
	}
}

// FormatPhoneOTPSMSText formats a concise 1-segment GSM-7 compliant OTP SMS text
// prefixed with [Brandname] per Vietnam A2P carrier compliance rules.
func FormatPhoneOTPSMSText(brandname, otp string) string {
	bn := strings.TrimSpace(brandname)
	if bn == "" {
		bn = defaultBrandname
	}
	return fmt.Sprintf("[%s] Ma xac thuc OTP cua ban la %s. Co hieu luc trong 5 phut. Khong chia se ma nay.", bn, strings.TrimSpace(otp))
}

func (s *HTTPSender) renderBody(phone, otp, text, expiresAt string) []byte {
	phoneE164 := toVietnamE164(phone)
	ctLower := strings.ToLower(s.contentType)
	encode := func(v string) string { return v }
	switch {
	case strings.Contains(ctLower, "json"):
		encode = jsonEscapeStringContent
	case strings.Contains(ctLower, "x-www-form-urlencoded"):
		encode = url.QueryEscape
	}

	replacer := strings.NewReplacer(
		"{{phone}}", encode(phone),
		"{{phone_e164}}", encode(phoneE164),
		"{{otp}}", encode(otp),
		"{{text}}", encode(text),
		"{{brandname}}", encode(s.brandname),
		"{{expires_at}}", encode(expiresAt),
	)
	return []byte(replacer.Replace(s.bodyTpl))
}

func toVietnamE164(phone string) string {
	p := strings.TrimSpace(phone)
	if strings.HasPrefix(p, "+") {
		return p
	}
	if strings.HasPrefix(p, "0") && len(p) > 1 {
		return "+84" + p[1:]
	}
	if strings.HasPrefix(p, "84") {
		return "+" + p
	}
	return p
}

func jsonEscapeStringContent(s string) string {
	raw, err := json.Marshal(s)
	if err != nil || len(raw) < 2 {
		return ""
	}
	return string(raw[1 : len(raw)-1])
}
