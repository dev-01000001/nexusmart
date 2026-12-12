package push

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/nexusmart/core/services/notification/internal/resilience"
	"github.com/nexusmart/core/services/notification/internal/store"
)

func decryptRFC8291ForTest(t *testing.T, ciphertextBody []byte, uaPriv *ecdh.PrivateKey, authSecret []byte) []byte {
	t.Helper()
	if len(ciphertextBody) < 86+17 {
		t.Fatalf("aes128gcm body too short: %d", len(ciphertextBody))
	}
	salt := ciphertextBody[0:16]
	rs := binary.BigEndian.Uint32(ciphertextBody[16:20])
	if rs == 0 {
		t.Fatalf("invalid record size 0")
	}
	idLen := int(ciphertextBody[20])
	if idLen != 65 {
		t.Fatalf("unexpected keyid len: %d", idLen)
	}
	asPubBytes := ciphertextBody[21 : 21+idLen]
	asPub, err := ecdh.P256().NewPublicKey(asPubBytes)
	if err != nil {
		t.Fatalf("parse asPub: %v", err)
	}
	ecdhSecret, err := uaPriv.ECDH(asPub)
	if err != nil {
		t.Fatalf("ua ECDH: %v", err)
	}
	uaPubBytes := uaPriv.PublicKey().Bytes()

	prkKey := hkdfExtractSHA256(authSecret, ecdhSecret)
	keyInfo := append([]byte("WebPush: info\x00"), uaPubBytes...)
	keyInfo = append(keyInfo, asPubBytes...)
	ikm := hkdfExpandSHA256(prkKey, keyInfo, 32)

	prk := hkdfExtractSHA256(salt, ikm)
	cek := hkdfExpandSHA256(prk, []byte("Content-Encoding: aes128gcm\x00"), 16)
	nonce := hkdfExpandSHA256(prk, []byte("Content-Encoding: nonce\x00"), 12)

	block, err := aes.NewCipher(cek)
	if err != nil {
		t.Fatalf("aes cipher: %v", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatalf("aes gcm: %v", err)
	}
	plainWithDelim, err := gcm.Open(nil, nonce, ciphertextBody[21+idLen:], nil)
	if err != nil {
		t.Fatalf("gcm open: %v", err)
	}
	if len(plainWithDelim) == 0 || plainWithDelim[len(plainWithDelim)-1] != 0x02 {
		t.Fatalf("missing RFC 8188 final delimiter 0x02")
	}
	return plainWithDelim[:len(plainWithDelim)-1]
}

// TestEncryptRFC8291_AppendixATestVector validates exact byte-for-byte conformance with RFC 8291 Section 5.
func TestEncryptRFC8291_AppendixATestVector(t *testing.T) {
	mustB64 := func(s string) []byte {
		b, err := base64.RawURLEncoding.DecodeString(s)
		if err != nil {
			t.Fatalf("decode %q: %v", s, err)
		}
		return b
	}

	uaPub := mustB64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
	asPrivBytes := mustB64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
	authSecret := mustB64("BTBZMqHH6r4Tts7J_aSIgg")
	salt := mustB64("DGv6ra1nlYgDCS1FRnbzlw")
	plaintext := []byte("When I grow up, I want to be a watermelon")
	wantBody := mustB64("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")

	asPriv, err := ecdh.P256().NewPrivateKey(asPrivBytes)
	if err != nil {
		t.Fatalf("parse asPriv: %v", err)
	}
	got, err := encryptRFC8291Deterministic(plaintext, uaPub, authSecret, asPriv, salt, 4096)
	if err != nil {
		t.Fatalf("encryptRFC8291Deterministic: %v", err)
	}
	if !bytes.Equal(got, wantBody) {
		t.Fatalf("RFC 8291 Appendix A mismatch:\ngot:  %s\nwant: %s",
			base64.RawURLEncoding.EncodeToString(got),
			base64.RawURLEncoding.EncodeToString(wantBody))
	}
}

func TestWebPushSender_ConfigValidationAndSSRF(t *testing.T) {
	// Empty config disables push cleanly.
	disabled, err := NewWebPushSender(Config{})
	if err != nil {
		t.Fatalf("empty config must disable push without error, got %v", err)
	}
	if disabled.Enabled() || disabled.VAPIDPublicKey() != "" {
		t.Fatalf("expected disabled sender, got enabled=%v key=%q", disabled.Enabled(), disabled.VAPIDPublicKey())
	}

	// Partial config must fail fast.
	pub, priv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	if _, err := NewWebPushSender(Config{VAPIDPublicKey: pub}); err == nil {
		t.Fatalf("expected error on partial VAPID config")
	}
	if _, err := NewWebPushSender(Config{VAPIDPublicKey: pub, VAPIDPrivateKey: priv, Subject: "http://insecure.example"}); err == nil {
		t.Fatalf("expected error on non-mailto/https subject")
	}

	// Mismatched public/private key pair must fail fast.
	pub2, _, _ := GenerateVAPIDKeys()
	if _, err := NewWebPushSender(Config{VAPIDPublicKey: pub2, VAPIDPrivateKey: priv, Subject: "mailto:ops@nexusmart.vn"}); err == nil {
		t.Fatalf("expected error on mismatched VAPID key pair")
	}

	// SSRF endpoint validation in production mode (allowLoopback=false).
	badEndpoints := []string{
		"",
		"http://fcm.googleapis.com/fcm/send/abc",
		"https://localhost/push/1",
		"https://127.0.0.1/push/1",
		"https://10.0.0.5/push/1",
		"https://169.254.169.254/latest/meta-data",
		"https://192.168.1.10/push/1",
		"https://user:pass@fcm.googleapis.com/push/1",
		"https://push.internal/abc",
		"https://fcm.googleapis.com/push/has space",
	}
	for _, ep := range badEndpoints {
		if _, err := ValidateEndpointURL(ep, false); !errors.Is(err, ErrInvalidEndpoint) {
			t.Fatalf("endpoint %q: expected ErrInvalidEndpoint, got %v", ep, err)
		}
	}
	if _, err := ValidateEndpointURL("https://fcm.googleapis.com/fcm/send/token-123", false); err != nil {
		t.Fatalf("valid public push endpoint rejected: %v", err)
	}
}

func TestWebPushSender_HTTPDelivery_VAPIDVerify_410Gone_And_CircuitBreaker(t *testing.T) {
	vapidPub, vapidPriv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	uaPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate ua key: %v", err)
	}
	authSecret := make([]byte, 16)
	_, _ = io.ReadFull(rand.Reader, authSecret)
	uaPubB64 := base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes())
	authB64 := base64.RawURLEncoding.EncodeToString(authSecret)

	var (
		gotAuthHeader string
		gotEncoding   string
		gotTTL        string
		gotBody       []byte
		goneCalls     atomic.Int32
		failCalls     atomic.Int32
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok":
			gotAuthHeader = r.Header.Get("Authorization")
			gotEncoding = r.Header.Get("Content-Encoding")
			gotTTL = r.Header.Get("TTL")
			gotBody, _ = io.ReadAll(r.Body)
			w.WriteHeader(http.StatusCreated)
		case "/gone":
			goneCalls.Add(1)
			w.WriteHeader(http.StatusGone)
		case "/notfound":
			goneCalls.Add(1)
			w.WriteHeader(http.StatusNotFound)
		case "/fail503":
			failCalls.Add(1)
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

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

	// 1. Successful encrypted delivery + VAPID ES256 signature verification.
	wantPayload := Payload{
		Title:    "Đơn hàng mới",
		Body:     "Đơn hàng NM-20261211-0001 đã được xác nhận.",
		Link:     "https://shop.nexusmart.localhost/orders/ord-1",
		Category: store.CategoryOrder,
		EventID:  "evt-push-1",
	}
	err = sender.Send(context.Background(), store.PushSubscription{
		Endpoint: srv.URL + "/ok",
		P256DH:   uaPubB64,
		Auth:     authB64,
	}, wantPayload)
	if err != nil {
		t.Fatalf("Send(/ok): %v", err)
	}
	if gotEncoding != "aes128gcm" || gotTTL != "86400" {
		t.Fatalf("unexpected push headers Content-Encoding=%q TTL=%q", gotEncoding, gotTTL)
	}
	if !strings.HasPrefix(gotAuthHeader, "vapid t=") || !strings.Contains(gotAuthHeader, ", k="+vapidPub) {
		t.Fatalf("unexpected VAPID Authorization header: %q", gotAuthHeader)
	}
	tokenStr := strings.TrimPrefix(strings.Split(gotAuthHeader, ",")[0], "vapid t=")
	pubBytes, _ := base64.RawURLEncoding.DecodeString(vapidPub)
	ecdsaPub := &ecdsa.PublicKey{
		Curve: elliptic.P256(),
		X:     new(big.Int).SetBytes(pubBytes[1:33]),
		Y:     new(big.Int).SetBytes(pubBytes[33:65]),
	}
	parsedTok, err := jwt.Parse(tokenStr, func(tok *jwt.Token) (any, error) {
		if tok.Method != jwt.SigningMethodES256 {
			t.Fatalf("unexpected VAPID alg: %v", tok.Header["alg"])
		}
		return ecdsaPub, nil
	})
	if err != nil || !parsedTok.Valid {
		t.Fatalf("VAPID JWT verification failed: %v", err)
	}
	claims := parsedTok.Claims.(jwt.MapClaims)
	if claims["aud"] != srv.URL || claims["sub"] != "mailto:no-reply@nexusmartai.store" {
		t.Fatalf("unexpected VAPID claims: %+v", claims)
	}

	decrypted := decryptRFC8291ForTest(t, gotBody, uaPriv, authSecret)
	var decoded Payload
	if err := json.Unmarshal(decrypted, &decoded); err != nil {
		t.Fatalf("unmarshal decrypted push payload: %v", err)
	}
	if decoded != wantPayload {
		t.Fatalf("decrypted payload mismatch: got=%+v want=%+v", decoded, wantPayload)
	}

	// 2. 410 Gone and 404 Not Found return ErrSubscriptionGone without retrying or opening CB.
	for _, path := range []string{"/gone", "/notfound"} {
		err := sender.Send(context.Background(), store.PushSubscription{
			Endpoint: srv.URL + path,
			P256DH:   uaPubB64,
			Auth:     authB64,
		}, wantPayload)
		if !errors.Is(err, ErrSubscriptionGone) {
			t.Fatalf("path %s: expected ErrSubscriptionGone, got %v", path, err)
		}
	}
	if goneCalls.Load() != 2 {
		t.Fatalf("404/410 must not retry, expected 2 total calls, got %d", goneCalls.Load())
	}
	if sender.CircuitState(srv.URL) != resilience.StateClosed {
		t.Fatalf("404/410 must not trip CB, state=%s", sender.CircuitState(srv.URL))
	}

	// 3. Repeated 503 retries up to MaxAttempts=2 and trips CB (CBMaxFailures=2).
	err = sender.Send(context.Background(), store.PushSubscription{
		Endpoint: srv.URL + "/fail503",
		P256DH:   uaPubB64,
		Auth:     authB64,
	}, wantPayload)
	if err == nil {
		t.Fatalf("expected error on 503")
	}
	if failCalls.Load() != 2 {
		t.Fatalf("expected 2 retry attempts on 503, got %d", failCalls.Load())
	}
	if sender.CircuitState(srv.URL) != resilience.StateOpen {
		t.Fatalf("expected CB open after 2 consecutive 503 failures, got %s", sender.CircuitState(srv.URL))
	}

	// Next call while CB is open must fail fast with ErrCircuitOpen and 0 HTTP calls.
	err = sender.Send(context.Background(), store.PushSubscription{
		Endpoint: srv.URL + "/fail503",
		P256DH:   uaPubB64,
		Auth:     authB64,
	}, wantPayload)
	if !errors.Is(err, resilience.ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen while breaker is open, got %v", err)
	}
	if failCalls.Load() != 2 {
		t.Fatalf("open breaker must not call push service, got %d calls", failCalls.Load())
	}
}

func TestBuildPushHTTPClient_DisablesProxyAndBlocksInternalDial(t *testing.T) {
	t.Setenv("HTTP_PROXY", "http://127.0.0.1:8888")
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:8888")

	pub, priv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	sender, err := NewWebPushSender(Config{
		VAPIDPublicKey:       pub,
		VAPIDPrivateKey:      priv,
		Subject:              "mailto:ops@nexusmart.vn",
		Timeout:              time.Second,
		AllowLoopbackForTest: false,
	})
	if err != nil {
		t.Fatalf("NewWebPushSender: %v", err)
	}

	tr, ok := sender.client.Transport.(*http.Transport)
	if !ok || tr == nil {
		t.Fatalf("expected *http.Transport, got %T", sender.client.Transport)
	}
	if tr.Proxy != nil {
		t.Fatalf("push HTTP transport must disable Proxy (Proxy == nil) to prevent SSRF bypass")
	}
	if tr.DialContext == nil {
		t.Fatalf("push HTTP transport must set DialContext when allowLoopback == false")
	}

	for _, addr := range []string{"127.0.0.1:443", "169.254.169.254:443", "0.0.0.1:443", "[64:ff9b::127.0.0.1]:443"} {
		conn, dialErr := tr.DialContext(context.Background(), "tcp", addr)
		if conn != nil {
			_ = conn.Close()
		}
		if !errors.Is(dialErr, ErrInvalidEndpoint) {
			t.Fatalf("DialContext(%q): want ErrInvalidEndpoint, got %v", addr, dialErr)
		}
	}
}

func TestIsDisallowedPushIP_ZeroNetworkAndNAT64(t *testing.T) {
	cases := []struct {
		ip         string
		disallowed bool
	}{
		// 0.0.0.0/8 ("this network") including IPv4-mapped IPv6 form
		{"0.0.0.0", true},
		{"0.0.0.1", true},
		{"0.10.20.30", true},
		{"0.255.255.255", true},
		{"::ffff:0.0.0.1", true},
		// NAT64 well-known prefix 64:ff9b::/96
		{"64:ff9b::", true},
		{"64:ff9b::127.0.0.1", true},
		{"64:ff9b::169.254.169.254", true},
		{"64:ff9b::a00:1", true},
		{"64:ff9b::8.8.8.8", true},
		// Existing disallowed ranges
		{"100.64.0.1", true},
		{"127.0.0.1", true},
		{"10.0.0.1", true},
		{"169.254.169.254", true},
		{"::1", true},
		{"fe80::1", true},
		// Public IPs remain allowed
		{"8.8.8.8", false},
		{"1.1.1.1", false},
		{"142.250.190.78", false},
		{"2001:4860:4860::8888", false},
		{"64:ff9c::1", false},
	}
	for _, tc := range cases {
		ip := net.ParseIP(tc.ip)
		if ip == nil {
			t.Fatalf("invalid test IP %q", tc.ip)
		}
		if got := isDisallowedPushIP(ip); got != tc.disallowed {
			t.Fatalf("isDisallowedPushIP(%q) = %v, want %v", tc.ip, got, tc.disallowed)
		}
	}
}
