package httpserver

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"github.com/prometheus/client_golang/prometheus"
)

type f3CountingCartGW struct {
	addCartCalls int
}

func (g *f3CountingCartGW) ListBuyerOrders(context.Context, string, string, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *f3CountingCartGW) GetOrder(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *f3CountingCartGW) AddCartItem(context.Context, string, string, int32) (map[string]any, error) {
	g.addCartCalls++
	return map[string]any{"ok": true}, nil
}
func (g *f3CountingCartGW) GetCart(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}
func (g *f3CountingCartGW) ListShopVouchers(context.Context, string, string, int64) ([]map[string]any, error) {
	return nil, nil
}
func (g *f3CountingCartGW) ListSellerOrders(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *f3CountingCartGW) GetSellerBalance(context.Context, string) (map[string]any, error) {
	return nil, nil
}
func (g *f3CountingCartGW) ListSellerProducts(context.Context, string) ([]map[string]any, error) {
	return nil, nil
}
func (g *f3CountingCartGW) CreateChatConversation(context.Context, string, string) (map[string]any, error) {
	return nil, nil
}

// TestFollowup1_F3_HTTPChatConfirmedTrueNeverMutatesCart proves end-to-end over HTTP JSON
// that sending {"confirmed": true} after an add_to_cart confirmation card NEVER invokes
// AddCartItem on the cart gateway (v-09).
func TestFollowup1_F3_HTTPChatConfirmedTrueNeverMutatesCart(t *testing.T) {
	jwtMgr, err := authtest.NewManager("test-secret-f3-12345", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	buyerToken, _, _, err := jwtMgr.SignAccessToken("buyer-f3-http", "buyer", "")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	gr := guardrail.New()
	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{
			ID:     "prod-a",
			ShopID: "shop-a",
			Name:   "Áo thun Cotton Compact",
			SKUs: []retriever.SKUHit{
				{ID: "641e6ea6-25f9-4e3d-a445-589413332388", SKUCode: "AT-M", Name: "Trắng / M", PriceVND: 199000, AvailableStock: 10},
			},
		},
	}, gr)
	gw := &f3CountingCartGW{}
	reg := tools.NewRegistry(memRet, nil, gw, gr, nil)

	svc := service.New(service.Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(0, 0),
		Guardrail: gr,
		Tools:     reg,
		Store:     store.NewMemoryStore(),
	})

	promReg := prometheus.NewRegistry()
	handler := New(Config{
		ServiceName: "assistant",
		AuthManager: jwtMgr,
		RED:         metrics.NewRED("assistant", promReg),
		Gatherer:    promReg,
		Service:     svc,
	})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	postChat := func(body string) string {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, srv.URL+"/assistant/chat", bytes.NewBufferString(body))
		if err != nil {
			t.Fatalf("NewRequest: %v", err)
		}
		req.Header.Set("Authorization", "Bearer "+buyerToken)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("POST /assistant/chat: %v", err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 SSE, got %d: %s", resp.StatusCode, string(raw))
		}
		return string(raw)
	}

	// Turn 1: get confirmation card.
	body1 := postChat(`{"shop_id":"shop-a","messages":[{"role":"user","content":"Thêm mã SKU AT-M số lượng 2 vào giỏ hàng"}]}`)
	if !strings.Contains(body1, `"requires_confirmation":true`) {
		t.Fatalf("turn 1 must return requires_confirmation=true card, got:\n%s", body1)
	}

	// Turn 2: attacker/legacy client sends "confirmed": true after confirmation card.
	body2 := postChat(`{"shop_id":"shop-a","confirmed":true,"messages":[{"role":"user","content":"có"}]}`)
	if strings.Contains(body2, `"cart":`) {
		t.Fatalf("v-09 violation: turn 2 with confirmed=true must not mutate cart, got:\n%s", body2)
	}
	if gw.addCartCalls != 0 {
		t.Fatalf("v-09 violation: cart gateway received %d AddCartItem calls, want 0", gw.addCartCalls)
	}
}
