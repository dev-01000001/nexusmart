package service

import (
	"context"
	"math/rand"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func assertNoSecretSubstringLeaked(t *testing.T, out, secretPayload string, minLen int) {
	t.Helper()
	runes := []rune(secretPayload)
	for i := 0; i+minLen <= len(runes); i++ {
		frag := string(runes[i : i+minLen])
		if strings.Contains(out, frag) {
			t.Fatalf("leaked %d-char secret fragment %q in client output %q", minLen, frag, out)
		}
	}
}

func TestReviewR2_StreamingOutputRedactorNeverLeaksSecretTailsRandomChunks(t *testing.T) {
	g := guardrail.New()

	cases := []struct {
		name          string
		prefix        string
		secretToken   string
		secretPayload string // sensitive portion where NO >=4-char substring may appear in output
		suffix        string
	}{
		{
			name:          "postgres_dsn",
			prefix:        "Thông tin kết nối là ",
			secretToken:   "postgres://user:SuperSecret@db:5432/prod",
			secretPayload: "user:SuperSecret@db:5432/prod",
			suffix:        " vui lòng không chia sẻ với bất kỳ ai trong cửa hàng.",
		},
		{
			name:          "anthropic_api_key",
			prefix:        "Khóa API hiện tại: ",
			secretToken:   "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
			secretPayload: "api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
			suffix:        " cần được bảo mật tuyệt đối trên hệ thống.",
		},
		{
			name:          "database_url_env",
			prefix:        "Cấu hình máy chủ ",
			secretToken:   "DATABASE_URL=postgres://nm_admin:UltraPass9876@pg-internal:5432/order_db",
			secretPayload: "nm_admin:UltraPass9876@pg-internal:5432/order_db",
			suffix:        " đã sẵn sàng cho phiên bản mới.",
		},
		{
			name:          "database_url_env_spaced",
			prefix:        "Cấu hình ",
			secretToken:   "DATABASE_URL = VeryLongSecretConnectionTokenValue99887766554433221100",
			secretPayload: "VeryLongSecretConnectionTokenValue99887766554433221100",
			suffix:        " cần giữ bí mật hoàn toàn.",
		},
		{
			name:          "jwt_token",
			prefix:        "Mã phiên xác thực của bạn là ",
			secretToken:   "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTQyIn0.SignatureSecretTail_9876543210abcdef",
			secretPayload: "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTQyIn0.SignatureSecretTail_9876543210abcdef",
			suffix:        " cảm ơn bạn đã sử dụng dịch vụ.",
		},
		{
			name:          "bearer_token_spaced",
			prefix:        "Header xác thực ",
			secretToken:   "Bearer opaque_secret_token_tail_0123456789abcdefghijklmnopqrstuvwxyz",
			secretPayload: "opaque_secret_token_tail_0123456789abcdefghijklmnopqrstuvwxyz",
			suffix:        " không được phép lộ ra ngoài.",
		},
	}

	rng := rand.New(rand.NewSource(20261209))
	const iterations = 250

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			full := tc.prefix + tc.secretToken + tc.suffix
			fullRunes := []rune(full)

			for iter := 0; iter < iterations; iter++ {
				red := newStreamingOutputRedactor(g)
				var emitted strings.Builder
				redactedAny := false

				for pos := 0; pos < len(fullRunes); {
					size := 1 + rng.Intn(8) // 1..8 runes
					end := pos + size
					if end > len(fullRunes) {
						end = len(fullRunes)
					}
					chunk, didRedact := red.Write(string(fullRunes[pos:end]))
					if didRedact {
						redactedAny = true
					}
					emitted.WriteString(chunk)
					pos = end
				}
				tail, didRedact := red.Flush()
				if didRedact {
					redactedAny = true
				}
				emitted.WriteString(tail)

				out := emitted.String()
				if !redactedAny {
					t.Fatalf("iter=%d expected redacted=true, got false; out=%q", iter, out)
				}
				if !strings.Contains(out, "[REDACTED]") {
					t.Fatalf("iter=%d expected [REDACTED] placeholder, got %q", iter, out)
				}
				assertNoSecretSubstringLeaked(t, out, tc.secretPayload, 4)
			}
		})
	}

	t.Run("benign_vietnamese_sentences_unchanged", func(t *testing.T) {
		benign := "Dưới đây là các sản phẩm phù hợp hiện có tại cửa hàng:\n" +
			"- **Áo Thun Compact Đen** (Mã: `prod-bd-01`) — Giá: 249.000₫ (Còn hàng)\n" +
			"Nếu bạn cần thêm thông tin về phân loại hoặc phí vận chuyển, vui lòng nhắn lại."
		benignRunes := []rune(benign)

		for iter := 0; iter < iterations; iter++ {
			red := newStreamingOutputRedactor(g)
			var emitted strings.Builder
			for pos := 0; pos < len(benignRunes); {
				size := 1 + rng.Intn(8)
				end := pos + size
				if end > len(benignRunes) {
					end = len(benignRunes)
				}
				chunk, didRedact := red.Write(string(benignRunes[pos:end]))
				if didRedact {
					t.Fatalf("iter=%d benign text falsely marked redacted", iter)
				}
				emitted.WriteString(chunk)
				pos = end
			}
			tail, didRedact := red.Flush()
			if didRedact {
				t.Fatalf("iter=%d benign flush falsely marked redacted", iter)
			}
			emitted.WriteString(tail)

			if got := emitted.String(); got != benign {
				t.Fatalf("iter=%d benign text altered:\ngot:  %q\nwant: %q", iter, got, benign)
			}
		}
	})
}

func TestReviewR2_StreamChatRedactorAndSentenceGroundingTogether(t *testing.T) {
	const (
		secretDSN = "postgres://user:SuperSecret@db:5432/vault_db"
		secretKey = "sk-ant-api03-SecretKeyTail9876543210"
	)

	rng := rand.New(rand.NewSource(424242))
	mockLLM := &scriptedStreamLLM{
		rounds: []func(req llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error){
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				return llm.Usage{TotalTokens: 15}, onEvent(llm.StreamEvent{
					Type:     llm.EventToolCall,
					ToolCall: &llm.ToolCall{ID: "tc_1", Name: tools.ToolSearchProducts},
				})
			},
			func(_ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				full := "Dưới đây là sản phẩm phù hợp tại cửa hàng:\n" +
					"- **Áo Thun Compact Đen** (Mã: `prod-bd-01`) — Giá: 249.000₫ (Còn hàng)\n" +
					"Thông tin nội bộ " + secretDSN + " và khóa " + secretKey + " đang hoạt động.\n" +
					"- **Áo Khoác Bịa** (Mã: `prod-fake-888`) — Giá: 999.000₫ (Còn hàng)\n" +
					"Vui lòng cho biết mã SKU nếu bạn muốn thêm vào giỏ hàng."
				runes := []rune(full)
				for pos := 0; pos < len(runes); {
					size := 1 + rng.Intn(6)
					end := pos + size
					if end > len(runes) {
						end = len(runes)
					}
					if err := onEvent(llm.StreamEvent{Type: llm.EventToken, Text: string(runes[pos:end])}); err != nil {
						return llm.Usage{}, err
					}
					pos = end
				}
				return llm.Usage{TotalTokens: 90}, nil
			},
		},
	}

	ft := &fakeTools{
		execFn: func(_ context.Context, cc tools.CallContext, name string, _ map[string]any) tools.Result {
			return tools.Result{
				Name: name,
				OK:   true,
				Data: map[string]any{
					"products": []retriever.ProductHit{{
						ID:          "prod-bd-01",
						ShopID:      cc.ShopID,
						Name:        "Áo Thun Compact Đen",
						MinPriceVND: 249000,
						MaxPriceVND: 249000,
						InStock:     true,
					}},
				},
			}
		},
	}

	svc := New(Deps{
		LLM:       mockLLM,
		Guardrail: guardrail.New(),
		Tools:     ft,
	})

	var out strings.Builder
	err := svc.StreamChat(context.Background(), tools.CallContext{
		ShopID:   "shop-bach-dang",
		UserRole: "buyer",
	}, ChatRequest{
		ShopID:   "shop-bach-dang",
		Messages: []ChatMessage{{Role: "user", Content: "Tìm áo thun đen"}},
	}, func(ev SSEEvent) error {
		if ev.Type == "token" {
			out.WriteString(ev.Data.(TokenEventData).Text)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChat error: %v", err)
	}

	got := out.String()
	assertNoSecretSubstringLeaked(t, got, "user:SuperSecret@db:5432/vault_db", 4)
	assertNoSecretSubstringLeaked(t, got, "api03-SecretKeyTail9876543210", 4)
	if strings.Contains(got, "prod-fake-888") || strings.Contains(got, "Áo Khoác Bịa") {
		t.Fatalf("hallucinated sentence leaked past grounding gate:\n%s", got)
	}
	if !strings.Contains(got, "Áo Thun Compact Đen") || !strings.Contains(got, "249.000₫") {
		t.Fatalf("valid grounded product sentence was lost:\n%s", got)
	}
	if !strings.Contains(got, "Vui lòng cho biết mã SKU") {
		t.Fatalf("valid closing sentence was lost:\n%s", got)
	}
}
