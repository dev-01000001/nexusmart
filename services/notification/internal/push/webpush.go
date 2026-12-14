package push

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/nexusmart/core/services/notification/internal/resilience"
	"github.com/nexusmart/core/services/notification/internal/store"
)

const (
	// MaxEndpointLength caps push subscription endpoint URLs (matching docs/contracts.md §4.8).
	MaxEndpointLength = 2048
	// defaultRecordSize is the RFC 8291 / RFC 8188 record size (4096 bytes).
	defaultRecordSize = 4096
	// defaultTTLSeconds is the Web Push message TTL header (24 hours).
	defaultTTLSeconds = 86400
	// vapidTokenTTL is the VAPID JWT validity window (<= 24h per RFC 8292).
	vapidTokenTTL = 12 * time.Hour
	// maxOriginBreakers caps the per-origin circuit breaker map size.
	// ponytail: clear the map past 1024 distinct origins instead of LRU/TTL eviction;
	// upgrade to a bounded LRU if legitimate distinct push origins ever approach this ceiling.
	maxOriginBreakers = 1024
)

var (
	// ErrSubscriptionGone indicates the push service returned HTTP 404 or 410 and the subscription must be removed.
	ErrSubscriptionGone = errors.New("push subscription is no longer valid")
	// ErrInvalidEndpoint indicates the push subscription endpoint URL failed syntax or SSRF validation.
	ErrInvalidEndpoint = errors.New("invalid push subscription endpoint")
	// ErrInvalidKeys indicates the push subscription p256dh or auth key failed RFC 8291 validation.
	ErrInvalidKeys = errors.New("invalid push subscription encryption keys")
	// ErrPushDisabled indicates Web Push VAPID keys are not configured.
	ErrPushDisabled = errors.New("web push is not configured")
)

// Payload is the PII-safe JSON notification payload encrypted and delivered to the browser Service Worker.
type Payload struct {
	Title    string `json:"title"`
	Body     string `json:"body"`
	Link     string `json:"link,omitempty"`
	Category string `json:"category"`
	EventID  string `json:"event_id,omitempty"`
}

// Sender sends encrypted Web Push notifications (RFC 8291 + RFC 8292).
type Sender interface {
	Enabled() bool
	VAPIDPublicKey() string
	ValidateEndpoint(raw string) (string, error)
	Send(ctx context.Context, sub store.PushSubscription, payload Payload) error
}

// Config configures the Web Push VAPID sender.
type Config struct {
	VAPIDPublicKey       string
	VAPIDPrivateKey      string
	Subject              string
	Timeout              time.Duration
	MaxAttempts          int
	BaseBackoff          time.Duration
	CBMaxFailures        int
	CBOpenTimeout        time.Duration
	HTTPClient           *http.Client
	Logger               *slog.Logger
	AllowLoopbackForTest bool
}

// WebPushSender implements Sender using Go stdlib crypto/ecdh + AES-128-GCM (RFC 8291)
// and ES256 VAPID JWT signing (RFC 8292).
type WebPushSender struct {
	enabled       bool
	vapidPubB64   string
	vapidPrivKey  *ecdsa.PrivateKey
	subject       string
	allowLoopback bool
	client        *http.Client
	execCfg       resilience.Config
	execMu        sync.Mutex
	execs         map[string]*resilience.Executor
	logger        *slog.Logger
	nowFn         func() time.Time
}

// GenerateVAPIDKeys generates a fresh P-256 VAPID key pair encoded as unpadded base64url
// (65-byte uncompressed public key and 32-byte private scalar), compatible with browsers and RFC 8292.
func GenerateVAPIDKeys() (publicKeyB64, privateKeyB64 string, err error) {
	priv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", "", fmt.Errorf("generate P-256 VAPID key: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(priv.PublicKey().Bytes()),
		base64.RawURLEncoding.EncodeToString(priv.Bytes()),
		nil
}

// NewWebPushSender builds a WebPushSender. When all 3 VAPID env fields are empty, returns a disabled sender (no error).
// Partial or invalid VAPID configuration fails fast without logging secret key material.
func NewWebPushSender(cfg Config) (*WebPushSender, error) {
	pubRaw := strings.TrimSpace(cfg.VAPIDPublicKey)
	privRaw := strings.TrimSpace(cfg.VAPIDPrivateKey)
	subject := strings.TrimSpace(cfg.Subject)
	log := cfg.Logger
	if log == nil {
		log = slog.Default()
	}

	if pubRaw == "" && privRaw == "" && subject == "" {
		return &WebPushSender{
			enabled:       false,
			allowLoopback: cfg.AllowLoopbackForTest,
			logger:        log,
			nowFn:         func() time.Time { return time.Now().UTC() },
		}, nil
	}
	if pubRaw == "" || privRaw == "" || subject == "" {
		return nil, errors.New("WEB_PUSH_VAPID_PUBLIC_KEY, WEB_PUSH_VAPID_PRIVATE_KEY, and WEB_PUSH_SUBJECT must all be set or all be empty")
	}
	if !strings.HasPrefix(subject, "mailto:") && !strings.HasPrefix(subject, "https://") {
		return nil, errors.New("WEB_PUSH_SUBJECT must start with mailto: or https://")
	}

	ecdsaPriv, canonicalPub, err := parseVAPIDKeyPair(pubRaw, privRaw)
	if err != nil {
		return nil, err
	}

	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	httpClient := buildPushHTTPClient(cfg.HTTPClient, timeout, cfg.AllowLoopbackForTest)

	execCfg := resilience.Config{
		Name:           "web-push",
		AttemptTimeout: timeout,
		MaxAttempts:    cfg.MaxAttempts,
		BaseBackoff:    cfg.BaseBackoff,
		CBMaxFailures:  cfg.CBMaxFailures,
		CBOpenTimeout:  cfg.CBOpenTimeout,
		Logger:         log,
	}

	return &WebPushSender{
		enabled:       true,
		vapidPubB64:   canonicalPub,
		vapidPrivKey:  ecdsaPriv,
		subject:       subject,
		allowLoopback: cfg.AllowLoopbackForTest,
		client:        httpClient,
		execCfg:       execCfg,
		execs:         make(map[string]*resilience.Executor),
		logger:        log,
		nowFn:         func() time.Time { return time.Now().UTC() },
	}, nil
}

func (w *WebPushSender) Enabled() bool          { return w != nil && w.enabled }
func (w *WebPushSender) VAPIDPublicKey() string { return w.vapidPubB64 }

// CircuitState exposes the circuit breaker state for an endpoint origin (scheme://host)
// or full endpoint URL, for diagnostics and tests.
func (w *WebPushSender) CircuitState(origin string) resilience.State {
	if w == nil {
		return resilience.StateClosed
	}
	key := normalizeOriginKey(origin)
	w.execMu.Lock()
	exec := w.execs[key]
	w.execMu.Unlock()
	if exec == nil {
		return resilience.StateClosed
	}
	return exec.State()
}

func (w *WebPushSender) executorForOrigin(origin string) *resilience.Executor {
	w.execMu.Lock()
	defer w.execMu.Unlock()

	if w.execs == nil {
		w.execs = make(map[string]*resilience.Executor)
	}
	if exec, ok := w.execs[origin]; ok {
		return exec
	}
	// ponytail: past maxOriginBreakers (1024) entries, clear the map to cap memory
	// against attacker-controlled distinct origins without adding LRU/TTL bookkeeping.
	if len(w.execs) >= maxOriginBreakers {
		clear(w.execs)
	}
	exec := resilience.NewExecutor(w.execCfg)
	w.execs[origin] = exec
	return exec
}

func endpointOrigin(u *url.URL) string {
	return strings.ToLower(u.Scheme) + "://" + strings.ToLower(u.Host)
}

func normalizeOriginKey(raw string) string {
	s := strings.TrimSpace(raw)
	if u, err := url.Parse(s); err == nil && u.Scheme != "" && u.Host != "" {
		return endpointOrigin(u)
	}
	return strings.ToLower(s)
}

// ValidateEndpoint validates a push subscription endpoint URL against scheme, length, and SSRF rules.
func (w *WebPushSender) ValidateEndpoint(raw string) (string, error) {
	allowLoopback := w != nil && w.allowLoopback
	return ValidateEndpointURL(raw, allowLoopback)
}

// ValidateEndpointURL checks that raw is a valid HTTPS (or loopback HTTP in test mode) push endpoint without private/SSRF hosts.
func ValidateEndpointURL(raw string, allowLoopback bool) (string, error) {
	ep := strings.TrimSpace(raw)
	if ep == "" || len(ep) > MaxEndpointLength {
		return "", ErrInvalidEndpoint
	}
	for _, r := range ep {
		if r <= 0x20 || r == 0x7f {
			return "", ErrInvalidEndpoint
		}
	}
	u, err := url.Parse(ep)
	if err != nil || u == nil || u.Host == "" || u.User != nil {
		return "", ErrInvalidEndpoint
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "https" && !(allowLoopback && scheme == "http") {
		return "", ErrInvalidEndpoint
	}
	host := strings.ToLower(u.Hostname())
	if host == "" {
		return "", ErrInvalidEndpoint
	}
	if !allowLoopback {
		if addr, parseErr := netip.ParseAddr(host); parseErr == nil {
			if addr.Zone() != "" || isDisallowedPushAddr(addr) {
				return "", ErrInvalidEndpoint
			}
			return ep, nil
		}
		if isDisallowedPushHostname(host) {
			return "", ErrInvalidEndpoint
		}
	}
	return ep, nil
}

// ValidateSubscriptionKeys verifies p256dh (65-byte uncompressed P-256 public key) and auth (16-byte secret)
// and returns their canonical unpadded base64url encodings.
func ValidateSubscriptionKeys(p256dhRaw, authRaw string) (string, string, error) {
	pubBytes, err := decodeBase64URL(p256dhRaw)
	if err != nil || len(pubBytes) != 65 || pubBytes[0] != 0x04 {
		return "", "", ErrInvalidKeys
	}
	if _, err := ecdh.P256().NewPublicKey(pubBytes); err != nil {
		return "", "", ErrInvalidKeys
	}
	authBytes, err := decodeBase64URL(authRaw)
	if err != nil || len(authBytes) != 16 {
		return "", "", ErrInvalidKeys
	}
	return base64.RawURLEncoding.EncodeToString(pubBytes),
		base64.RawURLEncoding.EncodeToString(authBytes),
		nil
}

// Send encrypts payload per RFC 8291 (aes128gcm), signs a VAPID JWT per RFC 8292,
// and delivers it to sub.Endpoint with timeout, retry backoff, and circuit breaker protection.
func (w *WebPushSender) Send(ctx context.Context, sub store.PushSubscription, payload Payload) error {
	if !w.Enabled() {
		return &resilience.NonRetryableError{Err: ErrPushDisabled}
	}
	endpoint, err := ValidateEndpointURL(sub.Endpoint, w.allowLoopback)
	if err != nil {
		return &resilience.NonRetryableError{Err: err}
	}
	plainJSON, err := json.Marshal(payload)
	if err != nil {
		return &resilience.NonRetryableError{Err: fmt.Errorf("marshal push payload: %w", err)}
	}
	uaPubBytes, err := decodeBase64URL(sub.P256DH)
	if err != nil {
		return &resilience.NonRetryableError{Err: ErrInvalidKeys}
	}
	authSecret, err := decodeBase64URL(sub.Auth)
	if err != nil {
		return &resilience.NonRetryableError{Err: ErrInvalidKeys}
	}
	encryptedBody, err := EncryptRFC8291(plainJSON, uaPubBytes, authSecret)
	if err != nil {
		return &resilience.NonRetryableError{Err: fmt.Errorf("encrypt web push payload: %w", err)}
	}

	u, _ := url.Parse(endpoint)
	aud := u.Scheme + "://" + u.Host
	vapidAuth, err := w.buildVAPIDHeader(aud)
	if err != nil {
		return &resilience.NonRetryableError{Err: fmt.Errorf("sign VAPID header: %w", err)}
	}

	origin := endpointOrigin(u)
	return w.executorForOrigin(origin).Do(ctx, func(attemptCtx context.Context) error {
		req, reqErr := http.NewRequestWithContext(attemptCtx, http.MethodPost, endpoint, bytes.NewReader(encryptedBody))
		if reqErr != nil {
			return &resilience.NonRetryableError{Err: fmt.Errorf("build push http request: %w", reqErr)}
		}
		req.Header.Set("Authorization", vapidAuth)
		req.Header.Set("Content-Encoding", "aes128gcm")
		req.Header.Set("Content-Type", "application/octet-stream")
		req.Header.Set("TTL", fmt.Sprintf("%d", defaultTTLSeconds))
		req.Header.Set("Urgency", "normal")

		resp, doErr := w.client.Do(req)
		if doErr != nil {
			if errors.Is(doErr, ErrInvalidEndpoint) {
				return &resilience.NonRetryableError{Err: fmt.Errorf("push service request failed: %w", doErr)}
			}
			return fmt.Errorf("push service request failed: %w", doErr)
		}
		defer func() {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
		}()

		switch {
		case resp.StatusCode >= 200 && resp.StatusCode < 300:
			return nil
		case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
			return &resilience.NonRetryableError{Err: fmt.Errorf("%w: status=%d", ErrSubscriptionGone, resp.StatusCode)}
		case resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode == http.StatusRequestTimeout || resp.StatusCode >= 500:
			return fmt.Errorf("push service transient error status=%d", resp.StatusCode)
		default:
			return &resilience.NonRetryableError{Err: fmt.Errorf("push service rejected request status=%d", resp.StatusCode)}
		}
	})
}

func (w *WebPushSender) buildVAPIDHeader(audience string) (string, error) {
	exp := w.nowFn().Add(vapidTokenTTL).Unix()
	tok := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.MapClaims{
		"aud": audience,
		"exp": exp,
		"sub": w.subject,
	})
	signed, err := tok.SignedString(w.vapidPrivKey)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("vapid t=%s, k=%s", signed, w.vapidPubB64), nil
}

// EncryptRFC8291 encrypts plaintext using the Web Push aes128gcm content encoding (RFC 8291 + RFC 8188).
func EncryptRFC8291(plaintext, uaPubBytes, authSecret []byte) ([]byte, error) {
	salt := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return nil, fmt.Errorf("generate salt: %w", err)
	}
	asPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("generate ephemeral key: %w", err)
	}
	return encryptRFC8291Deterministic(plaintext, uaPubBytes, authSecret, asPriv, salt, defaultRecordSize)
}

// encryptRFC8291Deterministic performs RFC 8291 + RFC 8188 aes128gcm encryption with explicit ephemeral key and salt
// so unit tests can verify exact conformance against RFC 8291 Appendix A test vectors.
func encryptRFC8291Deterministic(
	plaintext, uaPubBytes, authSecret []byte,
	asPriv *ecdh.PrivateKey,
	salt []byte,
	recordSize uint32,
) ([]byte, error) {
	if len(uaPubBytes) != 65 || uaPubBytes[0] != 0x04 || len(authSecret) != 16 || len(salt) != 16 {
		return nil, ErrInvalidKeys
	}
	uaPub, err := ecdh.P256().NewPublicKey(uaPubBytes)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrInvalidKeys, err)
	}
	if recordSize == 0 {
		recordSize = defaultRecordSize
	}
	// Single-record payload: plaintext + 1-byte delimiter (0x02) + 16-byte GCM tag <= recordSize.
	if uint64(len(plaintext))+1+16 > uint64(recordSize) {
		return nil, fmt.Errorf("push payload too large (%d bytes)", len(plaintext))
	}

	ecdhSecret, err := asPriv.ECDH(uaPub)
	if err != nil {
		return nil, fmt.Errorf("ecdh key agreement: %w", err)
	}
	asPubBytes := asPriv.PublicKey().Bytes()

	// RFC 8291 §3.3:
	//   PRK_key = HKDF-Extract(salt=auth_secret, IKM=ecdh_secret)
	//   key_info = "WebPush: info\x00" || ua_public || as_public
	//   IKM = HKDF-Expand(PRK_key, key_info, 32)
	prkKey := hkdfExtractSHA256(authSecret, ecdhSecret)
	keyInfo := make([]byte, 0, len("WebPush: info\x00")+len(uaPubBytes)+len(asPubBytes))
	keyInfo = append(keyInfo, []byte("WebPush: info\x00")...)
	keyInfo = append(keyInfo, uaPubBytes...)
	keyInfo = append(keyInfo, asPubBytes...)
	ikm := hkdfExpandSHA256(prkKey, keyInfo, 32)

	// RFC 8188 §2.2-2.3:
	//   PRK = HKDF-Extract(salt=salt, IKM=IKM)
	//   CEK = HKDF-Expand(PRK, "Content-Encoding: aes128gcm\x00", 16)
	//   NONCE = HKDF-Expand(PRK, "Content-Encoding: nonce\x00", 12)
	prk := hkdfExtractSHA256(salt, ikm)
	cek := hkdfExpandSHA256(prk, []byte("Content-Encoding: aes128gcm\x00"), 16)
	nonce := hkdfExpandSHA256(prk, []byte("Content-Encoding: nonce\x00"), 12)

	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, fmt.Errorf("init aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("init aes-gcm: %w", err)
	}

	recordPlain := make([]byte, len(plaintext)+1)
	copy(recordPlain, plaintext)
	recordPlain[len(plaintext)] = 0x02 // final record delimiter per RFC 8188 §2

	ciphertext := gcm.Seal(nil, nonce, recordPlain, nil)

	// RFC 8188 header: salt(16) || rs(4) || idlen(1) || keyid(65).
	header := make([]byte, 16+4+1+len(asPubBytes))
	copy(header[0:16], salt)
	binary.BigEndian.PutUint32(header[16:20], recordSize)
	header[20] = byte(len(asPubBytes))
	copy(header[21:], asPubBytes)

	out := make([]byte, len(header)+len(ciphertext))
	copy(out, header)
	copy(out[len(header):], ciphertext)
	return out, nil
}

func hkdfExtractSHA256(salt, ikm []byte) []byte {
	if len(salt) == 0 {
		salt = make([]byte, sha256.Size)
	}
	mac := hmac.New(sha256.New, salt)
	_, _ = mac.Write(ikm)
	return mac.Sum(nil)
}

func hkdfExpandSHA256(prk, info []byte, length int) []byte {
	// length is always <= 32 (single block) in RFC 8291 / RFC 8188.
	mac := hmac.New(sha256.New, prk)
	_, _ = mac.Write(info)
	_, _ = mac.Write([]byte{0x01})
	return mac.Sum(nil)[:length]
}

func parseVAPIDKeyPair(pubRaw, privRaw string) (*ecdsa.PrivateKey, string, error) {
	pubBytes, err := decodeBase64URL(pubRaw)
	if err != nil || len(pubBytes) != 65 || pubBytes[0] != 0x04 {
		return nil, "", errors.New("WEB_PUSH_VAPID_PUBLIC_KEY must be an uncompressed 65-byte P-256 public key in base64url")
	}
	privBytes, err := decodeBase64URL(privRaw)
	if err != nil || len(privBytes) != 32 {
		return nil, "", errors.New("WEB_PUSH_VAPID_PRIVATE_KEY must be a 32-byte P-256 private key in base64url")
	}
	ecdhPriv, err := ecdh.P256().NewPrivateKey(privBytes)
	if err != nil {
		return nil, "", errors.New("WEB_PUSH_VAPID_PRIVATE_KEY is not a valid P-256 scalar")
	}
	derivedPub := ecdhPriv.PublicKey().Bytes()
	if !bytes.Equal(derivedPub, pubBytes) {
		return nil, "", errors.New("WEB_PUSH_VAPID_PUBLIC_KEY does not match WEB_PUSH_VAPID_PRIVATE_KEY")
	}

	ecdsaPriv := &ecdsa.PrivateKey{
		PublicKey: ecdsa.PublicKey{
			Curve: elliptic.P256(),
			X:     new(big.Int).SetBytes(derivedPub[1:33]),
			Y:     new(big.Int).SetBytes(derivedPub[33:65]),
		},
		D: new(big.Int).SetBytes(privBytes),
	}
	return ecdsaPriv, base64.RawURLEncoding.EncodeToString(derivedPub), nil
}

func decodeBase64URL(raw string) ([]byte, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, errors.New("empty base64url value")
	}
	s = strings.TrimRight(s, "=")
	return base64.RawURLEncoding.DecodeString(s)
}

var disallowedPushPrefixes = []netip.Prefix{
	// IPv4 non-globally-reachable ranges beyond netip.Addr.Is* helpers.
	netip.MustParsePrefix("0.0.0.0/8"),       // "This network" (RFC 1122)
	netip.MustParsePrefix("100.64.0.0/10"),   // Carrier-grade NAT (RFC 6598)
	netip.MustParsePrefix("192.0.0.0/24"),    // IETF Protocol Assignments (RFC 6890)
	netip.MustParsePrefix("192.0.2.0/24"),    // Documentation TEST-NET-1 (RFC 5737)
	netip.MustParsePrefix("192.88.99.0/24"),  // Deprecated 6to4 Relay Anycast (RFC 7526)
	netip.MustParsePrefix("198.18.0.0/15"),   // Benchmarking (RFC 2544)
	netip.MustParsePrefix("198.51.100.0/24"), // Documentation TEST-NET-2 (RFC 5737)
	netip.MustParsePrefix("203.0.113.0/24"),  // Documentation TEST-NET-3 (RFC 5737)
	netip.MustParsePrefix("240.0.0.0/4"),     // Reserved / future use, incl. 255.255.255.255 (RFC 1112)

	// IPv6 non-globally-reachable ranges beyond netip.Addr.Is* helpers.
	netip.MustParsePrefix("::/96"),           // Deprecated IPv4-compatible IPv6 (RFC 4291)
	netip.MustParsePrefix("::ffff:0:0:0/96"), // IPv4-translated IPv6 (RFC 2765)
	netip.MustParsePrefix("64:ff9b::/96"),    // NAT64 well-known prefix (RFC 6052)
	netip.MustParsePrefix("64:ff9b:1::/48"),  // NAT64 local-use prefix (RFC 8215)
	netip.MustParsePrefix("100::/64"),        // Discard-Only (RFC 6666)
	netip.MustParsePrefix("2001::/32"),       // Teredo tunneling (RFC 4380)
	netip.MustParsePrefix("2001:db8::/32"),   // Documentation (RFC 3849)
	netip.MustParsePrefix("2002::/16"),       // 6to4 tunneling (RFC 3056)
	netip.MustParsePrefix("fec0::/10"),       // Deprecated Site-Local (RFC 3879)
}

func isDisallowedPushIP(ip net.IP) bool {
	addr, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	return isDisallowedPushAddr(addr)
}

func isDisallowedPushAddr(addr netip.Addr) bool {
	if !addr.IsValid() || addr.Zone() != "" {
		return true
	}
	addr = addr.Unmap()
	if addr.IsLoopback() || addr.IsPrivate() || addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() || addr.IsUnspecified() || addr.IsInterfaceLocalMulticast() {
		return true
	}
	for _, p := range disallowedPushPrefixes {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

func isDisallowedPushHostname(host string) bool {
	h := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
	if h == "" || strings.HasPrefix(h, ".") || strings.Contains(h, "..") || !strings.Contains(h, ".") {
		return true
	}
	if h == "localhost" || h == "metadata" || h == "metadata.google.internal" || h == "metadata.internal" || h == "metadata.goog" {
		return true
	}
	for _, suffix := range []string{".localhost", ".local", ".internal", ".localdomain", ".home.arpa", ".arpa", ".svc", ".default"} {
		if strings.HasSuffix(h, suffix) {
			return true
		}
	}
	labels := strings.Split(h, ".")
	return isNumericOrHexLabel(labels[len(labels)-1])
}

func isNumericOrHexLabel(label string) bool {
	if label == "" {
		return true
	}
	if strings.HasPrefix(label, "0x") && len(label) > 2 {
		for i := 2; i < len(label); i++ {
			c := label[i]
			if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
				return false
			}
		}
		return true
	}
	for i := 0; i < len(label); i++ {
		if label[i] < '0' || label[i] > '9' {
			return false
		}
	}
	return true
}

func buildPushHTTPClient(base *http.Client, timeout time.Duration, allowLoopback bool) *http.Client {
	if base != nil {
		cp := *base
		if cp.Timeout <= 0 {
			cp.Timeout = timeout
		}
		cp.CheckRedirect = func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}
		return &cp
	}
	dialer := &net.Dialer{Timeout: timeout, KeepAlive: 30 * time.Second}
	transport := &http.Transport{
		// Explicitly disable env proxies (HTTP_PROXY/HTTPS_PROXY) so proxy forwarding
		// cannot bypass the post-DNS internal IP guard in DialContext.
		Proxy:               nil,
		MaxIdleConns:        20,
		IdleConnTimeout:     60 * time.Second,
		TLSHandshakeTimeout: timeout,
	}
	if !allowLoopback {
		transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			ip, err := selectAllowedPushIP(ips)
			if err != nil {
				return nil, err
			}
			return dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		}
	}
	return &http.Client{
		Timeout:       timeout,
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func selectAllowedPushIP(ips []net.IPAddr) (net.IP, error) {
	if len(ips) == 0 {
		return nil, errors.New("push endpoint resolved to no IP addresses")
	}
	for _, ipAddr := range ips {
		if ipAddr.Zone != "" || isDisallowedPushIP(ipAddr.IP) {
			return nil, fmt.Errorf("%w: resolved to disallowed IP", ErrInvalidEndpoint)
		}
	}
	return ips[0].IP, nil
}
