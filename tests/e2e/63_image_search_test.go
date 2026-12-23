package e2e

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/jpeg"
	"net/http"
	"slices"
	"strings"
	"testing"
)

type searchImageResponse struct {
	Status       string   `json:"status"`
	Queries      []string `json:"queries"`
	CategorySlug string   `json:"category_slug"`
}

func smallJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewGray(image.Rect(0, 0, 64, 64))
	for i := range img.Pix {
		img.Pix[i] = uint8(i)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatalf("encode jpeg: %v", err)
	}
	return buf.Bytes()
}

// The stack runs the mock LLM, which answers with the first category that it gets.
func TestE2E_SearchImage(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)
	cat, seller, _ := env.ensureBaseMarketplace(t)

	photo := smallJPEG(t)
	category := map[string]string{"slug": cat.Slug, "name": cat.Name}
	describe := func(t *testing.T, img []byte, categories []map[string]string, override map[string]any, want int) *RawResponse {
		t.Helper()
		body := map[string]any{
			"shop_id":      seller.ShopID,
			"image_base64": base64.StdEncoding.EncodeToString(img),
			"categories":   categories,
		}
		for k, v := range override {
			body[k] = v
		}
		return env.mustDoJSON(t, http.MethodPost, "/api/v1/assistant/search-image", "", nil, body, want)
	}
	decode := func(t *testing.T, resp *RawResponse) searchImageResponse {
		t.Helper()
		var out searchImageResponse
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode: %v (body=%s)", err, string(resp.Body))
		}
		if out.Queries == nil {
			t.Fatalf("queries must be an array, never null: %s", string(resp.Body))
		}
		return out
	}

	t.Run("GuestGetsPhrases", func(t *testing.T) {
		out := decode(t, describe(t, photo, []map[string]string{category}, nil, http.StatusOK))
		if out.Status != "ok" || len(out.Queries) < 1 || len(out.Queries) > 3 || slices.Contains(out.Queries, "") {
			t.Fatalf("want status ok with 1 to 3 phrases, got %+v", out)
		}
		if out.CategorySlug != cat.Slug {
			t.Fatalf("category_slug = %q, want %q", out.CategorySlug, cat.Slug)
		}
	})

	t.Run("NoPhrasesWhenUnclear", func(t *testing.T) {
		out := decode(t, describe(t, photo, nil, nil, http.StatusOK))
		if out.Status != "unclear" || len(out.Queries) != 0 || out.CategorySlug != "" {
			t.Fatalf("want an empty unclear answer, got %+v", out)
		}
	})

	t.Run("BadInput", func(t *testing.T) {
		tooMany := make([]map[string]string, 61)
		for i := range tooMany {
			tooMany[i] = map[string]string{"slug": fmt.Sprintf("c-%d", i), "name": fmt.Sprintf("Loại %d", i)}
		}
		oversized := append(slices.Clone(photo), make([]byte, 1<<20)...)
		for _, tc := range []struct {
			name       string
			img        []byte
			categories []map[string]string
			override   map[string]any
			status     int
			code       string
		}{
			{"no shop_id", photo, nil, map[string]any{"shop_id": ""}, http.StatusBadRequest, "INVALID_ARGUMENT"},
			{"broken base64", photo, nil, map[string]any{"image_base64": "@@@"}, http.StatusBadRequest, "INVALID_ARGUMENT"},
			{"empty image", nil, nil, nil, http.StatusBadRequest, "INVALID_ARGUMENT"},
			{"61 categories", photo, tooMany, nil, http.StatusBadRequest, "INVALID_ARGUMENT"},
			{"over 1 MiB", oversized, nil, nil, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE"},
			{"GIF", []byte("GIF89a" + strings.Repeat("\x00", 32)), nil, nil, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE"},
		} {
			resp := describe(t, tc.img, tc.categories, tc.override, tc.status)
			w3b41AssertErrorCode(t, tc.name, resp, tc.code)
		}
	})
}
