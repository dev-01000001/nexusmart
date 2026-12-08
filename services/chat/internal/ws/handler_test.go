package ws

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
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
	"github.com/nexusmart/core/services/chat/internal/validator"
	"github.com/redis/go-redis/v9"
)

func readJSONFrame(ctx context.Context, t *testing.T, conn *websocket.Conn) map[string]any {
	t.Helper()
	rCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	_, raw, err := conn.Read(rCtx)
	if err != nil {
		t.Fatalf("read ws frame: %v", err)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("unmarshal ws frame %q: %v", string(raw), err)
	}
	return out
}

func writeJSONFrame(ctx context.Context, t *testing.T, conn *websocket.Conn, v any) {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal frame: %v", err)
	}
	wCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := conn.Write(wCtx, websocket.MessageText, raw); err != nil {
		t.Fatalf("write ws frame: %v", err)
	}
}

func TestWebSocketAuthFramesSyncPermissionsAndMultiInstance(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	const secret = "ws-unit-test-secret"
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
	hubA := hub.New(rdb, "ws-inst-a", nil, nil)
	hubB := hub.New(rdb, "ws-inst-b", nil, nil)
	go hubA.Run(ctx)
	go hubB.Run(ctx)

	waitCtx, waitCancel := context.WithTimeout(ctx, 3*time.Second)
	defer waitCancel()
	if err := hubA.WaitSubscribed(waitCtx); err != nil {
		t.Fatalf("hubA subscribe: %v", err)
	}
	if err := hubB.WaitSubscribed(waitCtx); err != nil {
		t.Fatalf("hubB subscribe: %v", err)
	}

	svcA := service.NewChatService(st, hubA, ticketMgr, nil, nil)
	svcB := service.NewChatService(st, hubB, ticketMgr, nil, nil)

	hA := NewHandler(svcA, hubA, jwtMgr, ticketMgr, Config{SiteRootDomain: "nexusmart.localhost", PingInterval: 2 * time.Second, ShutdownCtx: ctx}, nil)
	hB := NewHandler(svcB, hubB, jwtMgr, ticketMgr, Config{SiteRootDomain: "nexusmart.localhost", PingInterval: 2 * time.Second, ShutdownCtx: ctx}, nil)

	srvA := httptest.NewServer(hA)
	defer srvA.Close()
	srvB := httptest.NewServer(hB)
	defer srvB.Close()

	wsURLA := "ws" + strings.TrimPrefix(srvA.URL, "http")
	wsURLB := "ws" + strings.TrimPrefix(srvB.URL, "http")

	// Mint tokens for buyer, seller, and unrelated buyer.
	buyerTok, buyerJTI, _, _ := jwtMgr.SignAccessToken("buyer-1", "buyer", "")
	sellerTok, _, _, _ := jwtMgr.SignAccessToken("seller-1", "seller", "shop-1")
	intruderTok, _, _, _ := jwtMgr.SignAccessToken("buyer-99", "buyer", "")

	// 1. Missing credentials -> 401 before upgrade.
	if _, resp, err := websocket.Dial(ctx, wsURLA, nil); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without creds, got resp=%v err=%v", resp, err)
	}

	// 2. Revoked JTI -> 401 before upgrade.
	revokedTok, revokedJTI, _, _ := jwtMgr.SignAccessToken("buyer-rev", "buyer", "")
	_ = mr.Set("user:revoked_jti:"+revokedJTI, "1")
	if _, resp, err := websocket.Dial(ctx, wsURLA, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + revokedTok}},
	}); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for revoked JTI, got resp=%v err=%v", resp, err)
	}

	// Create conversation via service.
	buyerClaims, _ := jwtMgr.VerifyAccessToken(buyerTok)
	conv, _, _, err := svcA.CreateOrGetConversation(ctx, buyerClaims, "shop-1", "", "")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	// 3. Buyer connects to Instance A using single-use ?ticket=<t> (and replay MUST fail!).
	rawTicket, _, err := svcA.CreateWSTicket(ctx, buyerClaims)
	if err != nil {
		t.Fatalf("create ticket: %v", err)
	}
	buyerConn, _, err := websocket.Dial(ctx, wsURLA+"?ticket="+rawTicket, nil)
	if err != nil {
		t.Fatalf("buyer dial via ticket: %v", err)
	}
	defer buyerConn.CloseNow()

	// Replaying the same ticket fails with 401.
	if _, resp, err := websocket.Dial(ctx, wsURLA+"?ticket="+rawTicket, nil); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on ticket replay, got resp=%v err=%v", resp, err)
	}

	connFrame := readJSONFrame(ctx, t, buyerConn)
	if connFrame["type"] != "connected" || connFrame["user_id"] != "buyer-1" || connFrame["instance_id"] != "ws-inst-a" {
		t.Fatalf("unexpected buyer connected frame: %+v", connFrame)
	}

	// 4. Seller connects to Instance B using BFF cookie `nm_at`.
	sellerConn, _, err := websocket.Dial(ctx, wsURLB, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": []string{"nm_at=" + sellerTok}},
	})
	if err != nil {
		t.Fatalf("seller dial via cookie: %v", err)
	}
	defer sellerConn.CloseNow()

	sellerConnFrame := readJSONFrame(ctx, t, sellerConn)
	if sellerConnFrame["type"] != "connected" || sellerConnFrame["shop_id"] != "shop-1" || sellerConnFrame["instance_id"] != "ws-inst-b" {
		t.Fatalf("unexpected seller connected frame: %+v", sellerConnFrame)
	}

	// 5. Ping/pong works.
	writeJSONFrame(ctx, t, buyerConn, map[string]any{"type": "ping", "request_id": "p1"})
	pong := readJSONFrame(ctx, t, buyerConn)
	if pong["type"] != "pong" || pong["request_id"] != "p1" {
		t.Fatalf("unexpected pong: %+v", pong)
	}

	// 6. Buyer sends message on Instance A -> Seller on Instance B receives real-time message frame via Redis Pub/Sub!
	writeJSONFrame(ctx, t, buyerConn, map[string]any{
		"type":            "send",
		"request_id":      "req-1",
		"conversation_id": conv.ID,
		"kind":            "text",
		"body":            "Hello across instances!",
		"client_msg_id":   "c-1",
	})

	// Seller receives real-time message from inst-a!
	sellerMsg := readJSONFrame(ctx, t, sellerConn)
	if sellerMsg["type"] != "message" || sellerMsg["instance_id"] != "ws-inst-a" {
		t.Fatalf("expected cross-instance message frame on seller, got %+v", sellerMsg)
	}
	msgPayload := sellerMsg["message"].(map[string]any)
	msgSeq := int64(msgPayload["seq"].(float64))
	if msgPayload["body"] != "Hello across instances!" {
		t.Fatalf("unexpected message body: %+v", msgPayload)
	}

	// Drain buyer's ack + broadcast echo (order between ack & pubsub message may vary).
	gotAck := false
	for i := 0; i < 2; i++ {
		f := readJSONFrame(ctx, t, buyerConn)
		if f["type"] == "ack" && f["request_id"] == "req-1" {
			gotAck = true
		}
	}
	if !gotAck {
		t.Fatal("buyer did not receive send ack")
	}

	// 7. Seller marks read on Instance B -> Buyer on Instance A receives real-time read_receipt!
	writeJSONFrame(ctx, t, sellerConn, map[string]any{
		"type":            "read",
		"request_id":      "r-1",
		"conversation_id": conv.ID,
		"last_read_seq":   msgSeq,
	})
	receipt := readJSONFrame(ctx, t, buyerConn)
	if receipt["type"] != "read_receipt" || receipt["reader_role"] != "seller" || int64(receipt["last_read_seq"].(float64)) != msgSeq {
		t.Fatalf("expected read_receipt on buyer, got %+v", receipt)
	}

	// 8. Intruder sends frame on conv.ID -> receives structured FORBIDDEN error frame without dropping socket!
	intruderConn, _, err := websocket.Dial(ctx, wsURLA, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + intruderTok}},
	})
	if err != nil {
		t.Fatalf("intruder dial: %v", err)
	}
	defer intruderConn.CloseNow()
	_ = readJSONFrame(ctx, t, intruderConn) // connected

	writeJSONFrame(ctx, t, intruderConn, map[string]any{
		"type":            "send",
		"request_id":      "bad-1",
		"conversation_id": conv.ID,
		"kind":            "text",
		"body":            "intrusion",
	})
	errFrame := readJSONFrame(ctx, t, intruderConn)
	if errFrame["type"] != "error" || errFrame["code"] != "FORBIDDEN" || errFrame["request_id"] != "bad-1" {
		t.Fatalf("expected FORBIDDEN error frame, got %+v", errFrame)
	}
	// Socket must remain alive after error!
	writeJSONFrame(ctx, t, intruderConn, map[string]any{"type": "ping", "request_id": "alive"})
	if f := readJSONFrame(ctx, t, intruderConn); f["type"] != "pong" {
		t.Fatalf("expected socket to stay alive after error frame, got %+v", f)
	}

	// 9. Reconnect catch-up via ?after=<cursor> returns missed messages immediately!
	sellerClaims, _ := jwtMgr.VerifyAccessToken(sellerTok)
	_, err = svcB.SendMessage(ctx, sellerClaims, service.SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Missed while offline",
	})
	if err != nil {
		t.Fatalf("send missed msg: %v", err)
	}

	// Reconnect buyer with ?after=<msgSeq> using Bearer JWT.
	_ = buyerJTI
	reconnectConn, _, err := websocket.Dial(ctx, wsURLA+"?after="+strconv.FormatInt(msgSeq, 10), &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + buyerTok}},
	})
	if err != nil {
		t.Fatalf("reconnect dial: %v", err)
	}
	defer reconnectConn.CloseNow()

	_ = readJSONFrame(ctx, t, reconnectConn) // connected
	syncFrame := readJSONFrame(ctx, t, reconnectConn)
	if syncFrame["type"] != "sync_result" {
		t.Fatalf("expected sync_result after ?after= connect, got %+v", syncFrame)
	}
	items := syncFrame["messages"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["body"] != "Missed while offline" {
		t.Fatalf("expected 1 missed message, got %+v", items)
	}
}

func TestWebSocketOriginPolicyTicketVsCookie(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	const secret = "ws-origin-test-secret"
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
	h := hub.New(rdb, "ws-origin-inst", nil, nil)
	go h.Run(ctx)
	waitCtx, waitCancel := context.WithTimeout(ctx, 3*time.Second)
	defer waitCancel()
	if err := h.WaitSubscribed(waitCtx); err != nil {
		t.Fatalf("hub subscribe: %v", err)
	}

	svc := service.NewChatService(st, h, ticketMgr, nil, nil)
	handler := NewHandler(svc, h, jwtMgr, ticketMgr, Config{
		SiteRootDomain: "nexusmart.localhost",
		PingInterval:   2 * time.Second,
		ShutdownCtx:    ctx,
	}, nil)

	srv := httptest.NewServer(handler)
	defer srv.Close()
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")

	buyerTok, _, _, _ := jwtMgr.SignAccessToken("buyer-origin", "buyer", "")
	buyerClaims, _ := jwtMgr.VerifyAccessToken(buyerTok)

	// 1. Direct ticket auth allows custom shop domain Origin (not in *.SITE_ROOT_DOMAIN).
	t1, _, err := svc.CreateWSTicket(ctx, buyerClaims)
	if err != nil {
		t.Fatalf("create ticket 1: %v", err)
	}
	conn1, _, err := websocket.Dial(ctx, wsURL+"?ticket="+t1, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{"https://custom-brand.vn"}},
	})
	if err != nil {
		t.Fatalf("ticket auth with custom domain Origin should succeed, got err=%v", err)
	}
	_ = readJSONFrame(ctx, t, conn1)
	_ = conn1.CloseNow()

	// 2. Ticket auth with custom domain Origin still succeeds even when an ambient cookie is also sent.
	t2, _, err := svc.CreateWSTicket(ctx, buyerClaims)
	if err != nil {
		t.Fatalf("create ticket 2: %v", err)
	}
	conn2, _, err := websocket.Dial(ctx, wsURL+"?ticket="+t2, &websocket.DialOptions{
		HTTPHeader: http.Header{
			"Origin": []string{"https://another-custom-shop.example"},
			"Cookie": []string{"nm_at=" + buyerTok},
		},
	})
	if err != nil {
		t.Fatalf("ticket auth with ambient cookie and custom Origin should succeed, got err=%v", err)
	}
	_ = readJSONFrame(ctx, t, conn2)
	_ = conn2.CloseNow()

	// 3. Invalid ticket + valid cookie fails with 401 and must NOT fall back to cookie.
	if _, resp, err := websocket.Dial(ctx, wsURL+"?ticket=invalid-ticket", &websocket.DialOptions{
		HTTPHeader: http.Header{
			"Origin": []string{"http://shop.nexusmart.localhost:3300"},
			"Cookie": []string{"nm_at=" + buyerTok},
		},
	}); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("invalid ticket with valid cookie must return 401, got resp=%v err=%v", resp, err)
	}

	// 4. Cookie auth MUST reject untrusted / custom domain Origins with 403.
	for _, tc := range []struct {
		name   string
		cookie string
		origin string
	}{
		{name: "dev_cookie_evil_origin", cookie: "nm_at=" + buyerTok, origin: "https://evil.example"},
		{name: "host_cookie_custom_origin", cookie: "__Host-nm_at=" + buyerTok, origin: "https://custom-brand.vn"},
	} {
		if _, resp, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
			HTTPHeader: http.Header{
				"Origin": []string{tc.origin},
				"Cookie": []string{tc.cookie},
			},
		}); err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
			t.Fatalf("%s: expected 403 Forbidden for untrusted Origin, got resp=%v err=%v", tc.name, resp, err)
		}
	}

	// 5. Cookie auth allows trusted *.SITE_ROOT_DOMAIN Origin.
	connCookieOK, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{
			"Origin": []string{"http://bach-dang.nexusmart.localhost:3300"},
			"Cookie": []string{"nm_at=" + buyerTok},
		},
	})
	if err != nil {
		t.Fatalf("cookie auth with *.SITE_ROOT_DOMAIN Origin should succeed, got err=%v", err)
	}
	_ = readJSONFrame(ctx, t, connCookieOK)
	_ = connCookieOK.CloseNow()

	// 6. Gateway-proxied cookie auth (Bearer + X-Chat-Auth-Method: cookie) enforces strict Origin check,
	// whereas gateway-proxied ticket auth (Bearer without cookie marker) allows custom domains.
	if _, resp, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{
			"Origin":         []string{"https://evil.example"},
			"Authorization":  []string{"Bearer " + buyerTok},
			authMethodHeader: []string{"cookie"},
		},
	}); err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("gateway-proxied cookie auth with evil Origin must return 403, got resp=%v err=%v", resp, err)
	}

	connProxyTicket, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{
			"Origin":        []string{"https://custom-brand.vn"},
			"Authorization": []string{"Bearer " + buyerTok},
		},
	})
	if err != nil {
		t.Fatalf("gateway-proxied ticket/bearer auth with custom domain Origin should succeed, got err=%v", err)
	}
	_ = readJSONFrame(ctx, t, connProxyTicket)
	_ = connProxyTicket.CloseNow()
}

func TestWebSocketRevokedBeforeBlocksOldTokensAndAllowsFreshTokens(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	const secret = "ws-revoked-before-secret"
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
	h := hub.New(rdb, "ws-rev-inst", nil, nil)
	go h.Run(ctx)
	waitCtx, waitCancel := context.WithTimeout(ctx, 3*time.Second)
	defer waitCancel()
	if err := h.WaitSubscribed(waitCtx); err != nil {
		t.Fatalf("hub subscribe: %v", err)
	}

	svc := service.NewChatService(st, h, ticketMgr, nil, nil)
	handler := NewHandler(svc, h, jwtMgr, ticketMgr, Config{
		SiteRootDomain: "nexusmart.localhost",
		PingInterval:   2 * time.Second,
		ShutdownCtx:    ctx,
	}, nil)
	srv := httptest.NewServer(handler)
	defer srv.Close()
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")

	oldTok, _, _, err := jwtMgr.SignAccessToken("buyer-locked", "buyer", "")
	if err != nil {
		t.Fatalf("sign old token: %v", err)
	}
	oldClaims, err := jwtMgr.VerifyAccessToken(oldTok)
	if err != nil {
		t.Fatalf("verify old token: %v", err)
	}
	oldTicket, _, err := svc.CreateWSTicket(ctx, oldClaims)
	if err != nil {
		t.Fatalf("create ticket before lock: %v", err)
	}

	// Simulate user lock / role change / password reset setting user:revoked_before:<uid> = iat.
	_ = mr.Set("user:revoked_before:buyer-locked", strconv.FormatInt(oldClaims.IssuedAt.Unix(), 10))

	// 1. Direct Bearer auth rejected with 401.
	if _, resp, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + oldTok}},
	}); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for Bearer JWT revoked via revoked_before, got resp=%v err=%v", resp, err)
	}

	// 2. Cookie auth rejected with 401.
	if _, resp, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": []string{"nm_at=" + oldTok}},
	}); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for Cookie JWT revoked via revoked_before, got resp=%v err=%v", resp, err)
	}

	// 3. Previously minted WS ticket rejected with 401 on redeem.
	if _, resp, err := websocket.Dial(ctx, wsURL+"?ticket="+oldTicket, nil); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for WS ticket revoked via revoked_before, got resp=%v err=%v", resp, err)
	}

	// 4. Token issued strictly AFTER revoked_before succeeds.
	_ = mr.Set("user:revoked_before:buyer-locked", strconv.FormatInt(oldClaims.IssuedAt.Unix()-10, 10))
	connOK, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + oldTok}},
	})
	if err != nil {
		t.Fatalf("expected token issued after revoked_before to connect, got %v", err)
	}
	_ = readJSONFrame(ctx, t, connOK)
	_ = connOK.CloseNow()
}

func TestClassifyFrameErrorSanitizesInternalDetails(t *testing.T) {
	cases := []struct {
		name      string
		err       error
		wantCode  string
		wantMsg   string
		forbidden []string
	}{
		{
			name:      "unauthenticated hides internal detail",
			err:       fmt.Errorf("%w: token sub=usr-999111 expired", service.ErrUnauthenticated),
			wantCode:  "UNAUTHENTICATED",
			wantMsg:   "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
			forbidden: []string{"usr-999111", "expired", "token"},
		},
		{
			name:      "forbidden hides conversation uuid",
			err:       fmt.Errorf("%w: user not in conversation 123e4567-e89b-12d3-a456-426614174000", service.ErrForbidden),
			wantCode:  "FORBIDDEN",
			wantMsg:   "Bạn không có quyền thao tác trên hội thoại này.",
			forbidden: []string{"123e4567", "conversation"},
		},
		{
			name:      "not found hides store uuid",
			err:       fmt.Errorf("%w: conversation 550e8400-e29b-41d4-a716-446655440000 missing", store.ErrNotFound),
			wantCode:  "NOT_FOUND",
			wantMsg:   "Không tìm thấy hội thoại hoặc tin nhắn tương ứng.",
			forbidden: []string{"550e8400", "missing"},
		},
		{
			name:      "ssrf and dns error from image validator never leaks",
			err:       fmt.Errorf("%w: ssrf blocked host 169.254.169.254 dns lookup internal.local failed", validator.ErrInvalidImage),
			wantCode:  "INVALID_ARGUMENT",
			wantMsg:   "Dữ liệu tin nhắn hoặc ảnh đính kèm không hợp lệ. Vui lòng kiểm tra và thử lại.",
			forbidden: []string{"169.254.169.254", "ssrf", "dns", "internal.local"},
		},
		{
			name:      "invalid cursor hides internal syntax",
			err:       fmt.Errorf("%w: malformed cursor base64", store.ErrInvalidCursor),
			wantCode:  "INVALID_ARGUMENT",
			wantMsg:   "Dữ liệu tin nhắn hoặc ảnh đính kèm không hợp lệ. Vui lòng kiểm tra và thử lại.",
			forbidden: []string{"cursor", "base64"},
		},
		{
			name:      "unknown db error falls back to safe Vietnamese message",
			err:       errors.New("pq: relation chat_messages does not exist at 10.0.0.5:5432"),
			wantCode:  "INTERNAL",
			wantMsg:   "Không thể gửi tin nhắn. Vui lòng thử lại.",
			forbidden: []string{"pq:", "chat_messages", "10.0.0.5"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, msg := classifyFrameError(tc.err)
			if code != tc.wantCode {
				t.Errorf("code = %q, want %q", code, tc.wantCode)
			}
			if msg != tc.wantMsg {
				t.Errorf("msg = %q, want %q", msg, tc.wantMsg)
			}
			low := strings.ToLower(msg)
			for _, bad := range tc.forbidden {
				if strings.Contains(low, strings.ToLower(bad)) {
					t.Errorf("sanitized error leaked %q in %q", bad, msg)
				}
			}
		})
	}
}

func TestWebSocketBearerWSTokenAndUserJWTAuth(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	const (
		userKeyLabel = "ws-bearer-user-eddsa-label"
		ticketSecret = "ws-bearer-chat-only-hmac-secret"
	)
	jwtMgr, err := authtest.NewManager(userKeyLabel, auth.DefaultAccessTTL)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	ticketMgr, err := ticket.NewManager(rdb, ticketSecret, 60*time.Second)
	if err != nil {
		t.Fatalf("ticket.NewManager: %v", err)
	}
	otherTicketMgr, err := ticket.NewManager(rdb, "different-chat-hmac-secret", 60*time.Second)
	if err != nil {
		t.Fatalf("ticket.NewManager(other): %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	st := store.NewMemStore()
	h := hub.New(rdb, "ws-tok-inst", nil, nil)
	go h.Run(ctx)
	waitCtx, waitCancel := context.WithTimeout(ctx, 3*time.Second)
	defer waitCancel()
	if err := h.WaitSubscribed(waitCtx); err != nil {
		t.Fatalf("hub subscribe: %v", err)
	}

	svc := service.NewChatService(st, h, ticketMgr, nil, nil)
	handler := NewHandler(svc, h, jwtMgr, ticketMgr, Config{
		SiteRootDomain:  "nexusmart.localhost",
		PingInterval:    2 * time.Second,
		ShutdownCtx:     ctx,
		WSTokenVerifier: ticketMgr,
	}, nil)
	srv := httptest.NewServer(handler)
	defer srv.Close()
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")

	// Mint real user EdDSA JWT and exchange a WS ticket to obtain a chat-only HS256 ws_token.
	sellerJWT, _, _, err := jwtMgr.SignAccessToken("seller-ws-1", "seller", "shop-ws-1")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}
	sellerClaims, err := jwtMgr.VerifyAccessToken(sellerJWT)
	if err != nil {
		t.Fatalf("VerifyAccessToken: %v", err)
	}
	rawTicket, _, err := svc.CreateWSTicket(ctx, sellerClaims)
	if err != nil {
		t.Fatalf("CreateWSTicket: %v", err)
	}
	redeemed, err := svc.ExchangeWSTicket(ctx, rawTicket)
	if err != nil {
		t.Fatalf("ExchangeWSTicket: %v", err)
	}
	if _, verifyAsUserErr := jwtMgr.VerifyAccessToken(redeemed.WSToken); verifyAsUserErr == nil {
		t.Fatal("ws_token must NOT be verifiable by EdDSA user jwtMgr")
	}

	// 1. Valid Bearer ws_token (forwarded by gateway after ExchangeWSTicket) -> accepted.
	wsConn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + redeemed.WSToken}},
	})
	if err != nil {
		t.Fatalf("valid Bearer ws_token dial failed: %v", err)
	}
	frame := readJSONFrame(ctx, t, wsConn)
	_ = wsConn.CloseNow()
	if frame["type"] != "connected" || frame["user_id"] != "seller-ws-1" || frame["shop_id"] != "shop-ws-1" {
		t.Fatalf("unexpected connected frame for ws_token: %+v", frame)
	}

	// 2. End-user EdDSA JWT via Bearer -> still accepted.
	userConn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + sellerJWT}},
	})
	if err != nil {
		t.Fatalf("valid Bearer user JWT dial failed: %v", err)
	}
	uFrame := readJSONFrame(ctx, t, userConn)
	_ = userConn.CloseNow()
	if uFrame["type"] != "connected" || uFrame["user_id"] != "seller-ws-1" || uFrame["shop_id"] != "shop-ws-1" {
		t.Fatalf("unexpected connected frame for user JWT: %+v", uFrame)
	}

	// 3. ws_token signed with a different secret -> 401.
	otherRawTicket, _, err := otherTicketMgr.Create(ctx, sellerClaims)
	if err != nil {
		t.Fatalf("otherTicketMgr.Create: %v", err)
	}
	otherRedeemed, err := otherTicketMgr.Redeem(ctx, otherRawTicket)
	if err != nil {
		t.Fatalf("otherTicketMgr.Redeem: %v", err)
	}

	// 4. Expired ws_token signed with the real ticketSecret -> 401.
	now := time.Now().UTC()
	expiredWSTok, err := jwt.NewWithClaims(jwt.SigningMethodHS256, auth.Claims{
		Role:   "seller",
		ShopID: "shop-ws-1",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "seller-ws-1",
			ID:        "jti-expired-ws",
			IssuedAt:  jwt.NewNumericDate(now.Add(-5 * time.Minute)),
			ExpiresAt: jwt.NewNumericDate(now.Add(-1 * time.Minute)),
			Issuer:    "nexusmart-chat-ws",
		},
	}).SignedString([]byte(ticketSecret))
	if err != nil {
		t.Fatalf("sign expired ws_token: %v", err)
	}

	// 5. Wrong alg (HS384 & alg=none) -> 401.
	hs384WSTok, err := jwt.NewWithClaims(jwt.SigningMethodHS384, auth.Claims{
		Role:   "seller",
		ShopID: "shop-ws-1",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "seller-ws-1",
			ID:        "jti-hs384-ws",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(2 * time.Minute)),
			Issuer:    "nexusmart-chat-ws",
		},
	}).SignedString([]byte(ticketSecret))
	if err != nil {
		t.Fatalf("sign hs384 ws_token: %v", err)
	}
	algNoneWSTok, err := jwt.NewWithClaims(jwt.SigningMethodNone, auth.Claims{
		Role: "buyer",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "buyer-none",
			ID:        "jti-none-ws",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(2 * time.Minute)),
			Issuer:    "nexusmart-chat-ws",
		},
	}).SignedString(jwt.UnsafeAllowNoneSignatureType)
	if err != nil {
		t.Fatalf("sign alg=none ws_token: %v", err)
	}

	badBearerTokens := map[string]string{
		"wrong_secret_ws_token": otherRedeemed.WSToken,
		"expired_ws_token":      expiredWSTok,
		"hs384_ws_token":        hs384WSTok,
		"alg_none_ws_token":     algNoneWSTok,
	}
	for name, badTok := range badBearerTokens {
		if _, resp, dErr := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
			HTTPHeader: http.Header{"Authorization": []string{"Bearer " + badTok}},
		}); dErr == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("%s: expected HTTP 401, got resp=%v err=%v", name, resp, dErr)
		}
	}

	// 6. ws_token sent via BFF Cookie must be rejected with 401 (cookies only accept EdDSA user JWT).
	if _, resp, dErr := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": []string{"nm_at=" + redeemed.WSToken}},
	}); dErr == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("ws_token via Cookie: expected HTTP 401, got resp=%v err=%v", resp, dErr)
	}

	// 7. Revoked ws_token JTI -> 401 (revocation still enforced on ws_token branch).
	wsClaims, err := ticketMgr.VerifyWSToken(redeemed.WSToken)
	if err != nil {
		t.Fatalf("VerifyWSToken: %v", err)
	}
	_ = mr.Set("user:revoked_jti:"+wsClaims.JTI(), "1")
	if _, resp, dErr := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + redeemed.WSToken}},
	}); dErr == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked ws_token JTI: expected HTTP 401, got resp=%v err=%v", resp, dErr)
	}
}

func TestWebSocketM22_ClosesOnLiveTokenRevocationAndExpiration(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	const secret = "ws-m22-live-revocation-secret"
	jwtMgr, err := authtest.NewManager(secret, 300*time.Millisecond)
	if err != nil {
		t.Fatalf("jwt manager: %v", err)
	}
	longJWTMgr, err := authtest.NewManager(secret+"-long", auth.DefaultAccessTTL)
	if err != nil {
		t.Fatalf("long jwt manager: %v", err)
	}
	ticketMgr, err := ticket.NewManager(rdb, secret, 60*time.Second)
	if err != nil {
		t.Fatalf("ticket manager: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	st := store.NewMemStore()
	h := hub.New(rdb, "ws-m22-inst", nil, nil)
	go h.Run(ctx)
	waitCtx, waitCancel := context.WithTimeout(ctx, 3*time.Second)
	defer waitCancel()
	if err := h.WaitSubscribed(waitCtx); err != nil {
		t.Fatalf("hub subscribe: %v", err)
	}

	svc := service.NewChatService(st, h, ticketMgr, nil, nil)

	// Case 1: Live connection revoked mid-session -> closed with StatusPolicyViolation on send frame.
	hSend := NewHandler(svc, h, longJWTMgr, ticketMgr, Config{
		SiteRootDomain:    "nexusmart.localhost",
		PingInterval:      5 * time.Second,
		AuthCheckInterval: 5 * time.Second,
		ShutdownCtx:       ctx,
	}, nil)
	srvSend := httptest.NewServer(hSend)
	defer srvSend.Close()
	wsURLSend := "ws" + strings.TrimPrefix(srvSend.URL, "http")

	buyerTok, buyerJTI, _, err := longJWTMgr.SignAccessToken("buyer-m22-send", "buyer", "")
	if err != nil {
		t.Fatalf("sign buyer token: %v", err)
	}
	buyerClaims, _ := longJWTMgr.VerifyAccessToken(buyerTok)
	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyerClaims, "shop-m22", "", "")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	connSend, _, err := websocket.Dial(ctx, wsURLSend, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + buyerTok}},
	})
	if err != nil {
		t.Fatalf("dial send conn: %v", err)
	}
	defer connSend.CloseNow()
	_ = readJSONFrame(ctx, t, connSend) // connected

	// Revoke token AFTER upgrade, then send a message frame.
	_ = mr.Set("user:revoked_jti:"+buyerJTI, "1")
	writeJSONFrame(ctx, t, connSend, map[string]any{
		"type":            "send",
		"request_id":      "rev-send-1",
		"conversation_id": conv.ID,
		"kind":            "text",
		"body":            "should be rejected",
	})
	readCtx, readCancel := context.WithTimeout(ctx, 2*time.Second)
	_, _, readErr := connSend.Read(readCtx)
	readCancel()
	if got := websocket.CloseStatus(readErr); got != websocket.StatusPolicyViolation {
		t.Fatalf("M-22 send after revocation: close status = %v (err=%v), want StatusPolicyViolation", got, readErr)
	}

	// Case 2: Live connection whose JWT expires -> periodic check closes with StatusPolicyViolation.
	hPeriodic := NewHandler(svc, h, jwtMgr, ticketMgr, Config{
		SiteRootDomain:    "nexusmart.localhost",
		PingInterval:      5 * time.Second,
		AuthCheckInterval: 50 * time.Millisecond,
		ShutdownCtx:       ctx,
	}, nil)
	srvPeriodic := httptest.NewServer(hPeriodic)
	defer srvPeriodic.Close()
	wsURLPeriodic := "ws" + strings.TrimPrefix(srvPeriodic.URL, "http")

	shortTok, _, _, err := jwtMgr.SignAccessToken("buyer-m22-exp", "buyer", "")
	if err != nil {
		t.Fatalf("sign short token: %v", err)
	}
	connExp, _, err := websocket.Dial(ctx, wsURLPeriodic, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": []string{"Bearer " + shortTok}},
	})
	if err != nil {
		t.Fatalf("dial exp conn: %v", err)
	}
	defer connExp.CloseNow()
	_ = readJSONFrame(ctx, t, connExp) // connected

	expCtx, expCancel := context.WithTimeout(ctx, 2*time.Second)
	_, _, expErr := connExp.Read(expCtx)
	expCancel()
	if got := websocket.CloseStatus(expErr); got != websocket.StatusPolicyViolation {
		t.Fatalf("M-22 expired token periodic close: close status = %v (err=%v), want StatusPolicyViolation", got, expErr)
	}
}
