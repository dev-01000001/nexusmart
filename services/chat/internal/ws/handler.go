package ws

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/service"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/ticket"
	"github.com/nexusmart/core/services/chat/internal/validator"
)

const (
	maxReadBytes             = 64 << 10 // 64 KiB
	defaultPingInterval      = 30 * time.Second
	defaultAuthCheckInterval = 30 * time.Second
	defaultFrameAuthInterval = 5 * time.Second
	defaultWriteTimeout      = 10 * time.Second
	opTimeout                = 10 * time.Second

	cookieSecureAT   = "__Host-nm_at"
	cookieDevAT      = "nm_at"
	authMethodHeader = "X-Chat-Auth-Method"
)

// RevocationChecker checks whether a JWT has been revoked individually (by JTI)
// or globally for its subject (user:revoked_before:<uid>) in Redis.
type RevocationChecker interface {
	IsTokenRevoked(ctx context.Context, claims *auth.Claims) (bool, error)
}

// WSTokenVerifier verifies short-lived HS256 ws_tokens minted by chat's ticket.Manager
// with CHAT_WS_TICKET_SECRET and forwarded by gateway on the ?ticket= upgrade path.
type WSTokenVerifier interface {
	VerifyWSToken(tokenStr string) (*auth.Claims, error)
}

// Config configures the WebSocket handler.
type Config struct {
	SiteRootDomain    string
	AllowedOrigins    []string
	PingInterval      time.Duration
	AuthCheckInterval time.Duration
	WriteTimeout      time.Duration
	ShutdownCtx       context.Context
	WSTokenVerifier   WSTokenVerifier
}

// ClientFrame is the JSON protocol sent by WebSocket clients.
type ClientFrame struct {
	Type           string         `json:"type"`
	RequestID      string         `json:"request_id,omitempty"`
	ConversationID string         `json:"conversation_id,omitempty"`
	Kind           string         `json:"kind,omitempty"`
	Body           string         `json:"body,omitempty"`
	RefID          string         `json:"ref_id,omitempty"`
	Metadata       map[string]any `json:"metadata,omitempty"`
	ClientMsgID    string         `json:"client_msg_id,omitempty"`
	LastReadSeq    int64          `json:"last_read_seq,omitempty"`
	MessageID      string         `json:"message_id,omitempty"`
	After          string         `json:"after,omitempty"`
	Limit          int32          `json:"limit,omitempty"`
}

// Handler upgrades authenticated HTTP requests to WebSocket and bridges them to ChatService + Hub.
type Handler struct {
	svc               *service.ChatService
	hub               *hub.Hub
	jwtMgr            *auth.Manager
	wsTokenVerifier   WSTokenVerifier
	revoker           RevocationChecker
	originPatterns    []string
	pingInterval      time.Duration
	authCheckInterval time.Duration
	frameAuthInterval time.Duration
	writeTimeout      time.Duration
	shutdownCtx       context.Context
	log               *slog.Logger
}

// NewHandler creates a Chat WebSocket HTTP handler.
func NewHandler(
	svc *service.ChatService,
	h *hub.Hub,
	jwtMgr *auth.Manager,
	revoker RevocationChecker,
	cfg Config,
	log *slog.Logger,
) *Handler {
	if log == nil {
		log = slog.Default()
	}
	pingInterval := cfg.PingInterval
	if pingInterval <= 0 {
		pingInterval = defaultPingInterval
	}
	authCheckInterval := cfg.AuthCheckInterval
	if authCheckInterval <= 0 {
		authCheckInterval = defaultAuthCheckInterval
	}
	frameAuthInterval := defaultFrameAuthInterval
	if authCheckInterval < frameAuthInterval {
		frameAuthInterval = authCheckInterval
	}
	writeTimeout := cfg.WriteTimeout
	if writeTimeout <= 0 {
		writeTimeout = defaultWriteTimeout
	}
	shutdownCtx := cfg.ShutdownCtx
	if shutdownCtx == nil {
		shutdownCtx = context.Background()
	}

	wsTokenVerifier := cfg.WSTokenVerifier
	if wsTokenVerifier == nil && revoker != nil {
		wsTokenVerifier, _ = revoker.(WSTokenVerifier)
	}

	return &Handler{
		svc:               svc,
		hub:               h,
		jwtMgr:            jwtMgr,
		wsTokenVerifier:   wsTokenVerifier,
		revoker:           revoker,
		originPatterns:    buildOriginPatterns(cfg.SiteRootDomain, cfg.AllowedOrigins),
		pingInterval:      pingInterval,
		authCheckInterval: authCheckInterval,
		frameAuthInterval: frameAuthInterval,
		writeTimeout:      writeTimeout,
		shutdownCtx:       shutdownCtx,
		log:               log,
	}
}

// ServeHTTP authenticates before upgrading, registers with the Hub, handles optional ?after= sync,
// and runs concurrent reader/writer loops with keepalive pings and structured error frames.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	claims, usedCookie, statusCode, errCode, errMsg := h.authenticate(r)
	if claims == nil {
		writeHTTPError(w, statusCode, errCode, errMsg)
		return
	}

	// CompressionDisabled avoids per-connection flate buffers (~30-64 KB each) for 1,000+ sockets.
	// Single-use ticket / Bearer credentials are not auto-sent by browsers, so custom shop domains
	// do not require Origin allowlisting; cookie-authenticated upgrades enforce strict OriginPatterns.
	acceptOpts := &websocket.AcceptOptions{
		CompressionMode: websocket.CompressionDisabled,
	}
	if usedCookie || strings.EqualFold(strings.TrimSpace(r.Header.Get(authMethodHeader)), "cookie") {
		acceptOpts.OriginPatterns = h.originPatterns
	} else {
		acceptOpts.InsecureSkipVerify = true
	}
	conn, err := websocket.Accept(w, r, acceptOpts)
	if err != nil {
		h.log.WarnContext(r.Context(), "websocket accept failed", slog.String("error", err.Error()))
		return
	}
	conn.SetReadLimit(maxReadBytes)

	connCtx, connCancel := context.WithCancel(r.Context())
	defer connCancel()

	// Tie connection lifetime to graceful server shutdown context as well.
	stopShutdownWatch := context.AfterFunc(h.shutdownCtx, func() {
		connCancel()
	})
	defer stopShutdownWatch()

	client := hub.NewClient(uuid.NewString(), claims.UserID(), claims.ShopID)
	h.hub.Register(client)

	var (
		closeOnce       sync.Once
		lastRevokeCheck atomic.Int64
	)
	closeConn := func(status websocket.StatusCode, reason string) {
		closeOnce.Do(func() {
			_ = conn.Close(status, reason)
		})
	}

	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		h.writeLoop(connCtx, connCancel, conn, client, claims, &lastRevokeCheck, closeConn)
	}()

	// Emit initial connected handshake frame.
	enqueueJSON(client, map[string]any{
		"type":        "connected",
		"user_id":     claims.UserID(),
		"shop_id":     claims.ShopID,
		"instance_id": h.hub.InstanceID(),
	})

	// Optional immediate reconnect catch-up via ?after=<cursor> (& optional ?conversation_id=<id>).
	if after := strings.TrimSpace(r.URL.Query().Get("after")); after != "" {
		convID := strings.TrimSpace(r.URL.Query().Get("conversation_id"))
		h.handleSync(connCtx, claims, client, "", convID, after, 100)
	}

	// Read loop processes client frames until disconnect, auth expiration/revocation, or shutdown.
	for {
		msgType, raw, readErr := conn.Read(connCtx)
		if readErr != nil {
			break
		}
		if msgType != websocket.MessageText {
			h.sendError(client, "", "INVALID_ARGUMENT", "Định dạng tin nhắn không được hỗ trợ.")
			continue
		}
		var frame ClientFrame
		if unmarshalErr := json.Unmarshal(raw, &frame); unmarshalErr != nil {
			h.sendError(client, "", "INVALID_ARGUMENT", "Dữ liệu tin nhắn không hợp lệ. Vui lòng thử lại.")
			continue
		}
		if !h.dispatchClientFrame(connCtx, claims, client, frame, &lastRevokeCheck, closeConn) {
			break
		}
	}

	connCancel()
	h.hub.Unregister(client)
	<-writerDone
	closeConn(websocket.StatusNormalClosure, "")
}

func (h *Handler) authenticate(r *http.Request) (claims *auth.Claims, usedCookie bool, httpStatus int, errCode, errMsg string) {
	// 1. Authorization: Bearer <user-jwt or chat-only ws_token>
	if authHeader := strings.TrimSpace(r.Header.Get("Authorization")); authHeader != "" {
		c, st, code, msg := h.verifyJWTAndRevocation(r.Context(), authHeader, true)
		return c, false, st, code, msg
	}

	// 2. One-time ?ticket=<t> query parameter (never logged; checked before Cookie so explicit
	// tickets from custom domains are never overshadowed by an ambient host cookie).
	if rawTicket := strings.TrimSpace(r.URL.Query().Get("ticket")); rawTicket != "" {
		redeemed, err := h.svc.ExchangeWSTicket(r.Context(), rawTicket)
		if err != nil {
			if errors.Is(err, ticket.ErrInvalidTicket) || errors.Is(err, ticket.ErrRevokedToken) {
				return nil, false, http.StatusUnauthorized, "UNAUTHENTICATED", err.Error()
			}
			h.log.ErrorContext(r.Context(), "ws ticket exchange error", slog.String("error", err.Error()))
			return nil, false, http.StatusServiceUnavailable, "UNAVAILABLE", "authentication service unavailable"
		}
		ticketClaims := &auth.Claims{
			Role:   redeemed.Role,
			ShopID: redeemed.ShopID,
			RegisteredClaims: jwt.RegisteredClaims{
				Subject: redeemed.UserID,
				ID:      redeemed.JTI,
			},
		}
		if redeemed.IssuedAt > 0 {
			ticketClaims.IssuedAt = jwt.NewNumericDate(time.Unix(redeemed.IssuedAt, 0).UTC())
		}
		if redeemed.ExpiresAt > 0 {
			ticketClaims.ExpiresAt = jwt.NewNumericDate(time.Unix(redeemed.ExpiresAt, 0).UTC())
		}
		return ticketClaims, false, http.StatusOK, "", ""
	}

	// 3. BFF access-token cookies (__Host-nm_at preferred, fallback nm_at; end-user JWT only)
	if c, err := r.Cookie(cookieSecureAT); err == nil && strings.TrimSpace(c.Value) != "" {
		cl, st, code, msg := h.verifyJWTAndRevocation(r.Context(), c.Value, false)
		return cl, true, st, code, msg
	}
	if c, err := r.Cookie(cookieDevAT); err == nil && strings.TrimSpace(c.Value) != "" {
		cl, st, code, msg := h.verifyJWTAndRevocation(r.Context(), c.Value, false)
		return cl, true, st, code, msg
	}

	return nil, false, http.StatusUnauthorized, "UNAUTHENTICATED", "missing websocket credentials"
}

func (h *Handler) verifyJWTAndRevocation(ctx context.Context, rawToken string, allowWSToken bool) (*auth.Claims, int, string, string) {
	if h.jwtMgr == nil && (!allowWSToken || h.wsTokenVerifier == nil) {
		return nil, http.StatusServiceUnavailable, "UNAVAILABLE", "authentication manager unavailable"
	}
	var (
		claims *auth.Claims
		err    error
	)
	if h.jwtMgr != nil {
		claims, err = h.jwtMgr.VerifyAccessToken(rawToken)
	} else {
		err = auth.ErrInvalidToken
	}
	if err != nil && allowWSToken && h.wsTokenVerifier != nil {
		claims, err = h.wsTokenVerifier.VerifyWSToken(rawToken)
	}
	if err != nil {
		return nil, http.StatusUnauthorized, "UNAUTHENTICATED", "invalid or expired access token"
	}
	if h.revoker != nil {
		revoked, revErr := h.revoker.IsTokenRevoked(ctx, claims)
		if revErr != nil {
			h.log.ErrorContext(ctx, "ws token revocation check failed", slog.String("error", revErr.Error()))
			return nil, http.StatusServiceUnavailable, "UNAVAILABLE", "authentication service unavailable"
		}
		if revoked {
			return nil, http.StatusUnauthorized, "UNAUTHENTICATED", "access token has been revoked"
		}
	}
	return claims, http.StatusOK, "", ""
}

func (h *Handler) checkSessionValid(ctx context.Context, claims *auth.Claims, lastRevokeCheck *atomic.Int64, force bool) (bool, string) {
	if claims == nil {
		return false, "session invalid"
	}
	now := time.Now().UTC()
	if claims.ExpiresAt != nil && !claims.ExpiresAt.Time.IsZero() && !now.Before(claims.ExpiresAt.Time) {
		return false, "session expired"
	}
	if h.revoker == nil {
		return true, ""
	}
	nowNano := now.UnixNano()
	last := lastRevokeCheck.Load()
	if !force && last > 0 && time.Duration(nowNano-last) < h.frameAuthInterval {
		return true, ""
	}
	checkCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	revoked, err := h.revoker.IsTokenRevoked(checkCtx, claims)
	cancel()
	if err != nil {
		if ctx.Err() != nil {
			return false, "session closed"
		}
		h.log.WarnContext(ctx, "periodic ws token revocation check failed", slog.String("error", err.Error()))
		return true, ""
	}
	lastRevokeCheck.Store(nowNano)
	if revoked {
		return false, "session revoked"
	}
	return true, ""
}

func (h *Handler) writeLoop(
	ctx context.Context,
	cancel context.CancelFunc,
	conn *websocket.Conn,
	client *hub.Client,
	claims *auth.Claims,
	lastRevokeCheck *atomic.Int64,
	closeConn func(websocket.StatusCode, string),
) {
	ticker := time.NewTicker(h.pingInterval)
	defer ticker.Stop()

	authTicker := time.NewTicker(h.authCheckInterval)
	defer authTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case payload := <-client.Send:
			wCtx, wCancel := context.WithTimeout(ctx, h.writeTimeout)
			err := conn.Write(wCtx, websocket.MessageText, payload)
			wCancel()
			if err != nil {
				cancel()
				return
			}
		case <-authTicker.C:
			if ok, reason := h.checkSessionValid(ctx, claims, lastRevokeCheck, true); !ok {
				closeConn(websocket.StatusPolicyViolation, reason)
				cancel()
				return
			}
		case <-ticker.C:
			pCtx, pCancel := context.WithTimeout(ctx, h.writeTimeout)
			err := conn.Ping(pCtx)
			pCancel()
			if err != nil {
				cancel()
				return
			}
		}
	}
}

func (h *Handler) dispatchClientFrame(
	ctx context.Context,
	claims *auth.Claims,
	client *hub.Client,
	frame ClientFrame,
	lastRevokeCheck *atomic.Int64,
	closeConn func(websocket.StatusCode, string),
) bool {
	opCtx, cancel := context.WithTimeout(ctx, opTimeout)
	defer cancel()

	switch strings.ToLower(strings.TrimSpace(frame.Type)) {
	case "ping":
		enqueueJSON(client, map[string]any{
			"type":       "pong",
			"request_id": frame.RequestID,
			"ts":         time.Now().UTC().Format(time.RFC3339Nano),
		})

	case "send":
		if ok, reason := h.checkSessionValid(opCtx, claims, lastRevokeCheck, false); !ok {
			closeConn(websocket.StatusPolicyViolation, reason)
			return false
		}
		out, err := h.svc.SendMessage(opCtx, claims, service.SendMessageInput{
			ConversationID: frame.ConversationID,
			Kind:           frame.Kind,
			Body:           frame.Body,
			RefID:          frame.RefID,
			Metadata:       frame.Metadata,
			ClientMsgID:    frame.ClientMsgID,
		})
		if err != nil {
			code, msg := classifyFrameError(err)
			h.sendError(client, frame.RequestID, code, msg)
			return true
		}
		ack := map[string]any{
			"type":       "ack",
			"request_id": frame.RequestID,
			"message":    service.ToWireMessage(out.Message),
		}
		if out.AutoReply != nil {
			ack["auto_reply"] = service.ToWireMessage(*out.AutoReply)
		}
		enqueueJSON(client, ack)

	case "read":
		if ok, reason := h.checkSessionValid(opCtx, claims, lastRevokeCheck, false); !ok {
			closeConn(websocket.StatusPolicyViolation, reason)
			return false
		}
		res, err := h.svc.MarkRead(opCtx, claims, frame.ConversationID, frame.LastReadSeq, frame.MessageID)
		if err != nil {
			code, msg := classifyFrameError(err)
			h.sendError(client, frame.RequestID, code, msg)
			return true
		}
		enqueueJSON(client, map[string]any{
			"type":            "read_ack",
			"request_id":      frame.RequestID,
			"conversation_id": res.ConversationID,
			"last_read_seq":   res.LastReadSeq,
			"unread_count":    res.UnreadCount,
		})

	case "sync":
		if ok, reason := h.checkSessionValid(opCtx, claims, lastRevokeCheck, false); !ok {
			closeConn(websocket.StatusPolicyViolation, reason)
			return false
		}
		h.handleSync(opCtx, claims, client, frame.RequestID, frame.ConversationID, frame.After, frame.Limit)

	default:
		h.sendError(client, frame.RequestID, "INVALID_ARGUMENT", "Yêu cầu không được hỗ trợ.")
	}
	return true
}

func (h *Handler) handleSync(
	ctx context.Context,
	claims *auth.Claims,
	client *hub.Client,
	requestID, conversationID, after string,
	limit int32,
) {
	res, err := h.svc.ListMissedMessages(ctx, claims, conversationID, after, limit)
	if err != nil {
		code, msg := classifyFrameError(err)
		h.sendError(client, requestID, code, msg)
		return
	}
	wireMsgs := make([]service.WireMessage, 0, len(res.Messages))
	for _, m := range res.Messages {
		wireMsgs = append(wireMsgs, service.ToWireMessage(m))
	}
	enqueueJSON(client, map[string]any{
		"type":            "sync_result",
		"request_id":      requestID,
		"conversation_id": conversationID,
		"messages":        wireMsgs,
		"latest_cursor":   res.LatestCursor,
		"has_more":        res.HasMore,
	})
}

func (h *Handler) sendError(client *hub.Client, requestID, code, message string) {
	enqueueJSON(client, map[string]any{
		"type":       "error",
		"request_id": requestID,
		"code":       code,
		"message":    message,
	})
}

func enqueueJSON(client *hub.Client, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	select {
	case client.Send <- raw:
	default:
	}
}

func classifyFrameError(err error) (string, string) {
	switch {
	case errors.Is(err, service.ErrUnauthenticated):
		return "UNAUTHENTICATED", "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
	case errors.Is(err, service.ErrBuyerBlockedByShop):
		return "BUYER_BLOCKED_BY_SHOP", "Cửa hàng đã chặn tin nhắn từ tài khoản của bạn."
	case errors.Is(err, service.ErrVoucherMessageSellerOnly):
		return "VOUCHER_MESSAGE_SELLER_ONLY", "Chỉ cửa hàng mới có thể gửi thẻ mã giảm giá trong tin nhắn."
	case errors.Is(err, service.ErrVoucherUnavailable):
		return "FAILED_PRECONDITION", "Mã giảm giá không tồn tại, không thuộc cửa hàng hoặc đã hết hiệu lực."
	case errors.Is(err, service.ErrServiceUnavailable):
		return "UNAVAILABLE", "Dịch vụ xác minh tạm thời không khả dụng. Vui lòng thử lại sau."
	case errors.Is(err, service.ErrForbidden):
		return "FORBIDDEN", "Bạn không có quyền thao tác trên hội thoại này."
	case errors.Is(err, service.ErrNotFound), errors.Is(err, store.ErrNotFound):
		return "NOT_FOUND", "Không tìm thấy hội thoại hoặc tin nhắn tương ứng."
	case errors.Is(err, service.ErrBannedContent):
		return "BANNED_CONTENT", "Nội dung tin nhắn chứa từ khóa không được phép. Vui lòng chỉnh sửa và thử lại."
	case errors.Is(err, service.ErrInvalidArgument),
		errors.Is(err, store.ErrInvalidArgument),
		errors.Is(err, store.ErrInvalidCursor),
		errors.Is(err, validator.ErrInvalidImage):
		return "INVALID_ARGUMENT", "Dữ liệu tin nhắn hoặc ảnh đính kèm không hợp lệ. Vui lòng kiểm tra và thử lại."
	default:
		return "INTERNAL", "Không thể gửi tin nhắn. Vui lòng thử lại."
	}
}

func writeHTTPError(w http.ResponseWriter, statusCode int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]string{
			"code":    code,
			"message": message,
		},
	})
}

func buildOriginPatterns(siteRootDomain string, extra []string) []string {
	patterns := []string{
		"localhost",
		"localhost:*",
		"127.0.0.1",
		"127.0.0.1:*",
		"[::1]",
		"[::1]:*",
	}
	if root := strings.TrimSpace(strings.ToLower(siteRootDomain)); root != "" {
		root = stripOriginScheme(root)
		patterns = append(patterns, root, root+":*", "*."+root, "*."+root+":*")
	}
	for _, raw := range extra {
		if cleaned := stripOriginScheme(raw); cleaned != "" {
			patterns = append(patterns, cleaned)
		}
	}
	return patterns
}

func stripOriginScheme(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "https://")
	s = strings.TrimPrefix(s, "http://")
	s = strings.TrimRight(s, "/")
	return s
}
