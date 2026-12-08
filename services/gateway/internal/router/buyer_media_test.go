package router

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
)

func makeTestPNGBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: 40, G: 130, B: 220, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode test png: %v", err)
	}
	return buf.Bytes()
}

func TestBuyerMedia_UploadServeRateLimitsAndErrors(t *testing.T) {
	authMgr, err := authtest.NewManager("buyer-media-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	buyerID := uuid.NewString()
	buyerTok, _, _, err := authMgr.SignAccessToken(buyerID, "buyer", "")
	if err != nil {
		t.Fatalf("SignAccessToken(buyer): %v", err)
	}
	badIDTok, _, _, err := authMgr.SignAccessToken("not-a-uuid", "buyer", "")
	if err != nil {
		t.Fatalf("SignAccessToken(badID): %v", err)
	}

	mediaStore := newMemMediaStore()
	rl := &controllableKYCRateLimiter{}

	h := New(Dependencies{
		ServiceName: "gateway-buyer-media-test",
		AuthManager: authMgr,
		MediaStore:  mediaStore,
		RateLimiter: rl,
		Logger:      logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	doUpload := func(tok, contentType string, body []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/me/media", bytes.NewReader(body))
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	pngBytes := makeTestPNGBytes(t, 4, 3)

	t.Run("unauthenticated returns 401", func(t *testing.T) {
		rec := doUpload("", "image/png", pngBytes)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated upload: want 401, got %d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("non-UUID user id returns 403", func(t *testing.T) {
		rec := doUpload(badIDTok, "image/png", pngBytes)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("non-UUID user upload: want 403, got %d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("valid PNG upload stores under users/<uid>/ and GET /media/users/... serves 200", func(t *testing.T) {
		rec := doUpload(buyerTok, "image/png", pngBytes)
		if rec.Code != http.StatusCreated {
			t.Fatalf("valid buyer upload: want 201, got %d body=%s", rec.Code, rec.Body.String())
		}
		var out struct {
			Media mediaUploadDTO `json:"media"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode upload response: %v", err)
		}
		wantPrefix := "/media/users/" + buyerID + "/"
		if !strings.HasPrefix(out.Media.URL, wantPrefix) || !strings.HasSuffix(out.Media.URL, ".png") {
			t.Fatalf("unexpected media URL %q, want prefix %q and .png", out.Media.URL, wantPrefix)
		}
		if out.Media.Width != 4 || out.Media.Height != 3 || out.Media.Bytes <= 0 || out.Media.ContentType != "image/png" {
			t.Fatalf("unexpected media DTO: %+v", out.Media)
		}
		key := strings.TrimPrefix(out.Media.URL, "/media/")
		stored, ok := mediaStore.objects[key]
		if !ok {
			t.Fatalf("expected object stored at key %q", key)
		}
		sum := sha256.Sum256(stored.data)
		wantURL := fmt.Sprintf("/media/users/%s/%s.png", buyerID, hex.EncodeToString(sum[:]))
		if out.Media.URL != wantURL {
			t.Fatalf("URL = %q, want content-addressed %q", out.Media.URL, wantURL)
		}

		// Public GET /media/users/<uid>/<sha256>.png serves 200 with strict cache/security headers.
		getReq := httptest.NewRequest(http.MethodGet, out.Media.URL, nil)
		getRec := httptest.NewRecorder()
		h.ServeHTTP(getRec, getReq)
		if getRec.Code != http.StatusOK {
			t.Fatalf("GET %s: want 200, got %d body=%s", out.Media.URL, getRec.Code, getRec.Body.String())
		}
		if getRec.Header().Get("Content-Type") != "image/png" ||
			getRec.Header().Get("Cache-Control") != mediaCacheControl ||
			getRec.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("unexpected GET media headers: %v", getRec.Header())
		}
		if !bytes.Equal(getRec.Body.Bytes(), stored.data) {
			t.Fatalf("served bytes mismatch stored object")
		}
	})

	t.Run("SVG rejected with 415", func(t *testing.T) {
		rec := doUpload(buyerTok, "image/svg+xml", []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`))
		if rec.Code != http.StatusUnsupportedMediaType {
			t.Fatalf("SVG upload: want 415, got %d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("GET malformed /media/users/ keys returns 404", func(t *testing.T) {
		validHash := strings.Repeat("a", 64)
		badPaths := []string{
			"/media/users/" + buyerID + "/" + validHash + ".svg",
			"/media/users/" + buyerID + "/" + validHash + ".gif",
			"/media/users/" + buyerID + "/" + strings.Repeat("A", 64) + ".png",
			"/media/users/" + buyerID + "/short.png",
			"/media/users/not-a-valid-uuid-at-all-000000000000/" + validHash + ".png",
			"/media/users/../" + validHash + ".png",
			"/media/users/%2e%2e/" + validHash + ".png",
			"/media/users/" + buyerID + "/" + validHash + ".png/extra",
		}
		for _, p := range badPaths {
			req := httptest.NewRequest(http.MethodGet, p, nil)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != http.StatusNotFound {
				t.Errorf("GET %q: want 404, got %d", p, rec.Code)
			}
		}
	})

	t.Run("Redis rate limiter error fails closed with 503", func(t *testing.T) {
		rl.mu.Lock()
		rl.errFor = map[string]error{"rl:user_media:": errors.New("redis down")}
		rl.mu.Unlock()
		defer func() {
			rl.mu.Lock()
			rl.errFor = nil
			rl.mu.Unlock()
		}()

		rec := doUpload(buyerTok, "image/png", pngBytes)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("Redis error on per-minute limiter: want 503, got %d body=%s", rec.Code, rec.Body.String())
		}

		// Also fail closed when only 24h key hits Redis error.
		rl.mu.Lock()
		rl.errFor = map[string]error{"rl:user_media_24h:": errors.New("redis down 24h")}
		rl.mu.Unlock()
		rec24 := doUpload(buyerTok, "image/png", pngBytes)
		if rec24.Code != http.StatusServiceUnavailable {
			t.Fatalf("Redis error on 24h limiter: want 503, got %d body=%s", rec24.Code, rec24.Body.String())
		}
	})

	t.Run("exceeding 10/min and 30/24h quotas returns 429 RATE_LIMITED with Retry-After", func(t *testing.T) {
		quotaUID := uuid.NewString()
		quotaTok, _, _, sErr := authMgr.SignAccessToken(quotaUID, "buyer", "")
		if sErr != nil {
			t.Fatalf("SignAccessToken: %v", sErr)
		}

		// 10 uploads succeed within 1 minute; 11th returns 429 + Retry-After.
		for i := 1; i <= 10; i++ {
			rec := doUpload(quotaTok, "image/png", pngBytes)
			if rec.Code != http.StatusCreated {
				t.Fatalf("upload %d/10: want 201, got %d body=%s", i, rec.Code, rec.Body.String())
			}
		}
		rec11 := doUpload(quotaTok, "image/png", pngBytes)
		if rec11.Code != http.StatusTooManyRequests || !strings.Contains(rec11.Body.String(), "RATE_LIMITED") || rec11.Header().Get("Retry-After") == "" {
			t.Fatalf("11th upload in 1 min: want 429 RATE_LIMITED + Retry-After, got %d hdr=%q body=%s", rec11.Code, rec11.Header().Get("Retry-After"), rec11.Body.String())
		}

		// Reset per-minute buckets across 2 more batches (total 30/24h); 31st hits 24h daily cap.
		for batch := 0; batch < 2; batch++ {
			rl.resetPrefix("rl:user_media:" + quotaUID)
			for i := 1; i <= 10; i++ {
				rec := doUpload(quotaTok, "image/png", pngBytes)
				if rec.Code != http.StatusCreated {
					t.Fatalf("batch %d upload %d: want 201, got %d body=%s", batch+2, i, rec.Code, rec.Body.String())
				}
			}
		}
		rl.resetPrefix("rl:user_media:" + quotaUID)
		rec31 := doUpload(quotaTok, "image/png", pngBytes)
		if rec31.Code != http.StatusTooManyRequests || !strings.Contains(rec31.Body.String(), "RATE_LIMITED") || rec31.Header().Get("Retry-After") == "" {
			t.Fatalf("31st upload in 24h: want 429 RATE_LIMITED + Retry-After, got %d hdr=%q body=%s", rec31.Code, rec31.Header().Get("Retry-After"), rec31.Body.String())
		}
	})
}

func TestValidateReviewImageURL_BuyerMediaPatterns(t *testing.T) {
	uid := uuid.NewString()
	h64 := strings.Repeat("a", 64)

	cases := []struct {
		name   string
		raw    string
		wantOK bool
	}{
		{"buyer media jpg", "/media/users/" + uid + "/" + h64 + ".jpg", true},
		{"buyer media png", "/media/users/" + uid + "/" + h64 + ".png", true},
		{"buyer media webp", "/media/users/" + uid + "/" + h64 + ".webp", true},
		{"legacy products path", "/products/shirt.jpg", true},
		{"legacy https url", "https://cdn.example.com/review/img.png", true},
		{"buyer media svg rejected", "/media/users/" + uid + "/" + h64 + ".svg", false},
		{"buyer media uppercase hex rejected", "/media/users/" + uid + "/" + strings.Repeat("A", 64) + ".jpg", false},
		{"buyer media traversal rejected", "/media/users/" + uid + "/../" + h64 + ".jpg", false},
		{"buyer media query rejected", "/media/users/" + uid + "/" + h64 + ".jpg?x=1", false},
		{"buyer media bad uuid rejected", "/media/users/not-a-uuid-00000000000000000000000000/" + h64 + ".jpg", false},
		{"shop media rejected for review", "/media/shops/" + uid + "/" + h64 + ".jpg", false},
		{"http scheme rejected", "http://cdn.example.com/review.jpg", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, ok := validateReviewImageURL(tc.raw)
			if ok != tc.wantOK {
				t.Fatalf("validateReviewImageURL(%q) = %v, want %v", tc.raw, ok, tc.wantOK)
			}
		})
	}
}
