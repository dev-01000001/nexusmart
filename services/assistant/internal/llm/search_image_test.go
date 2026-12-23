package llm

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func newImageTestProvider(t *testing.T, handler http.HandlerFunc) *AnthropicProvider {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	p, err := NewAnthropicProvider(AnthropicConfig{BaseURL: srv.URL, APIKey: "sk-ant-test-key", Timeout: 5 * time.Second})
	if err != nil {
		t.Fatalf("NewAnthropicProvider: %v", err)
	}
	p.retryAttempts = 1
	return p
}

func TestAnthropicProvider_CompleteImageContent(t *testing.T) {
	image := &ImageInput{MediaType: "image/jpeg", Data: []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0xFB}}
	cases := []struct {
		name  string
		image *ImageInput
		want  string
	}{
		{"image goes ahead of text", image, `[{"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"` +
			base64.StdEncoding.EncodeToString(image.Data) + `"}},{"type":"text","text":"mô tả ảnh"}]`},
		{"no image stays a string", nil, `"mô tả ảnh"`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var raw []byte
			p := newImageTestProvider(t, func(w http.ResponseWriter, r *http.Request) {
				raw, _ = io.ReadAll(r.Body)
				_, _ = io.WriteString(w, `{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn"}`)
			})
			if _, err := p.Complete(context.Background(), CompleteRequest{Prompt: "mô tả ảnh", Image: tc.image}); err != nil {
				t.Fatalf("Complete: %v", err)
			}
			if want := `"messages":[{"role":"user","content":` + tc.want + `}]`; !strings.Contains(string(raw), want) {
				t.Errorf("payload = %s\nwant it to contain %s", raw, want)
			}
		})
	}
}

func TestAnthropicProvider_ImageErrorHidesImageData(t *testing.T) {
	data := bytes.Repeat([]byte{0xFF, 0xD8, 0x12, 0x34}, 200)
	encoded := base64.StdEncoding.EncodeToString(data)
	p := newImageTestProvider(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, `{"type":"error","error":{"type":"invalid_request_error","message":"Could not process image: `+encoded+`"}}`)
	})
	_, err := p.Complete(context.Background(), CompleteRequest{Prompt: "x", Image: &ImageInput{MediaType: "image/jpeg", Data: data}})
	if err == nil {
		t.Fatal("expected an error")
	}
	if msg := err.Error(); strings.Contains(msg, encoded[:16]) || !strings.Contains(msg, "Could not process image") {
		t.Errorf("error must keep the reason and drop the image data, got %q", msg)
	}
}

func TestMockProvider_DescribeSearchImage(t *testing.T) {
	categories := map[string]any{"categories": []map[string]string{
		{"slug": "ao-thun", "name": "Áo thun"}, {"slug": "quan-jean", "name": "Quần jean"},
	}}
	jpeg := &ImageInput{MediaType: "image/jpeg", Data: []byte{0xFF, 0xD8, 0xFF}}
	const unclear = `{"category_slug":"","queries":[],"status":"unclear"}`
	cases := []struct {
		name     string
		metadata map[string]any
		image    *ImageInput
		want     string
	}{
		{"first category", categories, jpeg, `{"category_slug":"ao-thun","queries":["Áo thun"],"status":"ok"}`},
		{"no categories", nil, jpeg, unclear},
		{"nil image", categories, nil, unclear},
		{"empty image", categories, &ImageInput{MediaType: "image/jpeg"}, unclear},
	}
	mock := NewMockProvider(380, 1900)
	complete := func(metadata map[string]any, image *ImageInput) CompleteResponse {
		t.Helper()
		resp, err := mock.Complete(context.Background(), CompleteRequest{
			Task: "describe_search_image", Prompt: "mô tả ảnh", Metadata: metadata, Image: image,
		})
		if err != nil {
			t.Fatalf("Complete: %v", err)
		}
		return resp
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := complete(tc.metadata, tc.image).Text
			if !json.Valid([]byte(got)) || got != tc.want {
				t.Errorf("got %s, want %s", got, tc.want)
			}
		})
	}

	large := &ImageInput{MediaType: "image/jpeg", Data: make([]byte, 1<<20)}
	if small, big := complete(categories, jpeg).Usage, complete(categories, large).Usage; small != big {
		t.Errorf("image bytes must not count as tokens: %+v vs %+v", small, big)
	}
}
