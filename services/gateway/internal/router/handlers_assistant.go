package router

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/propagation"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	defaultAssistantGRPCAddr = "assistant:50061"
	defaultAssistantHTTPURL  = "http://assistant:8091"
	defaultAssistantTimeout  = 30 * time.Second

	maxSearchImageBytes      = 1 << 20
	maxSearchImageCategories = 60
	// Each call costs LLM money and needs no sign-in, so it has its own per-IP limit.
	searchImageIPPerMin = 20
)

type assistantUpstreamOverride struct {
	client assistantv1.AssistantServiceClient
	sseURL string
}

var (
	assistantTestMu       sync.RWMutex
	assistantTestUpstream *assistantUpstreamOverride
)

// setAssistantTestUpstream installs a test AssistantServiceClient and/or SSE upstream URL
// for subsequent router.New calls, returning a restore function. Only intended for unit tests.
func setAssistantTestUpstream(client assistantv1.AssistantServiceClient, sseURL string) func() {
	assistantTestMu.Lock()
	prev := assistantTestUpstream
	assistantTestUpstream = &assistantUpstreamOverride{
		client: client,
		sseURL: sseURL,
	}
	assistantTestMu.Unlock()
	return func() {
		assistantTestMu.Lock()
		assistantTestUpstream = prev
		assistantTestMu.Unlock()
	}
}

type assistantHandler struct {
	serviceName    string
	timeout        time.Duration
	clients        *clients.Clients
	trustedProxies *middleware.TrustedProxies
	log            *slog.Logger

	overrideClient assistantv1.AssistantServiceClient
	overrideSSEURL string

	grpcOnce   sync.Once
	grpcClient assistantv1.AssistantServiceClient
	grpcErr    error

	sseOnce  sync.Once
	sseProxy http.Handler
	sseErr   error
}

type assistantUsageDTO struct {
	InputTokens  int32 `json:"input_tokens"`
	OutputTokens int32 `json:"output_tokens"`
	TotalTokens  int32 `json:"total_tokens"`
	CostVND      int64 `json:"cost_vnd"`
}

// mountAssistantRoutes attaches self-contained AI Assistant SSE and REST routes onto r.
// Explicit paths on r.Group are used rather than r.Route("/api/v1", ...) so existing API
// mounts in router.go are never shadowed.
func mountAssistantRoutes(r chi.Router, deps Dependencies) *assistantHandler {
	serviceName := deps.ServiceName
	if serviceName == "" {
		serviceName = "gateway"
	}

	timeout := defaultAssistantTimeout
	if deps.Clients != nil && deps.Clients.Timeout > timeout {
		timeout = deps.Clients.Timeout
	}

	ah := &assistantHandler{
		serviceName:    serviceName,
		timeout:        timeout,
		clients:        deps.Clients,
		trustedProxies: deps.TrustedProxies,
		log:            deps.Logger,
	}

	assistantTestMu.RLock()
	if assistantTestUpstream != nil {
		ah.overrideClient = assistantTestUpstream.client
		ah.overrideSSEURL = assistantTestUpstream.sseURL
	}
	assistantTestMu.RUnlock()

	// SSE chat route preserves http.Flusher, clears write deadline, enforces body & rate limits, and forwards end-user JWT when present.
	r.Group(func(sse chi.Router) {
		sse.Use(middleware.FlusherTraceMiddleware(serviceName))
		sse.Use(middleware.Recoverer(deps.Logger))
		if deps.RED != nil {
			sse.Use(deps.RED.HTTPMiddleware())
		}
		sse.Use(middleware.RequestLogger(deps.Logger, deps.TrustedProxies))
		sse.Use(middleware.MaxBodyBytes(httpx.MaxBodyBytes))
		sse.Use(middleware.RateLimitByIP(deps.RateLimiter, deps.RateLimitIPPerMin, deps.Logger, deps.TrustedProxies, deps.RateLimitBFFPerMin))
		sse.Use(middleware.Auth(deps.AuthManager, deps.RevocationChecker, deps.Logger, false))
		sse.Use(middleware.RateLimitByUser(deps.RateLimiter, deps.RateLimitUserPerMin, deps.Logger))

		sse.Post("/api/v1/assistant/chat", ah.handleAssistantChatSSE)
	})

	// Public / optional-auth routes: review summary, assistant profile, search by photo.
	r.Group(func(pub chi.Router) {
		pub.Use(telemetry.HTTPMiddleware(serviceName))
		pub.Use(middleware.Recoverer(deps.Logger))
		if deps.RED != nil {
			pub.Use(deps.RED.HTTPMiddleware())
		}
		pub.Use(middleware.RequestLogger(deps.Logger, deps.TrustedProxies))
		pub.Use(middleware.MaxBodyBytes(httpx.MaxBodyBytes))
		pub.Use(middleware.RateLimitByIP(deps.RateLimiter, deps.RateLimitIPPerMin, deps.Logger, deps.TrustedProxies, deps.RateLimitBFFPerMin))
		pub.Use(middleware.Auth(deps.AuthManager, deps.RevocationChecker, deps.Logger, false))

		pub.Get("/api/v1/products/{id}/review-summary", ah.handleGetReviewSummary)
		pub.Get("/api/v1/assistant/shops/{shop_id}/profile", ah.handleGetPublicAssistantProfile)
		pub.With(
			middleware.RateLimitAuth(deps.RateLimiter, searchImageIPPerMin, deps.Logger, deps.TrustedProxies, "search_image"),
			middleware.RateLimitByUser(deps.RateLimiter, deps.RateLimitUserPerMin, deps.Logger),
		).Post("/api/v1/assistant/search-image", ah.handleSearchImage)
	})

	// Authenticated buyer & seller assistant routes.
	r.Group(func(authed chi.Router) {
		authed.Use(telemetry.HTTPMiddleware(serviceName))
		authed.Use(middleware.Recoverer(deps.Logger))
		if deps.RED != nil {
			authed.Use(deps.RED.HTTPMiddleware())
		}
		authed.Use(middleware.RequestLogger(deps.Logger, deps.TrustedProxies))
		authed.Use(middleware.MaxBodyBytes(httpx.MaxBodyBytes))
		authed.Use(middleware.RateLimitByIP(deps.RateLimiter, deps.RateLimitIPPerMin, deps.Logger, deps.TrustedProxies, deps.RateLimitBFFPerMin))
		authed.Use(middleware.Auth(deps.AuthManager, deps.RevocationChecker, deps.Logger, true))
		authed.Use(middleware.RateLimitByUser(deps.RateLimiter, deps.RateLimitUserPerMin, deps.Logger))

		authed.Post("/api/v1/assistant/handoff", ah.handleAssistantHandoff)
		authed.Post("/api/v1/assistant/feedback", ah.handleAssistantFeedback)
		// Same roles as POST /api/v1/shops/register, and no shop needed: it is asked before the shop exists.
		authed.With(middleware.RequireRoles("buyer", "seller", "admin", "super_admin")).
			Post("/api/v1/assistant/suggest-site-templates", ah.handleSuggestSiteTemplates)

		authed.Group(func(seller chi.Router) {
			seller.Use(middleware.RequireRoles("seller"))
			seller.Use(middleware.RequireSellerShop())

			seller.Post("/api/v1/seller/assistant/report", ah.handleSellerAssistantReport)
			seller.Post("/api/v1/seller/assistant/describe-product", ah.handleSellerDescribeProduct)
			seller.Post("/api/v1/seller/assistant/suggest-seo", ah.handleSellerSuggestSeo)
			seller.Post("/api/v1/seller/assistant/suggest-reply", ah.handleSellerSuggestReply)
			seller.Get("/api/v1/seller/assistant/settings", ah.handleSellerGetAssistantSettings)
			seller.Put("/api/v1/seller/assistant/settings", ah.handleSellerUpdateAssistantSettings)
			seller.Post("/api/v1/seller/assistant/suggest-reply/feedback", ah.handleSellerReplySuggestionFeedback)
			seller.Get("/api/v1/seller/assistant/suggest-reply/stats", ah.handleSellerReplySuggestionStats)
			seller.Get("/api/v1/seller/assistant/profile", ah.handleSellerGetAssistantProfile)
			seller.Put("/api/v1/seller/assistant/profile", ah.handleSellerUpdateAssistantProfile)
			seller.Get("/api/v1/seller/assistant/conversations", ah.handleSellerListAssistantConversations)
			seller.Get("/api/v1/seller/assistant/conversations/{id}", ah.handleSellerGetAssistantConversation)
			seller.Patch("/api/v1/seller/assistant/tickets/{id}", ah.handleSellerUpdateHandoffTicket)
		})
	})

	return ah
}

func (h *assistantHandler) client() (assistantv1.AssistantServiceClient, error) {
	if h.overrideClient != nil {
		return h.overrideClient, nil
	}
	h.grpcOnce.Do(func() {
		addr := env.EnvString("ASSISTANT_GRPC_ADDR", defaultAssistantGRPCAddr)
		conn, err := grpc.NewClient(
			addr,
			grpc.WithTransportCredentials(insecure.NewCredentials()),
			grpc.WithUnaryInterceptor(telemetry.GRPCUnaryClientInterceptor(h.serviceName)),
		)
		if err != nil {
			h.grpcErr = fmt.Errorf("init assistant grpc client (%s): %w", addr, err)
			return
		}
		h.grpcClient = assistantv1.NewAssistantServiceClient(conn)
	})
	return h.grpcClient, h.grpcErr
}

func (h *assistantHandler) outgoingCtx(ctx context.Context) (context.Context, context.CancelFunc) {
	timeout := h.timeout
	if timeout <= 0 {
		timeout = defaultAssistantTimeout
	}
	outCtx, cancel := context.WithTimeout(ctx, timeout)
	outCtx = auth.InjectOutgoingGRPC(outCtx, auth.RawTokenFromContext(ctx))
	if clientIP := clients.ClientIPFromContext(ctx); clientIP != "" {
		outCtx = metadata.AppendToOutgoingContext(outCtx, clients.MDClientIP, clientIP)
	}
	return outCtx, cancel
}

func (h *assistantHandler) sseReverseProxy() (http.Handler, error) {
	h.sseOnce.Do(func() {
		rawURL := strings.TrimSpace(h.overrideSSEURL)
		if rawURL == "" {
			rawURL = env.EnvString("ASSISTANT_HTTP_URL", defaultAssistantHTTPURL)
		}
		target, err := url.Parse(rawURL)
		if err != nil || (target.Scheme != "http" && target.Scheme != "https") || target.Host == "" {
			h.sseErr = fmt.Errorf("invalid assistant HTTP upstream url %q", rawURL)
			return
		}

		rp := &httputil.ReverseProxy{
			FlushInterval: -1,
			Rewrite: func(pr *httputil.ProxyRequest) {
				pr.SetURL(target)
				pr.Out.URL.Path = "/assistant/chat"
				pr.Out.URL.RawPath = ""
				pr.Out.URL.RawQuery = pr.In.URL.RawQuery
				pr.Out.Host = target.Host
				pr.SetXForwarded()
				if clientIP := h.trustedProxies.ClientIP(pr.In); clientIP != "" && clientIP != "unknown" {
					pr.Out.Header.Set("X-Forwarded-For", clientIP)
				} else {
					pr.Out.Header.Del("X-Forwarded-For")
				}
				pr.Out.Header.Del("X-Real-IP")

				// Identity travels ONLY inside the verified end-user Bearer JWT.
				pr.Out.Header.Del("X-User-Id")
				pr.Out.Header.Del("X-User-Role")
				pr.Out.Header.Del("X-Shop-Id")
				if rawAuth := auth.RawTokenFromContext(pr.In.Context()); rawAuth != "" {
					pr.Out.Header.Set("Authorization", rawAuth)
				} else {
					pr.Out.Header.Del("Authorization")
				}
				otel.GetTextMapPropagator().Inject(pr.In.Context(), propagation.HeaderCarrier(pr.Out.Header))
			},
			ModifyResponse: func(resp *http.Response) error {
				stripUpstreamSecurityHeaders(resp.Header)
				resp.Header.Set("X-Accel-Buffering", "no")
				if resp.Header.Get("Cache-Control") == "" {
					resp.Header.Set("Cache-Control", "no-cache")
				}
				return nil
			},
			ErrorHandler: func(w http.ResponseWriter, r *http.Request, proxyErr error) {
				var maxErr *http.MaxBytesError
				if errors.As(proxyErr, &maxErr) {
					httpx.WriteError(w, r, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "request body exceeds maximum allowed size")
					return
				}
				if h.log != nil {
					h.log.ErrorContext(r.Context(), "assistant SSE proxy error",
						slog.String("path", r.URL.Path),
						slog.String("error", proxyErr.Error()),
					)
				}
				httpx.WriteError(w, r, http.StatusBadGateway, "UPSTREAM_ERROR", "assistant stream unavailable")
			},
		}

		h.sseProxy = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			clearAssistantWriteDeadline(w)
			rp.ServeHTTP(w, r)
		})
	})
	return h.sseProxy, h.sseErr
}

func clearAssistantWriteDeadline(w http.ResponseWriter) {
	type unwrapper interface {
		Unwrap() http.ResponseWriter
	}
	type writeDeadliner interface {
		SetWriteDeadline(time.Time) error
	}
	cur := w
	for cur != nil {
		if wd, ok := cur.(writeDeadliner); ok {
			_ = wd.SetWriteDeadline(time.Time{})
			return
		}
		if u, ok := cur.(unwrapper); ok {
			cur = u.Unwrap()
			continue
		}
		return
	}
}

func (h *assistantHandler) handleAssistantChatSSE(w http.ResponseWriter, r *http.Request) {
	p, err := h.sseReverseProxy()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant SSE upstream not configured")
		return
	}
	p.ServeHTTP(w, r)
}

func (h *assistantHandler) handleAssistantHandoff(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ShopID         string `json:"shop_id"`
		ConversationID string `json:"conversation_id"`
		Reason         string `json:"reason"`
		Messages       []struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		} `json:"messages"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	msgs := make([]*assistantv1.ChatMessage, 0, len(body.Messages))
	for _, m := range body.Messages {
		msgs = append(msgs, &assistantv1.ChatMessage{
			Role:    m.Role,
			Content: m.Content,
		})
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.Handoff(ctx, &assistantv1.HandoffRequest{
		ShopId:         strings.TrimSpace(body.ShopID),
		ConversationId: strings.TrimSpace(body.ConversationID),
		Reason:         strings.TrimSpace(body.Reason),
		Messages:       msgs,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"ticket_id":             resp.GetTicketId(),
		"conversation_id":       resp.GetConversationId(),
		"shop_id":               resp.GetShopId(),
		"summary":               resp.GetSummary(),
		"status":                resp.GetStatus(),
		"within_business_hours": resp.GetWithinBusinessHours(),
		"estimated_response":    resp.GetEstimatedResponse(),
	})
}

func (h *assistantHandler) handleAssistantFeedback(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ConversationID string `json:"conversation_id"`
		MessageID      string `json:"message_id"`
		Helpful        bool   `json:"helpful"`
		Comment        string `json:"comment"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.SubmitFeedback(ctx, &assistantv1.SubmitFeedbackRequest{
		ConversationId: strings.TrimSpace(body.ConversationID),
		MessageId:      strings.TrimSpace(body.MessageID),
		Helpful:        body.Helpful,
		Comment:        strings.TrimSpace(body.Comment),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"ok": resp.GetOk()})
}

func (h *assistantHandler) handleSellerAssistantReport(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var body struct {
		Question string `json:"question"`
		Period   string `json:"period"`
	}
	if err := httpx.DecodeOptionalJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.SellerReport(ctx, &assistantv1.SellerReportRequest{
		Question: strings.TrimSpace(body.Question),
		Period:   strings.TrimSpace(body.Period),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	lowStock := make([]map[string]any, 0, len(resp.GetLowStock()))
	for _, ls := range resp.GetLowStock() {
		lowStock = append(lowStock, map[string]any{
			"product_id":    ls.GetProductId(),
			"product_name":  ls.GetProductName(),
			"variant_label": ls.GetVariantLabel(),
			"available":     ls.GetAvailable(),
		})
	}

	var prevMetrics any
	if pm := resp.GetPreviousMetrics(); pm != nil {
		prevMetrics = mapSellerReportMetrics(pm)
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"shop_id":               resp.GetShopId(),
		"period":                resp.GetPeriod(),
		"answer":                resp.GetAnswer(),
		"metrics":               mapSellerReportMetrics(resp.GetMetrics()),
		"usage":                 mapAssistantUsage(resp.GetUsage()),
		"intent":                resp.GetIntent(),
		"low_stock":             lowStock,
		"previous_metrics":      prevMetrics,
		"previous_period_label": resp.GetPreviousPeriodLabel(),
	})
}

func mapSellerReportMetrics(m *assistantv1.SellerReportMetrics) map[string]any {
	topProducts := make([]map[string]any, 0, len(m.GetTopProducts()))
	for _, tp := range m.GetTopProducts() {
		topProducts = append(topProducts, map[string]any{
			"product_id":   tp.GetProductId(),
			"product_name": tp.GetProductName(),
			"units_sold":   tp.GetUnitsSold(),
			"revenue_vnd":  tp.GetRevenueVnd(),
		})
	}
	return map[string]any{
		"total_orders":          m.GetTotalOrders(),
		"completed_orders":      m.GetCompletedOrders(),
		"cancelled_orders":      m.GetCancelledOrders(),
		"cancel_rate_pct":       m.GetCancelRatePct(),
		"gross_revenue_vnd":     m.GetGrossRevenueVnd(),
		"available_balance_vnd": m.GetAvailableBalanceVnd(),
		"pending_balance_vnd":   m.GetPendingBalanceVnd(),
		"top_products":          topProducts,
	}
}

func (h *assistantHandler) handleSellerDescribeProduct(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var body struct {
		Name       string            `json:"name"`
		Category   string            `json:"category"`
		Attributes map[string]string `json:"attributes"`
		PriceVND   int64             `json:"price_vnd"`
		Tone       string            `json:"tone"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.DescribeProduct(ctx, &assistantv1.DescribeProductRequest{
		Name:       strings.TrimSpace(body.Name),
		Category:   strings.TrimSpace(body.Category),
		Attributes: body.Attributes,
		PriceVnd:   body.PriceVND,
		Tone:       strings.TrimSpace(body.Tone),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	highlights := resp.GetHighlights()
	if highlights == nil {
		highlights = []string{}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"title_suggestion": resp.GetTitleSuggestion(),
		"description":      resp.GetDescription(),
		"highlights":       highlights,
		"ai_generated":     resp.GetAiGenerated(),
		"usage":            mapAssistantUsage(resp.GetUsage()),
	})
}

func (h *assistantHandler) handleSellerSuggestSeo(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var body struct {
		ShopName     string   `json:"shop_name"`
		PageTitle    string   `json:"page_title"`
		Summary      string   `json:"summary"`
		ProductNames []string `json:"product_names"`
		Keywords     []string `json:"keywords"`
		SeenTitles   []string `json:"seen_titles"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.SuggestSeo(ctx, &assistantv1.SuggestSeoRequest{
		ShopName:     body.ShopName,
		PageTitle:    body.PageTitle,
		Summary:      body.Summary,
		ProductNames: body.ProductNames,
		Keywords:     body.Keywords,
		SeenTitles:   body.SeenTitles,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	suggestions := make([]map[string]any, 0, len(resp.GetSuggestions()))
	for _, sug := range resp.GetSuggestions() {
		suggestions = append(suggestions, map[string]any{
			"title":       sug.GetTitle(),
			"description": sug.GetDescription(),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"suggestions":  suggestions,
		"ai_generated": resp.GetAiGenerated(),
		"usage":        mapAssistantUsage(resp.GetUsage()),
	})
}

func (h *assistantHandler) handleSuggestSiteTemplates(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ShopName        string   `json:"shop_name"`
		Description     string   `json:"description"`
		Style           string   `json:"style"`
		SeenTemplateIDs []string `json:"seen_template_ids"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.SuggestSiteTemplates(ctx, &assistantv1.SuggestSiteTemplatesRequest{
		ShopName:        body.ShopName,
		Description:     body.Description,
		Style:           body.Style,
		SeenTemplateIds: body.SeenTemplateIDs,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	suggestions := make([]map[string]any, 0, len(resp.GetSuggestions()))
	for _, sug := range resp.GetSuggestions() {
		suggestions = append(suggestions, map[string]any{
			"template_id":   sug.GetTemplateId(),
			"reason":        sug.GetReason(),
			"tagline":       sug.GetTagline(),
			"hero_title":    sug.GetHeroTitle(),
			"hero_subtitle": sug.GetHeroSubtitle(),
			"accent_color":  sug.GetAccentColor(),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"suggestions":  suggestions,
		"ai_generated": resp.GetAiGenerated(),
		"usage":        mapAssistantUsage(resp.GetUsage()),
	})
}

// handleSearchImage turns a photo into search phrases. The photo must never reach a log line.
func (h *assistantHandler) handleSearchImage(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ShopID      string `json:"shop_id"`
		ImageBase64 string `json:"image_base64"`
		Categories  []struct {
			Slug string `json:"slug"`
			Name string `json:"name"`
		} `json:"categories"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	shopID := strings.TrimSpace(body.ShopID)
	if uuid.Validate(shopID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "shop_id must be a valid UUID")
		return
	}
	if len(body.Categories) > maxSearchImageCategories {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", fmt.Sprintf("categories must have at most %d items", maxSearchImageCategories))
		return
	}
	image, err := base64.StdEncoding.DecodeString(body.ImageBase64)
	if err != nil || len(image) == 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "image_base64 must be a non-empty base64 image")
		return
	}
	if len(image) > maxSearchImageBytes {
		httpx.WriteError(w, r, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "image must be at most 1 MiB")
		return
	}
	switch http.DetectContentType(image) {
	case "image/jpeg", "image/png", "image/webp":
	default:
		httpx.WriteError(w, r, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "image must be JPEG, PNG or WebP")
		return
	}
	categories := make([]*assistantv1.SearchImageCategory, 0, len(body.Categories))
	for _, cat := range body.Categories {
		categories = append(categories, &assistantv1.SearchImageCategory{Slug: cat.Slug, Name: cat.Name})
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.DescribeSearchImage(ctx, &assistantv1.DescribeSearchImageRequest{
		ShopId:     shopID,
		Image:      image,
		Categories: categories,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	queries := resp.GetQueries()
	if queries == nil {
		queries = []string{}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"status":        resp.GetStatus(),
		"queries":       queries,
		"category_slug": resp.GetCategorySlug(),
		"usage":         mapAssistantUsage(resp.GetUsage()),
	})
}

func (h *assistantHandler) handleSellerSuggestReply(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var body struct {
		ConversationID  string `json:"conversation_id"`
		ProductID       string `json:"product_id"`
		CustomerMessage string `json:"customer_message"`
		History         []struct {
			Sender string `json:"sender"`
			Body   string `json:"body"`
		} `json:"history"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	history := make([]*assistantv1.ChatHistoryMessage, 0, len(body.History))
	for _, msg := range body.History {
		history = append(history, &assistantv1.ChatHistoryMessage{
			Sender: msg.Sender,
			Body:   msg.Body,
		})
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.SuggestReply(ctx, &assistantv1.SuggestReplyRequest{
		ConversationId:  strings.TrimSpace(body.ConversationID),
		ProductId:       strings.TrimSpace(body.ProductID),
		CustomerMessage: strings.TrimSpace(body.CustomerMessage),
		History:         history,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	suggestions := make([]map[string]any, 0, len(resp.GetSuggestions()))
	for _, s := range resp.GetSuggestions() {
		suggestions = append(suggestions, map[string]any{
			"id":   s.GetId(),
			"text": s.GetText(),
			"tone": s.GetTone(),
		})
	}

	out := map[string]any{
		"suggestions":        suggestions,
		"needs_more_info":    resp.GetNeedsMoreInfo(),
		"injection_detected": resp.GetInjectionDetected(),
		"ai_generated":       resp.GetAiGenerated(),
		"usage":              mapAssistantUsage(resp.GetUsage()),
	}
	if sid := resp.GetSuggestionId(); sid != "" {
		out["suggestion_id"] = sid
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func (h *assistantHandler) handleSellerGetAssistantSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}
	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.GetShopSettings(ctx, &assistantv1.GetShopSettingsRequest{})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	out := map[string]any{
		"shop_id":               resp.GetShopId(),
		"suggest_reply_enabled": resp.GetSuggestReplyEnabled(),
	}
	if ts := httpx.FormatTimestamp(resp.GetUpdatedAt()); ts != "" {
		out["updated_at"] = ts
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func (h *assistantHandler) handleSellerUpdateAssistantSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var body struct {
		SuggestReplyEnabled *bool `json:"suggest_reply_enabled"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if body.SuggestReplyEnabled == nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "suggest_reply_enabled is required")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}
	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.UpdateShopSettings(ctx, &assistantv1.UpdateShopSettingsRequest{
		SuggestReplyEnabled: *body.SuggestReplyEnabled,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	out := map[string]any{
		"shop_id":               resp.GetShopId(),
		"suggest_reply_enabled": resp.GetSuggestReplyEnabled(),
	}
	if ts := httpx.FormatTimestamp(resp.GetUpdatedAt()); ts != "" {
		out["updated_at"] = ts
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func (h *assistantHandler) handleSellerReplySuggestionFeedback(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var body struct {
		SuggestionID     string `json:"suggestion_id"`
		Outcome          string `json:"outcome"`
		SelectedOptionID string `json:"selected_option_id"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	suggestionID := strings.TrimSpace(body.SuggestionID)
	if suggestionID == "" || uuid.Validate(suggestionID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "suggestion_id must be a valid UUID")
		return
	}
	outcomeEnum, ok := parseReplySuggestionOutcome(body.Outcome)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "outcome must be accepted, edited, or dismissed")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}
	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.RecordReplySuggestionFeedback(ctx, &assistantv1.RecordReplySuggestionFeedbackRequest{
		SuggestionId:     suggestionID,
		Outcome:          outcomeEnum,
		SelectedOptionId: strings.TrimSpace(body.SelectedOptionID),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":               resp.GetOk(),
		"suggestion_id":    resp.GetSuggestionId(),
		"outcome":          formatReplySuggestionOutcome(resp.GetOutcome()),
		"already_recorded": resp.GetAlreadyRecorded(),
	})
}

func (h *assistantHandler) handleSellerReplySuggestionStats(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var days int32
	if rawDays := strings.TrimSpace(r.URL.Query().Get("days")); rawDays != "" {
		parsed, err := strconv.Atoi(rawDays)
		if err != nil || parsed < 0 || parsed > 365 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "days must be an integer between 0 and 365")
			return
		}
		days = int32(parsed)
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}
	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.GetReplySuggestionStats(ctx, &assistantv1.GetReplySuggestionStatsRequest{
		Days: days,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"shop_id":           resp.GetShopId(),
		"total_suggestions": resp.GetTotalSuggestions(),
		"accepted_count":    resp.GetAcceptedCount(),
		"edited_count":      resp.GetEditedCount(),
		"dismissed_count":   resp.GetDismissedCount(),
		"adoption_rate_pct": resp.GetAdoptionRatePct(),
	})
}

func parseReplySuggestionOutcome(raw string) (assistantv1.ReplySuggestionOutcome, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "accepted":
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_ACCEPTED, true
	case "edited":
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_EDITED, true
	case "dismissed":
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_DISMISSED, true
	default:
		return assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_UNSPECIFIED, false
	}
}

func formatReplySuggestionOutcome(o assistantv1.ReplySuggestionOutcome) string {
	switch o {
	case assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_ACCEPTED:
		return "accepted"
	case assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_EDITED:
		return "edited"
	case assistantv1.ReplySuggestionOutcome_REPLY_SUGGESTION_OUTCOME_DISMISSED:
		return "dismissed"
	default:
		return ""
	}
}

func (h *assistantHandler) handleGetReviewSummary(w http.ResponseWriter, r *http.Request) {
	productID := strings.TrimSpace(chi.URLParam(r, "id"))
	if productID == "" || uuid.Validate(productID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "product id must be a valid UUID")
		return
	}

	if h.clients == nil || h.clients.Product == nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "product service unavailable")
		return
	}

	shopID := strings.TrimSpace(r.URL.Query().Get("shop_id"))

	// Verify the product exists and is publicly visible before querying review summaries.
	// Use PublicOutgoingContext so even seller/admin tokens cannot bypass public visibility,
	// and propagate transient product errors verbatim rather than turning them into 404.
	prodCtx, prodCancel := h.clients.PublicOutgoingContext(r.Context())
	prodResp, err := h.clients.Product.GetProduct(prodCtx, &productv1.GetProductRequest{
		Id: productID,
	})
	prodCancel()
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	prod := prodResp.GetProduct()
	if prod == nil || !isPublicProductStatus(prod.GetStatus()) || prod.GetShopSuspended() ||
		(shopID != "" && prod.GetShopId() != shopID) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "product not found")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.GetReviewSummary(ctx, &assistantv1.GetReviewSummaryRequest{
		ProductId: productID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	pros := resp.GetPros()
	if pros == nil {
		pros = []string{}
	}
	cons := resp.GetCons()
	if cons == nil {
		cons = []string{}
	}

	out := map[string]any{
		"product_id":           resp.GetProductId(),
		"available":            resp.GetAvailable(),
		"review_count":         resp.GetReviewCount(),
		"min_reviews_required": resp.GetMinReviewsRequired(),
		"average_rating":       resp.GetAverageRating(),
		"summary":              resp.GetSummary(),
		"pros":                 pros,
		"cons":                 cons,
		"ai_generated":         resp.GetAiGenerated(),
	}
	if ts := httpx.FormatTimestamp(resp.GetUpdatedAt()); ts != "" {
		out["updated_at"] = ts
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func mapAssistantUsage(u *assistantv1.UsageMetrics) assistantUsageDTO {
	if u == nil {
		return assistantUsageDTO{}
	}
	return assistantUsageDTO{
		InputTokens:  u.GetInputTokens(),
		OutputTokens: u.GetOutputTokens(),
		TotalTokens:  u.GetTotalTokens(),
		CostVND:      u.GetCostVnd(),
	}
}

func (h *assistantHandler) handleAdminListSupportTickets(w http.ResponseWriter, r *http.Request) {
	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	q := r.URL.Query()
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	if page > 1000 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "page exceeds maximum allowed value (1000)")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.ListHandoffTickets(ctx, &assistantv1.ListHandoffTicketsRequest{
		Status:     strings.TrimSpace(q.Get("status")),
		ShopId:     strings.TrimSpace(q.Get("shop_id")),
		AssignedTo: strings.TrimSpace(q.Get("assigned_to")),
		Page:       page,
		PageSize:   pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	items := make([]map[string]any, 0, len(resp.GetItems()))
	for _, it := range resp.GetItems() {
		items = append(items, mapHandoffTicketItem(it))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":     items,
		"total":     resp.GetTotal(),
		"page":      resp.GetPage(),
		"page_size": resp.GetPageSize(),
	})
}

func (h *assistantHandler) handleAdminUpdateSupportTicket(w http.ResponseWriter, r *http.Request) {
	ticketID := strings.TrimSpace(chi.URLParam(r, "id"))
	if ticketID == "" || uuid.Validate(ticketID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "ticket id must be a valid UUID")
		return
	}

	var body struct {
		Status         string `json:"status"`
		AssignedTo     string `json:"assigned_to"`
		ResolutionNote string `json:"resolution_note"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	captureSupportTicketAuditBefore(ctx, r, c, ticketID)

	resp, err := c.UpdateHandoffTicket(ctx, &assistantv1.UpdateHandoffTicketRequest{
		TicketId:       ticketID,
		Status:         strings.TrimSpace(body.Status),
		AssignedTo:     strings.TrimSpace(body.AssignedTo),
		ResolutionNote: strings.TrimSpace(body.ResolutionNote),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ticket": mapHandoffTicketItem(resp.GetTicket()),
	})
}

func mapHandoffTicketItem(it *assistantv1.HandoffTicketItem) map[string]any {
	if it == nil {
		return map[string]any{}
	}
	out := map[string]any{
		"id":                   it.GetId(),
		"ticket_code":          it.GetTicketCode(),
		"user_id":              it.GetUserId(),
		"shop_id":              it.GetShopId(),
		"conversation_id":      it.GetConversationId(),
		"chat_conversation_id": it.GetChatConversationId(),
		"reason":               it.GetReason(),
		"summary":              it.GetSummary(),
		"status":               it.GetStatus(),
		"assigned_to":          it.GetAssignedTo(),
		"resolution_note":      it.GetResolutionNote(),
	}
	if ts := httpx.FormatTimestamp(it.GetCreatedAt()); ts != "" {
		out["created_at"] = ts
	}
	if ts := httpx.FormatTimestamp(it.GetUpdatedAt()); ts != "" {
		out["updated_at"] = ts
	}
	if ts := httpx.FormatTimestamp(it.GetClosedAt()); ts != "" {
		out["closed_at"] = ts
	}
	return out
}

var assistantPolicySlugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

type assistantPolicyDocDTO struct {
	Slug         string `json:"slug"`
	Title        string `json:"title"`
	BodyMarkdown string `json:"body_markdown"`
	UpdatedBy    string `json:"updated_by"`
	Source       string `json:"source"`
	CreatedAt    string `json:"created_at,omitempty"`
	UpdatedAt    string `json:"updated_at,omitempty"`
}

func mapAssistantPolicyDoc(d *assistantv1.PolicyDoc) *assistantPolicyDocDTO {
	if d == nil {
		return nil
	}
	return &assistantPolicyDocDTO{
		Slug:         d.GetSlug(),
		Title:        d.GetTitle(),
		BodyMarkdown: d.GetBodyMarkdown(),
		UpdatedBy:    d.GetUpdatedBy(),
		Source:       d.GetSource(),
		CreatedAt:    httpx.FormatTimestamp(d.GetCreatedAt()),
		UpdatedAt:    httpx.FormatTimestamp(d.GetUpdatedAt()),
	}
}

func (h *assistantHandler) handleAdminGetSupportTicket(w http.ResponseWriter, r *http.Request) {
	ticketID := strings.TrimSpace(chi.URLParam(r, "id"))
	if ticketID == "" || uuid.Validate(ticketID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "ticket id must be a valid UUID")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.GetSupportTicket(ctx, &assistantv1.GetSupportTicketRequest{
		TicketId: ticketID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ticket": mapHandoffTicketItem(resp.GetTicket()),
	})
}

func (h *assistantHandler) handleAdminListPolicyDocs(w http.ResponseWriter, r *http.Request) {
	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.AdminListPolicyDocs(ctx, &assistantv1.AdminListPolicyDocsRequest{})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	docs := make([]*assistantPolicyDocDTO, 0, len(resp.GetDocs()))
	for _, d := range resp.GetDocs() {
		docs = append(docs, mapAssistantPolicyDoc(d))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"docs":            docs,
		"rag_reloaded_at": httpx.FormatTimestamp(resp.GetRagReloadedAt()),
	})
}

func (h *assistantHandler) handleAdminUpsertPolicyDoc(w http.ResponseWriter, r *http.Request) {
	slug := strings.TrimSpace(chi.URLParam(r, "slug"))
	if len(slug) == 0 || len(slug) > 80 || !assistantPolicySlugPattern.MatchString(slug) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_POLICY_SLUG", "Định danh tài liệu chính sách không hợp lệ (chỉ gồm chữ thường không dấu, số và dấu gạch ngang).")
		return
	}

	var body struct {
		Title        string `json:"title"`
		BodyMarkdown string `json:"body_markdown"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.AdminUpsertPolicyDoc(ctx, &assistantv1.AdminUpsertPolicyDocRequest{
		Slug:         slug,
		Title:        body.Title,
		BodyMarkdown: body.BodyMarkdown,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	doc := resp.GetDoc()
	middleware.SetAuditSummary(r.Context(), slug, map[string]any{
		"slug":         slug,
		"title":        doc.GetTitle(),
		"body_bytes":   len(doc.GetBodyMarkdown()),
		"created":      resp.GetCreated(),
		"rag_reloaded": resp.GetRagReloaded(),
	})

	statusCode := http.StatusOK
	if resp.GetCreated() {
		statusCode = http.StatusCreated
	}
	httpx.WriteJSON(w, statusCode, map[string]any{
		"doc":          mapAssistantPolicyDoc(doc),
		"created":      resp.GetCreated(),
		"rag_reloaded": resp.GetRagReloaded(),
	})
}

func (h *assistantHandler) handleAdminDeletePolicyDoc(w http.ResponseWriter, r *http.Request) {
	slug := strings.TrimSpace(chi.URLParam(r, "slug"))
	if len(slug) == 0 || len(slug) > 80 || !assistantPolicySlugPattern.MatchString(slug) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_POLICY_SLUG", "Định danh tài liệu chính sách không hợp lệ (chỉ gồm chữ thường không dấu, số và dấu gạch ngang).")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.AdminDeletePolicyDoc(ctx, &assistantv1.AdminDeletePolicyDocRequest{
		Slug: slug,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	middleware.SetAuditSummary(r.Context(), slug, map[string]any{
		"slug":         slug,
		"ok":           resp.GetOk(),
		"rag_reloaded": resp.GetRagReloaded(),
	})
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":           resp.GetOk(),
		"rag_reloaded": resp.GetRagReloaded(),
	})
}

type qualityStatsBucketDTO struct {
	PromptVersion               string  `json:"prompt_version"`
	Model                       string  `json:"model"`
	TotalFeedback               int64   `json:"total_feedback"`
	HelpfulCount                int64   `json:"helpful_count"`
	UnhelpfulCount              int64   `json:"unhelpful_count"`
	HelpfulRatePct              float64 `json:"helpful_rate_pct"`
	HasEval                     bool    `json:"has_eval"`
	LatestEvalPassRate          float64 `json:"latest_eval_pass_rate"`
	LatestEvalRecallAtK         float64 `json:"latest_eval_recall_at_k"`
	LatestEvalMRR               float64 `json:"latest_eval_mrr"`
	LatestEvalHallucinationRate float64 `json:"latest_eval_hallucination_rate"`
	LatestEvalAt                string  `json:"latest_eval_at,omitempty"`
}

func parseQualityStatsTimeBound(raw string, endOfDay bool) (*timestamppb.Timestamp, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, nil
	}
	if ts, err := httpx.ParseTimestamp(s); err == nil {
		return ts, nil
	}
	d, err := time.Parse("2006-01-02", s)
	if err != nil {
		return nil, err
	}
	if endOfDay {
		d = time.Date(d.Year(), d.Month(), d.Day(), 23, 59, 59, 999999999, time.UTC)
	}
	return timestamppb.New(d.UTC()), nil
}

func (h *assistantHandler) handleAdminGetQualityStats(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	fromTS, err := parseQualityStatsTimeBound(q.Get("from"), false)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_DATE_RANGE", "Khoảng thời gian thống kê không hợp lệ.")
		return
	}
	toTS, err := parseQualityStatsTimeBound(q.Get("to"), true)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_DATE_RANGE", "Khoảng thời gian thống kê không hợp lệ.")
		return
	}
	if fromTS != nil && toTS != nil && fromTS.AsTime().After(toTS.AsTime()) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_DATE_RANGE", "Khoảng thời gian thống kê không hợp lệ.")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.AdminGetQualityStats(ctx, &assistantv1.AdminGetQualityStatsRequest{
		FromTime: fromTS,
		ToTime:   toTS,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	buckets := make([]*qualityStatsBucketDTO, 0, len(resp.GetBuckets()))
	for _, b := range resp.GetBuckets() {
		buckets = append(buckets, &qualityStatsBucketDTO{
			PromptVersion:               b.GetPromptVersion(),
			Model:                       b.GetModel(),
			TotalFeedback:               b.GetTotalFeedback(),
			HelpfulCount:                b.GetHelpfulCount(),
			UnhelpfulCount:              b.GetUnhelpfulCount(),
			HelpfulRatePct:              b.GetHelpfulRatePct(),
			HasEval:                     b.GetHasEval(),
			LatestEvalPassRate:          b.GetLatestEvalPassRate(),
			LatestEvalRecallAtK:         b.GetLatestEvalRecallAtK(),
			LatestEvalMRR:               b.GetLatestEvalMrr(),
			LatestEvalHallucinationRate: b.GetLatestEvalHallucinationRate(),
			LatestEvalAt:                httpx.FormatTimestamp(b.GetLatestEvalAt()),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"from_time":                httpx.FormatTimestamp(resp.GetFromTime()),
		"to_time":                  httpx.FormatTimestamp(resp.GetToTime()),
		"total_feedback":           resp.GetTotalFeedback(),
		"helpful_count":            resp.GetHelpfulCount(),
		"overall_helpful_rate_pct": resp.GetOverallHelpfulRatePct(),
		"buckets":                  buckets,
		"prompt_version":           resp.GetPromptVersion(),
		"model":                    resp.GetModel(),
		"effort":                   resp.GetEffort(),
		"fallback_model":           resp.GetFallbackModel(),
	})
}

func (h *assistantHandler) publicOutgoingCtx(ctx context.Context) (context.Context, context.CancelFunc) {
	timeout := h.timeout
	if timeout <= 0 {
		timeout = defaultAssistantTimeout
	}
	outCtx, cancel := context.WithTimeout(ctx, timeout)
	if clientIP := clients.ClientIPFromContext(ctx); clientIP != "" {
		outCtx = metadata.AppendToOutgoingContext(outCtx, clients.MDClientIP, clientIP)
	}
	return outCtx, cancel
}

func parseAssistantTone(raw string) (assistantv1.AssistantTone, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "":
		return assistantv1.AssistantTone_ASSISTANT_TONE_UNSPECIFIED, true
	case "formal":
		return assistantv1.AssistantTone_ASSISTANT_TONE_FORMAL, true
	case "friendly":
		return assistantv1.AssistantTone_ASSISTANT_TONE_FRIENDLY, true
	default:
		return assistantv1.AssistantTone_ASSISTANT_TONE_UNSPECIFIED, false
	}
}

func formatAssistantTone(t assistantv1.AssistantTone) string {
	switch t {
	case assistantv1.AssistantTone_ASSISTANT_TONE_FRIENDLY:
		return "friendly"
	default:
		return "formal"
	}
}

func mapAssistantProfile(p *assistantv1.AssistantProfile) map[string]any {
	if p == nil {
		return map[string]any{}
	}
	knowledge := make([]map[string]any, 0, len(p.GetKnowledge()))
	for _, it := range p.GetKnowledge() {
		knowledge = append(knowledge, map[string]any{
			"id":       it.GetId(),
			"category": it.GetCategory(),
			"question": it.GetQuestion(),
			"answer":   it.GetAnswer(),
			"enabled":  it.GetEnabled(),
		})
	}
	out := map[string]any{
		"shop_id":                     p.GetShopId(),
		"enabled":                     p.GetEnabled(),
		"display_name":                p.GetDisplayName(),
		"greeting":                    p.GetGreeting(),
		"tone":                        formatAssistantTone(p.GetTone()),
		"starter_prompts":             nonNilStrings(p.GetStarterPrompts()),
		"handoff_preset_topics":       nonNilStrings(p.GetHandoffPresetTopics()),
		"handoff_custom_topics":       nonNilStrings(p.GetHandoffCustomTopics()),
		"knowledge":                   knowledge,
		"knowledge_disabled_by_admin": p.GetKnowledgeDisabledByAdmin(),
	}
	if ts := httpx.FormatTimestamp(p.GetUpdatedAt()); ts != "" {
		out["updated_at"] = ts
	}
	return out
}

func mapAssistantConversationSummary(c *assistantv1.AssistantConversationSummary) map[string]any {
	if c == nil {
		return map[string]any{}
	}
	out := map[string]any{
		"id":             c.GetId(),
		"customer_label": c.GetCustomerLabel(),
		"first_question": c.GetFirstQuestion(),
		"message_count":  c.GetMessageCount(),
		"handed_off":     c.GetHandedOff(),
		"ticket_id":      c.GetTicketId(),
		"ticket_code":    c.GetTicketCode(),
		"ticket_status":  c.GetTicketStatus(),
		"disliked":       c.GetDisliked(),
		"blocked":        c.GetBlocked(),
	}
	if ts := httpx.FormatTimestamp(c.GetStartedAt()); ts != "" {
		out["started_at"] = ts
	}
	if ts := httpx.FormatTimestamp(c.GetLastMessageAt()); ts != "" {
		out["last_message_at"] = ts
	}
	return out
}

func mapAssistantShopStats(s *assistantv1.AssistantShopStats) map[string]any {
	if s == nil {
		return map[string]any{
			"conversations":    int64(0),
			"handed_off":       int64(0),
			"handoff_rate_pct": float64(0),
			"feedback_total":   int64(0),
			"helpful":          int64(0),
			"helpful_rate_pct": float64(0),
			"blocked":          int64(0),
		}
	}
	return map[string]any{
		"conversations":    s.GetConversations(),
		"handed_off":       s.GetHandedOff(),
		"handoff_rate_pct": s.GetHandoffRatePct(),
		"feedback_total":   s.GetFeedbackTotal(),
		"helpful":          s.GetHelpful(),
		"helpful_rate_pct": s.GetHelpfulRatePct(),
		"blocked":          s.GetBlocked(),
	}
}

func (h *assistantHandler) handleGetPublicAssistantProfile(w http.ResponseWriter, r *http.Request) {
	shopID := strings.TrimSpace(chi.URLParam(r, "shop_id"))
	if shopID == "" || len(shopID) > 128 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "shop_id is required")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.publicOutgoingCtx(r.Context())
	defer cancel()

	resp, err := c.GetPublicAssistantProfile(ctx, &assistantv1.GetPublicAssistantProfileRequest{
		ShopId: shopID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"enabled":         resp.GetEnabled(),
		"display_name":    resp.GetDisplayName(),
		"greeting":        resp.GetGreeting(),
		"starter_prompts": nonNilStrings(resp.GetStarterPrompts()),
	})
}

func (h *assistantHandler) handleSellerGetAssistantProfile(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}
	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.GetAssistantProfile(ctx, &assistantv1.GetAssistantProfileRequest{})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"profile": mapAssistantProfile(resp.GetProfile()),
	})
}

func (h *assistantHandler) handleSellerUpdateAssistantProfile(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	var body struct {
		Enabled             bool     `json:"enabled"`
		DisplayName         string   `json:"display_name"`
		Greeting            string   `json:"greeting"`
		Tone                string   `json:"tone"`
		StarterPrompts      []string `json:"starter_prompts"`
		HandoffPresetTopics []string `json:"handoff_preset_topics"`
		HandoffCustomTopics []string `json:"handoff_custom_topics"`
		Knowledge           []struct {
			ID       string `json:"id"`
			Category string `json:"category"`
			Question string `json:"question"`
			Answer   string `json:"answer"`
			Enabled  bool   `json:"enabled"`
		} `json:"knowledge"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	toneEnum, ok := parseAssistantTone(body.Tone)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "tone: Giọng điệu không hợp lệ.")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	knowledge := make([]*assistantv1.ShopKnowledgeItem, 0, len(body.Knowledge))
	for _, it := range body.Knowledge {
		knowledge = append(knowledge, &assistantv1.ShopKnowledgeItem{
			Id:       strings.TrimSpace(it.ID),
			Category: strings.TrimSpace(it.Category),
			Question: it.Question,
			Answer:   it.Answer,
			Enabled:  it.Enabled,
		})
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.UpdateAssistantProfile(ctx, &assistantv1.UpdateAssistantProfileRequest{
		Profile: &assistantv1.AssistantProfile{
			Enabled:             body.Enabled,
			DisplayName:         body.DisplayName,
			Greeting:            body.Greeting,
			Tone:                toneEnum,
			StarterPrompts:      body.StarterPrompts,
			HandoffPresetTopics: body.HandoffPresetTopics,
			HandoffCustomTopics: body.HandoffCustomTopics,
			Knowledge:           knowledge,
		},
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"profile": mapAssistantProfile(resp.GetProfile()),
	})
}

func (h *assistantHandler) handleSellerListAssistantConversations(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	q := r.URL.Query()
	var days int32
	if rawDays := strings.TrimSpace(q.Get("days")); rawDays != "" {
		parsed, err := strconv.Atoi(rawDays)
		if err != nil || parsed < 0 || parsed > 365 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "days must be an integer between 0 and 365")
			return
		}
		days = int32(parsed)
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	if page > 1000 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "page exceeds maximum allowed value (1000)")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.ListAssistantConversations(ctx, &assistantv1.ListAssistantConversationsRequest{
		Filter:   strings.TrimSpace(q.Get("filter")),
		Days:     days,
		Page:     page,
		PageSize: pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	items := make([]map[string]any, 0, len(resp.GetItems()))
	for _, it := range resp.GetItems() {
		items = append(items, mapAssistantConversationSummary(it))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":     items,
		"total":     resp.GetTotal(),
		"page":      resp.GetPage(),
		"page_size": resp.GetPageSize(),
		"stats":     mapAssistantShopStats(resp.GetStats()),
	})
}

func (h *assistantHandler) handleSellerGetAssistantConversation(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	convID := strings.TrimSpace(chi.URLParam(r, "id"))
	if convID == "" || len(convID) > 128 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "conversation id is required")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.GetAssistantConversation(ctx, &assistantv1.GetAssistantConversationRequest{
		ConversationId: convID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	messages := make([]map[string]any, 0, len(resp.GetMessages()))
	for _, m := range resp.GetMessages() {
		msg := map[string]any{
			"id":       m.GetId(),
			"role":     m.GetRole(),
			"content":  m.GetContent(),
			"feedback": m.GetFeedback(),
		}
		if ts := httpx.FormatTimestamp(m.GetCreatedAt()); ts != "" {
			msg["created_at"] = ts
		}
		messages = append(messages, msg)
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"conversation": mapAssistantConversationSummary(resp.GetConversation()),
		"messages":     messages,
	})
}

func (h *assistantHandler) handleSellerUpdateHandoffTicket(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	ticketID := strings.TrimSpace(chi.URLParam(r, "id"))
	if ticketID == "" || uuid.Validate(ticketID) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "ticket id must be a valid UUID")
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.UpdateShopHandoffTicket(ctx, &assistantv1.UpdateShopHandoffTicketRequest{
		TicketId: ticketID,
		Status:   strings.TrimSpace(body.Status),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ticket": mapHandoffTicketItem(resp.GetTicket()),
	})
}

func (h *assistantHandler) handleAdminListShopAssistantUsage(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var days int32
	if rawDays := strings.TrimSpace(q.Get("days")); rawDays != "" {
		parsed, err := strconv.Atoi(rawDays)
		if err != nil || parsed < 0 || parsed > 365 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "days must be an integer between 0 and 365")
			return
		}
		days = int32(parsed)
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	if page > 1000 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "page exceeds maximum allowed value (1000)")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.AdminListShopAssistantUsage(ctx, &assistantv1.AdminListShopAssistantUsageRequest{
		Days:     days,
		Page:     page,
		PageSize: pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	items := make([]map[string]any, 0, len(resp.GetItems()))
	for _, it := range resp.GetItems() {
		items = append(items, map[string]any{
			"shop_id":              it.GetShopId(),
			"shop_name":            it.GetShopName(),
			"conversations":        it.GetConversations(),
			"requests":             it.GetRequests(),
			"cost_vnd":             it.GetCostVnd(),
			"today_cost_vnd":       it.GetTodayCostVnd(),
			"daily_cost_limit_vnd": it.GetDailyCostLimitVnd(),
			"disliked_rate_pct":    it.GetDislikedRatePct(),
			"blocked":              it.GetBlocked(),
			"knowledge_items":      it.GetKnowledgeItems(),
			"knowledge_disabled":   it.GetKnowledgeDisabled(),
		})
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":                        items,
		"total":                        resp.GetTotal(),
		"page":                         resp.GetPage(),
		"page_size":                    resp.GetPageSize(),
		"default_daily_cost_limit_vnd": resp.GetDefaultDailyCostLimitVnd(),
	})
}

func (h *assistantHandler) handleAdminUpdateShopAssistantControls(w http.ResponseWriter, r *http.Request) {
	shopID := strings.TrimSpace(chi.URLParam(r, "shop_id"))
	if shopID == "" || len(shopID) > 128 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "shop_id is required")
		return
	}
	var body struct {
		DailyCostLimitVND *int64 `json:"daily_cost_limit_vnd"`
		KnowledgeDisabled *bool  `json:"knowledge_disabled"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if body.DailyCostLimitVND == nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "daily_cost_limit_vnd is required")
		return
	}
	if *body.DailyCostLimitVND < 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "daily_cost_limit_vnd must be >= 0")
		return
	}
	if body.KnowledgeDisabled == nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "knowledge_disabled is required")
		return
	}

	c, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "assistant service unavailable")
		return
	}

	ctx, cancel := h.outgoingCtx(r.Context())
	defer cancel()

	resp, err := c.AdminUpdateShopAssistantControls(ctx, &assistantv1.AdminUpdateShopAssistantControlsRequest{
		ShopId:            shopID,
		DailyCostLimitVnd: *body.DailyCostLimitVND,
		KnowledgeDisabled: *body.KnowledgeDisabled,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	middleware.SetAuditSummary(r.Context(), shopID, map[string]any{
		"shop_id":              resp.GetShopId(),
		"daily_cost_limit_vnd": resp.GetDailyCostLimitVnd(),
		"knowledge_disabled":   resp.GetKnowledgeDisabled(),
	})

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"shop_id":              resp.GetShopId(),
		"daily_cost_limit_vnd": resp.GetDailyCostLimitVnd(),
		"knowledge_disabled":   resp.GetKnowledgeDisabled(),
	})
}
