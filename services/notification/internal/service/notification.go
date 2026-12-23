package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/notification/internal/mailer"
	"github.com/nexusmart/core/services/notification/internal/push"
	"github.com/nexusmart/core/services/notification/internal/sms"
	"github.com/nexusmart/core/services/notification/internal/store"
	"github.com/nexusmart/core/services/notification/internal/userclient"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	defaultWebBaseURL           = "http://localhost:3000"
	MaxPushSubscriptionsPerUser = 20
	maxPushUserAgentRunes       = 512
)

var (
	ErrInvalidArgument              = errors.New("invalid argument")
	ErrMalformedPayload             = errors.New("malformed event payload")
	ErrOrderParticipantNotFound     = errors.New("order participant not found")
	ErrPushDisabled                 = errors.New("PUSH_DISABLED: Thông báo đẩy trên trình duyệt hiện chưa được bật.")
	ErrInvalidPushEndpoint          = errors.New("INVALID_PUSH_ENDPOINT: Địa chỉ nhận thông báo đẩy không hợp lệ.")
	ErrInvalidPushKeys              = errors.New("INVALID_PUSH_KEYS: Thông tin đăng ký thông báo đẩy không hợp lệ.")
	ErrPushSubscriptionLimitReached = errors.New("PUSH_SUBSCRIPTION_LIMIT_REACHED: Bạn đã đạt giới hạn tối đa 20 thiết bị nhận thông báo đẩy.")
)

var vietnamZone = time.FixedZone("GMT+7", 7*3600)

// Envelope mirrors docs/contracts.md §5 canonical NATS JetStream event format.
type Envelope struct {
	EventID    string          `json:"event_id"`
	EventType  string          `json:"event_type"`
	TraceID    string          `json:"trace_id"`
	OccurredAt string          `json:"occurred_at"`
	Payload    json.RawMessage `json:"payload"`
}

// NotificationService manages in-app notifications, preferences (UC-B23), and event processing.
type NotificationService struct {
	repo         store.Repository
	mailer       mailer.Sender
	pusher       push.Sender
	smsSender    sms.SMSSender
	userResolver userclient.Resolver
	siteResolver userclient.SiteResolver
	siteLinks    SiteLinkConfig
	logger       *slog.Logger
	webBaseURL   string

	shopCacheMu sync.RWMutex
	shopCache   map[string]store.ShopOwner
}

// WithPushSender configures the Web Push VAPID sender (UC-B23 / UC-B14).
func WithPushSender(p push.Sender) Option {
	return func(s *NotificationService) {
		s.pusher = p
	}
}

// WithSMSSender configures the SMS OTP sender (UC-PAY02).
func WithSMSSender(sender sms.SMSSender) Option {
	return func(s *NotificationService) {
		s.smsSender = sender
	}
}

// NewNotificationService constructs a NotificationService.
func NewNotificationService(
	repo store.Repository,
	mailSender mailer.Sender,
	userResolver userclient.Resolver,
	logger *slog.Logger,
	opts ...Option,
) *NotificationService {
	if logger == nil {
		logger = slog.Default()
	}
	s := &NotificationService{
		repo:         repo,
		mailer:       mailSender,
		userResolver: userResolver,
		siteLinks:    SiteLinkConfig{Scheme: "https", LookupTimeout: defaultSiteLookupTimeout},
		logger:       logger,
		webBaseURL:   defaultWebBaseURL,
		shopCache:    make(map[string]store.ShopOwner),
	}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// SetWebBaseURL overrides the web base URL used in transactional email links (e.g. password reset).
func (s *NotificationService) SetWebBaseURL(raw string) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed != "" {
		s.webBaseURL = trimmed
	}
}

// ListNotifications returns paginated notifications and unread count for userID.
func (s *NotificationService) ListNotifications(ctx context.Context, userID, category string, unreadOnly bool, page, pageSize int32) ([]store.Notification, int64, int64, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, 0, 0, fmt.Errorf("%w: user_id is required", ErrInvalidArgument)
	}
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	offset := (page - 1) * pageSize
	return s.repo.ListNotifications(ctx, userID, category, unreadOnly, pageSize, offset)
}

// MarkRead marks specific notification IDs or all unread notifications as read for userID.
func (s *NotificationService) MarkRead(ctx context.Context, userID string, ids []string, markAll bool) (int32, int64, error) {
	if strings.TrimSpace(userID) == "" {
		return 0, 0, fmt.Errorf("%w: user_id is required", ErrInvalidArgument)
	}
	return s.repo.MarkRead(ctx, userID, ids, markAll)
}

// GetPreferences returns the user's preferences with UC-B23 invariants applied.
func (s *NotificationService) GetPreferences(ctx context.Context, userID string) (store.Preferences, error) {
	if strings.TrimSpace(userID) == "" {
		return store.Preferences{}, fmt.Errorf("%w: user_id is required", ErrInvalidArgument)
	}
	prefs, err := s.repo.GetPreferences(ctx, userID)
	if err != nil {
		return store.Preferences{}, err
	}
	return EnforcePreferenceGuard(prefs), nil
}

// UpdatePreferences persists user preferences while enforcing UC-B23:
// order_in_app and system_in_app cannot be disabled.
func (s *NotificationService) UpdatePreferences(ctx context.Context, prefs store.Preferences) (store.Preferences, error) {
	if strings.TrimSpace(prefs.UserID) == "" {
		return store.Preferences{}, fmt.Errorf("%w: user_id is required", ErrInvalidArgument)
	}
	guarded := EnforcePreferenceGuard(prefs)
	return s.repo.UpsertPreferences(ctx, guarded)
}

// EnforcePreferenceGuard enforces UC-B23: order & security/system in-app notifications cannot be disabled.
func EnforcePreferenceGuard(p store.Preferences) store.Preferences {
	p.OrderInApp = true
	p.SystemInApp = true
	return p
}

// GetPushConfig returns the VAPID public key and whether Web Push is enabled (UC-B23 / UC-B14).
func (s *NotificationService) GetPushConfig() (vapidPublicKey string, enabled bool) {
	if s.pusher == nil || !s.pusher.Enabled() {
		return "", false
	}
	return s.pusher.VAPIDPublicKey(), true
}

// RegisterPushSubscription validates and registers a browser Web Push subscription for userID (UC-B23 / UC-B14).
// SECURITY: p256dh and auth are write-only secrets and must never be logged or returned to callers.
func (s *NotificationService) RegisterPushSubscription(
	ctx context.Context,
	userID, endpoint, p256dh, authKey, userAgent string,
) (store.PushSubscription, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return store.PushSubscription{}, fmt.Errorf("%w: user_id is required", ErrInvalidArgument)
	}
	if s.pusher == nil || !s.pusher.Enabled() {
		return store.PushSubscription{}, ErrPushDisabled
	}
	cleanEndpoint, err := s.pusher.ValidateEndpoint(endpoint)
	if err != nil {
		return store.PushSubscription{}, ErrInvalidPushEndpoint
	}
	cleanP256DH, cleanAuth, err := push.ValidateSubscriptionKeys(p256dh, authKey)
	if err != nil {
		return store.PushSubscription{}, ErrInvalidPushKeys
	}
	ua := truncateRunes(strings.TrimSpace(userAgent), maxPushUserAgentRunes)

	saved, err := s.repo.UpsertPushSubscription(ctx, store.PushSubscription{
		UserID:    userID,
		Endpoint:  cleanEndpoint,
		P256DH:    cleanP256DH,
		Auth:      cleanAuth,
		UserAgent: ua,
	}, MaxPushSubscriptionsPerUser)
	if err != nil {
		if errors.Is(err, store.ErrPushSubscriptionLimitReached) {
			return store.PushSubscription{}, ErrPushSubscriptionLimitReached
		}
		return store.PushSubscription{}, err
	}
	// Never return key secrets on the returned subscription model.
	saved.P256DH = ""
	saved.Auth = ""
	return saved, nil
}

// UnregisterPushSubscription removes a Web Push subscription owned by userID (UC-B23 / UC-B14).
func (s *NotificationService) UnregisterPushSubscription(ctx context.Context, userID, endpoint string) (bool, error) {
	userID = strings.TrimSpace(userID)
	endpoint = strings.TrimSpace(endpoint)
	if userID == "" {
		return false, fmt.Errorf("%w: user_id is required", ErrInvalidArgument)
	}
	if endpoint == "" || len(endpoint) > push.MaxEndpointLength {
		return false, ErrInvalidPushEndpoint
	}
	return s.repo.DeletePushSubscription(ctx, userID, endpoint)
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes])
}

// ProcessEvent idempotently handles a canonical NEXUSMART event.
// External network I/O (UserService gRPC lookup & Mailpit SMTP) executes strictly OUTSIDE
// the short Postgres idempotency transaction so DB connections are never held across network calls.
func (s *NotificationService) ProcessEvent(ctx context.Context, subject string, env Envelope) (bool, error) {
	if strings.TrimSpace(env.EventID) == "" {
		return false, fmt.Errorf("%w: missing event_id", ErrMalformedPayload)
	}
	eventType := strings.TrimSpace(env.EventType)
	if eventType == "" {
		eventType = subject
	}

	plan, err := s.buildNotificationPlan(eventType, env)
	if err != nil {
		return false, err
	}

	// Fast-path dedup check before doing any external gRPC/SMTP work.
	if processed, checkErr := s.repo.IsEventProcessed(ctx, env.EventID); checkErr == nil && processed {
		return true, nil
	}

	// Enrich order-dependent events from cached order_participants OUTSIDE any open Postgres tx.
	if plan.lookupOrderID != "" || plan.lookupOrderGroupID != "" {
		var (
			part  store.OrderParticipant
			found bool
		)
		if plan.lookupOrderID != "" {
			var lookupErr error
			part, found, lookupErr = s.repo.GetOrderParticipant(ctx, plan.lookupOrderID)
			if lookupErr != nil {
				return false, fmt.Errorf("lookup order participant: %w", lookupErr)
			}
		}
		if !found && plan.lookupOrderGroupID != "" {
			parts, lookupErr := s.repo.ListOrderParticipantsByGroup(ctx, plan.lookupOrderGroupID)
			if lookupErr != nil {
				return false, fmt.Errorf("lookup order participants by group: %w", lookupErr)
			}
			if len(parts) == 1 {
				part = parts[0]
				found = true
			}
		}
		if plan.applyParticipant != nil {
			plan.applyParticipant(part, found)
		}
		if found {
			for i := range plan.deliveries {
				d := &plan.deliveries[i]
				if d.role == "buyer" && d.userID == "" {
					d.userID = part.BuyerID
				}
				if d.role == "seller" && d.shopID == "" {
					d.shopID = part.ShopID
				}
			}
		}
	}

	// Resolve seller owner IDs via cache / shop_owners / UserService.GetShop OUTSIDE Postgres tx,
	// and fail fast (without recording processed_events) if required participants are not ready yet.
	var resolvedShops []store.ShopOwner
	resolvedShopByID := make(map[string]store.ShopOwner)
	if plan.cacheShop != nil && strings.TrimSpace(plan.cacheShop.ShopID) != "" {
		resolvedShopByID[strings.TrimSpace(plan.cacheShop.ShopID)] = *plan.cacheShop
	}
	for i := range plan.deliveries {
		d := &plan.deliveries[i]
		if d.role == "buyer" {
			if d.userID == "" && d.requireUser {
				return false, fmt.Errorf("%w: missing buyer for order %s", ErrOrderParticipantNotFound, plan.lookupOrderID)
			}
			continue
		}
		if d.role == "seller" {
			if d.userID != "" {
				continue
			}
			if d.shopID == "" {
				if d.requireUser {
					return false, fmt.Errorf("%w: missing shop for order %s", ErrOrderParticipantNotFound, plan.lookupOrderID)
				}
				continue
			}
			owner, fromRemote, shopErr := s.resolveShopOwner(ctx, d.shopID)
			if shopErr != nil {
				return false, fmt.Errorf("resolve shop owner %s: %w", d.shopID, shopErr)
			}
			if owner.OwnerUserID != "" {
				d.userID = owner.OwnerUserID
				resolvedShopByID[owner.ShopID] = owner
				if fromRemote {
					resolvedShops = append(resolvedShops, owner)
				}
			}
		}
	}

	// Resolve internal staff recipients for capability-targeted broadcasts strictly OUTSIDE Postgres tx.
	// Transient UserService failures never block buyer/seller delivery: buyer/seller notifications still
	// commit and dispatch first, then processed_events is cleared so NATS retries staff delivery idempotently.
	var staffLookupErr error
	if len(plan.staffBroadcasts) > 0 && s.userResolver != nil {
		excludedUsers := make(map[string]bool, len(plan.deliveries))
		for i := range plan.deliveries {
			if uid := strings.TrimSpace(plan.deliveries[i].userID); uid != "" {
				excludedUsers[uid] = true
			}
		}
		for _, sb := range plan.staffBroadcasts {
			capName := strings.TrimSpace(sb.capability)
			if capName == "" {
				continue
			}
			staffIDs, sErr := s.userResolver.ListStaffByCapability(ctx, capName)
			if sErr != nil {
				s.logger.WarnContext(ctx, "failed to list staff by capability in UserService",
					slog.String("event_id", env.EventID),
					slog.String("event_type", eventType),
					slog.String("capability", capName),
					slog.String("error", sErr.Error()),
				)
				if !isPermanentLookupError(sErr) && staffLookupErr == nil {
					staffLookupErr = fmt.Errorf("list staff by capability %s: %w", capName, sErr)
				}
				continue
			}
			seenStaff := make(map[string]bool, len(staffIDs))
			for _, rawID := range staffIDs {
				staffID := strings.TrimSpace(rawID)
				if staffID == "" || excludedUsers[staffID] || seenStaff[staffID] {
					continue
				}
				seenStaff[staffID] = true
				plan.deliveries = append(plan.deliveries, recipientDelivery{
					role:     "staff",
					userID:   staffID,
					category: store.CategorySystem,
					inApp: &store.Notification{
						Category:  store.CategorySystem,
						Title:     sb.title,
						Body:      sb.body,
						Link:      sb.link,
						DedupKey:  sb.dedupPrefix + ":" + staffID,
						CreatedAt: sb.createdAt,
					},
				})
			}
		}
	}

	// Resolve external email addresses strictly OUTSIDE any open Postgres transaction.
	resolvedEmails := make(map[string]string)
	if plan.cacheContact != nil && plan.cacheContact.UserID != "" && strings.TrimSpace(plan.cacheContact.Email) != "" {
		resolvedEmails[plan.cacheContact.UserID] = strings.TrimSpace(plan.cacheContact.Email)
	}
	var resolvedContacts []store.UserContact
	for i := range plan.deliveries {
		d := &plan.deliveries[i]
		if d.userID == "" || d.email == nil {
			continue
		}
		if strings.TrimSpace(d.email.To) != "" {
			continue
		}
		if _, ok := resolvedEmails[d.userID]; ok {
			continue
		}
		if !d.forceEmail {
			prefs, pErr := s.repo.GetPreferences(ctx, d.userID)
			if pErr != nil {
				return false, fmt.Errorf("get preferences for %s: %w", d.userID, pErr)
			}
			if !shouldSendEmail(EnforcePreferenceGuard(prefs), d.category) {
				continue
			}
		}
		contact, found, cErr := s.repo.GetUserContact(ctx, d.userID)
		if cErr != nil {
			return false, fmt.Errorf("get user contact %s: %w", d.userID, cErr)
		}
		if found && strings.TrimSpace(contact.Email) != "" {
			resolvedEmails[d.userID] = strings.TrimSpace(contact.Email)
			continue
		}
		if s.userResolver != nil {
			email, fullName, uErr := s.userResolver.GetUserContact(ctx, d.userID)
			if uErr != nil {
				if isPermanentLookupError(uErr) {
					s.logger.WarnContext(ctx, "user contact not found in UserService",
						slog.String("user_id", d.userID),
						slog.String("error", uErr.Error()),
					)
					continue
				}
				return false, fmt.Errorf("resolve user email %s: %w", d.userID, uErr)
			}
			if email != "" {
				resolvedEmails[d.userID] = email
				resolvedContacts = append(resolvedContacts, store.UserContact{
					UserID:   d.userID,
					Email:    email,
					FullName: fullName,
				})
			}
		}
	}

	// Resolve buyer sender shop names (C1) and dynamic shop-name copy (C7), plus buyer storefront
	// links and seller absolute links (C2), strictly OUTSIDE Postgres tx.
	for i := range plan.deliveries {
		d := &plan.deliveries[i]
		if d.userID == "" {
			continue
		}
		if d.useShopSenderName || d.applyShopName != nil {
			shopID := s.resolveOrderShopID(ctx, d.siteOrderID, d.siteOrderGroupID, firstNonEmpty(d.siteStorefrontShop, d.shopID))
			var shopName string
			if shopID != "" {
				if so, ok := resolvedShopByID[shopID]; ok && strings.TrimSpace(so.ShopName) != "" {
					shopName = strings.TrimSpace(so.ShopName)
				} else {
					var fetched *store.ShopOwner
					shopName, fetched = s.resolveShopName(ctx, shopID)
					if fetched != nil {
						resolvedShopByID[fetched.ShopID] = *fetched
						resolvedShops = append(resolvedShops, *fetched)
					}
				}
			}
			if d.applyShopName != nil {
				d.applyShopName(shopName)
			}
			if d.useShopSenderName && d.email != nil {
				if shopName != "" {
					d.email.FromName = shopName
				} else {
					d.email.FromName = "NexusMart"
				}
			}
		} else if (d.role == "seller" || d.sellerEmailPath != "") && d.email != nil && d.email.FromName == "" {
			d.email.FromName = "NexusMart"
		}

		if d.resolveTopupSite {
			link := s.resolveTopupPaymentURL(ctx, d.siteOrderID, d.siteOrderGroupID, d.siteStorefrontShop, d.siteTopupPaymentID)
			applyDeliveryTopupLink(d, link)
		} else if d.resolveOrderSite {
			link := s.resolveOrderURL(ctx, d.siteOrderID, d.siteOrderGroupID, d.siteStorefrontShop)
			applyDeliveryOrderLink(d, link)
		} else if d.resolveVoucherSite {
			link := s.resolveVoucherURL(ctx, d.siteStorefrontShop)
			applyDeliveryVoucherLink(d, link)
		} else if d.resolveChatSite {
			link := s.resolveChatURL(ctx, d.siteStorefrontShop, d.siteConversationID)
			if d.inApp != nil && link != "" {
				d.inApp.Link = link
			}
		}

		if d.sellerEmailPath != "" && d.email != nil {
			applyDeliverySellerLink(d, s.sellerAbsoluteURL(d.sellerEmailPath))
		}
	}

	// Short DB-only transaction: atomic processed_events dedup + cache upserts + in-app notifications + email/SMS dedup claims.
	type outboundEmail struct {
		userID string
		msg    mailer.Message
	}
	type outboundSMS struct {
		userID string
		msg    sms.OTPMessage
	}
	type outboundPush struct {
		userID  string
		payload push.Payload
	}
	var (
		emailsToSend []outboundEmail
		smsToSend    []outboundSMS
		pushesToSend []outboundPush
	)
	duplicate, err := s.repo.ProcessEventTx(ctx, env.EventID, eventType, func(tx store.TxStore) error {
		if plan.cacheContact != nil {
			if err := tx.UpsertUserContact(ctx, *plan.cacheContact); err != nil {
				return fmt.Errorf("cache user contact: %w", err)
			}
		}
		for _, c := range resolvedContacts {
			if err := tx.UpsertUserContact(ctx, c); err != nil {
				return fmt.Errorf("cache resolved user contact: %w", err)
			}
		}
		if plan.cacheOrder != nil {
			if err := tx.UpsertOrderParticipant(ctx, *plan.cacheOrder); err != nil {
				return fmt.Errorf("cache order participant: %w", err)
			}
		}
		if plan.cacheShop != nil {
			if err := tx.UpsertShopOwner(ctx, *plan.cacheShop); err != nil {
				return fmt.Errorf("cache shop owner: %w", err)
			}
		}
		for _, so := range resolvedShops {
			if err := tx.UpsertShopOwner(ctx, so); err != nil {
				return fmt.Errorf("cache resolved shop owner: %w", err)
			}
		}

		for i := range plan.deliveries {
			d := &plan.deliveries[i]
			if d.userID == "" {
				continue
			}
			prefs, prefErr := tx.GetPreferences(ctx, d.userID)
			if prefErr != nil {
				return prefErr
			}
			prefs = EnforcePreferenceGuard(prefs)

			// Persist in-app notification idempotently (skip if already saved before an earlier SMTP/SMS retry).
			inAppDeduped := false
			if d.inApp != nil && shouldSendInApp(prefs, d.inApp.Category) {
				exists, existErr := tx.HasNotificationForEvent(ctx, env.EventID, d.userID)
				if existErr != nil {
					return existErr
				}
				if !exists {
					n := *d.inApp
					n.UserID = d.userID
					n.EventID = env.EventID
					inserted, insertErr := tx.InsertNotification(ctx, n)
					if insertErr != nil {
						return insertErr
					}
					if strings.TrimSpace(n.DedupKey) != "" && inserted.ID == "" {
						inAppDeduped = true
					}
				}
			}

			// Collect Web Push notification when category push preference is enabled and not already sent on retry.
			// Respect d.inApp.DedupKey across distinct event IDs so Web Push never duplicates notifications
			// deduplicated by in-app/email, while preserving L-18 retry delivery for the winning event_id.
			if d.inApp != nil && !d.skipPush && !inAppDeduped && shouldSendPush(prefs, d.category) {
				pushAlreadySent, pErr := tx.HasEmailDedup(ctx, sentPushDedupKey(env.EventID, d.userID))
				if pErr != nil {
					return pErr
				}
				if !pushAlreadySent {
					allowPush := true
					if key := pushContentDedupKey(d.userID, d.inApp.DedupKey); key != "" {
						ownerEventID, dedupErr := tx.ClaimEmailDedup(ctx, key, env.EventID)
						if dedupErr != nil {
							return dedupErr
						}
						allowPush = ownerEventID == env.EventID
					}
					if allowPush {
						pushesToSend = append(pushesToSend, outboundPush{
							userID: d.userID,
							payload: push.Payload{
								Title:    d.inApp.Title,
								Body:     d.inApp.Body,
								Link:     d.inApp.Link,
								Category: d.category,
								EventID:  env.EventID,
							},
						})
					}
				}
			}

			if d.smsOTP != nil {
				alreadySent, sentErr := tx.HasEmailDedup(ctx, sentSMSDedupKey(env.EventID, d.userID))
				if sentErr != nil {
					return sentErr
				}
				if !alreadySent {
					smsToSend = append(smsToSend, outboundSMS{userID: d.userID, msg: *d.smsOTP})
				}
			}

			if d.email != nil && (d.forceEmail || shouldSendEmail(prefs, d.category)) {
				alreadySent, sentErr := tx.HasEmailDedup(ctx, sentEmailDedupKey(env.EventID, d.userID))
				if sentErr != nil {
					return sentErr
				}
				if alreadySent {
					continue
				}
				to := strings.TrimSpace(d.email.To)
				if to == "" {
					to = resolvedEmails[d.userID]
				}
				if to == "" {
					if contact, found, cErr := tx.GetUserContact(ctx, d.userID); cErr == nil && found {
						to = strings.TrimSpace(contact.Email)
					}
				}
				if to != "" {
					if d.emailDedupKey != "" {
						ownerEventID, dedupErr := tx.ClaimEmailDedup(ctx, d.emailDedupKey, env.EventID)
						if dedupErr != nil {
							return dedupErr
						}
						if ownerEventID != env.EventID {
							continue
						}
					}
					msg := *d.email
					msg.To = to
					emailsToSend = append(emailsToSend, outboundEmail{userID: d.userID, msg: msg})
				}
			}
		}

		return nil
	})
	if err != nil || duplicate {
		return duplicate, err
	}

	// Update in-memory shop owner cache after DB commit succeeds.
	if plan.cacheShop != nil {
		s.putCachedShopOwner(*plan.cacheShop)
	}
	for _, so := range resolvedShops {
		s.putCachedShopOwner(so)
	}

	// Dispatch SMTP emails strictly OUTSIDE the Postgres transaction.
	// Record per-(event_id, user_id) sent marker immediately after each successful send so
	// retrying a failed later recipient never duplicates emails already sent to earlier recipients.
	if s.mailer != nil {
		for _, item := range emailsToSend {
			if sendErr := s.mailer.Send(ctx, item.msg); sendErr != nil {
				cleanupCtx, cleanupCancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
				delErr := s.repo.DeleteProcessedEvent(cleanupCtx, env.EventID)
				cleanupCancel()
				if delErr != nil {
					s.logger.WarnContext(ctx, "failed to clear processed_event after SMTP error",
						slog.String("event_id", env.EventID),
						slog.String("error", delErr.Error()),
					)
				}
				return false, fmt.Errorf("send email: %w", sendErr)
			}
			dedupCtx, dedupCancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
			recErr := s.repo.RecordEmailDedup(dedupCtx, sentEmailDedupKey(env.EventID, item.userID), env.EventID)
			dedupCancel()
			if recErr != nil {
				s.logger.WarnContext(ctx, "failed to record sent email dedup",
					slog.String("event_id", env.EventID),
					slog.String("user_id", item.userID),
					slog.String("error", recErr.Error()),
				)
			}
		}
	}

	// Dispatch real HTTP SMS OTP strictly OUTSIDE the Postgres transaction (UC-PAY02).
	if s.smsSender != nil && !s.smsSender.IsMock() {
		for _, item := range smsToSend {
			if sendErr := s.smsSender.SendOTP(ctx, item.msg); sendErr != nil {
				cleanupCtx, cleanupCancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
				delErr := s.repo.DeleteProcessedEvent(cleanupCtx, env.EventID)
				cleanupCancel()
				if delErr != nil {
					s.logger.WarnContext(ctx, "failed to clear processed_event after SMS error",
						slog.String("event_id", env.EventID),
						slog.String("error", delErr.Error()),
					)
				}
				return false, fmt.Errorf("send sms otp: %w", sendErr)
			}
			dedupCtx, dedupCancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
			recErr := s.repo.RecordEmailDedup(dedupCtx, sentSMSDedupKey(env.EventID, item.userID), env.EventID)
			dedupCancel()
			if recErr != nil {
				s.logger.WarnContext(ctx, "failed to record sent sms dedup",
					slog.String("event_id", env.EventID),
					slog.String("user_id", item.userID),
					slog.String("error", recErr.Error()),
				)
			}
		}
	}

	// Dispatch Web Push notifications strictly OUTSIDE the Postgres transaction (best-effort per device;
	// 404/410 responses automatically prune expired browser subscriptions — UC-B23 / UC-B14).
	if s.pusher != nil && s.pusher.Enabled() && len(pushesToSend) > 0 {
		for _, item := range pushesToSend {
			subs, listErr := s.repo.ListPushSubscriptions(ctx, item.userID)
			if listErr != nil {
				s.logger.WarnContext(ctx, "failed to load push subscriptions",
					slog.String("event_id", env.EventID),
					slog.String("user_id", item.userID),
					slog.String("error", listErr.Error()),
				)
				continue
			}
			if len(subs) == 0 {
				continue
			}
			deliveredAny := false
			for _, sub := range subs {
				sendErr := s.pusher.Send(ctx, sub, item.payload)
				if sendErr == nil {
					deliveredAny = true
					continue
				}
				if errors.Is(sendErr, push.ErrSubscriptionGone) {
					delCtx, delCancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
					if delErr := s.repo.DeletePushSubscriptionByEndpoint(delCtx, sub.Endpoint); delErr != nil {
						s.logger.WarnContext(ctx, "failed to prune gone push subscription",
							slog.String("user_id", item.userID),
							slog.String("subscription_id", sub.ID),
							slog.String("error", delErr.Error()),
						)
					} else {
						s.logger.InfoContext(ctx, "pruned expired push subscription after 404/410",
							slog.String("user_id", item.userID),
							slog.String("subscription_id", sub.ID),
						)
					}
					delCancel()
					continue
				}
				s.logger.WarnContext(ctx, "web push delivery failed",
					slog.String("event_id", env.EventID),
					slog.String("user_id", item.userID),
					slog.String("subscription_id", sub.ID),
					slog.String("error", sendErr.Error()),
				)
			}
			if deliveredAny {
				dedupCtx, dedupCancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
				_ = s.repo.RecordEmailDedup(dedupCtx, sentPushDedupKey(env.EventID, item.userID), env.EventID)
				dedupCancel()
			}
		}
	}

	if staffLookupErr != nil {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		delErr := s.repo.DeleteProcessedEvent(cleanupCtx, env.EventID)
		cleanupCancel()
		if delErr != nil {
			s.logger.WarnContext(ctx, "failed to clear processed_event after staff lookup error",
				slog.String("event_id", env.EventID),
				slog.String("error", delErr.Error()),
			)
		}
		return false, staffLookupErr
	}

	return false, nil
}

func (s *NotificationService) resolveShopOwner(ctx context.Context, shopID string) (store.ShopOwner, bool, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return store.ShopOwner{}, false, nil
	}
	if cached, ok := s.getCachedShopOwner(shopID); ok {
		return cached, false, nil
	}
	stored, found, err := s.repo.GetShopOwner(ctx, shopID)
	if err != nil {
		return store.ShopOwner{}, false, err
	}
	if found && stored.OwnerUserID != "" {
		s.putCachedShopOwner(stored)
		return stored, false, nil
	}
	if s.userResolver == nil {
		return store.ShopOwner{}, false, nil
	}
	ownerID, shopName, err := s.userResolver.GetShopOwner(ctx, shopID)
	if err != nil {
		if isPermanentLookupError(err) {
			s.logger.WarnContext(ctx, "shop not found in UserService",
				slog.String("shop_id", shopID),
				slog.String("error", err.Error()),
			)
			return store.ShopOwner{}, false, nil
		}
		return store.ShopOwner{}, false, err
	}
	if ownerID == "" {
		return store.ShopOwner{}, false, nil
	}
	return store.ShopOwner{
		ShopID:      shopID,
		OwnerUserID: ownerID,
		ShopName:    shopName,
	}, true, nil
}

// resolveShopName best-effort looks up the display name of shopID from in-memory cache,
// DB shop_owners, or UserService.GetShopInternal. Errors are logged and never fail delivery.
func (s *NotificationService) resolveShopName(ctx context.Context, shopID string) (string, *store.ShopOwner) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return "", nil
	}
	if cached, ok := s.getCachedShopOwner(shopID); ok && strings.TrimSpace(cached.ShopName) != "" {
		return strings.TrimSpace(cached.ShopName), nil
	}
	if stored, found, err := s.repo.GetShopOwner(ctx, shopID); err == nil && found && strings.TrimSpace(stored.ShopName) != "" {
		s.putCachedShopOwner(stored)
		return strings.TrimSpace(stored.ShopName), nil
	}
	if s.userResolver == nil {
		return "", nil
	}
	lookupCtx, cancel := context.WithTimeout(ctx, s.siteLinks.LookupTimeout)
	defer cancel()
	ownerID, shopName, err := s.userResolver.GetShopOwner(lookupCtx, shopID)
	if err != nil {
		s.logger.WarnContext(ctx, "failed to resolve shop name for buyer email",
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return "", nil
	}
	cleanName := strings.TrimSpace(shopName)
	if cleanName == "" {
		return "", nil
	}
	if strings.TrimSpace(ownerID) != "" {
		return cleanName, &store.ShopOwner{
			ShopID:      shopID,
			OwnerUserID: strings.TrimSpace(ownerID),
			ShopName:    cleanName,
		}
	}
	return cleanName, nil
}

func (s *NotificationService) getCachedShopOwner(shopID string) (store.ShopOwner, bool) {
	s.shopCacheMu.RLock()
	defer s.shopCacheMu.RUnlock()
	so, ok := s.shopCache[shopID]
	return so, ok && so.OwnerUserID != ""
}

func (s *NotificationService) putCachedShopOwner(so store.ShopOwner) {
	if so.ShopID == "" || so.OwnerUserID == "" {
		return
	}
	s.shopCacheMu.Lock()
	defer s.shopCacheMu.Unlock()
	if strings.TrimSpace(so.ShopName) == "" {
		if existing, ok := s.shopCache[so.ShopID]; ok && existing.ShopName != "" {
			so.ShopName = existing.ShopName
		}
	}
	s.shopCache[so.ShopID] = so
}

func isPermanentLookupError(err error) bool {
	code := status.Code(err)
	return code == codes.NotFound || code == codes.InvalidArgument
}

func shouldSendInApp(p store.Preferences, category string) bool {
	switch category {
	case store.CategoryOrder:
		return true // UC-B23: order in-app cannot be disabled
	case store.CategorySystem:
		return true // UC-B23: system/security in-app cannot be disabled
	case store.CategoryPromotion:
		return p.PromotionInApp
	default:
		return true
	}
}

func shouldSendEmail(p store.Preferences, category string) bool {
	switch category {
	case store.CategoryOrder:
		return p.OrderEmail
	case store.CategorySystem:
		return p.SystemEmail
	case store.CategoryPromotion:
		return p.PromotionEmail
	default:
		return false
	}
}

func shouldSendPush(p store.Preferences, category string) bool {
	switch category {
	case store.CategoryOrder:
		return p.OrderPush
	case store.CategorySystem:
		return p.SystemPush
	case store.CategoryPromotion:
		return p.PromotionPush
	default:
		return false
	}
}

func sentPushDedupKey(eventID, userID string) string {
	return "push:sent:" + eventID + ":" + userID
}

func pushContentDedupKey(userID, dedupKey string) string {
	userID = strings.TrimSpace(userID)
	dedupKey = strings.TrimSpace(dedupKey)
	if userID == "" || dedupKey == "" {
		return ""
	}
	return "push:dedup:" + userID + ":" + dedupKey
}

func sentSMSDedupKey(eventID, userID string) string {
	return "sms:sent:" + eventID + ":" + userID
}

type recipientDelivery struct {
	role                 string // "buyer", "seller", or "user"
	userID               string
	shopID               string
	requireUser          bool
	category             string
	inApp                *store.Notification
	email                *mailer.Message
	smsOTP               *sms.OTPMessage
	skipPush             bool
	forceEmail           bool
	emailDedupKey        string
	useShopSenderName    bool              // C1: set email FromName to shop name (fallback "NexusMart")
	applyShopName        func(name string) // C7: inject resolved shop name into message body before link append
	sellerEmailPath      string            // C2: absolute Seller Center path appended to seller email body
	sellerEmailLinkLabel string            // C2: Vietnamese label preceding sellerEmailPath
	resolveOrderSite     bool              // buyer order/payment/shipment/return/address links resolved via sitelink.go
	resolveTopupSite     bool              // UC-A14: buyer reconciliation top-up payment link (/checkout/pending/<id>?order=<order_id>)
	resolveVoucherSite   bool              // L10: buyer voucher link (<site>/account?tab=vouchers) or "" if unknown
	appendReorderLink    bool              // UC-PAY06: append ?action=reorder + "Mua lại" CTA for payment-timeout cancellations
	resolveChatSite      bool              // buyer chat notification links resolved via sitelink.go
	siteOrderID          string
	siteOrderGroupID     string
	siteStorefrontShop   string
	siteTopupPaymentID   string
	siteConversationID   string
}

type staffBroadcast struct {
	capability  string
	title       string
	body        string
	link        string
	dedupPrefix string
	createdAt   time.Time
}

type eventPlan struct {
	lookupOrderID      string
	lookupOrderGroupID string
	applyParticipant   func(part store.OrderParticipant, found bool)
	cacheContact       *store.UserContact
	cacheOrder         *store.OrderParticipant
	cacheShop          *store.ShopOwner
	deliveries         []recipientDelivery
	staffBroadcasts    []staffBroadcast
}

func (s *NotificationService) buildNotificationPlan(eventType string, env Envelope) (*eventPlan, error) {
	now := time.Now().UTC()
	if env.OccurredAt != "" {
		if parsed, err := time.Parse(time.RFC3339, env.OccurredAt); err == nil {
			now = parsed.UTC()
		}
	}

	switch eventType {
	case "user.registered":
		var p struct {
			UserID    string `json:"user_id"`
			Email     string `json:"email"`
			FullName  string `json:"full_name"`
			OTP       string `json:"otp"`
			ExpiresAt string `json:"expires_at"`
			IsResend  bool   `json:"is_resend"`
			ShopName  string `json:"shop_name"`
			SiteName  string `json:"site_name"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.UserID == "" || p.Email == "" {
			return nil, fmt.Errorf("%w: invalid user.registered payload", ErrMalformedPayload)
		}
		otpMsg := mailer.FormatOTPEmailForSite(p.Email, p.FullName, p.OTP, p.ExpiresAt, firstNonEmpty(p.ShopName, p.SiteName))
		var welcomeNotif *store.Notification
		if !p.IsResend {
			welcomeNotif = &store.Notification{
				Category:  store.CategorySystem,
				Title:     "Đã tạo tài khoản",
				Body:      "Tài khoản của bạn đã được tạo.",
				CreatedAt: now,
			}
		}
		return &eventPlan{
			cacheContact: &store.UserContact{
				UserID:   p.UserID,
				Email:    p.Email,
				FullName: p.FullName,
			},
			deliveries: []recipientDelivery{{
				role:       "user",
				userID:     p.UserID,
				category:   store.CategorySystem,
				forceEmail: true, // Security/OTP verification email always sends
				inApp:      welcomeNotif,
				email:      &otpMsg,
			}},
		}, nil

	case "user.password_reset_requested":
		var p struct {
			UserID     string `json:"user_id"`
			Email      string `json:"email"`
			FullName   string `json:"full_name"`
			ResetToken string `json:"reset_token"`
			ExpiresAt  string `json:"expires_at"`
			SiteHost   string `json:"site_host"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.UserID) == "" ||
			strings.TrimSpace(p.Email) == "" ||
			strings.TrimSpace(p.ResetToken) == "" {
			return nil, fmt.Errorf("%w: invalid user.password_reset_requested payload", ErrMalformedPayload)
		}
		resetLink := s.siteLinks.resetPasswordURL(p.SiteHost, s.webBaseURL, p.ResetToken)
		resetMsg := mailer.FormatPasswordResetEmail(p.Email, p.FullName, resetLink, p.ExpiresAt)
		return &eventPlan{
			cacheContact: &store.UserContact{
				UserID:   p.UserID,
				Email:    p.Email,
				FullName: p.FullName,
			},
			deliveries: []recipientDelivery{{
				role:       "user",
				userID:     p.UserID,
				category:   store.CategorySystem,
				forceEmail: true, // Security password reset email always sends
				// Security: reset_token and resetLink are NEVER stored in the notifications table.
				// In-app Link stays empty because root host has no /tai-khoan route (password reset applies to buyers, sellers, and staff).
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     "Yêu cầu đặt lại mật khẩu",
					Body:      "Hệ thống đã nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn. Vui lòng kiểm tra email để tiếp tục. Nếu không phải bạn thực hiện, vui lòng kiểm tra bảo mật tài khoản ngay.",
					CreatedAt: now,
				},
				email: &resetMsg,
			}},
		}, nil

	case "user.password_changed":
		return s.buildPasswordChangedPlan(env.Payload, env.OccurredAt, now)

	case "user.shop_reviewed":
		var p struct {
			ShopID      string `json:"shop_id"`
			OwnerUserID string `json:"owner_user_id"`
			ShopName    string `json:"shop_name"`
			Decision    string `json:"decision"`
			Reason      string `json:"reason"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OwnerUserID == "" {
			return nil, fmt.Errorf("%w: invalid user.shop_reviewed payload", ErrMalformedPayload)
		}
		decision := strings.ToUpper(strings.TrimSpace(p.Decision))
		decisionLabel := shopReviewDecisionLabel(decision)
		title := fmt.Sprintf("Kết quả duyệt cửa hàng %s", p.ShopName)
		// /seller serves both active seller dashboard and SellerShopOnboarding resubmission for PENDING (REQUEST_INFO) / REJECTED shops.
		link := "/seller"
		var body string
		switch decision {
		case "APPROVE", "APPROVED":
			body = fmt.Sprintf("Cửa hàng %s đã được phê duyệt và có thể quản lý sản phẩm, đơn hàng trên Kênh Người Bán.", p.ShopName)
		case "REJECT", "REJECTED":
			body = fmt.Sprintf("Hồ sơ cửa hàng %s chưa được duyệt.", p.ShopName)
		case "REQUEST_INFO":
			body = fmt.Sprintf("Hồ sơ cửa hàng %s cần bổ sung thông tin.", p.ShopName)
		default:
			body = fmt.Sprintf("Cửa hàng %s có cập nhật trạng thái duyệt: %s.", p.ShopName, decisionLabel)
		}
		if reason := strings.TrimSpace(p.Reason); reason != "" {
			if decision == "REQUEST_INFO" {
				body += fmt.Sprintf(" Yêu cầu: %s.", strings.TrimSuffix(reason, "."))
			} else {
				body += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
			}
		}
		var cacheShop *store.ShopOwner
		if strings.TrimSpace(p.ShopID) != "" {
			cacheShop = &store.ShopOwner{
				ShopID:      strings.TrimSpace(p.ShopID),
				OwnerUserID: strings.TrimSpace(p.OwnerUserID),
				ShopName:    strings.TrimSpace(p.ShopName),
			}
		}
		return &eventPlan{
			cacheShop: cacheShop,
			deliveries: []recipientDelivery{{
				role:                 "user",
				userID:               p.OwnerUserID,
				category:             store.CategorySystem,
				sellerEmailPath:      link,
				sellerEmailLinkLabel: "Truy cập Kênh Người Bán",
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     title,
					Body:      body,
					Link:      link,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("NexusMart - Kết quả duyệt cửa hàng %s: %s", p.ShopName, decisionLabel),
					Body:    body + "\n",
				},
			}},
		}, nil

	case "user.site_publish_reviewed":
		return buildSitePublishReviewedPlan(env.Payload, now)

	case "user.shop_status_changed":
		return buildShopStatusChangedPlan(env.Payload, env.OccurredAt, now)

	case "user.shop_bank_account_otp":
		var p struct {
			UserID              string `json:"user_id"`
			ShopID              string `json:"shop_id"`
			Email               string `json:"email"`
			FullName            string `json:"full_name"`
			OTP                 string `json:"otp"`
			ExpiresAt           string `json:"expires_at"`
			BankCode            string `json:"bank_code"`
			AccountNumberMasked string `json:"account_number_masked"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.UserID) == "" ||
			strings.TrimSpace(p.Email) == "" ||
			strings.TrimSpace(p.OTP) == "" {
			return nil, fmt.Errorf("%w: invalid user.shop_bank_account_otp payload", ErrMalformedPayload)
		}
		userID := strings.TrimSpace(p.UserID)
		emailAddr := strings.TrimSpace(p.Email)
		otpMsg := mailer.FormatShopBankAccountOTPEmail(
			emailAddr,
			p.FullName,
			p.OTP,
			p.ExpiresAt,
			p.BankCode,
			p.AccountNumberMasked,
		)
		var cacheShop *store.ShopOwner
		if shopID := strings.TrimSpace(p.ShopID); shopID != "" {
			cacheShop = &store.ShopOwner{
				ShopID:      shopID,
				OwnerUserID: userID,
			}
		}
		return &eventPlan{
			cacheContact: &store.UserContact{
				UserID:   userID,
				Email:    emailAddr,
				FullName: strings.TrimSpace(p.FullName),
			},
			cacheShop: cacheShop,
			deliveries: []recipientDelivery{{
				role:       "user",
				userID:     userID,
				category:   store.CategorySystem,
				forceEmail: true, // Security OTP email always sends; never stored in-app or logged
				inApp:      nil,
				email:      &otpMsg,
			}},
		}, nil

	case "user.phone_otp_requested":
		var p struct {
			UserID      string `json:"user_id"`
			Email       string `json:"email"`
			FullName    string `json:"full_name"`
			Phone       string `json:"phone"`
			PhoneMasked string `json:"phone_masked"`
			OTP         string `json:"otp"`
			ExpiresAt   string `json:"expires_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.UserID) == "" ||
			strings.TrimSpace(p.OTP) == "" {
			return nil, fmt.Errorf("%w: invalid user.phone_otp_requested payload", ErrMalformedPayload)
		}
		userID := strings.TrimSpace(p.UserID)
		emailAddr := strings.TrimSpace(p.Email)
		targetPhone := strings.TrimSpace(p.Phone)

		useRealSMS := s.smsSender != nil && !s.smsSender.IsMock()
		if useRealSMS {
			if targetPhone == "" {
				return nil, fmt.Errorf("%w: missing destination phone in user.phone_otp_requested payload", ErrMalformedPayload)
			}
			var cacheContact *store.UserContact
			if emailAddr != "" {
				cacheContact = &store.UserContact{
					UserID:   userID,
					Email:    emailAddr,
					FullName: strings.TrimSpace(p.FullName),
				}
			}
			return &eventPlan{
				cacheContact: cacheContact,
				deliveries: []recipientDelivery{{
					role:     "user",
					userID:   userID,
					category: store.CategorySystem,
					skipPush: true, // Security OTP must never be pushed or stored in-app
					inApp:    nil,
					smsOTP: &sms.OTPMessage{
						ToPhone:     targetPhone,
						PhoneMasked: strings.TrimSpace(p.PhoneMasked),
						OTP:         strings.TrimSpace(p.OTP),
						ExpiresAt:   strings.TrimSpace(p.ExpiresAt),
					},
				}},
			}, nil
		}

		if emailAddr == "" {
			return nil, fmt.Errorf("%w: invalid user.phone_otp_requested payload", ErrMalformedPayload)
		}
		otpMsg := mailer.FormatPhoneOTPEmail(
			emailAddr,
			p.FullName,
			p.PhoneMasked,
			p.OTP,
			p.ExpiresAt,
		)
		return &eventPlan{
			cacheContact: &store.UserContact{
				UserID:   userID,
				Email:    emailAddr,
				FullName: strings.TrimSpace(p.FullName),
			},
			deliveries: []recipientDelivery{{
				role:       "user",
				userID:     userID,
				category:   store.CategorySystem,
				forceEmail: true, // Security SMS-mock OTP email always sends; never stored in-app or logged
				skipPush:   true,
				inApp:      nil,
				email:      &otpMsg,
			}},
		}, nil

	case "user.email_otp_requested":
		var p struct {
			UserID    string `json:"user_id"`
			NewEmail  string `json:"new_email"`
			FullName  string `json:"full_name"`
			OTP       string `json:"otp"`
			ExpiresAt string `json:"expires_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.UserID) == "" ||
			strings.TrimSpace(p.NewEmail) == "" ||
			strings.TrimSpace(p.OTP) == "" {
			return nil, fmt.Errorf("%w: invalid user.email_otp_requested payload", ErrMalformedPayload)
		}
		userID := strings.TrimSpace(p.UserID)
		newEmail := strings.TrimSpace(p.NewEmail)
		otpMsg := mailer.FormatEmailChangeOTPEmail(newEmail, p.FullName, p.OTP, p.ExpiresAt)
		return &eventPlan{
			// Do not overwrite user_contacts before the user proves ownership of new_email via OTP.
			deliveries: []recipientDelivery{{
				role:       "user",
				userID:     userID,
				category:   store.CategorySystem,
				forceEmail: true, // Security OTP email always sends to new_email; never stored in-app
				inApp:      nil,
				email:      &otpMsg,
			}},
		}, nil

	case "user.email_changed":
		var p struct {
			UserID    string `json:"user_id"`
			OldEmail  string `json:"old_email"`
			NewEmail  string `json:"new_email"`
			FullName  string `json:"full_name"`
			ChangedAt string `json:"changed_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.UserID) == "" ||
			strings.TrimSpace(p.NewEmail) == "" {
			return nil, fmt.Errorf("%w: invalid user.email_changed payload", ErrMalformedPayload)
		}
		userID := strings.TrimSpace(p.UserID)
		oldEmail := strings.TrimSpace(p.OldEmail)
		newEmail := strings.TrimSpace(p.NewEmail)
		changedAt := strings.TrimSpace(p.ChangedAt)
		if changedAt == "" {
			changedAt = env.OccurredAt
		}
		maskedNew := maskEmailAddress(newEmail)
		var alertMsg *mailer.Message
		if oldEmail != "" {
			m := mailer.FormatEmailChangedAlertEmail(oldEmail, p.FullName, maskedNew, changedAt)
			alertMsg = &m
		}
		return &eventPlan{
			cacheContact: &store.UserContact{
				UserID:   userID,
				Email:    newEmail,
				FullName: strings.TrimSpace(p.FullName),
			},
			deliveries: []recipientDelivery{{
				role:       "user",
				userID:     userID,
				category:   store.CategorySystem,
				forceEmail: true, // Security notice to old email always sends regardless of preference
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     "Địa chỉ email tài khoản đã thay đổi",
					Body:      fmt.Sprintf("Địa chỉ email tài khoản của bạn đã được cập nhật sang %s. Nếu không phải bạn thực hiện, vui lòng liên hệ hỗ trợ ngay.", maskedNew),
					CreatedAt: now,
				},
				email: alertMsg,
			}},
		}, nil

	case "product.reviewed":
		var p struct {
			ProductID   string `json:"product_id"`
			ProductName string `json:"product_name"`
			ShopID      string `json:"shop_id"`
			Decision    string `json:"decision"`
			Reason      string `json:"reason"`
			OccurredAt  string `json:"occurred_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.ProductID) == "" ||
			strings.TrimSpace(p.ShopID) == "" {
			return nil, fmt.Errorf("%w: invalid product.reviewed payload", ErrMalformedPayload)
		}
		productID := strings.TrimSpace(p.ProductID)
		shopID := strings.TrimSpace(p.ShopID)
		productName := strings.TrimSpace(p.ProductName)
		if productName == "" {
			productName = productID
		}
		if env.OccurredAt == "" && strings.TrimSpace(p.OccurredAt) != "" {
			if parsed, parseErr := time.Parse(time.RFC3339, strings.TrimSpace(p.OccurredAt)); parseErr == nil {
				now = parsed.UTC()
			}
		}
		decision := strings.ToUpper(strings.TrimSpace(p.Decision))
		reason := strings.TrimSpace(p.Reason)
		var title, body, emailSubject string
		switch decision {
		case "APPROVE", "APPROVED":
			title = fmt.Sprintf("Sản phẩm %s đã được phê duyệt", productName)
			body = fmt.Sprintf("Sản phẩm %s đã được phê duyệt và sẵn sàng hiển thị trên website cửa hàng.", productName)
			if reason != "" {
				body += fmt.Sprintf(" Ghi chú: %s.", strings.TrimSuffix(reason, "."))
			}
			emailSubject = fmt.Sprintf("NexusMart - Sản phẩm %s đã được phê duyệt", productName)
		case "REJECT", "REJECTED":
			title = fmt.Sprintf("Sản phẩm %s chưa được phê duyệt", productName)
			body = fmt.Sprintf("Sản phẩm %s chưa được phê duyệt.", productName)
			if reason != "" {
				body += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
			}
			body += " Vui lòng kiểm tra, chỉnh sửa thông tin sản phẩm và gửi kiểm duyệt lại."
			emailSubject = fmt.Sprintf("NexusMart - Sản phẩm %s chưa được phê duyệt", productName)
		default:
			title = fmt.Sprintf("Cập nhật kiểm duyệt sản phẩm %s", productName)
			body = fmt.Sprintf("Sản phẩm %s vừa có cập nhật trạng thái kiểm duyệt.", productName)
			if reason != "" {
				body += fmt.Sprintf(" Ghi chú: %s.", strings.TrimSuffix(reason, "."))
			}
			emailSubject = fmt.Sprintf("NexusMart - Cập nhật kiểm duyệt sản phẩm %s", productName)
		}
		return &eventPlan{
			deliveries: []recipientDelivery{{
				role:                 "seller",
				shopID:               shopID,
				category:             store.CategorySystem,
				sellerEmailPath:      sellerProductLink(productID),
				sellerEmailLinkLabel: "Xem sản phẩm",
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     title,
					Body:      body,
					Link:      sellerProductLink(productID),
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: emailSubject,
					Body:    body + "\n",
				},
			}},
		}, nil

	case "chat.message_created":
		var p struct {
			MessageID        string `json:"message_id"`
			ConversationID   string `json:"conversation_id"`
			ShopID           string `json:"shop_id"`
			BuyerID          string `json:"buyer_id"`
			SenderRole       string `json:"sender_role"`
			RecipientRole    string `json:"recipient_role"`
			Kind             string `json:"kind"`
			Preview          string `json:"preview"`
			BodyPreview      string `json:"body_preview"`
			RecipientOffline *bool  `json:"recipient_offline"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.MessageID) == "" ||
			strings.TrimSpace(p.ConversationID) == "" ||
			strings.TrimSpace(p.ShopID) == "" ||
			strings.TrimSpace(p.BuyerID) == "" {
			return nil, fmt.Errorf("%w: invalid chat.message_created payload", ErrMalformedPayload)
		}
		senderRole := strings.ToLower(strings.TrimSpace(p.SenderRole))
		if senderRole != "buyer" && senderRole != "seller" && senderRole != "support" {
			return nil, fmt.Errorf("%w: invalid chat.message_created sender_role", ErrMalformedPayload)
		}
		msgID := strings.TrimSpace(p.MessageID)
		convID := strings.TrimSpace(p.ConversationID)
		shopID := strings.TrimSpace(p.ShopID)
		buyerID := strings.TrimSpace(p.BuyerID)
		preview := strings.TrimSpace(p.Preview)
		if preview == "" {
			preview = strings.TrimSpace(p.BodyPreview)
		}
		skipPush := p.RecipientOffline != nil && !*p.RecipientOffline
		dedupKey := "chat:msg:" + msgID

		if senderRole == "buyer" {
			if preview == "" {
				preview = "Cửa hàng có tin nhắn mới từ khách hàng."
			}
			return &eventPlan{
				deliveries: []recipientDelivery{{
					role:     "seller",
					shopID:   shopID,
					category: store.CategorySystem,
					skipPush: skipPush,
					inApp: &store.Notification{
						Category:  store.CategorySystem,
						Title:     "Tin nhắn mới từ khách hàng",
						Body:      preview,
						Link:      "/seller/chat?conversation_id=" + url.QueryEscape(convID),
						DedupKey:  dedupKey,
						CreatedAt: now,
					},
				}},
			}, nil
		}

		title := "Tin nhắn mới từ cửa hàng"
		if senderRole == "support" {
			title = "Tin nhắn mới từ bộ phận hỗ trợ"
			if preview == "" {
				preview = "Bạn có tin nhắn mới từ bộ phận hỗ trợ."
			}
		} else if preview == "" {
			preview = "Bạn có tin nhắn mới từ cửa hàng."
		}
		return &eventPlan{
			deliveries: []recipientDelivery{{
				role:               "buyer",
				userID:             buyerID,
				category:           store.CategorySystem,
				skipPush:           skipPush,
				resolveChatSite:    true,
				siteStorefrontShop: shopID,
				siteConversationID: convID,
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     title,
					Body:      preview,
					DedupKey:  dedupKey,
					CreatedAt: now,
				},
			}},
		}, nil

	case "assistant.handoff.created", "assistant.handoff.assigned", "assistant.handoff.closed":
		var p struct {
			TicketID           string `json:"ticket_id"`
			TicketCode         string `json:"ticket_code"`
			UserID             string `json:"user_id"`
			ShopID             string `json:"shop_id"`
			ChatConversationID string `json:"chat_conversation_id"`
			Status             string `json:"status"`
			AssignedTo         string `json:"assigned_to"`
			ActorID            string `json:"actor_id"`
			OccurredAt         string `json:"occurred_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.TicketID) == "" ||
			strings.TrimSpace(p.UserID) == "" {
			return nil, fmt.Errorf("%w: invalid %s payload", ErrMalformedPayload, eventType)
		}
		ticketID := strings.TrimSpace(p.TicketID)
		ticketCode := strings.TrimSpace(p.TicketCode)
		if ticketCode == "" {
			ticketCode = ticketID
		}
		buyerID := strings.TrimSpace(p.UserID)
		shopID := strings.TrimSpace(p.ShopID)
		chatConvID := strings.TrimSpace(p.ChatConversationID)
		ticketStatus := strings.ToLower(strings.TrimSpace(p.Status))
		assignedTo := strings.TrimSpace(p.AssignedTo)
		actorID := strings.TrimSpace(p.ActorID)
		if env.OccurredAt == "" && strings.TrimSpace(p.OccurredAt) != "" {
			if parsed, parseErr := time.Parse(time.RFC3339, strings.TrimSpace(p.OccurredAt)); parseErr == nil {
				now = parsed.UTC()
			}
		}

		staffLink := "/admin/support?ticket_id=" + url.QueryEscape(ticketID)
		makeBuyerDelivery := func(title, body, suffix string) recipientDelivery {
			d := recipientDelivery{
				role:     "buyer",
				userID:   buyerID,
				category: store.CategorySystem,
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     title,
					Body:      body,
					DedupKey:  "handoff:" + env.EventID + ":" + suffix,
					CreatedAt: now,
				},
			}
			if chatConvID != "" && shopID != "" {
				d.resolveChatSite = true
				d.siteStorefrontShop = shopID
				d.siteConversationID = chatConvID
			}
			return d
		}
		makeStaffDelivery := func(staffID, title, body, suffix string) recipientDelivery {
			return recipientDelivery{
				role:     "staff",
				userID:   staffID,
				category: store.CategorySystem,
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     title,
					Body:      body,
					Link:      staffLink,
					DedupKey:  "handoff:" + env.EventID + ":" + suffix,
					CreatedAt: now,
				},
			}
		}

		var deliveries []recipientDelivery
		var staffBroadcasts []staffBroadcast
		switch eventType {
		case "assistant.handoff.created":
			buyerBody := fmt.Sprintf("Yêu cầu hỗ trợ %s của bạn đã được tiếp nhận. Nhân viên hỗ trợ sẽ sớm phản hồi.", ticketCode)
			if ticketStatus == "queued_offline" {
				buyerBody = fmt.Sprintf("Yêu cầu hỗ trợ %s của bạn đã được lưu ngoài giờ làm việc. Nhân viên hỗ trợ sẽ phản hồi ngay khi hoạt động trở lại.", ticketCode)
			}
			deliveries = append(deliveries, makeBuyerDelivery(
				fmt.Sprintf("Đã tạo phiếu hỗ trợ %s", ticketCode),
				buyerBody,
				"buyer",
			))
			if assignedTo != "" {
				if assignedTo != buyerID {
					deliveries = append(deliveries, makeStaffDelivery(
						assignedTo,
						fmt.Sprintf("Phiếu hỗ trợ mới %s được phân công cho bạn", ticketCode),
						fmt.Sprintf("Phiếu hỗ trợ %s vừa được tạo và phân công cho bạn xử lý.", ticketCode),
						"staff",
					))
				}
			} else {
				if shopID != "" {
					sellerLink := "/seller/chat"
					if chatConvID != "" {
						sellerLink = "/seller/chat?conversation_id=" + url.QueryEscape(chatConvID)
					}
					deliveries = append(deliveries, recipientDelivery{
						role:     "seller",
						shopID:   shopID,
						category: store.CategorySystem,
						inApp: &store.Notification{
							Category:  store.CategorySystem,
							Title:     fmt.Sprintf("Khách hàng tạo phiếu hỗ trợ %s", ticketCode),
							Body:      fmt.Sprintf("Khách hàng vừa chuyển tiếp yêu cầu hỗ trợ %s từ Trợ lý AI.", ticketCode),
							Link:      sellerLink,
							DedupKey:  "handoff:" + env.EventID + ":seller",
							CreatedAt: now,
						},
					})
				}
				staffBody := fmt.Sprintf("Phiếu hỗ trợ %s vừa được tạo và chưa có nhân viên tiếp nhận. Vui lòng kiểm tra và tiếp nhận xử lý.", ticketCode)
				if ticketStatus == "queued_offline" {
					staffBody = fmt.Sprintf("Phiếu hỗ trợ %s được tạo ngoài giờ làm việc và chưa có nhân viên tiếp nhận. Vui lòng kiểm tra khi hoạt động trở lại.", ticketCode)
				}
				staffBroadcasts = append(staffBroadcasts, staffBroadcast{
					capability:  auth.CapSupportTicketsWrite,
					title:       fmt.Sprintf("Phiếu hỗ trợ mới %s chưa có người tiếp nhận", ticketCode),
					body:        staffBody,
					link:        staffLink,
					dedupPrefix: "handoff:" + env.EventID + ":staff",
					createdAt:   now,
				})
			}

		case "assistant.handoff.assigned":
			if assignedTo == "" {
				return nil, fmt.Errorf("%w: missing assigned_to in assistant.handoff.assigned payload", ErrMalformedPayload)
			}
			deliveries = append(deliveries, makeStaffDelivery(
				assignedTo,
				fmt.Sprintf("Bạn được phân công phiếu hỗ trợ %s", ticketCode),
				fmt.Sprintf("Bạn vừa được phân công xử lý phiếu hỗ trợ %s. Vui lòng kiểm tra và phản hồi khách hàng.", ticketCode),
				"staff",
			))
			if buyerID != assignedTo {
				deliveries = append(deliveries, makeBuyerDelivery(
					fmt.Sprintf("Nhân viên hỗ trợ đã tiếp nhận phiếu %s", ticketCode),
					fmt.Sprintf("Phiếu hỗ trợ %s của bạn đã được nhân viên hỗ trợ tiếp nhận và đang xử lý.", ticketCode),
					"buyer",
				))
			}

		case "assistant.handoff.closed":
			buyerTitle := fmt.Sprintf("Phiếu hỗ trợ %s đã đóng", ticketCode)
			buyerBody := fmt.Sprintf("Phiếu hỗ trợ %s của bạn đã được đóng. Nếu cần thêm trợ giúp, bạn có thể tạo yêu cầu mới.", ticketCode)
			statusLabel := "đã đóng"
			if ticketStatus == "resolved" {
				buyerTitle = fmt.Sprintf("Phiếu hỗ trợ %s đã được giải quyết", ticketCode)
				buyerBody = fmt.Sprintf("Phiếu hỗ trợ %s của bạn đã được nhân viên hỗ trợ xử lý hoàn tất.", ticketCode)
				statusLabel = "đã giải quyết"
			}
			deliveries = append(deliveries, makeBuyerDelivery(buyerTitle, buyerBody, "buyer"))
			if assignedTo != "" && assignedTo != buyerID && assignedTo != actorID {
				deliveries = append(deliveries, makeStaffDelivery(
					assignedTo,
					fmt.Sprintf("Phiếu hỗ trợ %s %s", ticketCode, statusLabel),
					fmt.Sprintf("Phiếu hỗ trợ %s được phân công cho bạn đã chuyển sang trạng thái %s.", ticketCode, statusLabel),
					"staff",
				))
			}
		}

		return &eventPlan{deliveries: deliveries, staffBroadcasts: staffBroadcasts}, nil

	case "promotion.voucher_expiring":
		var p struct {
			UserID           string `json:"user_id"`
			VoucherID        string `json:"voucher_id"`
			Code             string `json:"code"`
			EndsAt           string `json:"ends_at"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.UserID) == "" ||
			strings.TrimSpace(p.VoucherID) == "" ||
			strings.TrimSpace(p.Code) == "" {
			return nil, fmt.Errorf("%w: invalid promotion.voucher_expiring payload", ErrMalformedPayload)
		}
		userID := strings.TrimSpace(p.UserID)
		voucherID := strings.TrimSpace(p.VoucherID)
		code := strings.TrimSpace(p.Code)
		shopID := firstNonEmpty(p.StorefrontShopID, p.ShopID)
		dedupKey := voucherExpiringDedupKey(userID, voucherID)
		title := fmt.Sprintf("Mã giảm giá %s sắp hết hạn", code)
		var body string
		if endsAt := formatVietnamTime(p.EndsAt); endsAt != "" {
			body = fmt.Sprintf("Mã giảm giá %s của bạn sẽ hết hạn vào %s. Vui lòng sử dụng trước khi hết hiệu lực.", code, endsAt)
		} else {
			body = fmt.Sprintf("Mã giảm giá %s của bạn sắp hết hạn trong 24 giờ tới. Vui lòng sử dụng trước khi hết hiệu lực.", code)
		}
		emailSubject := fmt.Sprintf("NexusMart - Mã giảm giá %s sắp hết hạn", code)
		if shopID != "" {
			emailSubject = title
		}
		return &eventPlan{
			deliveries: []recipientDelivery{{
				role:               "user",
				userID:             userID,
				shopID:             shopID,
				category:           store.CategoryPromotion,
				emailDedupKey:      dedupKey,
				useShopSenderName:  shopID != "",
				resolveVoucherSite: shopID != "",
				siteStorefrontShop: shopID,
				inApp: &store.Notification{
					Category:  store.CategoryPromotion,
					Title:     title,
					Body:      body,
					DedupKey:  dedupKey,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: emailSubject,
					Body:    body + "\n",
				},
			}},
		}, nil

	case "order.created":
		var p struct {
			CheckoutGroupID  string `json:"checkout_group_id"`
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			PaymentMethod    string `json:"payment_method"`
			TotalPayableVND  int64  `json:"total_payable_vnd"`
			PaymentExpiresAt string `json:"payment_expires_at"`
			ExpiresAt        string `json:"expires_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.created payload", ErrMalformedPayload)
		}
		cacheOrder := &store.OrderParticipant{
			OrderID:          p.OrderID,
			BuyerID:          p.BuyerID,
			ShopID:           p.ShopID,
			OrderCode:        p.OrderCode,
			CheckoutGroupID:  p.CheckoutGroupID,
			StorefrontShopID: p.StorefrontShopID,
		}
		// L2: COD orders (and 0-VND orders confirmed immediately in the same transaction) emit
		// order.confirmed alongside order.created; keep order_participants cached and let
		// order.confirmed send the single buyer confirmation notice.
		if isCOD(p.PaymentMethod) || p.TotalPayableVND <= 0 {
			return &eventPlan{cacheOrder: cacheOrder}, nil
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		amount := FormatVND(p.TotalPayableVND)
		methodLabel := paymentMethodLabel(p.PaymentMethod)
		title := fmt.Sprintf("Chờ thanh toán đơn hàng %s", code)
		body := fmt.Sprintf("Đơn hàng %s (%s, số tiền %s) đang chờ thanh toán. Vui lòng hoàn tất thanh toán để đơn hàng được xác nhận.", code, methodLabel, amount)
		if exp := formatVietnamTime(firstNonEmpty(p.PaymentExpiresAt, p.ExpiresAt)); exp != "" {
			body += fmt.Sprintf(" Hạn thanh toán: %s.", exp)
		}
		return &eventPlan{
			cacheOrder: cacheOrder,
			deliveries: []recipientDelivery{{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     title,
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: title,
					Body:    body + "\n",
				},
			}},
		}, nil

	case "order.confirmed":
		var p struct {
			CheckoutGroupID  string `json:"checkout_group_id"`
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			PaymentMethod    string `json:"payment_method"`
			TotalPayableVND  int64  `json:"total_payable_vnd"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.confirmed payload", ErrMalformedPayload)
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		amount := FormatVND(p.TotalPayableVND)
		var buyerBody, sellerBody string
		if isCOD(p.PaymentMethod) {
			buyerBody = fmt.Sprintf("Đơn hàng %s đã được xác nhận (thanh toán khi nhận hàng: %s) và đang chờ cửa hàng chuẩn bị.", code, amount)
			sellerBody = fmt.Sprintf("Cửa hàng có đơn hàng mới %s (thanh toán khi nhận hàng: %s). Vui lòng chuẩn bị hàng.", code, amount)
		} else {
			methodLabel := paymentMethodLabel(p.PaymentMethod)
			if p.TotalPayableVND > 0 {
				buyerBody = fmt.Sprintf("Đơn hàng %s đã được xác nhận. Đã thanh toán %s qua %s. Đơn hàng đang chờ cửa hàng chuẩn bị.", code, amount, methodLabel)
			} else {
				buyerBody = fmt.Sprintf("Đơn hàng %s đã được xác nhận (tổng thanh toán %s) và đang chờ cửa hàng chuẩn bị.", code, amount)
			}
			sellerBody = fmt.Sprintf("Cửa hàng có đơn hàng mới %s (%s, tổng thanh toán %s). Vui lòng chuẩn bị hàng.", code, methodLabel, amount)
		}
		deliveries := []recipientDelivery{{
			role:               "buyer",
			userID:             p.BuyerID,
			shopID:             p.ShopID,
			category:           store.CategoryOrder,
			useShopSenderName:  true,
			resolveOrderSite:   true,
			siteOrderID:        p.OrderID,
			siteStorefrontShop: p.StorefrontShopID,
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     fmt.Sprintf("Đã xác nhận đơn hàng %s", code),
				Body:      buyerBody,
				CreatedAt: now,
			},
			email: &mailer.Message{
				Subject: fmt.Sprintf("Đã xác nhận đơn hàng %s", code),
				Body:    buyerBody + "\n",
			},
		}}
		if strings.TrimSpace(p.ShopID) != "" {
			deliveries = append(deliveries, recipientDelivery{
				role:                 "seller",
				shopID:               strings.TrimSpace(p.ShopID),
				category:             store.CategoryOrder,
				sellerEmailPath:      sellerOrderLink(p.OrderID),
				sellerEmailLinkLabel: "Xem chi tiết đơn hàng",
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     fmt.Sprintf("Đơn hàng mới %s", code),
					Body:      sellerBody,
					Link:      sellerOrderLink(p.OrderID),
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("Đơn hàng mới %s", code),
					Body:    sellerBody + "\n",
				},
			})
		}
		return &eventPlan{
			cacheOrder: &store.OrderParticipant{
				OrderID:          p.OrderID,
				BuyerID:          p.BuyerID,
				ShopID:           p.ShopID,
				OrderCode:        p.OrderCode,
				CheckoutGroupID:  p.CheckoutGroupID,
				StorefrontShopID: p.StorefrontShopID,
			},
			deliveries: deliveries,
		}, nil

	case "order.preparing":
		var p struct {
			CheckoutGroupID  string `json:"checkout_group_id"`
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			PaymentMethod    string `json:"payment_method"`
			TotalPayableVND  int64  `json:"total_payable_vnd"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.preparing payload", ErrMalformedPayload)
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		body := fmt.Sprintf("Cửa hàng đang chuẩn bị đơn hàng %s.", code)
		return &eventPlan{
			cacheOrder: &store.OrderParticipant{
				OrderID:          p.OrderID,
				BuyerID:          p.BuyerID,
				ShopID:           p.ShopID,
				OrderCode:        p.OrderCode,
				CheckoutGroupID:  p.CheckoutGroupID,
				StorefrontShopID: p.StorefrontShopID,
			},
			deliveries: []recipientDelivery{{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     fmt.Sprintf("Đơn hàng %s đang chuẩn bị", code),
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("Đơn hàng %s đang chuẩn bị", code),
					Body:    body + "\n",
				},
			}},
		}, nil

	case "order.address_updated":
		return buildOrderAddressUpdatedPlan(env.Payload, now)

	case "order.cancelled":
		var p struct {
			CheckoutGroupID  string `json:"checkout_group_id"`
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			Reason           string `json:"reason"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.cancelled payload", ErrMalformedPayload)
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		reasonSuffix := ""
		if reason := localizeReason(p.Reason); reason != "" {
			reasonSuffix = fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
		}
		isPayTimeout := isPaymentTimeoutCancelReason(p.Reason)
		buyerBody := fmt.Sprintf("Đơn hàng %s đã hủy.%s", code, reasonSuffix)
		if isPayTimeout {
			buyerBody += " Bạn có thể chọn Mua lại để đặt lại đơn hàng."
		}
		sellerBody := fmt.Sprintf("Đơn hàng %s đã hủy.%s", code, reasonSuffix)
		deliveries := []recipientDelivery{{
			role:               "buyer",
			userID:             p.BuyerID,
			shopID:             p.ShopID,
			category:           store.CategoryOrder,
			useShopSenderName:  true,
			resolveOrderSite:   true,
			appendReorderLink:  isPayTimeout,
			siteOrderID:        p.OrderID,
			siteStorefrontShop: p.StorefrontShopID,
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     fmt.Sprintf("Đơn hàng %s đã hủy", code),
				Body:      buyerBody,
				CreatedAt: now,
			},
			email: &mailer.Message{
				Subject: fmt.Sprintf("Đơn hàng %s đã hủy", code),
				Body:    buyerBody + "\n",
			},
		}}
		if strings.TrimSpace(p.ShopID) != "" {
			deliveries = append(deliveries, recipientDelivery{
				role:                 "seller",
				shopID:               strings.TrimSpace(p.ShopID),
				category:             store.CategoryOrder,
				sellerEmailPath:      sellerOrderLink(p.OrderID),
				sellerEmailLinkLabel: "Xem chi tiết đơn hàng",
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     fmt.Sprintf("Đơn hàng %s đã hủy", code),
					Body:      sellerBody,
					Link:      sellerOrderLink(p.OrderID),
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("Đơn hàng %s đã hủy", code),
					Body:    sellerBody + "\n",
				},
			})
		}
		return &eventPlan{
			cacheOrder: &store.OrderParticipant{
				OrderID:          p.OrderID,
				BuyerID:          p.BuyerID,
				ShopID:           p.ShopID,
				OrderCode:        p.OrderCode,
				CheckoutGroupID:  p.CheckoutGroupID,
				StorefrontShopID: p.StorefrontShopID,
			},
			deliveries: deliveries,
		}, nil

	case "order.shipped":
		var p struct {
			CheckoutGroupID  string `json:"checkout_group_id"`
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			CarrierCode      string `json:"carrier_code"`
			TrackingCode     string `json:"tracking_code"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.shipped payload", ErrMalformedPayload)
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		var body string
		if tracking := strings.TrimSpace(p.TrackingCode); tracking != "" {
			body = fmt.Sprintf("Đơn hàng %s đã được bàn giao cho %s (mã vận đơn: %s).", code, carrierLabel(p.CarrierCode), tracking)
		} else {
			body = fmt.Sprintf("Đơn hàng %s đã được bàn giao cho %s.", code, carrierLabel(p.CarrierCode))
		}
		return &eventPlan{
			cacheOrder: &store.OrderParticipant{
				OrderID:          p.OrderID,
				BuyerID:          p.BuyerID,
				ShopID:           p.ShopID,
				OrderCode:        p.OrderCode,
				CheckoutGroupID:  p.CheckoutGroupID,
				StorefrontShopID: p.StorefrontShopID,
			},
			deliveries: []recipientDelivery{{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     fmt.Sprintf("Đơn hàng %s đang được giao", code),
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("Đơn hàng %s đang được giao", code),
					Body:    body + "\n",
				},
			}},
		}, nil

	case "order.delivered":
		var p struct {
			CheckoutGroupID  string `json:"checkout_group_id"`
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			TrackingCode     string `json:"tracking_code"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.delivered payload", ErrMalformedPayload)
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		var body string
		if tracking := strings.TrimSpace(p.TrackingCode); tracking != "" {
			body = fmt.Sprintf("Đơn hàng %s (mã vận đơn %s) đã giao thành công. Vui lòng kiểm tra và xác nhận đã nhận hàng.", code, tracking)
		} else {
			body = fmt.Sprintf("Đơn hàng %s đã giao thành công. Vui lòng kiểm tra và xác nhận đã nhận hàng.", code)
		}
		return &eventPlan{
			cacheOrder: &store.OrderParticipant{
				OrderID:          p.OrderID,
				BuyerID:          p.BuyerID,
				ShopID:           p.ShopID,
				OrderCode:        p.OrderCode,
				CheckoutGroupID:  p.CheckoutGroupID,
				StorefrontShopID: p.StorefrontShopID,
			},
			deliveries: withSellerOrderNotice([]recipientDelivery{{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				category:           store.CategoryOrder,
				emailDedupKey:      deliveredEmailDedupKey(p.OrderID),
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     fmt.Sprintf("Đơn hàng %s đã giao thành công", code),
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("Đơn hàng %s đã giao thành công", code),
					Body:    body + "\n",
				},
			}}, p.ShopID, p.OrderID, now,
				fmt.Sprintf("Đơn hàng %s đã giao thành công", code),
				fmt.Sprintf("Đơn hàng %s đã được giao tới khách hàng.", code)),
		}, nil

	case "order.completed":
		var p struct {
			CheckoutGroupID  string `json:"checkout_group_id"`
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			CoinsReward      int64  `json:"coins_reward"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.completed payload", ErrMalformedPayload)
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		hasCoins := p.CoinsReward > 0 && strings.TrimSpace(p.StorefrontShopID) == ""
		var body string
		if hasCoins {
			body = fmt.Sprintf("Đơn hàng %s đã hoàn tất. Bạn nhận được %s xu thưởng.", code, FormatInt(p.CoinsReward))
		} else {
			body = fmt.Sprintf("Đơn hàng %s đã hoàn tất. Cảm ơn bạn đã mua sắm tại cửa hàng.", code)
		}
		inApp := &store.Notification{
			Category:  store.CategoryOrder,
			Title:     fmt.Sprintf("Đơn hàng %s hoàn tất", code),
			Body:      body,
			CreatedAt: now,
		}
		emailMsg := &mailer.Message{
			Subject: fmt.Sprintf("Đơn hàng %s đã hoàn tất", code),
			Body:    body + "\n",
		}
		var applyShopName func(string)
		if !hasCoins {
			applyShopName = func(shopName string) {
				if shopName == "" {
					return
				}
				updated := fmt.Sprintf("Đơn hàng %s đã hoàn tất. Cảm ơn bạn đã mua sắm tại %s.", code, shopName)
				inApp.Body = updated
				emailMsg.Body = updated + "\n"
			}
		}
		return &eventPlan{
			cacheOrder: &store.OrderParticipant{
				OrderID:          p.OrderID,
				BuyerID:          p.BuyerID,
				ShopID:           p.ShopID,
				OrderCode:        p.OrderCode,
				CheckoutGroupID:  p.CheckoutGroupID,
				StorefrontShopID: p.StorefrontShopID,
			},
			deliveries: withSellerOrderNotice([]recipientDelivery{{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				applyShopName:      applyShopName,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp:              inApp,
				email:              emailMsg,
			}}, p.ShopID, p.OrderID, now,
				fmt.Sprintf("Đơn hàng %s đã hoàn tất", code),
				fmt.Sprintf("Đơn hàng %s đã hoàn tất.", code)),
		}, nil

	case "order.returned":
		var p struct {
			OrderID          string `json:"order_id"`
			OrderCode        string `json:"order_code"`
			CheckoutGroupID  string `json:"checkout_group_id"`
			BuyerID          string `json:"buyer_id"`
			ShopID           string `json:"shop_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			Reason           string `json:"reason"`
			RefundOnly       bool   `json:"refund_only"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.BuyerID == "" {
			return nil, fmt.Errorf("%w: invalid order.returned payload", ErrMalformedPayload)
		}
		cacheOrder := &store.OrderParticipant{
			OrderID:          p.OrderID,
			BuyerID:          p.BuyerID,
			ShopID:           p.ShopID,
			OrderCode:        p.OrderCode,
			CheckoutGroupID:  p.CheckoutGroupID,
			StorefrontShopID: p.StorefrontShopID,
		}
		// qa-order4-07: Refund without physical goods receipt must NOT send physical return notice
		// (buyer and seller already receive accurate refund-only updates via order.return_updated).
		if p.RefundOnly {
			return &eventPlan{cacheOrder: cacheOrder}, nil
		}
		code := orderLabel(p.OrderCode, p.OrderID)
		body := fmt.Sprintf("Đơn hàng %s đã được hoàn trả về cửa hàng.", code)
		if !isSystemNoteReason(p.Reason) {
			if reason := localizeReason(p.Reason); reason != "" {
				body += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
			}
		}
		return &eventPlan{
			cacheOrder: cacheOrder,
			deliveries: []recipientDelivery{{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     fmt.Sprintf("Đơn hàng %s đã được hoàn trả về cửa hàng", code),
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("Đơn hàng %s đã được hoàn trả về cửa hàng", code),
					Body:    body + "\n",
				},
			}},
		}, nil

	case "order.return_updated":
		return buildReturnUpdatedPlan(env.EventID, env.Payload, now)

	case "payment.direct_pending":
		// The buyer was shown the shop's own bank account; only the shop can see and confirm the transfer.
		var p struct {
			OrderID      string `json:"order_id"`
			OrderCode    string `json:"order_code"`
			ShopID       string `json:"shop_id"`
			AmountVND    int64  `json:"amount_vnd"`
			TransferCode string `json:"transfer_code"`
			ExpiresAt    string `json:"expires_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.OrderID == "" || p.ShopID == "" || p.TransferCode == "" {
			return nil, fmt.Errorf("%w: invalid payment.direct_pending payload", ErrMalformedPayload)
		}
		body := fmt.Sprintf("Khách sẽ chuyển khoản %s vào tài khoản ngân hàng của cửa hàng, nội dung %s. Khi thấy tiền về, vui lòng bấm Đã nhận tiền trong đơn hàng.",
			FormatVND(p.AmountVND), p.TransferCode)
		if exp := formatVietnamTime(p.ExpiresAt); exp != "" {
			body += fmt.Sprintf(" Hạn xác nhận: %s.", exp)
		}
		return directSellerPlan(p.ShopID, p.OrderID,
			fmt.Sprintf("Chờ xác nhận chuyển khoản đơn hàng %s", orderLabel(p.OrderCode, p.OrderID)), body, now), nil

	case "payment.succeeded":
		var p struct {
			PaymentID        string `json:"payment_id"`
			OrderID          string `json:"order_id"`
			OrderGroupID     string `json:"order_group_id"`
			OrderCode        string `json:"order_code"`
			UserID           string `json:"user_id"`
			AmountVND        int64  `json:"amount_vnd"`
			Method           string `json:"method"`
			ProviderTxID     string `json:"provider_tx_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.UserID == "" {
			return nil, fmt.Errorf("%w: invalid payment.succeeded payload", ErrMalformedPayload)
		}
		// L2: Normal VietQR/ZaloPay checkout (including multi-shop, retry/switch, and top-up)
		// confirms every sub-order via order.confirmed, and COD delivery notifies the buyer via
		// order.delivered. Only prepaid address-change surcharge payments (address-surcharge:*)
		// have no order.confirmed or buyer email of their own and must still notify the buyer.
		if !isAddressSurchargeRef(p.OrderID, p.OrderGroupID) {
			return &eventPlan{}, nil
		}
		amount := FormatVND(p.AmountVND)
		methodLabel := paymentMethodLabel(p.Method)
		body := fmt.Sprintf("Đã thanh toán phụ phí vận chuyển %s qua %s để cập nhật địa chỉ giao hàng.", amount, methodLabel)
		return &eventPlan{
			deliveries: []recipientDelivery{{
				role:               "buyer",
				userID:             p.UserID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteOrderGroupID:   p.OrderGroupID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     "Đã thanh toán phụ phí vận chuyển",
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: fmt.Sprintf("Đã thanh toán phụ phí vận chuyển (%s)", amount),
					Body:    body + "\n",
				},
			}},
		}, nil

	case "payment.failed":
		var p struct {
			PaymentID        string `json:"payment_id"`
			OrderID          string `json:"order_id"`
			OrderGroupID     string `json:"order_group_id"`
			OrderCode        string `json:"order_code"`
			UserID           string `json:"user_id"`
			Reason           string `json:"reason"`
			Cancelled        bool   `json:"cancelled"`
			StorefrontShopID string `json:"storefront_shop_id"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.UserID == "" {
			return nil, fmt.Errorf("%w: invalid payment.failed payload", ErrMalformedPayload)
		}
		// qa-order4-01: Voluntary cancellation (buyer/seller/admin/order expiry) emits payment.failed
		// with cancelled=true for order compensation; suppress the "Thanh toán thất bại" buyer alert
		// because order.cancelled already informs the buyer accurately.
		if p.Cancelled {
			return &eventPlan{}, nil
		}
		reason := localizeReason(p.Reason)
		buildDelivery := func(orderCode string) []recipientDelivery {
			code := friendlyOrderCode(orderCode)
			var body, emailSubject string
			if code != "" {
				body = fmt.Sprintf("Thanh toán cho đơn hàng %s không thành công.", code)
				emailSubject = fmt.Sprintf("Thanh toán thất bại đơn hàng %s", code)
			} else {
				body = "Thanh toán cho đơn hàng của bạn không thành công."
				emailSubject = "Thanh toán thất bại"
			}
			if reason != "" {
				body += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
			}
			return []recipientDelivery{{
				role:               "buyer",
				userID:             p.UserID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteOrderGroupID:   p.OrderGroupID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     "Thanh toán thất bại",
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: emailSubject,
					Body:    body + "\n",
				},
			}}
		}
		return buildBuyerPaymentOrderPlan(p.OrderID, p.OrderGroupID, p.OrderCode, buildDelivery), nil

	case "payment.expired":
		var p struct {
			PaymentID        string `json:"payment_id"`
			OrderID          string `json:"order_id"`
			OrderGroupID     string `json:"order_group_id"`
			OrderCode        string `json:"order_code"`
			UserID           string `json:"user_id"`
			Reason           string `json:"reason"`
			StorefrontShopID string `json:"storefront_shop_id"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.UserID == "" {
			return nil, fmt.Errorf("%w: invalid payment.expired payload", ErrMalformedPayload)
		}
		// L2: Order payment expiry triggers order.cancelled (with timeout reason and "Mua lại" link)
		// for every sub-order; suppress duplicate buyer notification/email here. Keep only prepaid
		// address-change surcharge expiry (address-surcharge:*), which aborts the address update
		// without cancelling the order or emitting any other event.
		if !isAddressSurchargeRef(p.OrderID, p.OrderGroupID) {
			return &eventPlan{}, nil
		}
		body := "Phiên thanh toán phụ phí vận chuyển khi đổi địa chỉ đã hết hạn. Địa chỉ giao hàng của đơn hàng vẫn giữ nguyên."
		return &eventPlan{
			deliveries: []recipientDelivery{{
				role:               "buyer",
				userID:             p.UserID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteOrderGroupID:   p.OrderGroupID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     "Hết hạn thanh toán phụ phí vận chuyển",
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: "Hết hạn thanh toán phụ phí vận chuyển",
					Body:    body + "\n",
				},
			}},
		}, nil

	case "payment.refunded":
		var p struct {
			RefundID         string `json:"refund_id"`
			PaymentID        string `json:"payment_id"`
			OrderID          string `json:"order_id"`
			OrderGroupID     string `json:"order_group_id"`
			OrderCode        string `json:"order_code"`
			UserID           string `json:"user_id"`
			AmountVND        int64  `json:"amount_vnd"`
			Method           string `json:"method"`
			RefundMethod     string `json:"refund_method"`
			Reason           string `json:"reason"`
			Status           string `json:"status"`
			StorefrontShopID string `json:"storefront_shop_id"`
			DirectToShop     bool   `json:"direct_to_shop"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.UserID == "" {
			return nil, fmt.Errorf("%w: invalid payment.refunded payload", ErrMalformedPayload)
		}
		if p.DirectToShop && p.StorefrontShopID != "" && p.OrderID != "" {
			return directSellerPlan(p.StorefrontShopID, p.OrderID, "Cần hoàn tiền cho khách",
				fmt.Sprintf("Cửa hàng cần chuyển khoản hoàn %s cho khách vì tiền đơn hàng đã về thẳng tài khoản cửa hàng. Mở đơn hàng để xem tài khoản nhận hoàn tiền và xác nhận sau khi chuyển.",
					FormatVND(p.AmountVND)), now), nil
		}
		// qa-order4-06: Refund accrual in pending/manual_review awaits bank transfer or async
		// ZaloPay settlement; do not tell buyer "Đã hoàn tiền" until payment.refund_settled arrives.
		switch strings.ToLower(strings.TrimSpace(p.Status)) {
		case "pending", "manual_review":
			return &eventPlan{}, nil
		}
		amount := FormatVND(p.AmountVND)
		methodDest := refundMethodDestination(firstNonEmpty(p.RefundMethod, p.Method))
		reason := localizeReason(p.Reason)
		buildDelivery := func(orderCode string) []recipientDelivery {
			code := friendlyOrderCode(orderCode)
			var body, emailSubject string
			switch {
			case code != "" && methodDest != "":
				body = fmt.Sprintf("Đã hoàn tiền %s cho đơn hàng %s về %s.", amount, code, methodDest)
				emailSubject = fmt.Sprintf("Đã hoàn tiền đơn hàng %s (%s)", code, amount)
			case code != "":
				body = fmt.Sprintf("Đã hoàn tiền %s cho đơn hàng %s.", amount, code)
				emailSubject = fmt.Sprintf("Đã hoàn tiền đơn hàng %s (%s)", code, amount)
			case methodDest != "":
				body = fmt.Sprintf("Đã hoàn tiền %s về %s.", amount, methodDest)
				emailSubject = fmt.Sprintf("Đã hoàn tiền (%s)", amount)
			default:
				body = fmt.Sprintf("Đã hoàn tiền %s.", amount)
				emailSubject = fmt.Sprintf("Đã hoàn tiền (%s)", amount)
			}
			if reason != "" {
				body += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
			}
			return []recipientDelivery{{
				role:               "buyer",
				userID:             p.UserID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteOrderGroupID:   p.OrderGroupID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     "Đã hoàn tiền",
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: emailSubject,
					Body:    body + "\n",
				},
			}}
		}
		return buildBuyerPaymentOrderPlan(p.OrderID, p.OrderGroupID, p.OrderCode, buildDelivery), nil

	case "payment.refund_settled":
		var p struct {
			RefundID         string `json:"refund_id"`
			PaymentID        string `json:"payment_id"`
			OrderID          string `json:"order_id"`
			OrderGroupID     string `json:"order_group_id"`
			OrderCode        string `json:"order_code"`
			UserID           string `json:"user_id"`
			AmountVND        int64  `json:"amount_vnd"`
			IdempotencyKey   string `json:"idempotency_key"`
			ProviderRefundID string `json:"provider_refund_id"`
			Method           string `json:"method"`
			StorefrontShopID string `json:"storefront_shop_id"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil || p.UserID == "" {
			return nil, fmt.Errorf("%w: invalid payment.refund_settled payload", ErrMalformedPayload)
		}
		// R3-svc-03: Return refund legs ("order-return-refund:<order_id>[:r<n>][:<payment_id>]")
		// are never notified individually on payment.refund_settled; order.return_updated(REFUNDED)
		// is the sole buyer completion notification carrying the combined total and refund method.
		// Non-return refunds (order cancellation, manual/partial refunds) keep existing alerts.
		if isReturnRefundIdempotencyKey(p.IdempotencyKey) {
			return &eventPlan{}, nil
		}
		amount := FormatVND(p.AmountVND)
		rawMethod := strings.ToUpper(strings.TrimSpace(p.Method))
		methodDest := refundMethodDestination(rawMethod)
		buildDelivery := func(orderCode string) []recipientDelivery {
			code := friendlyOrderCode(orderCode)
			var title, body, emailSubject string
			switch rawMethod {
			case "ZALOPAY":
				title = "Đã hoàn tiền"
				if code != "" {
					body = fmt.Sprintf("Đã hoàn tiền %s cho đơn hàng %s về Ví ZaloPay của bạn.", amount, code)
					emailSubject = fmt.Sprintf("Đã hoàn tiền đơn hàng %s (%s)", code, amount)
				} else {
					body = fmt.Sprintf("Đã hoàn tiền %s về Ví ZaloPay của bạn.", amount)
					emailSubject = fmt.Sprintf("Đã hoàn tiền (%s)", amount)
				}
			case "BANK_TRANSFER":
				title = "Đã chuyển khoản hoàn tiền"
				if code != "" {
					body = fmt.Sprintf("Đã chuyển khoản hoàn tiền %s cho đơn hàng %s vào tài khoản ngân hàng của bạn.", amount, code)
					emailSubject = fmt.Sprintf("Đã chuyển khoản hoàn tiền đơn hàng %s (%s)", code, amount)
				} else {
					body = fmt.Sprintf("Đã chuyển khoản hoàn tiền %s vào tài khoản ngân hàng của bạn.", amount)
					emailSubject = fmt.Sprintf("Đã chuyển khoản hoàn tiền (%s)", amount)
				}
			default:
				if methodDest != "" {
					title = "Đã hoàn tiền"
					if code != "" {
						body = fmt.Sprintf("Đã hoàn tiền %s cho đơn hàng %s về %s.", amount, code, methodDest)
						emailSubject = fmt.Sprintf("Đã hoàn tiền đơn hàng %s (%s)", code, amount)
					} else {
						body = fmt.Sprintf("Đã hoàn tiền %s về %s.", amount, methodDest)
						emailSubject = fmt.Sprintf("Đã hoàn tiền (%s)", amount)
					}
				} else {
					title = "Đã chuyển khoản hoàn tiền"
					if code != "" {
						body = fmt.Sprintf("Đã chuyển khoản hoàn tiền %s cho đơn hàng %s vào tài khoản của bạn.", amount, code)
						emailSubject = fmt.Sprintf("Đã chuyển khoản hoàn tiền đơn hàng %s (%s)", code, amount)
					} else {
						body = fmt.Sprintf("Đã chuyển khoản hoàn tiền %s vào tài khoản của bạn.", amount)
						emailSubject = fmt.Sprintf("Đã chuyển khoản hoàn tiền (%s)", amount)
					}
				}
			}
			return []recipientDelivery{{
				role:               "buyer",
				userID:             p.UserID,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteOrderGroupID:   p.OrderGroupID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     title,
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: emailSubject,
					Body:    body + "\n",
				},
			}}
		}
		return buildBuyerPaymentOrderPlan(p.OrderID, p.OrderGroupID, p.OrderCode, buildDelivery), nil

	case "payment.payout_decided":
		var p struct {
			PayoutID  string `json:"payout_id"`
			ShopID    string `json:"shop_id"`
			Decision  string `json:"decision"`
			AmountVND int64  `json:"amount_vnd"`
			Reason    string `json:"reason"`
			DecidedAt string `json:"decided_at"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil ||
			strings.TrimSpace(p.PayoutID) == "" ||
			strings.TrimSpace(p.ShopID) == "" ||
			p.AmountVND <= 0 {
			return nil, fmt.Errorf("%w: invalid payment.payout_decided payload", ErrMalformedPayload)
		}
		shopID := strings.TrimSpace(p.ShopID)
		if env.OccurredAt == "" && strings.TrimSpace(p.DecidedAt) != "" {
			if parsed, parseErr := time.Parse(time.RFC3339, strings.TrimSpace(p.DecidedAt)); parseErr == nil {
				now = parsed.UTC()
			}
		}
		amount := FormatVND(p.AmountVND)
		decision := strings.ToUpper(strings.TrimSpace(p.Decision))
		reason := strings.TrimSpace(p.Reason)
		var title, body, emailSubject string
		switch decision {
		case "APPROVED":
			title = fmt.Sprintf("Yêu cầu rút tiền %s đã được duyệt", amount)
			body = fmt.Sprintf("Yêu cầu rút tiền %s đã được duyệt.", amount)
			emailSubject = fmt.Sprintf("NexusMart - Yêu cầu rút tiền %s đã được duyệt", amount)
		case "REJECTED":
			title = fmt.Sprintf("Yêu cầu rút tiền %s bị từ chối", amount)
			if reason != "" {
				body = fmt.Sprintf("Yêu cầu rút tiền %s bị từ chối: %s", amount, reason)
			} else {
				body = fmt.Sprintf("Yêu cầu rút tiền %s bị từ chối.", amount)
			}
			emailSubject = fmt.Sprintf("NexusMart - Yêu cầu rút tiền %s bị từ chối", amount)
		default:
			return nil, fmt.Errorf("%w: invalid payment.payout_decided decision %q", ErrMalformedPayload, p.Decision)
		}
		return &eventPlan{
			deliveries: []recipientDelivery{{
				role:                 "seller",
				shopID:               shopID,
				category:             store.CategorySystem,
				sellerEmailPath:      "/seller/finance",
				sellerEmailLinkLabel: "Xem tài chính cửa hàng",
				inApp: &store.Notification{
					Category:  store.CategorySystem,
					Title:     title,
					Body:      body,
					Link:      "/seller/finance",
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: emailSubject,
					Body:    body + "\n",
				},
			}},
		}, nil

	case "payment.reconciliation.resolved":
		var p struct {
			EventID          string `json:"event_id"`
			ItemID           string `json:"item_id"`
			ProviderTxID     string `json:"provider_tx_id"`
			Action           string `json:"action"`
			ActualAmountVND  int64  `json:"actual_amount_vnd"`
			ShortfallVND     int64  `json:"shortfall_vnd"`
			TopupPaymentID   string `json:"topup_payment_id"`
			PaymentID        string `json:"payment_id"`
			RefundID         string `json:"refund_id"`
			OrderID          string `json:"order_id"`
			OrderGroupID     string `json:"order_group_id"`
			OrderCode        string `json:"order_code"`
			UserID           string `json:"user_id"`
			StorefrontShopID string `json:"storefront_shop_id"`
			Note             string `json:"note"`
		}
		if err := json.Unmarshal(env.Payload, &p); err != nil {
			return nil, fmt.Errorf("%w: invalid payment.reconciliation.resolved payload", ErrMalformedPayload)
		}
		buyerID := strings.TrimSpace(p.UserID)
		if buyerID == "" {
			return &eventPlan{}, nil
		}
		action := strings.ToUpper(strings.TrimSpace(p.Action))
		switch action {
		case "REQUEST_TOPUP":
			topupID := strings.TrimSpace(p.TopupPaymentID)
			if p.ShortfallVND <= 0 || topupID == "" {
				return nil, fmt.Errorf("%w: invalid REQUEST_TOPUP payload", ErrMalformedPayload)
			}
			shortfall := FormatVND(p.ShortfallVND)
			buildDelivery := func(orderCode string) []recipientDelivery {
				code := friendlyOrderCode(orderCode)
				var body, emailSubject string
				if code != "" {
					body = fmt.Sprintf("Bạn đã chuyển thiếu %s cho đơn %s. Vui lòng chuyển bù để hoàn tất đơn.", shortfall, code)
					emailSubject = fmt.Sprintf("Yêu cầu chuyển bù %s cho đơn hàng %s", shortfall, code)
				} else {
					body = fmt.Sprintf("Bạn đã chuyển thiếu %s cho đơn hàng của bạn. Vui lòng chuyển bù để hoàn tất đơn.", shortfall)
					emailSubject = fmt.Sprintf("Yêu cầu chuyển bù thanh toán (%s)", shortfall)
				}
				return []recipientDelivery{{
					role:               "buyer",
					userID:             buyerID,
					category:           store.CategoryOrder,
					useShopSenderName:  true,
					resolveTopupSite:   true,
					siteOrderID:        p.OrderID,
					siteOrderGroupID:   p.OrderGroupID,
					siteStorefrontShop: p.StorefrontShopID,
					siteTopupPaymentID: topupID,
					inApp: &store.Notification{
						Category:  store.CategoryOrder,
						Title:     "Yêu cầu chuyển bù thanh toán",
						Body:      body,
						CreatedAt: now,
					},
					email: &mailer.Message{
						Subject: emailSubject,
						Body:    body + "\n",
					},
				}}
			}
			return buildBuyerPaymentOrderPlan(p.OrderID, p.OrderGroupID, p.OrderCode, buildDelivery), nil

		case "REFUND":
			// L8: Payment inserts the reconciliation refund with status='pending' when emitting
			// payment.reconciliation.resolved(action=REFUND), and later emits payment.refund_settled
			// once bank transfer disbursement is confirmed. Tell buyer "Đang hoàn tiền" here.
			amount := FormatVND(p.ActualAmountVND)
			buildDelivery := func(orderCode string) []recipientDelivery {
				code := friendlyOrderCode(orderCode)
				var body, emailSubject string
				if code != "" && p.ActualAmountVND > 0 {
					body = fmt.Sprintf("Đang hoàn tiền %s cho đơn hàng %s.", amount, code)
					emailSubject = fmt.Sprintf("Đang hoàn tiền đơn hàng %s (%s)", code, amount)
				} else if p.ActualAmountVND > 0 {
					body = fmt.Sprintf("Đang hoàn tiền %s cho giao dịch thanh toán của bạn.", amount)
					emailSubject = fmt.Sprintf("Đang hoàn tiền (%s)", amount)
				} else if code != "" {
					body = fmt.Sprintf("Đang hoàn tiền giao dịch thanh toán cho đơn hàng %s.", code)
					emailSubject = fmt.Sprintf("Đang hoàn tiền đơn hàng %s", code)
				} else {
					body = "Đang hoàn tiền giao dịch thanh toán của bạn."
					emailSubject = "Đang hoàn tiền giao dịch"
				}
				return []recipientDelivery{{
					role:               "buyer",
					userID:             buyerID,
					category:           store.CategoryOrder,
					useShopSenderName:  true,
					resolveOrderSite:   true,
					siteOrderID:        p.OrderID,
					siteOrderGroupID:   p.OrderGroupID,
					siteStorefrontShop: p.StorefrontShopID,
					inApp: &store.Notification{
						Category:  store.CategoryOrder,
						Title:     "Đang hoàn tiền",
						Body:      body,
						CreatedAt: now,
					},
					email: &mailer.Message{
						Subject: emailSubject,
						Body:    body + "\n",
					},
				}}
			}
			return buildBuyerPaymentOrderPlan(p.OrderID, p.OrderGroupID, p.OrderCode, buildDelivery), nil

		default:
			return &eventPlan{}, nil
		}

	case "shipment.updated":
		return buildShipmentUpdatedPlan(env.Payload, now)

	case "shipment.create_failed":
		return buildShipmentCreateFailedPlan(env.Payload, env.OccurredAt, now)

	default:
		// Unknown future subject: acknowledge safely without poisoning DLQ.
		return &eventPlan{}, nil
	}
}

type passwordChangedPayload struct {
	UserID    string `json:"user_id"`
	ChangedAt string `json:"changed_at"`
	Via       string `json:"via"`
}

func (s *NotificationService) buildPasswordChangedPlan(raw json.RawMessage, envOccurredAt string, now time.Time) (*eventPlan, error) {
	var p passwordChangedPayload
	if err := json.Unmarshal(raw, &p); err != nil || strings.TrimSpace(p.UserID) == "" {
		return nil, fmt.Errorf("%w: invalid user.password_changed payload", ErrMalformedPayload)
	}
	userID := strings.TrimSpace(p.UserID)
	via := strings.ToLower(strings.TrimSpace(p.Via))

	tsForDisplay := now
	if changedAtRaw := strings.TrimSpace(p.ChangedAt); changedAtRaw != "" {
		if parsed, parseErr := time.Parse(time.RFC3339, changedAtRaw); parseErr == nil {
			tsForDisplay = parsed.UTC()
			if envOccurredAt == "" {
				now = tsForDisplay
			}
		}
	}
	changedAtRFC3339 := tsForDisplay.UTC().Format(time.RFC3339)
	changedAtVN := tsForDisplay.In(vietnamZone).Format("15:04, 02/01/2006")

	resetLink := fmt.Sprintf("%s/forgot-password", strings.TrimRight(s.webBaseURL, "/"))
	emailMsg := mailer.FormatPasswordChangedEmail("", "", changedAtRFC3339, via, resetLink)

	action := "được thay đổi"
	if via == "reset" {
		action = "được đặt lại qua email"
	}
	inAppBody := fmt.Sprintf(
		"Mật khẩu tài khoản NexusMart của bạn vừa %s vào lúc %s. Nếu không phải bạn thực hiện, vui lòng đặt lại mật khẩu ngay.",
		action,
		changedAtVN,
	)

	return &eventPlan{
		deliveries: []recipientDelivery{{
			role:       "user",
			userID:     userID,
			category:   store.CategorySystem,
			forceEmail: true, // Security alert email always sends
			inApp: &store.Notification{
				Category:  store.CategorySystem,
				Title:     "Mật khẩu tài khoản NexusMart đã được thay đổi",
				Body:      inAppBody,
				Link:      "/forgot-password",
				CreatedAt: now,
			},
			email: &emailMsg,
		}},
	}, nil
}

type shopStatusChangedPayload struct {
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

func buildShopStatusChangedPlan(raw json.RawMessage, envOccurredAt string, now time.Time) (*eventPlan, error) {
	var p shopStatusChangedPayload
	if err := json.Unmarshal(raw, &p); err != nil ||
		strings.TrimSpace(p.ShopID) == "" ||
		strings.TrimSpace(p.OwnerUserID) == "" {
		return nil, fmt.Errorf("%w: invalid user.shop_status_changed payload", ErrMalformedPayload)
	}
	if p.Version <= 0 {
		return nil, fmt.Errorf("%w: invalid user.shop_status_changed version %d", ErrMalformedPayload, p.Version)
	}
	shopID := strings.TrimSpace(p.ShopID)
	ownerUserID := strings.TrimSpace(p.OwnerUserID)
	rawShopName := strings.TrimSpace(p.ShopName)
	shopName := rawShopName
	if shopName == "" {
		shopName = shopID
	}
	if envOccurredAt == "" && strings.TrimSpace(p.OccurredAt) != "" {
		if parsed, parseErr := time.Parse(time.RFC3339, strings.TrimSpace(p.OccurredAt)); parseErr == nil {
			now = parsed.UTC()
		}
	}

	fromStatus := strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(p.FromStatus)), "SHOP_STATUS_")
	toStatus := strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(p.ToStatus)), "SHOP_STATUS_")
	reason := strings.TrimSpace(p.Reason)

	cacheShop := &store.ShopOwner{
		ShopID:      shopID,
		OwnerUserID: ownerUserID,
		ShopName:    rawShopName,
	}

	var title, body, emailSubject string
	switch toStatus {
	case "SUSPENDED":
		title = fmt.Sprintf("Cửa hàng %s đã tạm khóa", shopName)
		body = fmt.Sprintf("Cửa hàng %s đã tạm khóa.", shopName)
		if reason != "" {
			body += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
		}
		body += " Các đơn hàng đang xử lý vẫn tiếp tục được thực hiện bình thường, tuy nhiên cửa hàng tạm thời không thể nhận đơn hàng mới hoặc tạo/chỉnh sửa sản phẩm."
		emailSubject = fmt.Sprintf("NexusMart - Cửa hàng %s đã tạm khóa", shopName)
	case "ACTIVE":
		if fromStatus != "" && fromStatus != "SUSPENDED" {
			return &eventPlan{cacheShop: cacheShop}, nil
		}
		title = fmt.Sprintf("Cửa hàng %s đã được mở khóa", shopName)
		body = fmt.Sprintf("Cửa hàng %s đã được mở khóa và hoạt động trở lại trên NexusMart.", shopName)
		if reason != "" {
			body += fmt.Sprintf(" Ghi chú: %s.", strings.TrimSuffix(reason, "."))
		}
		body += " Sản phẩm đủ điều kiện sẽ hiển thị trở lại và cửa hàng có thể tiếp tục nhận đơn hàng mới."
		emailSubject = fmt.Sprintf("NexusMart - Cửa hàng %s đã được mở khóa", shopName)
	default:
		return nil, fmt.Errorf("%w: invalid user.shop_status_changed to_status %q", ErrMalformedPayload, p.ToStatus)
	}

	return &eventPlan{
		cacheShop: cacheShop,
		deliveries: []recipientDelivery{{
			role:                 "user",
			userID:               ownerUserID,
			category:             store.CategorySystem,
			sellerEmailPath:      "/seller",
			sellerEmailLinkLabel: "Truy cập Kênh Người Bán",
			inApp: &store.Notification{
				Category:  store.CategorySystem,
				Title:     title,
				Body:      body,
				Link:      "/seller",
				CreatedAt: now,
			},
			email: &mailer.Message{
				Subject: emailSubject,
				Body:    body + "\n",
			},
		}},
	}, nil
}

type orderAddressUpdatedPayload struct {
	OrderID           string `json:"order_id"`
	OrderCode         string `json:"order_code"`
	BuyerID           string `json:"buyer_id"`
	ShopID            string `json:"shop_id"`
	StorefrontShopID  string `json:"storefront_shop_id"`
	OldFeeVND         int64  `json:"old_fee_vnd"`
	NewFeeVND         int64  `json:"new_fee_vnd"`
	TrackingCode      string `json:"tracking_code"`
	ShipmentRecreated bool   `json:"shipment_recreated"`
	ShipmentQueued    bool   `json:"shipment_queued"`
	ProvinceName      string `json:"province_name"`
	WardName          string `json:"ward_name"`
}

func buildOrderAddressUpdatedPlan(raw json.RawMessage, now time.Time) (*eventPlan, error) {
	var p orderAddressUpdatedPayload
	if err := json.Unmarshal(raw, &p); err != nil ||
		strings.TrimSpace(p.OrderID) == "" ||
		strings.TrimSpace(p.ShopID) == "" {
		return nil, fmt.Errorf("%w: invalid order.address_updated payload", ErrMalformedPayload)
	}
	p.OrderID = strings.TrimSpace(p.OrderID)
	p.OrderCode = strings.TrimSpace(p.OrderCode)
	p.BuyerID = strings.TrimSpace(p.BuyerID)
	p.ShopID = strings.TrimSpace(p.ShopID)
	p.StorefrontShopID = strings.TrimSpace(p.StorefrontShopID)
	p.TrackingCode = strings.TrimSpace(p.TrackingCode)
	p.ProvinceName = strings.TrimSpace(p.ProvinceName)
	p.WardName = strings.TrimSpace(p.WardName)

	plan := &eventPlan{}
	if p.BuyerID != "" {
		plan.cacheOrder = &store.OrderParticipant{
			OrderID:          p.OrderID,
			BuyerID:          p.BuyerID,
			ShopID:           p.ShopID,
			OrderCode:        p.OrderCode,
			StorefrontShopID: p.StorefrontShopID,
		}
	}

	buildDeliveries := func(buyerID, orderCode, storefrontShopID string) []recipientDelivery {
		code := orderLabel(orderCode, p.OrderID)
		area := formatAddressArea(p.WardName, p.ProvinceName)
		needsReprint := p.ShipmentRecreated || p.ShipmentQueued

		feeDiff := p.NewFeeVND - p.OldFeeVND
		feeDelta := ""
		if feeDiff > 0 {
			feeDelta = "+" + FormatVND(feeDiff)
		} else if feeDiff < 0 {
			feeDelta = FormatVND(feeDiff)
		}

		sellerTitle := fmt.Sprintf("Đơn hàng %s đã cập nhật địa chỉ giao hàng", code)
		sellerSubject := fmt.Sprintf("Đơn hàng %s đã cập nhật địa chỉ giao hàng", code)
		if needsReprint {
			sellerTitle = fmt.Sprintf("Đơn hàng %s đổi địa chỉ — cần in lại phiếu vận đơn", code)
			sellerSubject = fmt.Sprintf("Đơn hàng %s đổi địa chỉ giao hàng (cần in lại phiếu vận đơn)", code)
		}

		var sellerBody strings.Builder
		if area != "" {
			fmt.Fprintf(&sellerBody, "Khách hàng đã cập nhật địa chỉ giao hàng cho đơn hàng %s sang khu vực %s.", code, area)
		} else {
			fmt.Fprintf(&sellerBody, "Khách hàng đã cập nhật địa chỉ giao hàng cho đơn hàng %s.", code)
		}
		if feeDiff != 0 {
			fmt.Fprintf(&sellerBody, " Phí vận chuyển thay đổi từ %s thành %s (%s).", FormatVND(p.OldFeeVND), FormatVND(p.NewFeeVND), feeDelta)
		}
		if p.ShipmentRecreated {
			if p.TrackingCode != "" {
				fmt.Fprintf(&sellerBody, " Vận đơn cũ đã hủy và hệ thống đã tạo vận đơn mới (mã: %s). Vui lòng in lại phiếu vận đơn mới trước khi bàn giao hàng.", p.TrackingCode)
			} else {
				sellerBody.WriteString(" Vận đơn cũ đã hủy và hệ thống đã tạo vận đơn mới. Vui lòng in lại phiếu vận đơn mới trước khi bàn giao hàng.")
			}
		} else if p.ShipmentQueued {
			sellerBody.WriteString(" Vận đơn cũ đã hủy và hệ thống đang chờ tạo lại vận đơn mới. Vui lòng kiểm tra mã vận đơn và in lại phiếu vận đơn mới trước khi bàn giao hàng.")
		}

		deliveries := []recipientDelivery{{
			role:                 "seller",
			shopID:               p.ShopID,
			category:             store.CategoryOrder,
			sellerEmailPath:      sellerOrderLink(p.OrderID),
			sellerEmailLinkLabel: "Xem chi tiết đơn hàng",
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     sellerTitle,
				Body:      sellerBody.String(),
				Link:      sellerOrderLink(p.OrderID),
				CreatedAt: now,
			},
			email: &mailer.Message{
				Subject: sellerSubject,
				Body:    sellerBody.String() + "\n",
			},
		}}

		if buyerID != "" {
			var buyerBody strings.Builder
			if area != "" {
				fmt.Fprintf(&buyerBody, "Đã cập nhật địa chỉ giao hàng cho đơn hàng %s sang khu vực %s.", code, area)
			} else {
				fmt.Fprintf(&buyerBody, "Đã cập nhật địa chỉ giao hàng cho đơn hàng %s.", code)
			}
			if feeDiff != 0 {
				fmt.Fprintf(&buyerBody, " Phí vận chuyển thay đổi từ %s thành %s (%s).", FormatVND(p.OldFeeVND), FormatVND(p.NewFeeVND), feeDelta)
			}
			if p.ShipmentRecreated && p.TrackingCode != "" {
				fmt.Fprintf(&buyerBody, " Mã vận đơn mới: %s.", p.TrackingCode)
			} else if p.ShipmentQueued {
				buyerBody.WriteString(" Hệ thống đang cập nhật lại vận đơn cho đơn hàng của bạn.")
			}

			deliveries = append(deliveries, recipientDelivery{
				role:               "buyer",
				userID:             buyerID,
				category:           store.CategoryOrder,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: storefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     fmt.Sprintf("Đã cập nhật địa chỉ đơn hàng %s", code),
					Body:      buyerBody.String(),
					CreatedAt: now,
				},
			})
		}

		return deliveries
	}

	plan.deliveries = buildDeliveries(p.BuyerID, p.OrderCode, p.StorefrontShopID)
	if p.BuyerID == "" || p.OrderCode == "" || p.StorefrontShopID == "" {
		plan.lookupOrderID = p.OrderID
		plan.applyParticipant = func(part store.OrderParticipant, found bool) {
			if !found {
				return
			}
			if p.BuyerID == "" {
				p.BuyerID = part.BuyerID
			}
			if p.OrderCode == "" {
				p.OrderCode = part.OrderCode
			}
			if p.StorefrontShopID == "" {
				p.StorefrontShopID = part.StorefrontShopID
			}
			plan.deliveries = buildDeliveries(p.BuyerID, p.OrderCode, p.StorefrontShopID)
		}
	}

	return plan, nil
}

func formatAddressArea(wardName, provinceName string) string {
	wardName = strings.TrimSpace(wardName)
	provinceName = strings.TrimSpace(provinceName)
	switch {
	case wardName != "" && provinceName != "":
		return wardName + ", " + provinceName
	case wardName != "":
		return wardName
	default:
		return provinceName
	}
}

type returnUpdatedPayload struct {
	ReturnRequestID      string `json:"return_request_id"`
	OrderID              string `json:"order_id"`
	OrderCode            string `json:"order_code"`
	CheckoutGroupID      string `json:"checkout_group_id"`
	BuyerID              string `json:"buyer_id"`
	ShopID               string `json:"shop_id"`
	StorefrontShopID     string `json:"storefront_shop_id"`
	ReturnType           string `json:"return_type"`
	Status               string `json:"status"`
	PreviousStatus       string `json:"previous_status"`
	Reason               string `json:"reason"`
	ReturnTrackingCode   string `json:"return_tracking_code"`
	DeadlineAt           string `json:"deadline_at"`
	ActorRole            string `json:"actor_role"`
	RefundApprovalStatus string `json:"refund_approval_status"`
	RefundOnly           bool   `json:"refund_only"`
	RefundAmountVND      *int64 `json:"refund_amount_vnd"`
	AmountVND            int64  `json:"amount_vnd"`
	RefundMethod         string `json:"refund_method"`
	PaymentMethod        string `json:"payment_method"`
}

func buildReturnUpdatedPlan(eventID string, raw json.RawMessage, now time.Time) (*eventPlan, error) {
	var p returnUpdatedPayload
	if err := json.Unmarshal(raw, &p); err != nil || strings.TrimSpace(p.OrderID) == "" {
		return nil, fmt.Errorf("%w: invalid order.return_updated payload", ErrMalformedPayload)
	}
	p.ReturnRequestID = strings.TrimSpace(p.ReturnRequestID)
	p.OrderID = strings.TrimSpace(p.OrderID)
	p.BuyerID = strings.TrimSpace(p.BuyerID)
	p.ShopID = strings.TrimSpace(p.ShopID)
	p.StorefrontShopID = strings.TrimSpace(p.StorefrontShopID)
	p.OrderCode = strings.TrimSpace(p.OrderCode)

	plan := &eventPlan{}
	if p.BuyerID != "" {
		plan.cacheOrder = &store.OrderParticipant{
			OrderID:          p.OrderID,
			BuyerID:          p.BuyerID,
			ShopID:           p.ShopID,
			OrderCode:        p.OrderCode,
			CheckoutGroupID:  strings.TrimSpace(p.CheckoutGroupID),
			StorefrontShopID: p.StorefrontShopID,
		}
	}

	st := normalizeReturnStatus(p.Status)
	prevSt := normalizeReturnStatus(p.PreviousStatus)
	tracking := strings.TrimSpace(p.ReturnTrackingCode)
	// L1: When order persists the auto-created return shipping label, it emits a second
	// order.return_updated with AWAITING_SHIPMENT -> AWAITING_SHIPMENT and return_tracking_code.
	// Send buyer a dedicated tracking-code notice only; seller receives nothing from this event.
	isReturnTrackingIssued := st == "AWAITING_SHIPMENT" && prevSt == "AWAITING_SHIPMENT" && tracking != ""

	var buyerDedupKey string
	if st == "REFUNDED" {
		// R3-svc-03 / R3-svc-04: Deduplicate buyer REFUNDED completion alert (in-app, email, push)
		// per order across distinct event IDs while keeping seller REFUNDED notification untouched.
		buyerDedupKey = returnRefundDoneDedupKey(p.OrderID)
	}

	buildDeliveries := func(orderCode string) []recipientDelivery {
		code := orderLabel(orderCode, p.OrderID)
		if isReturnTrackingIssued {
			isExchange := normalizeReturnType(p.ReturnType) == "EXCHANGE"
			var title, body string
			if isExchange {
				title = fmt.Sprintf("Mã vận đơn đổi hàng đơn %s", code)
				body = fmt.Sprintf("Phiếu vận đơn đổi hàng cho đơn hàng %s đã được tạo. Mã vận đơn đổi hàng: %s.", code, tracking)
			} else {
				title = fmt.Sprintf("Mã vận đơn trả hàng đơn %s", code)
				body = fmt.Sprintf("Phiếu vận đơn trả hàng cho đơn hàng %s đã được tạo. Mã vận đơn trả hàng: %s.", code, tracking)
			}
			if deadline := formatVietnamTime(p.DeadlineAt); deadline != "" {
				body += fmt.Sprintf(" Hạn gửi hàng: %s.", deadline)
			}
			return []recipientDelivery{{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				requireUser:        true,
				category:           store.CategoryOrder,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     title,
					Body:      body,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: title,
					Body:    body + "\n",
				},
			}}
		}
		buyerTitle, buyerBody, buyerSubj, sellerTitle, sellerBody, sellerSubj := formatReturnMessages(p, code)
		sellerLinkLabel := "Xem yêu cầu trả hàng/hoàn tiền"
		if normalizeReturnType(p.ReturnType) == "EXCHANGE" {
			sellerLinkLabel = "Xem yêu cầu đổi hàng"
		}
		return []recipientDelivery{
			{
				role:               "buyer",
				userID:             p.BuyerID,
				shopID:             p.ShopID,
				requireUser:        true,
				category:           store.CategoryOrder,
				emailDedupKey:      buyerDedupKey,
				useShopSenderName:  true,
				resolveOrderSite:   true,
				siteOrderID:        p.OrderID,
				siteStorefrontShop: p.StorefrontShopID,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     buyerTitle,
					Body:      buyerBody,
					DedupKey:  buyerDedupKey,
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: buyerSubj,
					Body:    buyerBody + "\n",
				},
			},
			{
				role:                 "seller",
				shopID:               p.ShopID,
				requireUser:          true,
				category:             store.CategoryOrder,
				sellerEmailPath:      "/seller/returns",
				sellerEmailLinkLabel: sellerLinkLabel,
				inApp: &store.Notification{
					Category:  store.CategoryOrder,
					Title:     sellerTitle,
					Body:      sellerBody,
					Link:      sellerOrderLink(p.OrderID),
					CreatedAt: now,
				},
				email: &mailer.Message{
					Subject: sellerSubj,
					Body:    sellerBody + "\n",
				},
			},
		}
	}

	buildStaffBroadcasts := func(orderCode string) []staffBroadcast {
		if st != "ESCALATED" {
			return nil
		}
		code := orderLabel(orderCode, p.OrderID)
		staffTitle, staffBody := formatReturnStaffEscalated(p, code)
		link := "/admin/disputes"
		if p.ReturnRequestID != "" {
			link = "/admin/disputes?selected=" + url.QueryEscape(p.ReturnRequestID)
		}
		return []staffBroadcast{{
			capability:  auth.CapReturnsResolve,
			title:       staffTitle,
			body:        staffBody,
			link:        link,
			dedupPrefix: "return:escalated:" + eventID + ":staff",
			createdAt:   now,
		}}
	}

	plan.deliveries = buildDeliveries(p.OrderCode)
	plan.staffBroadcasts = buildStaffBroadcasts(p.OrderCode)
	if p.BuyerID == "" || p.ShopID == "" || p.OrderCode == "" || p.StorefrontShopID == "" {
		plan.lookupOrderID = p.OrderID
		plan.applyParticipant = func(part store.OrderParticipant, found bool) {
			if !found {
				return
			}
			if p.BuyerID == "" {
				p.BuyerID = part.BuyerID
			}
			if p.ShopID == "" {
				p.ShopID = part.ShopID
			}
			if p.OrderCode == "" {
				p.OrderCode = part.OrderCode
			}
			if p.StorefrontShopID == "" {
				p.StorefrontShopID = part.StorefrontShopID
			}
			plan.deliveries = buildDeliveries(p.OrderCode)
			plan.staffBroadcasts = buildStaffBroadcasts(p.OrderCode)
		}
	}
	return plan, nil
}

func formatReturnStaffEscalated(p returnUpdatedPayload, code string) (title, body string) {
	isExchange := normalizeReturnType(p.ReturnType) == "EXCHANGE"
	approvalStatus := normalizeRefundApprovalStatus(p.RefundApprovalStatus)
	isRefundRejected := strings.EqualFold(strings.TrimSpace(p.Reason), "refund_rejected") || approvalStatus == "REJECTED"
	reqID := strings.TrimSpace(p.ReturnRequestID)

	if isExchange {
		title = "Khiếu nại đổi hàng cần xử lý"
	} else {
		title = "Khiếu nại trả hàng cần xử lý"
	}

	switch {
	case isRefundRejected:
		if reqID != "" {
			body = fmt.Sprintf("Khoản hoàn tiền của yêu cầu %s (đơn hàng %s) bị từ chối phê duyệt và đã chuyển về trạng thái khiếu nại để xem xét lại.", reqID, code)
		} else {
			body = fmt.Sprintf("Khoản hoàn tiền của đơn hàng %s bị từ chối phê duyệt và đã chuyển về trạng thái khiếu nại để xem xét lại.", code)
		}
	case isExchange:
		if reqID != "" {
			body = fmt.Sprintf("Yêu cầu đổi hàng %s của đơn hàng %s đã chuyển sang trạng thái khiếu nại và cần quản trị viên xem xét.", reqID, code)
		} else {
			body = fmt.Sprintf("Yêu cầu đổi hàng của đơn hàng %s đã chuyển sang trạng thái khiếu nại và cần quản trị viên xem xét.", code)
		}
	default:
		if reqID != "" {
			body = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền %s của đơn hàng %s đã chuyển sang trạng thái khiếu nại và cần quản trị viên xem xét.", reqID, code)
		} else {
			body = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền của đơn hàng %s đã chuyển sang trạng thái khiếu nại và cần quản trị viên xem xét.", code)
		}
	}
	return title, body
}

func formatReturnMessages(p returnUpdatedPayload, code string) (buyerTitle, buyerBody, buyerSubj, sellerTitle, sellerBody, sellerSubj string) {
	st := normalizeReturnStatus(p.Status)
	isExchange := normalizeReturnType(p.ReturnType) == "EXCHANGE"
	approvalStatus := normalizeRefundApprovalStatus(p.RefundApprovalStatus)
	isRefundRejected := strings.EqualFold(strings.TrimSpace(p.Reason), "refund_rejected") || approvalStatus == "REJECTED"
	tracking := strings.TrimSpace(p.ReturnTrackingCode)
	var reason string
	if !isSystemNoteReason(p.Reason) {
		reason = localizeReason(p.Reason)
	}
	deadline := formatVietnamTime(p.DeadlineAt)

	switch st {
	case "PENDING":
		if isExchange {
			buyerTitle = fmt.Sprintf("Đã gửi yêu cầu đổi hàng đơn hàng %s", code)
			buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn hàng %s đã gửi đến cửa hàng và đang chờ phản hồi.", code)
			buyerSubj = fmt.Sprintf("Đã gửi yêu cầu đổi hàng đơn hàng %s", code)

			sellerTitle = fmt.Sprintf("Yêu cầu đổi hàng mới cho đơn hàng %s", code)
			sellerBody = fmt.Sprintf("Khách hàng đã gửi yêu cầu đổi hàng cho đơn hàng %s. Vui lòng xem xét và phản hồi đúng hạn.", code)
			sellerSubj = fmt.Sprintf("Yêu cầu đổi hàng mới đơn hàng %s", code)
		} else {
			buyerTitle = fmt.Sprintf("Đã gửi yêu cầu trả hàng/hoàn tiền đơn hàng %s", code)
			buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn hàng %s đã gửi đến cửa hàng và đang chờ phản hồi.", code)
			buyerSubj = fmt.Sprintf("Đã gửi yêu cầu trả hàng/hoàn tiền đơn hàng %s", code)

			sellerTitle = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền mới cho đơn hàng %s", code)
			sellerBody = fmt.Sprintf("Khách hàng đã gửi yêu cầu trả hàng/hoàn tiền cho đơn hàng %s. Vui lòng xem xét và phản hồi đúng hạn.", code)
			sellerSubj = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền mới đơn hàng %s", code)
		}

	case "AWAITING_SHIPMENT":
		if isExchange {
			buyerTitle = fmt.Sprintf("Yêu cầu đổi hàng đơn hàng %s đã được chấp nhận", code)
			buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn hàng %s đã được chấp nhận. Vui lòng gửi hàng cần đổi về cửa hàng đúng hạn.", code)
			buyerSubj = fmt.Sprintf("Chấp nhận đổi hàng đơn %s", code)

			sellerTitle = fmt.Sprintf("Đơn %s đang chờ khách hàng gửi hàng đổi", code)
			sellerBody = fmt.Sprintf("Yêu cầu đổi hàng đơn %s đã chuyển sang trạng thái chờ khách hàng gửi hàng về kho.", code)
			sellerSubj = fmt.Sprintf("Chờ hàng đổi về đơn %s", code)
		} else {
			buyerTitle = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền đơn hàng %s đã được chấp nhận", code)
			buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn hàng %s đã được chấp nhận. Vui lòng gửi hàng trả về cửa hàng đúng hạn.", code)
			buyerSubj = fmt.Sprintf("Chấp nhận yêu cầu trả hàng/hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Đơn %s đang chờ khách hàng gửi hàng trả", code)
			sellerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền đơn %s đã chuyển sang trạng thái chờ khách hàng gửi hàng trả về kho.", code)
			sellerSubj = fmt.Sprintf("Chờ hàng trả về đơn %s", code)
		}

	case "IN_TRANSIT":
		if isExchange {
			buyerTitle = fmt.Sprintf("Hàng đổi đơn hàng %s đang chuyển về cửa hàng", code)
			buyerBody = fmt.Sprintf("Kiện hàng đổi của đơn hàng %s đang được vận chuyển về cửa hàng.", code)
			buyerSubj = fmt.Sprintf("Hàng đổi đơn %s đang vận chuyển", code)

			sellerTitle = fmt.Sprintf("Hàng đổi đơn %s đang trên đường về kho", code)
			sellerBody = fmt.Sprintf("Kiện hàng đổi của đơn %s đang trên đường về kho cửa hàng.", code)
			sellerSubj = fmt.Sprintf("Hàng đổi đơn %s đang về kho", code)
		} else {
			buyerTitle = fmt.Sprintf("Hàng trả đơn hàng %s đang chuyển về cửa hàng", code)
			buyerBody = fmt.Sprintf("Kiện hàng trả của đơn hàng %s đang được vận chuyển về cửa hàng.", code)
			buyerSubj = fmt.Sprintf("Hàng trả đơn %s đang vận chuyển", code)

			sellerTitle = fmt.Sprintf("Hàng trả đơn %s đang trên đường về kho", code)
			sellerBody = fmt.Sprintf("Kiện hàng trả của đơn %s đang trên đường về kho cửa hàng.", code)
			sellerSubj = fmt.Sprintf("Hàng trả đơn %s đang về kho", code)
		}

	case "RECEIVED":
		if isExchange {
			buyerTitle = fmt.Sprintf("Cửa hàng đã nhận hàng đổi đơn hàng %s", code)
			buyerBody = fmt.Sprintf("Cửa hàng đã nhận kiện hàng đổi của đơn hàng %s và đang kiểm tra để đổi hàng.", code)
			buyerSubj = fmt.Sprintf("Cửa hàng đã nhận hàng đổi đơn %s", code)

			sellerTitle = fmt.Sprintf("Hàng đổi đơn %s đã về kho", code)
			sellerBody = fmt.Sprintf("Kiện hàng đổi của đơn %s đã về kho cửa hàng. Vui lòng kiểm tra và xác nhận đổi hàng đúng hạn.", code)
			sellerSubj = fmt.Sprintf("Hàng đổi đơn %s đã về kho", code)
		} else {
			buyerTitle = fmt.Sprintf("Cửa hàng đã nhận hàng trả đơn hàng %s", code)
			buyerBody = fmt.Sprintf("Cửa hàng đã nhận kiện hàng trả của đơn hàng %s và đang kiểm tra để hoàn tiền.", code)
			buyerSubj = fmt.Sprintf("Cửa hàng đã nhận hàng trả đơn %s", code)

			sellerTitle = fmt.Sprintf("Hàng trả đơn %s đã về kho", code)
			sellerBody = fmt.Sprintf("Kiện hàng trả của đơn %s đã về kho cửa hàng. Vui lòng kiểm tra và xác nhận đúng hạn.", code)
			sellerSubj = fmt.Sprintf("Hàng trả đơn %s đã về kho", code)
		}

	case "REJECTED":
		if isExchange {
			buyerTitle = fmt.Sprintf("Cửa hàng từ chối yêu cầu đổi hàng đơn hàng %s", code)
			buyerBody = fmt.Sprintf("Cửa hàng đã từ chối yêu cầu đổi hàng cho đơn hàng %s. Bạn có thể gửi khiếu nại nếu chưa đồng ý.", code)
			buyerSubj = fmt.Sprintf("Từ chối đổi hàng đơn %s", code)

			sellerTitle = fmt.Sprintf("Đã từ chối yêu cầu đổi hàng đơn %s", code)
			sellerBody = fmt.Sprintf("Cửa hàng đã từ chối yêu cầu đổi hàng cho đơn %s.", code)
			sellerSubj = fmt.Sprintf("Cập nhật đổi hàng đơn %s", code)
		} else {
			buyerTitle = fmt.Sprintf("Cửa hàng từ chối yêu cầu trả hàng/hoàn tiền đơn hàng %s", code)
			buyerBody = fmt.Sprintf("Cửa hàng đã từ chối yêu cầu trả hàng/hoàn tiền cho đơn hàng %s. Bạn có thể gửi khiếu nại nếu chưa đồng ý.", code)
			buyerSubj = fmt.Sprintf("Từ chối yêu cầu trả hàng/hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Đã từ chối yêu cầu trả hàng/hoàn tiền đơn %s", code)
			sellerBody = fmt.Sprintf("Cửa hàng đã từ chối yêu cầu trả hàng/hoàn tiền cho đơn %s.", code)
			sellerSubj = fmt.Sprintf("Cập nhật yêu cầu trả hàng/hoàn tiền đơn %s", code)
		}

	case "ESCALATED":
		if isRefundRejected {
			if isExchange {
				buyerTitle = fmt.Sprintf("Khoản hoàn tiền đổi hàng đơn %s cần được xem xét lại", code)
				buyerBody = fmt.Sprintf("Khoản hoàn tiền cho yêu cầu đổi hàng đơn hàng %s chưa thể xử lý tự động và cần kiểm tra thêm. Đội ngũ NexusMart sẽ xem xét và liên hệ với bạn sớm nhất.", code)
				buyerSubj = fmt.Sprintf("Khoản hoàn tiền đổi hàng đơn %s cần được xem xét lại", code)

				sellerTitle = fmt.Sprintf("Khoản hoàn tiền đổi hàng đơn %s cần xem xét lại", code)
				sellerBody = fmt.Sprintf("Khoản hoàn tiền cho yêu cầu đổi hàng đơn hàng %s chưa thể xử lý tự động và cần kiểm tra thêm. Đội ngũ NexusMart sẽ xem xét và thông báo khi có kết quả.", code)
				sellerSubj = fmt.Sprintf("Khoản hoàn tiền đổi hàng đơn %s cần xem xét lại", code)
			} else {
				buyerTitle = fmt.Sprintf("Khoản hoàn tiền đơn %s cần được xem xét lại", code)
				buyerBody = fmt.Sprintf("Khoản hoàn tiền cho đơn hàng %s chưa thể xử lý tự động và cần kiểm tra thêm. Đội ngũ NexusMart sẽ xem xét và liên hệ với bạn sớm nhất.", code)
				buyerSubj = fmt.Sprintf("Khoản hoàn tiền đơn %s cần được xem xét lại", code)

				sellerTitle = fmt.Sprintf("Khoản hoàn tiền đơn %s cần xem xét lại", code)
				sellerBody = fmt.Sprintf("Khoản hoàn tiền cho đơn hàng %s chưa thể xử lý tự động và cần kiểm tra thêm. Đội ngũ NexusMart sẽ xem xét và thông báo khi có kết quả.", code)
				sellerSubj = fmt.Sprintf("Khoản hoàn tiền đơn %s cần xem xét lại", code)
			}
		} else if isExchange {
			buyerTitle = fmt.Sprintf("Yêu cầu đổi hàng đơn %s đang được khiếu nại", code)
			buyerBody = fmt.Sprintf("Khiếu nại đổi hàng cho đơn %s đã được chuyển tới quản trị viên NexusMart xem xét phân xử.", code)
			buyerSubj = fmt.Sprintf("Khiếu nại đổi hàng đơn %s", code)

			sellerTitle = fmt.Sprintf("Đơn %s có khiếu nại đổi hàng", code)
			sellerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã chuyển sang trạng thái khiếu nại để quản trị viên NexusMart phân xử.", code)
			sellerSubj = fmt.Sprintf("Khiếu nại đổi hàng đơn %s", code)
		} else {
			buyerTitle = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền đơn %s đang được khiếu nại", code)
			buyerBody = fmt.Sprintf("Khiếu nại yêu cầu trả hàng/hoàn tiền cho đơn %s đã được chuyển tới quản trị viên NexusMart xem xét phân xử.", code)
			buyerSubj = fmt.Sprintf("Khiếu nại yêu cầu trả hàng/hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Đơn %s có khiếu nại trả hàng/hoàn tiền", code)
			sellerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn %s đã chuyển sang trạng thái khiếu nại để quản trị viên NexusMart phân xử.", code)
			sellerSubj = fmt.Sprintf("Khiếu nại yêu cầu trả hàng/hoàn tiền đơn %s", code)
		}

	case "EVIDENCE_REQUESTED":
		if isExchange {
			buyerTitle = fmt.Sprintf("Yêu cầu bổ sung bằng chứng đổi hàng đơn %s", code)
			buyerBody = fmt.Sprintf("Quản trị viên yêu cầu bạn bổ sung bằng chứng cho khiếu nại đổi hàng đơn %s.", code)
			buyerSubj = fmt.Sprintf("Yêu cầu bổ sung bằng chứng đổi hàng đơn %s", code)

			sellerTitle = fmt.Sprintf("Khiếu nại đổi hàng đơn %s đang chờ bổ sung bằng chứng", code)
			sellerBody = fmt.Sprintf("Quản trị viên đã yêu cầu khách hàng bổ sung bằng chứng cho khiếu nại đổi hàng đơn %s.", code)
			sellerSubj = fmt.Sprintf("Cập nhật khiếu nại đổi hàng đơn %s", code)
		} else {
			buyerTitle = fmt.Sprintf("Yêu cầu bổ sung bằng chứng đơn %s", code)
			buyerBody = fmt.Sprintf("Quản trị viên yêu cầu bạn bổ sung bằng chứng cho khiếu nại trả hàng/hoàn tiền đơn %s.", code)
			buyerSubj = fmt.Sprintf("Yêu cầu bổ sung bằng chứng đơn %s", code)

			sellerTitle = fmt.Sprintf("Khiếu nại đơn %s đang chờ bổ sung bằng chứng", code)
			sellerBody = fmt.Sprintf("Quản trị viên đã yêu cầu khách hàng bổ sung bằng chứng cho khiếu nại trả hàng/hoàn tiền đơn %s.", code)
			sellerSubj = fmt.Sprintf("Cập nhật khiếu nại đơn %s", code)
		}

	case "EXCHANGED":
		buyerTitle = fmt.Sprintf("Yêu cầu đổi hàng đơn %s đã được duyệt", code)
		buyerBody = fmt.Sprintf("Yêu cầu đổi hàng đơn %s đã được duyệt, đơn thay thế đã được tạo.", code)
		buyerSubj = fmt.Sprintf("Đã duyệt đổi hàng đơn %s", code)

		sellerTitle = fmt.Sprintf("Đã duyệt yêu cầu đổi hàng đơn %s", code)
		sellerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã được duyệt, đơn thay thế đã được tạo.", code)
		sellerSubj = fmt.Sprintf("Đã duyệt đổi hàng đơn %s", code)

	case "REFUNDING":
		if isExchange {
			switch approvalStatus {
			case "PENDING_APPROVAL":
				buyerTitle = fmt.Sprintf("Đơn %s đang chờ phê duyệt hoàn tiền đổi hàng", code)
				buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn hàng %s đã được chuyển sang hoàn tiền. Khoản hoàn đang chờ phê duyệt.", code)
				buyerSubj = fmt.Sprintf("Chờ phê duyệt hoàn tiền đổi hàng đơn %s", code)

				sellerTitle = fmt.Sprintf("Đơn %s đang chờ phê duyệt hoàn tiền đổi hàng", code)
				sellerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn hàng %s đã được chuyển sang hoàn tiền. Khoản hoàn cho khách hàng đang chờ phê duyệt.", code)
				sellerSubj = fmt.Sprintf("Chờ phê duyệt hoàn tiền đổi hàng đơn %s", code)
			case "APPROVED":
				buyerTitle = fmt.Sprintf("Đơn %s đang được hoàn tiền đổi hàng", code)
				buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã được chuyển sang hoàn tiền. Hệ thống đang tiến hành hoàn tiền cho bạn.", code)
				buyerSubj = fmt.Sprintf("Đang hoàn tiền đổi hàng đơn %s", code)

				sellerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền đổi hàng", code)
				sellerBody = fmt.Sprintf("Khoản hoàn tiền cho yêu cầu đổi hàng đơn %s đang được xử lý cho khách hàng.", code)
				sellerSubj = fmt.Sprintf("Đang hoàn tiền đổi hàng đơn %s", code)
			default:
				buyerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền đổi hàng", code)
				buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã được chuyển sang hoàn tiền. Khoản hoàn đang được xử lý.", code)
				buyerSubj = fmt.Sprintf("Đang xử lý hoàn tiền đổi hàng đơn %s", code)

				sellerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền đổi hàng", code)
				sellerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã được chuyển sang hoàn tiền. Khoản hoàn đang được xử lý cho khách hàng.", code)
				sellerSubj = fmt.Sprintf("Đang xử lý hoàn tiền đổi hàng đơn %s", code)
			}
			break
		}
		if p.RefundOnly {
			switch approvalStatus {
			case "PENDING_APPROVAL":
				buyerTitle = fmt.Sprintf("Đơn %s đang chờ phê duyệt hoàn tiền", code)
				buyerBody = fmt.Sprintf("Yêu cầu hoàn tiền không cần trả hàng cho đơn hàng %s đã được chấp nhận. Khoản hoàn đang chờ phê duyệt.", code)
				buyerSubj = fmt.Sprintf("Chờ phê duyệt hoàn tiền đơn %s", code)

				sellerTitle = fmt.Sprintf("Đơn %s đang chờ phê duyệt hoàn tiền", code)
				sellerBody = fmt.Sprintf("Yêu cầu hoàn tiền không cần trả hàng cho đơn hàng %s đã được chấp nhận. Khoản hoàn cho khách hàng đang chờ phê duyệt.", code)
				sellerSubj = fmt.Sprintf("Chờ phê duyệt hoàn tiền đơn %s", code)
			case "APPROVED":
				buyerTitle = fmt.Sprintf("Đơn %s đang được hoàn tiền", code)
				buyerBody = fmt.Sprintf("Yêu cầu hoàn tiền không cần trả hàng cho đơn %s đã được chấp nhận. Hệ thống đang tiến hành hoàn tiền cho bạn.", code)
				buyerSubj = fmt.Sprintf("Đang hoàn tiền đơn %s", code)

				sellerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền", code)
				sellerBody = fmt.Sprintf("Khoản hoàn tiền không cần trả hàng cho đơn %s đang được xử lý cho khách hàng.", code)
				sellerSubj = fmt.Sprintf("Đang hoàn tiền đơn %s", code)
			default:
				buyerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền", code)
				buyerBody = fmt.Sprintf("Yêu cầu hoàn tiền không cần trả hàng cho đơn %s đã được chấp nhận. Khoản hoàn đang được xử lý.", code)
				buyerSubj = fmt.Sprintf("Đang xử lý hoàn tiền đơn %s", code)

				sellerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền", code)
				sellerBody = fmt.Sprintf("Yêu cầu hoàn tiền không cần trả hàng cho đơn %s đã được chấp nhận. Khoản hoàn đang được xử lý cho khách hàng.", code)
				sellerSubj = fmt.Sprintf("Đang xử lý hoàn tiền đơn %s", code)
			}
			break
		}
		switch approvalStatus {
		case "PENDING_APPROVAL":
			buyerTitle = fmt.Sprintf("Đơn %s đang chờ phê duyệt hoàn tiền", code)
			buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn hàng %s đã được chấp nhận. Khoản hoàn đang chờ phê duyệt.", code)
			buyerSubj = fmt.Sprintf("Chờ phê duyệt hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Đơn %s đang chờ phê duyệt hoàn tiền", code)
			sellerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn hàng %s đã được chấp nhận. Khoản hoàn cho khách hàng đang chờ phê duyệt.", code)
			sellerSubj = fmt.Sprintf("Chờ phê duyệt hoàn tiền đơn %s", code)
		case "APPROVED":
			buyerTitle = fmt.Sprintf("Đơn %s đang được hoàn tiền", code)
			buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn %s đã được chấp nhận. Hệ thống đang tiến hành hoàn tiền cho bạn.", code)
			buyerSubj = fmt.Sprintf("Đang hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền", code)
			sellerBody = fmt.Sprintf("Khoản hoàn tiền cho đơn %s đang được xử lý cho khách hàng.", code)
			sellerSubj = fmt.Sprintf("Đang hoàn tiền đơn %s", code)
		default:
			buyerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền", code)
			buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn %s đã được chấp nhận. Khoản hoàn đang được xử lý.", code)
			buyerSubj = fmt.Sprintf("Đang xử lý hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Đơn %s đang xử lý hoàn tiền", code)
			sellerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn %s đã được chấp nhận. Khoản hoàn đang được xử lý cho khách hàng.", code)
			sellerSubj = fmt.Sprintf("Đang xử lý hoàn tiền đơn %s", code)
		}

	case "REFUNDED":
		buyerRefundDetail, sellerRefundDetail := formatReturnRefundDetails(p)
		amtSuffix := ""
		if amt, hasAmt := returnRefundAmount(p); hasAmt && amt > 0 {
			amtSuffix = fmt.Sprintf(" (%s)", FormatVND(amt))
		}
		if isExchange {
			buyerTitle = fmt.Sprintf("Đơn hàng %s đã hoàn tất hoàn tiền đổi hàng", code)
			buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã hoàn tất hoàn tiền.%s", code, buyerRefundDetail)
			buyerSubj = fmt.Sprintf("Hoàn tất hoàn tiền đổi hàng đơn %s%s", code, amtSuffix)

			sellerTitle = fmt.Sprintf("Đơn hàng %s đã hoàn tất hoàn tiền đổi hàng", code)
			sellerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn hàng %s đã hoàn tất hoàn tiền.%s", code, sellerRefundDetail)
			sellerSubj = fmt.Sprintf("Hoàn tất hoàn tiền đổi hàng đơn %s", code)
			break
		}
		if p.RefundOnly {
			buyerTitle = fmt.Sprintf("Đơn hàng %s đã hoàn tiền", code)
			buyerBody = fmt.Sprintf("Yêu cầu hoàn tiền không cần trả hàng cho đơn %s đã hoàn tất.%s", code, buyerRefundDetail)
			buyerSubj = fmt.Sprintf("Hoàn tiền đơn %s%s", code, amtSuffix)

			sellerTitle = fmt.Sprintf("Đơn hàng %s đã hoàn tiền", code)
			sellerBody = fmt.Sprintf("Yêu cầu hoàn tiền không cần trả hàng cho đơn hàng %s đã hoàn tất.%s", code, sellerRefundDetail)
			sellerSubj = fmt.Sprintf("Hoàn tiền đơn %s", code)
			break
		}
		buyerTitle = fmt.Sprintf("Đơn hàng %s đã hoàn tất trả hàng/hoàn tiền", code)
		buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn %s đã hoàn tất.%s", code, buyerRefundDetail)
		buyerSubj = fmt.Sprintf("Hoàn tất trả hàng/hoàn tiền đơn %s%s", code, amtSuffix)

		sellerTitle = fmt.Sprintf("Đơn hàng %s đã hoàn tất trả hàng/hoàn tiền", code)
		sellerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn hàng %s đã hoàn tất.%s", code, sellerRefundDetail)
		sellerSubj = fmt.Sprintf("Hoàn tất trả hàng/hoàn tiền đơn %s", code)

	case "CLOSED":
		if isExchange {
			buyerTitle = fmt.Sprintf("Yêu cầu đổi hàng đơn %s đã đóng", code)
			buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã đóng và đơn hàng chuyển sang trạng thái hoàn tất.", code)
			buyerSubj = fmt.Sprintf("Đóng yêu cầu đổi hàng đơn %s", code)

			sellerTitle = fmt.Sprintf("Yêu cầu đổi hàng đơn %s đã đóng", code)
			sellerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn %s đã đóng và đơn hàng đã hoàn tất.", code)
			sellerSubj = fmt.Sprintf("Đóng yêu cầu đổi hàng đơn %s", code)
		} else {
			buyerTitle = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền đơn %s đã đóng", code)
			buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn %s đã đóng và đơn hàng chuyển sang trạng thái hoàn tất.", code)
			buyerSubj = fmt.Sprintf("Đóng yêu cầu trả hàng/hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền đơn %s đã đóng", code)
			sellerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn %s đã đóng và đơn hàng đã hoàn tất.", code)
			sellerSubj = fmt.Sprintf("Đóng yêu cầu trả hàng/hoàn tiền đơn %s", code)
		}

	default:
		if isExchange {
			buyerTitle = fmt.Sprintf("Cập nhật yêu cầu đổi hàng đơn %s", code)
			buyerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn hàng %s có cập nhật mới.", code)
			buyerSubj = fmt.Sprintf("Cập nhật đổi hàng đơn %s", code)

			sellerTitle = fmt.Sprintf("Cập nhật yêu cầu đổi hàng đơn %s", code)
			sellerBody = fmt.Sprintf("Yêu cầu đổi hàng cho đơn hàng %s có cập nhật mới.", code)
			sellerSubj = fmt.Sprintf("Cập nhật đổi hàng đơn %s", code)
		} else {
			buyerTitle = fmt.Sprintf("Cập nhật yêu cầu trả hàng/hoàn tiền đơn %s", code)
			buyerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn hàng %s có cập nhật mới.", code)
			buyerSubj = fmt.Sprintf("Cập nhật yêu cầu trả hàng/hoàn tiền đơn %s", code)

			sellerTitle = fmt.Sprintf("Cập nhật yêu cầu trả hàng/hoàn tiền đơn %s", code)
			sellerBody = fmt.Sprintf("Yêu cầu trả hàng/hoàn tiền cho đơn hàng %s có cập nhật mới.", code)
			sellerSubj = fmt.Sprintf("Cập nhật yêu cầu trả hàng/hoàn tiền đơn %s", code)
		}
	}

	var details string
	if tracking != "" {
		if isExchange {
			details += fmt.Sprintf(" Mã vận đơn đổi hàng: %s.", tracking)
		} else {
			details += fmt.Sprintf(" Mã vận đơn trả hàng: %s.", tracking)
		}
	}
	if reason != "" && !(st == "ESCALATED" && isRefundRejected) {
		details += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
	}
	if deadline != "" && (st == "PENDING" || st == "AWAITING_SHIPMENT" || st == "RECEIVED" || st == "REJECTED" || st == "EVIDENCE_REQUESTED") {
		details += fmt.Sprintf(" Hạn xử lý: %s.", deadline)
	}
	buyerBody += details
	sellerBody += details
	return buyerTitle, buyerBody, buyerSubj, sellerTitle, sellerBody, sellerSubj
}

func returnRefundAmount(p returnUpdatedPayload) (amt int64, known bool) {
	if p.RefundAmountVND != nil {
		v := *p.RefundAmountVND
		if v < 0 {
			v = 0
		}
		return v, true
	}
	if p.AmountVND > 0 {
		return p.AmountVND, true
	}
	return 0, false
}

func formatReturnRefundDetails(p returnUpdatedPayload) (buyerDetail, sellerDetail string) {
	amt, hasAmt := returnRefundAmount(p)
	rawMethod := strings.ToUpper(strings.TrimSpace(firstNonEmpty(p.RefundMethod, p.PaymentMethod)))
	methodDest := refundMethodDestination(rawMethod)
	switch {
	case hasAmt && amt == 0:
		buyerDetail = " Số tiền hoàn: 0₫. Sau khi khấu trừ phí vận chuyển và các khoản đã hoàn trước đó, không phát sinh chuyển tiền thêm cho bạn."
		sellerDetail = " Số tiền hoàn: 0₫."
	case hasAmt && amt > 0 && rawMethod == "ZALOPAY":
		buyerDetail = fmt.Sprintf(" Đã hoàn tiền %s về Ví ZaloPay của bạn.", FormatVND(amt))
		sellerDetail = fmt.Sprintf(" Số tiền hoàn: %s.", FormatVND(amt))
	case hasAmt && amt > 0 && rawMethod == "BANK_TRANSFER":
		buyerDetail = fmt.Sprintf(" Đã hoàn tiền %s về tài khoản ngân hàng của bạn.", FormatVND(amt))
		sellerDetail = fmt.Sprintf(" Số tiền hoàn: %s.", FormatVND(amt))
	case hasAmt && amt > 0 && methodDest != "":
		buyerDetail = fmt.Sprintf(" Đã hoàn tiền %s về %s.", FormatVND(amt), methodDest)
		sellerDetail = fmt.Sprintf(" Số tiền hoàn: %s.", FormatVND(amt))
	case hasAmt && amt > 0:
		buyerDetail = fmt.Sprintf(" Đã hoàn tiền %s cho bạn. Vui lòng kiểm tra tài khoản nhận hoàn tiền.", FormatVND(amt))
		sellerDetail = fmt.Sprintf(" Số tiền hoàn: %s.", FormatVND(amt))
	case rawMethod == "ZALOPAY":
		buyerDetail = " Khoản hoàn được chuyển về Ví ZaloPay của bạn."
	case rawMethod == "BANK_TRANSFER":
		buyerDetail = " Khoản hoàn được chuyển về tài khoản ngân hàng của bạn."
	case methodDest != "":
		buyerDetail = fmt.Sprintf(" Khoản hoàn được chuyển về %s.", methodDest)
	default:
		buyerDetail = " Vui lòng kiểm tra thông tin tài khoản nhận hoàn tiền của bạn."
	}
	return buyerDetail, sellerDetail
}

type shipmentUpdatedPayload struct {
	ShipmentID       string `json:"shipment_id"`
	OrderID          string `json:"order_id"`
	OrderCode        string `json:"order_code"`
	ShopID           string `json:"shop_id"`
	StorefrontShopID string `json:"storefront_shop_id"`
	BuyerID          string `json:"buyer_id"`
	CarrierCode      string `json:"carrier_code"`
	TrackingCode     string `json:"tracking_code"`
	Status           string `json:"status"`
	RawStatus        string `json:"raw_status"`
	Description      string `json:"description"`
	Direction        string `json:"direction"`
	ReturnRequestID  string `json:"return_request_id"`
	RedeliveryCount  int32  `json:"redelivery_count"`
	FailedAttempts   int32  `json:"failed_attempts"`
	ExceptionKind    string `json:"exception_kind"` // "LOST" or "DAMAGED" with status "failed"
}

func parcelExceptionLabel(kind string) string {
	switch strings.ToUpper(strings.TrimSpace(kind)) {
	case "LOST":
		return "Kiện hàng bị thất lạc"
	case "DAMAGED":
		return "Kiện hàng bị hư hỏng"
	default:
		return ""
	}
}

func buildShipmentUpdatedPlan(raw json.RawMessage, now time.Time) (*eventPlan, error) {
	var p shipmentUpdatedPayload
	if err := json.Unmarshal(raw, &p); err != nil || strings.TrimSpace(p.OrderID) == "" {
		return nil, fmt.Errorf("%w: invalid shipment.updated payload", ErrMalformedPayload)
	}
	p.OrderID = strings.TrimSpace(p.OrderID)
	p.OrderCode = strings.TrimSpace(p.OrderCode)
	p.BuyerID = strings.TrimSpace(p.BuyerID)
	p.ShopID = strings.TrimSpace(p.ShopID)
	p.StorefrontShopID = strings.TrimSpace(p.StorefrontShopID)
	p.CarrierCode = strings.TrimSpace(p.CarrierCode)
	p.TrackingCode = strings.TrimSpace(p.TrackingCode)

	dir := strings.ToUpper(strings.TrimSpace(p.Direction))
	if dir == "" {
		dir = "FORWARD"
	}
	st := strings.ToLower(strings.TrimSpace(p.Status))

	// qa-order4-13 + review-run12 #5: FORWARD milestones that already emit a dedicated order.* buyer
	// notification (order.shipped for initial delivering, order.delivered for delivered, order.returned
	// for returned) must not send a duplicate buyer notification/email from shipment.updated. Redelivery
	// (delivering with redelivery_count > 0 or carrier auto-redelivery after a prior failure with
	// failed_attempts > 0) stays notified because order is already SHIPPING and does not re-emit
	// order.shipped. Shipping-only milestones (created, picking, failed, returning), seller
	// alerts (failed, returning, returned), and all RETURN shipments are preserved.
	// Only the seller can act when the carrier cancelled the waybill, left without the parcel or could not hand a
	// returned one back. (Cancelling an order cancels its waybill without this event.)
	sellerOnly := dir == "FORWARD" && (st == "cancelled" || p.RawStatus == "pickup_failed" || p.RawStatus == "return_fail")
	skipBuyer := sellerOnly || (dir == "FORWARD" && (st == "delivered" || st == "returned" || (st == "delivering" && p.RedeliveryCount <= 0 && p.FailedAttempts <= 0)))
	needsSeller := sellerOnly || st == "failed" || st == "returning" || st == "returned"
	if skipBuyer && !needsSeller {
		return &eventPlan{}, nil
	}

	buildDeliveries := func(orderCode string) []recipientDelivery {
		orderRef := orderLabel(orderCode, p.OrderID)
		if dir == "RETURN" {
			statusLabel := returnShipmentStatusLabel(st)
			descSuffix := formatShipmentDescSuffix(st, statusLabel, p.Description)
			return buildReturnShipmentDeliveries(p, st, orderRef, statusLabel, descSuffix, needsSeller, now)
		}
		statusLabel := shipmentStatusLabel(st)
		if label := parcelExceptionLabel(p.ExceptionKind); label != "" && st == "failed" {
			statusLabel = label
		}
		descSuffix := formatShipmentDescSuffix(st, statusLabel, p.Description)
		return buildForwardShipmentDeliveries(p, st, orderRef, statusLabel, descSuffix, skipBuyer, needsSeller, now)
	}

	plan := &eventPlan{
		lookupOrderID: p.OrderID,
		deliveries:    buildDeliveries(p.OrderCode),
	}
	plan.applyParticipant = func(part store.OrderParticipant, found bool) {
		if !found {
			return
		}
		if p.BuyerID == "" {
			p.BuyerID = part.BuyerID
		}
		if p.ShopID == "" {
			p.ShopID = part.ShopID
		}
		if p.StorefrontShopID == "" {
			p.StorefrontShopID = part.StorefrontShopID
		}
		if friendlyOrderCode(p.OrderCode) == "" && friendlyOrderCode(part.OrderCode) != "" {
			p.OrderCode = part.OrderCode
		}
		plan.deliveries = buildDeliveries(p.OrderCode)
	}
	return plan, nil
}

func formatShipmentParcelClause(trackingCode, carrierCode string) string {
	tracking := strings.TrimSpace(trackingCode)
	carrier := strings.TrimSpace(carrierCode)
	switch {
	case tracking != "" && carrier != "":
		return fmt.Sprintf(" (vận đơn %s, %s)", tracking, carrierLabel(carrier))
	case tracking != "":
		return fmt.Sprintf(" (vận đơn %s)", tracking)
	case carrier != "":
		return fmt.Sprintf(" (%s)", carrierLabel(carrier))
	default:
		return ""
	}
}

func formatReturnShipmentParcelPrefix(trackingCode, carrierCode string) string {
	tracking := strings.TrimSpace(trackingCode)
	carrier := strings.TrimSpace(carrierCode)
	switch {
	case tracking != "" && carrier != "":
		return fmt.Sprintf("Vận đơn trả hàng %s (%s)", tracking, carrierLabel(carrier))
	case tracking != "":
		return fmt.Sprintf("Vận đơn trả hàng %s", tracking)
	case carrier != "":
		return fmt.Sprintf("Vận đơn trả hàng (%s)", carrierLabel(carrier))
	default:
		return "Vận đơn trả hàng"
	}
}

func formatShipmentDescSuffix(st, statusLabel, desc string) string {
	trimmed := strings.TrimSpace(desc)
	if isRedundantShipmentDescription(st, statusLabel, trimmed) {
		return ""
	}
	return " " + trimmed
}

func normalizeShipmentDescKey(s string) string {
	s = strings.TrimSpace(s)
	s = strings.TrimRight(s, ".!?:; ")
	return strings.Join(strings.Fields(strings.ToLower(s)), " ")
}

func isRedundantShipmentDescription(st, statusLabel, desc string) bool {
	norm := normalizeShipmentDescKey(desc)
	if norm == "" {
		return true
	}
	if norm == normalizeShipmentDescKey(statusLabel) {
		return true
	}
	if norm == strings.ToLower(strings.TrimSpace(st)) {
		return true
	}
	if fwdLabel, ok := knownShipmentStatusLabel(st); ok && norm == normalizeShipmentDescKey(fwdLabel) {
		return true
	}
	if retLabel, ok := knownReturnShipmentStatusLabel(st); ok && norm == normalizeShipmentDescKey(retLabel) {
		return true
	}
	if norm == "cập nhật trạng thái vận đơn" || norm == "đang cập nhật" {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(st)) {
	case "created":
		switch norm {
		case "tạo vận đơn thành công", "vận đơn đã được tạo", "đã tạo đơn vận chuyển":
			return true
		}
	case "picking":
		switch norm {
		case "chờ lấy hàng", "đơn vị vận chuyển đang lấy hàng", "đang đến lấy hàng":
			return true
		}
	case "delivering":
		switch norm {
		case "đang giao", "đang giao hàng", "đơn vị vận chuyển đang giao hàng", "đang trên đường giao hàng", "đang giao lại":
			return true
		}
	case "delivered":
		switch norm {
		case "giao hàng thành công", "đã giao hàng", "đã giao thành công", "đã giao hàng thành công":
			return true
		}
	case "failed":
		switch norm {
		case "giao hàng thất bại", "giao hàng không thành công", "giao không thành công", "phát không thành công":
			return true
		}
	case "returning":
		switch norm {
		case "đang chuyển hoàn", "đang hoàn về kho", "đang hoàn về người gửi", "đang hoàn trả":
			return true
		}
	case "returned":
		switch norm {
		case "đã hoàn hàng", "đã chuyển hoàn", "hoàn hàng thành công", "đã trả hàng về kho", "đã hoàn về người gửi":
			return true
		}
	case "cancelled", "canceled":
		switch norm {
		case "đã hủy", "đã huỷ", "đã huỷ vận đơn", "vận đơn đã hủy", "vận đơn đã huỷ", "canceled", "cancelled":
			return true
		}
	}
	return false
}

func buildForwardShipmentDeliveries(
	p shipmentUpdatedPayload,
	st, orderRef, statusLabel, descSuffix string,
	skipBuyer, needsSeller bool,
	now time.Time,
) []recipientDelivery {
	parcelClause := formatShipmentParcelClause(p.TrackingCode, p.CarrierCode)
	var deliveries []recipientDelivery

	if !skipBuyer {
		var buyerTitle, buyerBody string
		var buyerEmail *mailer.Message
		switch st {
		case "failed":
			buyerTitle = fmt.Sprintf("Đơn hàng %s: %s", orderRef, statusLabel)
			next := "Bạn có thể yêu cầu giao lại trong chi tiết đơn hàng."
			if strings.EqualFold(p.CarrierCode, "ghn") && p.RawStatus == "delivery_fail" {
				next = "Đơn vị vận chuyển sẽ giao lại trong lần tới." // GHN refuses requests until it has given up
			}
			buyerBody = fmt.Sprintf("Đơn hàng %s%s giao hàng không thành công. %s%s", orderRef, parcelClause, next, descSuffix)
			buyerEmail = &mailer.Message{
				Subject: fmt.Sprintf("Giao hàng thất bại đơn hàng %s", orderRef),
				Body:    buyerBody + "\n",
			}
			// A lost or damaged parcel cannot be redelivered, so do not offer it.
			if exception := parcelExceptionLabel(p.ExceptionKind); exception != "" {
				buyerBody = fmt.Sprintf("Đơn hàng %s%s: %s. Vui lòng liên hệ cửa hàng để được hỗ trợ.%s", orderRef, parcelClause, exception, descSuffix)
				buyerEmail.Subject = buyerTitle
				buyerEmail.Body = buyerBody + "\n"
			}
		case "delivering":
			buyerTitle = fmt.Sprintf("Đơn hàng %s đang được giao lại", orderRef)
			if p.RedeliveryCount > 0 {
				buyerBody = fmt.Sprintf("Đơn hàng %s%s đang được giao lại (lần %d).%s", orderRef, parcelClause, p.RedeliveryCount, descSuffix)
			} else {
				buyerBody = fmt.Sprintf("Đơn hàng %s%s đang được giao lại.%s", orderRef, parcelClause, descSuffix)
			}
			buyerEmail = &mailer.Message{
				Subject: fmt.Sprintf("Đơn hàng %s đang được giao lại", orderRef),
				Body:    buyerBody + "\n",
			}
		default:
			buyerTitle = fmt.Sprintf("Đơn hàng %s: %s", orderRef, statusLabel)
			buyerBody = fmt.Sprintf("Đơn hàng %s%s cập nhật trạng thái: %s.%s", orderRef, parcelClause, statusLabel, descSuffix)
		}

		deliveries = append(deliveries, recipientDelivery{
			role:               "buyer",
			userID:             p.BuyerID,
			shopID:             p.ShopID,
			requireUser:        true,
			category:           store.CategoryOrder,
			useShopSenderName:  buyerEmail != nil,
			resolveOrderSite:   true,
			siteOrderID:        p.OrderID,
			siteStorefrontShop: p.StorefrontShopID,
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     buyerTitle,
				Body:      buyerBody,
				CreatedAt: now,
			},
			email: buyerEmail,
		})
	}

	if needsSeller {
		var sellerTitle, sellerBody, sellerSubj string
		switch st {
		case "failed":
			sellerTitle = fmt.Sprintf("Giao hàng thất bại cho đơn %s", orderRef)
			sellerBody = fmt.Sprintf("Đơn hàng %s%s giao hàng không thành công.%s", orderRef, parcelClause, descSuffix)
			sellerSubj = fmt.Sprintf("Giao hàng thất bại đơn %s", orderRef)
			if exception := parcelExceptionLabel(p.ExceptionKind); exception != "" {
				sellerTitle = fmt.Sprintf("Đơn hàng %s: %s", orderRef, exception)
				sellerBody = fmt.Sprintf("Đơn hàng %s%s: %s. Vui lòng liên hệ đơn vị vận chuyển và khách hàng để xử lý.%s", orderRef, parcelClause, exception, descSuffix)
				sellerSubj = sellerTitle
			}
		case "returning":
			sellerTitle = fmt.Sprintf("Đơn hàng %s đang hoàn về kho", orderRef)
			sellerBody = fmt.Sprintf("Đơn hàng %s%s đang trên đường hoàn về kho cửa hàng.%s", orderRef, parcelClause, descSuffix)
			sellerSubj = fmt.Sprintf("Hàng đang hoàn về kho (%s)", orderRef)
		case "returned":
			sellerTitle = fmt.Sprintf("Hàng hoàn đơn %s đã về kho", orderRef)
			sellerBody = fmt.Sprintf("Đơn hàng %s%s đã hoàn về kho cửa hàng.%s", orderRef, parcelClause, descSuffix)
			sellerSubj = fmt.Sprintf("Hàng hoàn đã về kho (%s)", orderRef)
		case "cancelled":
			sellerTitle = fmt.Sprintf("Vận đơn của đơn %s đã bị hủy", orderRef)
			sellerBody = fmt.Sprintf("Vận đơn của đơn hàng %s%s đã bị hủy. Nếu chưa bàn giao hàng, vui lòng tạo vận đơn mới trong chi tiết đơn hàng.%s", orderRef, parcelClause, descSuffix)
			sellerSubj = sellerTitle
		case "picking":
			sellerTitle = fmt.Sprintf("Chưa lấy được hàng của đơn %s", orderRef)
			sellerBody = fmt.Sprintf("Đơn vị vận chuyển chưa lấy được hàng của đơn hàng %s%s. Vui lòng chuẩn bị sẵn kiện hàng cho lần lấy tiếp theo.%s", orderRef, parcelClause, descSuffix)
			sellerSubj = sellerTitle
		}
		deliveries = append(deliveries, recipientDelivery{
			role:                 "seller",
			shopID:               p.ShopID,
			requireUser:          true,
			category:             store.CategoryOrder,
			sellerEmailPath:      sellerOrderLink(p.OrderID),
			sellerEmailLinkLabel: "Xem chi tiết đơn hàng",
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     sellerTitle,
				Body:      sellerBody,
				Link:      sellerOrderLink(p.OrderID),
				CreatedAt: now,
			},
			email: &mailer.Message{
				Subject: sellerSubj,
				Body:    sellerBody + "\n",
			},
		})
	}
	return deliveries
}

func buildReturnShipmentDeliveries(
	p shipmentUpdatedPayload,
	st, orderRef, statusLabel, descSuffix string,
	needsSeller bool,
	now time.Time,
) []recipientDelivery {
	returnParcel := formatReturnShipmentParcelPrefix(p.TrackingCode, p.CarrierCode)
	body := fmt.Sprintf("%s của đơn hàng %s cập nhật trạng thái: %s.%s", returnParcel, orderRef, statusLabel, descSuffix)

	var buyerEmail *mailer.Message
	if st == "failed" {
		buyerEmail = &mailer.Message{
			Subject: fmt.Sprintf("Vận đơn trả hàng đơn %s gặp sự cố", orderRef),
			Body:    body + "\n",
		}
	}

	deliveries := []recipientDelivery{{
		role:               "buyer",
		userID:             p.BuyerID,
		shopID:             p.ShopID,
		requireUser:        true,
		category:           store.CategoryOrder,
		useShopSenderName:  buyerEmail != nil,
		resolveOrderSite:   true,
		siteOrderID:        p.OrderID,
		siteStorefrontShop: p.StorefrontShopID,
		inApp: &store.Notification{
			Category:  store.CategoryOrder,
			Title:     fmt.Sprintf("Vận đơn trả hàng đơn %s: %s", orderRef, statusLabel),
			Body:      body,
			CreatedAt: now,
		},
		email: buyerEmail,
	}}

	if needsSeller {
		sellerTitle := fmt.Sprintf("Cập nhật vận đơn trả hàng đơn %s: %s", orderRef, statusLabel)
		deliveries = append(deliveries, recipientDelivery{
			role:                 "seller",
			shopID:               p.ShopID,
			requireUser:          true,
			category:             store.CategoryOrder,
			sellerEmailPath:      "/seller/returns",
			sellerEmailLinkLabel: "Xem yêu cầu trả hàng/hoàn tiền",
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     sellerTitle,
				Body:      body,
				Link:      sellerOrderLink(p.OrderID),
				CreatedAt: now,
			},
			email: &mailer.Message{
				Subject: fmt.Sprintf("Vận đơn trả hàng đơn %s: %s", orderRef, statusLabel),
				Body:    body + "\n",
			},
		})
	}
	return deliveries
}

type shipmentCreateFailedPayload struct {
	JobID        string `json:"job_id"`
	OrderID      string `json:"order_id"`
	ShopID       string `json:"shop_id"`
	CarrierCode  string `json:"carrier_code"`
	ServiceCode  string `json:"service_code"`
	Attempts     int32  `json:"attempts"`
	ErrorMessage string `json:"error_message"`
	OccurredAt   string `json:"occurred_at"`
}

func buildShipmentCreateFailedPlan(raw json.RawMessage, envOccurredAt string, now time.Time) (*eventPlan, error) {
	var p shipmentCreateFailedPayload
	if err := json.Unmarshal(raw, &p); err != nil || strings.TrimSpace(p.OrderID) == "" {
		return nil, fmt.Errorf("%w: invalid shipment.create_failed payload", ErrMalformedPayload)
	}
	p.JobID = strings.TrimSpace(p.JobID)
	p.OrderID = strings.TrimSpace(p.OrderID)
	p.ShopID = strings.TrimSpace(p.ShopID)
	p.CarrierCode = strings.TrimSpace(p.CarrierCode)
	if envOccurredAt == "" && strings.TrimSpace(p.OccurredAt) != "" {
		if parsed, parseErr := time.Parse(time.RFC3339, strings.TrimSpace(p.OccurredAt)); parseErr == nil {
			now = parsed.UTC()
		}
	}

	dedupKey := shipmentCreateFailedDedupKey(p.JobID)
	buildDeliveries := func(orderCode string) []recipientDelivery {
		orderRef := orderLabel(orderCode, p.OrderID)
		carrier := carrierLabel(p.CarrierCode)
		title := fmt.Sprintf("Tạo vận đơn thất bại cho đơn %s", orderRef)
		var body string
		if p.Attempts > 0 {
			body = fmt.Sprintf("Hệ thống không thể tạo vận đơn qua %s cho đơn hàng %s sau %d lần thử.", carrier, orderRef, p.Attempts)
		} else {
			body = fmt.Sprintf("Hệ thống không thể tạo vận đơn qua %s cho đơn hàng %s.", carrier, orderRef)
		}
		body += " Vui lòng kiểm tra và chọn tạo lại vận đơn trong chi tiết đơn hàng."

		return []recipientDelivery{{
			role:                 "seller",
			shopID:               p.ShopID,
			requireUser:          true,
			category:             store.CategoryOrder,
			emailDedupKey:        dedupKey,
			sellerEmailPath:      sellerOrderLink(p.OrderID),
			sellerEmailLinkLabel: "Xem chi tiết đơn hàng",
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     title,
				Body:      body,
				Link:      sellerOrderLink(p.OrderID),
				DedupKey:  dedupKey,
				CreatedAt: now,
			},
			email: &mailer.Message{
				Subject: fmt.Sprintf("Tạo vận đơn thất bại đơn %s", orderRef),
				Body:    body + "\n",
			},
		}}
	}

	plan := &eventPlan{
		lookupOrderID: p.OrderID,
		deliveries:    buildDeliveries(""),
	}
	plan.applyParticipant = func(part store.OrderParticipant, found bool) {
		if !found {
			return
		}
		if p.ShopID == "" {
			p.ShopID = part.ShopID
		}
		plan.deliveries = buildDeliveries(part.OrderCode)
	}
	return plan, nil
}

func deliveredEmailDedupKey(orderID string) string {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return ""
	}
	return "order_delivered:" + orderID
}

const returnRefundIdempotencyPrefix = "order-return-refund:"

func returnRefundDoneDedupKey(orderID string) string {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return ""
	}
	return "return-refund-done:" + orderID
}

// isReturnRefundIdempotencyKey reports whether idempotencyKey belongs to an order return
// refund leg ("order-return-refund:<order_id>[:r<attempt>][:<payment_id>]").
func isReturnRefundIdempotencyKey(idempotencyKey string) bool {
	return strings.HasPrefix(strings.TrimSpace(idempotencyKey), returnRefundIdempotencyPrefix)
}

func voucherExpiringDedupKey(userID, voucherID string) string {
	userID = strings.TrimSpace(userID)
	voucherID = strings.TrimSpace(voucherID)
	if userID == "" || voucherID == "" {
		return ""
	}
	return "voucher_expiring:" + userID + ":" + voucherID
}

func shipmentCreateFailedDedupKey(jobID string) string {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return ""
	}
	return "shipment_create_failed:" + jobID
}

func sentEmailDedupKey(eventID, userID string) string {
	return "event_sent:" + strings.TrimSpace(eventID) + ":" + strings.TrimSpace(userID)
}

// FormatInt formats an integer with Vietnamese dot thousands separators (e.g., 256500 -> "256.500").
func FormatInt(n int64) string {
	neg := n < 0
	var abs uint64
	if neg {
		abs = uint64(-(n + 1)) + 1
	} else {
		abs = uint64(n)
	}
	digits := strconv.FormatUint(abs, 10)
	if len(digits) <= 3 {
		if neg {
			return "-" + digits
		}
		return digits
	}
	var b strings.Builder
	b.Grow(len(digits) + (len(digits)-1)/3 + 1)
	if neg {
		b.WriteByte('-')
	}
	rem := len(digits) % 3
	if rem == 0 {
		rem = 3
	}
	b.WriteString(digits[:rem])
	for i := rem; i < len(digits); i += 3 {
		b.WriteByte('.')
		b.WriteString(digits[i : i+3])
	}
	return b.String()
}

// FormatVND formats an integer VND amount as Vietnamese currency (e.g., 256500 -> "256.500₫").
func FormatVND(amount int64) string {
	return FormatInt(amount) + "₫"
}

func formatVietnamTime(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if parsed, err := time.Parse(time.RFC3339, trimmed); err == nil {
		return parsed.In(vietnamZone).Format("15:04, 02/01/2006")
	}
	return trimmed
}

const addressSurchargeRefPrefix = "address-surcharge:"

func isAddressSurchargeRef(orderID, orderGroupID string) bool {
	return strings.HasPrefix(strings.TrimSpace(orderGroupID), addressSurchargeRefPrefix) ||
		strings.HasPrefix(strings.TrimSpace(orderID), addressSurchargeRefPrefix)
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func isCOD(method string) bool {
	return strings.EqualFold(strings.TrimSpace(method), "COD")
}

func paymentMethodLabel(method string) string {
	switch strings.ToUpper(strings.TrimSpace(method)) {
	case "COD":
		return "thanh toán khi nhận hàng (COD)"
	case "VIETQR":
		return "chuyển khoản VietQR"
	case "ZALOPAY":
		return "Ví ZaloPay"
	default:
		return "thanh toán trực tuyến"
	}
}

func refundMethodDestination(method string) string {
	switch strings.ToUpper(strings.TrimSpace(method)) {
	case "ZALOPAY":
		return "Ví ZaloPay"
	case "BANK_TRANSFER":
		return "tài khoản ngân hàng"
	case "VIETQR":
		return "chuyển khoản VietQR"
	default:
		return ""
	}
}

// isSystemNoteReason returns true when raw is a system-generated status note rather than
// a user-chosen/entered reason or cancellation reason, so callers never print it after "Lý do:".
func isSystemNoteReason(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return true
	}
	lower := strings.ToLower(strings.TrimRight(trimmed, ".! "))
	switch lower {
	case "đã tạo phiếu vận đơn trả hàng",
		"return shipping label created",
		"đồng ý nhận lại hàng",
		"đồng ý trả hàng",
		"đồng ý hoàn tiền",
		"đồng ý đổi hàng",
		"seller accepted refund without return shipment",
		"seller accepted return; awaiting buyer return shipment",
		"buyer submitted additional evidence",
		"seller confirmed returned goods received in good condition",
		"admin requested additional evidence from buyer",
		"admin approved refund",
		"admin approved refund without return shipment",
		"admin approved return and refund",
		"admin rejected return dispute",
		"return refund and compensations completed",
		"auto-accepted return after seller response deadline expired",
		"auto-confirmed returned goods after seller inspection deadline expired",
		"return_approved",
		"order return refund",
		"order returned to seller",
		"order_returned":
		return true
	}
	for _, prefix := range []string{
		"seller confirmed",
		"seller accepted",
		"admin approved",
		"buyer submitted",
		"return shipping label",
		"đã tạo phiếu vận đơn",
		"đơn hàng thay thế 0 đồng",
		"shipment update:",
		"synced return shipment status from shipping service:",
		"return shipment update:",
		"cập nhật vận đơn trả hàng:",
	} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func shopReviewDecisionLabel(decision string) string {
	switch strings.ToUpper(strings.TrimSpace(decision)) {
	case "APPROVE", "APPROVED":
		return "Đã duyệt"
	case "REJECT", "REJECTED":
		return "Đã từ chối"
	case "REQUEST_INFO":
		return "Yêu cầu bổ sung thông tin"
	default:
		return "Đang cập nhật"
	}
}

func normalizeReturnStatus(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	return strings.TrimPrefix(s, "RETURN_STATUS_")
}

func normalizeReturnType(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	return strings.TrimPrefix(s, "RETURN_TYPE_")
}

func normalizeRefundApprovalStatus(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	return strings.TrimPrefix(s, "REFUND_STATUS_")
}

func knownShipmentStatusLabel(status string) (string, bool) {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "CREATED":
		return "Đã tạo vận đơn", true
	case "PICKING":
		return "Đang lấy hàng", true
	case "DELIVERING":
		return "Đang vận chuyển", true
	case "DELIVERED":
		return "Giao thành công", true
	case "FAILED":
		return "Giao thất bại", true
	case "RETURNING":
		return "Đang hoàn hàng", true
	case "RETURNED":
		return "Đã hoàn về kho", true
	case "CANCELLED", "CANCELED":
		return "Đã hủy vận đơn", true
	default:
		return "", false
	}
}

func shipmentStatusLabel(status string) string {
	if label, ok := knownShipmentStatusLabel(status); ok {
		return label
	}
	return "Đang cập nhật"
}

func knownReturnShipmentStatusLabel(status string) (string, bool) {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "CREATED":
		return "Đã tạo vận đơn trả hàng", true
	case "PICKING":
		return "Đang lấy hàng trả", true
	case "DELIVERING":
		return "Hàng trả đang vận chuyển về cửa hàng", true
	case "DELIVERED":
		return "Hàng trả đã đến cửa hàng", true
	case "FAILED":
		return "Lấy hoặc giao hàng trả không thành công", true
	case "RETURNING":
		return "Hàng trả đang được hoàn lại người gửi", true
	case "RETURNED":
		return "Hàng trả đã hoàn lại người gửi", true
	case "CANCELLED", "CANCELED":
		return "Đã hủy vận đơn trả hàng", true
	default:
		return "", false
	}
}

func returnShipmentStatusLabel(status string) string {
	if label, ok := knownReturnShipmentStatusLabel(status); ok {
		return label
	}
	return "Đang cập nhật vận đơn trả hàng"
}

func carrierLabel(code string) string {
	switch strings.ToUpper(strings.TrimSpace(code)) {
	case "GHN":
		return "Giao Hàng Nhanh"
	case "GHTK":
		return "Giao Hàng Tiết Kiệm"
	case "SPX":
		return "SPX Express"
	case "MOCK", "MOCK_EXPRESS", "NEXUS_EXPRESS":
		return "Chuyển phát Nexus"
	default:
		if trimmed := strings.TrimSpace(code); trimmed != "" {
			return trimmed
		}
		return "đơn vị vận chuyển"
	}
}

func isPaymentTimeoutCancelReason(raw string) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "payment_timeout_expired", "payment expired", "payment expired after timeout", "expired", "flash window expired":
		return true
	default:
		return false
	}
}

// withSellerOrderNotice adds an in-app notice for the shop, without email: the seller only needs to know.
func withSellerOrderNotice(deliveries []recipientDelivery, shopID, orderID string, now time.Time, title, body string) []recipientDelivery {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return deliveries
	}
	return append(deliveries, recipientDelivery{
		role:     "seller",
		shopID:   shopID,
		category: store.CategoryOrder,
		inApp: &store.Notification{
			Category:  store.CategoryOrder,
			Title:     title,
			Body:      body,
			Link:      sellerOrderLink(orderID),
			CreatedAt: now,
		},
	})
}

func localizeReason(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	lower := strings.ToLower(trimmed)
	switch lower {
	case "payment_timeout_expired", "payment expired", "payment expired after timeout", "expired":
		return "Quá thời hạn thanh toán"
	case "cancelled", "canceled":
		return "Giao dịch đã hủy"
	case "payment_failed", "payment failed", "failed":
		return "Giao dịch không thành công"
	case "late_payment":
		return "Thanh toán muộn sau khi đơn đã hủy hoặc đã có giao dịch mới"
	case "payment initialization failed":
		return "Khởi tạo thanh toán không thành công"
	case "seller_confirm_timeout":
		return "Cửa hàng quá thời hạn xác nhận đơn hàng"
	case "seller_ship_timeout":
		return "Cửa hàng quá thời hạn bàn giao đơn hàng cho đơn vị vận chuyển"
	case "order_returned":
		return "Đơn hàng đã hoàn trả"
	case "order return refund":
		return "Hoàn tiền cho yêu cầu trả hàng/hoàn tiền"
	case "order returned to seller":
		return "Đơn hàng đã hoàn về cửa hàng"
	case "checkout group orders cancelled":
		return "Đơn hàng trong nhóm thanh toán đã hủy"
	case "retry payment db sync conflict":
		return "Giao dịch thanh toán cần đồng bộ lại"
	case "late payment succeeded for superseded checkout payment":
		return "Thanh toán muộn cho giao dịch đã được thay thế"
	case "payment succeeded":
		return "Thanh toán thành công"
	case "insufficient_funds", "insufficient funds":
		return "Số dư tài khoản không đủ"
	case "amount_mismatch":
		return "Số tiền thanh toán không khớp với đơn hàng"
	case "order_not_found":
		return "Không tìm thấy đơn hàng tương ứng"
	case "late_payment_after_expired_or_cancelled":
		return "Thanh toán muộn sau khi đơn hàng đã hết hạn hoặc đã hủy"
	case "duplicate_payment_for_already_succeeded_intent", "order_already_has_succeeded_payment":
		return "Đơn hàng đã được thanh toán trước đó"
	case "payment_has_cancelled_allocation":
		return "Đơn hàng liên quan đã hủy"
	case "unexpected_webhook_status", "unexpected_payment_status", "provider_tx_id_collision":
		return "Giao dịch không thành công"
	case "return_approved":
		return "Yêu cầu trả hàng/hoàn tiền đã được chấp nhận"
	case "refund_rejected":
		return "Khoản hoàn tiền cần được xem xét lại"
	case "return_timeout", "return_ship_timeout":
		return "Quá thời hạn gửi hàng trả"
	case "seller_response_timeout":
		return "Cửa hàng quá thời hạn phản hồi yêu cầu trả hàng/hoàn tiền"
	case "seller_inspect_timeout":
		return "Quá thời hạn kiểm tra hàng trả"
	case "evidence_timeout":
		return "Quá thời hạn bổ sung bằng chứng"
	case "buyer_escalate_timeout":
		return "Quá thời hạn gửi khiếu nại"
	case "delivery_failed":
		return "Giao hàng không thành công"
	case "buyer_cancelled", "cancelled by buyer":
		return "Khách hàng hủy đơn hàng"
	case "seller_cancelled", "cancelled by seller":
		return "Cửa hàng hủy đơn hàng"
	case "admin_cancelled", "cancelled by admin", "cancelled by super_admin", "cancelled by ops", "cancelled by cskh", "cancelled by moderator", "cancelled by accountant":
		return "Quản trị viên hủy đơn hàng"
	case "cancelled by user":
		return "Đơn hàng đã hủy"
	case "seller accepted refund without return shipment":
		return "Cửa hàng chấp nhận hoàn tiền không cần trả hàng"
	case "seller accepted return; awaiting buyer return shipment":
		return "Cửa hàng chấp nhận yêu cầu trả hàng/hoàn tiền, đang chờ khách hàng gửi hàng trả"
	case "buyer submitted additional evidence":
		return "Khách hàng đã bổ sung bằng chứng"
	case "seller confirmed returned goods received in good condition":
		return "Cửa hàng đã xác nhận nhận đủ hàng trả nguyên vẹn"
	case "admin requested additional evidence from buyer":
		return "Quản trị viên yêu cầu khách hàng bổ sung bằng chứng"
	case "admin approved refund":
		return "Quản trị viên chấp thuận hoàn tiền"
	case "admin approved refund without return shipment":
		return "Quản trị viên chấp thuận hoàn tiền không cần trả hàng"
	case "admin approved return and refund":
		return "Quản trị viên chấp thuận trả hàng và hoàn tiền"
	case "admin rejected return dispute":
		return "Quản trị viên từ chối khiếu nại trả hàng/hoàn tiền"
	case "return refund and compensations completed":
		return "Đã hoàn tất hoàn tiền và xử lý trả hàng"
	case "auto-accepted return after seller response deadline expired":
		return "Hệ thống tự động chấp nhận do cửa hàng quá thời hạn phản hồi"
	case "closed automatically: buyer did not ship return within deadline":
		return "Tự động đóng do khách hàng không gửi hàng trả đúng hạn"
	case "closed automatically: buyer did not escalate rejection within deadline":
		return "Tự động đóng do khách hàng không gửi khiếu nại đúng hạn"
	case "auto-confirmed returned goods after seller inspection deadline expired":
		return "Hệ thống tự động xác nhận hàng trả do cửa hàng quá thời hạn kiểm tra"
	case "closed automatically: buyer did not provide requested evidence within deadline":
		return "Tự động đóng do khách hàng không bổ sung bằng chứng đúng hạn"
	case "return shipping label created":
		return "Đã tạo phiếu vận đơn trả hàng"
	case "escalated automatically: unable to create return shipment before deadline":
		return "Tự động chuyển khiếu nại lên quản trị viên: không thể tạo vận đơn trả hàng trước thời hạn"
	case "escalated automatically: return shipment exceeded transit deadline (14 days)":
		return "Tự động chuyển khiếu nại lên quản trị viên: vận đơn trả hàng quá thời hạn vận chuyển 14 ngày"
	default:
		if strings.HasPrefix(lower, "payment succeeded (") || strings.HasPrefix(lower, "payment succeeded:") {
			return "Thanh toán thành công"
		}
		if strings.HasPrefix(lower, "admin rejected return dispute ") {
			suffix := strings.TrimSpace(trimmed[len("admin rejected return dispute"):])
			unwrapped := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(suffix, "("), ")"))
			if suffix != "" && !containsUUIDSubstring(suffix) && !isTechnicalReasonCode(unwrapped) {
				return "Quản trị viên từ chối khiếu nại trả hàng/hoàn tiền " + suffix
			}
			return "Quản trị viên từ chối khiếu nại trả hàng/hoàn tiền"
		}
		if strings.HasPrefix(lower, "escalated automatically: return shipment could not be cancelled and remained unsynced after ") {
			return "Tự động chuyển khiếu nại lên quản trị viên: không thể hủy vận đơn trả hàng sau nhiều lần gia hạn"
		}
		if strings.HasPrefix(lower, "shipment update:") {
			_, rawStatus, _ := strings.Cut(trimmed, ":")
			if label, ok := knownShipmentStatusLabel(rawStatus); ok {
				return "Cập nhật vận đơn: " + label
			}
			return ""
		}
		for _, prefix := range []string{
			"synced return shipment status from shipping service:",
			"return shipment update:",
			"cập nhật vận đơn trả hàng:",
		} {
			if strings.HasPrefix(lower, prefix) {
				_, rawStatus, _ := strings.Cut(trimmed, ":")
				if label, ok := knownReturnShipmentStatusLabel(rawStatus); ok {
					return "Cập nhật vận đơn trả hàng: " + label
				}
				return ""
			}
		}
		// Suppress only technical reasons: (a) containing raw UUID, (b) single-word snake/kebab
		// technical codes, or (c) known system English prefixes with parenthesized tx/error codes.
		// Free-form user/seller/admin notes (including unaccented Vietnamese like "khong dung mo ta") are kept.
		if containsUUIDSubstring(trimmed) || isTechnicalReasonCode(trimmed) || isSystemEnglishParenCode(lower) {
			return ""
		}
		return trimmed
	}
}

var technicalReasonCodeRe = regexp.MustCompile(`^[a-z0-9]+([_:.-][a-z0-9]+)+$`)

func isTechnicalReasonCode(s string) bool {
	return technicalReasonCodeRe.MatchString(strings.ToLower(strings.TrimSpace(s)))
}

var systemEnglishParenPrefixes = []string{
	"payment ",
	"order ",
	"checkout ",
	"refund ",
	"retry payment ",
	"late payment ",
	"provider ",
}

func isSystemEnglishParenCode(lower string) bool {
	if !strings.HasSuffix(lower, ")") {
		return false
	}
	openIdx := strings.LastIndexByte(lower, '(')
	if openIdx <= 0 || openIdx >= len(lower)-2 {
		return false
	}
	matchedPrefix := false
	for _, pfx := range systemEnglishParenPrefixes {
		if strings.HasPrefix(lower, pfx) {
			matchedPrefix = true
			break
		}
	}
	if !matchedPrefix {
		return false
	}
	inner := strings.TrimSpace(lower[openIdx+1 : len(lower)-1])
	return inner != "" && !strings.ContainsAny(inner, " \t\r\n")
}

func containsUUIDSubstring(s string) bool {
	if len(s) < 36 {
		return false
	}
	for i := 0; i <= len(s)-36; i++ {
		if isUUIDString(s[i : i+36]) {
			return true
		}
	}
	return false
}

func buildBuyerPaymentOrderPlan(
	orderID, orderGroupID, explicitOrderCode string,
	buildDeliveries func(orderCode string) []recipientDelivery,
) *eventPlan {
	code := friendlyOrderCode(explicitOrderCode)
	plan := &eventPlan{
		deliveries: buildDeliveries(code),
	}
	if code != "" {
		return plan
	}
	lookupOrderID, lookupGroupID := paymentOrderLookup(orderID, orderGroupID)
	if lookupOrderID == "" && lookupGroupID == "" {
		return plan
	}
	plan.lookupOrderID = lookupOrderID
	plan.lookupOrderGroupID = lookupGroupID
	plan.applyParticipant = func(part store.OrderParticipant, found bool) {
		if !found {
			return
		}
		if resolved := friendlyOrderCode(part.OrderCode); resolved != "" {
			plan.deliveries = buildDeliveries(resolved)
		}
	}
	return plan
}

func paymentOrderLookup(orderID, orderGroupID string) (lookupOrderID, lookupOrderGroupID string) {
	orderID = strings.TrimSpace(orderID)
	orderGroupID = strings.TrimSpace(orderGroupID)
	lookupOrderID = orderID
	if orderID == "" || orderGroupID == "" || orderID == orderGroupID {
		if orderGroupID != "" {
			lookupOrderGroupID = orderGroupID
		} else {
			lookupOrderGroupID = orderID
		}
	}
	return lookupOrderID, lookupOrderGroupID
}

// isUUIDString returns true when s is a canonical 36-character UUID (8-4-4-4-12 hex).
func isUUIDString(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < 36; i++ {
		c := s[i]
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
				return false
			}
		}
	}
	return true
}

func friendlyOrderCode(code string) string {
	code = strings.TrimSpace(code)
	if code == "" || isUUIDString(code) {
		return ""
	}
	return code
}

func orderLabel(code, id string) string {
	if clean := friendlyOrderCode(code); clean != "" {
		return clean
	}
	id = strings.TrimSpace(id)
	if isUUIDString(id) {
		hexOnly := strings.ReplaceAll(id, "-", "")
		return "#" + strings.ToUpper(hexOnly[len(hexOnly)-8:])
	}
	return id
}

// directSellerPlan notifies a shop about a transfer it must handle on its own bank account.
func directSellerPlan(shopID, orderID, title, body string, now time.Time) *eventPlan {
	return &eventPlan{
		deliveries: []recipientDelivery{{
			role:                 "seller",
			shopID:               shopID,
			category:             store.CategoryOrder,
			sellerEmailPath:      sellerOrderLink(orderID),
			sellerEmailLinkLabel: "Xem chi tiết đơn hàng",
			inApp: &store.Notification{
				Category:  store.CategoryOrder,
				Title:     title,
				Body:      body,
				Link:      sellerOrderLink(orderID),
				CreatedAt: now,
			},
			email: &mailer.Message{Subject: title, Body: body + "\n"},
		}},
	}
}

func sellerOrderLink(orderID string) string {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return "/seller/orders"
	}
	return "/seller/orders/" + orderID
}

func sellerProductLink(productID string) string {
	productID = strings.TrimSpace(productID)
	if productID == "" {
		return "/seller/products"
	}
	return "/seller/products/" + productID
}
