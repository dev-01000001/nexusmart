package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

type captureChatStreamer struct {
	called  bool
	lastCC  tools.CallContext
	lastReq service.ChatRequest
}

func (c *captureChatStreamer) StreamChat(_ context.Context, cc tools.CallContext, req service.ChatRequest, emit func(service.SSEEvent) error) error {
	c.called = true
	c.lastCC = cc
	c.lastReq = req
	if err := emit(service.SSEEvent{Type: "token", Data: service.TokenEventData{Text: "ok"}}); err != nil {
		return err
	}
	return emit(service.SSEEvent{Type: "done", Data: service.DoneEventData{ConversationID: "conv-1", MessageID: "msg-1"}})
}

func TestPreviewChatRBAC(t *testing.T) {
	userMgr, err := authtest.NewManager("assistant-http-preview-test", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	buyerTok, _, _, err := userMgr.SignAccessToken("buyer-1", "buyer", "")
	if err != nil {
		t.Fatalf("SignAccessToken buyer: %v", err)
	}
	sellerATok, _, _, err := userMgr.SignAccessToken("seller-a", "seller", "shop-a")
	if err != nil {
		t.Fatalf("SignAccessToken seller-a: %v", err)
	}
	sellerBTok, _, _, err := userMgr.SignAccessToken("seller-b", "seller", "shop-b")
	if err != nil {
		t.Fatalf("SignAccessToken seller-b: %v", err)
	}

	makeBody := func() []byte {
		b, _ := json.Marshal(map[string]any{
			"shop_id":  "shop-a",
			"preview":  true,
			"host":     "shop-a.localhost",
			"messages": []map[string]string{{"role": "user", "content": "Xin chào"}},
		})
		return b
	}

	for _, tc := range []struct {
		name  string
		token string
	}{
		{"anonymous rejected 403 PREVIEW_FORBIDDEN", ""},
		{"buyer rejected 403 PREVIEW_FORBIDDEN", buyerTok},
		{"other shop seller rejected 403 PREVIEW_FORBIDDEN", sellerBTok},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cap := &captureChatStreamer{}
			h := New(Config{
				Service:     cap,
				AuthManager: userMgr,
			})
			req := httptest.NewRequest(http.MethodPost, "/assistant/chat", bytes.NewReader(makeBody()))
			if tc.token != "" {
				req.Header.Set("Authorization", "Bearer "+tc.token)
			}
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, req)

			if rr.Code != http.StatusForbidden {
				t.Fatalf("status = %d, want 403; body=%s", rr.Code, rr.Body.String())
			}
			if !strings.Contains(rr.Body.String(), "PREVIEW_FORBIDDEN") {
				t.Fatalf("expected PREVIEW_FORBIDDEN error code, got %s", rr.Body.String())
			}
			if cap.called {
				t.Fatalf("StreamChat must not be called when preview is forbidden")
			}
		})
	}

	t.Run("owning seller allowed with cc.Preview=true and cc.SiteHost", func(t *testing.T) {
		cap := &captureChatStreamer{}
		h := New(Config{
			Service:     cap,
			AuthManager: userMgr,
		})
		req := httptest.NewRequest(http.MethodPost, "/assistant/chat", bytes.NewReader(makeBody()))
		req.Header.Set("Authorization", "Bearer "+sellerATok)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)

		if rr.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
		}
		if !cap.called || !cap.lastCC.Preview || cap.lastCC.SiteHost != "shop-a.localhost" {
			t.Fatalf("expected Preview=true SiteHost=shop-a.localhost, got called=%v cc=%+v", cap.called, cap.lastCC)
		}
	})

	_ = auth.RoleSeller
}
