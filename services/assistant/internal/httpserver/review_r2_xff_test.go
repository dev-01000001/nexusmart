package httpserver

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestReviewR2_ExtractClientIPTable(t *testing.T) {
	tests := []struct {
		name       string
		remoteAddr string
		xff        string
		xRealIP    string
		want       string
	}{
		{
			name:       "all_private_xff_picks_rightmost_not_client_spoofed_leftmost",
			remoteAddr: "172.18.0.5:54321",
			xff:        "10.99.1.1, 10.99.2.2, 10.0.0.42",
			want:       "10.0.0.42",
		},
		{
			name:       "all_private_xff_with_trailing_invalid_picks_rightmost_valid",
			remoteAddr: "127.0.0.1:41234",
			xff:        "10.99.1.1, 192.168.10.7, not-an-ip",
			want:       "192.168.10.7",
		},
		{
			name:       "all_private_ipv6_xff_picks_rightmost",
			remoteAddr: "[::1]:45678",
			xff:        "fc00::1, fd12:3456::9",
			want:       "fd12:3456::9",
		},
		{
			name:       "mixed_public_and_private_xff_picks_rightmost_public",
			remoteAddr: "172.18.0.5:54321",
			xff:        "198.51.100.1, 203.0.113.20, 10.0.0.5",
			want:       "203.0.113.20",
		},
		{
			name:       "single_public_xff_from_trusted_proxy",
			remoteAddr: "127.0.0.1:12345",
			xff:        "203.0.113.10",
			want:       "203.0.113.10",
		},
		{
			name:       "untrusted_public_peer_ignores_xff_and_x_real_ip",
			remoteAddr: "198.51.100.50:4444",
			xff:        "203.0.113.99",
			xRealIP:    "203.0.113.88",
			want:       "198.51.100.50",
		},
		{
			name:       "invalid_xff_falls_back_to_x_real_ip",
			remoteAddr: "172.18.0.5:54321",
			xff:        "bad-entry, still-bad",
			xRealIP:    "203.0.113.30",
			want:       "203.0.113.30",
		},
		{
			name:       "invalid_xff_without_x_real_ip_falls_back_to_remote_host",
			remoteAddr: "172.18.0.5:54321",
			xff:        "bad-entry",
			want:       "172.18.0.5",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/assistant/chat", nil)
			req.RemoteAddr = tc.remoteAddr
			if tc.xff != "" {
				req.Header.Set("X-Forwarded-For", tc.xff)
			}
			if tc.xRealIP != "" {
				req.Header.Set("X-Real-IP", tc.xRealIP)
			}
			if got := extractClientIP(req); got != tc.want {
				t.Fatalf("extractClientIP() = %q, want %q", got, tc.want)
			}
		})
	}
}
