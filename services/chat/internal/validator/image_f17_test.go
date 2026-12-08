package validator

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"sync/atomic"
	"testing"
)

func TestImageValidatorF17_AllowedHostsRestrictedToMediaPath(t *testing.T) {
	ctx := context.Background()
	pngBytes := makeTestPNG(t)

	const validMediaPath = "/media/shops/11111111-1111-4111-8111-111111111111/0123456789abcdef0123456789abcdef.png"

	var blockedPathHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case validMediaPath:
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Length", strconv.Itoa(len(pngBytes)))
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(pngBytes)
		case "/media/shops/redirect.png":
			http.Redirect(w, r, "/metrics", http.StatusFound)
		default:
			blockedPathHits.Add(1)
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Length", strconv.Itoa(len(pngBytes)))
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(pngBytes)
		}
	}))
	defer srv.Close()

	srvURL, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatalf("parse httptest url: %v", err)
	}

	validMeta := map[string]any{"content_type": "image/png", "size_bytes": 100}

	vHybrid := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeHybrid,
		MaxBytes:     2 * 1024 * 1024,
		AllowedHosts: []string{"gateway:8080", "nexusmart.localhost", srvURL.Host},
	})
	vStrict := NewImageValidator(ImageValidatorConfig{
		Mode:         ModeStrict,
		MaxBytes:     2 * 1024 * 1024,
		AllowedHosts: []string{"gateway:8080", "nexusmart.localhost", srvURL.Host},
	})

	// 1. Valid /media/shops/<uuid>/<hex>.png accepted in hybrid (metadata), hybrid (probe), and strict (probe).
	if res, err := vHybrid.Validate(ctx, "http://gateway:8080"+validMediaPath, validMeta); err != nil || res.ContentType != "image/png" || res.SizeBytes != 100 {
		t.Fatalf("expected gateway /media/shops/... with metadata to pass, got res=%+v err=%v", res, err)
	}
	if res, err := vHybrid.Validate(ctx, "http://nexusmart.localhost"+validMediaPath, validMeta); err != nil || res.ContentType != "image/png" || res.SizeBytes != 100 {
		t.Fatalf("expected nexusmart.localhost /media/shops/... with metadata to pass, got res=%+v err=%v", res, err)
	}
	if res, err := vHybrid.Validate(ctx, srv.URL+validMediaPath, nil); err != nil || res.ContentType != "image/png" || res.SizeBytes != int64(len(pngBytes)) {
		t.Fatalf("expected hybrid probe on allowlisted host /media/shops/... to pass, got res=%+v err=%v", res, err)
	}
	if res, err := vStrict.Validate(ctx, srv.URL+validMediaPath, nil); err != nil || res.ContentType != "image/png" || res.SizeBytes != int64(len(pngBytes)) {
		t.Fatalf("expected strict probe on allowlisted host /media/shops/... to pass, got res=%+v err=%v", res, err)
	}

	// 2. Non-/media/ paths and traversal/encoded traversal paths MUST be rejected in BOTH hybrid (metadata) and probe modes.
	rejectedURLs := []string{
		"http://gateway:8080/metrics",
		"http://nexusmart.localhost/api/x",
		"http://nexusmart.localhost/api/v1/admin/shops.png",
		"http://gateway:8080/media/../metrics",
		"http://gateway:8080/media/shops/../../metrics",
		"http://gateway:8080/media/shops/../shops/a.png",
		"http://gateway:8080/media/%2e%2e/metrics",
		"http://gateway:8080/media/%2e%2e%2fmetrics",
		"http://gateway:8080/media/%252e%252e/metrics",
		"http://gateway:8080/media/%252e%252e%252fmetrics",
		"http://gateway:8080/media/%5c..%5cmetrics",
		"http://gateway:8080/media/",
		"http://gateway:8080/media",
		"http://gateway:8080/media-evil/a.png",
		"http://gateway:8080//media/shops/a.png",
		"http://gateway:8080/%2fmedia/shops/a.png",
		srv.URL + "/metrics",
		srv.URL + "/api/x",
		srv.URL + "/media/../metrics",
		srv.URL + "/media/%2e%2e/metrics",
		srv.URL + "/media/%252e%252e/metrics",
		srv.URL + "/media/shops/..%2f..%2fmetrics",
		srv.URL + "/media/shops/a.png/../../metrics",
	}

	for _, raw := range rejectedURLs {
		if _, err := vHybrid.Validate(ctx, raw, validMeta); !errors.Is(err, ErrInvalidImage) {
			t.Errorf("F-17 hybrid(metadata): expected ErrInvalidImage for %q, got %v", raw, err)
		}
		if _, err := vHybrid.Validate(ctx, raw, nil); !errors.Is(err, ErrInvalidImage) {
			t.Errorf("F-17 hybrid(probe): expected ErrInvalidImage for %q, got %v", raw, err)
		}
		if _, err := vStrict.Validate(ctx, raw, nil); !errors.Is(err, ErrInvalidImage) {
			t.Errorf("F-17 strict(probe): expected ErrInvalidImage for %q, got %v", raw, err)
		}
	}

	// 3. Redirect from valid /media/ path to non-/media/ path on allowlisted host MUST be blocked before hitting /metrics.
	if _, err := vStrict.Validate(ctx, srv.URL+"/media/shops/redirect.png", nil); !errors.Is(err, ErrInvalidImage) {
		t.Errorf("F-17 redirect to /metrics: expected ErrInvalidImage, got %v", err)
	}

	if hits := blockedPathHits.Load(); hits != 0 {
		t.Fatalf("F-17: expected 0 HTTP requests to non-/media/ paths on allowlisted host, got %d", hits)
	}
}
