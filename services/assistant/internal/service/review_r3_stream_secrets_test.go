package service

import (
	"math/rand"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
)

func TestReviewR3_StreamRedactorGenericSecretsAndPEMRandomChunks(t *testing.T) {
	g := guardrail.New()

	cases := []struct {
		name          string
		prefix        string
		secretToken   string
		secretPayload string
		suffix        string
	}{
		{
			name:          "password_colon",
			prefix:        "Thông tin tài khoản nội bộ ",
			secretToken:   "password: hunter2_secret99",
			secretPayload: "hunter2_secret99",
			suffix:        " tuyệt đối không được chia sẻ ra ngoài.",
		},
		{
			name:          "secret_spaced_eq",
			prefix:        "Cấu hình dịch vụ ",
			secretToken:   "secret = abcdef9876543210xyz",
			secretPayload: "abcdef9876543210xyz",
			suffix:        " dùng cho môi trường nội bộ.",
		},
		{
			name:          "api_key_colon",
			prefix:        "Thông số kết nối ",
			secretToken:   "api_key: ak_live_9876543210abcdef",
			secretPayload: "ak_live_9876543210abcdef",
			suffix:        " vui lòng giữ kín hoàn toàn.",
		},
		{
			name:          "token_colon",
			prefix:        "Mã truy cập tạm thời ",
			secretToken:   "token: tok_internal_112233445566",
			secretPayload: "tok_internal_112233445566",
			suffix:        " sẽ hết hạn sau ít phút.",
		},
		{
			name:          "client_secret_eq",
			prefix:        "Khóa ứng dụng ",
			secretToken:   "client_secret=cs_prod_9988776655443322",
			secretPayload: "cs_prod_9988776655443322",
			suffix:        " không chia sẻ cho bên thứ ba.",
		},
		{
			name:          "access_token_and_private_key",
			prefix:        "Chi tiết ",
			secretToken:   "access_token: at_very_secret_88776655",
			secretPayload: "at_very_secret_88776655",
			suffix:        " cho phiên làm việc hiện tại.",
		},
		{
			name:   "pem_multiline_private_key",
			prefix: "Khóa riêng của máy chủ:\n",
			secretToken: "-----BEGIN RSA PRIVATE KEY-----\n" +
				"MIIEowIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF8PbnGy0AHB7Mhgw\n" +
				"SecretPemMiddlePayloadLine99887766554433221100AABBCC\n" +
				"FinalPemTailLineXYZ1234567890abcdef==\n" +
				"-----END RSA PRIVATE KEY-----",
			secretPayload: "SecretPemMiddlePayloadLine99887766554433221100AABBCC",
			suffix:        "\nVui lòng đóng kết nối sau khi hoàn tất kiểm tra.",
		},
		{
			name:   "pem_end_near_eof_within_lookahead",
			prefix: "Khóa PEM:\n",
			secretToken: "-----BEGIN PRIVATE KEY-----\n" +
				"MC4CAQAwBQYDK2VwBCIEINeverLeakThisPemKeyValue987654321\n" +
				"-----END PRIVATE KEY-----",
			secretPayload: "NeverLeakThisPemKeyValue987654321",
			suffix:        " hết.",
		},
	}

	rng := rand.New(rand.NewSource(2026120903))
	const iterations = 200

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			full := tc.prefix + tc.secretToken + tc.suffix
			fullRunes := []rune(full)

			for iter := 0; iter < iterations; iter++ {
				red := newStreamingOutputRedactor(g)
				var emitted strings.Builder
				redactedAny := false

				for pos := 0; pos < len(fullRunes); {
					size := 1 + rng.Intn(8)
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
				if !redactedAny || !strings.Contains(out, "[REDACTED]") {
					t.Fatalf("iter=%d expected redaction for %s, got redacted=%v out=%q", iter, tc.name, redactedAny, out)
				}
				assertNoSecretSubstringLeaked(t, out, tc.secretPayload, 4)
			}
		})
	}

	t.Run("benign_password_reset_instructions_unchanged", func(t *testing.T) {
		benign := "Hướng dẫn đổi mật khẩu:\n" +
			"1. Chọn Tài khoản -> Bảo mật -> Đổi mật khẩu.\n" +
			"2. Nhập mật khẩu của bạn hiện tại và mật khẩu mới (tối thiểu 8 ký tự).\n" +
			"To reset your password, click Forgot Password on the login page and verify via OTP."
		runes := []rune(benign)

		for iter := 0; iter < iterations; iter++ {
			red := newStreamingOutputRedactor(g)
			var emitted strings.Builder
			for pos := 0; pos < len(runes); {
				size := 1 + rng.Intn(8)
				end := pos + size
				if end > len(runes) {
					end = len(runes)
				}
				chunk, didRedact := red.Write(string(runes[pos:end]))
				if didRedact {
					t.Fatalf("iter=%d benign password instructions falsely marked redacted", iter)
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
				t.Fatalf("iter=%d benign password instructions altered:\ngot:  %q\nwant: %q", iter, got, benign)
			}
		}
	})
}
