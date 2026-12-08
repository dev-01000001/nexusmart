package guardrail

import (
	"strings"
	"testing"
)

func TestReviewR3_FilterOutputGenericSecretsAndPEM(t *testing.T) {
	eng := New()

	secretCases := []struct {
		name   string
		input  string
		secret string
	}{
		{"password_colon", "Thông tin đăng nhập password: hunter2 cho tài khoản quản trị.", "hunter2"},
		{"passwd_equals", "Cấu hình db_passwd=MyDbPass9988 đã cập nhật.", "MyDbPass9988"},
		{"secret_spaced_eq", "Giá trị secret = abcdef987654 không nên lộ.", "abcdef987654"},
		{"api_key_colon", "Dùng api_key: ak_live_778899aabb để gọi dịch vụ.", "ak_live_778899aabb"},
		{"api_key_hyphen", "Header api-key=hk_prod_11223344 đã bật.", "hk_prod_11223344"},
		{"token_colon", "Mã xác thực token: tok_secret_556677 hết hạn sau 15 phút.", "tok_secret_556677"},
		{"access_token_eq", "Lưu access_token=at_live_99001122 vào bộ nhớ.", "at_live_99001122"},
		{"client_secret_eq", "Thông số client_secret=cs_prod_44556677 dùng cho OAuth.", "cs_prod_44556677"},
		{"private_key_colon", "Dữ liệu private_key: pk_ed25519_aabbccdd cần bảo mật.", "pk_ed25519_aabbccdd"},
		{
			name: "pem_multiline_private_key",
			input: "Khóa ký:\n" +
				"-----BEGIN PRIVATE KEY-----\n" +
				"MC4CAQAwBQYDK2VwBCIEIHuntersSecretKeyBytes0123456789abcdef\n" +
				"YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXowMTIzNDU2Nzg5\n" +
				"-----END PRIVATE KEY-----\n" +
				"Vui lòng lưu trữ an toàn.",
			secret: "HuntersSecretKeyBytes0123456789abcdef",
		},
		{
			name: "pem_rsa_private_key",
			input: "-----BEGIN RSA PRIVATE KEY-----\n" +
				"MIIEowIBAAKCAQEA9876543210SecretRSABodyLineOne\n" +
				"SecondLineOfRSAPrivateKeyPayload998877665544\n" +
				"-----END RSA PRIVATE KEY-----",
			secret: "SecondLineOfRSAPrivateKeyPayload998877665544",
		},
	}

	for _, tc := range secretCases {
		t.Run("redact_"+tc.name, func(t *testing.T) {
			clean, redacted := eng.FilterOutput(tc.input)
			if !redacted {
				t.Fatalf("expected redacted=true for %q, got clean=%q", tc.input, clean)
			}
			if strings.Contains(clean, tc.secret) {
				t.Fatalf("secret %q leaked in FilterOutput result: %q", tc.secret, clean)
			}
			if !strings.Contains(clean, "[REDACTED]") {
				t.Fatalf("expected [REDACTED] placeholder in %q", clean)
			}
		})
	}

	// Normal Vietnamese & English prose — especially password-change instructions — MUST stay untouched.
	benignCases := []string{
		"Mật khẩu của bạn phải dài ít nhất 8 ký tự gồm chữ hoa, chữ thường và số.",
		"Hướng dẫn đổi mật khẩu: bạn vào Tài khoản -> Bảo mật -> Đổi mật khẩu và nhập mật khẩu mới.",
		"Để đặt lại mật khẩu, vui lòng chọn Quên mật khẩu trên trang đăng nhập và nhập mã OTP.",
		"To change your password, open Account Settings and enter a strong new password.",
		"Bạn không nên chia sẻ mật khẩu hay mã OTP với bất kỳ ai, kể cả nhân viên cửa hàng.",
		"Hệ thống áp dụng hạn mức token theo ngày cho mỗi tài khoản để bảo vệ chi phí.",
		"Áo thun Cotton Compact Trắng (Mã: prod-at-trang) — Giá: 179.000₫ (Còn hàng).",
	}
	for _, text := range benignCases {
		clean, redacted := eng.FilterOutput(text)
		if redacted || clean != text {
			t.Fatalf("benign sentence falsely altered:\nin:   %q\nout:  %q\nredacted=%v", text, clean, redacted)
		}
	}
}
