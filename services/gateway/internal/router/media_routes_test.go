package router

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/pkg/common/storage"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
	"golang.org/x/image/webp"
)

type memMediaObject struct {
	data        []byte
	contentType string
	etag        string
}

type memMediaStore struct {
	mu        sync.Mutex
	objects   map[string]memMediaObject
	putCount  int
	headCount int
	headErr   error
	putErr    error
	getErr    error
}

func newMemMediaStore() *memMediaStore {
	return &memMediaStore{
		objects: make(map[string]memMediaObject),
	}
}

func (m *memMediaStore) EnsureBucket(context.Context) error { return nil }

func (m *memMediaStore) Put(_ context.Context, key string, body io.Reader, _ int64, contentType string) (storage.ObjectMeta, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.putErr != nil {
		return storage.ObjectMeta{}, m.putErr
	}
	data, err := io.ReadAll(body)
	if err != nil {
		return storage.ObjectMeta{}, err
	}
	sum := sha256.Sum256(data)
	etag := fmt.Sprintf("%q", hex.EncodeToString(sum[:16]))
	m.objects[key] = memMediaObject{
		data:        data,
		contentType: contentType,
		etag:        etag,
	}
	m.putCount++
	return storage.ObjectMeta{
		ContentType:   contentType,
		ContentLength: int64(len(data)),
		ETag:          etag,
	}, nil
}

func (m *memMediaStore) Get(_ context.Context, key string) (*storage.Object, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.getErr != nil {
		return nil, m.getErr
	}
	obj, ok := m.objects[key]
	if !ok {
		return nil, storage.ErrNotFound
	}
	cp := append([]byte(nil), obj.data...)
	return &storage.Object{
		ObjectMeta: storage.ObjectMeta{
			ContentType:   obj.contentType,
			ContentLength: int64(len(cp)),
			ETag:          obj.etag,
		},
		Body: io.NopCloser(bytes.NewReader(cp)),
	}, nil
}

func (m *memMediaStore) Head(_ context.Context, key string) (storage.ObjectMeta, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.headCount++
	if m.headErr != nil {
		return storage.ObjectMeta{}, m.headErr
	}
	obj, ok := m.objects[key]
	if !ok {
		return storage.ObjectMeta{}, storage.ErrNotFound
	}
	return storage.ObjectMeta{
		ContentType:   obj.contentType,
		ContentLength: int64(len(obj.data)),
		ETag:          obj.etag,
	}, nil
}

func makeTestPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	img.Set(0, 0, color.RGBA{R: 12, G: 34, B: 56, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func makeTestJPEG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	img.Set(0, 0, color.RGBA{R: 200, G: 100, B: 50, A: 255})
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("encode jpeg: %v", err)
	}
	return buf.Bytes()
}

// makeMinimalVP8LWebP builds a valid 1x1 lossless WebP image (VP8L bitstream) for DecodeConfig tests.
func makeMinimalVP8LWebP(w, h int) []byte {
	// VP8L header: 0x2f signature + 28 bits (14-bit width-1, 14-bit height-1, alpha=0, version=0).
	bits := uint32(w-1) | (uint32(h-1) << 14)
	vp8l := []byte{
		0x2f,
		byte(bits),
		byte(bits >> 8),
		byte(bits >> 16),
		byte(bits >> 24),
		0x00, // dummy payload byte
	}
	var chunk bytes.Buffer
	chunk.WriteString("VP8L")
	_ = binary.Write(&chunk, binary.LittleEndian, uint32(len(vp8l)))
	chunk.Write(vp8l)
	if len(vp8l)%2 == 1 {
		chunk.WriteByte(0)
	}
	var riff bytes.Buffer
	riff.WriteString("RIFF")
	_ = binary.Write(&riff, binary.LittleEndian, uint32(4+chunk.Len()))
	riff.WriteString("WEBP")
	riff.Write(chunk.Bytes())
	return riff.Bytes()
}

// makeOversizedHeaderPNG creates a tiny valid PNG header claiming w x h dimensions without allocating a huge pixel buffer.
func makeOversizedHeaderPNG(w, h uint32) []byte {
	var ihdr bytes.Buffer
	_ = binary.Write(&ihdr, binary.BigEndian, w)
	_ = binary.Write(&ihdr, binary.BigEndian, h)
	ihdr.Write([]byte{8, 2, 0, 0, 0}) // 8-bit RGB

	var out bytes.Buffer
	out.Write(pngMagicBytes)
	_ = binary.Write(&out, binary.BigEndian, uint32(ihdr.Len()))
	out.WriteString("IHDR")
	out.Write(ihdr.Bytes())
	crc := crc32.ChecksumIEEE(append([]byte("IHDR"), ihdr.Bytes()...))
	_ = binary.Write(&out, binary.BigEndian, crc)
	return out.Bytes()
}

func newMediaTestRouter(t *testing.T, store storage.Store, rl middleware.RateLimiter) (http.Handler, *auth.Manager) {
	t.Helper()
	authMgr, err := authtest.NewManager("media-test-jwt-secret-0123456789", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	r := New(Dependencies{
		ServiceName:         "gateway",
		AuthManager:         authMgr,
		RateLimiter:         rl,
		RateLimitIPPerMin:   300,
		RateLimitUserPerMin: 180,
		MediaStore:          store,
		Logger:              logger.New("gateway-test"),
	})
	return r, authMgr
}

func signMediaToken(t *testing.T, mgr *auth.Manager, userID, role, shopID string) string {
	t.Helper()
	tok, _, _, err := mgr.SignAccessToken(userID, role, shopID)
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}
	return tok
}

func TestSellerMediaUploadSuccessDedupAndServe(t *testing.T) {
	store := newMemMediaStore()
	r, mgr := newMediaTestRouter(t, store, nil)

	const shopA = "11111111-2222-4333-8444-555555555555"
	const shopB = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
	tokenA := signMediaToken(t, mgr, "seller-a", auth.RoleSeller, shopA)
	tokenB := signMediaToken(t, mgr, "seller-b", auth.RoleSeller, shopB)

	cases := []struct {
		name        string
		contentType string
		ext         string
		payload     []byte
		wantW       int
		wantH       int
	}{
		{"jpeg", "image/jpeg", "jpg", makeTestJPEG(t, 12, 8), 12, 8},
		{"png", "image/png", "png", makeTestPNG(t, 16, 10), 16, 10},
		{"webp", "image/webp", "webp", makeMinimalVP8LWebP(20, 14), 20, 14},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(tc.payload))
			req.Header.Set("Authorization", "Bearer "+tokenA)
			req.Header.Set("Content-Type", tc.contentType)
			req.Header.Set("Content-Disposition", `attachment; filename="secret-original-name.png"`)
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)

			if rec.Code != http.StatusCreated {
				t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
			}

			var resp struct {
				Media mediaUploadDTO `json:"media"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode response: %v", err)
			}

			if resp.Media.Width != tc.wantW || resp.Media.Height != tc.wantH {
				t.Fatalf("dims=%dx%d want %dx%d", resp.Media.Width, resp.Media.Height, tc.wantW, tc.wantH)
			}
			if resp.Media.ContentType != tc.contentType || resp.Media.Bytes <= 0 {
				t.Fatalf("meta mismatch: %+v", resp.Media)
			}

			// Public GET serves sanitized bytes + cache/security headers + ETag.
			getReq := httptest.NewRequest(http.MethodGet, resp.Media.URL, nil)
			getRec := httptest.NewRecorder()
			r.ServeHTTP(getRec, getReq)
			if getRec.Code != http.StatusOK {
				t.Fatalf("GET %s status=%d body=%s", resp.Media.URL, getRec.Code, getRec.Body.String())
			}
			served := getRec.Body.Bytes()
			sum := sha256.Sum256(served)
			wantURL := fmt.Sprintf("/media/shops/%s/%s.%s", shopA, hex.EncodeToString(sum[:]), tc.ext)
			if resp.Media.URL != wantURL {
				t.Fatalf("url=%q want %q (sha256 of sanitized bytes)", resp.Media.URL, wantURL)
			}
			if resp.Media.Bytes != int64(len(served)) {
				t.Fatalf("reported bytes=%d want %d", resp.Media.Bytes, len(served))
			}
			servedCfg, cfgErr := decodeAllowedImageConfig(tc.contentType, served)
			if cfgErr != nil || servedCfg.Width != tc.wantW || servedCfg.Height != tc.wantH {
				t.Fatalf("served image invalid: cfg=%+v err=%v", servedCfg, cfgErr)
			}
			if got := getRec.Header().Get("Content-Type"); got != tc.contentType {
				t.Fatalf("Content-Type=%q want %q", got, tc.contentType)
			}
			if got := getRec.Header().Get("Content-Disposition"); got != "inline" {
				t.Fatalf("Content-Disposition=%q want inline", got)
			}
			if got := getRec.Header().Get("Cache-Control"); got != mediaCacheControl {
				t.Fatalf("Cache-Control=%q want %q", got, mediaCacheControl)
			}
			if got := getRec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Fatalf("X-Content-Type-Options=%q want nosniff", got)
			}
			if got := getRec.Header().Get("Content-Security-Policy"); got != "default-src 'none'; frame-ancestors 'none'" {
				t.Fatalf("CSP=%q want %q", got, "default-src 'none'; frame-ancestors 'none'")
			}
			etag := getRec.Header().Get("ETag")
			if etag == "" {
				t.Fatal("expected ETag header")
			}

			// Conditional GET with matching If-None-Match -> 304 Not Modified with security headers.
			inmReq := httptest.NewRequest(http.MethodGet, resp.Media.URL, nil)
			inmReq.Header.Set("If-None-Match", etag)
			inmRec := httptest.NewRecorder()
			r.ServeHTTP(inmRec, inmReq)
			if inmRec.Code != http.StatusNotModified {
				t.Fatalf("If-None-Match status=%d want 304", inmRec.Code)
			}
			if inmRec.Body.Len() != 0 {
				t.Fatalf("304 response must have empty body, got %d bytes", inmRec.Body.Len())
			}
			if got := inmRec.Header().Get("Content-Disposition"); got != "inline" {
				t.Fatalf("304 Content-Disposition=%q want inline", got)
			}
			if got := inmRec.Header().Get("Content-Security-Policy"); got != "default-src 'none'; frame-ancestors 'none'" {
				t.Fatalf("304 CSP=%q want %q", got, "default-src 'none'; frame-ancestors 'none'")
			}
		})
	}

	// Uploading identical PNG again for shopA reuses existing object (no second Put).
	putsBefore := store.putCount
	pngBytes := makeTestPNG(t, 16, 10)
	dupReq := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(pngBytes))
	dupReq.Header.Set("Authorization", "Bearer "+tokenA)
	dupReq.Header.Set("Content-Type", "image/png")
	dupRec := httptest.NewRecorder()
	r.ServeHTTP(dupRec, dupReq)
	if dupRec.Code != http.StatusCreated {
		t.Fatalf("dup upload status=%d", dupRec.Code)
	}
	if store.putCount != putsBefore {
		t.Fatalf("expected dedup to skip Put, putCount=%d -> %d", putsBefore, store.putCount)
	}

	// Seller B uploading identical bytes gets shopB namespace (never shopA).
	bReq := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(pngBytes))
	bReq.Header.Set("Authorization", "Bearer "+tokenB)
	bReq.Header.Set("Content-Type", "image/png")
	bRec := httptest.NewRecorder()
	r.ServeHTTP(bRec, bReq)
	if bRec.Code != http.StatusCreated || !strings.Contains(bRec.Body.String(), "/media/shops/"+shopB+"/") {
		t.Fatalf("shopB upload unexpected: status=%d body=%s", bRec.Code, bRec.Body.String())
	}
}

func TestSellerMediaUploadValidationErrors(t *testing.T) {
	store := newMemMediaStore()
	r, mgr := newMediaTestRouter(t, store, nil)

	const shopID = "11111111-2222-4333-8444-555555555555"
	sellerTok := signMediaToken(t, mgr, "seller-1", auth.RoleSeller, shopID)
	buyerTok := signMediaToken(t, mgr, "buyer-1", auth.RoleBuyer, "")

	// RBAC: unauthenticated -> 401, buyer -> 403.
	unauthReq := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(makeTestPNG(t, 4, 4)))
	unauthReq.Header.Set("Content-Type", "image/png")
	unauthRec := httptest.NewRecorder()
	r.ServeHTTP(unauthRec, unauthReq)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("unauth status=%d want 401", unauthRec.Code)
	}

	buyerReq := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(makeTestPNG(t, 4, 4)))
	buyerReq.Header.Set("Authorization", "Bearer "+buyerTok)
	buyerReq.Header.Set("Content-Type", "image/png")
	buyerRec := httptest.NewRecorder()
	r.ServeHTTP(buyerRec, buyerReq)
	if buyerRec.Code != http.StatusForbidden {
		t.Fatalf("buyer status=%d want 403", buyerRec.Code)
	}

	// 413: Content-Length > 5 MiB.
	oversized := make([]byte, mediaMaxUploadBytes+1)
	copy(oversized, []byte{0xFF, 0xD8, 0xFF})
	req413 := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(oversized))
	req413.Header.Set("Authorization", "Bearer "+sellerTok)
	req413.Header.Set("Content-Type", "image/jpeg")
	rec413 := httptest.NewRecorder()
	r.ServeHTTP(rec413, req413)
	if rec413.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized Content-Length status=%d want 413 body=%s", rec413.Code, rec413.Body.String())
	}

	// 413: chunked transfer (Content-Length == -1) exceeding 5 MiB.
	req413Chunked := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", io.NopCloser(bytes.NewReader(oversized)))
	req413Chunked.ContentLength = -1
	req413Chunked.Header.Set("Authorization", "Bearer "+sellerTok)
	req413Chunked.Header.Set("Content-Type", "image/jpeg")
	rec413Chunked := httptest.NewRecorder()
	r.ServeHTTP(rec413Chunked, req413Chunked)
	if rec413Chunked.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized chunked status=%d want 413 body=%s", rec413Chunked.Code, rec413Chunked.Body.String())
	}

	// 415: disallowed types & spoofed content (including SVG disguised as JPEG).
	cases415 := []struct {
		name        string
		contentType string
		body        []byte
	}{
		{"svg_content_type", "image/svg+xml", []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)},
		{"html_content_type", "text/html", []byte(`<html><script>alert(1)</script></html>`)},
		{"gif_content_type", "image/gif", []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")},
		{"svg_disguised_as_jpeg", "image/jpeg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)},
		{"html_disguised_as_png", "image/png", []byte(`<!DOCTYPE html><body>xss</body>`)},
		{"gif_disguised_as_webp", "image/webp", []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")},
		{"png_sent_as_jpeg", "image/jpeg", makeTestPNG(t, 4, 4)},
		{"jpeg_sent_as_png", "image/png", makeTestJPEG(t, 4, 4)},
	}
	for _, tc := range cases415 {
		t.Run("415_"+tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(tc.body))
			req.Header.Set("Authorization", "Bearer "+sellerTok)
			req.Header.Set("Content-Type", tc.contentType)
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != http.StatusUnsupportedMediaType {
				t.Fatalf("%s status=%d want 415 body=%s", tc.name, rec.Code, rec.Body.String())
			}
		})
	}

	// 400: empty, corrupted images, fake JPEG magic + SVG payload, dimensions > 6000x6000.
	cases400 := []struct {
		name        string
		contentType string
		body        []byte
	}{
		{"empty_body", "image/png", nil},
		{"corrupted_jpeg_with_svg_tail", "image/jpeg", append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, []byte("<svg onload=alert(1)>")...)},
		{"corrupted_png", "image/png", append(append([]byte(nil), pngMagicBytes...), []byte("not-an-ihdr-chunk")...)},
		{"corrupted_webp", "image/webp", []byte("RIFF\x10\x00\x00\x00WEBPbadchunk1234")},
		{"dimensions_over_6000_width", "image/png", makeOversizedHeaderPNG(6001, 100)},
		{"dimensions_over_6000_height", "image/png", makeOversizedHeaderPNG(100, 6001)},
	}
	for _, tc := range cases400 {
		t.Run("400_"+tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(tc.body))
			req.Header.Set("Authorization", "Bearer "+sellerTok)
			req.Header.Set("Content-Type", tc.contentType)
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("%s status=%d want 400 body=%s", tc.name, rec.Code, rec.Body.String())
			}
		})
	}

	if store.putCount != 0 {
		t.Fatalf("expected 0 objects stored after invalid uploads, got %d", store.putCount)
	}
}

func TestGetMediaInvalidKeysAndMissingReturn404(t *testing.T) {
	store := newMemMediaStore()
	r, _ := newMediaTestRouter(t, store, nil)

	const validShop = "11111111-2222-4333-8444-555555555555"
	validHash := strings.Repeat("a", 64)

	badPaths := []string{
		"/media/shops/" + validShop + "/" + validHash + ".jpg", // valid pattern, missing in S3 -> 404
		"/media/shops/" + validShop + "/" + validHash + ".svg",
		"/media/shops/" + validShop + "/" + validHash + ".gif",
		"/media/shops/" + validShop + "/" + validHash + ".html",
		"/media/shops/" + validShop + "/" + strings.Repeat("A", 64) + ".jpg",
		"/media/shops/" + validShop + "/short.jpg",
		"/media/shops/not-a-valid-uuid-at-all-000000000000/" + validHash + ".jpg",
		"/media/shops/" + validShop + "/" + validHash + ".jpg/extra",
		"/media/other/" + validShop + "/" + validHash + ".jpg",
		"/media/shops/../secret.jpg",
		"/media/shops/%2e%2e/" + validHash + ".jpg",
		"/media/",
	}

	for _, p := range badPaths {
		req := httptest.NewRequest(http.MethodGet, p, nil)
		req.Header.Set("If-None-Match", `"anything"`)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s status=%d want 404 body=%s", p, rec.Code, rec.Body.String())
		}
	}
}

type denyUserRateLimiter struct{}

func (denyUserRateLimiter) Allow(_ context.Context, key string, limit int, _ time.Duration) (middleware.RateLimitResult, error) {
	if strings.HasPrefix(key, "rl:user:") {
		return middleware.RateLimitResult{Allowed: false, Remaining: 0, RetryAfter: time.Minute}, nil
	}
	return middleware.RateLimitResult{Allowed: true, Remaining: limit - 1}, nil
}

func TestSellerMediaUploadEnforcesUserRateLimit(t *testing.T) {
	store := newMemMediaStore()
	r, mgr := newMediaTestRouter(t, store, denyUserRateLimiter{})

	tok := signMediaToken(t, mgr, "seller-rl", auth.RoleSeller, "11111111-2222-4333-8444-555555555555")
	req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(makeTestPNG(t, 4, 4)))
	req.Header.Set("Authorization", "Bearer "+tok)
	req.Header.Set("Content-Type", "image/png")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("rate-limited upload status=%d want 429 body=%s", rec.Code, rec.Body.String())
	}
}

type hangingMediaStore struct {
	hangHead bool
	hangPut  bool
	hangGet  bool
}

func (s *hangingMediaStore) EnsureBucket(context.Context) error { return nil }

func (s *hangingMediaStore) Head(ctx context.Context, _ string) (storage.ObjectMeta, error) {
	if s.hangHead {
		<-ctx.Done()
		return storage.ObjectMeta{}, ctx.Err()
	}
	return storage.ObjectMeta{}, storage.ErrNotFound
}

func (s *hangingMediaStore) Put(ctx context.Context, _ string, _ io.Reader, _ int64, _ string) (storage.ObjectMeta, error) {
	if s.hangPut {
		<-ctx.Done()
		return storage.ObjectMeta{}, ctx.Err()
	}
	return storage.ObjectMeta{}, nil
}

func (s *hangingMediaStore) Get(ctx context.Context, _ string) (*storage.Object, error) {
	if s.hangGet {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	return nil, storage.ErrNotFound
}

func TestMediaHandlersReturn503JSONBeforeDeadlineWhenStorageHangs(t *testing.T) {
	const opTimeout = 80 * time.Millisecond
	const maxAllowedElapsed = 2 * time.Second
	const shopID = "11111111-2222-4333-8444-555555555555"
	validMediaPath := "/media/shops/" + shopID + "/" + strings.Repeat("b", 64) + ".png"

	authMgr, err := authtest.NewManager("media-timeout-jwt-secret-0123456789", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	sellerTok := signMediaToken(t, authMgr, "seller-hang", auth.RoleSeller, shopID)
	pngBytes := makeTestPNG(t, 4, 4)

	buildRouter := func(st storage.Store) http.Handler {
		return New(Dependencies{
			ServiceName:         "gateway",
			AuthManager:         authMgr,
			MediaStore:          st,
			MediaStorageTimeout: opTimeout,
			Logger:              logger.New("gateway-test", logger.WithWriter(io.Discard)),
		})
	}

	assert503JSON := func(t *testing.T, label string, elapsed time.Duration, rec *httptest.ResponseRecorder) {
		t.Helper()
		if elapsed >= maxAllowedElapsed {
			t.Fatalf("%s took too long (%v >= %v)", label, elapsed, maxAllowedElapsed)
		}
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("%s status=%d want 503 body=%s", label, rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
			t.Fatalf("%s Content-Type=%q want application/json", label, ct)
		}
		if !strings.Contains(rec.Body.String(), `"code":"UNAVAILABLE"`) {
			t.Fatalf("%s expected UNAVAILABLE JSON error, got %s", label, rec.Body.String())
		}
	}

	t.Run("upload_head_hangs", func(t *testing.T) {
		r := buildRouter(&hangingMediaStore{hangHead: true})
		req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(pngBytes))
		req.Header.Set("Authorization", "Bearer "+sellerTok)
		req.Header.Set("Content-Type", "image/png")
		rec := httptest.NewRecorder()
		start := time.Now()
		r.ServeHTTP(rec, req)
		assert503JSON(t, "upload Head hang", time.Since(start), rec)
	})

	t.Run("upload_put_hangs", func(t *testing.T) {
		r := buildRouter(&hangingMediaStore{hangPut: true})
		req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(pngBytes))
		req.Header.Set("Authorization", "Bearer "+sellerTok)
		req.Header.Set("Content-Type", "image/png")
		rec := httptest.NewRecorder()
		start := time.Now()
		r.ServeHTTP(rec, req)
		assert503JSON(t, "upload Put hang", time.Since(start), rec)
	})

	t.Run("get_if_none_match_head_hangs", func(t *testing.T) {
		r := buildRouter(&hangingMediaStore{hangHead: true})
		req := httptest.NewRequest(http.MethodGet, validMediaPath, nil)
		req.Header.Set("If-None-Match", `"etag-1"`)
		rec := httptest.NewRecorder()
		start := time.Now()
		r.ServeHTTP(rec, req)
		assert503JSON(t, "GET If-None-Match Head hang", time.Since(start), rec)
	})

	t.Run("get_body_hangs", func(t *testing.T) {
		r := buildRouter(&hangingMediaStore{hangGet: true})
		req := httptest.NewRequest(http.MethodGet, validMediaPath, nil)
		rec := httptest.NewRecorder()
		start := time.Now()
		r.ServeHTTP(rec, req)
		assert503JSON(t, "GET hang", time.Since(start), rec)
	})
}

func makeJPEGWithEXIFGPSAndPolyglot(t *testing.T, w, h int, secretGPS string) []byte {
	t.Helper()
	base := makeTestJPEG(t, w, h)
	if len(base) < 2 || base[0] != 0xFF || base[1] != 0xD8 {
		t.Fatalf("unexpected jpeg SOI")
	}

	// Build APP1 EXIF segment carrying TIFF header + GPS coordinate marker/string.
	exifPayload := append([]byte("Exif\x00\x00II\x2a\x00\x08\x00\x00\x00"), []byte(secretGPS)...)
	var exifSeg bytes.Buffer
	exifSeg.Write([]byte{0xFF, 0xE1})
	_ = binary.Write(&exifSeg, binary.BigEndian, uint16(len(exifPayload)+2))
	exifSeg.Write(exifPayload)

	// Build APP1 XMP segment.
	xmpPayload := []byte("http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta>XMP-GPS-SECRET</x:xmpmeta>")
	var xmpSeg bytes.Buffer
	xmpSeg.Write([]byte{0xFF, 0xE1})
	_ = binary.Write(&xmpSeg, binary.BigEndian, uint16(len(xmpPayload)+2))
	xmpSeg.Write(xmpPayload)

	var out bytes.Buffer
	out.Write(base[:2]) // SOI
	out.Write(exifSeg.Bytes())
	out.Write(xmpSeg.Bytes())
	out.Write(base[2:])
	out.WriteString("<script>alert('polyglot')</script>")
	return out.Bytes()
}

func makePNGChunk(chunkType string, data []byte) []byte {
	var buf bytes.Buffer
	_ = binary.Write(&buf, binary.BigEndian, uint32(len(data)))
	buf.WriteString(chunkType)
	buf.Write(data)
	crc := crc32.ChecksumIEEE(append([]byte(chunkType), data...))
	_ = binary.Write(&buf, binary.BigEndian, crc)
	return buf.Bytes()
}

func makePNGWithEXIFGPSAndPolyglot(t *testing.T, w, h int, secretGPS string) []byte {
	t.Helper()
	base := makeTestPNG(t, w, h)
	// PNG header (8) + IHDR chunk (4 len + 4 type + 13 data + 4 crc = 25) = 33 bytes.
	const afterIHDR = 33
	if len(base) <= afterIHDR {
		t.Fatalf("unexpected short png")
	}

	exifChunk := makePNGChunk("eXIf", append([]byte("II\x2a\x00\x08\x00\x00\x00"), []byte(secretGPS)...))
	textChunk := makePNGChunk("tEXt", []byte("GPSCoordinates\x00"+secretGPS))
	itxtChunk := makePNGChunk("iTXt", []byte("XML:com.adobe.xmp\x00\x00\x00\x00\x00<x:xmpmeta>XMP-PNG-SECRET</x:xmpmeta>"))

	var out bytes.Buffer
	out.Write(base[:afterIHDR])
	out.Write(exifChunk)
	out.Write(textChunk)
	out.Write(itxtChunk)
	out.Write(base[afterIHDR:])
	out.WriteString("<html>polyglot-tail</html>")
	return out.Bytes()
}

func makeWebPWithEXIFGPSXMPAndICCP(w, h int, secretGPS string) []byte {
	// VP8X chunk: 10 bytes (flags + 3 reserved + 24-bit width-1 + 24-bit height-1).
	vp8x := make([]byte, 10)
	vp8x[0] = webpVP8XEXIFBit | webpVP8XXMPBit | webpVP8XICCBit | (1 << 4) // include alpha bit to verify preservation
	wMinus1 := uint32(w - 1)
	hMinus1 := uint32(h - 1)
	vp8x[4], vp8x[5], vp8x[6] = byte(wMinus1), byte(wMinus1>>8), byte(wMinus1>>16)
	vp8x[7], vp8x[8], vp8x[9] = byte(hMinus1), byte(hMinus1>>8), byte(hMinus1>>16)

	// Minimal VP8L payload matching w x h.
	bits := uint32(w-1) | (uint32(h-1) << 14)
	vp8l := []byte{0x2f, byte(bits), byte(bits >> 8), byte(bits >> 16), byte(bits >> 24), 0x00}

	// Ensure EXIF payload has odd length to exercise RIFF 1-byte padding handling.
	exifBytes := append([]byte("Exif\x00\x00"), []byte(secretGPS)...)
	if len(exifBytes)%2 == 0 {
		exifBytes = append(exifBytes, '!')
	}

	var chunks bytes.Buffer
	writeRIFFChunk(&chunks, "VP8X", vp8x)
	writeRIFFChunk(&chunks, "ICCP", []byte("FAKE-ICC-PROFILE"))
	writeRIFFChunk(&chunks, "VP8L", vp8l)
	writeRIFFChunk(&chunks, "EXIF", exifBytes)
	writeRIFFChunk(&chunks, "XMP ", []byte("<x:xmpmeta>XMP-WEBP-SECRET</x:xmpmeta>"))
	writeRIFFChunk(&chunks, "JUNK", []byte("POLYGLOT-CHUNK"))

	var out bytes.Buffer
	out.WriteString("RIFF")
	_ = binary.Write(&out, binary.LittleEndian, uint32(4+chunks.Len()))
	out.WriteString("WEBP")
	out.Write(chunks.Bytes())
	out.WriteString("TRAILING-WEBP-POLYGLOT")
	return out.Bytes()
}

func TestSellerMediaUploadStripsMetadataEXIFGPSAndPolyglot(t *testing.T) {
	store := newMemMediaStore()
	r, mgr := newMediaTestRouter(t, store, nil)

	const shopID = "11111111-2222-4333-8444-555555555555"
	const secretGPS = "GPS-10.7769N-106.7009E"
	tok := signMediaToken(t, mgr, "seller-meta", auth.RoleSeller, shopID)

	upload := func(contentType string, body []byte) mediaUploadDTO {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", contentType)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("upload %s status=%d body=%s", contentType, rec.Code, rec.Body.String())
		}
		var resp struct {
			Media mediaUploadDTO `json:"media"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		return resp.Media
	}

	t.Run("jpeg_strips_exif_gps_xmp_and_polyglot_before_hash", func(t *testing.T) {
		dirty := makeJPEGWithEXIFGPSAndPolyglot(t, 16, 12, secretGPS)
		if !bytes.Contains(dirty, []byte(secretGPS)) {
			t.Fatal("test fixture must contain GPS marker before upload")
		}
		dto := upload("image/jpeg", dirty)
		key := strings.TrimPrefix(dto.URL, "/media/")
		stored := store.objects[key].data

		for _, forbidden := range []string{"Exif", secretGPS, "XMP-GPS-SECRET", "<script>"} {
			if bytes.Contains(stored, []byte(forbidden)) {
				t.Fatalf("stored JPEG still contains %q", forbidden)
			}
		}
		sum := sha256.Sum256(stored)
		wantURL := fmt.Sprintf("/media/shops/%s/%s.jpg", shopID, hex.EncodeToString(sum[:]))
		if dto.URL != wantURL {
			t.Fatalf("URL=%q want %q (hash must be computed after stripping)", dto.URL, wantURL)
		}
		img, err := jpeg.Decode(bytes.NewReader(stored))
		if err != nil {
			t.Fatalf("re-encoded JPEG failed to decode: %v", err)
		}
		if img.Bounds().Dx() != 16 || img.Bounds().Dy() != 12 {
			t.Fatalf("dims=%dx%d want 16x12", img.Bounds().Dx(), img.Bounds().Dy())
		}

		// Uploading the same JPEG with different GPS metadata deduplicates to the exact same hash/object.
		putsBefore := store.putCount
		dto2 := upload("image/jpeg", makeJPEGWithEXIFGPSAndPolyglot(t, 16, 12, "GPS-21.0285N-105.8542E"))
		if dto2.URL != dto.URL {
			t.Fatalf("expected identical hash after metadata stripping: %q vs %q", dto2.URL, dto.URL)
		}
		if store.putCount != putsBefore {
			t.Fatalf("expected dedup hit after EXIF strip, putCount=%d -> %d", putsBefore, store.putCount)
		}
	})

	t.Run("png_strips_exif_text_xmp_and_polyglot_before_hash", func(t *testing.T) {
		dirty := makePNGWithEXIFGPSAndPolyglot(t, 18, 14, secretGPS)
		if !bytes.Contains(dirty, []byte(secretGPS)) {
			t.Fatal("test fixture must contain GPS marker before upload")
		}
		dto := upload("image/png", dirty)
		key := strings.TrimPrefix(dto.URL, "/media/")
		stored := store.objects[key].data

		for _, forbidden := range []string{"eXIf", "tEXt", "iTXt", secretGPS, "XMP-PNG-SECRET", "polyglot-tail"} {
			if bytes.Contains(stored, []byte(forbidden)) {
				t.Fatalf("stored PNG still contains %q", forbidden)
			}
		}
		img, err := png.Decode(bytes.NewReader(stored))
		if err != nil {
			t.Fatalf("re-encoded PNG failed to decode: %v", err)
		}
		if img.Bounds().Dx() != 18 || img.Bounds().Dy() != 14 {
			t.Fatalf("dims=%dx%d want 18x14", img.Bounds().Dx(), img.Bounds().Dy())
		}
	})

	t.Run("webp_strips_exif_xmp_iccp_unknown_and_updates_riff_and_vp8x", func(t *testing.T) {
		dirty := makeWebPWithEXIFGPSXMPAndICCP(24, 16, secretGPS)
		if !bytes.Contains(dirty, []byte(secretGPS)) {
			t.Fatal("test fixture must contain GPS marker before upload")
		}
		dto := upload("image/webp", dirty)
		key := strings.TrimPrefix(dto.URL, "/media/")
		stored := store.objects[key].data

		for _, forbidden := range []string{"EXIF", "XMP ", "ICCP", "JUNK", secretGPS, "FAKE-ICC-PROFILE", "XMP-WEBP-SECRET", "POLYGLOT-CHUNK", "TRAILING-WEBP-POLYGLOT"} {
			if bytes.Contains(stored, []byte(forbidden)) {
				t.Fatalf("stored WebP still contains %q", forbidden)
			}
		}
		if len(stored) < 30 || string(stored[0:4]) != "RIFF" || string(stored[8:12]) != "WEBP" {
			t.Fatalf("invalid RIFF/WEBP header in sanitized output")
		}
		gotRiffSize := binary.LittleEndian.Uint32(stored[4:8])
		if gotRiffSize != uint32(len(stored)-8) {
			t.Fatalf("RIFF size=%d want %d", gotRiffSize, len(stored)-8)
		}
		if string(stored[12:16]) != "VP8X" || binary.LittleEndian.Uint32(stored[16:20]) != 10 {
			t.Fatalf("expected valid 10-byte VP8X chunk first")
		}
		vp8xFlags := stored[20]
		if vp8xFlags&(webpVP8XEXIFBit|webpVP8XXMPBit|webpVP8XICCBit) != 0 {
			t.Fatalf("VP8X metadata bits were not cleared: 0x%02x", vp8xFlags)
		}
		if vp8xFlags&(1<<4) == 0 {
			t.Fatalf("VP8X alpha bit should be preserved: 0x%02x", vp8xFlags)
		}
		cfg, err := webp.DecodeConfig(bytes.NewReader(stored))
		if err != nil || cfg.Width != 24 || cfg.Height != 16 {
			t.Fatalf("sanitized WebP DecodeConfig failed: cfg=%+v err=%v", cfg, err)
		}
	})
}

func TestSellerMediaUploadRejectsDecompressionBomb(t *testing.T) {
	store := newMemMediaStore()
	r, mgr := newMediaTestRouter(t, store, nil)

	const shopID = "11111111-2222-4333-8444-555555555555"
	tok := signMediaToken(t, mgr, "seller-bomb", auth.RoleSeller, shopID)

	for _, tc := range []struct {
		name string
		w, h uint32
	}{
		{"7000x7000_49mp", 7000, 7000},
		{"8000x5001_40mp_plus", 8000, 5001},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(makeOversizedHeaderPNG(tc.w, tc.h)))
			req.Header.Set("Authorization", "Bearer "+tok)
			req.Header.Set("Content-Type", "image/png")
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "40 million") {
				t.Fatalf("bomb %s: want 400 mentioning 40 million, got %d body=%s", tc.name, rec.Code, rec.Body.String())
			}
		})
	}

	if msg := validateImageDimensions(math.MaxInt32, math.MaxInt32); msg == "" {
		t.Fatal("expected overflow-safe rejection for MaxInt32 x MaxInt32")
	}
	if store.putCount != 0 {
		t.Fatalf("expected 0 objects stored for bomb uploads, got %d", store.putCount)
	}
}

type blockingPutMediaStore struct {
	started chan struct{}
	release chan struct{}
}

func (b *blockingPutMediaStore) EnsureBucket(context.Context) error { return nil }
func (b *blockingPutMediaStore) Head(context.Context, string) (storage.ObjectMeta, error) {
	return storage.ObjectMeta{}, storage.ErrNotFound
}
func (b *blockingPutMediaStore) Put(ctx context.Context, _ string, _ io.Reader, size int64, contentType string) (storage.ObjectMeta, error) {
	b.started <- struct{}{}
	select {
	case <-b.release:
		return storage.ObjectMeta{ContentType: contentType, ContentLength: size}, nil
	case <-ctx.Done():
		return storage.ObjectMeta{}, ctx.Err()
	}
}
func (b *blockingPutMediaStore) Get(context.Context, string) (*storage.Object, error) {
	return nil, storage.ErrNotFound
}

func TestSellerMediaUploadConcurrencyLimitAndDirectMaxBytesReader(t *testing.T) {
	const shopID = "11111111-2222-4333-8444-555555555555"

	t.Run("concurrency_semaphore_returns_429_with_retry_after", func(t *testing.T) {
		prevSem := mediaUploadSem
		mediaUploadSem = make(chan struct{}, 2)
		t.Cleanup(func() {
			mediaUploadSem = prevSem
		})

		blockingStore := &blockingPutMediaStore{
			started: make(chan struct{}, 2),
			release: make(chan struct{}),
		}
		var releaseOnce sync.Once
		unblock := func() { releaseOnce.Do(func() { close(blockingStore.release) }) }

		r, mgr := newMediaTestRouter(t, blockingStore, nil)
		tok := signMediaToken(t, mgr, "seller-conc", auth.RoleSeller, shopID)
		pngData := makeTestPNG(t, 8, 8)

		var wg sync.WaitGroup
		t.Cleanup(func() {
			unblock()
			wg.Wait()
		})
		codes := make([]int, 2)
		for i := 0; i < 2; i++ {
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(pngData))
				req.Header.Set("Authorization", "Bearer "+tok)
				req.Header.Set("Content-Type", "image/png")
				rec := httptest.NewRecorder()
				r.ServeHTTP(rec, req)
				codes[idx] = rec.Code
			}(i)
		}

		// Wait until both semaphore slots are held in-flight.
		for i := 0; i < 2; i++ {
			select {
			case <-blockingStore.started:
			case <-time.After(2 * time.Second):
				t.Fatal("timed out waiting for in-flight uploads")
			}
		}

		// 3rd concurrent upload must be rejected immediately with 429 + Retry-After.
		req3 := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(pngData))
		req3.Header.Set("Authorization", "Bearer "+tok)
		req3.Header.Set("Content-Type", "image/png")
		rec3 := httptest.NewRecorder()
		r.ServeHTTP(rec3, req3)
		if rec3.Code != http.StatusTooManyRequests {
			t.Fatalf("3rd concurrent upload status=%d want 429 body=%s", rec3.Code, rec3.Body.String())
		}
		if ra := rec3.Header().Get("Retry-After"); ra == "" {
			t.Fatal("expected Retry-After header on 429 concurrency limit")
		}

		unblock()
		wg.Wait()
		for i, c := range codes {
			if c != http.StatusCreated {
				t.Fatalf("in-flight upload %d status=%d want 201", i, c)
			}
		}

		// Slot released: next upload succeeds.
		req4 := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(pngData))
		req4.Header.Set("Authorization", "Bearer "+tok)
		req4.Header.Set("Content-Type", "image/png")
		rec4 := httptest.NewRecorder()
		r.ServeHTTP(rec4, req4)
		if rec4.Code != http.StatusCreated {
			t.Fatalf("post-release upload status=%d want 201 body=%s", rec4.Code, rec4.Body.String())
		}
	})

	t.Run("direct_handler_enforces_max_bytes_reader_without_router_middleware", func(t *testing.T) {
		store := newMemMediaStore()
		h := &handler{
			mediaStore: store,
			log:        logger.New("gateway-test", logger.WithWriter(io.Discard)),
		}
		oversized := make([]byte, mediaMaxUploadBytes+1)
		copy(oversized, pngMagicBytes)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", io.NopCloser(bytes.NewReader(oversized)))
		req.ContentLength = -1
		req.Header.Set("Content-Type", "image/png")
		req = req.WithContext(auth.WithClaims(req.Context(), &auth.Claims{
			Role:   auth.RoleSeller,
			ShopID: shopID,
		}))
		rec := httptest.NewRecorder()
		h.handleSellerUploadMedia(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("direct handler chunked >5MiB status=%d want 413 body=%s", rec.Code, rec.Body.String())
		}
	})
}

func TestGetMediaIfNoneMatchLengthLimit(t *testing.T) {
	store := newMemMediaStore()
	r, mgr := newMediaTestRouter(t, store, nil)

	const shopID = "11111111-2222-4333-8444-555555555555"
	tok := signMediaToken(t, mgr, "seller-inm", auth.RoleSeller, shopID)
	upReq := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(makeTestPNG(t, 8, 8)))
	upReq.Header.Set("Authorization", "Bearer "+tok)
	upReq.Header.Set("Content-Type", "image/png")
	upRec := httptest.NewRecorder()
	r.ServeHTTP(upRec, upReq)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("upload failed: %d %s", upRec.Code, upRec.Body.String())
	}
	var upResp struct {
		Media mediaUploadDTO `json:"media"`
	}
	if err := json.Unmarshal(upRec.Body.Bytes(), &upResp); err != nil {
		t.Fatalf("decode upload: %v", err)
	}

	// Fetch once to learn ETag.
	getRec := httptest.NewRecorder()
	r.ServeHTTP(getRec, httptest.NewRequest(http.MethodGet, upResp.Media.URL, nil))
	etag := getRec.Header().Get("ETag")
	if etag == "" {
		t.Fatal("expected ETag")
	}

	// Oversized If-None-Match (257 chars, even containing matching ETag) must skip Head and serve 200.
	store.mu.Lock()
	store.headCount = 0
	store.mu.Unlock()
	pad257 := strings.Repeat("x", mediaMaxIfNoneMatchLen+1-len(etag)-2)
	overReq := httptest.NewRequest(http.MethodGet, upResp.Media.URL, nil)
	overReq.Header.Set("If-None-Match", `"`+pad257+`",`+etag)
	if len(overReq.Header.Get("If-None-Match")) <= mediaMaxIfNoneMatchLen {
		t.Fatalf("test header must exceed %d chars, got %d", mediaMaxIfNoneMatchLen, len(overReq.Header.Get("If-None-Match")))
	}
	overRec := httptest.NewRecorder()
	r.ServeHTTP(overRec, overReq)
	if overRec.Code != http.StatusOK {
		t.Fatalf("oversized If-None-Match status=%d want 200", overRec.Code)
	}
	if store.headCount != 0 {
		t.Fatalf("oversized If-None-Match must not trigger Head, headCount=%d", store.headCount)
	}

	// Control characters in If-None-Match must also skip Head.
	ctrlReq := httptest.NewRequest(http.MethodGet, upResp.Media.URL, nil)
	ctrlReq.Header.Set("If-None-Match", etag+"\r\nX-Injected: 1")
	ctrlRec := httptest.NewRecorder()
	r.ServeHTTP(ctrlRec, ctrlReq)
	if ctrlRec.Code != http.StatusOK || store.headCount != 0 {
		t.Fatalf("control-char If-None-Match: status=%d headCount=%d want 200/0", ctrlRec.Code, store.headCount)
	}

	// Exact 256-char If-None-Match containing matching ETag still triggers Head -> 304.
	pad256 := strings.Repeat("y", mediaMaxIfNoneMatchLen-len(etag)-3)
	exactHeader := `"` + pad256 + `",` + etag
	if len(exactHeader) != mediaMaxIfNoneMatchLen {
		t.Fatalf("expected exact %d-char header, got %d", mediaMaxIfNoneMatchLen, len(exactHeader))
	}
	okReq := httptest.NewRequest(http.MethodGet, upResp.Media.URL, nil)
	okReq.Header.Set("If-None-Match", exactHeader)
	okRec := httptest.NewRecorder()
	r.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusNotModified {
		t.Fatalf("256-char If-None-Match status=%d want 304", okRec.Code)
	}
	if store.headCount != 1 {
		t.Fatalf("expected 1 Head call for valid 256-char If-None-Match, got %d", store.headCount)
	}
}

func makeAPP1EXIFOrientation(bo binary.ByteOrder, orient uint16) []byte {
	var tiff bytes.Buffer
	if bo == binary.BigEndian {
		tiff.WriteString("MM")
	} else {
		tiff.WriteString("II")
	}
	_ = binary.Write(&tiff, bo, uint16(0x002A))
	_ = binary.Write(&tiff, bo, uint32(8)) // IFD0 immediately after 8-byte header
	_ = binary.Write(&tiff, bo, uint16(1)) // 1 IFD entry
	// Tag 0x0112 (Orientation), type 3 (SHORT), count 1, value left-justified in 4-byte field.
	_ = binary.Write(&tiff, bo, uint16(0x0112))
	_ = binary.Write(&tiff, bo, uint16(3))
	_ = binary.Write(&tiff, bo, uint32(1))
	_ = binary.Write(&tiff, bo, orient)
	_ = binary.Write(&tiff, bo, uint16(0))
	_ = binary.Write(&tiff, bo, uint32(0)) // next IFD offset = 0

	payload := append([]byte("Exif\x00\x00"), tiff.Bytes()...)
	var seg bytes.Buffer
	seg.Write([]byte{0xFF, 0xE1})
	_ = binary.Write(&seg, binary.BigEndian, uint16(len(payload)+2))
	seg.Write(payload)
	return seg.Bytes()
}

func makeTwoToneJPEG(t *testing.T, w, h int, left, right color.RGBA, prefixSegments ...[]byte) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if x < w/2 {
				img.SetRGBA(x, y, left)
			} else {
				img.SetRGBA(x, y, right)
			}
		}
	}
	var raw bytes.Buffer
	if err := jpeg.Encode(&raw, img, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatalf("encode jpeg: %v", err)
	}
	base := raw.Bytes()
	var out bytes.Buffer
	out.Write(base[:2]) // SOI
	for _, seg := range prefixSegments {
		out.Write(seg)
	}
	out.Write(base[2:])
	return out.Bytes()
}

func TestApplyEXIFOrientationAll8Transforms(t *testing.T) {
	red := color.RGBA{R: 255, G: 0, B: 0, A: 255}
	green := color.RGBA{R: 0, G: 255, B: 0, A: 255}
	blue := color.RGBA{R: 0, G: 0, B: 255, A: 255}
	yellow := color.RGBA{R: 255, G: 255, B: 0, A: 255}

	// 2x1: [red, blue]
	src2x1 := image.NewRGBA(image.Rect(0, 0, 2, 1))
	src2x1.SetRGBA(0, 0, red)
	src2x1.SetRGBA(1, 0, blue)

	// Orientation 6 (90 CW): 1x2 with red on top, blue on bottom.
	r6 := applyEXIFOrientation(src2x1, 6)
	if r6.Bounds().Dx() != 1 || r6.Bounds().Dy() != 2 {
		t.Fatalf("orient 6 dims=%dx%d want 1x2", r6.Bounds().Dx(), r6.Bounds().Dy())
	}
	if r6.At(0, 0) != red || r6.At(0, 1) != blue {
		t.Fatalf("orient 6 pixels=(%v,%v) want (red,blue)", r6.At(0, 0), r6.At(0, 1))
	}

	// Orientation 8 (90 CCW): 1x2 with blue on top, red on bottom.
	r8 := applyEXIFOrientation(src2x1, 8)
	if r8.Bounds().Dx() != 1 || r8.Bounds().Dy() != 2 {
		t.Fatalf("orient 8 dims=%dx%d want 1x2", r8.Bounds().Dx(), r8.Bounds().Dy())
	}
	if r8.At(0, 0) != blue || r8.At(0, 1) != red {
		t.Fatalf("orient 8 pixels=(%v,%v) want (blue,red)", r8.At(0, 0), r8.At(0, 1))
	}

	// 2x2: [[red, green], [blue, yellow]] covers every non-trivial flip/transpose/rotation uniquely.
	src2x2 := image.NewRGBA(image.Rect(0, 0, 2, 2))
	src2x2.SetRGBA(0, 0, red)
	src2x2.SetRGBA(1, 0, green)
	src2x2.SetRGBA(0, 1, blue)
	src2x2.SetRGBA(1, 1, yellow)

	cases := []struct {
		orient             int
		tl, tr, bl, brWant color.RGBA
	}{
		{1, red, green, blue, yellow},
		{2, green, red, yellow, blue}, // flip horizontal
		{3, yellow, blue, green, red}, // rotate 180
		{4, blue, yellow, red, green}, // flip vertical
		{5, red, blue, green, yellow}, // transpose
		{6, blue, red, yellow, green}, // rotate 90 CW
		{7, yellow, green, blue, red}, // transverse
		{8, green, yellow, red, blue}, // rotate 90 CCW
	}
	for _, tc := range cases {
		out := applyEXIFOrientation(src2x2, tc.orient)
		if out.At(0, 0) != tc.tl || out.At(1, 0) != tc.tr || out.At(0, 1) != tc.bl || out.At(1, 1) != tc.brWant {
			t.Fatalf("orient %d got [[%v,%v],[%v,%v]] want [[%v,%v],[%v,%v]]",
				tc.orient, out.At(0, 0), out.At(1, 0), out.At(0, 1), out.At(1, 1),
				tc.tl, tc.tr, tc.bl, tc.brWant)
		}
	}
}

func TestSellerMediaUploadJPEGEXIFOrientation(t *testing.T) {
	store := newMemMediaStore()
	r, mgr := newMediaTestRouter(t, store, nil)

	const shopID = "11111111-2222-4333-8444-555555555555"
	tok := signMediaToken(t, mgr, "seller-orient", auth.RoleSeller, shopID)
	red := color.RGBA{R: 255, G: 0, B: 0, A: 255}
	blue := color.RGBA{R: 0, G: 0, B: 255, A: 255}

	uploadAndDecode := func(t *testing.T, payload []byte) (mediaUploadDTO, image.Image, []byte) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/seller/media", bytes.NewReader(payload))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", "image/jpeg")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("upload status=%d want 201 body=%s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Media mediaUploadDTO `json:"media"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		key := strings.TrimPrefix(resp.Media.URL, "/media/")
		stored := store.objects[key].data
		if bytes.Contains(stored, []byte("Exif")) {
			t.Fatal("stored JPEG must have EXIF stripped")
		}
		img, err := jpeg.Decode(bytes.NewReader(stored))
		if err != nil {
			t.Fatalf("decode stored JPEG: %v", err)
		}
		return resp.Media, img, stored
	}

	pixelRGB := func(img image.Image, x, y int) (uint8, uint8, uint8) {
		rv, gv, bv, _ := img.At(x, y).RGBA()
		return uint8(rv >> 8), uint8(gv >> 8), uint8(bv >> 8)
	}

	// 1. 2x1 JPEG (left red, right blue) across Orientations 6 (II & MM), 3, 8:
	// Note: Go stdlib jpeg.Encode outputs 4:2:0 so a 2x1/1x2 image shares one chroma sample,
	// while luma/R distinctly distinguishes the brighter red pixel (Y~76) from blue (Y~29).
	t.Run("2x1_orient6_little_endian", func(t *testing.T) {
		raw := makeTwoToneJPEG(t, 2, 1, red, blue, makeAPP1EXIFOrientation(binary.LittleEndian, 6))
		dto, img, _ := uploadAndDecode(t, raw)
		if dto.Width != 1 || dto.Height != 2 || img.Bounds().Dx() != 1 || img.Bounds().Dy() != 2 {
			t.Fatalf("orient 6 dims: dto=%dx%d img=%dx%d want 1x2", dto.Width, dto.Height, img.Bounds().Dx(), img.Bounds().Dy())
		}
		rTop, _, _ := pixelRGB(img, 0, 0)
		rBot, _, _ := pixelRGB(img, 0, 1)
		if rTop <= rBot {
			t.Fatalf("orient 6 1x2 expected top pixel (red) brighter than bottom (blue): topR=%d botR=%d", rTop, rBot)
		}
	})

	t.Run("2x1_orient6_big_endian_after_xmp", func(t *testing.T) {
		xmpPayload := []byte("http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta/>")
		var xmpSeg bytes.Buffer
		xmpSeg.Write([]byte{0xFF, 0xE1})
		_ = binary.Write(&xmpSeg, binary.BigEndian, uint16(len(xmpPayload)+2))
		xmpSeg.Write(xmpPayload)

		raw := makeTwoToneJPEG(t, 2, 1, red, blue, xmpSeg.Bytes(), makeAPP1EXIFOrientation(binary.BigEndian, 6))
		dto, img, _ := uploadAndDecode(t, raw)
		if dto.Width != 1 || dto.Height != 2 || img.Bounds().Dx() != 1 || img.Bounds().Dy() != 2 {
			t.Fatalf("orient 6 MM dims: dto=%dx%d img=%dx%d want 1x2", dto.Width, dto.Height, img.Bounds().Dx(), img.Bounds().Dy())
		}
		rTop, _, _ := pixelRGB(img, 0, 0)
		rBot, _, _ := pixelRGB(img, 0, 1)
		if rTop <= rBot {
			t.Fatalf("orient 6 MM expected top pixel brighter than bottom: topR=%d botR=%d", rTop, rBot)
		}
	})

	t.Run("2x1_orient8", func(t *testing.T) {
		raw := makeTwoToneJPEG(t, 2, 1, red, blue, makeAPP1EXIFOrientation(binary.LittleEndian, 8))
		dto, img, _ := uploadAndDecode(t, raw)
		if dto.Width != 1 || dto.Height != 2 || img.Bounds().Dx() != 1 || img.Bounds().Dy() != 2 {
			t.Fatalf("orient 8 dims: dto=%dx%d img=%dx%d want 1x2", dto.Width, dto.Height, img.Bounds().Dx(), img.Bounds().Dy())
		}
		rTop, _, _ := pixelRGB(img, 0, 0)
		rBot, _, _ := pixelRGB(img, 0, 1)
		if rBot <= rTop {
			t.Fatalf("orient 8 1x2 expected bottom pixel (red) brighter than top (blue): topR=%d botR=%d", rTop, rBot)
		}
	})

	t.Run("2x1_orient3", func(t *testing.T) {
		raw := makeTwoToneJPEG(t, 2, 1, red, blue, makeAPP1EXIFOrientation(binary.LittleEndian, 3))
		dto, img, _ := uploadAndDecode(t, raw)
		if dto.Width != 2 || dto.Height != 1 || img.Bounds().Dx() != 2 || img.Bounds().Dy() != 1 {
			t.Fatalf("orient 3 dims: dto=%dx%d img=%dx%d want 2x1", dto.Width, dto.Height, img.Bounds().Dx(), img.Bounds().Dy())
		}
		rLeft, _, _ := pixelRGB(img, 0, 0)
		rRight, _, _ := pixelRGB(img, 1, 0)
		if rRight <= rLeft {
			t.Fatalf("orient 3 2x1 expected right pixel (red) brighter than left (blue): leftR=%d rightR=%d", rLeft, rRight)
		}
	})

	// 2. 32x16 JPEG (full 16x16 MCUs per half) verifies exact red vs blue chroma survival after rotation.
	t.Run("32x16_full_mcu_orient6_orient8_orient3", func(t *testing.T) {
		dto6, img6, _ := uploadAndDecode(t, makeTwoToneJPEG(t, 32, 16, red, blue, makeAPP1EXIFOrientation(binary.BigEndian, 6)))
		if dto6.Width != 16 || dto6.Height != 32 {
			t.Fatalf("orient 6 32x16 dims=%dx%d want 16x32", dto6.Width, dto6.Height)
		}
		rT, _, bT := pixelRGB(img6, 4, 4)
		rB, _, bB := pixelRGB(img6, 4, 28)
		if rT < 200 || bT > 50 || bB < 200 || rB > 50 {
			t.Fatalf("orient 6 colors: top=(%d,%d) bot=(%d,%d) want top=red bot=blue", rT, bT, rB, bB)
		}

		dto8, img8, _ := uploadAndDecode(t, makeTwoToneJPEG(t, 32, 16, red, blue, makeAPP1EXIFOrientation(binary.LittleEndian, 8)))
		if dto8.Width != 16 || dto8.Height != 32 {
			t.Fatalf("orient 8 32x16 dims=%dx%d want 16x32", dto8.Width, dto8.Height)
		}
		rT, _, bT = pixelRGB(img8, 4, 4)
		rB, _, bB = pixelRGB(img8, 4, 28)
		if bT < 200 || rT > 50 || rB < 200 || bB > 50 {
			t.Fatalf("orient 8 colors: top=(%d,%d) bot=(%d,%d) want top=blue bot=red", rT, bT, rB, bB)
		}

		dto3, img3, _ := uploadAndDecode(t, makeTwoToneJPEG(t, 32, 16, red, blue, makeAPP1EXIFOrientation(binary.LittleEndian, 3)))
		if dto3.Width != 32 || dto3.Height != 16 {
			t.Fatalf("orient 3 32x16 dims=%dx%d want 32x16", dto3.Width, dto3.Height)
		}
		rL, _, bL := pixelRGB(img3, 4, 4)
		rR, _, bR := pixelRGB(img3, 28, 4)
		if bL < 200 || rL > 50 || rR < 200 || bR > 50 {
			t.Fatalf("orient 3 colors: left=(%d,%d) right=(%d,%d) want left=blue right=red", rL, bL, rR, bR)
		}
	})

	// 3. Garbage / malformed / out-of-range EXIF must still succeed (201), keep original orientation, and strip EXIF.
	t.Run("garbage_exif_still_201_no_rotation", func(t *testing.T) {
		garbagePayloads := [][]byte{
			[]byte("Exif\x00\x00not-a-tiff-header-garbage"),
			[]byte("Exif\x00\x00II\x2a\x00\xff\xff\xff\xff"),                                                         // out-of-bounds IFD offset
			[]byte("Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00\x09\x00\x00"), // invalid orient 9
		}
		for i, payload := range garbagePayloads {
			var seg bytes.Buffer
			seg.Write([]byte{0xFF, 0xE1})
			_ = binary.Write(&seg, binary.BigEndian, uint16(len(payload)+2))
			seg.Write(payload)

			raw := makeTwoToneJPEG(t, 32, 16, red, blue, seg.Bytes())
			dto, img, _ := uploadAndDecode(t, raw)
			if dto.Width != 32 || dto.Height != 16 {
				t.Fatalf("garbage[%d] dims=%dx%d want 32x16 (no rotation)", i, dto.Width, dto.Height)
			}
			rL, _, bL := pixelRGB(img, 4, 4)
			rR, _, bR := pixelRGB(img, 28, 4)
			if rL < 200 || bL > 50 || bR < 200 || rR > 50 {
				t.Fatalf("garbage[%d] unexpectedly rotated: left=(%d,%d) right=(%d,%d)", i, rL, bL, rR, bR)
			}
		}
	})
}
