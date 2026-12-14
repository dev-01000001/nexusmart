package push

import (
	"errors"
	"net"
	"testing"
)

func TestRV1412_IsDisallowedPushIP_ReservedRanges(t *testing.T) {
	cases := []struct {
		name       string
		ip         string
		disallowed bool
	}{
		// ::/96 deprecated IPv4-compatible IPv6 (RFC 4291)
		{"ipv4_compat_loopback", "::127.0.0.1", true},
		{"ipv4_compat_private", "::10.0.0.1", true},
		{"ipv4_compat_public_embedded", "::8.8.8.8", true},

		// ::ffff:0:0:0/96 IPv4-translated IPv6 (RFC 2765)
		{"ipv4_translated_loopback", "::ffff:0:127.0.0.1", true},
		{"ipv4_translated_metadata", "::ffff:0:169.254.169.254", true},
		{"ipv4_translated_public_embedded", "::ffff:0:8.8.8.8", true},

		// fec0::/10 deprecated site-local IPv6 (RFC 3879)
		{"site_local_low", "fec0::1", true},
		{"site_local_high", "feff::ffff", true},

		// 192.88.99.0/24 deprecated 6to4 relay anycast (RFC 7526)
		{"relay_6to4_net", "192.88.99.0", true},
		{"relay_6to4_host", "192.88.99.1", true},
		{"relay_6to4_high", "192.88.99.255", true},
		{"relay_6to4_v4_mapped", "::ffff:192.88.99.1", true},

		// Adjacent public IPs remain allowed
		{"public_ipv4_before_6to4_relay", "192.88.98.1", false},
		{"public_ipv4_after_6to4_relay", "192.88.100.1", false},
		{"public_ipv4_dns", "8.8.8.8", false},
		{"public_ipv6_outside_v4_compat", "1::1", false},
		{"public_ipv6_outside_v4_translated", "::ffff:1:0:1", false},
		{"public_ipv6_google_dns", "2001:4860:4860::8888", false},
		{"public_ipv6_cloudflare_dns", "2606:4700:4700::1111", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ip := net.ParseIP(tc.ip)
			if ip == nil {
				t.Fatalf("net.ParseIP(%q) = nil", tc.ip)
			}
			if got := isDisallowedPushIP(ip); got != tc.disallowed {
				t.Fatalf("isDisallowedPushIP(%q) = %v, want %v", tc.ip, got, tc.disallowed)
			}
		})
	}
}

func TestRV1412_ValidateEndpointURL_HostAndIPHardening(t *testing.T) {
	cases := []struct {
		name          string
		rawURL        string
		allowLoopback bool
		wantErr       bool
	}{
		// Trailing-dot internal and reserved hostnames
		{"trailing_dot_localhost", "https://localhost./push/sub", false, true},
		{"trailing_dot_metadata_google", "https://metadata.google.internal./push/sub", false, true},
		{"trailing_dot_sub_localhost", "https://app.localhost./push/sub", false, true},
		{"trailing_dot_dot_local", "https://printer.local./push/sub", false, true},
		{"trailing_dot_dot_internal", "https://api.internal./push/sub", false, true},
		{"trailing_dot_localdomain", "https://host.localdomain./push/sub", false, true},
		{"trailing_dot_k8s_svc", "https://payment.default.svc./push/sub", false, true},
		{"trailing_dot_home_arpa", "https://router.home.arpa./push/sub", false, true},
		{"trailing_dot_in_addr_arpa", "https://1.0.0.127.in-addr.arpa./push/sub", false, true},

		// Single-label internal service hostnames
		{"single_label_payment", "https://payment/push/sub", false, true},
		{"single_label_payment_trailing_dot", "https://payment./push/sub", false, true},
		{"single_label_redis", "https://redis/push/sub", false, true},
		{"single_label_metadata", "https://metadata/push/sub", false, true},

		// Malformed dots and obfuscated IPv4 host forms
		{"double_trailing_dot_localhost", "https://localhost../push/sub", false, true},
		{"leading_dot_host", "https://.fcm.googleapis.com/push/sub", false, true},
		{"double_dot_host", "https://fcm..googleapis.com/push/sub", false, true},
		{"decimal_ip_loopback", "https://2130706433/push/sub", false, true},
		{"octal_ip_loopback", "https://0177.0.0.1/push/sub", false, true},
		{"short_ip_loopback", "https://127.1/push/sub", false, true},
		{"hex_ip_loopback", "https://0x7f.0x0.0x0.0x1/push/sub", false, true},

		// Reserved IP literals from newly blocked RFC 6890 ranges and zone IDs
		{"ip_v4_compat", "https://[::127.0.0.1]/push/sub", false, true},
		{"ip_v4_translated", "https://[::ffff:0:127.0.0.1]/push/sub", false, true},
		{"ip_site_local", "https://[fec0::1]/push/sub", false, true},
		{"ip_6to4_relay", "https://192.88.99.1/push/sub", false, true},
		{"ip_v6_zone_link_local", "https://[fe80::1%25eth0]/push/sub", false, true},
		{"ip_v6_zone_public", "https://[2001:4860:4860::8888%25eth0]/push/sub", false, true},

		// Valid public push endpoints remain accepted
		{"valid_fcm", "https://fcm.googleapis.com/fcm/send/token-123", false, false},
		{"valid_fcm_fqdn_trailing_dot", "https://fcm.googleapis.com./fcm/send/token-123", false, false},
		{"valid_mozilla", "https://updates.push.services.mozilla.com/wpush/v2/abc", false, false},
		{"valid_apple", "https://web.push.apple.com/Qtest-token", false, false},
		{"valid_public_ipv4", "https://8.8.8.8/push/sub", false, false},
		{"valid_public_ipv6", "https://[2001:4860:4860::8888]/push/sub", false, false},

		// Test mode (allowLoopback=true) continues to allow loopback endpoints
		{"test_mode_loopback_ip", "http://127.0.0.1:8080/push", true, false},
		{"test_mode_localhost", "http://localhost:8080/push", true, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ValidateEndpointURL(tc.rawURL, tc.allowLoopback)
			if tc.wantErr {
				if !errors.Is(err, ErrInvalidEndpoint) {
					t.Fatalf("ValidateEndpointURL(%q, %v) = (%q, %v), want ErrInvalidEndpoint", tc.rawURL, tc.allowLoopback, got, err)
				}
				return
			}
			if err != nil {
				t.Fatalf("ValidateEndpointURL(%q, %v) unexpected error: %v", tc.rawURL, tc.allowLoopback, err)
			}
			if got == "" {
				t.Fatalf("ValidateEndpointURL(%q, %v) returned empty URL", tc.rawURL, tc.allowLoopback)
			}
		})
	}
}
