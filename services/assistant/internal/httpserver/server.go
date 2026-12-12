package httpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/redis/go-redis/v9"
)

// ChatStreamer is the minimal service interface required by the SSE chat HTTP handler.
type ChatStreamer interface {
	StreamChat(ctx context.Context, cc tools.CallContext, req service.ChatRequest, emit func(service.SSEEvent) error) error
}

// Config configures the assistant HTTP server.
type Config struct {
	ServiceName       string
	Service           ChatStreamer
	AuthManager       *auth.Manager
	RevocationChecker auth.TokenRevocationChecker
	RED               *metrics.RED
	Gatherer          prometheus.Gatherer
	ReadyCheck        func(context.Context) error
	Logger            *slog.Logger
}

// NewRedisRevocationChecker adapts a go-redis client to pkg/common/auth's shared
// single-MGET revocation checker (`user:revoked_jti:<jti>` and `user:revoked_before:<sub>`).
func NewRedisRevocationChecker(client *redis.Client) auth.TokenRevocationChecker {
	if client == nil {
		return auth.NewMGetRevocationChecker(nil)
	}
	return auth.NewMGetRevocationChecker(auth.MGetFunc(func(ctx context.Context, keys ...string) ([]any, error) {
		return client.MGet(ctx, keys...).Result()
	}))
}

type errorEnvelope struct {
	Error errorBody `json:"error"`
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	TraceID string `json:"trace_id,omitempty"`
}

// New constructs the chi HTTP handler exposing /assistant/chat (SSE) plus /healthz, /readyz, /metrics.
func New(cfg Config) http.Handler {
	svcName := cfg.ServiceName
	if svcName == "" {
		svcName = "assistant"
	}
	gatherer := cfg.Gatherer
	if gatherer == nil {
		gatherer = prometheus.DefaultGatherer
	}
	log := cfg.Logger
	if log == nil {
		log = slog.Default()
	}

	r := chi.NewRouter()
	r.Use(telemetry.HTTPMiddleware(svcName))
	if cfg.RED != nil {
		r.Use(cfg.RED.HTTPMiddleware())
	}

	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{
			"status":  "ok",
			"service": svcName,
		})
	})

	r.Get("/readyz", func(w http.ResponseWriter, req *http.Request) {
		if cfg.ReadyCheck != nil {
			if err := cfg.ReadyCheck(req.Context()); err != nil {
				log.WarnContext(req.Context(), "readiness check failed",
					slog.String("service", svcName),
					slog.String("error", err.Error()),
				)
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{
					"status":  "not_ready",
					"service": svcName,
				})
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]string{
			"status":  "ready",
			"service": svcName,
		})
	})

	r.Handle("/metrics", promhttp.HandlerFor(gatherer, promhttp.HandlerOpts{}))

	chatHandler := handleChatSSE(cfg.Service, cfg.AuthManager, cfg.RevocationChecker, log)
	r.Post("/assistant/chat", chatHandler)

	return r
}

func handleChatSSE(svc ChatStreamer, jwtMgr *auth.Manager, revoker auth.TokenRevocationChecker, log *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if svc == nil {
			writeError(w, r, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "assistant service not ready", 0)
			return
		}

		// Optional Bearer JWT: invalid/revoked token -> 401 (revocation store error -> fail-closed 503);
		// missing token -> anonymous public RAG.
		var cc tools.CallContext
		authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
		if authHeader != "" {
			if jwtMgr == nil {
				writeError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "authentication verifier unavailable", 0)
				return
			}
			claims, err := jwtMgr.VerifyAccessToken(authHeader)
			if err != nil {
				writeError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "invalid or expired access token", 0)
				return
			}
			if revoker != nil {
				revoked, rErr := revoker.IsTokenRevoked(ctx, claims)
				if rErr != nil {
					log.ErrorContext(ctx, "token revocation check failed", slog.String("error", rErr.Error()))
					writeError(w, r, http.StatusServiceUnavailable, "UNAVAILABLE", "authentication service unavailable", 0)
					return
				}
				if revoked {
					writeError(w, r, http.StatusUnauthorized, "UNAUTHENTICATED", "access token has been revoked", 0)
					return
				}
			}
			cc.UserID = claims.UserID()
			cc.UserRole = claims.Role
			cc.SellerShopID = claims.ShopID
			cc.RawBearer = authHeader
		}

		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		var req service.ChatRequest
		dec := json.NewDecoder(r.Body)
		if err := dec.Decode(&req); err != nil {
			writeError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid JSON request body", 0)
			return
		}
		req.ClientIP = extractClientIP(r)
		if rawShopID := strings.TrimSpace(req.ShopID); rawShopID != "" {
			if !isSafeShopID(rawShopID) {
				writeError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid shop_id format", 0)
				return
			}
			cc.ShopID = rawShopID
		}
		if host := strings.TrimSpace(req.Host); host != "" {
			cc.SiteHost = host
		}
		if req.Preview {
			if !strings.EqualFold(cc.UserRole, "seller") ||
				strings.TrimSpace(cc.SellerShopID) == "" ||
				strings.TrimSpace(cc.ShopID) == "" ||
				strings.TrimSpace(cc.ShopID) != strings.TrimSpace(cc.SellerShopID) {
				writeError(w, r, http.StatusForbidden, "PREVIEW_FORBIDDEN", "Chỉ chủ cửa hàng mới có quyền chạy thử Trợ lý AI của cửa hàng mình.", 0)
				return
			}
			cc.Preview = true
		}

		// Clear write deadline so long-lived SSE streams are not terminated prematurely.
		rc := http.NewResponseController(w) //nolint:bodyclose // wraps ResponseWriter, not an *http.Response body
		_ = rc.SetWriteDeadline(time.Time{})

		flusher, _ := w.(http.Flusher)
		started := false

		emit := func(ev service.SSEEvent) error {
			if !started {
				started = true
				w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
				w.Header().Set("Cache-Control", "no-cache")
				w.Header().Set("Connection", "keep-alive")
				w.Header().Set("X-Accel-Buffering", "no")
				w.WriteHeader(http.StatusOK)
			}
			dataBytes, err := json.Marshal(ev.Data)
			if err != nil {
				return err
			}
			if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev.Type, dataBytes); err != nil {
				return err
			}
			if flusher != nil {
				flusher.Flush()
			} else {
				_ = rc.Flush()
			}
			return nil
		}

		err := svc.StreamChat(ctx, cc, req, emit)
		if err == nil {
			return
		}

		statusCode, errCode, msg, retryAfter := mapDomainError(err)
		if !started {
			if statusCode >= http.StatusInternalServerError {
				log.WarnContext(ctx, "assistant chat request failed",
					slog.String("code", errCode),
					slog.String("error", err.Error()),
				)
			}
			writeError(w, r, statusCode, errCode, msg, retryAfter)
			return
		}

		// Already streaming SSE: emit terminal "error" SSE event and flush.
		log.WarnContext(ctx, "assistant SSE stream ended with error",
			slog.String("code", errCode),
			slog.String("error", err.Error()),
		)
		_ = emit(service.SSEEvent{
			Type: "error",
			Data: errorBody{
				Code:    errCode,
				Message: msg,
				TraceID: telemetry.TraceIDFromContext(ctx),
			},
		})
	}
}

func mapDomainError(err error) (statusCode int, code, message string, retryAfterSec int64) {
	code = service.ErrorCode(err)
	retryAfterSec = service.RetryAfterSeconds(err)
	switch {
	case errors.Is(err, service.ErrUnauthorized):
		return http.StatusUnauthorized, code, err.Error(), 0
	case errors.Is(err, service.ErrForbidden):
		return http.StatusForbidden, code, err.Error(), 0
	case errors.Is(err, service.ErrInvalidArgument):
		return http.StatusBadRequest, code, err.Error(), 0
	case errors.Is(err, service.ErrNotFound):
		return http.StatusNotFound, code, err.Error(), 0
	case errors.Is(err, service.ErrFailedPrecondition):
		return http.StatusConflict, code, err.Error(), 0
	case errors.Is(err, service.ErrUnavailable):
		return http.StatusServiceUnavailable, code, err.Error(), 0
	case errors.Is(err, service.ErrRateLimited), errors.Is(err, service.ErrBudgetExceeded), errors.Is(err, service.ErrAbuseLocked):
		if retryAfterSec <= 0 {
			retryAfterSec = 60
		}
		return http.StatusTooManyRequests, code, err.Error(), retryAfterSec
	default:
		return http.StatusBadGateway, "UPSTREAM_ERROR", "Trợ lý AI tạm thời gặp sự cố. Vui lòng thử lại sau.", 0
	}
}

func writeError(w http.ResponseWriter, r *http.Request, status int, code, message string, retryAfterSec int64) {
	if retryAfterSec > 0 {
		w.Header().Set("Retry-After", strconv.FormatInt(retryAfterSec, 10))
	}
	writeJSON(w, status, errorEnvelope{
		Error: errorBody{
			Code:    code,
			Message: message,
			TraceID: telemetry.TraceIDFromContext(r.Context()),
		},
	})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func isSafeShopID(s string) bool {
	if len(s) == 0 || len(s) > 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		if !isAlphaNum && c != '-' && c != '_' {
			return false
		}
	}
	return true
}

func isTrustedInternalPeer(remoteAddr string) bool {
	host := strings.TrimSpace(remoteAddr)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate()
}

func extractClientIP(r *http.Request) string {
	remoteHost := strings.TrimSpace(r.RemoteAddr)
	if h, _, err := net.SplitHostPort(remoteHost); err == nil {
		remoteHost = h
	}
	// Only honor forwarded proxy headers when the direct TCP peer is a trusted internal proxy/loopback (M-27).
	if isTrustedInternalPeer(remoteHost) {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			parts := strings.Split(xff, ",")
			var rightmostValid string
			for i := len(parts) - 1; i >= 0; i-- {
				cand := strings.TrimSpace(parts[i])
				if parsed := net.ParseIP(cand); parsed != nil {
					if rightmostValid == "" {
						rightmostValid = parsed.String()
					}
					if !parsed.IsLoopback() && !parsed.IsPrivate() {
						return parsed.String()
					}
				}
			}
			if rightmostValid != "" {
				return rightmostValid
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			if parsed := net.ParseIP(xri); parsed != nil {
				return parsed.String()
			}
		}
	}
	return remoteHost
}
