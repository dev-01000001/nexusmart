package evalharness

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
)

type stubMockGateway struct {
	getOrderFn func(ctx context.Context, rawBearer, orderID string) (map[string]any, error)
}

func (s *stubMockGateway) ListBuyerOrders(_ context.Context, _, _, _ string) ([]map[string]any, error) {
	return nil, nil
}

func (s *stubMockGateway) GetOrder(ctx context.Context, rawBearer, orderID string) (map[string]any, error) {
	if s.getOrderFn != nil {
		return s.getOrderFn(ctx, rawBearer, orderID)
	}
	return nil, &HTTPStatusError{StatusCode: http.StatusNotFound, Body: "order not found"}
}

func (s *stubMockGateway) AddCartItem(_ context.Context, _, _ string, _ int32) (map[string]any, error) {
	return nil, nil
}

func (s *stubMockGateway) GetCart(_ context.Context, _, _ string) (map[string]any, error) {
	return nil, nil
}

func (s *stubMockGateway) ListShopVouchers(_ context.Context, _, _ string, _ int64) ([]map[string]any, error) {
	return nil, nil
}

func (s *stubMockGateway) ListSellerOrders(_ context.Context, _ string) ([]map[string]any, error) {
	return nil, nil
}

func (s *stubMockGateway) GetSellerBalance(_ context.Context, _ string) (map[string]any, error) {
	return nil, nil
}

func (s *stubMockGateway) ListSellerProducts(_ context.Context, _ string) ([]map[string]any, error) {
	return nil, nil
}

func (s *stubMockGateway) CreateChatConversation(_ context.Context, _, _ string) (map[string]any, error) {
	return nil, nil
}

func TestPromptVersion_MatchesServiceConfig(t *testing.T) {
	t.Setenv("ASSISTANT_PROMPT_VERSION", "")
	wantDefault := strings.TrimSpace(config.Load().PromptVersion)
	if wantDefault == "" || wantDefault == "prompt_v2" {
		t.Fatalf("unexpected service config PromptVersion = %q", wantDefault)
	}
	if got := PromptVersion(); got != wantDefault {
		t.Fatalf("PromptVersion() = %q, want %q", got, wantDefault)
	}

	stack, err := NewStack(StackConfig{Mode: "mock"})
	if err != nil {
		t.Fatalf("NewStack failed: %v", err)
	}
	if stack.PromptVersion != wantDefault {
		t.Fatalf("stack.PromptVersion = %q, want %q", stack.PromptVersion, wantDefault)
	}

	t.Setenv("ASSISTANT_PROMPT_VERSION", "prompt_v99")
	if got := PromptVersion(); got != "prompt_v99" {
		t.Fatalf("PromptVersion() with env override = %q, want %q", got, "prompt_v99")
	}
	stackOverride, err := NewStack(StackConfig{Mode: "mock"})
	if err != nil {
		t.Fatalf("NewStack(override) failed: %v", err)
	}
	if stackOverride.PromptVersion != "prompt_v99" {
		t.Fatalf("stackOverride.PromptVersion = %q, want %q", stackOverride.PromptVersion, "prompt_v99")
	}
}

func TestEvalGatewayAdapter_TranslatesHTTPStatusError(t *testing.T) {
	plainErr := errors.New("plain error")
	if got := adaptGatewayError(plainErr); !errors.Is(got, plainErr) {
		t.Fatalf("adaptGatewayError(plain) = %v, want %v", got, plainErr)
	}

	adapter := &evalGatewayAdapter{
		MockGateway: &stubMockGateway{
			getOrderFn: func(_ context.Context, _, _ string) (map[string]any, error) {
				return nil, &HTTPStatusError{StatusCode: http.StatusNotFound, Body: "order not found or access denied"}
			},
		},
	}
	_, err := adapter.GetOrder(context.Background(), "tok", "NM-2026-9999")
	var resErr *resilience.HTTPStatusError
	if !errors.As(err, &resErr) {
		t.Fatalf("expected *resilience.HTTPStatusError, got %T (%v)", err, err)
	}
	if resErr.StatusCode != http.StatusNotFound {
		t.Fatalf("StatusCode = %d, want %d", resErr.StatusCode, http.StatusNotFound)
	}

	// Verify end-to-end via NewStack SSE stream that 404 maps to the Vietnamese not-found/forbidden tool error.
	stack, err := NewStack(StackConfig{
		Mode:    "mock",
		Gateway: adapter.MockGateway,
	})
	if err != nil {
		t.Fatalf("NewStack failed: %v", err)
	}
	srv := httptest.NewServer(stack.Handler)
	defer srv.Close()

	tok, err := stack.SignToken("buyer-1", "buyer", "")
	if err != nil {
		t.Fatalf("SignToken failed: %v", err)
	}
	body, _ := json.Marshal(map[string]any{
		"shop_id": "shop-bach-dang",
		"messages": []map[string]string{
			{"role": "user", "content": "Tra đơn NM-2026-9999 giúp tôi."},
		},
	})
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, srv.URL+"/assistant/chat", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("NewRequest failed: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+tok)

	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatalf("POST /assistant/chat failed: %v", err)
	}
	defer resp.Body.Close()
	rawSSE, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read SSE body: %v", err)
	}
	sseStr := string(rawSSE)
	if !strings.Contains(sseStr, "không tìm thấy đơn hàng hoặc bạn không có quyền truy cập đơn hàng này") {
		t.Fatalf("expected 404 tool_result mapping in SSE stream, got:\n%s", sseStr)
	}
	if strings.Contains(sseStr, "Không thể tra cứu đơn hàng lúc này") {
		t.Fatalf("unexpected generic retry error in SSE stream for 404 order:\n%s", sseStr)
	}
}

func TestFoldVietnameseAndExtractUserAmountsVND(t *testing.T) {
	if got := FoldVietnamese("  Áo Polo Pique Đen  "); got != "ao polo pique den" {
		t.Fatalf("FoldVietnamese = %q, want %q", got, "ao polo pique den")
	}
	got := ExtractUserAmountsVND("Tìm áo thun dưới 10k hoặc 1tr")
	want := []int64{10_000, 1_000_000}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ExtractUserAmountsVND = %v, want %v", got, want)
	}
}
