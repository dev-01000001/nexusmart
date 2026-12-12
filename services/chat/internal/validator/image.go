package validator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	ModeStrict   = "strict"
	ModeHybrid   = "hybrid"
	ModeMetadata = "metadata"

	DefaultMaxImageBytes int64 = 5 * 1024 * 1024 // 5 MiB
	maxProbeRedirects          = 3
	magicSniffBytes            = 512
)

// ErrInvalidImage is returned when an image message URL, type, size, or SSRF check fails.
var ErrInvalidImage = errors.New("invalid image attachment")

// errImageURLBlocked is a single generic error returned for all blocked image URLs,
// SSRF/port/path rejections, DNS failures, and probe transport failures so internal
// IPs, hostnames, and DNS details are never leaked.
var errImageURLBlocked = fmt.Errorf("%w: image URL is not allowed", ErrInvalidImage)

var (
	allowedImageExtensions = map[string]struct{}{
		".jpg":  {},
		".jpeg": {},
		".png":  {},
		".webp": {},
		".gif":  {},
	}

	allowedImageMIMEs = map[string]struct{}{
		"image/jpeg": {},
		"image/png":  {},
		"image/webp": {},
		"image/gif":  {},
	}

	blockedIPPrefixes = []netip.Prefix{
		// IPv4 special-purpose and non-public ranges (RFC 6890).
		netip.MustParsePrefix("0.0.0.0/8"),          // "This network" (RFC 1122)
		netip.MustParsePrefix("10.0.0.0/8"),         // Private-Use (RFC 1918)
		netip.MustParsePrefix("100.64.0.0/10"),      // Shared Address Space / CGNAT (RFC 6598)
		netip.MustParsePrefix("127.0.0.0/8"),        // Loopback (RFC 1122)
		netip.MustParsePrefix("169.254.0.0/16"),     // Link-Local / Cloud Metadata (RFC 3927)
		netip.MustParsePrefix("172.16.0.0/12"),      // Private-Use (RFC 1918)
		netip.MustParsePrefix("192.0.0.0/24"),       // IETF Protocol Assignments (RFC 6890)
		netip.MustParsePrefix("192.0.2.0/24"),       // Documentation TEST-NET-1 (RFC 5737)
		netip.MustParsePrefix("192.88.99.0/24"),     // Deprecated 6to4 Relay Anycast (RFC 7526)
		netip.MustParsePrefix("192.168.0.0/16"),     // Private-Use (RFC 1918)
		netip.MustParsePrefix("198.18.0.0/15"),      // Benchmarking (RFC 2544)
		netip.MustParsePrefix("198.51.100.0/24"),    // Documentation TEST-NET-2 (RFC 5737)
		netip.MustParsePrefix("203.0.113.0/24"),     // Documentation TEST-NET-3 (RFC 5737)
		netip.MustParsePrefix("224.0.0.0/4"),        // Multicast (RFC 5771)
		netip.MustParsePrefix("240.0.0.0/4"),        // Reserved for Future Use (RFC 1112)
		netip.MustParsePrefix("255.255.255.255/32"), // Limited Broadcast (RFC 919)

		// IPv6 special-purpose, transition, and non-public ranges (RFC 6890).
		netip.MustParsePrefix("::/96"),           // Deprecated IPv4-compatible IPv6 (RFC 4291)
		netip.MustParsePrefix("::ffff:0:0/96"),   // IPv4-mapped IPv6 (RFC 4291)
		netip.MustParsePrefix("::ffff:0:0:0/96"), // IPv4-translated IPv6 (RFC 2765)
		netip.MustParsePrefix("64:ff9b::/96"),    // NAT64 Well-Known Prefix (RFC 6052)
		netip.MustParsePrefix("64:ff9b:1::/48"),  // NAT64 Local-Use Prefix (RFC 8215)
		netip.MustParsePrefix("100::/64"),        // Discard-Only (RFC 6666)
		netip.MustParsePrefix("2001::/32"),       // Teredo Tunneling (RFC 4380)
		netip.MustParsePrefix("2001:db8::/32"),   // Documentation (RFC 3849)
		netip.MustParsePrefix("2002::/16"),       // 6to4 Tunneling (RFC 3056)
		netip.MustParsePrefix("fc00::/7"),        // Unique Local Address (RFC 4193)
		netip.MustParsePrefix("fe80::/10"),       // Link-Local Unicast (RFC 4291)
		netip.MustParsePrefix("fec0::/10"),       // Deprecated Site-Local (RFC 3879)
		netip.MustParsePrefix("ff00::/8"),        // Multicast (RFC 4291)
	}

	vnPhonePattern = regexp.MustCompile(`(?i)(?:^|[^\d])(?:\+?84|0)[\s.\-]*(?:3|5|7|8|9)(?:[\s.\-]*\d){8}(?:$|[^\d])`)
	urlPattern     = regexp.MustCompile(`(?i)(?:https?://[^\s<>"]+|(?:^|[\s(,;:])(?:www\.|zalo\.me/|t\.me/|wa\.me/|m\.me/|fb\.com/|facebook\.com/|bit\.ly/|shopee\.vn/|lazada\.vn/)[^\s<>"]+)`)
)

// LookupIPAddrFunc allows injecting a deterministic DNS resolver in tests.
type LookupIPAddrFunc func(ctx context.Context, host string) ([]net.IPAddr, error)

// ImageValidatorConfig configures SSRF-safe image attachment validation.
type ImageValidatorConfig struct {
	Mode         string // strict | hybrid | metadata (defaults to hybrid)
	MaxBytes     int64  // defaults to 5 MiB
	AllowedHosts []string
	HTTPTimeout  time.Duration
	LookupIPAddr LookupIPAddrFunc
}

// ImageValidationResult contains validated image attributes.
type ImageValidationResult struct {
	ContentType string
	SizeBytes   int64
}

// ImageValidator validates chat image URLs against SSRF, type, and size constraints.
type ImageValidator struct {
	mode             string
	maxBytes         int64
	allowedBareHosts map[string]struct{}
	allowedHostPorts map[string]struct{}
	lookupIPAddr     LookupIPAddrFunc
	client           *http.Client
}

// NewImageValidator constructs an SSRF-protected ImageValidator.
func NewImageValidator(cfg ImageValidatorConfig) *ImageValidator {
	mode := strings.ToLower(strings.TrimSpace(cfg.Mode))
	switch mode {
	case ModeStrict, ModeHybrid, ModeMetadata:
	default:
		mode = ModeHybrid
	}

	maxBytes := cfg.MaxBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxImageBytes
	}

	timeout := cfg.HTTPTimeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}

	allowedBare := make(map[string]struct{}, len(cfg.AllowedHosts))
	allowedHostPorts := make(map[string]struct{}, len(cfg.AllowedHosts))
	for _, h := range cfg.AllowedHosts {
		hostPort, bareHost, ok := parseAllowedHostEntry(h)
		if !ok {
			continue
		}
		if hostPort != "" {
			allowedHostPorts[hostPort] = struct{}{}
		} else {
			allowedBare[bareHost] = struct{}{}
		}
	}

	lookup := cfg.LookupIPAddr
	if lookup == nil {
		lookup = net.DefaultResolver.LookupIPAddr
	}

	v := &ImageValidator{
		mode:             mode,
		maxBytes:         maxBytes,
		allowedBareHosts: allowedBare,
		allowedHostPorts: allowedHostPorts,
		lookupIPAddr:     lookup,
	}

	dialer := &net.Dialer{
		Timeout:   timeout,
		KeepAlive: 15 * time.Second,
	}
	transport := &http.Transport{
		Proxy:                 nil, // Never inherit HTTP_PROXY for SSRF-checked probes.
		DialContext:           v.safeDialContext(dialer),
		MaxIdleConns:          16,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   timeout,
		ResponseHeaderTimeout: timeout,
	}

	v.client = &http.Client{
		Transport: transport,
		Timeout:   timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= maxProbeRedirects {
				return errImageURLBlocked
			}
			if _, err := v.validateURL(req.URL.String()); err != nil {
				return errImageURLBlocked
			}
			return nil
		},
	}

	return v
}

// Validate checks an image URL and optional metadata according to the configured mode.
func (v *ImageValidator) Validate(ctx context.Context, rawURL string, metadata map[string]any) (ImageValidationResult, error) {
	parsedURL, err := v.validateURL(rawURL)
	if err != nil {
		return ImageValidationResult{}, err
	}

	if ext := strings.ToLower(path.Ext(parsedURL.Path)); ext != "" {
		if _, ok := allowedImageExtensions[ext]; !ok {
			return ImageValidationResult{}, fmt.Errorf("%w: disallowed image extension %q", ErrInvalidImage, ext)
		}
	}

	metaCT, hasCT := extractStringMeta(metadata, "content_type")
	metaSize, hasSize, badSize := extractSizeMeta(metadata, "size_bytes")
	if badSize {
		return ImageValidationResult{}, fmt.Errorf("%w: size_bytes must be a positive integer", ErrInvalidImage)
	}
	if hasSize && (metaSize <= 0 || metaSize > v.maxBytes) {
		return ImageValidationResult{}, fmt.Errorf("%w: image size %d exceeds allowed range (1..%d bytes)", ErrInvalidImage, metaSize, v.maxBytes)
	}
	if hasCT {
		normalizedCT, ctErr := validateImageMIME(metaCT)
		if ctErr != nil {
			return ImageValidationResult{}, ctErr
		}
		metaCT = normalizedCT
	}

	switch v.mode {
	case ModeMetadata:
		if !hasCT || !hasSize {
			return ImageValidationResult{}, fmt.Errorf("%w: metadata.content_type and metadata.size_bytes are required", ErrInvalidImage)
		}
		return ImageValidationResult{ContentType: metaCT, SizeBytes: metaSize}, nil

	case ModeHybrid:
		host := strings.ToLower(strings.TrimSpace(parsedURL.Hostname()))
		port := effectiveURLPort(parsedURL)
		if hasCT && hasSize && v.hasAllowedHosts() && v.isHostPortAllowed(host, port) && isAllowedMediaPath(parsedURL) {
			return ImageValidationResult{ContentType: metaCT, SizeBytes: metaSize}, nil
		}
		return v.probeURL(ctx, parsedURL.String())

	default: // ModeStrict
		return v.probeURL(ctx, parsedURL.String())
	}
}

func (v *ImageValidator) validateURL(rawURL string) (*url.URL, error) {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return nil, fmt.Errorf("%w: image url is required", ErrInvalidImage)
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, fmt.Errorf("%w: malformed image url", ErrInvalidImage)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, fmt.Errorf("%w: only http and https urls are allowed", ErrInvalidImage)
	}
	if u.User != nil {
		return nil, fmt.Errorf("%w: url must not contain userinfo", ErrInvalidImage)
	}
	host := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(u.Hostname())), ".")
	if host == "" {
		return nil, fmt.Errorf("%w: url host is required", ErrInvalidImage)
	}
	port := effectiveURLPort(u)
	if port == "" {
		return nil, errImageURLBlocked
	}

	if v.isHostPortAllowed(host, port) {
		if !isAllowedMediaPath(u) {
			return nil, errImageURLBlocked
		}
		return u, nil
	}

	if !isStandardHTTPPort(port) {
		return nil, errImageURLBlocked
	}
	if addr, parseErr := netip.ParseAddr(host); parseErr == nil {
		if IsBlockedIP(addr) {
			return nil, errImageURLBlocked
		}
		return u, nil
	}
	if isBlockedHostname(host) {
		return nil, errImageURLBlocked
	}
	return u, nil
}

func parseAllowedHostEntry(raw string) (hostPort string, bareHost string, ok bool) {
	normalized := strings.ToLower(strings.TrimSpace(raw))
	if normalized == "" {
		return "", "", false
	}
	if h, p, err := net.SplitHostPort(normalized); err == nil {
		h = strings.TrimSuffix(strings.TrimSpace(h), ".")
		p = strings.TrimSpace(p)
		if h == "" || p == "" {
			return "", "", false
		}
		return net.JoinHostPort(h, p), "", true
	}
	bare := strings.TrimSuffix(strings.Trim(normalized, "[]"), ".")
	if bare == "" {
		return "", "", false
	}
	return "", bare, true
}

func effectiveURLPort(u *url.URL) string {
	if u == nil {
		return ""
	}
	if p := strings.TrimSpace(u.Port()); p != "" {
		return p
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		return "443"
	case "http":
		return "80"
	default:
		return ""
	}
}

func isStandardHTTPPort(port string) bool {
	return port == "80" || port == "443"
}

func (v *ImageValidator) hasAllowedHosts() bool {
	return len(v.allowedBareHosts) > 0 || len(v.allowedHostPorts) > 0
}

func (v *ImageValidator) isHostPortAllowed(hostname, port string) bool {
	h := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(hostname)), ".")
	p := strings.TrimSpace(port)
	if h == "" || p == "" {
		return false
	}
	if _, ok := v.allowedHostPorts[net.JoinHostPort(h, p)]; ok {
		return true
	}
	if _, ok := v.allowedBareHosts[h]; ok {
		return isStandardHTTPPort(p)
	}
	return false
}

func isAllowedMediaPath(u *url.URL) bool {
	if u == nil {
		return false
	}
	if !isSafeMediaPathString(u.Path) {
		return false
	}
	if u.RawPath != "" && !isSafeMediaPathString(u.RawPath) {
		return false
	}
	return true
}

func isSafeMediaPathString(p string) bool {
	cur := p
	for i := 0; i < 5; i++ {
		if cur == "" || strings.ContainsAny(cur, "\\\x00") {
			return false
		}
		if !strings.HasPrefix(cur, "/media/") || hasDotDotSegment(cur) {
			return false
		}
		cleaned := path.Clean(cur)
		if !strings.HasPrefix(cleaned, "/media/") || len(cleaned) <= len("/media/") {
			return false
		}
		next, err := url.PathUnescape(cur)
		if err != nil {
			return false
		}
		if next == cur {
			return true
		}
		cur = next
	}
	return false
}

func hasDotDotSegment(p string) bool {
	for _, seg := range strings.Split(p, "/") {
		if seg == ".." {
			return true
		}
	}
	return false
}

func (v *ImageValidator) safeDialContext(dialer *net.Dialer) func(ctx context.Context, network, addr string) (net.Conn, error) {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, errImageURLBlocked
		}
		lowerHost := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
		if lowerHost == "" || port == "" {
			return nil, errImageURLBlocked
		}
		if v.isHostPortAllowed(lowerHost, port) {
			return dialer.DialContext(ctx, network, addr)
		}
		if !isStandardHTTPPort(port) {
			return nil, errImageURLBlocked
		}

		// Literal IP check.
		if ip, parseErr := netip.ParseAddr(lowerHost); parseErr == nil {
			if IsBlockedIP(ip) {
				return nil, errImageURLBlocked
			}
			return dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		}

		if isBlockedHostname(lowerHost) {
			return nil, errImageURLBlocked
		}

		// Resolve DNS and validate EVERY returned IP to defeat DNS rebinding / dual-record SSRF.
		ips, err := v.lookupIPAddr(ctx, lowerHost)
		if err != nil || len(ips) == 0 {
			return nil, errImageURLBlocked
		}

		var safeIP netip.Addr
		for _, ipAddr := range ips {
			if ipAddr.Zone != "" {
				return nil, errImageURLBlocked
			}
			ipSlice := ipAddr.IP
			if ip4 := ipSlice.To4(); ip4 != nil {
				ipSlice = ip4
			}
			parsed, ok := netip.AddrFromSlice(ipSlice)
			if !ok || IsBlockedIP(parsed) {
				return nil, errImageURLBlocked
			}
			if !safeIP.IsValid() {
				safeIP = parsed
			}
		}

		return dialer.DialContext(ctx, network, net.JoinHostPort(safeIP.String(), port))
	}
}

func (v *ImageValidator) probeURL(ctx context.Context, targetURL string) (ImageValidationResult, error) {
	var (
		headSize int64 = -1
		headCT   string
	)

	// Step 1: lightweight HEAD probe to reject oversized files before transferring bytes.
	headReq, err := http.NewRequestWithContext(ctx, http.MethodHead, targetURL, nil)
	if err != nil {
		return ImageValidationResult{}, errImageURLBlocked
	}
	headResp, err := v.client.Do(headReq)
	if err == nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(headResp.Body, 4096))
		_ = headResp.Body.Close()

		if headResp.StatusCode >= 200 && headResp.StatusCode < 300 {
			if headResp.ContentLength > 0 {
				if headResp.ContentLength > v.maxBytes {
					return ImageValidationResult{}, fmt.Errorf("%w: image size %d exceeds maximum %d bytes", ErrInvalidImage, headResp.ContentLength, v.maxBytes)
				}
				headSize = headResp.ContentLength
			}
			if rawCT := strings.TrimSpace(headResp.Header.Get("Content-Type")); rawCT != "" {
				if ct, ctErr := validateImageMIME(rawCT); ctErr == nil {
					headCT = ct
				} else {
					return ImageValidationResult{}, ctErr
				}
			}
		}
	} else if errors.Is(err, ErrInvalidImage) {
		return ImageValidationResult{}, errImageURLBlocked
	}

	// Step 2: 512-byte Range GET to sniff magic bytes and confirm size.
	getReq, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return ImageValidationResult{}, errImageURLBlocked
	}
	getReq.Header.Set("Range", fmt.Sprintf("bytes=0-%d", magicSniffBytes-1))

	getResp, err := v.client.Do(getReq)
	if err != nil {
		return ImageValidationResult{}, errImageURLBlocked
	}
	defer func() { _ = getResp.Body.Close() }()

	if getResp.StatusCode != http.StatusOK && getResp.StatusCode != http.StatusPartialContent {
		return ImageValidationResult{}, errImageURLBlocked
	}

	if rawCT := strings.TrimSpace(getResp.Header.Get("Content-Type")); rawCT != "" {
		if _, ctErr := validateImageMIME(rawCT); ctErr != nil {
			return ImageValidationResult{}, ctErr
		}
	}

	headerBuf := make([]byte, magicSniffBytes)
	n, readErr := io.ReadFull(getResp.Body, headerBuf)
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		return ImageValidationResult{}, errImageURLBlocked
	}
	if n == 0 {
		return ImageValidationResult{}, fmt.Errorf("%w: image response body is empty", ErrInvalidImage)
	}
	sniffedCT, ctErr := validateImageMIME(http.DetectContentType(headerBuf[:n]))
	if ctErr != nil {
		return ImageValidationResult{}, fmt.Errorf("%w: magic byte check failed (%w)", ErrInvalidImage, ctErr)
	}
	if headCT != "" && headCT != sniffedCT {
		// Still an allowed image MIME, prefer sniffed magic bytes.
		headCT = sniffedCT
	} else if headCT == "" {
		headCT = sniffedCT
	}

	size := headSize
	if total, ok := parseContentRangeTotal(getResp.Header.Get("Content-Range")); ok {
		if total > size {
			size = total
		}
	}
	if size <= 0 && getResp.StatusCode == http.StatusOK {
		if getResp.ContentLength > 0 {
			size = getResp.ContentLength
		} else {
			// Server ignored Range and omitted Content-Length: count safely up to MaxBytes+1.
			remaining, countErr := io.Copy(io.Discard, io.LimitReader(getResp.Body, v.maxBytes+1-int64(n)))
			if countErr != nil {
				return ImageValidationResult{}, errImageURLBlocked
			}
			size = int64(n) + remaining
		}
	}
	if size <= 0 {
		if getResp.StatusCode == http.StatusPartialContent {
			return ImageValidationResult{}, fmt.Errorf("%w: partial content response missing valid total image length", ErrInvalidImage)
		}
		size = int64(n)
	}
	if size > v.maxBytes {
		return ImageValidationResult{}, fmt.Errorf("%w: image size %d exceeds maximum %d bytes", ErrInvalidImage, size, v.maxBytes)
	}

	return ImageValidationResult{
		ContentType: headCT,
		SizeBytes:   size,
	}, nil
}

// IsBlockedIP reports whether ip falls into loopback, private, link-local, metadata,
// CGNAT, NAT64, Teredo, 6to4, IPv4-mapped IPv6, multicast, broadcast, or other
// non-public special-purpose address ranges.
func IsBlockedIP(ip netip.Addr) bool {
	if !ip.IsValid() || ip.Zone() != "" {
		return true
	}
	if ip.Is4In6() {
		return true
	}
	if ip.IsLoopback() ||
		ip.IsPrivate() ||
		ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() ||
		ip.IsMulticast() ||
		ip.IsUnspecified() ||
		ip.IsInterfaceLocalMulticast() {
		return true
	}
	for _, prefix := range blockedIPPrefixes {
		if prefix.Contains(ip) {
			return true
		}
	}
	return false
}

func isBlockedHostname(host string) bool {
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

func validateImageMIME(raw string) (string, error) {
	mediaType, _, err := mime.ParseMediaType(strings.TrimSpace(raw))
	if err != nil {
		return "", fmt.Errorf("%w: invalid content_type %q", ErrInvalidImage, raw)
	}
	mediaType = strings.ToLower(strings.TrimSpace(mediaType))
	if _, ok := allowedImageMIMEs[mediaType]; !ok {
		return "", fmt.Errorf("%w: disallowed image content_type %q", ErrInvalidImage, mediaType)
	}
	return mediaType, nil
}

func parseContentRangeTotal(header string) (int64, bool) {
	// Example: "bytes 0-511/10240"
	slash := strings.LastIndexByte(header, '/')
	if slash < 0 || slash == len(header)-1 {
		return 0, false
	}
	raw := strings.TrimSpace(header[slash+1:])
	if raw == "*" {
		return 0, false
	}
	total, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || total <= 0 {
		return 0, false
	}
	return total, true
}

func extractStringMeta(meta map[string]any, key string) (string, bool) {
	if len(meta) == 0 {
		return "", false
	}
	raw, ok := meta[key]
	if !ok || raw == nil {
		return "", false
	}
	s, ok := raw.(string)
	if !ok {
		return "", false
	}
	s = strings.TrimSpace(s)
	return s, s != ""
}

func extractSizeMeta(meta map[string]any, key string) (size int64, present bool, invalid bool) {
	if len(meta) == 0 {
		return 0, false, false
	}
	raw, ok := meta[key]
	if !ok || raw == nil {
		return 0, false, false
	}
	switch v := raw.(type) {
	case int:
		return int64(v), true, v <= 0
	case int32:
		return int64(v), true, v <= 0
	case int64:
		return v, true, v <= 0
	case float64:
		if v <= 0 || v != float64(int64(v)) {
			return 0, true, true
		}
		return int64(v), true, false
	case json.Number:
		n, err := v.Int64()
		if err != nil || n <= 0 {
			return 0, true, true
		}
		return n, true, false
	case string:
		n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		if err != nil || n <= 0 {
			return 0, true, true
		}
		return n, true, false
	default:
		return 0, true, true
	}
}

// DetectExternalContactWarning checks whether text contains a Vietnamese phone number
// or a link pointing outside the platform domain (UC-B14 non-blocking off-platform warning).
func DetectExternalContactWarning(text, siteRootDomain string) bool {
	if strings.TrimSpace(text) == "" {
		return false
	}
	if vnPhonePattern.MatchString(text) {
		return true
	}

	allowedDomains := []string{"nexusmart.vn", "nexusmart.local", "nexusmart.localhost"}
	if root := strings.ToLower(strings.TrimSpace(siteRootDomain)); root != "" {
		allowedDomains = append(allowedDomains, root)
	}

	matches := urlPattern.FindAllString(text, -1)
	for _, m := range matches {
		candidate := strings.TrimSpace(m)
		candidate = strings.TrimLeft(candidate, "(,;:")
		candidate = strings.TrimRight(candidate, ".,);!?")
		if !strings.HasPrefix(strings.ToLower(candidate), "http://") && !strings.HasPrefix(strings.ToLower(candidate), "https://") {
			candidate = "https://" + candidate
		}
		u, err := url.Parse(candidate)
		if err != nil {
			continue
		}
		host := strings.ToLower(strings.TrimSpace(u.Hostname()))
		if host == "" {
			continue
		}
		if !isPlatformHost(host, allowedDomains) {
			return true
		}
	}
	return false
}

func isPlatformHost(host string, allowedDomains []string) bool {
	for _, d := range allowedDomains {
		if host == d || strings.HasSuffix(host, "."+d) {
			return true
		}
	}
	return false
}
