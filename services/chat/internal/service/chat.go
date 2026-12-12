package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata" // Embed IANA timezone DB so Asia/Ho_Chi_Minh works in minimal Alpine containers.
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/chat/internal/assistantclient"
	"github.com/nexusmart/core/services/chat/internal/events"
	"github.com/nexusmart/core/services/chat/internal/hub"
	chatmetrics "github.com/nexusmart/core/services/chat/internal/metrics"
	"github.com/nexusmart/core/services/chat/internal/orderclient"
	"github.com/nexusmart/core/services/chat/internal/promotionclient"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/ticket"
	"github.com/nexusmart/core/services/chat/internal/userclient"
	"github.com/nexusmart/core/services/chat/internal/validator"
)

const (
	MaxBodyRunes               = 4000
	MaxAutoReplyRunes          = 2000
	MaxMetadataBytes           = 16 * 1024
	MaxKeywordRules            = 20
	MaxQuickReplies            = 20
	MaxQuickReplyTitleRunes    = 40
	MaxQuickReplyTextRunes     = 1000
	MaxQuickReplyIDRunes       = 64
	MaxBlockReasonRunes        = 300
	MaxCooldownMinutes         = 24 * 60
	GreetingWindow             = 24 * time.Hour
	DefaultShopTimezone        = "Asia/Ho_Chi_Minh"
	ResponseStatsWindowDays    = 30
	DefaultResponseStatsTTL    = 2 * time.Minute
	MaxResponseStatsTTL        = 5 * time.Minute
	maxResponseStatsCacheItems = 4096
)

var (
	ErrUnauthenticated          = errors.New("authentication required")
	ErrForbidden                = errors.New("forbidden: access denied")
	ErrNotFound                 = errors.New("not found")
	ErrInvalidArgument          = errors.New("invalid argument")
	ErrBannedContent            = errors.New("BANNED_CONTENT: Nội dung tin nhắn chứa từ khóa không được phép. Vui lòng chỉnh sửa và thử lại.")
	ErrShopInactive             = errors.New("shop is not active")
	ErrBuyerBlockedByShop       = errors.New("BUYER_BLOCKED_BY_SHOP: Cửa hàng đã chặn tin nhắn từ tài khoản của bạn.")
	ErrVoucherMessageSellerOnly = errors.New("VOUCHER_MESSAGE_SELLER_ONLY: Chỉ cửa hàng mới có thể gửi thẻ mã giảm giá trong tin nhắn.")
	ErrVoucherUnavailable       = errors.New("Mã giảm giá không tồn tại, không thuộc cửa hàng hoặc đã hết hiệu lực.")
	ErrCaseNotOpen              = errors.New("CASE_NOT_OPEN: Yêu cầu trả hàng/hoàn tiền đã đóng, không thể xem hội thoại.")
	ErrSupportTicketClosed      = errors.New("SUPPORT_TICKET_CLOSED: Phiếu hỗ trợ đã đóng, không thể tiếp tục nhắn tin.")
	ErrSupportTicketNotAssigned = errors.New("SUPPORT_TICKET_NOT_ASSIGNED: Chỉ nhân viên được phân công xử lý phiếu hỗ trợ mới có quyền truy cập hội thoại này.")
	ErrSupportTicketNoConv      = errors.New("SUPPORT_TICKET_NO_CONVERSATION: Phiếu hỗ trợ này chưa có hội thoại tin nhắn liên kết.")
	ErrServiceUnavailable       = errors.New("upstream verification service unavailable")
)

// ShopChecker verifies that a target shop exists and is ACTIVE before creating a conversation.
type ShopChecker interface {
	VerifyActiveShop(ctx context.Context, shopID string) error
}

// VoucherVerifier verifies a shop voucher belongs to shopID and is currently active & valid (UC-S09/B22).
type VoucherVerifier interface {
	VerifyShopVoucher(ctx context.Context, shopID, voucherID, code string) (promotionclient.VerifiedVoucher, error)
}

// ReturnCaseReader reads a return request under the caller's JWT for admin dispute chat review (UC-A05).
type ReturnCaseReader interface {
	GetReturnRequest(ctx context.Context, returnID string) (orderclient.ReturnCase, error)
}

// SupportTicketReader reads a support ticket under the caller's JWT for CSKH live messaging (UC-AI12).
type SupportTicketReader interface {
	GetSupportTicket(ctx context.Context, ticketID string) (assistantclient.SupportTicket, error)
}

// BannedKeywordChecker checks text messages against active platform banned keywords (UC-A15),
// distinguishing BLOCK rules (blocked=true) from REVIEW rules (reviewMatch=true).
type BannedKeywordChecker interface {
	CheckBannedKeyword(ctx context.Context, text string) (blocked bool, reviewMatch bool, err error)
}

// TicketStore abstracts single-use WebSocket ticket issuance and redemption.
type TicketStore interface {
	Create(ctx context.Context, claims *auth.Claims) (string, time.Time, error)
	Redeem(ctx context.Context, rawTicket string) (ticket.Redeemed, error)
}

// Publisher broadcasts real-time frames across Chat instances.
type Publisher interface {
	Publish(ctx context.Context, ev hub.Event) error
	InstanceID() string
}

// PresenceChecker reports whether a buyer or shop currently has an active WebSocket connection.
type PresenceChecker interface {
	IsUserOnline(ctx context.Context, userID string) bool
	IsShopOnline(ctx context.Context, shopID string) bool
}

// WireMessage is the canonical JSON representation of a chat message over WebSocket.
type WireMessage struct {
	ID             string         `json:"id"`
	Seq            int64          `json:"seq"`
	ConversationID string         `json:"conversation_id"`
	SenderID       string         `json:"sender_id"`
	SenderRole     string         `json:"sender_role"`
	Kind           string         `json:"kind"`
	Body           string         `json:"body"`
	RefID          string         `json:"ref_id"`
	Metadata       map[string]any `json:"metadata,omitempty"`
	IsAutoReply    bool           `json:"is_auto_reply"`
	ClientMsgID    string         `json:"client_msg_id,omitempty"`
	CreatedAt      string         `json:"created_at"`
}

// ToWireMessage converts a persisted store.Message to its canonical WS JSON payload.
func ToWireMessage(m store.Message) WireMessage {
	return WireMessage{
		ID:             m.ID,
		Seq:            m.Seq,
		ConversationID: m.ConversationID,
		SenderID:       m.SenderID,
		SenderRole:     m.SenderRole,
		Kind:           m.Kind,
		Body:           m.Body,
		RefID:          m.RefID,
		Metadata:       m.Metadata,
		IsAutoReply:    m.IsAutoReply,
		ClientMsgID:    m.ClientMsgID,
		CreatedAt:      m.CreatedAt.UTC().Format(time.RFC3339Nano),
	}
}

// SendMessageInput holds parameters for sending a chat message.
type SendMessageInput struct {
	ConversationID string
	Kind           string
	Body           string
	RefID          string
	Metadata       map[string]any
	MetadataJSON   string
	ClientMsgID    string
}

// SendMessageOutput holds the persisted user message and optional auto-reply.
type SendMessageOutput struct {
	Message   store.Message
	AutoReply *store.Message
}

// Option configures optional ChatService dependencies.
type Option func(*ChatService)

// WithShopChecker configures shop existence & ACTIVE status verification on conversation creation.
func WithShopChecker(sc ShopChecker) Option {
	return func(s *ChatService) { s.shopChecker = sc }
}

// WithBannedKeywordChecker configures platform banned-keyword moderation for text messages (UC-A15).
func WithBannedKeywordChecker(bc BannedKeywordChecker) Option {
	return func(s *ChatService) { s.bannedChecker = bc }
}

// WithVoucherVerifier configures promotion voucher verification for MESSAGE_KIND_VOUCHER (UC-S09/B22).
func WithVoucherVerifier(vv VoucherVerifier) Option {
	return func(s *ChatService) { s.voucherVerifier = vv }
}

// WithReturnCaseReader configures OrderService return lookup for AdminListCaseMessages (UC-A05).
func WithReturnCaseReader(rc ReturnCaseReader) Option {
	return func(s *ChatService) { s.returnReader = rc }
}

// WithSupportTicketReader configures AssistantService ticket lookup for SupportListMessages/SupportSendMessage (UC-AI12).
func WithSupportTicketReader(st SupportTicketReader) Option {
	return func(s *ChatService) { s.ticketReader = st }
}

// WithResponseStatsCacheTTL sets the short in-memory TTL for public shop response stats (capped at 5m; <=0 disables caching).
func WithResponseStatsCacheTTL(ttl time.Duration) Option {
	return func(s *ChatService) {
		if ttl > MaxResponseStatsTTL {
			ttl = MaxResponseStatsTTL
		}
		s.statsCacheTTL = ttl
	}
}

// WithSiteRootDomain configures the platform root domain for off-platform link warnings.
func WithSiteRootDomain(domain string) Option {
	return func(s *ChatService) { s.siteRootDomain = strings.TrimSpace(domain) }
}

// WithMetrics attaches Prometheus collectors.
func WithMetrics(m *chatmetrics.Metrics) Option {
	return func(s *ChatService) { s.metrics = m }
}

// WithPresenceChecker overrides recipient online/offline detection for offline notifications (UC-B14).
func WithPresenceChecker(pc PresenceChecker) Option {
	return func(s *ChatService) { s.presence = pc }
}

// WithOutboxNotify registers a non-blocking wake callback invoked after persisting an outbox event.
func WithOutboxNotify(fn func()) Option {
	return func(s *ChatService) { s.outboxNotify = fn }
}

// WithOutboxEnabled toggles persistence of offline notification events into outbox_events.
// Callers in production should enable it only when NATS / OutboxRelay is configured (L24).
func WithOutboxEnabled(enabled bool) Option {
	return func(s *ChatService) { s.outboxEnabled = enabled }
}

// WithNowFunc overrides the wall clock for deterministic tests.
func WithNowFunc(fn func() time.Time) Option {
	return func(s *ChatService) {
		if fn != nil {
			s.nowFn = fn
		}
	}
}

type cachedResponseStats struct {
	stats     store.ShopResponseStats
	expiresAt time.Time
}

// ChatService implements chat domain logic, strict object-level authorization,
// content/image validation, auto-reply automation, and real-time event fan-out.
type ChatService struct {
	store           store.Store
	pub             Publisher
	presence        PresenceChecker
	outboxNotify    func()
	outboxEnabled   bool
	tickets         TicketStore
	imgValidator    *validator.ImageValidator
	shopChecker     ShopChecker
	bannedChecker   BannedKeywordChecker
	voucherVerifier VoucherVerifier
	returnReader    ReturnCaseReader
	ticketReader    SupportTicketReader
	siteRootDomain  string
	metrics         *chatmetrics.Metrics
	log             *slog.Logger
	nowFn           func() time.Time

	// ponytail: per-instance bounded TTL cache (<= 5m) for public shop response stats.
	// Upgrade path: move to Redis cache key per shop_id if multi-instance DB read load becomes noticeable.
	statsCacheTTL time.Duration
	statsMu       sync.RWMutex
	statsCache    map[string]cachedResponseStats
}

// NewChatService constructs a ChatService.
func NewChatService(
	st store.Store,
	pub Publisher,
	tickets TicketStore,
	imgVal *validator.ImageValidator,
	log *slog.Logger,
	opts ...Option,
) *ChatService {
	if imgVal == nil {
		imgVal = validator.NewImageValidator(validator.ImageValidatorConfig{Mode: validator.ModeHybrid})
	}
	if log == nil {
		log = slog.Default()
	}
	s := &ChatService{
		store:         st,
		pub:           pub,
		outboxEnabled: true,
		tickets:       tickets,
		imgValidator:  imgVal,
		log:           log,
		nowFn:         func() time.Time { return time.Now().UTC() },
		statsCacheTTL: DefaultResponseStatsTTL,
		statsCache:    make(map[string]cachedResponseStats),
	}
	for _, opt := range opts {
		opt(s)
	}
	if s.presence == nil {
		if pc, ok := pub.(PresenceChecker); ok {
			s.presence = pc
		}
	}
	return s
}

// CanAccessConversation enforces strict object-level authorization:
// ONLY the buyer in the conversation OR a seller/staff member whose shop_id matches conv.ShopID.
func CanAccessConversation(claims *auth.Claims, conv store.Conversation) bool {
	if claims == nil || strings.TrimSpace(claims.UserID()) == "" || claims.Service != "" {
		return false
	}
	if claims.UserID() == conv.BuyerID {
		return true
	}
	if strings.TrimSpace(claims.ShopID) != "" && claims.ShopID == conv.ShopID {
		return true
	}
	return false
}

// CanManageShopAutoReply restricts shop auto-reply config strictly to seller/staff of shopID.
func CanManageShopAutoReply(claims *auth.Claims, shopID string) bool {
	if claims == nil || strings.TrimSpace(claims.UserID()) == "" || claims.Service != "" {
		return false
	}
	shopID = strings.TrimSpace(shopID)
	return shopID != "" && strings.TrimSpace(claims.ShopID) == shopID
}

// CreateOrGetConversation creates or retrieves the buyer's unique conversation with shopID.
func (s *ChatService) CreateOrGetConversation(
	ctx context.Context,
	claims *auth.Claims,
	shopID, siteHost, initialMessage string,
) (store.Conversation, bool, *store.Message, error) {
	if err := requireClaims(claims); err != nil {
		return store.Conversation{}, false, nil, err
	}
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return store.Conversation{}, false, nil, fmt.Errorf("%w: shop_id is required", ErrInvalidArgument)
	}

	if s.shopChecker != nil {
		if err := s.shopChecker.VerifyActiveShop(ctx, shopID); err != nil {
			if errors.Is(err, userclient.ErrShopNotFound) {
				return store.Conversation{}, false, nil, fmt.Errorf("%w: shop %s", ErrNotFound, shopID)
			}
			if errors.Is(err, userclient.ErrShopInactive) {
				return store.Conversation{}, false, nil, fmt.Errorf("%w: %w", ErrShopInactive, err)
			}
			return store.Conversation{}, false, nil, fmt.Errorf("verify shop: %w", err)
		}
	}

	conv, created, err := s.store.CreateOrGetConversation(ctx, claims.UserID(), shopID, strings.TrimSpace(siteHost))
	if err != nil {
		return store.Conversation{}, false, nil, mapStoreError(err)
	}

	var initMsg *store.Message
	if trimmed := strings.TrimSpace(initialMessage); trimmed != "" {
		out, sendErr := s.SendMessage(ctx, claims, SendMessageInput{
			ConversationID: conv.ID,
			Kind:           store.KindText,
			Body:           trimmed,
		})
		if sendErr != nil {
			return store.Conversation{}, false, nil, sendErr
		}
		initMsg = &out.Message
		if refreshed, getErr := s.store.GetConversation(ctx, conv.ID); getErr == nil {
			conv = refreshed
		}
	}

	if unread, uErr := s.store.CountUnread(ctx, conv.ID, callerRoleForConv(claims, conv)); uErr == nil {
		conv.UnreadCount = unread
	}
	return conv, created, initMsg, nil
}

// GetConversation returns a conversation after enforcing CanAccessConversation.
func (s *ChatService) GetConversation(ctx context.Context, claims *auth.Claims, conversationID string) (store.Conversation, error) {
	if err := requireClaims(claims); err != nil {
		return store.Conversation{}, err
	}
	conv, err := s.store.GetConversation(ctx, conversationID)
	if err != nil {
		return store.Conversation{}, mapStoreError(err)
	}
	if !CanAccessConversation(claims, conv) {
		return store.Conversation{}, ErrForbidden
	}
	if unread, uErr := s.store.CountUnread(ctx, conv.ID, callerRoleForConv(claims, conv)); uErr == nil {
		conv.UnreadCount = unread
	}
	return conv, nil
}

// ListConversations lists conversations accessible to claims with optional scope/shop/unreplied filters.
func (s *ChatService) ListConversations(
	ctx context.Context,
	claims *auth.Claims,
	scope, shopID string,
	unrepliedOnly bool,
	page, pageSize int32,
) (store.ListConversationsResult, error) {
	if err := requireClaims(claims); err != nil {
		return store.ListConversationsResult{}, err
	}
	scope = strings.ToLower(strings.TrimSpace(scope))
	if scope != "" && scope != store.ScopeBuyer && scope != store.ScopeSeller {
		return store.ListConversationsResult{}, fmt.Errorf("%w: invalid scope %q", ErrInvalidArgument, scope)
	}
	filterShopID := strings.TrimSpace(shopID)
	if scope == store.ScopeSeller {
		if strings.TrimSpace(claims.ShopID) == "" {
			return store.ListConversationsResult{}, ErrForbidden
		}
		if filterShopID != "" && filterShopID != claims.ShopID {
			return store.ListConversationsResult{}, ErrForbidden
		}
	}

	res, err := s.store.ListConversations(ctx, store.ListConversationsFilter{
		UserID:        claims.UserID(),
		CallerShopID:  strings.TrimSpace(claims.ShopID),
		Scope:         scope,
		FilterShopID:  filterShopID,
		UnrepliedOnly: unrepliedOnly,
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		return store.ListConversationsResult{}, mapStoreError(err)
	}
	return res, nil
}

// ListMessages returns cursor-paginated messages for a single conversation after enforcing access.
func (s *ChatService) ListMessages(
	ctx context.Context,
	claims *auth.Claims,
	conversationID, before, after string,
	limit int32,
) (store.Conversation, store.ListMessagesResult, error) {
	conv, err := s.GetConversation(ctx, claims, conversationID)
	if err != nil {
		return store.Conversation{}, store.ListMessagesResult{}, err
	}
	res, err := s.store.ListMessages(ctx, store.ListMessagesInput{
		ConversationID: conv.ID,
		Before:         strings.TrimSpace(before),
		After:          strings.TrimSpace(after),
		Limit:          limit,
	})
	if err != nil {
		return store.Conversation{}, store.ListMessagesResult{}, mapStoreError(err)
	}
	return conv, res, nil
}

// ListMissedMessages returns messages newer than afterCursor for reconnect sync.
// If conversationID is specified, it scopes to that conversation (with CanAccessConversation);
// otherwise it returns missed messages across ALL conversations accessible to claims.
func (s *ChatService) ListMissedMessages(
	ctx context.Context,
	claims *auth.Claims,
	conversationID, afterCursor string,
	limit int32,
) (store.ListMissedResult, error) {
	if err := requireClaims(claims); err != nil {
		return store.ListMissedResult{}, err
	}
	conversationID = strings.TrimSpace(conversationID)
	if conversationID != "" {
		_, res, err := s.ListMessages(ctx, claims, conversationID, "", strings.TrimSpace(afterCursor), limit)
		if err != nil {
			return store.ListMissedResult{}, err
		}
		return store.ListMissedResult{
			Messages:     res.Messages,
			LatestCursor: res.LatestCursor,
			HasMore:      res.HasMore,
		}, nil
	}

	res, err := s.store.ListMissedMessages(ctx, claims.UserID(), strings.TrimSpace(claims.ShopID), strings.TrimSpace(afterCursor), limit)
	if err != nil {
		return store.ListMissedResult{}, mapStoreError(err)
	}
	return res, nil
}

// SendMessage validates permissions, message payload (text/image/product/order/voucher), persists
// atomically, broadcasts via Redis Pub/Sub Hub, and runs the shop auto-reply engine for buyer messages.
func (s *ChatService) SendMessage(ctx context.Context, claims *auth.Claims, in SendMessageInput) (SendMessageOutput, error) {
	if err := requireClaims(claims); err != nil {
		return SendMessageOutput{}, err
	}

	conv, err := s.store.GetConversation(ctx, in.ConversationID)
	if err != nil {
		return SendMessageOutput{}, mapStoreError(err)
	}
	if !CanAccessConversation(claims, conv) {
		return SendMessageOutput{}, ErrForbidden
	}

	senderRole := callerRoleForConv(claims, conv)
	if senderRole == store.RoleBuyer {
		blocked, bErr := s.store.IsBuyerBlocked(ctx, conv.ShopID, conv.BuyerID)
		if bErr != nil {
			return SendMessageOutput{}, mapStoreError(bErr)
		}
		if blocked {
			return SendMessageOutput{}, ErrBuyerBlockedByShop
		}
	}

	rawMeta, err := parseMetadata(in.Metadata, in.MetadataJSON)
	if err != nil {
		return SendMessageOutput{}, err
	}

	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	body := strings.TrimSpace(in.Body)
	refID := strings.TrimSpace(in.RefID)
	meta := sanitizeClientMetadata(kind, rawMeta)

	switch kind {
	case store.KindText:
		if body == "" {
			return SendMessageOutput{}, fmt.Errorf("%w: text message body must not be empty", ErrInvalidArgument)
		}
		if utf8.RuneCountInString(body) > MaxBodyRunes {
			return SendMessageOutput{}, fmt.Errorf("%w: text body exceeds %d characters", ErrInvalidArgument, MaxBodyRunes)
		}
		if err := s.checkBannedKeyword(ctx, conv.ID, claims.UserID(), body); err != nil {
			return SendMessageOutput{}, err
		}
		if validator.DetectExternalContactWarning(body, s.siteRootDomain) {
			if meta == nil {
				meta = make(map[string]any)
			}
			meta["warning"] = "external_transaction_warning"
		}

	case store.KindImage:
		if body == "" {
			return SendMessageOutput{}, fmt.Errorf("%w: image message requires url in body", ErrInvalidArgument)
		}
		valRes, valErr := s.imgValidator.Validate(ctx, body, rawMeta)
		if valErr != nil {
			return SendMessageOutput{}, fmt.Errorf("%w: %w", ErrInvalidArgument, valErr)
		}
		if meta == nil {
			meta = make(map[string]any)
		}
		meta["content_type"] = valRes.ContentType
		meta["size_bytes"] = valRes.SizeBytes

	case store.KindProduct:
		if refID == "" {
			return SendMessageOutput{}, fmt.Errorf("%w: product message requires non-empty ref_id", ErrInvalidArgument)
		}
		if utf8.RuneCountInString(body) > MaxBodyRunes {
			return SendMessageOutput{}, fmt.Errorf("%w: body exceeds %d characters", ErrInvalidArgument, MaxBodyRunes)
		}
		productName, _ := meta["name"].(string)
		if validator.DetectExternalContactWarning(body, s.siteRootDomain) ||
			validator.DetectExternalContactWarning(productName, s.siteRootDomain) {
			if meta == nil {
				meta = make(map[string]any)
			}
			meta["warning"] = "external_transaction_warning"
		}

	case store.KindOrder:
		if refID == "" {
			return SendMessageOutput{}, fmt.Errorf("%w: order message requires non-empty ref_id", ErrInvalidArgument)
		}
		if utf8.RuneCountInString(body) > MaxBodyRunes {
			return SendMessageOutput{}, fmt.Errorf("%w: body exceeds %d characters", ErrInvalidArgument, MaxBodyRunes)
		}
		if validator.DetectExternalContactWarning(body, s.siteRootDomain) {
			if meta == nil {
				meta = make(map[string]any)
			}
			meta["warning"] = "external_transaction_warning"
		}

	case store.KindVoucher:
		if senderRole != store.RoleSeller || strings.TrimSpace(claims.ShopID) == "" || claims.ShopID != conv.ShopID {
			return SendMessageOutput{}, ErrVoucherMessageSellerOnly
		}
		if refID == "" && body == "" {
			return SendMessageOutput{}, fmt.Errorf("%w: voucher message requires ref_id or voucher code in body", ErrInvalidArgument)
		}
		if s.voucherVerifier == nil {
			return SendMessageOutput{}, fmt.Errorf("%w: promotion client not configured", ErrServiceUnavailable)
		}
		verified, vErr := s.voucherVerifier.VerifyShopVoucher(ctx, conv.ShopID, refID, body)
		if vErr != nil {
			if errors.Is(vErr, promotionclient.ErrVoucherUnavailable) {
				return SendMessageOutput{}, ErrVoucherUnavailable
			}
			return SendMessageOutput{}, fmt.Errorf("verify shop voucher: %w", vErr)
		}
		title := strings.TrimSpace(verified.Title)
		if title == "" {
			if rawTitle, ok := rawMeta["title"].(string); ok {
				title = strings.TrimSpace(rawTitle)
			}
		}
		if title == "" {
			title = verified.Code
		}
		if err := s.checkBannedKeyword(ctx, conv.ID, claims.UserID(), title); err != nil {
			return SendMessageOutput{}, err
		}
		refID = verified.ID
		body = verified.Code
		meta = map[string]any{
			"voucher_id":     verified.ID,
			"code":           verified.Code,
			"title":          title,
			"discount_label": verified.DiscountLabel,
			"min_order_vnd":  verified.MinOrderVND,
			"ends_at":        verified.EndsAt,
		}

	default:
		return SendMessageOutput{}, fmt.Errorf("%w: unsupported message kind %q", ErrInvalidArgument, in.Kind)
	}

	now := s.nowFn().UTC()
	buildOutboxFn := s.makeOfflineOutboxBuilder(ctx, conv, senderRole)

	msg, created, err := s.store.CreateMessage(ctx, store.CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       claims.UserID(),
		SenderRole:     senderRole,
		Kind:           kind,
		Body:           body,
		RefID:          refID,
		Metadata:       meta,
		IsAutoReply:    false,
		ClientMsgID:    strings.TrimSpace(in.ClientMsgID),
		Now:            now,
		BuildOutboxFn:  buildOutboxFn,
	})
	if err != nil {
		return SendMessageOutput{}, mapStoreError(err)
	}

	out := SendMessageOutput{Message: msg}
	if !created {
		return out, nil
	}

	if buildOutboxFn != nil && s.outboxNotify != nil {
		s.outboxNotify()
	}
	if s.metrics != nil {
		s.metrics.MessagesTotal.WithLabelValues(msg.Kind, msg.SenderRole, "false").Inc()
	}
	s.publishMessage(ctx, conv, msg)

	if senderRole == store.RoleBuyer {
		autoMsg := s.maybeSendAutoReply(ctx, conv, msg, now)
		if autoMsg != nil {
			out.AutoReply = autoMsg
		}
	}

	return out, nil
}

// MarkRead monotonically advances the caller's read cursor and broadcasts a read_receipt event.
func (s *ChatService) MarkRead(
	ctx context.Context,
	claims *auth.Claims,
	conversationID string,
	lastReadSeq int64,
	messageID string,
) (store.MarkReadResult, error) {
	if err := requireClaims(claims); err != nil {
		return store.MarkReadResult{}, err
	}

	conv, err := s.store.GetConversation(ctx, conversationID)
	if err != nil {
		return store.MarkReadResult{}, mapStoreError(err)
	}
	if !CanAccessConversation(claims, conv) {
		return store.MarkReadResult{}, ErrForbidden
	}

	readerRole := callerRoleForConv(claims, conv)
	res, err := s.store.MarkRead(ctx, conv.ID, readerRole, lastReadSeq, strings.TrimSpace(messageID))
	if err != nil {
		return store.MarkReadResult{}, mapStoreError(err)
	}

	s.publishReadReceipt(ctx, conv, claims.UserID(), readerRole, res.LastReadSeq)
	return res, nil
}

// CreateWSTicket issues a short-lived single-use WebSocket ticket for the authenticated caller.
func (s *ChatService) CreateWSTicket(ctx context.Context, claims *auth.Claims) (string, time.Time, error) {
	if err := requireClaims(claims); err != nil {
		return "", time.Time{}, err
	}
	if s.tickets == nil {
		return "", time.Time{}, errors.New("ws ticket store unavailable")
	}
	return s.tickets.Create(ctx, claims)
}

// ExchangeWSTicket atomically consumes a one-time ticket and returns verified claims + ws_token.
func (s *ChatService) ExchangeWSTicket(ctx context.Context, rawTicket string) (ticket.Redeemed, error) {
	if s.tickets == nil {
		return ticket.Redeemed{}, errors.New("ws ticket store unavailable")
	}
	return s.tickets.Redeem(ctx, rawTicket)
}

// GetAutoReplyConfig retrieves a shop's auto-reply configuration (restricted to that shop's staff/seller).
func (s *ChatService) GetAutoReplyConfig(ctx context.Context, claims *auth.Claims, shopID string) (store.AutoReplyConfig, error) {
	if err := requireClaims(claims); err != nil {
		return store.AutoReplyConfig{}, err
	}
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		shopID = strings.TrimSpace(claims.ShopID)
	}
	if !CanManageShopAutoReply(claims, shopID) {
		return store.AutoReplyConfig{}, ErrForbidden
	}

	cfg, err := s.store.GetAutoReplyConfig(ctx, shopID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.DefaultAutoReplyConfig(shopID), nil
		}
		return store.AutoReplyConfig{}, mapStoreError(err)
	}
	return cfg, nil
}

// UpsertAutoReplyConfig validates and saves a shop's auto-reply config (restricted to that shop's staff/seller).
func (s *ChatService) UpsertAutoReplyConfig(ctx context.Context, claims *auth.Claims, cfg store.AutoReplyConfig) (store.AutoReplyConfig, error) {
	if err := requireClaims(claims); err != nil {
		return store.AutoReplyConfig{}, err
	}
	cfg.ShopID = strings.TrimSpace(cfg.ShopID)
	if cfg.ShopID == "" {
		cfg.ShopID = strings.TrimSpace(claims.ShopID)
	}
	if !CanManageShopAutoReply(claims, cfg.ShopID) {
		return store.AutoReplyConfig{}, ErrForbidden
	}

	cfg.GreetingMessage = strings.TrimSpace(cfg.GreetingMessage)
	cfg.OfflineMessage = strings.TrimSpace(cfg.OfflineMessage)
	if utf8.RuneCountInString(cfg.GreetingMessage) > MaxAutoReplyRunes {
		return store.AutoReplyConfig{}, fmt.Errorf("%w: greeting_message exceeds %d characters", ErrInvalidArgument, MaxAutoReplyRunes)
	}
	if utf8.RuneCountInString(cfg.OfflineMessage) > MaxAutoReplyRunes {
		return store.AutoReplyConfig{}, fmt.Errorf("%w: offline_message exceeds %d characters", ErrInvalidArgument, MaxAutoReplyRunes)
	}
	if cfg.WorkStartHour < 0 || cfg.WorkStartHour > 23 || cfg.WorkEndHour < 0 || cfg.WorkEndHour > 23 {
		return store.AutoReplyConfig{}, fmt.Errorf("%w: work_start_hour and work_end_hour must be in 0..23", ErrInvalidArgument)
	}
	if cfg.CooldownMinutes < 0 || cfg.CooldownMinutes > MaxCooldownMinutes {
		return store.AutoReplyConfig{}, fmt.Errorf("%w: cooldown_minutes must be in 0..%d", ErrInvalidArgument, MaxCooldownMinutes)
	}
	cfg.Timezone = strings.TrimSpace(cfg.Timezone)
	if cfg.Timezone == "" {
		cfg.Timezone = DefaultShopTimezone
	}
	if _, err := time.LoadLocation(cfg.Timezone); err != nil {
		return store.AutoReplyConfig{}, fmt.Errorf("%w: invalid timezone %q", ErrInvalidArgument, cfg.Timezone)
	}
	if len(cfg.KeywordRules) > MaxKeywordRules {
		return store.AutoReplyConfig{}, fmt.Errorf("%w: at most %d keyword rules allowed", ErrInvalidArgument, MaxKeywordRules)
	}

	cleanRules := make([]store.KeywordRule, 0, len(cfg.KeywordRules))
	for _, r := range cfg.KeywordRules {
		reply := strings.TrimSpace(r.Reply)
		if reply == "" {
			return store.AutoReplyConfig{}, fmt.Errorf("%w: keyword rule reply must not be empty", ErrInvalidArgument)
		}
		if utf8.RuneCountInString(reply) > MaxAutoReplyRunes {
			return store.AutoReplyConfig{}, fmt.Errorf("%w: keyword rule reply exceeds %d characters", ErrInvalidArgument, MaxAutoReplyRunes)
		}
		kws := make([]string, 0, len(r.Keywords))
		for _, kw := range r.Keywords {
			if t := strings.TrimSpace(kw); t != "" {
				kws = append(kws, t)
			}
		}
		if len(kws) == 0 {
			return store.AutoReplyConfig{}, fmt.Errorf("%w: keyword rule must have at least one keyword", ErrInvalidArgument)
		}
		cleanRules = append(cleanRules, store.KeywordRule{Keywords: kws, Reply: reply})
	}
	cfg.KeywordRules = cleanRules

	if len(cfg.QuickReplies) > MaxQuickReplies {
		return store.AutoReplyConfig{}, fmt.Errorf("%w: at most %d quick replies allowed", ErrInvalidArgument, MaxQuickReplies)
	}
	cleanQuickReplies := make([]store.QuickReply, 0, len(cfg.QuickReplies))
	seenQuickIDs := make(map[string]struct{}, len(cfg.QuickReplies))
	for _, qr := range cfg.QuickReplies {
		title := strings.TrimSpace(qr.Title)
		text := strings.TrimSpace(qr.Text)
		if title == "" || utf8.RuneCountInString(title) > MaxQuickReplyTitleRunes {
			return store.AutoReplyConfig{}, fmt.Errorf("%w: quick reply title must be 1..%d characters", ErrInvalidArgument, MaxQuickReplyTitleRunes)
		}
		if text == "" || utf8.RuneCountInString(text) > MaxQuickReplyTextRunes {
			return store.AutoReplyConfig{}, fmt.Errorf("%w: quick reply text must be 1..%d characters", ErrInvalidArgument, MaxQuickReplyTextRunes)
		}
		id := strings.TrimSpace(qr.ID)
		if id == "" {
			id = uuid.NewString()
		} else if utf8.RuneCountInString(id) > MaxQuickReplyIDRunes {
			return store.AutoReplyConfig{}, fmt.Errorf("%w: quick reply id exceeds %d characters", ErrInvalidArgument, MaxQuickReplyIDRunes)
		}
		if _, dup := seenQuickIDs[id]; dup {
			return store.AutoReplyConfig{}, fmt.Errorf("%w: duplicate quick reply id %q", ErrInvalidArgument, id)
		}
		seenQuickIDs[id] = struct{}{}

		if err := s.checkBannedKeyword(ctx, cfg.ShopID, claims.UserID(), title); err != nil {
			return store.AutoReplyConfig{}, err
		}
		if err := s.checkBannedKeyword(ctx, cfg.ShopID, claims.UserID(), text); err != nil {
			return store.AutoReplyConfig{}, err
		}
		cleanQuickReplies = append(cleanQuickReplies, store.QuickReply{
			ID:    id,
			Title: title,
			Text:  text,
		})
	}
	cfg.QuickReplies = cleanQuickReplies

	saved, err := s.store.UpsertAutoReplyConfig(ctx, cfg)
	if err != nil {
		return store.AutoReplyConfig{}, mapStoreError(err)
	}
	return saved, nil
}

// BlockBuyer blocks buyerID from messaging the authenticated seller's shop (UC-S09).
func (s *ChatService) BlockBuyer(ctx context.Context, claims *auth.Claims, buyerID, reason string) (store.BlockedBuyer, bool, error) {
	shopID, err := requireSellerShopID(claims)
	if err != nil {
		return store.BlockedBuyer{}, false, err
	}
	buyerID = strings.TrimSpace(buyerID)
	if _, err := uuid.Parse(buyerID); err != nil {
		return store.BlockedBuyer{}, false, fmt.Errorf("%w: buyer_id must be a valid UUID", ErrInvalidArgument)
	}
	if buyerID == claims.UserID() {
		return store.BlockedBuyer{}, false, fmt.Errorf("%w: cannot block own account", ErrInvalidArgument)
	}
	reason = strings.TrimSpace(reason)
	if utf8.RuneCountInString(reason) > MaxBlockReasonRunes {
		return store.BlockedBuyer{}, false, fmt.Errorf("%w: reason exceeds %d characters", ErrInvalidArgument, MaxBlockReasonRunes)
	}

	rec, alreadyBlocked, err := s.store.BlockBuyer(ctx, store.BlockBuyerInput{
		ShopID:    shopID,
		BuyerID:   buyerID,
		Reason:    reason,
		BlockedBy: claims.UserID(),
		Now:       s.nowFn().UTC(),
	})
	if err != nil {
		return store.BlockedBuyer{}, false, mapStoreError(err)
	}
	return rec, alreadyBlocked, nil
}

// UnblockBuyer removes buyerID from the authenticated seller's shop block list (UC-S09).
func (s *ChatService) UnblockBuyer(ctx context.Context, claims *auth.Claims, buyerID string) (bool, error) {
	shopID, err := requireSellerShopID(claims)
	if err != nil {
		return false, err
	}
	buyerID = strings.TrimSpace(buyerID)
	if _, err := uuid.Parse(buyerID); err != nil {
		return false, fmt.Errorf("%w: buyer_id must be a valid UUID", ErrInvalidArgument)
	}
	wasBlocked, err := s.store.UnblockBuyer(ctx, shopID, buyerID)
	if err != nil {
		return false, mapStoreError(err)
	}
	return wasBlocked, nil
}

// ListBlockedBuyers returns paginated buyers blocked by the authenticated seller's shop (UC-S09).
func (s *ChatService) ListBlockedBuyers(ctx context.Context, claims *auth.Claims, page, pageSize int32) (store.ListBlockedBuyersResult, error) {
	shopID, err := requireSellerShopID(claims)
	if err != nil {
		return store.ListBlockedBuyersResult{}, err
	}
	res, err := s.store.ListBlockedBuyers(ctx, shopID, page, pageSize)
	if err != nil {
		return store.ListBlockedBuyersResult{}, mapStoreError(err)
	}
	return res, nil
}

// GetShopResponseStats returns public 30-day shop chat response rate & average first-response time (UC-S09/B21).
func (s *ChatService) GetShopResponseStats(ctx context.Context, shopID string) (store.ShopResponseStats, error) {
	shopID = strings.TrimSpace(shopID)
	if _, err := uuid.Parse(shopID); err != nil {
		return store.ShopResponseStats{}, fmt.Errorf("%w: shop_id must be a valid UUID", ErrInvalidArgument)
	}

	now := s.nowFn().UTC()
	if s.statsCacheTTL > 0 {
		s.statsMu.RLock()
		cached, ok := s.statsCache[shopID]
		s.statsMu.RUnlock()
		if ok && now.Before(cached.expiresAt) {
			return cached.stats, nil
		}
	}

	since := now.Add(-time.Duration(ResponseStatsWindowDays) * 24 * time.Hour)
	stats, err := s.store.GetShopResponseStats(ctx, shopID, since, ResponseStatsWindowDays)
	if err != nil {
		return store.ShopResponseStats{}, mapStoreError(err)
	}

	if s.statsCacheTTL > 0 {
		s.statsMu.Lock()
		if len(s.statsCache) >= maxResponseStatsCacheItems {
			s.statsCache = make(map[string]cachedResponseStats)
		}
		s.statsCache[shopID] = cachedResponseStats{
			stats:     stats,
			expiresAt: now.Add(s.statsCacheTTL),
		}
		s.statsMu.Unlock()
	}
	return stats, nil
}

// AdminListCaseMessages provides read-only paginated dispute chat access for staff with returns.read (UC-A05).
// Verifies the return case is open via OrderService.GetReturnRequest under the caller's JWT and never marks messages read.
func (s *ChatService) AdminListCaseMessages(
	ctx context.Context,
	claims *auth.Claims,
	returnID, pageToken string,
	pageSize int32,
) (*store.Conversation, store.ListMessagesResult, error) {
	if err := requireClaims(claims); err != nil {
		return nil, store.ListMessagesResult{}, err
	}
	if !auth.HasCapability(claims, auth.CapReturnsRead) {
		return nil, store.ListMessagesResult{}, ErrForbidden
	}
	returnID = strings.TrimSpace(returnID)
	if returnID == "" {
		return nil, store.ListMessagesResult{}, fmt.Errorf("%w: return_id is required", ErrInvalidArgument)
	}
	if s.returnReader == nil {
		return nil, store.ListMessagesResult{}, fmt.Errorf("%w: order client not configured", ErrServiceUnavailable)
	}

	retCase, err := s.returnReader.GetReturnRequest(ctx, returnID)
	if err != nil {
		return nil, store.ListMessagesResult{}, mapOrderClientError(err)
	}
	if !retCase.IsOpen() {
		return nil, store.ListMessagesResult{}, ErrCaseNotOpen
	}
	if retCase.BuyerID == "" || retCase.ShopID == "" {
		return nil, store.ListMessagesResult{}, ErrNotFound
	}

	conv, err := s.store.GetConversationByBuyerAndShop(ctx, retCase.BuyerID, retCase.ShopID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, store.ListMessagesResult{Messages: []store.Message{}}, nil
		}
		return nil, store.ListMessagesResult{}, mapStoreError(err)
	}

	res, err := s.store.ListMessages(ctx, store.ListMessagesInput{
		ConversationID: conv.ID,
		Before:         strings.TrimSpace(pageToken),
		Limit:          pageSize,
	})
	if err != nil {
		return nil, store.ListMessagesResult{}, mapStoreError(err)
	}
	return &conv, res, nil
}

// SupportListMessages lists messages in the conversation linked to an open support ticket assigned to claims (UC-AI12).
func (s *ChatService) SupportListMessages(
	ctx context.Context,
	claims *auth.Claims,
	ticketID, before, after string,
	limit int32,
) (store.Conversation, store.ListMessagesResult, error) {
	if err := requireClaims(claims); err != nil {
		return store.Conversation{}, store.ListMessagesResult{}, err
	}
	if !auth.HasCapability(claims, auth.CapSupportTicketsRead) {
		return store.Conversation{}, store.ListMessagesResult{}, ErrForbidden
	}

	conv, err := s.resolveAssignedSupportConversation(ctx, claims, ticketID)
	if err != nil {
		return store.Conversation{}, store.ListMessagesResult{}, err
	}
	res, err := s.store.ListMessages(ctx, store.ListMessagesInput{
		ConversationID: conv.ID,
		Before:         strings.TrimSpace(before),
		After:          strings.TrimSpace(after),
		Limit:          limit,
	})
	if err != nil {
		return store.Conversation{}, store.ListMessagesResult{}, mapStoreError(err)
	}
	return conv, res, nil
}

// SupportSendMessage persists a sender_role="support" message on the conversation linked to an open
// support ticket assigned to claims, fans it out via Hub/WS, and enqueues offline notification for the buyer (UC-AI12).
func (s *ChatService) SupportSendMessage(
	ctx context.Context,
	claims *auth.Claims,
	ticketID string,
	in SendMessageInput,
) (store.Message, error) {
	if err := requireClaims(claims); err != nil {
		return store.Message{}, err
	}
	if !auth.HasCapability(claims, auth.CapSupportTicketsWrite) {
		return store.Message{}, ErrForbidden
	}

	conv, err := s.resolveAssignedSupportConversation(ctx, claims, ticketID)
	if err != nil {
		return store.Message{}, err
	}

	rawMeta, err := parseMetadata(in.Metadata, in.MetadataJSON)
	if err != nil {
		return store.Message{}, err
	}

	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	body := strings.TrimSpace(in.Body)
	refID := strings.TrimSpace(in.RefID)
	meta := sanitizeClientMetadata(kind, rawMeta)

	switch kind {
	case store.KindText:
		if body == "" {
			return store.Message{}, fmt.Errorf("%w: text message body must not be empty", ErrInvalidArgument)
		}
		if utf8.RuneCountInString(body) > MaxBodyRunes {
			return store.Message{}, fmt.Errorf("%w: text body exceeds %d characters", ErrInvalidArgument, MaxBodyRunes)
		}
		if err := s.checkBannedKeyword(ctx, conv.ID, claims.UserID(), body); err != nil {
			return store.Message{}, err
		}
		if validator.DetectExternalContactWarning(body, s.siteRootDomain) {
			if meta == nil {
				meta = make(map[string]any)
			}
			meta["warning"] = "external_transaction_warning"
		}
	case store.KindImage:
		if body == "" {
			return store.Message{}, fmt.Errorf("%w: image message requires url in body", ErrInvalidArgument)
		}
		valRes, valErr := s.imgValidator.Validate(ctx, body, rawMeta)
		if valErr != nil {
			return store.Message{}, fmt.Errorf("%w: %w", ErrInvalidArgument, valErr)
		}
		if meta == nil {
			meta = make(map[string]any)
		}
		meta["content_type"] = valRes.ContentType
		meta["size_bytes"] = valRes.SizeBytes
	default:
		return store.Message{}, fmt.Errorf("%w: support messages only support text or image kind", ErrInvalidArgument)
	}

	now := s.nowFn().UTC()
	buildOutboxFn := s.makeOfflineOutboxBuilder(ctx, conv, store.RoleSupport)

	msg, created, err := s.store.CreateMessage(ctx, store.CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       claims.UserID(),
		SenderRole:     store.RoleSupport,
		Kind:           kind,
		Body:           body,
		RefID:          refID,
		Metadata:       meta,
		IsAutoReply:    false,
		ClientMsgID:    strings.TrimSpace(in.ClientMsgID),
		Now:            now,
		BuildOutboxFn:  buildOutboxFn,
	})
	if err != nil {
		return store.Message{}, mapStoreError(err)
	}
	if !created {
		return msg, nil
	}

	if buildOutboxFn != nil && s.outboxNotify != nil {
		s.outboxNotify()
	}
	if s.metrics != nil {
		s.metrics.MessagesTotal.WithLabelValues(msg.Kind, msg.SenderRole, "false").Inc()
	}
	s.publishMessage(ctx, conv, msg)
	return msg, nil
}

func (s *ChatService) resolveAssignedSupportConversation(
	ctx context.Context,
	claims *auth.Claims,
	ticketID string,
) (store.Conversation, error) {
	ticketID = strings.TrimSpace(ticketID)
	if ticketID == "" {
		return store.Conversation{}, fmt.Errorf("%w: ticket_id is required", ErrInvalidArgument)
	}
	if s.ticketReader == nil {
		return store.Conversation{}, fmt.Errorf("%w: assistant client not configured", ErrServiceUnavailable)
	}

	tk, err := s.ticketReader.GetSupportTicket(ctx, ticketID)
	if err != nil {
		return store.Conversation{}, mapAssistantClientError(err)
	}
	if !tk.IsOpen() {
		return store.Conversation{}, ErrSupportTicketClosed
	}
	if strings.TrimSpace(tk.AssignedTo) == "" || strings.TrimSpace(tk.AssignedTo) != claims.UserID() {
		return store.Conversation{}, ErrSupportTicketNotAssigned
	}
	if strings.TrimSpace(tk.ChatConversationID) == "" {
		return store.Conversation{}, ErrSupportTicketNoConv
	}

	conv, err := s.store.GetConversation(ctx, tk.ChatConversationID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Conversation{}, ErrSupportTicketNoConv
		}
		return store.Conversation{}, mapStoreError(err)
	}
	if (tk.UserID != "" && conv.BuyerID != tk.UserID) || (tk.ShopID != "" && conv.ShopID != tk.ShopID) {
		return store.Conversation{}, ErrForbidden
	}
	return conv, nil
}

func (s *ChatService) checkBannedKeyword(ctx context.Context, scopeID, actorID, text string) error {
	if s.bannedChecker == nil || strings.TrimSpace(text) == "" {
		return nil
	}
	blocked, reviewMatch, checkErr := s.bannedChecker.CheckBannedKeyword(ctx, text)
	if checkErr != nil {
		// ponytail: fail-open when product service is unavailable so chat stays operational;
		// surface degraded moderation via Warn log + chat_banned_keyword_checks_total{result="fail_open"}.
		s.log.WarnContext(ctx, "banned keyword check failed; failing open",
			slog.String("scope_id", scopeID),
			slog.String("error", checkErr.Error()),
		)
		if s.metrics != nil {
			s.metrics.BannedKeywordChecksTotal.WithLabelValues("fail_open").Inc()
		}
		return nil
	}
	if blocked {
		s.log.WarnContext(ctx, "chat content blocked by banned keyword rule",
			slog.String("scope_id", scopeID),
			slog.String("sender_id", actorID),
		)
		if s.metrics != nil {
			s.metrics.BannedKeywordChecksTotal.WithLabelValues("blocked").Inc()
		}
		return ErrBannedContent
	}
	if reviewMatch {
		// UC-A15 step 2 distinguishes BLOCK ("chặn") vs REVIEW ("chờ duyệt"). Realtime chat has no
		// moderator approval queue, so REVIEW-only matches are NOT blocked; track via metric only
		// without logging raw message content.
		if s.metrics != nil {
			s.metrics.BannedKeywordChecksTotal.WithLabelValues("review_match").Inc()
		}
		return nil
	}
	if s.metrics != nil {
		s.metrics.BannedKeywordChecksTotal.WithLabelValues("allowed").Inc()
	}
	return nil
}

func (s *ChatService) makeOfflineOutboxBuilder(ctx context.Context, conv store.Conversation, senderRole string) func(msg store.Message) *store.OutboxEventInput {
	if !s.outboxEnabled || s.isRecipientOnline(ctx, conv, senderRole) {
		return nil
	}
	recipientRole := store.RoleSeller
	if senderRole == store.RoleSeller || senderRole == store.RoleSupport {
		recipientRole = store.RoleBuyer
	}
	traceID := telemetry.TraceIDFromContext(ctx)
	carrier := map[string]string{}
	telemetry.InjectTraceHeaders(ctx, carrier)
	traceparent := carrier["traceparent"]
	return func(msg store.Message) *store.OutboxEventInput {
		payload, pErr := json.Marshal(events.MessageCreatedPayload{
			MessageID:        msg.ID,
			ConversationID:   conv.ID,
			Seq:              msg.Seq,
			ShopID:           conv.ShopID,
			BuyerID:          conv.BuyerID,
			SiteHost:         conv.SiteHost,
			SenderID:         msg.SenderID,
			SenderRole:       msg.SenderRole,
			RecipientRole:    recipientRole,
			Kind:             msg.Kind,
			Preview:          store.BuildMessagePreview(msg.Kind, msg.Body, msg.RefID),
			RecipientOffline: true,
			CreatedAt:        msg.CreatedAt.UTC().Format(time.RFC3339),
		})
		if pErr != nil {
			return nil
		}
		return &store.OutboxEventInput{
			AggregateType: "chat_conversation",
			AggregateID:   conv.ID,
			EventType:     events.SubjectMessageCreated,
			PayloadJSON:   payload,
			TraceID:       traceID,
			Traceparent:   traceparent,
		}
	}
}

func (s *ChatService) maybeSendAutoReply(ctx context.Context, conv store.Conversation, buyerMsg store.Message, now time.Time) *store.Message {
	if blocked, bErr := s.store.IsBuyerBlocked(ctx, conv.ShopID, conv.BuyerID); bErr != nil || blocked {
		return nil
	}
	cfg, err := s.store.GetAutoReplyConfig(ctx, conv.ShopID)
	if err != nil || !cfg.Enabled {
		return nil
	}

	replyText, trigger := selectAutoReply(cfg, buyerMsg, now)
	if replyText == "" {
		return nil
	}

	var claimed bool
	if trigger == "greeting" {
		claimed, err = s.store.ClaimGreetingSlot(ctx, conv.ID, now, GreetingWindow)
		if err != nil {
			s.log.WarnContext(ctx, "claim greeting slot failed", slog.String("conversation_id", conv.ID), slog.String("error", err.Error()))
			return nil
		}
	} else {
		cooldown := time.Duration(cfg.CooldownMinutes) * time.Minute
		claimed, err = s.store.ClaimAutoReplySlot(ctx, conv.ID, now, cooldown)
		if err != nil {
			s.log.WarnContext(ctx, "claim auto reply slot failed", slog.String("conversation_id", conv.ID), slog.String("error", err.Error()))
			return nil
		}
	}
	if !claimed {
		return nil
	}

	autoMsg, created, err := s.store.CreateMessage(ctx, store.CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "shop:" + conv.ShopID,
		SenderRole:     store.RoleSeller,
		Kind:           store.KindText,
		Body:           replyText,
		Metadata:       map[string]any{"trigger": trigger},
		IsAutoReply:    true,
		Now:            now.Add(time.Millisecond),
	})
	if err != nil {
		s.log.WarnContext(ctx, "persist auto reply failed", slog.String("conversation_id", conv.ID), slog.String("error", err.Error()))
		return nil
	}
	if !created {
		return nil
	}

	if s.metrics != nil {
		s.metrics.MessagesTotal.WithLabelValues(autoMsg.Kind, autoMsg.SenderRole, "true").Inc()
	}
	s.publishMessage(ctx, conv, autoMsg)
	return &autoMsg
}

func selectAutoReply(cfg store.AutoReplyConfig, buyerMsg store.Message, now time.Time) (reply string, trigger string) {
	lowerBody := strings.ToLower(strings.TrimSpace(buyerMsg.Body))
	if lowerBody != "" {
		for _, rule := range cfg.KeywordRules {
			rText := strings.TrimSpace(rule.Reply)
			if rText == "" {
				continue
			}
			for _, kw := range rule.Keywords {
				k := strings.ToLower(strings.TrimSpace(kw))
				if k != "" && strings.Contains(lowerBody, k) {
					return rText, "keyword"
				}
			}
		}
	}

	if cfg.OfflineEnabled && strings.TrimSpace(cfg.OfflineMessage) != "" && isOutsideWorkHours(now, cfg.WorkStartHour, cfg.WorkEndHour, cfg.Timezone) {
		return strings.TrimSpace(cfg.OfflineMessage), "offline"
	}

	if g := strings.TrimSpace(cfg.GreetingMessage); g != "" {
		return g, "greeting"
	}

	return "", ""
}

func isOutsideWorkHours(now time.Time, startHour, endHour int32, tz string) bool {
	loc, err := time.LoadLocation(strings.TrimSpace(tz))
	if err != nil {
		loc, err = time.LoadLocation(DefaultShopTimezone)
		if err != nil {
			loc = time.FixedZone("ICT", 7*3600)
		}
	}
	h := int32(now.In(loc).Hour())
	if startHour == endHour {
		return false // 24h open
	}
	if startHour < endHour {
		return h < startHour || h >= endHour
	}
	// Overnight work window (e.g., 22..06): offline during [endHour, startHour).
	return h >= endHour && h < startHour
}

func (s *ChatService) publishMessage(ctx context.Context, conv store.Conversation, msg store.Message) {
	if s.pub == nil {
		return
	}
	frame, err := json.Marshal(struct {
		Type           string      `json:"type"`
		ConversationID string      `json:"conversation_id"`
		Message        WireMessage `json:"message"`
		InstanceID     string      `json:"instance_id"`
	}{
		Type:           hub.EventTypeMessage,
		ConversationID: conv.ID,
		Message:        ToWireMessage(msg),
		InstanceID:     s.pub.InstanceID(),
	})
	if err != nil {
		return
	}
	if err := s.pub.Publish(ctx, hub.Event{
		Type:       hub.EventTypeMessage,
		BuyerID:    conv.BuyerID,
		ShopID:     conv.ShopID,
		InstanceID: s.pub.InstanceID(),
		Frame:      frame,
	}); err != nil {
		s.log.WarnContext(ctx, "publish chat message event failed",
			slog.String("conversation_id", conv.ID),
			slog.String("seq", strconv.FormatInt(msg.Seq, 10)),
			slog.String("error", err.Error()),
		)
	}
}

func (s *ChatService) publishReadReceipt(ctx context.Context, conv store.Conversation, readerID, readerRole string, lastReadSeq int64) {
	if s.pub == nil {
		return
	}
	frame, err := json.Marshal(struct {
		Type           string `json:"type"`
		ConversationID string `json:"conversation_id"`
		ReaderID       string `json:"reader_id"`
		ReaderRole     string `json:"reader_role"`
		LastReadSeq    int64  `json:"last_read_seq"`
		InstanceID     string `json:"instance_id"`
	}{
		Type:           hub.EventTypeReadReceipt,
		ConversationID: conv.ID,
		ReaderID:       readerID,
		ReaderRole:     readerRole,
		LastReadSeq:    lastReadSeq,
		InstanceID:     s.pub.InstanceID(),
	})
	if err != nil {
		return
	}
	if err := s.pub.Publish(ctx, hub.Event{
		Type:       hub.EventTypeReadReceipt,
		BuyerID:    conv.BuyerID,
		ShopID:     conv.ShopID,
		InstanceID: s.pub.InstanceID(),
		Frame:      frame,
	}); err != nil {
		s.log.WarnContext(ctx, "publish read receipt event failed",
			slog.String("conversation_id", conv.ID),
			slog.String("error", err.Error()),
		)
	}
}

func (s *ChatService) isRecipientOnline(ctx context.Context, conv store.Conversation, senderRole string) bool {
	if s.presence == nil {
		return false
	}
	if senderRole == store.RoleBuyer {
		return s.presence.IsShopOnline(ctx, conv.ShopID)
	}
	return s.presence.IsUserOnline(ctx, conv.BuyerID)
}

func requireClaims(claims *auth.Claims) error {
	if claims == nil || strings.TrimSpace(claims.UserID()) == "" || claims.Service != "" {
		return ErrUnauthenticated
	}
	return nil
}

func requireSellerShopID(claims *auth.Claims) (string, error) {
	if err := requireClaims(claims); err != nil {
		return "", err
	}
	shopID := strings.TrimSpace(claims.ShopID)
	if shopID == "" || !strings.EqualFold(claims.Role, auth.RoleSeller) {
		return "", ErrForbidden
	}
	return shopID, nil
}

func mapOrderClientError(err error) error {
	switch {
	case errors.Is(err, orderclient.ErrReturnNotFound):
		return ErrNotFound
	case errors.Is(err, orderclient.ErrPermissionDenied):
		return ErrForbidden
	case errors.Is(err, orderclient.ErrUnauthenticated):
		return ErrUnauthenticated
	case errors.Is(err, orderclient.ErrInvalidArgument):
		return fmt.Errorf("%w: %w", ErrInvalidArgument, err)
	default:
		return err
	}
}

func mapAssistantClientError(err error) error {
	switch {
	case errors.Is(err, assistantclient.ErrTicketNotFound):
		return ErrNotFound
	case errors.Is(err, assistantclient.ErrPermissionDenied):
		return ErrForbidden
	case errors.Is(err, assistantclient.ErrUnauthenticated):
		return ErrUnauthenticated
	case errors.Is(err, assistantclient.ErrInvalidArgument):
		return fmt.Errorf("%w: %w", ErrInvalidArgument, err)
	default:
		return err
	}
}

func callerRoleForConv(claims *auth.Claims, conv store.Conversation) string {
	if claims.UserID() == conv.BuyerID {
		return store.RoleBuyer
	}
	return store.RoleSeller
}

// sanitizeClientMetadata copies only strictly allowlisted client keys per message kind
// so callers cannot spoof server-owned metadata fields such as warning or warning_type (M-23).
func sanitizeClientMetadata(kind string, raw map[string]any) map[string]any {
	if len(raw) == 0 {
		return nil
	}
	var allowed []string
	switch kind {
	case store.KindImage:
		allowed = []string{"width", "height", "alt"}
	case store.KindProduct:
		allowed = []string{"name", "slug", "price_vnd", "priceVnd", "image"}
	case store.KindOrder:
		allowed = []string{"order_code", "orderCode", "status", "total_vnd"}
	default:
		// KindText and unknown kinds accept no client-supplied metadata.
		return nil
	}
	var out map[string]any
	for _, key := range allowed {
		if val, ok := raw[key]; ok {
			if out == nil {
				out = make(map[string]any, len(allowed))
			}
			out[key] = val
		}
	}
	return out
}

func parseMetadata(metaMap map[string]any, metaJSON string) (map[string]any, error) {
	if len(metaMap) > 0 {
		encoded, err := json.Marshal(metaMap)
		if err != nil {
			return nil, fmt.Errorf("%w: invalid metadata: %w", ErrInvalidArgument, err)
		}
		if len(encoded) > MaxMetadataBytes {
			return nil, fmt.Errorf("%w: metadata exceeds %d bytes", ErrInvalidArgument, MaxMetadataBytes)
		}
		out := make(map[string]any, len(metaMap))
		for k, v := range metaMap {
			out[k] = v
		}
		return out, nil
	}

	trimmed := strings.TrimSpace(metaJSON)
	if trimmed == "" || trimmed == "{}" {
		return nil, nil
	}
	if len(trimmed) > MaxMetadataBytes {
		return nil, fmt.Errorf("%w: metadata_json exceeds %d bytes", ErrInvalidArgument, MaxMetadataBytes)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return nil, fmt.Errorf("%w: metadata_json must be a valid JSON object", ErrInvalidArgument)
	}
	return parsed, nil
}

func mapStoreError(err error) error {
	switch {
	case errors.Is(err, store.ErrNotFound):
		return fmt.Errorf("%w: %w", ErrNotFound, err)
	case errors.Is(err, store.ErrInvalidCursor), errors.Is(err, store.ErrInvalidArgument):
		return fmt.Errorf("%w: %w", ErrInvalidArgument, err)
	default:
		return err
	}
}
