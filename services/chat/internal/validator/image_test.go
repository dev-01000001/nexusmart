package validator

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strconv"
	"testing"
)

func makeTestPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{R: 255, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func TestImageValidatorSSRFAndExtensionBlocking(t *testing.T) {
	ctx := context.Background()
	v := NewImageValidator(ImageValidatorConfig{Mode: ModeMetadata})
	goodMeta := map[string]any{"content_type": "image/png", "size_bytes": 1024}

	blockedURLs := []string{
		"ftp://cdn.example.com/a.png",
		"javascript:alert(1)",
		"https://user:pass@cdn.example.com/a.png",
		"http://127.0.0.1/a.png",
		"http://[::1]/a.png",
		"http://[::ffff:127.0.0.1]/a.png",
		"http://10.0.0.1/a.png",
		"http://172.16.0.5/a.png",
		"http://192.168.1.1/a.png",
		"http://169.254.169.254/latest/meta-data/a.png",
		"http://localhost:8080/a.png",
		"http://metadata.google.internal/a.png",
		"https://cdn.example.com/xss.svg",
		"https://cdn.example.com/page.html",
		"https://cdn.example.com/doc.pdf",
	}
	for _, raw := range blockedURLs {
		if _, err := v.Validate(ctx, raw, goodMeta); !errors.Is(err, ErrInvalidImage) {
			t.Errorf("expected ErrInvalidImage for %q, got %v", raw, err)
		}
	}

	// Valid public URL + valid metadata passes.
	res, err := v.Validate(ctx, "https://cdn.example.com/uploads/item.png", goodMeta)
	if err != nil {
		t.Fatalf("expected valid image, got %v", err)
	}
	if res.ContentType != "image/png" || res.SizeBytes != 1024 {
		t.Fatalf("unexpected validation result: %+v", res)
	}

	// Oversized rejected.
	if _, err := v.Validate(ctx, "https://cdn.example.com/uploads/item.png", map[string]any{
		"content_type": "image/png",
		"size_bytes":   DefaultMaxImageBytes + 1,
	}); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("expected oversized image rejection, got %v", err)
	}

	// Bad MIME rejected.
	if _, err := v.Validate(ctx, "https://cdn.example.com/uploads/item.png", map[string]any{
		"content_type": "image/svg+xml",
		"size_bytes":   100,
	}); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("expected svg mime rejection, got %v", err)
	}
}

func TestImageValidatorDNSRebindingSSRFBlocked(t *testing.T) {
	ctx := context.Background()
	v := NewImageValidator(ImageValidatorConfig{
		Mode: ModeStrict,
		LookupIPAddr: func(_ context.Context, _ string) ([]net.IPAddr, error) {
			return []net.IPAddr{{IP: net.ParseIP("169.254.169.254")}}, nil
		},
	})

	_, err := v.Validate(ctx, "https://evil-rebind.example.com/pic.png", nil)
	if !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("expected DNS-resolved metadata IP to be blocked, got %v", err)
	}

	// Also verify IsBlockedIP directly on IPv4-mapped IPv6 and CGNAT.
	for _, ipStr := range []string{"127.0.0.1", "10.1.2.3", "169.254.169.254", "100.64.0.1", "::1", "::ffff:10.0.0.1", "fe80::1", "0.0.0.0"} {
		if !IsBlockedIP(netip.MustParseAddr(ipStr)) {
			t.Errorf("expected %s to be blocked", ipStr)
		}
	}
	if IsBlockedIP(netip.MustParseAddr("8.8.8.8")) {
		t.Errorf("expected public IP 8.8.8.8 to be allowed")
	}
}

func TestImageValidatorHybridAndStrictProbe(t *testing.T) {
	ctx := context.Background()
	pngBytes := makeTestPNG(t)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/media/ok.png":
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Length", strconv.Itoa(len(pngBytes)))
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(pngBytes)
		case "/media/fake.png":
			// Disguised HTML pretending to be image/png -> magic byte sniff MUST reject!
			w.Header().Set("Content-Type", "image/png")
			if r.Method == http.MethodHead {
				w.Header().Set("Content-Length", "32")
				w.WriteHeader(http.StatusOK)
				return
			}
			_, _ = w.Write([]byte("<html><body>not an image</body></html>"))
		case "/media/huge.png":
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Length", strconv.FormatInt(10*1024*1024, 10))
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	v := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeHybrid,
		MaxBytes:     2 * 1024 * 1024,
		AllowedHosts: []string{u.Host},
	})

	// Missing metadata triggers HTTP probe -> succeeds on real PNG.
	res, err := v.Validate(ctx, srv.URL+"/media/ok.png", nil)
	if err != nil {
		t.Fatalf("expected hybrid probe to pass for real png, got %v", err)
	}
	if res.ContentType != "image/png" || res.SizeBytes != int64(len(pngBytes)) {
		t.Fatalf("unexpected probed result: %+v", res)
	}

	// Disguised HTML rejected by magic byte sniff.
	if _, err := v.Validate(ctx, srv.URL+"/media/fake.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("expected disguised HTML to fail magic sniff, got %v", err)
	}

	// Oversized rejected by HEAD Content-Length.
	if _, err := v.Validate(ctx, srv.URL+"/media/huge.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("expected oversized image to be rejected, got %v", err)
	}

	// Without AllowedHosts, loopback httptest server is blocked by SSRF policy.
	vNoAllow := NewImageValidator(ImageValidatorConfig{Mode: ModeStrict})
	if _, err := vNoAllow.Validate(ctx, srv.URL+"/media/ok.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("expected loopback server without AllowedHosts to be blocked, got %v", err)
	}
}

func TestDetectExternalContactWarning(t *testing.T) {
	cases := []struct {
		text string
		want bool
	}{
		{"Shop oi san pham nay con hang khong?", false},
		{"Xem tai https://bach-dang.nexusmart.localhost/p/123", false},
		{"Link tren https://nexusmart.vn/products/abc", false},
		{"Goi cho minh so 0901234567 nhe", true},
		{"Nhan zalo +84 912.345.678 de giam gia", true},
		{"Vao zalo.me/0901234567 nhe", true},
		{"Inbox t.me/shopbanhang de dat ngoai", true},
		{"Nhan wa.me/84901234567 nhe", true},
		{"Lien he m.me/myshop de giam gia", true},
		{"Link rut gon bit.ly/3abcxyz", true},
		{"Dat tren shopee.vn/myshop re hon", true},
		{"Xem lazada.vn/shop/abc", true},
		{"Mua o https://external-scam.example.com/deal", true},
	}
	for _, tc := range cases {
		if got := DetectExternalContactWarning(tc.text, "nexusmart.localhost"); got != tc.want {
			t.Errorf("DetectExternalContactWarning(%q) = %v, want %v", tc.text, got, tc.want)
		}
	}
}

func TestImageValidatorH17_HybridMetadataBypassAndHTTP206(t *testing.T) {
	ctx := context.Background()
	pngBytes := makeTestPNG(t)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/media/disguised.png":
			w.Header().Set("Content-Type", "image/png")
			if r.Method == http.MethodHead {
				w.Header().Set("Content-Length", "32")
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("<html>not a png</html>"))
		case "/media/partial-unknown-total.png":
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Range", "bytes 0-511/*")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(pngBytes)
		case "/media/partial-missing-range.png":
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(pngBytes)
		case "/media/partial-valid.png":
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Range", "bytes 0-"+strconv.Itoa(len(pngBytes)-1)+"/"+strconv.Itoa(len(pngBytes)))
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(pngBytes)
		case "/media/partial-oversized.png":
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Range", "bytes 0-511/99999999")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(pngBytes)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	forgedMeta := map[string]any{"content_type": "image/png", "size_bytes": 128}

	// 1. Hybrid mode with EMPTY AllowedHosts MUST NOT skip probeURL via forged client metadata!
	vEmptyAllow := NewImageValidator(ImageValidatorConfig{
		Mode: ModeHybrid,
		LookupIPAddr: func(_ context.Context, _ string) ([]net.IPAddr, error) {
			return []net.IPAddr{{IP: net.ParseIP("169.254.169.254")}}, nil
		},
	})
	if _, err := vEmptyAllow.Validate(ctx, "https://untrusted.example.com/evil.png", forgedMeta); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("H-17: hybrid mode with empty AllowedHosts must still probe and reject forged metadata, got %v", err)
	}

	// 2. Hybrid mode with AllowedHosts set MUST still probe hosts NOT in AllowedHosts.
	vDifferentAllow := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeHybrid,
		AllowedHosts: []string{"cdn.nexusmart.vn"},
		LookupIPAddr: func(_ context.Context, _ string) ([]net.IPAddr, error) {
			return []net.IPAddr{{IP: net.ParseIP("10.0.0.5")}}, nil
		},
	})
	if _, err := vDifferentAllow.Validate(ctx, "https://other-host.example.com/a.png", forgedMeta); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("H-17: hybrid mode must probe non-allowlisted host even with client metadata, got %v", err)
	}

	// 3. Hybrid mode trusts metadata ONLY when host explicitly matches non-empty AllowedHosts.
	vAllowed := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeHybrid,
		MaxBytes:     2 * 1024 * 1024,
		AllowedHosts: []string{u.Host},
	})
	if res, err := vAllowed.Validate(ctx, srv.URL+"/media/disguised.png", forgedMeta); err != nil || res.ContentType != "image/png" || res.SizeBytes != 128 {
		t.Fatalf("expected allowlisted host with valid metadata to pass hybrid mode, got res=%+v err=%v", res, err)
	}

	// 4. HTTP 206 Partial Content lacking valid total length in HEAD Content-Length or Content-Range MUST be rejected!
	if _, err := vAllowed.Validate(ctx, srv.URL+"/media/partial-unknown-total.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("H-17: 206 with Content-Range /* must be rejected, got %v", err)
	}
	if _, err := vAllowed.Validate(ctx, srv.URL+"/media/partial-missing-range.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("H-17: 206 without Content-Range or HEAD Content-Length must be rejected, got %v", err)
	}
	if _, err := vAllowed.Validate(ctx, srv.URL+"/media/partial-oversized.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("H-17: 206 with oversized Content-Range total must be rejected, got %v", err)
	}
	// Valid 206 with exact Content-Range total passes.
	res, err := vAllowed.Validate(ctx, srv.URL+"/media/partial-valid.png", nil)
	if err != nil || res.ContentType != "image/png" || res.SizeBytes != int64(len(pngBytes)) {
		t.Fatalf("expected valid 206 with Content-Range total to pass, got res=%+v err=%v", res, err)
	}
}
