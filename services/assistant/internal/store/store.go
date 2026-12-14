package store

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"
)

// ErrNotFound is returned when a requested record does not exist.
var ErrNotFound = errors.New("record not found")

// ErrConversationOwnershipMismatch is returned by EnsureConversation when the requested
// conversation ID already exists under a different user_id or shop_id.
var ErrConversationOwnershipMismatch = errors.New("conversation belongs to another user or shop")

// ErrTicketClosed is returned by UpdateHandoffTicket when the target ticket is already closed (M-24).
var ErrTicketClosed = errors.New("handoff ticket is closed")

// ErrTicketStatusConflict is returned by UpdateHandoffTicket when OnlyIfStatuses is set
// and the ticket's current status does not match any allowed status.
var ErrTicketStatusConflict = errors.New("handoff ticket status precondition not met")

// ErrReplySuggestionOwnershipMismatch is returned when a seller tries to record feedback
// on a reply suggestion belonging to a different shop.
var ErrReplySuggestionOwnershipMismatch = errors.New("reply suggestion belongs to another shop")

// MaxHandoffListPage caps pagination depth to prevent unbounded OFFSET scans (M-24).
const MaxHandoffListPage = 1000

// Conversation represents an AI assistant conversation thread.
type Conversation struct {
	ID        string    `json:"id"`
	UserID    string    `json:"user_id"`
	ShopID    string    `json:"shop_id"`
	IsPreview bool      `json:"is_preview"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// Message represents a persisted, PII-redacted turn in a conversation.
type Message struct {
	ID               string          `json:"id"`
	ConversationID   string          `json:"conversation_id"`
	Role             string          `json:"role"`
	Content          string          `json:"content"`
	ToolCallsJSON    json.RawMessage `json:"tool_calls_json,omitempty"`
	RetrievedIDsJSON json.RawMessage `json:"retrieved_ids_json,omitempty"`
	CreatedAt        time.Time       `json:"created_at"`
}

// Feedback records buyer/seller helpfulness feedback on an assistant response.
type Feedback struct {
	ID             string    `json:"id"`
	ConversationID string    `json:"conversation_id"`
	MessageID      string    `json:"message_id"`
	UserID         string    `json:"user_id"`
	Helpful        bool      `json:"helpful"`
	Comment        string    `json:"comment"`
	PromptVersion  string    `json:"prompt_version,omitempty"`
	Model          string    `json:"model,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
}

// FeedbackQualityBucket aggregates assistant feedback grouped by (prompt_version, model) (UC-AI13).
type FeedbackQualityBucket struct {
	PromptVersion  string
	Model          string
	TotalFeedback  int64
	HelpfulCount   int64
	UnhelpfulCount int64
}

// Review stores a product review synced for batch AI summarization.
type Review struct {
	ID        string    `json:"id"`
	ProductID string    `json:"product_id"`
	ShopID    string    `json:"shop_id"`
	Rating    int       `json:"rating"`
	Comment   string    `json:"comment"`
	CreatedAt time.Time `json:"created_at"`
}

// ReviewSummary stores a cached AI-generated pros/cons summary for a product.
type ReviewSummary struct {
	ProductID     string    `json:"product_id"`
	ShopID        string    `json:"shop_id"`
	ReviewCount   int       `json:"review_count"`
	AverageRating float64   `json:"average_rating"`
	Summary       string    `json:"summary"`
	Pros          []string  `json:"pros"`
	Cons          []string  `json:"cons"`
	UpdatedAt     time.Time `json:"updated_at"`
}

// HandoffTicket records an escalation from AI assistant to a human support agent.
type HandoffTicket struct {
	ID                 string     `json:"id"`
	UserID             string     `json:"user_id"`
	ShopID             string     `json:"shop_id"`
	ConversationID     string     `json:"conversation_id"`
	ChatConversationID string     `json:"chat_conversation_id"`
	Reason             string     `json:"reason"`
	Summary            string     `json:"summary"`
	Status             string     `json:"status"`
	AssignedTo         string     `json:"assigned_to"`
	ResolutionNote     string     `json:"resolution_note"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
	FirstResponseAt    *time.Time `json:"first_response_at,omitempty"`
	ClosedAt           *time.Time `json:"closed_at,omitempty"`
}

// ListHandoffTicketsFilter configures pagination and filters for the CSKH ticket queue (UC-AI12).
type ListHandoffTicketsFilter struct {
	Status     string
	ShopID     string
	AssignedTo string
	Page       int
	PageSize   int
}

// UpdateHandoffTicketInput carries validated field updates for a CSKH handoff ticket.
type UpdateHandoffTicketInput struct {
	ID                string
	Status            string
	AssignedTo        string
	HasAssignedTo     bool
	ActorID           string
	AutoClaimActorID  string
	ResolutionNote    string
	HasResolutionNote bool
	UpdatedAt         time.Time
	FirstResponseAt   *time.Time
	ClosedAt          *time.Time
	ClearClosedAt     bool
	OnlyIfStatuses    []string
}

// Canonical handoff ticket outbox event types (UC-AI12).
const (
	EventHandoffCreated  = "assistant.handoff.created"
	EventHandoffAssigned = "assistant.handoff.assigned"
	EventHandoffClosed   = "assistant.handoff.closed"
)

// OutboxEvent represents a row in assistant_db.outbox_events awaiting JetStream publication.
type OutboxEvent struct {
	ID            string
	Seq           int64
	AggregateType string
	AggregateID   string
	EventType     string
	PayloadJSON   json.RawMessage
	TraceID       string
	Traceparent   string
	Attempts      int32
	LastError     string
	CreatedAt     time.Time
}

// UsageLog records token consumption, integer VND cost, latency, and guardrail blocks.
type UsageLog struct {
	ID                       string    `json:"id"`
	TraceID                  string    `json:"trace_id"`
	UserID                   string    `json:"user_id"`
	ShopID                   string    `json:"shop_id"`
	ConversationID           string    `json:"conversation_id,omitempty"`
	Endpoint                 string    `json:"endpoint"`
	Model                    string    `json:"model"`
	InputTokens              int       `json:"input_tokens"`
	CacheCreationInputTokens int       `json:"cache_creation_input_tokens"`
	CacheReadInputTokens     int       `json:"cache_read_input_tokens"`
	OutputTokens             int       `json:"output_tokens"`
	CostVND                  int64     `json:"cost_vnd"`
	LatencyMs                int64     `json:"latency_ms"`
	TTFTMs                   int64     `json:"ttft_ms"`
	CacheHit                 bool      `json:"cache_hit"`
	BlockedReason            string    `json:"blocked_reason"`
	CreatedAt                time.Time `json:"created_at"`
}

// ShopAssistantSettings holds per-shop AI assistant feature toggles (UC-AI10).
type ShopAssistantSettings struct {
	ShopID              string    `json:"shop_id"`
	SuggestReplyEnabled bool      `json:"suggest_reply_enabled"`
	UpdatedAt           time.Time `json:"updated_at"`
}

// ReplySuggestionRecord tracks one SuggestReply generation and its seller adoption outcome (UC-AI10).
type ReplySuggestionRecord struct {
	ID               string     `json:"id"`
	ShopID           string     `json:"shop_id"`
	UserID           string     `json:"user_id"`
	ConversationID   string     `json:"conversation_id"`
	SuggestionCount  int        `json:"suggestion_count"`
	Outcome          string     `json:"outcome"`
	SelectedOptionID string     `json:"selected_option_id"`
	CreatedAt        time.Time  `json:"created_at"`
	DecidedAt        *time.Time `json:"decided_at,omitempty"`
}

// ReplySuggestionStats aggregates per-shop reply suggestion adoption metrics (UC-AI10).
type ReplySuggestionStats struct {
	ShopID           string  `json:"shop_id"`
	TotalSuggestions int64   `json:"total_suggestions"`
	AcceptedCount    int64   `json:"accepted_count"`
	EditedCount      int64   `json:"edited_count"`
	DismissedCount   int64   `json:"dismissed_count"`
	AdoptionRatePct  float64 `json:"adoption_rate_pct"`
}

// PolicyDoc represents an admin-managed Markdown policy document persisted in assistant_policy_docs (UC-AI11).
type PolicyDoc struct {
	Slug         string    `json:"slug"`
	Title        string    `json:"title"`
	BodyMarkdown string    `json:"body_markdown"`
	UpdatedBy    string    `json:"updated_by"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// ShopAssistantProfile stores per-shop AI assistant storefront configuration and admin controls.
type ShopAssistantProfile struct {
	ShopID              string    `json:"shop_id"`
	Enabled             bool      `json:"enabled"`
	DisplayName         string    `json:"display_name"`
	Greeting            string    `json:"greeting"`
	Tone                string    `json:"tone"`
	StarterPrompts      []string  `json:"starter_prompts"`
	HandoffPresetTopics []string  `json:"handoff_preset_topics"`
	HandoffCustomTopics []string  `json:"handoff_custom_topics"`
	DailyCostLimitVND   int64     `json:"daily_cost_limit_vnd"`
	KnowledgeDisabled   bool      `json:"knowledge_disabled"`
	UpdatedAt           time.Time `json:"updated_at"`
}

// ShopKnowledgeItem stores one seller-authored FAQ item for a shop's AI assistant.
type ShopKnowledgeItem struct {
	ID        string    `json:"id"`
	ShopID    string    `json:"shop_id"`
	Category  string    `json:"category"`
	Question  string    `json:"question"`
	Answer    string    `json:"answer"`
	Enabled   bool      `json:"enabled"`
	Position  int       `json:"position"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// ListShopConversationsFilter configures seller conversation transcript list queries.
type ListShopConversationsFilter struct {
	ShopID   string
	Filter   string // "" | "handed_off" | "disliked" | "blocked"
	Since    time.Time
	Page     int
	PageSize int
}

// ShopConversationSummary summarizes one buyer-assistant conversation for the seller console.
type ShopConversationSummary struct {
	ID                 string
	UserID             string
	ShopID             string
	FirstQuestion      string
	MessageCount       int32
	HandedOff          bool
	TicketID           string
	TicketStatus       string
	ChatConversationID string
	TicketCreatedAt    time.Time
	Disliked           bool
	Blocked            bool
	StartedAt          time.Time
	LastMessageAt      time.Time
}

// ShopConversationStats aggregates seller-level assistant stats over the requested time window.
type ShopConversationStats struct {
	Conversations int64
	HandedOff     int64
	FeedbackTotal int64
	Helpful       int64
	Blocked       int64
}

// AdminShopUsageFilter configures admin per-shop usage/cost queries.
type AdminShopUsageFilter struct {
	Since      time.Time
	TodayStart time.Time
	Page       int
	PageSize   int
}

// ShopAssistantUsageRow holds aggregated admin usage, cost, and safety stats for one shop.
type ShopAssistantUsageRow struct {
	ShopID            string
	Conversations     int64
	Requests          int64
	CostVND           int64
	TodayCostVND      int64
	DailyCostLimitVND int64
	FeedbackTotal     int64
	DislikedCount     int64
	Blocked           int64
	KnowledgeItems    int32
	KnowledgeDisabled bool
}

// OutboxProcessOptions supplies lease/retry/error-classification hooks from the NATS relay
// so internal/store stays decoupled from NATS transport packages (keeping evals/assistant clean).
type OutboxProcessOptions struct {
	Lease            time.Duration
	PublishTimeout   time.Duration
	PoisonLogAttempt int32
	IsInfraError     func(error) bool
	RetryBackoff     func(attempts int32) time.Duration
}

// Store persists AI assistant state, PII-redacted evaluation logs, review summaries, and idempotency keys.
type Store interface {
	EnsureConversation(ctx context.Context, conv Conversation) (Conversation, error)
	GetConversation(ctx context.Context, id string) (*Conversation, error)
	GetConversationByMessageID(ctx context.Context, messageID string) (*Conversation, error)
	SaveMessage(ctx context.Context, msg Message) error
	ListMessages(ctx context.Context, conversationID string, limit int) ([]Message, error)
	CountConversationUserMessages(ctx context.Context, conversationID string) (int, error)
	SaveFeedback(ctx context.Context, fb Feedback) error
	GetFeedbackQualityStats(ctx context.Context, from, to time.Time) ([]FeedbackQualityBucket, error)
	UpsertReviews(ctx context.Context, reviews []Review) error
	ListReviewsByProduct(ctx context.Context, productID string) ([]Review, error)
	GetReviewSummary(ctx context.Context, productID string) (*ReviewSummary, error)
	UpsertReviewSummary(ctx context.Context, summary ReviewSummary) error
	SaveHandoffTicket(ctx context.Context, ticket HandoffTicket) error
	GetHandoffTicket(ctx context.Context, id string) (*HandoffTicket, error)
	FindRecentOpenHandoffTicket(ctx context.Context, userID, shopID string, since time.Time) (*HandoffTicket, error)
	ListHandoffTickets(ctx context.Context, filter ListHandoffTicketsFilter) ([]HandoffTicket, int, error)
	UpdateHandoffTicket(ctx context.Context, in UpdateHandoffTicketInput) (*HandoffTicket, error)
	GetShopAssistantSettings(ctx context.Context, shopID string) (ShopAssistantSettings, error)
	UpsertShopAssistantSettings(ctx context.Context, settings ShopAssistantSettings) (ShopAssistantSettings, error)
	SaveReplySuggestion(ctx context.Context, rec ReplySuggestionRecord) error
	RecordReplySuggestionOutcome(ctx context.Context, id, shopID, outcome, selectedOptionID string, decidedAt time.Time) (ReplySuggestionRecord, bool, error)
	GetReplySuggestionStats(ctx context.Context, shopID string, since *time.Time) (ReplySuggestionStats, error)
	ListPolicyDocs(ctx context.Context) ([]PolicyDoc, error)
	UpsertPolicyDoc(ctx context.Context, doc PolicyDoc) (saved PolicyDoc, created bool, err error)
	DeletePolicyDoc(ctx context.Context, slug string) error
	SaveUsageLog(ctx context.Context, log UsageLog) error
	GetShopAssistantProfile(ctx context.Context, shopID string) (ShopAssistantProfile, []ShopKnowledgeItem, error)
	ReplaceShopAssistantProfile(ctx context.Context, profile ShopAssistantProfile, knowledge []ShopKnowledgeItem) (ShopAssistantProfile, []ShopKnowledgeItem, error)
	ListShopKnowledge(ctx context.Context, shopID string, enabledOnly bool) ([]ShopKnowledgeItem, error)
	UpdateShopAssistantControls(ctx context.Context, shopID string, dailyCostLimitVND int64, knowledgeDisabled bool, updatedAt time.Time) (ShopAssistantProfile, error)
	ListShopConversations(ctx context.Context, filter ListShopConversationsFilter) ([]ShopConversationSummary, int, ShopConversationStats, error)
	GetShopConversationDetail(ctx context.Context, conversationID string) (*Conversation, *ShopConversationSummary, []Message, map[string]string, error)
	AdminListShopAssistantUsage(ctx context.Context, filter AdminShopUsageFilter) ([]ShopAssistantUsageRow, int, error)
	IsEventProcessed(ctx context.Context, eventID string) (bool, error)
	MarkEventProcessed(ctx context.Context, eventID, subject string) (inserted bool, err error)
	ProcessPendingOutbox(ctx context.Context, limit int32, opts OutboxProcessOptions, publishFn func(ctx context.Context, ev OutboxEvent) error) (int, error)
	Ping(ctx context.Context) error
}

var (
	reBearerToken = regexp.MustCompile(`(?i)\bbearer\s+[A-Za-z0-9._\-~+/]+=*`)
	reJWTToken    = regexp.MustCompile(`\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b`)
	reAPIKey      = regexp.MustCompile(`\b(?:sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{16,}|pa-[A-Za-z0-9_-]{12,})\b`)
	reEmail       = regexp.MustCompile(`(?i)[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}`)
	reVNPhone     = regexp.MustCompile(`(?:^|[^0-9A-Za-z])((?:\+84|84|0)[.\-\s]?(?:3|5|7|8|9)(?:[.\-\s]?[0-9]){8})(?:[^0-9A-Za-z]|$)`)
	reVNIDCard    = regexp.MustCompile(`(?i)\b(?:cccd|cmnd|căn\s*cước|can\s*cuoc)\s*[:#]?\s*\d{9,12}\b`)
	reVNAddress   = regexp.MustCompile(`(?i)(địa\s*chỉ|dia\s*chi)\s*:\s*[^\n;]{6,120}`)
)

// RedactPII masks email addresses, Vietnamese phone numbers, national IDs, labeled
// street addresses, Bearer tokens, JWTs, and API keys before messages or comments are
// persisted or exported for evaluation (UC-AI13).
func RedactPII(text string) string {
	if text == "" {
		return ""
	}
	out := reBearerToken.ReplaceAllString(text, "Bearer [REDACTED_TOKEN]")
	out = reJWTToken.ReplaceAllString(out, "[REDACTED_JWT]")
	out = reAPIKey.ReplaceAllString(out, "[REDACTED_KEY]")
	out = reEmail.ReplaceAllString(out, "[REDACTED_EMAIL]")
	out = reVNIDCard.ReplaceAllString(out, "[REDACTED_ID]")
	out = reVNAddress.ReplaceAllString(out, "$1: [REDACTED_ADDRESS]")
	out = redactVNPhones(out)
	return out
}

func redactVNPhones(s string) string {
	for {
		loc := reVNPhone.FindStringSubmatchIndex(s)
		if loc == nil {
			return s
		}
		start, end := loc[2], loc[3]
		candidate := s[start:end]
		digits := digitsOnly(candidate)
		valid := (strings.HasPrefix(digits, "0") && len(digits) == 10) ||
			(strings.HasPrefix(digits, "84") && len(digits) == 11)
		if !valid {
			// Advance past this candidate by continuing on the remainder.
			return s[:end] + redactVNPhones(s[end:])
		}
		s = s[:start] + "[REDACTED_PHONE]" + s[end:]
	}
}

func digitsOnly(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] >= '0' && s[i] <= '9' {
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

// isGuardrailBlockedReason reports whether a usage log's blocked_reason represents
// a real guardrail/safety block (excluding technical LLM or parse failures).
func isGuardrailBlockedReason(reason string) bool {
	switch strings.ToLower(strings.TrimSpace(reason)) {
	case "", "llm_error", "llm_error_keyword_fallback", "invalid_response":
		return false
	default:
		return true
	}
}

func normalizeJSONArray(raw json.RawMessage) json.RawMessage {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return json.RawMessage("[]")
	}
	return raw
}
