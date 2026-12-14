package push

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/notification/internal/resilience"
	"github.com/nexusmart/core/services/notification/internal/store"
)

func newTestPushSubscriptionKeys(t *testing.T) (uaPubB64, authB64 string) {
	t.Helper()
	uaPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate ua key: %v", err)
	}
	authSecret := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, authSecret); err != nil {
		t.Fatalf("generate auth secret: %v", err)
	}
	return base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes()),
		base64.RawURLEncoding.EncodeToString(authSecret)
}

func TestWebPushSender_PerOriginCircuitBreakerIsolation(t *testing.T) {
	vapidPub, vapidPriv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	uaPubB64, authB64 := newTestPushSubscriptionKeys(t)

	var hostACalls atomic.Int32
	srvA := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hostACalls.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srvA.Close()

	var hostBCalls atomic.Int32
	srvB := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hostBCalls.Add(1)
		w.WriteHeader(http.StatusCreated)
	}))
	defer srvB.Close()

	sender, err := NewWebPushSender(Config{
		VAPIDPublicKey:       vapidPub,
		VAPIDPrivateKey:      vapidPriv,
		Subject:              "mailto:no-reply@nexusmartai.store",
		Timeout:              time.Second,
		MaxAttempts:          2,
		BaseBackoff:          5 * time.Millisecond,
		CBMaxFailures:        2,
		CBOpenTimeout:        time.Minute,
		Logger:               slog.New(slog.NewTextHandler(io.Discard, nil)),
		AllowLoopbackForTest: true,
	})
	if err != nil {
		t.Fatalf("NewWebPushSender: %v", err)
	}

	payload := Payload{
		Title:    "Thông báo",
		Body:     "Kiểm tra cô lập circuit breaker theo origin.",
		Category: store.CategoryOrder,
		EventID:  "evt-t22-isolation",
	}

	subA := store.PushSubscription{
		Endpoint: srvA.URL + "/push/a",
		P256DH:   uaPubB64,
		Auth:     authB64,
	}
	subB := store.PushSubscription{
		Endpoint: srvB.URL + "/push/b",
		P256DH:   uaPubB64,
		Auth:     authB64,
	}

	// Host A fails 2 attempts (503) and trips its own circuit breaker.
	if err := sender.Send(context.Background(), subA, payload); err == nil {
		t.Fatalf("expected host A 503 send to fail")
	}
	if hostACalls.Load() != 2 {
		t.Fatalf("expected 2 attempts to host A, got %d", hostACalls.Load())
	}

	// Subsequent call to host A must fail fast with ErrCircuitOpen and no extra HTTP call.
	if sender.CircuitState(srvA.URL) != resilience.StateOpen {
		t.Fatalf("expected host A breaker open, got %s", sender.CircuitState(srvA.URL))
	}
	err = sender.Send(context.Background(), subA, payload)
	if !errors.Is(err, resilience.ErrCircuitOpen) {
		t.Fatalf("expected host A breaker open (ErrCircuitOpen), got %v", err)
	}
	if hostACalls.Load() != 2 {
		t.Fatalf("open breaker for host A must not call host A again, got %d calls", hostACalls.Load())
	}

	// Host B must remain unaffected and deliver successfully.
	if sender.CircuitState(srvB.URL) != resilience.StateClosed {
		t.Fatalf("expected host B breaker closed, got %s", sender.CircuitState(srvB.URL))
	}
	if err := sender.Send(context.Background(), subB, payload); err != nil {
		t.Fatalf("host B delivery must succeed when host A breaker is open, got %v", err)
	}
	if hostBCalls.Load() != 1 {
		t.Fatalf("expected 1 delivery call to host B, got %d", hostBCalls.Load())
	}
}

func TestWebPushSender_OriginBreakerMapCapClearsOnOverflow(t *testing.T) {
	vapidPub, vapidPriv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	sender, err := NewWebPushSender(Config{
		VAPIDPublicKey:  vapidPub,
		VAPIDPrivateKey: vapidPriv,
		Subject:         "mailto:no-reply@nexusmartai.store",
		Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatalf("NewWebPushSender: %v", err)
	}

	for i := 0; i < maxOriginBreakers; i++ {
		_ = sender.executorForOrigin(fmt.Sprintf("https://origin-%d.example", i))
	}
	sender.execMu.Lock()
	atCap := len(sender.execs)
	sender.execMu.Unlock()
	if atCap != maxOriginBreakers {
		t.Fatalf("expected %d entries at cap, got %d", maxOriginBreakers, atCap)
	}

	// Existing origin lookup at cap must reuse without clearing.
	_ = sender.executorForOrigin("https://origin-0.example")
	sender.execMu.Lock()
	afterReuse := len(sender.execs)
	sender.execMu.Unlock()
	if afterReuse != maxOriginBreakers {
		t.Fatalf("existing origin at cap must not clear map, got %d entries", afterReuse)
	}

	// Adding one more distinct origin clears the map first and stores the new entry.
	_ = sender.executorForOrigin("https://origin-overflow.example")
	sender.execMu.Lock()
	afterOverflow := len(sender.execs)
	sender.execMu.Unlock()
	if afterOverflow != 1 {
		t.Fatalf("expected map to clear on overflow and hold 1 entry, got %d", afterOverflow)
	}
}

func TestWebPushSender_DisallowedIPDialIsNonRetryableAndDoesNotTripBreaker(t *testing.T) {
	vapidPub, vapidPriv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	uaPubB64, authB64 := newTestPushSubscriptionKeys(t)

	sender, err := NewWebPushSender(Config{
		VAPIDPublicKey:       vapidPub,
		VAPIDPrivateKey:      vapidPriv,
		Subject:              "mailto:no-reply@nexusmartai.store",
		Timeout:              time.Second,
		MaxAttempts:          3,
		BaseBackoff:          5 * time.Millisecond,
		CBMaxFailures:        2,
		CBOpenTimeout:        time.Minute,
		Logger:               slog.New(slog.NewTextHandler(io.Discard, nil)),
		AllowLoopbackForTest: false,
	})
	if err != nil {
		t.Fatalf("NewWebPushSender: %v", err)
	}

	tr, ok := sender.client.Transport.(*http.Transport)
	if !ok || tr == nil || tr.DialContext == nil {
		t.Fatalf("expected *http.Transport with custom DialContext")
	}
	origDial := tr.DialContext
	var dialAttempts atomic.Int32
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		dialAttempts.Add(1)
		// Simulate DNS rebinding of a syntactically valid public hostname to loopback.
		_, port, splitErr := net.SplitHostPort(addr)
		if splitErr != nil {
			return nil, splitErr
		}
		return origDial(ctx, network, net.JoinHostPort("127.0.0.1", port))
	}

	// Syntactically valid public hostname passes ValidateEndpointURL and reaches DialContext,
	// where DNS rebinding resolves to loopback (127.0.0.1) and must be rejected as NonRetryable.
	sub := store.PushSubscription{
		Endpoint: "https://push.rebind.example/push/ssrf",
		P256DH:   uaPubB64,
		Auth:     authB64,
	}
	payload := Payload{
		Title:    "Test",
		Body:     "Disallowed dial test",
		Category: store.CategoryOrder,
		EventID:  "evt-t22-dial",
	}

	for i := 1; i <= 3; i++ {
		before := dialAttempts.Load()
		sendErr := sender.Send(context.Background(), sub, payload)
		gotAttempts := dialAttempts.Load() - before

		if !errors.Is(sendErr, ErrInvalidEndpoint) {
			t.Fatalf("call %d: expected ErrInvalidEndpoint, got %v", i, sendErr)
		}
		if !resilience.IsNonRetryable(sendErr) {
			t.Fatalf("call %d: expected NonRetryableError, got %T (%v)", i, sendErr, sendErr)
		}
		if errors.Is(sendErr, resilience.ErrCircuitOpen) {
			t.Fatalf("call %d: disallowed IP dial must not trip circuit breaker, got %v", i, sendErr)
		}
		if gotAttempts != 1 {
			t.Fatalf("call %d: expected exactly 1 dial attempt (no retry), got %d", i, gotAttempts)
		}
	}
	if sender.CircuitState("https://push.rebind.example") != resilience.StateClosed {
		t.Fatalf("disallowed IP dial must leave breaker closed, got %s", sender.CircuitState("https://push.rebind.example"))
	}
}

func TestIsDisallowedPushIP_ExtendedRangesAndMappedIPv6(t *testing.T) {
	cases := []struct {
		name       string
		ip         string
		disallowed bool
	}{
		// New IPv4 non-globally-reachable ranges
		{"ietf_protocol_192_0_0_0_24", "192.0.0.1", true},
		{"test_net_1_192_0_2_0_24", "192.0.2.1", true},
		{"benchmarking_198_18_0_0_15_low", "198.18.0.1", true},
		{"benchmarking_198_18_0_0_15_high", "198.19.255.254", true},
		{"test_net_2_198_51_100_0_24", "198.51.100.1", true},
		{"test_net_3_203_0_113_0_24", "203.0.113.1", true},
		{"reserved_240_0_0_0_4", "240.0.0.1", true},
		{"broadcast_255_255_255_255", "255.255.255.255", true},

		// New IPv6 non-globally-reachable ranges
		{"discard_only_100_64", "100::1", true},
		{"teredo_2001_32", "2001::1", true},
		{"doc_2001_db8_32", "2001:db8::1", true},
		{"6to4_2002_16", "2002:c000:0201::1", true},
		{"nat64_local_64_ff9b_1_48", "64:ff9b:1::1", true},

		// IPv4-mapped IPv6 addresses (Unmap)
		{"v4_mapped_loopback", "::ffff:127.0.0.1", true},
		{"v4_mapped_test_net_1", "::ffff:192.0.2.1", true},
		{"v4_mapped_reserved_240", "::ffff:240.0.0.1", true},

		// Globally reachable public IPs remain allowed
		{"public_ipv4_google_dns", "8.8.8.8", false},
		{"public_ipv6_google_dns", "2001:4860:4860::8888", false},
		{"outside_192_0_0_and_192_0_2", "192.0.1.1", false},
		{"outside_198_18_15", "198.20.0.1", false},
		{"outside_2001_32", "2001:1::1", false},
		{"outside_100_64", "100:0:0:1::1", false},
		{"outside_64_ff9b_1_48", "64:ff9b:2::1", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ip := net.ParseIP(tc.ip)
			if ip == nil {
				t.Fatalf("invalid test IP %q", tc.ip)
			}
			if got := isDisallowedPushIP(ip); got != tc.disallowed {
				t.Fatalf("isDisallowedPushIP(%q) = %v, want %v", tc.ip, got, tc.disallowed)
			}
		})
	}

	if !isDisallowedPushIP(nil) {
		t.Fatalf("isDisallowedPushIP(nil) = false, want true")
	}
}

func TestSelectAllowedPushIP_EmptyAndMixedLists(t *testing.T) {
	// Empty DNS result must return an error instead of panicking on ips[0].
	if ip, err := selectAllowedPushIP(nil); err == nil || ip != nil {
		t.Fatalf("selectAllowedPushIP(nil) = (%v, %v), want (nil, error)", ip, err)
	}
	if ip, err := selectAllowedPushIP([]net.IPAddr{}); err == nil || ip != nil {
		t.Fatalf("selectAllowedPushIP([]) = (%v, %v), want (nil, error)", ip, err)
	}

	// Mixed public + disallowed IP must reject with ErrInvalidEndpoint.
	mixed := []net.IPAddr{
		{IP: net.ParseIP("8.8.8.8")},
		{IP: net.ParseIP("127.0.0.1")},
	}
	if ip, err := selectAllowedPushIP(mixed); !errors.Is(err, ErrInvalidEndpoint) || ip != nil {
		t.Fatalf("selectAllowedPushIP(mixed) = (%v, %v), want (nil, ErrInvalidEndpoint)", ip, err)
	}

	// Valid public IPs return the first IP.
	public := []net.IPAddr{
		{IP: net.ParseIP("8.8.8.8")},
		{IP: net.ParseIP("1.1.1.1")},
	}
	ip, err := selectAllowedPushIP(public)
	if err != nil || !ip.Equal(net.ParseIP("8.8.8.8")) {
		t.Fatalf("selectAllowedPushIP(public) = (%v, %v), want (8.8.8.8, nil)", ip, err)
	}
}
