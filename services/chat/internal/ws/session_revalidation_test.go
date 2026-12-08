package ws

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/coder/websocket"
	"github.com/golang-jwt/jwt/v5"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/service"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/ticket"
	"github.com/redis/go-redis/v9"
)

func TestWebSocket_RejectsExpiredTicketUpgradeAndRevokedReadSyncFrames(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	const secret = "ws-revalidation-read-sync-secret"
	jwtMgr, err := authtest.NewManager(secret, auth.DefaultAccessTTL)
	if err != nil {
		t.Fatalf("jwt manager: %v", err)
	}
	ticketMgr, err := ticket.NewManager(rdb, secret, 60*time.Second)
	if err != nil {
		t.Fatalf("ticket manager: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	st := store.NewMemStore()
	h := hub.New(rdb, "ws-reval-inst", nil, nil)
	go h.Run(ctx)
	waitCtx, waitCancel := context.WithTimeout(ctx, 3*time.Second)
	defer waitCancel()
	if err := h.WaitSubscribed(waitCtx); err != nil {
		t.Fatalf("hub subscribe: %v", err)
	}

	svc := service.NewChatService(st, h, ticketMgr, nil, nil)
	handler := NewHandler(svc, h, jwtMgr, ticketMgr, Config{
		SiteRootDomain:    "nexusmart.localhost",
		PingInterval:      5 * time.Second,
		AuthCheckInterval: 30 * time.Second,
		ShutdownCtx:       ctx,
	}, nil)
	srv := httptest.NewServer(handler)
	defer srv.Close()
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")

	t.Run("expired original JWT ticket is rejected before WS upgrade and initial sync", func(t *testing.T) {
		expiredClaims := &auth.Claims{
			Role: "buyer",
			RegisteredClaims: jwt.RegisteredClaims{
				Subject:   "buyer-expired-ticket",
				ID:        "jti-expired-ticket",
				IssuedAt:  jwt.NewNumericDate(time.Now().UTC().Add(-15 * time.Minute)),
				ExpiresAt: jwt.NewNumericDate(time.Now().UTC().Add(-5 * time.Second)),
			},
		}
		rawTicket, _, err := ticketMgr.Create(ctx, expiredClaims)
		if err != nil {
			t.Fatalf("Create ticket: %v", err)
		}

		conn, resp, dialErr := websocket.Dial(ctx, wsURL+"?ticket="+rawTicket+"&after=0", nil)
		if dialErr == nil {
			_ = conn.CloseNow()
			t.Fatalf("expected HTTP 401 for ticket whose original JWT expired, but WS upgrade succeeded")
		}
		if resp == nil || resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected HTTP 401, got resp=%v err=%v", resp, dialErr)
		}
	})

	t.Run("revoked live session closes on sync frame", func(t *testing.T) {
		buyerTok, buyerJTI, _, err := jwtMgr.SignAccessToken("buyer-rev-sync", "buyer", "")
		if err != nil {
			t.Fatalf("sign buyer token: %v", err)
		}
		buyerClaims, _ := jwtMgr.VerifyAccessToken(buyerTok)
		conv, _, _, err := svc.CreateOrGetConversation(ctx, buyerClaims, "shop-rev-sync", "", "")
		if err != nil {
			t.Fatalf("CreateOrGetConversation: %v", err)
		}

		conn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
			HTTPHeader: http.Header{"Authorization": []string{"Bearer " + buyerTok}},
		})
		if err != nil {
			t.Fatalf("dial sync conn: %v", err)
		}
		defer conn.CloseNow()
		_ = readJSONFrame(ctx, t, conn) // connected

		// Revoke session AFTER upgrade, before periodic authTicker fires.
		_ = mr.Set("user:revoked_jti:"+buyerJTI, "1")
		writeJSONFrame(ctx, t, conn, map[string]any{
			"type":            "sync",
			"request_id":      "rev-sync-1",
			"conversation_id": conv.ID,
			"after":           "0",
			"limit":           20,
		})
		readCtx, readCancel := context.WithTimeout(ctx, 2*time.Second)
		_, raw, readErr := conn.Read(readCtx)
		readCancel()
		if got := websocket.CloseStatus(readErr); got != websocket.StatusPolicyViolation {
			t.Fatalf("sync after revocation: close status = %v (raw=%s err=%v), want StatusPolicyViolation", got, string(raw), readErr)
		}
	})

	t.Run("revoked live session closes on read frame", func(t *testing.T) {
		buyerTok, buyerJTI, _, err := jwtMgr.SignAccessToken("buyer-rev-read", "buyer", "")
		if err != nil {
			t.Fatalf("sign buyer token: %v", err)
		}
		buyerClaims, _ := jwtMgr.VerifyAccessToken(buyerTok)
		conv, _, _, err := svc.CreateOrGetConversation(ctx, buyerClaims, "shop-rev-read", "", "")
		if err != nil {
			t.Fatalf("CreateOrGetConversation: %v", err)
		}

		conn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
			HTTPHeader: http.Header{"Authorization": []string{"Bearer " + buyerTok}},
		})
		if err != nil {
			t.Fatalf("dial read conn: %v", err)
		}
		defer conn.CloseNow()
		_ = readJSONFrame(ctx, t, conn) // connected

		// Revoke session AFTER upgrade, before periodic authTicker fires.
		_ = mr.Set("user:revoked_jti:"+buyerJTI, "1")
		writeJSONFrame(ctx, t, conn, map[string]any{
			"type":            "read",
			"request_id":      "rev-read-1",
			"conversation_id": conv.ID,
			"last_read_seq":   1,
		})
		readCtx, readCancel := context.WithTimeout(ctx, 2*time.Second)
		_, raw, readErr := conn.Read(readCtx)
		readCancel()
		if got := websocket.CloseStatus(readErr); got != websocket.StatusPolicyViolation {
			t.Fatalf("read after revocation: close status = %v (raw=%s err=%v), want StatusPolicyViolation", got, string(raw), readErr)
		}
	})
}
