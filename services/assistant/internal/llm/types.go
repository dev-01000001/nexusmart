package llm

import (
	"context"
	"encoding/json"
)

// Role constants for LLM conversation messages.
const (
	RoleUser      = "user"
	RoleAssistant = "assistant"
	RoleTool      = "tool"
)

// ThinkingBlock preserves an Anthropic thinking or redacted_thinking content block
// verbatim so multi-round tool loops can replay it intact ahead of text/tool_use.
type ThinkingBlock struct {
	Type      string `json:"type"` // "thinking" | "redacted_thinking"
	Thinking  string `json:"thinking,omitempty"`
	Signature string `json:"signature,omitempty"`
	Data      string `json:"data,omitempty"`
}

// Message represents a single turn in a conversation, including optional tool calls/results.
type Message struct {
	Role           string          `json:"role"`
	Content        string          `json:"content,omitempty"`
	ThinkingBlocks []ThinkingBlock `json:"thinking_blocks,omitempty"`
	ToolCalls      []ToolCall      `json:"tool_calls,omitempty"`
	ToolCallID     string          `json:"tool_call_id,omitempty"`
	ToolName       string          `json:"tool_name,omitempty"`
	IsError        bool            `json:"is_error,omitempty"`
	// Raw is an assistant turn exactly as the provider sent it. It is replayed in place of
	// Content, ThinkingBlocks and ToolCalls: Claude rejects a turn whose blocks moved.
	Raw json.RawMessage `json:"-"`
}

// ToolDefinition describes a callable function exposed to the LLM.
type ToolDefinition struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"input_schema"`
}

// ToolCall represents a tool invocation emitted by the LLM.
type ToolCall struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments"`
}

// ChatRequest is sent to Provider.StreamChat.
type ChatRequest struct {
	Model         string
	SystemPrompt  string
	SystemContext string
	Messages      []Message
	Tools         []ToolDefinition
	MaxTokens     int
	Temperature   float64
	ShopID        string
	UserRole      string
}

// EventType enumerates streaming event types from the LLM.
type EventType string

const (
	EventToken         EventType = "token"
	EventToolCall      EventType = "tool_call"
	EventThinkingBlock EventType = "thinking_block"
	EventStopReason    EventType = "stop_reason"
	// EventToolTurn comes last on a turn that calls tools and carries the turn for Message.Raw.
	EventToolTurn EventType = "tool_turn"
)

// StreamEvent is emitted incrementally while streaming a model turn.
type StreamEvent struct {
	Type          EventType
	Text          string
	ToolCall      *ToolCall
	ThinkingBlock *ThinkingBlock
	StopReason    string
	Raw           json.RawMessage
}

// Usage tracks token consumption and integer VND cost for an LLM call.
type Usage struct {
	InputTokens              int   `json:"input_tokens"`
	CacheCreationInputTokens int   `json:"cache_creation_input_tokens"`
	CacheReadInputTokens     int   `json:"cache_read_input_tokens"`
	OutputTokens             int   `json:"output_tokens"`
	TotalTokens              int   `json:"total_tokens"`
	CostVND                  int64 `json:"cost_vnd"`
}

// Add accumulates token counts and VND cost from other into u.
func (u *Usage) Add(other Usage) {
	u.InputTokens += other.InputTokens
	u.CacheCreationInputTokens += other.CacheCreationInputTokens
	u.CacheReadInputTokens += other.CacheReadInputTokens
	u.OutputTokens += other.OutputTokens
	u.TotalTokens += other.TotalTokens
	u.CostVND += other.CostVND
}

// ImageInput is one picture sent with a CompleteRequest. It must never be logged or cached.
type ImageInput struct {
	MediaType string // "image/jpeg" | "image/png" | "image/webp"
	Data      []byte
}

// CompleteRequest is used for single-shot structured generation tasks
// (review summary, product description, reply suggestion, handoff summary).
type CompleteRequest struct {
	Task         string // "review_summary" | "describe_product" | "suggest_seo" | "suggest_site_templates" | "suggest_reply" | "handoff_summary" | "describe_search_image"
	Model        string
	SystemPrompt string
	Prompt       string
	Metadata     map[string]any
	Image        *ImageInput // optional, sent ahead of Prompt in the user turn
	MaxTokens    int
	Temperature  float64
}

// CompleteResponse is returned by Provider.Complete.
type CompleteResponse struct {
	Text       string
	Usage      Usage
	StopReason string
}

// Provider abstracts LLM backends (`mock` or `anthropic`).
type Provider interface {
	Name() string
	StreamChat(ctx context.Context, req ChatRequest, onEvent func(StreamEvent) error) (Usage, error)
	Complete(ctx context.Context, req CompleteRequest) (CompleteResponse, error)
}

// EstimateCostVND computes integer VND cost from input/output token counts.
// When both unit rates are zero (e.g. mock provider), cost is always 0.
func EstimateCostVND(inputTokens, outputTokens int, inputVNDPer1K, outputVNDPer1K int64) int64 {
	if (inputTokens <= 0 && outputTokens <= 0) || (inputVNDPer1K <= 0 && outputVNDPer1K <= 0) {
		return 0
	}
	var inCost, outCost int64
	if inputTokens > 0 && inputVNDPer1K > 0 {
		inCost = (int64(inputTokens)*inputVNDPer1K + 999) / 1000
	}
	if outputTokens > 0 && outputVNDPer1K > 0 {
		outCost = (int64(outputTokens)*outputVNDPer1K + 999) / 1000
	}
	total := inCost + outCost
	if total <= 0 {
		total = 1
	}
	return total
}

// EstimateTokens approximates token count for Vietnamese/English UTF-8 text.
func EstimateTokens(text string) int {
	n := len([]rune(text))
	if n == 0 {
		return 0
	}
	tokens := (n + 2) / 3
	if tokens < 1 {
		return 1
	}
	return tokens
}
