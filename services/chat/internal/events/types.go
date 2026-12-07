package events

import "encoding/json"

const (
	// SubjectMessageCreated is published on NEXUSMART when a human chat message is sent to an offline recipient (UC-B14).
	SubjectMessageCreated = "chat.message_created"
)

// Envelope mirrors docs/contracts.md §5 canonical NATS JetStream event format.
type Envelope struct {
	EventID    string          `json:"event_id"`
	EventType  string          `json:"event_type"`
	TraceID    string          `json:"trace_id"`
	OccurredAt string          `json:"occurred_at"`
	Payload    json.RawMessage `json:"payload"`
}

// MessageCreatedPayload is the canonical payload for chat.message_created.
type MessageCreatedPayload struct {
	MessageID        string `json:"message_id"`
	ConversationID   string `json:"conversation_id"`
	Seq              int64  `json:"seq"`
	ShopID           string `json:"shop_id"`
	BuyerID          string `json:"buyer_id"`
	SiteHost         string `json:"site_host,omitempty"`
	SenderID         string `json:"sender_id"`
	SenderRole       string `json:"sender_role"`
	RecipientRole    string `json:"recipient_role"`
	Kind             string `json:"kind"`
	Preview          string `json:"preview"`
	RecipientOffline bool   `json:"recipient_offline"`
	CreatedAt        string `json:"created_at"`
}
