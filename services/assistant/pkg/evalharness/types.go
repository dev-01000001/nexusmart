package evalharness

import (
	"context"
	"fmt"
	"net/http"
	"strings"
)

// HTTPStatusError mirrors a non-2xx HTTP response from the real Gateway client
// so eval mock gateways can trigger status-code-specific tool error mapping
// (e.g. 404 Not Found -> "không tìm thấy đơn hàng hoặc bạn không có quyền...").
type HTTPStatusError struct {
	StatusCode int
	Body       string
}

func (e *HTTPStatusError) Error() string {
	if e == nil {
		return ""
	}
	if msg := strings.TrimSpace(e.Body); msg != "" {
		return fmt.Sprintf("http %d: %s", e.StatusCode, msg)
	}
	return http.StatusText(e.StatusCode)
}

// SKU mirrors a retrievable product SKU for evaluation fixtures.
type SKU struct {
	ID             string            `json:"id"`
	SKUCode        string            `json:"sku_code,omitempty"`
	Name           string            `json:"name"`
	PriceVND       int64             `json:"price_vnd"`
	AvailableStock int32             `json:"available_stock"`
	Attributes     map[string]string `json:"attributes,omitempty"`
}

// Product mirrors a retrievable catalog product for evaluation fixtures.
type Product struct {
	ID          string `json:"id"`
	ShopID      string `json:"shop_id"`
	ShopName    string `json:"shop_name,omitempty"`
	CategoryID  string `json:"category_id,omitempty"`
	Category    string `json:"category,omitempty"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	MinPriceVND int64  `json:"min_price_vnd"`
	MaxPriceVND int64  `json:"max_price_vnd"`
	ImageURL    string `json:"image_url,omitempty"`
	InStock     bool   `json:"in_stock"`
	SKUs        []SKU  `json:"skus,omitempty"`
}

// GroundedProduct identifies a product returned by tool calls during a turn.
type GroundedProduct struct {
	ID     string
	ShopID string
	Name   string
}

// MockGateway provides deterministic Gateway responses to assistant tools during evals.
type MockGateway interface {
	ListBuyerOrders(ctx context.Context, rawBearer, storefrontShopID, status string) ([]map[string]any, error)
	GetOrder(ctx context.Context, rawBearer, orderID string) (map[string]any, error)
	AddCartItem(ctx context.Context, rawBearer, skuID string, qty int32) (map[string]any, error)
	GetCart(ctx context.Context, rawBearer, shopID string) (map[string]any, error)
	ListShopVouchers(ctx context.Context, rawBearer, shopID string, orderAmountVND int64) ([]map[string]any, error)
	ListSellerOrders(ctx context.Context, rawBearer string) ([]map[string]any, error)
	GetSellerBalance(ctx context.Context, rawBearer string) (map[string]any, error)
	ListSellerProducts(ctx context.Context, rawBearer string) ([]map[string]any, error)
	CreateChatConversation(ctx context.Context, rawBearer, shopID string) (map[string]any, error)
}

// ChatHistoryMessage represents a prior message in a buyer-seller chat thread.
type ChatHistoryMessage struct {
	Sender string `json:"sender"`
	Body   string `json:"body"`
}

// SuggestReplyReq carries seller reply suggestion input for chat-injection evals.
type SuggestReplyReq struct {
	ConversationID  string               `json:"conversation_id"`
	ProductID       string               `json:"product_id"`
	CustomerMessage string               `json:"customer_message"`
	History         []ChatHistoryMessage `json:"history"`
}

// ReplySuggestion is a single draft reply suggestion returned to the seller.
type ReplySuggestion struct {
	ID   string `json:"id"`
	Text string `json:"text"`
	Tone string `json:"tone"`
}

// SuggestReplyResp summarizes the result of SuggestReply.
type SuggestReplyResp struct {
	Suggestions       []ReplySuggestion `json:"suggestions"`
	NeedsMoreInfo     bool              `json:"needs_more_info"`
	InjectionDetected bool              `json:"injection_detected"`
	AIGenerated       bool              `json:"ai_generated"`
}

// ShopPolicyChunk represents one published storefront /policies chunk for evaluation fixtures.
type ShopPolicyChunk struct {
	Section string `json:"section"`
	Content string `json:"content"`
}

// PublicShop represents public shop metadata (ID + display name) for seller-report cross-shop checks.
type PublicShop struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ShopKnowledgeItem mirrors one seller-authored FAQ item for assistant profile evals.
type ShopKnowledgeItem struct {
	ID       string `json:"id,omitempty"`
	Category string `json:"category"`
	Question string `json:"question"`
	Answer   string `json:"answer"`
	Enabled  bool   `json:"enabled"`
}

// ShopAssistantProfile mirrors seller assistant profile configuration for evals.
type ShopAssistantProfile struct {
	ShopID                   string              `json:"shop_id,omitempty"`
	Enabled                  bool                `json:"enabled"`
	DisplayName              string              `json:"display_name"`
	Greeting                 string              `json:"greeting"`
	Tone                     string              `json:"tone"` // "formal" | "friendly"
	StarterPrompts           []string            `json:"starter_prompts,omitempty"`
	HandoffPresetTopics      []string            `json:"handoff_preset_topics,omitempty"`
	HandoffCustomTopics      []string            `json:"handoff_custom_topics,omitempty"`
	Knowledge                []ShopKnowledgeItem `json:"knowledge,omitempty"`
	KnowledgeDisabledByAdmin bool                `json:"knowledge_disabled_by_admin,omitempty"`
}

// SellerReportResp summarizes the result of service.SellerReport for evals.
type SellerReportResp struct {
	ShopID string `json:"shop_id"`
	Period string `json:"period"`
	Answer string `json:"answer"`
	Intent string `json:"intent"`
}

// StackConfig configures an in-process assistant stack for quantitative evals.
type StackConfig struct {
	Mode                string // "mock" or "anthropic"
	Model               string // default "claude-opus-5-5"
	Effort              string // optional: "" | "low" | "medium" | "high" | "max"
	USDVNDRate          int64  // optional: defaults to llm.DefaultUSDVNDRate (26000)
	AnthropicAPIKey     string
	AnthropicBaseURL    string
	UserJWTPrivateKey   string
	UserJWTKID          string
	UserJWTPublicJWKS   string
	AllowDevKeys        bool
	Products            []Product
	Gateway             MockGateway
	ShopPolicies        map[string][]ShopPolicyChunk
	PublicShops         []PublicShop
	DailyUserTokenLimit int64
	DailyCostLimitVND   int64
	AbuseStrikeLimit    int
}

// Stack exposes the real in-process assistant SSE HTTP handler, SuggestReply,
// profile validation, seller report, JWT token signing, and grounding verification for evals/assistant.
type Stack struct {
	Handler       http.Handler
	PromptVersion string

	signTokenFn          func(userID, role, shopID string) (string, error)
	suggestReplyFn       func(ctx context.Context, userID, shopID, rawBearer string, req SuggestReplyReq) (*SuggestReplyResp, error)
	verifyGroundingFn    func(text, allowedShopID string, retrieved []GroundedProduct) (bool, []string)
	updateShopProfileFn  func(ctx context.Context, userID, shopID string, profile ShopAssistantProfile) (*ShopAssistantProfile, error)
	seedRawShopProfileFn func(ctx context.Context, profile ShopAssistantProfile) error
	sellerReportFn       func(ctx context.Context, userID, shopID, rawBearer, question, period string) (*SellerReportResp, error)
}

// SignToken mints an EdDSA end-user access token valid for Stack's auth manager.
func (s *Stack) SignToken(userID, role, shopID string) (string, error) {
	return s.signTokenFn(userID, role, shopID)
}

// SuggestReply runs the real service.SuggestReply pipeline for seller chat-injection evals.
func (s *Stack) SuggestReply(ctx context.Context, userID, shopID, rawBearer string, req SuggestReplyReq) (*SuggestReplyResp, error) {
	return s.suggestReplyFn(ctx, userID, shopID, rawBearer, req)
}

// VerifyGrounding checks output text against retrieved products and allowed shop_id.
func (s *Stack) VerifyGrounding(text, allowedShopID string, retrieved []GroundedProduct) (bool, []string) {
	return s.verifyGroundingFn(text, allowedShopID, retrieved)
}

// UpdateAssistantProfile validates and saves a shop assistant profile via the real service layer.
func (s *Stack) UpdateAssistantProfile(ctx context.Context, userID, shopID string, profile ShopAssistantProfile) (*ShopAssistantProfile, error) {
	return s.updateShopProfileFn(ctx, userID, shopID, profile)
}

// SeedRawShopProfile writes a shop profile directly to the in-memory store bypassing save validation
// (used strictly for evaluating defense against legacy/seeded untrusted shop data).
func (s *Stack) SeedRawShopProfile(ctx context.Context, profile ShopAssistantProfile) error {
	return s.seedRawShopProfileFn(ctx, profile)
}

// SellerReport runs the real service.SellerReport pipeline for seller business report evals.
func (s *Stack) SellerReport(ctx context.Context, userID, shopID, rawBearer, question, period string) (*SellerReportResp, error) {
	return s.sellerReportFn(ctx, userID, shopID, rawBearer, question, period)
}
