package store

import (
	"context"
	"errors"
	"math"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	RoleBuyer   = "buyer"
	RoleSeller  = "seller"
	RoleSupport = "support"

	KindText    = "text"
	KindImage   = "image"
	KindProduct = "product"
	KindOrder   = "order"
	KindVoucher = "voucher"

	ScopeBuyer  = "buyer"
	ScopeSeller = "seller"

	DefaultPageSize     = 20
	MaxPageSize         = 100
	DefaultMessageLimit = 50
	MaxMessageLimit     = 100
	MaxPreviewRunes     = 120
)

var (
	ErrNotFound        = errors.New("chat record not found")
	ErrInvalidCursor   = errors.New("invalid pagination cursor")
	ErrInvalidArgument = errors.New("invalid store argument")
)

// Conversation represents a buyer-shop chat thread.
type Conversation struct {
	ID                    string
	BuyerID               string
	ShopID                string
	SiteHost              string
	LastMessageID         string
	LastMessageSeq        int64
	LastMessagePreview    string
	LastMessageSenderRole string
	LastHumanSenderRole   string
	LastMessageAt         *time.Time
	BuyerLastReadSeq      int64
	BuyerLastReadAt       *time.Time
	SellerLastReadSeq     int64
	SellerLastReadAt      *time.Time
	LastAutoReplyAt       *time.Time
	LastGreetingAt        *time.Time
	UnreadCount           int64
	CreatedAt             time.Time
	UpdatedAt             time.Time
}

// Message represents a single persisted chat message.
type Message struct {
	ID             string
	Seq            int64
	ConversationID string
	SenderID       string
	SenderRole     string
	Kind           string
	Body           string
	RefID          string
	Metadata       map[string]any
	IsAutoReply    bool
	ClientMsgID    string
	CreatedAt      time.Time
}

// KeywordRule defines a case-insensitive keyword auto-reply rule.
type KeywordRule struct {
	Keywords []string `json:"keywords"`
	Reply    string   `json:"reply"`
}

// QuickReply defines a reusable seller quick-reply template (UC-S09).
type QuickReply struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

// AutoReplyConfig stores a shop's auto-reply settings and quick-reply templates.
type AutoReplyConfig struct {
	ShopID          string
	Enabled         bool
	GreetingMessage string
	OfflineEnabled  bool
	OfflineMessage  string
	WorkStartHour   int32
	WorkEndHour     int32
	Timezone        string
	CooldownMinutes int32
	KeywordRules    []KeywordRule
	QuickReplies    []QuickReply
	UpdatedAt       time.Time
}

// DefaultAutoReplyConfig returns the default auto-reply configuration for a shop.
func DefaultAutoReplyConfig(shopID string) AutoReplyConfig {
	return AutoReplyConfig{
		ShopID:          shopID,
		Enabled:         false,
		WorkStartHour:   8,
		WorkEndHour:     22,
		Timezone:        "Asia/Ho_Chi_Minh",
		CooldownMinutes: 30,
		KeywordRules:    []KeywordRule{},
		QuickReplies:    []QuickReply{},
	}
}

// BlockedBuyer represents a buyer blocked from messaging a shop (UC-S09).
type BlockedBuyer struct {
	ShopID    string
	BuyerID   string
	Reason    string
	BlockedBy string
	CreatedAt time.Time
}

// BlockBuyerInput holds fields for blocking a buyer in a shop.
type BlockBuyerInput struct {
	ShopID    string
	BuyerID   string
	Reason    string
	BlockedBy string
	Now       time.Time
}

// ListBlockedBuyersResult holds a paginated list of blocked buyers for a shop.
type ListBlockedBuyersResult struct {
	Items []BlockedBuyer
	Total int64
}

// ShopResponseStats holds aggregated shop chat responsiveness metrics (UC-S09/B21). Only what the shop's own people
// write counts as a reply: not automatic replies, and not NexusMart support stepping in.
type ShopResponseStats struct {
	ShopID                  string
	ResponseRatePct         int32
	AvgFirstResponseSeconds int64
	WindowDays              int32
	ConversationsConsidered int32
}

// ListConversationsFilter filters conversations visible to a caller.
type ListConversationsFilter struct {
	UserID        string
	CallerShopID  string
	Scope         string // "", "buyer", or "seller"
	FilterShopID  string // optional explicit shop_id filter
	UnrepliedOnly bool
	Page          int32
	PageSize      int32
}

// ListConversationsResult returns paginated conversations and aggregate counts.
type ListConversationsResult struct {
	Conversations       []Conversation
	Total               int64
	TotalUnread         int64
	UnreadConversations int64
}

// OutboxEvent represents a persisted transactional outbox record for NATS JetStream relay.
type OutboxEvent struct {
	ID            string
	Seq           int64
	AggregateType string
	AggregateID   string
	EventType     string
	PayloadJSON   []byte
	TraceID       string
	Traceparent   string
	Attempts      int32
	LastError     string
	CreatedAt     time.Time
}

// OutboxEventInput holds fields to insert into outbox_events inside the message transaction.
type OutboxEventInput struct {
	AggregateType string
	AggregateID   string
	EventType     string
	PayloadJSON   []byte
	TraceID       string
	Traceparent   string
}

// CreateMessageInput describes a message to persist.
type CreateMessageInput struct {
	ConversationID string
	SenderID       string
	SenderRole     string
	Kind           string
	Body           string
	RefID          string
	Metadata       map[string]any
	IsAutoReply    bool
	ClientMsgID    string
	Now            time.Time
	// BuildOutboxFn is optionally invoked inside the same DB transaction after the message
	// is inserted (never called on idempotent duplicate retries) to enqueue an outbox event.
	BuildOutboxFn func(msg Message) *OutboxEventInput
}

// ListMessagesInput specifies cursor-paginated message retrieval.
type ListMessagesInput struct {
	ConversationID string
	Before         string
	After          string
	Limit          int32
}

// ListMessagesResult holds chronologically ordered (seq ASC) messages and cursor tokens.
type ListMessagesResult struct {
	Messages     []Message
	NextBefore   string
	LatestCursor string
	HasMore      bool
}

// ListMissedResult holds cross-conversation catch-up messages in chronological seq ASC order.
type ListMissedResult struct {
	Messages     []Message
	LatestCursor string
	HasMore      bool
}

// MarkReadResult holds the monotonically updated read cursor and remaining unread count.
type MarkReadResult struct {
	ConversationID string
	LastReadSeq    int64
	UnreadCount    int64
}

// Store defines the persistence contract for the chat service.
type Store interface {
	CreateOrGetConversation(ctx context.Context, buyerID, shopID, siteHost string) (Conversation, bool, error)
	GetConversation(ctx context.Context, conversationID string) (Conversation, error)
	GetConversationByBuyerAndShop(ctx context.Context, buyerID, shopID string) (Conversation, error)
	CountUnread(ctx context.Context, conversationID, viewerRole string) (int64, error)
	ListConversations(ctx context.Context, filter ListConversationsFilter) (ListConversationsResult, error)
	CreateMessage(ctx context.Context, in CreateMessageInput) (Message, bool, error)
	ListMessages(ctx context.Context, in ListMessagesInput) (ListMessagesResult, error)
	ListMissedMessages(ctx context.Context, userID, shopID, afterCursor string, limit int32) (ListMissedResult, error)
	MarkRead(ctx context.Context, conversationID, readerRole string, lastReadSeq int64, messageID string) (MarkReadResult, error)
	ClaimAutoReplySlot(ctx context.Context, conversationID string, now time.Time, cooldown time.Duration) (bool, error)
	ClaimGreetingSlot(ctx context.Context, conversationID string, now time.Time, window time.Duration) (bool, error)
	GetAutoReplyConfig(ctx context.Context, shopID string) (AutoReplyConfig, error)
	UpsertAutoReplyConfig(ctx context.Context, cfg AutoReplyConfig) (AutoReplyConfig, error)
	BlockBuyer(ctx context.Context, in BlockBuyerInput) (BlockedBuyer, bool, error)
	UnblockBuyer(ctx context.Context, shopID, buyerID string) (bool, error)
	ListBlockedBuyers(ctx context.Context, shopID string, page, pageSize int32) (ListBlockedBuyersResult, error)
	IsBuyerBlocked(ctx context.Context, shopID, buyerID string) (bool, error)
	GetShopResponseStats(ctx context.Context, shopID string, since time.Time, windowDays int32) (ShopResponseStats, error)
	ProcessPendingOutbox(ctx context.Context, limit int32, publishFn func(ctx context.Context, ev OutboxEvent) error) (int, error)
}

// BuildMessagePreview generates a bounded conversation preview snippet from a message.
func BuildMessagePreview(kind, body, refID string) string {
	trimmed := strings.TrimSpace(body)
	switch kind {
	case KindImage:
		return "[Hình ảnh]"
	case KindProduct:
		if trimmed != "" {
			return truncateRunes(trimmed, MaxPreviewRunes)
		}
		if strings.TrimSpace(refID) != "" {
			return "[Sản phẩm] " + strings.TrimSpace(refID)
		}
		return "[Sản phẩm]"
	case KindOrder:
		if trimmed != "" {
			return truncateRunes(trimmed, MaxPreviewRunes)
		}
		if strings.TrimSpace(refID) != "" {
			return "[Đơn hàng] " + strings.TrimSpace(refID)
		}
		return "[Đơn hàng]"
	case KindVoucher:
		if trimmed != "" {
			return truncateRunes("[Mã giảm giá] "+trimmed, MaxPreviewRunes)
		}
		return "[Mã giảm giá]"
	default:
		return truncateRunes(trimmed, MaxPreviewRunes)
	}
}

func truncateRunes(s string, maxRunes int) string {
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	if maxRunes <= 3 {
		return string(runes[:maxRunes])
	}
	return string(runes[:maxRunes-3]) + "..."
}

func normalizePagination(page, pageSize int32) (int32, int32) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = DefaultPageSize
	}
	if pageSize > MaxPageSize {
		pageSize = MaxPageSize
	}
	return page, pageSize
}

func normalizeMessageLimit(limit int32) int32 {
	if limit <= 0 {
		return DefaultMessageLimit
	}
	if limit > MaxMessageLimit {
		return MaxMessageLimit
	}
	return limit
}

func cloneMetadata(in map[string]any) map[string]any {
	if len(in) == 0 {
		return nil
	}
	out := make(map[string]any, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func computeResponseRatePct(repliedWithin24h, considered int32) int32 {
	if considered <= 0 || repliedWithin24h <= 0 {
		return 0
	}
	pct := int32(math.Round(float64(repliedWithin24h) * 100.0 / float64(considered)))
	if pct < 0 {
		return 0
	}
	if pct > 100 {
		return 100
	}
	return pct
}
