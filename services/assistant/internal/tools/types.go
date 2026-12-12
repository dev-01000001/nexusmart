package tools

import (
	"context"

	"github.com/nexusmart/core/services/assistant/internal/llm"
)

// CallContext carries the verified end-user identity and raw JWT forwarded verbatim
// to Gateway APIs. Tools MUST NEVER escalate privileges or use a service token.
type CallContext struct {
	UserID       string
	UserRole     string // "", "buyer", "seller", "admin", "super_admin"
	SellerShopID string // From verified JWT claims only (never request body)
	ShopID       string // Storefront shop_id scoping product retrieval & handoff
	SiteHost     string // Optional storefront host for public /policies page lookup
	RawBearer    string // End-user Authorization Bearer token (empty if anonymous)
	Preview      bool   // Seller playground preview mode (simulates mutating/handoff tools)
}

// Result is returned by executing a tool.
type Result struct {
	Name                 string         `json:"name"`
	OK                   bool           `json:"ok"`
	RequiresAuth         bool           `json:"requires_auth,omitempty"`
	RequiresConfirmation bool           `json:"requires_confirmation,omitempty"`
	Error                string         `json:"error,omitempty"`
	ErrorCode            string         `json:"-"` // Internal failure classification (never serialized to SSE/LLM)
	Data                 map[string]any `json:"data,omitempty"`
	Private              bool           `json:"-"` // True if result contains user-private data (disables shared cache)
}

// Executor exposes context-filtered tool schemas and executes tool calls using CallContext.
type Executor interface {
	AllowedTools(cc CallContext) []llm.ToolDefinition
	Execute(ctx context.Context, cc CallContext, name string, args map[string]any) Result
}

// HandoffChatOpener is implemented by *Registry for the explicit user-triggered
// POST /api/v1/assistant/handoff flow (never exposed to the LLM tool loop).
type HandoffChatOpener interface {
	OpenHandoffChat(ctx context.Context, cc CallContext, reason, summary string) Result
}
