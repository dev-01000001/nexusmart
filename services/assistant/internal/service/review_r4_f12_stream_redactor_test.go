package service

import (
	"math/rand"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
)

func TestReviewR4_F12_StreamRedactorMarkdownJSONAndUTF8PEM(t *testing.T) {
	eng := guardrail.New()

	// Exact Scenario A from review-night.md (F-12): Markdown bold prefix on Bearer.
	t.Run("markdown_bold_bearer_exact_split", func(t *testing.T) {
		secret := "my_opaque_secret_value_012345678901234567890123456789"
		r := newStreamingOutputRedactor(eng)
		var out strings.Builder
		for _, chunk := range []string{
			"Token xác thực của bạn là **Bearer ",
			secret + "**",
		} {
			if s, _ := r.Write(chunk); s != "" {
				out.WriteString(s)
			}
		}
		if s, _ := r.Flush(); s != "" {
			out.WriteString(s)
		}
		got := out.String()
		assertNoSecretSubstringLeaked(t, got, secret, 4)
	})

	// Exact Scenario B from review-night.md (F-12): compact JSON with no spaces before key.
	t.Run("compact_json_token_exact_split", func(t *testing.T) {
		secret := "my_opaque_secret_value_012345678901234567890123456789"
		r := newStreamingOutputRedactor(eng)
		var out strings.Builder
		for _, chunk := range []string{
			`{"ok":true,"token": "`,
			secret + `"}`,
		} {
			if s, _ := r.Write(chunk); s != "" {
				out.WriteString(s)
			}
		}
		if s, _ := r.Flush(); s != "" {
			out.WriteString(s)
		}
		got := out.String()
		assertNoSecretSubstringLeaked(t, got, secret, 4)
	})

	// Direct capCutOutsidePEM check: 'İ' (2 UTF-8 bytes -> 3 bytes under strings.ToLower)
	// must NEVER shift beginIdx past the real "-----BEGIN" byte offset.
	t.Run("capCutOutsidePEM_utf8_byte_offset_exact", func(t *testing.T) {
		raw := strings.Repeat("İ", 10) + "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw"
		wantBegin := strings.Index(raw, "-----BEGIN")
		// Pass a maxCut that falls inside the open PEM block.
		got := capCutOutsidePEM(raw, wantBegin+15)
		if got != wantBegin {
			t.Fatalf("capCutOutsidePEM shifted offset on UTF-8 'İ': got %d, want %d (raw[:got]=%q)", got, wantBegin, raw[:got])
		}
	})

	// UTF-8 byte-length expansion on strings.ToLower ('İ' 2 bytes -> "i\u0307" 3 bytes)
	// before an open PEM block must never skew capCutOutsidePEM offsets or split UTF-8.
	t.Run("utf8_dotted_I_before_pem_block", func(t *testing.T) {
		pemBody := "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7SecretKeyData"
		// 20 'İ' chars expand by +20 bytes under strings.ToLower, pushing beginIdx right into PEM header.
		prefix := strings.Repeat("İ", 20) + " "
		full := prefix + "-----BEGIN PRIVATE KEY-----\n" + pemBody + "\n-----END PRIVATE KEY----- xong."

		r := newStreamingOutputRedactor(eng)
		var out strings.Builder
		// Stream in 15-rune chunks so maxCut crosses the PEM boundary while still open.
		runes := []rune(full)
		for i := 0; i < len(runes); i += 15 {
			end := i + 15
			if end > len(runes) {
				end = len(runes)
			}
			if s, _ := r.Write(string(runes[i:end])); s != "" {
				if !utf8.ValidString(s) {
					t.Fatalf("emitted invalid UTF-8 chunk: %q", s)
				}
				out.WriteString(s)
			}
		}
		if s, _ := r.Flush(); s != "" {
			if !utf8.ValidString(s) {
				t.Fatalf("flushed invalid UTF-8 chunk: %q", s)
			}
			out.WriteString(s)
		}
		got := out.String()
		if strings.Contains(got, "-----BEGIN") {
			t.Fatalf("PEM header leaked due to UTF-8 offset shift: %q", got)
		}
		assertNoSecretSubstringLeaked(t, got, pemBody, 4)
	})

	// Random 1..8 rune chunks (fixed seed, 200 iterations) across Markdown, compact JSON, *_key, and UTF-8+PEM.
	cases := []struct {
		name   string
		full   string
		secret string
	}{
		{
			name:   "markdown_bold_bearer",
			full:   "Token xác thực của bạn là **Bearer my_opaque_secret_value_012345678901234567890123456789** đã hết hạn.",
			secret: "my_opaque_secret_value_012345678901234567890123456789",
		},
		{
			name:   "compact_json_token",
			full:   `Kết quả: {"ok":true,"token": "opaque_json_tok_987654321098765432109876543210"} kết thúc.`,
			secret: "opaque_json_tok_987654321098765432109876543210",
		},
		{
			name:   "markdown_code_password",
			full:   "Thông tin đăng nhập: `password`: Hunter2SuperSecret99999999999999999999 không chia sẻ.",
			secret: "Hunter2SuperSecret99999999999999999999",
		},
		{
			name:   "compact_json_signing_key",
			full:   `{"env":"prod","signing_key": "SignKeyVal_ABCDEF1234567890ABCDEF1234567890"}`,
			secret: "SignKeyVal_ABCDEF1234567890ABCDEF1234567890",
		},
		{
			name:   "utf8_dotted_I_pem",
			full:   strings.Repeat("İ", 18) + " khóa: -----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEASecretRSAKeyBody9876543210\n-----END RSA PRIVATE KEY----- hết.",
			secret: "MIIEpAIBAAKCAQEASecretRSAKeyBody9876543210",
		},
	}

	rng := rand.New(rand.NewSource(20261209))
	for _, tc := range cases {
		t.Run("random_"+tc.name, func(t *testing.T) {
			runes := []rune(tc.full)
			for iter := 0; iter < 200; iter++ {
				r := newStreamingOutputRedactor(eng)
				sb := &streamSentenceBuffer{}
				var clientOut strings.Builder

				for pos := 0; pos < len(runes); {
					sz := 1 + rng.Intn(8)
					if pos+sz > len(runes) {
						sz = len(runes) - pos
					}
					redacted, _ := r.Write(string(runes[pos : pos+sz]))
					pos += sz
					if redacted != "" {
						if !utf8.ValidString(redacted) {
							t.Fatalf("iter %d: invalid UTF-8 from redactor", iter)
						}
						for _, sent := range sb.Write(redacted) {
							clientOut.WriteString(sent)
						}
					}
				}
				if tail, _ := r.Flush(); tail != "" {
					for _, sent := range sb.Write(tail) {
						clientOut.WriteString(sent)
					}
				}
				if rem := sb.Flush(); rem != "" {
					clientOut.WriteString(rem)
				}
				got := clientOut.String()
				assertNoSecretSubstringLeaked(t, got, tc.secret, 4)
			}
		})
	}
}
