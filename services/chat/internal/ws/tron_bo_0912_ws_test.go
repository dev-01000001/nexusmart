package ws

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/chat/internal/assistantclient"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/service"
	"github.com/nexusmart/core/services/chat/internal/store"
)

type stubSupportTicketReader struct {
	tk assistantclient.SupportTicket
}

func (s stubSupportTicketReader) GetSupportTicket(_ context.Context, _ string) (assistantclient.SupportTicket, error) {
	return s.tk, nil
}

func TestClassifyFrameError_TronBo0912Codes(t *testing.T) {
	tests := []struct {
		err      error
		wantCode string
	}{
		{service.ErrBuyerBlockedByShop, "BUYER_BLOCKED_BY_SHOP"},
		{service.ErrVoucherMessageSellerOnly, "VOUCHER_MESSAGE_SELLER_ONLY"},
		{service.ErrVoucherUnavailable, "FAILED_PRECONDITION"},
		{service.ErrServiceUnavailable, "UNAVAILABLE"},
	}
	for _, tc := range tests {
		code, msg := classifyFrameError(tc.err)
		if code != tc.wantCode {
			t.Errorf("classifyFrameError(%v) code = %q, want %q", tc.err, code, tc.wantCode)
		}
		if msg == "" {
			t.Errorf("classifyFrameError(%v) returned empty message", tc.err)
		}
	}
}

func TestWebSocket_TronBo0912_BlockedVoucherAndSupportBroadcast(t *testing.T) {
	jwtMgr, err := authtest.NewManager("ws-0912-secret", auth.DefaultAccessTTL)
	if err != nil {
		t.Fatalf("jwt manager: %v", err)
	}

	buyerID := uuid.NewString()
	sellerID := uuid.NewString()
	shopID := uuid.NewString()
	cskhID := uuid.NewString()

	buyerTok, _, _, err := jwtMgr.SignAccessToken(buyerID, auth.RoleBuyer, "")
	if err != nil {
		t.Fatalf("sign buyer token: %v", err)
	}
	sellerTok, _, _, err := jwtMgr.SignAccessToken(sellerID, auth.RoleSeller, shopID)
	if err != nil {
		t.Fatalf("sign seller token: %v", err)
	}

	st := store.NewMemStore()
	h := hub.New(nil, "ws-inst-0912", nil, nil)
	conv, _, err := st.CreateOrGetConversation(context.Background(), buyerID, shopID, "shop.nexusmart.localhost")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	svc := service.NewChatService(st, h, nil, nil, nil,
		service.WithSupportTicketReader(stubSupportTicketReader{
			tk: assistantclient.SupportTicket{
				ID:                 "tk-ws-1",
				UserID:             buyerID,
				ShopID:             shopID,
				ChatConversationID: conv.ID,
				Status:             "in_progress",
				AssignedTo:         cskhID,
			},
		}),
		service.WithOutboxEnabled(false),
	)

	wsHandler := NewHandler(svc, h, jwtMgr, nil, Config{}, nil)
	ts := httptest.NewServer(wsHandler)
	defer ts.Close()
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http")

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	dial := func(tok string) *websocket.Conn {
		c, _, dErr := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
			HTTPHeader: http.Header{"Authorization": []string{"Bearer " + tok}},
		})
		if dErr != nil {
			t.Fatalf("ws dial: %v", dErr)
		}
		frame := readJSONFrame(ctx, t, c)
		if frame["type"] != "connected" {
			t.Fatalf("expected connected frame, got %+v", frame)
		}
		return c
	}

	buyerConn := dial(buyerTok)
	defer func() { _ = buyerConn.Close(websocket.StatusNormalClosure, "") }()
	sellerConn := dial(sellerTok)
	defer func() { _ = sellerConn.Close(websocket.StatusNormalClosure, "") }()

	// 1. Buyer sending kind="voucher" over WS -> VOUCHER_MESSAGE_SELLER_ONLY.
	writeJSONFrame(ctx, t, buyerConn, map[string]any{
		"type":            "send",
		"request_id":      "req-v1",
		"conversation_id": conv.ID,
		"kind":            "voucher",
		"ref_id":          "v-1",
	})
	vErrFrame := readJSONFrame(ctx, t, buyerConn)
	if vErrFrame["type"] != "error" || vErrFrame["code"] != "VOUCHER_MESSAGE_SELLER_ONLY" {
		t.Fatalf("expected VOUCHER_MESSAGE_SELLER_ONLY error frame, got %+v", vErrFrame)
	}

	// 2. Seller blocks buyer -> buyer sending over WS receives BUYER_BLOCKED_BY_SHOP.
	sellerClaims := &auth.Claims{Role: auth.RoleSeller, ShopID: shopID}
	sellerClaims.Subject = sellerID
	if _, _, err := svc.BlockBuyer(ctx, sellerClaims, buyerID, "Spam"); err != nil {
		t.Fatalf("BlockBuyer: %v", err)
	}
	writeJSONFrame(ctx, t, buyerConn, map[string]any{
		"type":            "send",
		"request_id":      "req-b1",
		"conversation_id": conv.ID,
		"kind":            "text",
		"body":            "hello after block",
	})
	blkErrFrame := readJSONFrame(ctx, t, buyerConn)
	if blkErrFrame["type"] != "error" || blkErrFrame["code"] != "BUYER_BLOCKED_BY_SHOP" {
		t.Fatalf("expected BUYER_BLOCKED_BY_SHOP error frame, got %+v", blkErrFrame)
	}

	// 3. CSKH SupportSendMessage fans out live over WS to BOTH buyer and seller with sender_role="support".
	cskhClaims := &auth.Claims{Role: auth.RoleCSKH}
	cskhClaims.Subject = cskhID
	if _, err := svc.SupportSendMessage(ctx, cskhClaims, "tk-ws-1", service.SendMessageInput{
		Kind: store.KindText,
		Body: "CSKH tham gia hỗ trợ trực tiếp.",
	}); err != nil {
		t.Fatalf("SupportSendMessage: %v", err)
	}

	for name, conn := range map[string]*websocket.Conn{"buyer": buyerConn, "seller": sellerConn} {
		frame := readJSONFrame(ctx, t, conn)
		msgObj, _ := frame["message"].(map[string]any)
		if frame["type"] != "message" || msgObj["sender_role"] != store.RoleSupport {
			t.Fatalf("%s expected live support message frame, got %+v", name, frame)
		}
	}
}
