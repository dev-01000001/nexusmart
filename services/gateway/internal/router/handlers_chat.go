package router

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/propagation"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	defaultChatGRPCAddr = "chat:50060"
	defaultChatHTTPURL  = "http://chat:8090"
	defaultChatTimeout  = 10 * time.Second

	chatWSAuthMethodHeader      = "X-Chat-Auth-Method"
	maxSellerChatBuyerLookupIDs = 100
)

type chatWSAuthCookieKey struct{}

func withChatWSCookieAuth(ctx context.Context) context.Context {
	return context.WithValue(ctx, chatWSAuthCookieKey{}, true)
}

func isChatWSCookieAuth(ctx context.Context) bool {
	v, _ := ctx.Value(chatWSAuthCookieKey{}).(bool)
	return v
}

type chatUpstreamOverride struct {
	client chatv1.ChatServiceClient
	wsURL  string
}

var (
	chatTestMu       sync.RWMutex
	chatTestUpstream *chatUpstreamOverride
)

// setChatTestUpstream installs a test ChatServiceClient and/or WS upstream URL for subsequent
// router.New calls, returning a restore function. Only intended for unit tests.
func setChatTestUpstream(client chatv1.ChatServiceClient, wsURL string) func() {
	chatTestMu.Lock()
	prev := chatTestUpstream
	chatTestUpstream = &chatUpstreamOverride{
		client: client,
		wsURL:  wsURL,
	}
	chatTestMu.Unlock()
	return func() {
		chatTestMu.Lock()
		chatTestUpstream = prev
		chatTestMu.Unlock()
	}
}

type chatHandler struct {
	serviceName    string
	timeout        time.Duration
	log            *slog.Logger
	clients        *clients.Clients
	trustedProxies *middleware.TrustedProxies

	overrideClient chatv1.ChatServiceClient
	overrideWSURL  string

	grpcOnce   sync.Once
	grpcClient chatv1.ChatServiceClient
	grpcErr    error

	wsOnce  sync.Once
	wsProxy http.Handler
	wsErr   error
}

type chatConversationDTO struct {
	ID                    string `json:"id"`
	BuyerID               string `json:"buyer_id"`
	BuyerName             string `json:"buyer_name,omitempty"`
	ShopID                string `json:"shop_id"`
	SiteHost              string `json:"site_host"`
	LastMessageID         string `json:"last_message_id"`
	LastMessageSeq        int64  `json:"last_message_seq"`
	LastMessagePreview    string `json:"last_message_preview"`
	LastMessageSenderRole string `json:"last_message_sender_role"`
	LastMessageAt         string `json:"last_message_at,omitempty"`
	BuyerLastReadSeq      int64  `json:"buyer_last_read_seq"`
	SellerLastReadSeq     int64  `json:"seller_last_read_seq"`
	UnreadCount           int64  `json:"unread_count"`
	CreatedAt             string `json:"created_at,omitempty"`
	UpdatedAt             string `json:"updated_at,omitempty"`
}

type chatMessageDTO struct {
	ID             string          `json:"id"`
	Seq            int64           `json:"seq"`
	ConversationID string          `json:"conversation_id"`
	SenderID       string          `json:"sender_id"`
	SenderRole     string          `json:"sender_role"`
	Kind           string          `json:"kind"`
	Body           string          `json:"body"`
	RefID          string          `json:"ref_id"`
	Metadata       json.RawMessage `json:"metadata"`
	IsAutoReply    bool            `json:"is_auto_reply"`
	ClientMsgID    string          `json:"client_msg_id"`
	CreatedAt      string          `json:"created_at,omitempty"`
}

type chatKeywordRuleDTO struct {
	Keywords []string `json:"keywords"`
	Reply    string   `json:"reply"`
}

type chatQuickReplyDTO struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

type chatBlockedBuyerDTO struct {
	ShopID    string `json:"shop_id"`
	BuyerID   string `json:"buyer_id"`
	Reason    string `json:"reason"`
	BlockedBy string `json:"blocked_by"`
	CreatedAt string `json:"created_at,omitempty"`
}

type chatAutoReplyConfigDTO struct {
	ShopID          string                `json:"shop_id"`
	Enabled         bool                  `json:"enabled"`
	GreetingMessage string                `json:"greeting_message"`
	OfflineEnabled  bool                  `json:"offline_enabled"`
	OfflineMessage  string                `json:"offline_message"`
	WorkStartHour   int32                 `json:"work_start_hour"`
	WorkEndHour     int32                 `json:"work_end_hour"`
	Timezone        string                `json:"timezone"`
	CooldownMinutes int32                 `json:"cooldown_minutes"`
	KeywordRules    []*chatKeywordRuleDTO `json:"keyword_rules"`
	QuickReplies    []*chatQuickReplyDTO  `json:"quick_replies"`
	UpdatedAt       string                `json:"updated_at,omitempty"`
}

// mountChatRoutes attaches self-contained Chat REST endpoints and WebSocket proxy onto r.
// Explicit paths on r.Group are used rather than r.Route("/api/v1", ...) so existing API mounts
// in router.go are never shadowed.
func mountChatRoutes(r chi.Router, deps Dependencies) *chatHandler {
	serviceName := deps.ServiceName
	if serviceName == "" {
		serviceName = "gateway"
	}

	timeout := defaultChatTimeout
	if deps.Clients != nil && deps.Clients.Timeout > 0 {
		timeout = deps.Clients.Timeout
	}

	ch := &chatHandler{
		serviceName:    serviceName,
		timeout:        timeout,
		log:            deps.Logger,
		clients:        deps.Clients,
		trustedProxies: deps.TrustedProxies,
	}

	chatTestMu.RLock()
	if chatTestUpstream != nil {
		ch.overrideClient = chatTestUpstream.client
		ch.overrideWSURL = chatTestUpstream.wsURL
	}
	chatTestMu.RUnlock()

	// WebSocket endpoint mounted in a hijacker- and flusher-preserving group.
	r.Group(func(ws chi.Router) {
		ws.Use(middleware.FlusherTraceMiddleware(serviceName))
		ws.Use(middleware.Recoverer(deps.Logger))
		if deps.RED != nil {
			ws.Use(deps.RED.HTTPMiddleware())
		}
		ws.Use(middleware.RequestLogger(deps.Logger, deps.TrustedProxies))
		ws.Use(middleware.MaxBodyBytes(httpx.MaxBodyBytes))
		ws.Use(middleware.RateLimitByIP(deps.RateLimiter, deps.RateLimitIPPerMin, deps.Logger, deps.TrustedProxies, deps.RateLimitBFFPerMin))
		ws.Use(ch.chatWSAuthMiddleware(deps))
		ws.Use(middleware.RateLimitByUser(deps.RateLimiter, deps.RateLimitUserPerMin, deps.Logger))

		ws.Get("/api/v1/chat/ws", ch.handleChatWS)
	})

	// Chat REST endpoints share standard OTel trace, RED metrics, logging, body limit, rate-limiting, and JWT auth.
	r.Group(func(rest chi.Router) {
		rest.Use(telemetry.HTTPMiddleware(serviceName))
		rest.Use(middleware.Recoverer(deps.Logger))
		if deps.RED != nil {
			rest.Use(deps.RED.HTTPMiddleware())
		}
		rest.Use(middleware.RequestLogger(deps.Logger, deps.TrustedProxies))
		rest.Use(middleware.MaxBodyBytes(httpx.MaxBodyBytes))
		rest.Use(middleware.RateLimitByIP(deps.RateLimiter, deps.RateLimitIPPerMin, deps.Logger, deps.TrustedProxies, deps.RateLimitBFFPerMin))
		rest.Use(middleware.Auth(deps.AuthManager, deps.RevocationChecker, deps.Logger, true))
		rest.Use(middleware.RateLimitByUser(deps.RateLimiter, deps.RateLimitUserPerMin, deps.Logger))

		rest.Get("/api/v1/chat/conversations", ch.handleListConversations)
		rest.Post("/api/v1/chat/conversations", ch.handleCreateOrGetConversation)
		rest.Get("/api/v1/chat/conversations/{id}/messages", ch.handleListMessages)
		rest.Post("/api/v1/chat/conversations/{id}/messages", ch.handleSendMessage)
		rest.Post("/api/v1/chat/conversations/{id}/read", ch.handleMarkRead)
		rest.Post("/api/v1/chat/ws-ticket", ch.handleCreateWSTicket)

		rest.Group(func(seller chi.Router) {
			seller.Use(middleware.RequireRoles("seller"))
			seller.Use(middleware.RequireSellerShop())

			seller.Get("/api/v1/seller/chat/conversations", ch.handleSellerListConversations)
			seller.Get("/api/v1/seller/chat/auto-reply", ch.handleSellerGetAutoReply)
			seller.Put("/api/v1/seller/chat/auto-reply", ch.handleSellerPutAutoReply)
			seller.Get("/api/v1/seller/chat/blocked-buyers", ch.handleSellerListBlockedBuyers)
			seller.Post("/api/v1/seller/chat/blocked-buyers", ch.handleSellerBlockBuyer)
			seller.Delete("/api/v1/seller/chat/blocked-buyers/{buyer_id}", ch.handleSellerUnblockBuyer)
		})
	})

	return ch
}

func (h *chatHandler) client() (chatv1.ChatServiceClient, error) {
	if h.overrideClient != nil {
		return h.overrideClient, nil
	}
	h.grpcOnce.Do(func() {
		addr := env.EnvString("CHAT_GRPC_ADDR", defaultChatGRPCAddr)
		conn, err := grpc.NewClient(
			addr,
			grpc.WithTransportCredentials(insecure.NewCredentials()),
			grpc.WithUnaryInterceptor(telemetry.GRPCUnaryClientInterceptor(h.serviceName)),
		)
		if err != nil {
			h.grpcErr = fmt.Errorf("init chat grpc client (%s): %w", addr, err)
			return
		}
		h.grpcClient = chatv1.NewChatServiceClient(conn)
	})
	return h.grpcClient, h.grpcErr
}

func (h *chatHandler) wsReverseProxy() (http.Handler, error) {
	h.wsOnce.Do(func() {
		rawURL := strings.TrimSpace(h.overrideWSURL)
		if rawURL == "" {
			rawURL = env.EnvString("CHAT_HTTP_URL", defaultChatHTTPURL)
		}
		target, err := url.Parse(rawURL)
		if err != nil || target.Scheme == "" || target.Host == "" {
			h.wsErr = fmt.Errorf("invalid chat WS upstream url %q: %w", rawURL, err)
			return
		}

		var transport http.RoundTripper
		if baseTransport, ok := http.DefaultTransport.(*http.Transport); ok && baseTransport != nil {
			tr := baseTransport.Clone()
			tr.ForceAttemptHTTP2 = false
			tr.ResponseHeaderTimeout = 15 * time.Second
			transport = tr
		}

		rp := &httputil.ReverseProxy{
			Transport:     transport,
			FlushInterval: -1,
			Rewrite: func(pr *httputil.ProxyRequest) {
				pr.SetURL(target)
				pr.Out.URL.Path = "/ws"
				pr.Out.URL.RawPath = ""

				// Preserve caller query parameters (e.g. after, conversation_id) while stripping
				// the single-use ticket so it is never forwarded or leaked upstream.
				q := pr.In.URL.Query()
				q.Del("ticket")
				pr.Out.URL.RawQuery = q.Encode()

				pr.Out.Host = target.Host
				pr.SetXForwarded()

				if rawAuth := auth.RawTokenFromContext(pr.In.Context()); rawAuth != "" {
					pr.Out.Header.Set("Authorization", ensureBearerPrefix(rawAuth))
				}
				// Strip Cookie after injecting the gateway-verified Bearer token so upstream
				// always authenticates strictly from Authorization and never a stale cookie.
				pr.Out.Header.Del("Cookie")
				// Signal cookie-authenticated upgrades to upstream chat WS handler so it enforces
				// strict Origin validation on cookie auth while allowing custom domains on ticket auth.
				if isChatWSCookieAuth(pr.In.Context()) {
					pr.Out.Header.Set(chatWSAuthMethodHeader, "cookie")
				} else {
					pr.Out.Header.Del(chatWSAuthMethodHeader)
				}
				if tp := pr.In.Header.Get("traceparent"); tp != "" {
					pr.Out.Header.Set("traceparent", tp)
				}
				otel.GetTextMapPropagator().Inject(pr.In.Context(), propagation.HeaderCarrier(pr.Out.Header))
			},
			ModifyResponse: func(resp *http.Response) error {
				stripUpstreamSecurityHeaders(resp.Header)
				return nil
			},
			ErrorHandler: func(w http.ResponseWriter, r *http.Request, proxyErr error) {
				if h.log != nil {
					h.log.ErrorContext(r.Context(), "chat ws proxy error",
						slog.String("path", r.URL.Path),
						slog.String("error", proxyErr.Error()),
					)
				}
				httpx.WriteError(w, r, http.StatusBadGateway, "UPSTREAM_ERROR", "chat websocket upstream unavailable")
			},
		}
		h.wsProxy = rp
	})
	return h.wsProxy, h.wsErr
}

func stripUpstreamSecurityHeaders(h http.Header) {
	if h == nil {
		return
	}
	h.Del("X-Content-Type-Options")
	h.Del("X-Frame-Options")
	h.Del("Referrer-Policy")
	h.Del("Content-Security-Policy")
}

func (h *chatHandler) outgoingContext(ctx context.Context, extraPairs ...string) (context.Context, context.CancelFunc) {
	timeout := h.timeout
	if timeout <= 0 {
		timeout = defaultChatTimeout
	}
	outCtx, cancel := context.WithTimeout(ctx, timeout)
	outCtx = auth.InjectOutgoingGRPC(outCtx, auth.RawTokenFromContext(ctx))
	if clientIP := clients.ClientIPFromContext(ctx); clientIP != "" {
		outCtx = metadata.AppendToOutgoingContext(outCtx, clients.MDClientIP, clientIP)
	}
	if len(extraPairs) >= 2 {
		outCtx = metadata.AppendToOutgoingContext(outCtx, extraPairs...)
	}
	return outCtx, cancel
}

// canAccessChatConversation strictly enforces object-level chat access:
// only the buyer in the conversation or staff/seller belonging to the conversation's shop.
func canAccessChatConversation(claims *auth.Claims, conv *chatv1.Conversation) bool {
	if claims == nil || conv == nil {
		return false
	}
	userID := strings.TrimSpace(claims.UserID())
	buyerID := strings.TrimSpace(conv.GetBuyerId())
	if userID != "" && buyerID != "" && userID == buyerID {
		return true
	}
	shopID := strings.TrimSpace(claims.ShopID)
	convShopID := strings.TrimSpace(conv.GetShopId())
	if shopID != "" && convShopID != "" && shopID == convShopID {
		return true
	}
	return false
}

func (h *chatHandler) chatWSAuthMiddleware(deps Dependencies) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if deps.AuthManager == nil {
				httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "authentication service unavailable")
				return
			}

			// 1. Authorization: Bearer <jwt> header.
			if authHeader := strings.TrimSpace(r.Header.Get("Authorization")); authHeader != "" {
				claims, ok := h.verifyTokenAndRevocation(w, r, deps, authHeader)
				if !ok {
					return
				}
				ctx := auth.WithClaims(r.Context(), claims)
				ctx = auth.WithRawToken(ctx, ensureBearerPrefix(authHeader))
				next.ServeHTTP(w, r.WithContext(ctx))
				return
			}

			// 2. One-time query ticket (?ticket=<t>) exchanged via ChatService.ExchangeWSTicket.
			// Checked before Cookie so explicit tickets from custom shop domains are never
			// overshadowed by an ambient host cookie.
			if ticket := strings.TrimSpace(r.URL.Query().Get("ticket")); ticket != "" {
				cli, err := h.client()
				if err != nil {
					if h.log != nil {
						h.log.ErrorContext(r.Context(), "chat grpc client unavailable", slog.String("error", err.Error()))
					}
					httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
					return
				}
				outCtx, cancel := h.outgoingContext(r.Context())
				resp, err := cli.ExchangeWSTicket(outCtx, &chatv1.ExchangeWSTicketRequest{Ticket: ticket})
				cancel()
				if err != nil {
					h.writeWSTicketError(w, r, err)
					return
				}

				userID := strings.TrimSpace(resp.GetUserId())
				wsToken := strings.TrimSpace(resp.GetWsToken())
				if userID == "" || wsToken == "" {
					httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "invalid or expired websocket token")
					return
				}

				ticketJTI := strings.TrimSpace(resp.GetJti())

				// Gateway trusts ExchangeWSTicketResponse over the internal gRPC network;
				// ws_token is signed with CHAT_WS_TICKET_SECRET (chat-only HMAC) and is
				// verified exclusively by chat upon WebSocket upgrade. IssuedAt=now matches
				// the freshly minted ws_token so MGET checks both revoked_jti and revoked_before
				// (chat's ticket.Redeem already verified revoked_before against the original token's iat).
				claims := &auth.Claims{
					Role:   strings.TrimSpace(resp.GetRole()),
					ShopID: strings.TrimSpace(resp.GetShopId()),
					RegisteredClaims: jwt.RegisteredClaims{
						Subject:  userID,
						ID:       ticketJTI,
						IssuedAt: jwt.NewNumericDate(time.Now().UTC()),
					},
				}
				if !h.checkTokenRevocation(w, r, deps.RevocationChecker, claims) {
					return
				}

				ctx := auth.WithClaims(r.Context(), claims)
				ctx = auth.WithRawToken(ctx, ensureBearerPrefix(wsToken))
				next.ServeHTTP(w, r.WithContext(ctx))
				return
			}

			// 3. BFF cookie (__Host-nm_at or nm_at); marked for strict upstream Origin validation.
			if cookieTok := extractChatCookieToken(r); cookieTok != "" {
				claims, ok := h.verifyTokenAndRevocation(w, r, deps, cookieTok)
				if !ok {
					return
				}
				ctx := auth.WithClaims(r.Context(), claims)
				ctx = auth.WithRawToken(ctx, ensureBearerPrefix(cookieTok))
				ctx = withChatWSCookieAuth(ctx)
				next.ServeHTTP(w, r.WithContext(ctx))
				return
			}

			httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "missing authentication credentials")
		})
	}
}

func (h *chatHandler) verifyTokenAndRevocation(
	w http.ResponseWriter,
	r *http.Request,
	deps Dependencies,
	rawToken string,
) (*auth.Claims, bool) {
	claims, err := deps.AuthManager.VerifyAccessToken(rawToken)
	if err != nil {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "invalid or expired access token")
		return nil, false
	}
	if !h.checkTokenRevocation(w, r, deps.RevocationChecker, claims) {
		return nil, false
	}
	return claims, true
}

func (h *chatHandler) checkTokenRevocation(
	w http.ResponseWriter,
	r *http.Request,
	revoker middleware.TokenRevocationChecker,
	claims *auth.Claims,
) bool {
	if revoker == nil || claims == nil {
		return true
	}
	revoked, err := revoker.IsTokenRevoked(r.Context(), claims)
	if err != nil {
		if h.log != nil {
			h.log.ErrorContext(r.Context(), "token revocation check failed", slog.String("error", err.Error()))
		}
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "authentication service unavailable")
		return false
	}
	if revoked {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "access token has been revoked")
		return false
	}
	return true
}

func (h *chatHandler) writeWSTicketError(w http.ResponseWriter, r *http.Request, err error) {
	st, ok := status.FromError(err)
	if ok {
		switch st.Code() {
		case codes.Unavailable, codes.DeadlineExceeded:
			httpx.WriteGRPCError(w, r, err)
			return
		}
	}
	httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "invalid or expired websocket ticket")
}

func (h *chatHandler) handleChatWS(w http.ResponseWriter, r *http.Request) {
	wsProxy, err := h.wsReverseProxy()
	if err != nil {
		if h.log != nil {
			h.log.ErrorContext(r.Context(), "chat ws proxy unavailable", slog.String("error", err.Error()))
		}
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat websocket proxy unavailable")
		return
	}

	// Clear both read and write deadlines before WebSocket upgrade so long-lived connections never time out.
	rc := http.NewResponseController(w) //nolint:bodyclose // ResponseController wraps ResponseWriter, not an http.Response body.
	_ = rc.SetReadDeadline(time.Time{})
	_ = rc.SetWriteDeadline(time.Time{})

	wsProxy.ServeHTTP(w, r)
}

func (h *chatHandler) handleListConversations(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.ClaimsFromContext(r.Context())
	q := r.URL.Query()
	scope := strings.TrimSpace(q.Get("scope"))
	reqShopID := strings.TrimSpace(q.Get("shop_id"))
	if strings.EqualFold(scope, "seller") {
		callerShopID := ""
		if claims != nil {
			callerShopID = strings.TrimSpace(claims.ShopID)
		}
		if callerShopID == "" || (reqShopID != "" && reqShopID != callerShopID) {
			httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "cannot list seller conversations for this shop")
			return
		}
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.ListConversations(ctx, &chatv1.ListConversationsRequest{
		Scope:         scope,
		ShopId:        reqShopID,
		UnrepliedOnly: httpx.ParseBoolQuery(r, "unreplied_only"),
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	items := make([]*chatConversationDTO, 0, len(resp.GetConversations()))
	for _, c := range resp.GetConversations() {
		if !canAccessChatConversation(claims, c) {
			continue
		}
		items = append(items, mapChatConversation(c))
	}
	if strings.EqualFold(scope, "seller") && claims != nil && claims.Role == auth.RoleSeller {
		if callerShopID := strings.TrimSpace(claims.ShopID); callerShopID != "" {
			h.enrichSellerConversationBuyerNames(r.Context(), callerShopID, items)
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":        items,
		"total":        resp.GetTotal(),
		"total_unread": resp.GetTotalUnread(),
		"page":         page,
		"page_size":    pageSize,
	})
}

func (h *chatHandler) handleCreateOrGetConversation(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ShopID         string `json:"shop_id"`
		SiteHost       string `json:"site_host"`
		InitialMessage string `json:"initial_message"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	shopID := strings.TrimSpace(body.ShopID)
	if shopID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "shop_id is required")
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.CreateOrGetConversation(ctx, &chatv1.CreateOrGetConversationRequest{
		ShopId:         shopID,
		SiteHost:       strings.TrimSpace(body.SiteHost),
		InitialMessage: body.InitialMessage,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	statusCode := http.StatusOK
	if resp.GetCreated() {
		statusCode = http.StatusCreated
	}
	payload := map[string]any{
		"conversation": mapChatConversation(resp.GetConversation()),
		"created":      resp.GetCreated(),
	}
	if resp.GetInitialMessage() != nil {
		payload["initial_message"] = mapChatMessage(resp.GetInitialMessage())
	}
	httpx.WriteJSON(w, statusCode, payload)
}

func (h *chatHandler) handleListMessages(w http.ResponseWriter, r *http.Request) {
	convID := strings.TrimSpace(chi.URLParam(r, "id"))
	if convID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "conversation id is required")
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	q := r.URL.Query()
	limit := httpx.ParseInt32Query(r, "limit", 0)
	if limit < 0 {
		limit = 0
	}
	if limit > 100 {
		limit = 100
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.ListMessages(ctx, &chatv1.ListMessagesRequest{
		ConversationId: convID,
		Before:         strings.TrimSpace(q.Get("before")),
		After:          strings.TrimSpace(q.Get("after")),
		Limit:          limit,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	// Enforce strict object-level access at the gateway before returning any messages.
	claims, _ := auth.ClaimsFromContext(r.Context())
	if !canAccessChatConversation(claims, resp.GetConversation()) {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "cannot access messages in this conversation")
		return
	}

	items := make([]*chatMessageDTO, 0, len(resp.GetMessages()))
	for _, m := range resp.GetMessages() {
		items = append(items, mapChatMessage(m))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"conversation":  mapChatConversation(resp.GetConversation()),
		"items":         items,
		"next_before":   resp.GetNextBefore(),
		"latest_cursor": resp.GetLatestCursor(),
		"has_more":      resp.GetHasMore(),
	})
}

func (h *chatHandler) handleSendMessage(w http.ResponseWriter, r *http.Request) {
	convID := strings.TrimSpace(chi.URLParam(r, "id"))
	if convID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "conversation id is required")
		return
	}

	var body struct {
		Kind        string          `json:"kind"`
		Body        string          `json:"body"`
		RefID       string          `json:"ref_id"`
		Metadata    json.RawMessage `json:"metadata"`
		ClientMsgID string          `json:"client_msg_id"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	kind, ok := parseChatMessageKind(body.Kind)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid message kind; expected text, image, product, order, or voucher")
		return
	}

	metadataJSON, err := normalizeChatMetadataJSON(body.Metadata)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "metadata must be a JSON object")
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	// Enforce strict object-level access at the gateway before invoking SendMessage.
	getCtx, getCancel := h.outgoingContext(r.Context())
	convResp, err := cli.GetConversation(getCtx, &chatv1.GetConversationRequest{ConversationId: convID})
	getCancel()
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	claims, _ := auth.ClaimsFromContext(r.Context())
	if !canAccessChatConversation(claims, convResp.GetConversation()) {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "cannot send messages to this conversation")
		return
	}

	sendCtx, sendCancel := h.outgoingContext(r.Context())
	defer sendCancel()

	resp, err := cli.SendMessage(sendCtx, &chatv1.SendMessageRequest{
		ConversationId: convID,
		Kind:           kind,
		Body:           body.Body,
		RefId:          strings.TrimSpace(body.RefID),
		MetadataJson:   metadataJSON,
		ClientMsgId:    strings.TrimSpace(body.ClientMsgID),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	payload := map[string]any{
		"message": mapChatMessage(resp.GetMessage()),
	}
	if resp.GetAutoReply() != nil {
		payload["auto_reply"] = mapChatMessage(resp.GetAutoReply())
	}
	httpx.WriteJSON(w, http.StatusCreated, payload)
}

func (h *chatHandler) handleMarkRead(w http.ResponseWriter, r *http.Request) {
	convID := strings.TrimSpace(chi.URLParam(r, "id"))
	if convID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "conversation id is required")
		return
	}

	var body struct {
		LastReadSeq int64  `json:"last_read_seq"`
		MessageID   string `json:"message_id"`
	}
	if err := httpx.DecodeOptionalJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	// Enforce strict object-level access at the gateway before invoking MarkRead.
	getCtx, getCancel := h.outgoingContext(r.Context())
	convResp, err := cli.GetConversation(getCtx, &chatv1.GetConversationRequest{ConversationId: convID})
	getCancel()
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	claims, _ := auth.ClaimsFromContext(r.Context())
	if !canAccessChatConversation(claims, convResp.GetConversation()) {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "cannot mark read on this conversation")
		return
	}

	markCtx, markCancel := h.outgoingContext(r.Context())
	defer markCancel()

	resp, err := cli.MarkRead(markCtx, &chatv1.MarkReadRequest{
		ConversationId: convID,
		LastReadSeq:    body.LastReadSeq,
		MessageId:      strings.TrimSpace(body.MessageID),
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"conversation_id": resp.GetConversationId(),
		"last_read_seq":   resp.GetLastReadSeq(),
		"unread_count":    resp.GetUnreadCount(),
	})
}

func (h *chatHandler) handleCreateWSTicket(w http.ResponseWriter, r *http.Request) {
	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.CreateWSTicket(ctx, &chatv1.CreateWSTicketRequest{})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"ticket":     resp.GetTicket(),
		"expires_at": httpx.FormatTimestamp(resp.GetExpiresAt()),
	})
}

func (h *chatHandler) handleSellerListConversations(w http.ResponseWriter, r *http.Request) {
	shopID := strings.TrimSpace(auth.ShopIDFromContext(r.Context()))
	if shopID == "" {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "seller account has no active shop")
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.ListConversations(ctx, &chatv1.ListConversationsRequest{
		Scope:         "seller",
		ShopId:        shopID,
		UnrepliedOnly: httpx.ParseBoolQuery(r, "unreplied_only"),
		Page:          page,
		PageSize:      pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	claims, _ := auth.ClaimsFromContext(r.Context())
	items := make([]*chatConversationDTO, 0, len(resp.GetConversations()))
	for _, c := range resp.GetConversations() {
		if !canAccessChatConversation(claims, c) {
			continue
		}
		items = append(items, mapChatConversation(c))
	}
	h.enrichSellerConversationBuyerNames(r.Context(), shopID, items)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":                items,
		"total":                resp.GetTotal(),
		"total_unread":         resp.GetTotalUnread(),
		"unread_conversations": resp.GetUnreadConversations(),
		"page":                 page,
		"page_size":            pageSize,
	})
}

// enrichSellerConversationBuyerNames fills buyer_name on seller chat conversations using a single
// OrderService.ListShopCustomers call with the caller's seller JWT. Failures degrade gracefully
// with a WARN log so the conversation list still returns 200.
func (h *chatHandler) enrichSellerConversationBuyerNames(ctx context.Context, shopID string, items []*chatConversationDTO) {
	if shopID == "" || len(items) == 0 || h.clients == nil || h.clients.Order == nil {
		return
	}
	seen := make(map[string]struct{}, len(items))
	buyerIDs := make([]string, 0, len(items))
	for _, item := range items {
		if item == nil {
			continue
		}
		if itemShopID := strings.TrimSpace(item.ShopID); itemShopID != "" && itemShopID != shopID {
			continue
		}
		bid := strings.TrimSpace(item.BuyerID)
		if bid == "" {
			continue
		}
		if _, dup := seen[bid]; dup {
			continue
		}
		seen[bid] = struct{}{}
		buyerIDs = append(buyerIDs, bid)
		if len(buyerIDs) == maxSellerChatBuyerLookupIDs {
			break
		}
	}
	if len(buyerIDs) == 0 {
		return
	}

	orderCtx, cancel := h.clients.OutgoingContext(ctx)
	defer cancel()

	resp, err := h.clients.Order.ListShopCustomers(orderCtx, &orderv1.ListShopCustomersRequest{
		ShopId:   shopID,
		BuyerIds: buyerIDs,
		Page:     1,
		PageSize: int32(len(buyerIDs)),
	})
	if err != nil {
		if h.log != nil {
			h.log.WarnContext(ctx, "failed to enrich seller chat buyer names from order service",
				slog.String("shop_id", shopID),
				slog.Int("buyer_count", len(buyerIDs)),
				slog.String("error", err.Error()),
			)
		}
		return
	}

	namesByBuyerID := make(map[string]string, len(resp.GetCustomers()))
	for _, c := range resp.GetCustomers() {
		bid := strings.TrimSpace(c.GetBuyerId())
		name := strings.TrimSpace(c.GetDisplayName())
		if bid != "" && name != "" {
			namesByBuyerID[bid] = name
		}
	}
	for _, item := range items {
		if item == nil {
			continue
		}
		if itemShopID := strings.TrimSpace(item.ShopID); itemShopID != "" && itemShopID != shopID {
			continue
		}
		if name, ok := namesByBuyerID[strings.TrimSpace(item.BuyerID)]; ok {
			item.BuyerName = name
		}
	}
}

func (h *chatHandler) handleSellerGetAutoReply(w http.ResponseWriter, r *http.Request) {
	shopID := strings.TrimSpace(auth.ShopIDFromContext(r.Context()))
	if shopID == "" {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "seller account has no active shop")
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.GetAutoReplyConfig(ctx, &chatv1.GetAutoReplyConfigRequest{
		ShopId: shopID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"config": mapChatAutoReplyConfig(resp.GetConfig()),
	})
}

func (h *chatHandler) handleSellerPutAutoReply(w http.ResponseWriter, r *http.Request) {
	shopID := strings.TrimSpace(auth.ShopIDFromContext(r.Context()))
	if shopID == "" {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "seller account has no active shop")
		return
	}

	var body struct {
		Enabled         bool                 `json:"enabled"`
		GreetingMessage string               `json:"greeting_message"`
		OfflineEnabled  bool                 `json:"offline_enabled"`
		OfflineMessage  string               `json:"offline_message"`
		WorkStartHour   int32                `json:"work_start_hour"`
		WorkEndHour     int32                `json:"work_end_hour"`
		Timezone        string               `json:"timezone"`
		CooldownMinutes int32                `json:"cooldown_minutes"`
		KeywordRules    []chatKeywordRuleDTO `json:"keyword_rules"`
		QuickReplies    []chatQuickReplyDTO  `json:"quick_replies"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	rules := make([]*chatv1.KeywordRule, 0, len(body.KeywordRules))
	for _, rule := range body.KeywordRules {
		rules = append(rules, &chatv1.KeywordRule{
			Keywords: rule.Keywords,
			Reply:    rule.Reply,
		})
	}
	quickReplies := make([]*chatv1.QuickReply, 0, len(body.QuickReplies))
	for _, qr := range body.QuickReplies {
		quickReplies = append(quickReplies, &chatv1.QuickReply{
			Id:    strings.TrimSpace(qr.ID),
			Title: qr.Title,
			Text:  qr.Text,
		})
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	// Always bind shop_id from the verified seller JWT claim; never trust a request body shop_id.
	resp, err := cli.UpsertAutoReplyConfig(ctx, &chatv1.UpsertAutoReplyConfigRequest{
		Config: &chatv1.AutoReplyConfig{
			ShopId:          shopID,
			Enabled:         body.Enabled,
			GreetingMessage: body.GreetingMessage,
			OfflineEnabled:  body.OfflineEnabled,
			OfflineMessage:  body.OfflineMessage,
			WorkStartHour:   body.WorkStartHour,
			WorkEndHour:     body.WorkEndHour,
			Timezone:        strings.TrimSpace(body.Timezone),
			CooldownMinutes: body.CooldownMinutes,
			KeywordRules:    rules,
			QuickReplies:    quickReplies,
		},
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"config": mapChatAutoReplyConfig(resp.GetConfig()),
	})
}

func (h *chatHandler) handleSellerListBlockedBuyers(w http.ResponseWriter, r *http.Request) {
	if strings.TrimSpace(auth.ShopIDFromContext(r.Context())) == "" {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "seller account has no active shop")
		return
	}
	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.ListBlockedBuyers(ctx, &chatv1.ListBlockedBuyersRequest{
		Page:     page,
		PageSize: pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	items := make([]*chatBlockedBuyerDTO, 0, len(resp.GetItems()))
	for _, b := range resp.GetItems() {
		items = append(items, mapChatBlockedBuyer(b))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":     items,
		"page":      page,
		"page_size": pageSize,
		"total":     resp.GetTotal(),
	})
}

func (h *chatHandler) handleSellerBlockBuyer(w http.ResponseWriter, r *http.Request) {
	if strings.TrimSpace(auth.ShopIDFromContext(r.Context())) == "" {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "seller account has no active shop")
		return
	}
	var body struct {
		BuyerID string `json:"buyer_id"`
		Reason  string `json:"reason"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	buyerID := strings.TrimSpace(body.BuyerID)
	if _, err := uuid.Parse(buyerID); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "valid buyer_id UUID is required")
		return
	}
	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}
	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.BlockBuyer(ctx, &chatv1.BlockBuyerRequest{
		BuyerId: buyerID,
		Reason:  body.Reason,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"blocked":         mapChatBlockedBuyer(resp.GetBlocked()),
		"already_blocked": resp.GetAlreadyBlocked(),
	})
}

func (h *chatHandler) handleSellerUnblockBuyer(w http.ResponseWriter, r *http.Request) {
	if strings.TrimSpace(auth.ShopIDFromContext(r.Context())) == "" {
		httpx.WriteError(w, r, http.StatusForbidden, "PERMISSION_DENIED", "seller account has no active shop")
		return
	}
	buyerID := strings.TrimSpace(chi.URLParam(r, "buyer_id"))
	if _, err := uuid.Parse(buyerID); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "valid buyer_id UUID is required")
		return
	}
	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}
	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.UnblockBuyer(ctx, &chatv1.UnblockBuyerRequest{
		BuyerId: buyerID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":          resp.GetOk(),
		"was_blocked": resp.GetWasBlocked(),
	})
}

func (h *chatHandler) handleGetShopResponseStats(w http.ResponseWriter, r *http.Request) {
	shopID := strings.TrimSpace(chi.URLParam(r, "id"))
	if _, err := uuid.Parse(shopID); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid shop_id")
		return
	}
	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}
	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.GetShopResponseStats(ctx, &chatv1.GetShopResponseStatsRequest{
		ShopId: shopID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"shop_id":                    resp.GetShopId(),
		"response_rate_pct":          resp.GetResponseRatePct(),
		"avg_first_response_seconds": resp.GetAvgFirstResponseSeconds(),
		"window_days":                resp.GetWindowDays(),
		"conversations_considered":   resp.GetConversationsConsidered(),
	})
}

// handleAdminListCaseMessages implements UC-A05 read-only return conversation lookup.
// Because this is a GET route, AdminAudit does not auto-log it; we synchronously invoke
// UserService.WriteAuditLog ("admin.returns.conversation.read") fail-closed (503 on error).
func (h *chatHandler) handleAdminListCaseMessages(w http.ResponseWriter, r *http.Request) {
	returnID := strings.TrimSpace(chi.URLParam(r, "id"))
	if returnID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "return id is required")
		return
	}
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok || strings.TrimSpace(claims.UserID()) == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "authentication required")
		return
	}
	if h.clients == nil || h.clients.User == nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "audit logging service unavailable")
		return
	}
	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	pageSize := httpx.ParseInt32Query(r, "page_size", 0)
	if pageSize < 0 {
		pageSize = 0
	}
	if pageSize > 100 {
		pageSize = 100
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.AdminListCaseMessages(ctx, &chatv1.AdminListCaseMessagesRequest{
		ReturnId:  returnID,
		PageToken: strings.TrimSpace(r.URL.Query().Get("page_token")),
		PageSize:  pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	// Fail-closed audit log BEFORE returning conversation data (UC-A05).
	convID := ""
	if resp.GetConversation() != nil {
		convID = resp.GetConversation().GetId()
	}
	afterPayload, _ := json.Marshal(map[string]any{
		"return_id":       returnID,
		"conversation_id": convID,
		"message_count":   len(resp.GetMessages()),
		"has_more":        resp.GetHasMore(),
	})
	auditCtx, auditCancel := h.clients.OutgoingContext(r.Context())
	_, auditErr := h.clients.User.WriteAuditLog(auditCtx, &userv1.WriteAuditLogRequest{
		ActorId:    claims.UserID(),
		ActorRole:  claims.Role,
		Action:     "admin.returns.conversation.read",
		TargetType: "return_request",
		TargetId:   returnID,
		BeforeJson: "{}",
		AfterJson:  string(afterPayload),
		IpAddress:  h.trustedProxies.ClientIP(r),
	})
	auditCancel()
	if auditErr != nil {
		if h.log != nil {
			h.log.ErrorContext(r.Context(), "fail-closed audit log write failed for return conversation read",
				slog.String("return_id", returnID),
				slog.String("error", auditErr.Error()),
			)
		}
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "failed to record audit log")
		return
	}

	items := make([]*chatMessageDTO, 0, len(resp.GetMessages()))
	for _, m := range resp.GetMessages() {
		items = append(items, mapChatMessage(m))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"conversation":    mapChatConversation(resp.GetConversation()),
		"items":           items,
		"next_page_token": resp.GetNextPageToken(),
		"has_more":        resp.GetHasMore(),
	})
}

func (h *chatHandler) handleAdminSupportListMessages(w http.ResponseWriter, r *http.Request) {
	ticketID := strings.TrimSpace(chi.URLParam(r, "id"))
	if ticketID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "ticket id is required")
		return
	}
	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	q := r.URL.Query()
	limit := httpx.ParseInt32Query(r, "limit", 0)
	if limit < 0 {
		limit = 0
	}
	if limit > 100 {
		limit = 100
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.SupportListMessages(ctx, &chatv1.SupportListMessagesRequest{
		TicketId: ticketID,
		Before:   strings.TrimSpace(q.Get("before")),
		After:    strings.TrimSpace(q.Get("after")),
		Limit:    limit,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	items := make([]*chatMessageDTO, 0, len(resp.GetMessages()))
	for _, m := range resp.GetMessages() {
		items = append(items, mapChatMessage(m))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"conversation":  mapChatConversation(resp.GetConversation()),
		"items":         items,
		"next_before":   resp.GetNextBefore(),
		"latest_cursor": resp.GetLatestCursor(),
		"has_more":      resp.GetHasMore(),
	})
}

func (h *chatHandler) handleAdminSupportSendMessage(w http.ResponseWriter, r *http.Request) {
	ticketID := strings.TrimSpace(chi.URLParam(r, "id"))
	if ticketID == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "ticket id is required")
		return
	}

	var body struct {
		ClientMsgID string          `json:"client_msg_id"`
		Kind        string          `json:"kind"`
		Body        string          `json:"body"`
		RefID       string          `json:"ref_id"`
		Metadata    json.RawMessage `json:"metadata"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	kind, ok := parseChatMessageKind(body.Kind)
	if !ok || (kind != chatv1.MessageKind_MESSAGE_KIND_TEXT && kind != chatv1.MessageKind_MESSAGE_KIND_IMAGE) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid message kind; expected text or image")
		return
	}

	metadataJSON, err := normalizeChatMetadataJSON(body.Metadata)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "metadata must be a JSON object")
		return
	}

	cli, err := h.client()
	if err != nil {
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "chat service unavailable")
		return
	}

	ctx, cancel := h.outgoingContext(r.Context())
	defer cancel()

	resp, err := cli.SupportSendMessage(ctx, &chatv1.SupportSendMessageRequest{
		TicketId:     ticketID,
		ClientMsgId:  strings.TrimSpace(body.ClientMsgID),
		Kind:         kind,
		Body:         body.Body,
		RefId:        strings.TrimSpace(body.RefID),
		MetadataJson: metadataJSON,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	msg := resp.GetMessage()
	middleware.SetAuditSummary(r.Context(), ticketID, map[string]any{
		"ticket_id":       ticketID,
		"message_id":      msg.GetId(),
		"conversation_id": msg.GetConversationId(),
		"kind":            chatMessageKindString(msg.GetKind()),
	})
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"message": mapChatMessage(msg),
	})
}

func mapChatConversation(c *chatv1.Conversation) *chatConversationDTO {
	if c == nil {
		return nil
	}
	return &chatConversationDTO{
		ID:                    c.GetId(),
		BuyerID:               c.GetBuyerId(),
		ShopID:                c.GetShopId(),
		SiteHost:              c.GetSiteHost(),
		LastMessageID:         c.GetLastMessageId(),
		LastMessageSeq:        c.GetLastMessageSeq(),
		LastMessagePreview:    c.GetLastMessagePreview(),
		LastMessageSenderRole: c.GetLastMessageSenderRole(),
		LastMessageAt:         httpx.FormatTimestamp(c.GetLastMessageAt()),
		BuyerLastReadSeq:      c.GetBuyerLastReadSeq(),
		SellerLastReadSeq:     c.GetSellerLastReadSeq(),
		UnreadCount:           c.GetUnreadCount(),
		CreatedAt:             httpx.FormatTimestamp(c.GetCreatedAt()),
		UpdatedAt:             httpx.FormatTimestamp(c.GetUpdatedAt()),
	}
}

func mapChatMessage(m *chatv1.ChatMessage) *chatMessageDTO {
	if m == nil {
		return nil
	}
	meta := json.RawMessage("{}")
	if raw := strings.TrimSpace(m.GetMetadataJson()); raw != "" && json.Valid([]byte(raw)) {
		meta = json.RawMessage(raw)
	}
	return &chatMessageDTO{
		ID:             m.GetId(),
		Seq:            m.GetSeq(),
		ConversationID: m.GetConversationId(),
		SenderID:       m.GetSenderId(),
		SenderRole:     m.GetSenderRole(),
		Kind:           chatMessageKindString(m.GetKind()),
		Body:           m.GetBody(),
		RefID:          m.GetRefId(),
		Metadata:       meta,
		IsAutoReply:    m.GetIsAutoReply(),
		ClientMsgID:    m.GetClientMsgId(),
		CreatedAt:      httpx.FormatTimestamp(m.GetCreatedAt()),
	}
}

func mapChatBlockedBuyer(b *chatv1.BlockedBuyer) *chatBlockedBuyerDTO {
	if b == nil {
		return nil
	}
	return &chatBlockedBuyerDTO{
		ShopID:    b.GetShopId(),
		BuyerID:   b.GetBuyerId(),
		Reason:    b.GetReason(),
		BlockedBy: b.GetBlockedBy(),
		CreatedAt: httpx.FormatTimestamp(b.GetCreatedAt()),
	}
}

func mapChatAutoReplyConfig(cfg *chatv1.AutoReplyConfig) *chatAutoReplyConfigDTO {
	if cfg == nil {
		return nil
	}
	rules := make([]*chatKeywordRuleDTO, 0, len(cfg.GetKeywordRules()))
	for _, r := range cfg.GetKeywordRules() {
		kws := make([]string, 0, len(r.GetKeywords()))
		kws = append(kws, r.GetKeywords()...)
		rules = append(rules, &chatKeywordRuleDTO{
			Keywords: kws,
			Reply:    r.GetReply(),
		})
	}
	quickReplies := make([]*chatQuickReplyDTO, 0, len(cfg.GetQuickReplies()))
	for _, qr := range cfg.GetQuickReplies() {
		quickReplies = append(quickReplies, &chatQuickReplyDTO{
			ID:    qr.GetId(),
			Title: qr.GetTitle(),
			Text:  qr.GetText(),
		})
	}
	return &chatAutoReplyConfigDTO{
		ShopID:          cfg.GetShopId(),
		Enabled:         cfg.GetEnabled(),
		GreetingMessage: cfg.GetGreetingMessage(),
		OfflineEnabled:  cfg.GetOfflineEnabled(),
		OfflineMessage:  cfg.GetOfflineMessage(),
		WorkStartHour:   cfg.GetWorkStartHour(),
		WorkEndHour:     cfg.GetWorkEndHour(),
		Timezone:        cfg.GetTimezone(),
		CooldownMinutes: cfg.GetCooldownMinutes(),
		KeywordRules:    rules,
		QuickReplies:    quickReplies,
		UpdatedAt:       httpx.FormatTimestamp(cfg.GetUpdatedAt()),
	}
}

func chatMessageKindString(k chatv1.MessageKind) string {
	switch k {
	case chatv1.MessageKind_MESSAGE_KIND_TEXT:
		return "text"
	case chatv1.MessageKind_MESSAGE_KIND_IMAGE:
		return "image"
	case chatv1.MessageKind_MESSAGE_KIND_PRODUCT:
		return "product"
	case chatv1.MessageKind_MESSAGE_KIND_ORDER:
		return "order"
	case chatv1.MessageKind_MESSAGE_KIND_VOUCHER:
		return "voucher"
	default:
		return ""
	}
}

func parseChatMessageKind(s string) (chatv1.MessageKind, bool) {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "", "text", "message_kind_text":
		return chatv1.MessageKind_MESSAGE_KIND_TEXT, true
	case "image", "message_kind_image":
		return chatv1.MessageKind_MESSAGE_KIND_IMAGE, true
	case "product", "message_kind_product":
		return chatv1.MessageKind_MESSAGE_KIND_PRODUCT, true
	case "order", "message_kind_order":
		return chatv1.MessageKind_MESSAGE_KIND_ORDER, true
	case "voucher", "message_kind_voucher":
		return chatv1.MessageKind_MESSAGE_KIND_VOUCHER, true
	default:
		return chatv1.MessageKind_MESSAGE_KIND_UNSPECIFIED, false
	}
}

func normalizeChatMetadataJSON(raw json.RawMessage) (string, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return "", nil
	}
	if trimmed[0] != '{' || !json.Valid(trimmed) {
		return "", fmt.Errorf("metadata must be a valid JSON object")
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, trimmed); err != nil {
		return "", err
	}
	return compact.String(), nil
}

func extractChatCookieToken(r *http.Request) string {
	for _, name := range []string{"__Host-nm_at", "nm_at"} {
		if c, err := r.Cookie(name); err == nil {
			if val := strings.TrimSpace(c.Value); val != "" {
				return val
			}
		}
	}
	return ""
}

func ensureBearerPrefix(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(strings.ToLower(raw), "bearer ") {
		return "Bearer " + strings.TrimSpace(raw[len("bearer "):])
	}
	return "Bearer " + raw
}
