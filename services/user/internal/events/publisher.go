package events

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/nats-io/nats.go"
	"github.com/nexusmart/core/pkg/common/jetstream"
	"github.com/nexusmart/core/pkg/common/telemetry"
)

const defaultPublishTimeout = 5 * time.Second

// Envelope matches docs/contracts.md Section 5 canonical JSON event envelope.
type Envelope struct {
	EventID    string `json:"event_id"`
	EventType  string `json:"event_type"`
	TraceID    string `json:"trace_id"`
	OccurredAt string `json:"occurred_at"`
	Payload    any    `json:"payload"`
}

// UserRegisteredPayload is emitted on `user.registered`.
type UserRegisteredPayload struct {
	UserID    string `json:"user_id"`
	Email     string `json:"email"`
	FullName  string `json:"full_name"`
	OTP       string `json:"otp"`
	ExpiresAt string `json:"expires_at"`
	IsResend  bool   `json:"is_resend,omitempty"`
}

// PasswordResetRequestedPayload is emitted on `user.password_reset_requested`.
// SECURITY: ResetToken must never be logged by publisher or consumer.
type PasswordResetRequestedPayload struct {
	UserID     string `json:"user_id"`
	Email      string `json:"email"`
	FullName   string `json:"full_name"`
	ResetToken string `json:"reset_token"`
	ExpiresAt  string `json:"expires_at"`
	SiteHost   string `json:"site_host,omitempty"`
}

// SubjectShopReviewed is the NATS JetStream subject for shop review decisions (UC-A01).
const SubjectShopReviewed = "user.shop_reviewed"

// SubjectSitePublishReviewed is the NATS JetStream subject for a final decision on storefront content.
const SubjectSitePublishReviewed = "user.site_publish_reviewed"

// SitePublishReviewedPayload is emitted on `user.site_publish_reviewed` via outbox_events (docs/contracts.md §5).
// Decision is APPROVED or REJECTED; Kind is SITE, ROLLBACK or PAGE.
type SitePublishReviewedPayload struct {
	ReviewID    string `json:"review_id"`
	ShopID      string `json:"shop_id"`
	OwnerUserID string `json:"owner_user_id"`
	ShopName    string `json:"shop_name"`
	Kind        string `json:"kind"`
	PageID      string `json:"page_id,omitempty"`
	PageTitle   string `json:"page_title,omitempty"`
	Decision    string `json:"decision"`
	Reason      string `json:"reason"`
}

// SubjectPasswordChanged is the NATS JetStream subject emitted when a user changes or resets their password (UC-B19).
const SubjectPasswordChanged = "user.password_changed"

// PasswordChangedPayload is emitted on `user.password_changed` via outbox_events (docs/contracts.md §5).
// SECURITY: Must never contain a password, reset token, or raw IP address.
type PasswordChangedPayload struct {
	UserID    string `json:"user_id"`
	ChangedAt string `json:"changed_at"`
	Via       string `json:"via"`
}

// ShopReviewedPayload is emitted on `user.shop_reviewed` via outbox_events (docs/contracts.md §5).
type ShopReviewedPayload struct {
	ShopID      string `json:"shop_id"`
	OwnerUserID string `json:"owner_user_id"`
	ShopName    string `json:"shop_name"`
	Decision    string `json:"decision"`
	Reason      string `json:"reason"`
}

// ShopBankAccountOTPPayload is emitted on `user.shop_bank_account_otp`.
// SECURITY: OTP must never be logged by publisher or consumer.
type ShopBankAccountOTPPayload struct {
	UserID              string `json:"user_id"`
	ShopID              string `json:"shop_id"`
	Email               string `json:"email"`
	FullName            string `json:"full_name"`
	OTP                 string `json:"otp"`
	ExpiresAt           string `json:"expires_at"`
	BankCode            string `json:"bank_code"`
	AccountNumberMasked string `json:"account_number_masked"`
}

// PhoneOTPRequestedPayload is emitted on `user.phone_otp_requested`.
// SECURITY: Both OTP and raw Phone must never be logged by publisher or consumer,
// and must be redacted before persisting to dead_letter_events or publishing to NEXUSMART_DLQ.
type PhoneOTPRequestedPayload struct {
	UserID      string `json:"user_id"`
	Email       string `json:"email"`
	FullName    string `json:"full_name"`
	Phone       string `json:"phone"`
	PhoneMasked string `json:"phone_masked"`
	OTP         string `json:"otp"`
	ExpiresAt   string `json:"expires_at"`
}

// EmailOTPRequestedPayload is emitted directly on `user.email_otp_requested` (UC-B19).
// SECURITY: OTP must never be stored in outbox_events or logged by publisher or consumer.
type EmailOTPRequestedPayload struct {
	UserID    string `json:"user_id"`
	NewEmail  string `json:"new_email"`
	FullName  string `json:"full_name"`
	OTP       string `json:"otp"`
	ExpiresAt string `json:"expires_at"`
}

// SubjectEmailChanged is the NATS JetStream subject emitted via outbox when a user changes their email (UC-B19).
const SubjectEmailChanged = "user.email_changed"

// EmailChangedPayload is emitted on `user.email_changed` via outbox_events (docs/contracts.md §5).
type EmailChangedPayload struct {
	UserID    string `json:"user_id"`
	OldEmail  string `json:"old_email"`
	NewEmail  string `json:"new_email"`
	FullName  string `json:"full_name"`
	ChangedAt string `json:"changed_at"`
}

// SubjectShopStatusChanged is the NATS JetStream subject for shop status transitions (F12).
const SubjectShopStatusChanged = "user.shop_status_changed"

// ShopStatusChangedPayload is emitted on `user.shop_status_changed` via outbox_events (docs/contracts.md §5).
type ShopStatusChangedPayload struct {
	ShopID      string `json:"shop_id"`
	OwnerUserID string `json:"owner_user_id"`
	ShopName    string `json:"shop_name"`
	FromStatus  string `json:"from_status"`
	ToStatus    string `json:"to_status"`
	Reason      string `json:"reason"`
	ActorID     string `json:"actor_id"`
	ApproverID  string `json:"approver_id"`
	Version     int64  `json:"version"`
	OccurredAt  string `json:"occurred_at"`
}

// Publisher publishes domain events to NATS JetStream.
type Publisher interface {
	PublishUserRegistered(ctx context.Context, payload UserRegisteredPayload) error
	PublishPasswordResetRequested(ctx context.Context, payload PasswordResetRequestedPayload) error
	PublishShopBankAccountOTP(ctx context.Context, payload ShopBankAccountOTPPayload) error
	PublishPhoneOTPRequested(ctx context.Context, payload PhoneOTPRequestedPayload) error
	PublishEmailOTPRequested(ctx context.Context, payload EmailOTPRequestedPayload) error
}

type jsPublisher interface {
	PublishMsg(m *nats.Msg, opts ...nats.PubOpt) (*nats.PubAck, error)
}

// NATSPublisher implements Publisher using NATS JetStream.
type NATSPublisher struct {
	js             nats.JetStreamContext
	pubJS          jsPublisher
	stream         string
	ensureStreamFn func() error
	publishTimeout time.Duration
}

// NewNATSPublisher initializes JetStream and ensures the NEXUSMART stream exists idempotently.
func NewNATSPublisher(nc *nats.Conn, stream string) (*NATSPublisher, error) {
	if stream == "" {
		stream = "NEXUSMART"
	}
	js, err := nc.JetStream()
	if err != nil {
		return nil, fmt.Errorf("init jetstream: %w", err)
	}

	p := &NATSPublisher{
		js:             js,
		pubJS:          js,
		stream:         stream,
		publishTimeout: defaultPublishTimeout,
		ensureStreamFn: func() error {
			return ensureStream(js, stream)
		},
	}
	if err := p.EnsureStream(); err != nil {
		return nil, err
	}
	return p, nil
}

func ensureStream(js nats.JetStreamContext, stream string) error {
	return jetstream.EnsurePrimaryStream(js, stream)
}

// EnsureStream idempotently ensures the primary JetStream stream exists with canonical subjects.
// Safe to invoke on NATS reconnect or after transient stream recreation.
func (p *NATSPublisher) EnsureStream() error {
	if p.ensureStreamFn != nil {
		return p.ensureStreamFn()
	}
	if p.js == nil {
		return errors.New("jetstream context is not initialized")
	}
	return ensureStream(p.js, p.stream)
}

func isMissingStreamPublishErr(err error) bool {
	return errors.Is(err, nats.ErrNoStreamResponse) || errors.Is(err, nats.ErrStreamNotFound)
}

// JetStream returns the underlying JetStreamContext for OutboxRelay publishing.
func (p *NATSPublisher) JetStream() nats.JetStreamContext {
	return p.js
}

func (p *NATSPublisher) PublishUserRegistered(ctx context.Context, payload UserRegisteredPayload) error {
	return p.publish(ctx, "user.registered", payload)
}

func (p *NATSPublisher) PublishPasswordResetRequested(ctx context.Context, payload PasswordResetRequestedPayload) error {
	return p.publish(ctx, "user.password_reset_requested", payload)
}

func (p *NATSPublisher) PublishShopBankAccountOTP(ctx context.Context, payload ShopBankAccountOTPPayload) error {
	return p.publish(ctx, "user.shop_bank_account_otp", payload)
}

func (p *NATSPublisher) PublishPhoneOTPRequested(ctx context.Context, payload PhoneOTPRequestedPayload) error {
	return p.publish(ctx, "user.phone_otp_requested", payload)
}

func (p *NATSPublisher) PublishEmailOTPRequested(ctx context.Context, payload EmailOTPRequestedPayload) error {
	return p.publish(ctx, "user.email_otp_requested", payload)
}

func (p *NATSPublisher) publish(ctx context.Context, subject string, payload any) error {
	eventID := uuid.NewString()
	traceID := telemetry.TraceIDFromContext(ctx)

	env := Envelope{
		EventID:    eventID,
		EventType:  subject,
		TraceID:    traceID,
		OccurredAt: time.Now().UTC().Format(time.RFC3339),
		Payload:    payload,
	}
	data, err := json.Marshal(env)
	if err != nil {
		return fmt.Errorf("marshal event %s: %w", subject, err)
	}

	msg := nats.NewMsg(subject)
	msg.Data = data
	msg.Header.Set(nats.MsgIdHdr, eventID)

	carrier := make(map[string]string)
	telemetry.InjectTraceHeaders(ctx, carrier)
	for k, v := range carrier {
		msg.Header.Set(k, v)
	}

	pubJS := p.pubJS
	if pubJS == nil {
		pubJS = p.js
	}
	if pubJS == nil {
		return fmt.Errorf("publish %s: jetstream publisher not initialized", subject)
	}

	pubCtx := ctx
	cancel := func() {}
	timeout := p.publishTimeout
	if timeout <= 0 {
		timeout = defaultPublishTimeout
	}
	if deadline, ok := ctx.Deadline(); !ok || time.Until(deadline) > timeout {
		pubCtx, cancel = context.WithTimeout(ctx, timeout)
	}
	defer cancel()

	if _, err := p.PublishMsg(msg, nats.Context(pubCtx)); err != nil {
		return fmt.Errorf("publish %s: %w", subject, err)
	}
	return nil
}

// PublishMsg implements JetStreamPublisher with automatic stream recreation when the target
// JetStream stream is missing (e.g., after a NATS volume reset), so both direct publishes and
// OutboxRelay share the exact same recovery behavior.
func (p *NATSPublisher) PublishMsg(msg *nats.Msg, opts ...nats.PubOpt) (*nats.PubAck, error) {
	pubJS := p.pubJS
	if pubJS == nil {
		pubJS = p.js
	}
	if pubJS == nil {
		return nil, fmt.Errorf("jetstream publisher not initialized")
	}
	ack, err := pubJS.PublishMsg(msg, opts...)
	if err == nil {
		return ack, nil
	}
	if isMissingStreamPublishErr(err) {
		if ensureErr := p.EnsureStream(); ensureErr != nil {
			return nil, fmt.Errorf("re-ensure stream %s failed (%w): %w", p.stream, ensureErr, err)
		}
		ack, retryErr := pubJS.PublishMsg(msg, opts...)
		if retryErr == nil {
			return ack, nil
		}
		return nil, fmt.Errorf("publish after re-ensuring stream %s: %w", p.stream, retryErr)
	}
	return nil, err
}
