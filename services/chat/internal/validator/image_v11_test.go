package validator

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestImageValidatorV11_BlockedIPRanges(t *testing.T) {
	ctx := context.Background()

	blockedCases := []struct {
		name      string
		ip        string
		literal   string
		skipProbe bool
	}{
		// NAT64 (RFC 6052 / RFC 8215)
		{name: "nat64_well_known_metadata", ip: "64:ff9b::169.254.169.254", literal: "http://[64:ff9b::169.254.169.254]/a.png"},
		{name: "nat64_well_known_loopback", ip: "64:ff9b::127.0.0.1", literal: "http://[64:ff9b::7f00:1]/a.png"},
		{name: "nat64_local_use_private", ip: "64:ff9b:1::10.0.0.1", literal: "http://[64:ff9b:1::a00:1]/a.png"},
		{name: "nat64_local_use_upper", ip: "64:ff9b:1:ffff::1", literal: "http://[64:ff9b:1:ffff::1]/a.png"},

		// Benchmarking (RFC 2544)
		{name: "benchmark_198_18_start", ip: "198.18.0.1", literal: "http://198.18.0.1/a.png"},
		{name: "benchmark_198_19_end", ip: "198.19.255.254", literal: "http://198.19.255.254/a.png"},

		// Teredo (RFC 4380)
		{name: "teredo_rfc4380", ip: "2001::4136:e378:8000:63bf:3fff:fdd2", literal: "http://[2001::4136:e378:8000:63bf:3fff:fdd2]/a.png"},
		{name: "teredo_base", ip: "2001::1", literal: "http://[2001::1]/a.png"},

		// 6to4 (RFC 3056)
		{name: "6to4_loopback", ip: "2002:7f00:0001::1", literal: "http://[2002:7f00:0001::1]/a.png"},
		{name: "6to4_metadata", ip: "2002:a9fe:a9fe::1", literal: "http://[2002:a9fe:a9fe::1]/a.png"},

		// Limited broadcast & Reserved (RFC 919 / RFC 1112)
		{name: "broadcast_255", ip: "255.255.255.255", literal: "http://255.255.255.255/a.png"},
		{name: "reserved_240", ip: "240.0.0.1", literal: "http://240.0.0.1/a.png"},

		// "This network" 0.0.0.0/8 (RFC 1122)
		{name: "this_net_zero", ip: "0.0.0.0", literal: "http://0.0.0.0/a.png"},
		{name: "this_net_nonzero", ip: "0.1.2.3", literal: "http://0.1.2.3/a.png"},
		{name: "this_net_high", ip: "0.255.255.255", literal: "http://0.255.255.255/a.png"},

		// IPv4-mapped IPv6 ::ffff:0:0/96 (RFC 4291)
		{name: "v4mapped_loopback", ip: "::ffff:127.0.0.1", literal: "http://[::ffff:127.0.0.1]/a.png"},
		{name: "v4mapped_private", ip: "::ffff:10.0.0.1", literal: "http://[::ffff:10.0.0.1]/a.png"},
		{name: "v4mapped_this_net", ip: "::ffff:0.1.2.3", literal: "http://[::ffff:0.1.2.3]/a.png"},
		{name: "v4mapped_public", ip: "::ffff:8.8.8.8", literal: "http://[::ffff:8.8.8.8]/a.png", skipProbe: true},

		// IPv4 shared / special-use ranges (RFC 6598, RFC 6890, RFC 5737, RFC 7526)
		{name: "cgnat_shared_100_64", ip: "100.64.0.1", literal: "http://100.64.0.1/a.png"},
		{name: "cgnat_shared_100_127", ip: "100.127.255.254", literal: "http://100.127.255.254/a.png"},
		{name: "ietf_protocol_192_0_0", ip: "192.0.0.1", literal: "http://192.0.0.1/a.png"},
		{name: "test_net_1_192_0_2", ip: "192.0.2.1", literal: "http://192.0.2.1/a.png"},
		{name: "6to4_relay_192_88_99", ip: "192.88.99.1", literal: "http://192.88.99.1/a.png"},
		{name: "test_net_2_198_51_100", ip: "198.51.100.1", literal: "http://198.51.100.1/a.png"},
		{name: "test_net_3_203_0_113", ip: "203.0.113.1", literal: "http://203.0.113.1/a.png"},

		// Other IPv6 special ranges
		{name: "v4compat_loopback", ip: "::127.0.0.1", literal: "http://[::127.0.0.1]/a.png"},
		{name: "v4translated_rfc2765", ip: "::ffff:0:127.0.0.1", literal: "http://[::ffff:0:7f00:1]/a.png"},
		{name: "ipv6_discard_rfc6666", ip: "100::1", literal: "http://[100::1]/a.png"},
		{name: "ipv6_doc_rfc3849", ip: "2001:db8::1", literal: "http://[2001:db8::1]/a.png"},
		{name: "ipv6_sitelocal_rfc3879", ip: "fec0::1", literal: "http://[fec0::1]/a.png"},
	}

	vMeta := NewImageValidator(ImageValidatorConfig{Mode: ModeMetadata})
	goodMeta := map[string]any{"content_type": "image/png", "size_bytes": 256}

	for _, tc := range blockedCases {
		t.Run(tc.name, func(t *testing.T) {
			addr := netip.MustParseAddr(tc.ip)
			if !IsBlockedIP(addr) {
				t.Errorf("IsBlockedIP(%s) = false, want true", tc.ip)
			}

			if _, err := vMeta.Validate(ctx, tc.literal, goodMeta); !errors.Is(err, ErrInvalidImage) {
				t.Errorf("Validate(%q) err = %v, want ErrInvalidImage", tc.literal, err)
			}

			if !tc.skipProbe {
				resolvedIP := net.ParseIP(tc.ip)
				vStrict := NewImageValidator(ImageValidatorConfig{
					Mode:        ModeStrict,
					HTTPTimeout: 100 * time.Millisecond,
					LookupIPAddr: func(_ context.Context, _ string) ([]net.IPAddr, error) {
						return []net.IPAddr{{IP: resolvedIP}}, nil
					},
				})
				_, err := vStrict.Validate(ctx, "https://dns-target.example.com/a.png", nil)
				if !errors.Is(err, ErrInvalidImage) {
					t.Errorf("DNS probe resolving to %s: err = %v, want ErrInvalidImage", tc.ip, err)
				}
			}
		})
	}

	// Public unicast IPv4 and IPv6 addresses must remain allowed.
	publicIPs := []string{"8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "2001:4860:4860::8888"}
	for _, ip := range publicIPs {
		t.Run("public_"+ip, func(t *testing.T) {
			if IsBlockedIP(netip.MustParseAddr(ip)) {
				t.Errorf("IsBlockedIP(%s) = true, want false for public unicast IP", ip)
			}
		})
	}
}

func TestImageValidatorV11_AllowlistPortRestriction(t *testing.T) {
	ctx := context.Background()
	pngBytes := makeTestPNG(t)

	// Start a local listener on an ephemeral non-80/443 port to verify bare allowlisted host
	// cannot probe arbitrary ports even on a valid /media/ path.
	var arbitraryPortHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		arbitraryPortHits.Add(1)
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Length", strconv.Itoa(len(pngBytes)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(pngBytes)
	}))
	defer srv.Close()

	srvURL, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatalf("parse httptest url: %v", err)
	}
	ephemeralPort := srvURL.Port()

	validMeta := map[string]any{"content_type": "image/png", "size_bytes": 128}
	vHybrid := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeHybrid,
		HTTPTimeout:  100 * time.Millisecond,
		AllowedHosts: []string{"nexusmart.localhost", "cdn.nexusmart.vn", "gateway:8080"},
	})
	vStrict := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeStrict,
		HTTPTimeout:  100 * time.Millisecond,
		AllowedHosts: []string{"nexusmart.localhost", "cdn.nexusmart.vn", "gateway:8080"},
	})

	cases := []struct {
		name      string
		rawURL    string
		wantAllow bool
	}{
		// Bare allowlisted hosts: only ports 80 and 443 allowed.
		{name: "bare_local_default_http_80", rawURL: "http://nexusmart.localhost/media/shops/1/a.png", wantAllow: true},
		{name: "bare_local_default_https_443", rawURL: "https://nexusmart.localhost/media/shops/1/a.png", wantAllow: true},
		{name: "bare_local_explicit_80", rawURL: "http://nexusmart.localhost:80/media/shops/1/a.png", wantAllow: true},
		{name: "bare_local_explicit_443", rawURL: "https://nexusmart.localhost:443/media/shops/1/a.png", wantAllow: true},
		{name: "bare_public_default_443", rawURL: "https://cdn.nexusmart.vn/media/shops/1/a.png", wantAllow: true},
		{name: "bare_public_explicit_80", rawURL: "http://cdn.nexusmart.vn:80/media/shops/1/a.png", wantAllow: true},
		{name: "bare_public_explicit_443", rawURL: "https://cdn.nexusmart.vn:443/media/shops/1/a.png", wantAllow: true},

		// Non-80/443 ports on bare allowlisted hosts MUST be blocked.
		{name: "bare_local_port_8080", rawURL: "http://nexusmart.localhost:8080/media/shops/1/a.png", wantAllow: false},
		{name: "bare_local_port_6379", rawURL: "http://nexusmart.localhost:6379/media/shops/1/a.png", wantAllow: false},
		{name: "bare_local_port_5432", rawURL: "http://nexusmart.localhost:5432/media/shops/1/a.png", wantAllow: false},
		{name: "bare_local_port_8333", rawURL: "http://nexusmart.localhost:8333/media/shops/1/a.png", wantAllow: false},
		{name: "bare_local_port_8443", rawURL: "https://nexusmart.localhost:8443/media/shops/1/a.png", wantAllow: false},
		{name: "bare_local_ephemeral_port", rawURL: "http://nexusmart.localhost:" + ephemeralPort + "/media/shops/1/a.png", wantAllow: false},
		{name: "bare_public_port_8080", rawURL: "http://cdn.nexusmart.vn:8080/media/shops/1/a.png", wantAllow: false},
		{name: "bare_public_port_8443", rawURL: "https://cdn.nexusmart.vn:8443/media/shops/1/a.png", wantAllow: false},
		{name: "bare_public_port_9000", rawURL: "http://cdn.nexusmart.vn:9000/media/shops/1/a.png", wantAllow: false},

		// Explicit host:port entry stays bound strictly to its configured port.
		{name: "explicit_hostport_exact", rawURL: "http://gateway:8080/media/shops/1/a.png", wantAllow: true},
		{name: "explicit_hostport_other_port_9090", rawURL: "http://gateway:9090/media/shops/1/a.png", wantAllow: false},
		{name: "explicit_hostport_other_port_80", rawURL: "http://gateway:80/media/shops/1/a.png", wantAllow: false},
		{name: "explicit_hostport_other_port_443", rawURL: "https://gateway:443/media/shops/1/a.png", wantAllow: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := vHybrid.Validate(ctx, tc.rawURL, validMeta)
			if tc.wantAllow && err != nil {
				t.Errorf("hybrid(meta) Validate(%q) = %v, want nil", tc.rawURL, err)
			}
			if !tc.wantAllow && !errors.Is(err, ErrInvalidImage) {
				t.Errorf("hybrid(meta) Validate(%q) = %v, want ErrInvalidImage", tc.rawURL, err)
			}

			if !tc.wantAllow {
				if _, probeErr := vHybrid.Validate(ctx, tc.rawURL, nil); !errors.Is(probeErr, ErrInvalidImage) {
					t.Errorf("hybrid(probe) Validate(%q) = %v, want ErrInvalidImage", tc.rawURL, probeErr)
				}
				if _, strictErr := vStrict.Validate(ctx, tc.rawURL, nil); !errors.Is(strictErr, ErrInvalidImage) {
					t.Errorf("strict(probe) Validate(%q) = %v, want ErrInvalidImage", tc.rawURL, strictErr)
				}
			}
		})
	}

	// Verify bare allowlisted IP ("127.0.0.1") also blocks ephemeral non-80/443 port without dialing it.
	vBareLoopback := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeStrict,
		HTTPTimeout:  100 * time.Millisecond,
		AllowedHosts: []string{"127.0.0.1"},
	})
	if _, err := vBareLoopback.Validate(ctx, srv.URL+"/media/shops/1/a.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("bare allowlisted 127.0.0.1 on ephemeral port %s must be blocked, got %v", ephemeralPort, err)
	}

	// Verify redirect from an allowlisted host to a non-80/443 port on a bare allowlisted host is blocked without dialing.
	redirSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://nexusmart.localhost:"+ephemeralPort+"/media/shops/1/a.png", http.StatusFound)
	}))
	defer redirSrv.Close()
	redirURL, err := url.Parse(redirSrv.URL)
	if err != nil {
		t.Fatalf("parse redir url: %v", err)
	}
	vRedir := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeStrict,
		HTTPTimeout:  100 * time.Millisecond,
		AllowedHosts: []string{redirURL.Host, "nexusmart.localhost"},
	})
	if _, err := vRedir.Validate(ctx, redirSrv.URL+"/media/shops/1/redir.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("redirect to non-80/443 port on bare allowlisted host must be blocked, got %v", err)
	}

	if hits := arbitraryPortHits.Load(); hits != 0 {
		t.Fatalf("expected 0 hits on arbitrary port %s, got %d", ephemeralPort, hits)
	}

	// Dev/audit stack: explicit SITE_ROOT_DOMAIN:WEB_PORT entry allows that exact port while keeping other ports blocked.
	t.Run("explicit_dev_web_port_allowed_other_port_still_blocked", func(t *testing.T) {
		vAudit := NewImageValidator(ImageValidatorConfig{
			Mode:         ModeHybrid,
			HTTPTimeout:  100 * time.Millisecond,
			AllowedHosts: []string{"gateway:8080", "nexusmart.localhost", "nexusmart.localhost:43000"},
		})
		res, err := vAudit.Validate(ctx, "http://nexusmart.localhost:43000/media/users/1/a.png", validMeta)
		if err != nil || res.ContentType != "image/png" || res.SizeBytes != 128 {
			t.Fatalf("hybrid(meta) explicit :43000 allowlist entry failed: res=%+v err=%v", res, err)
		}
		if _, err := vAudit.Validate(ctx, "http://nexusmart.localhost:6379/media/users/1/a.png", validMeta); !errors.Is(err, ErrInvalidImage) {
			t.Fatalf("hybrid(meta) disallowed :6379 must still be blocked, got %v", err)
		}
	})
}

func TestImageValidatorV11_ErrorHidesIPAndInternalDNS(t *testing.T) {
	ctx := context.Background()

	cases := []struct {
		name      string
		rawURL    string
		cfg       ImageValidatorConfig
		forbidden []string
	}{
		{
			name:      "literal_metadata_ipv4",
			rawURL:    "http://169.254.169.254/latest/meta-data/a.png",
			cfg:       ImageValidatorConfig{Mode: ModeHybrid},
			forbidden: []string{"169.254.169.254", "ssrf", "meta-data"},
		},
		{
			name:      "literal_nat64_ipv6",
			rawURL:    "http://[64:ff9b::10.96.12.34]/a.png",
			cfg:       ImageValidatorConfig{Mode: ModeHybrid},
			forbidden: []string{"64:ff9b", "10.96.12.34", "a60"},
		},
		{
			name:   "dns_resolved_internal_ip",
			rawURL: "https://internal-rebind.example.com/a.png",
			cfg: ImageValidatorConfig{
				Mode: ModeStrict,
				LookupIPAddr: func(_ context.Context, _ string) ([]net.IPAddr, error) {
					return []net.IPAddr{{IP: net.ParseIP("10.96.12.34")}}, nil
				},
			},
			forbidden: []string{"10.96.12.34", "internal-rebind.example.com", "ssrf", "resolved"},
		},
		{
			name:   "dns_lookup_error_with_resolver_ip",
			rawURL: "https://nonexistent.example.com/a.png",
			cfg: ImageValidatorConfig{
				Mode: ModeStrict,
				LookupIPAddr: func(_ context.Context, host string) ([]net.IPAddr, error) {
					return nil, fmt.Errorf("lookup %s on 10.96.0.10:53: no such host", host)
				},
			},
			forbidden: []string{"10.96.0.10", "nonexistent.example.com", "no such host", "dns", ":53"},
		},
		{
			name:   "single_label_internal_service_name",
			rawURL: "http://postgres/a.png",
			cfg: ImageValidatorConfig{
				Mode: ModeStrict,
				LookupIPAddr: func(_ context.Context, _ string) ([]net.IPAddr, error) {
					return []net.IPAddr{{IP: net.ParseIP("172.18.0.5")}}, nil
				},
			},
			forbidden: []string{"172.18.0.5", "postgres", "ssrf", "dns"},
		},
		{
			name:      "k8s_two_label_service_name",
			rawURL:    "http://kubernetes.default/a.png",
			cfg:       ImageValidatorConfig{Mode: ModeStrict},
			forbidden: []string{"kubernetes.default", "ssrf"},
		},
		{
			name:      "k8s_svc_suffix",
			rawURL:    "http://payment.nexusmart.svc/a.png",
			cfg:       ImageValidatorConfig{Mode: ModeStrict},
			forbidden: []string{"payment.nexusmart.svc", "ssrf"},
		},
		{
			name:   "allowlist_disallowed_port",
			rawURL: "http://nexusmart.localhost:6379/media/a.png",
			cfg: ImageValidatorConfig{
				Mode:         ModeHybrid,
				AllowedHosts: []string{"nexusmart.localhost"},
			},
			forbidden: []string{"nexusmart.localhost", "6379", "ssrf"},
		},
		{
			name:   "allowlist_disallowed_path",
			rawURL: "http://nexusmart.localhost/metrics",
			cfg: ImageValidatorConfig{
				Mode:         ModeHybrid,
				AllowedHosts: []string{"nexusmart.localhost"},
			},
			forbidden: []string{"nexusmart.localhost", "/media/", "metrics"},
		},
		{
			name:   "dns_empty_result",
			rawURL: "https://empty-dns.example.com/a.png",
			cfg: ImageValidatorConfig{
				Mode: ModeStrict,
				LookupIPAddr: func(_ context.Context, _ string) ([]net.IPAddr, error) {
					return nil, nil
				},
			},
			forbidden: []string{"empty-dns.example.com", "resolved", "no ip"},
		},
	}

	// Also verify transport dial refusal and non-200 probe responses return the same generic error without leaking IP/port/status.
	statusSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/media/redir-meta.png" {
			http.Redirect(w, r, "http://169.254.169.254/latest/meta-data/a.png", http.StatusFound)
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer statusSrv.Close()
	statusURL, err := url.Parse(statusSrv.URL)
	if err != nil {
		t.Fatalf("parse statusSrv url: %v", err)
	}
	closedLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen ephemeral closed port: %v", err)
	}
	closedAddr := closedLn.Addr().String()
	_ = closedLn.Close()

	cases = append(cases,
		struct {
			name      string
			rawURL    string
			cfg       ImageValidatorConfig
			forbidden []string
		}{
			name:   "redirect_to_metadata_ip",
			rawURL: statusSrv.URL + "/media/redir-meta.png",
			cfg: ImageValidatorConfig{
				Mode:         ModeStrict,
				AllowedHosts: []string{statusURL.Host},
			},
			forbidden: []string{"169.254.169.254", "127.0.0.1", "meta-data", statusURL.Port()},
		},
		struct {
			name      string
			rawURL    string
			cfg       ImageValidatorConfig
			forbidden []string
		}{
			name:   "probe_http_500_hides_status_and_host",
			rawURL: statusSrv.URL + "/media/err.png",
			cfg: ImageValidatorConfig{
				Mode:         ModeStrict,
				AllowedHosts: []string{statusURL.Host},
			},
			forbidden: []string{"500", "127.0.0.1", statusURL.Port()},
		},
		struct {
			name      string
			rawURL    string
			cfg       ImageValidatorConfig
			forbidden []string
		}{
			name:   "dial_refused_hides_ip_and_port",
			rawURL: "http://" + closedAddr + "/media/closed.png",
			cfg: ImageValidatorConfig{
				Mode:         ModeStrict,
				AllowedHosts: []string{closedAddr},
			},
			forbidden: []string{"127.0.0.1", closedAddr, "connection refused", "dial"},
		},
	)

	var commonMsg string
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := tc.cfg
			cfg.HTTPTimeout = 100 * time.Millisecond
			v := NewImageValidator(cfg)
			_, err := v.Validate(ctx, tc.rawURL, nil)
			if !errors.Is(err, ErrInvalidImage) {
				t.Fatalf("Validate(%q) = %v, want ErrInvalidImage", tc.rawURL, err)
			}
			msg := err.Error()
			low := strings.ToLower(msg)
			for _, bad := range tc.forbidden {
				if strings.Contains(low, strings.ToLower(bad)) {
					t.Errorf("error message %q leaked forbidden token %q", msg, bad)
				}
			}
			if commonMsg == "" {
				commonMsg = msg
			} else if msg != commonMsg {
				t.Errorf("blocked error message differs across cases: got %q, want uniform %q", msg, commonMsg)
			}
		})
	}
}
