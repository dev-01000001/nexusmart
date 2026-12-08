package store

import (
	"strings"
	"testing"
)

func TestUCAI13_RedactPII_MasksCCCDAndAddressAlongWithPhoneEmail(t *testing.T) {
	input := "Tôi là Nguyễn Văn A, SĐT 0912345678, email an@example.com, CCCD: 079201012345, địa chỉ: 123 Lê Lợi, Quận 1, TP.HCM."
	out := RedactPII(input)

	for _, leaked := range []string{"0912345678", "an@example.com", "079201012345", "123 Lê Lợi"} {
		if strings.Contains(out, leaked) {
			t.Errorf("expected PII %q to be redacted, got: %s", leaked, out)
		}
	}
	if !strings.Contains(out, "[REDACTED_PHONE]") || !strings.Contains(out, "[REDACTED_EMAIL]") ||
		!strings.Contains(out, "[REDACTED_ID]") || !strings.Contains(out, "[REDACTED_ADDRESS]") {
		t.Errorf("expected redaction placeholders in output, got: %s", out)
	}

	// Ensure normal product IDs / prices are not falsely redacted.
	benign := "Áo thun Compact (prod-at-trang) giá 179.000₫, mã đơn NM-2026-1001."
	if got := RedactPII(benign); got != benign {
		t.Errorf("benign product text was altered:\ngot:  %s\nwant: %s", got, benign)
	}
}
