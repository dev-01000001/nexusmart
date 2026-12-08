package e2e

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestE2E_BuyerMedia_UploadChatAndAvatar(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)

	_, seller1, _ := env.ensureBaseMarketplace(t)
	buyer := env.registerVerifyAndLogin(t, "buyer-media")

	// 1. Encode a real 4x4 PNG and upload via POST /api/v1/me/media -> 201 Created.
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	img.Set(0, 0, color.RGBA{R: 20, G: 140, B: 210, A: 255})
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}

	uploadResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/me/media", buyer.AccessToken, map[string]string{
		"Content-Type": "image/png",
	}, pngBuf.Bytes(), http.StatusCreated)
	var uploadOut struct {
		Media struct {
			URL         string `json:"url"`
			Width       int    `json:"width"`
			Height      int    `json:"height"`
			Bytes       int64  `json:"bytes"`
			ContentType string `json:"content_type"`
		} `json:"media"`
	}
	if err := DecodeJSON(uploadResp, &uploadOut); err != nil {
		t.Fatalf("decode buyer media upload: %v", err)
	}
	wantPrefix := "/media/users/" + strings.ToLower(buyer.UserID) + "/"
	if !strings.HasPrefix(uploadOut.Media.URL, wantPrefix) || !strings.HasSuffix(uploadOut.Media.URL, ".png") {
		t.Fatalf("unexpected buyer media URL %q, want prefix %q and .png", uploadOut.Media.URL, wantPrefix)
	}
	if uploadOut.Media.Width != 4 || uploadOut.Media.Height != 4 || uploadOut.Media.Bytes <= 0 || uploadOut.Media.ContentType != "image/png" {
		t.Fatalf("unexpected buyer media metadata: %+v", uploadOut.Media)
	}

	// 2. Public GET /media/users/<uid>/<sha256>.png -> 200 OK with valid PNG bytes & nosniff header.
	getResp := env.mustDoJSON(t, http.MethodGet, uploadOut.Media.URL, "", nil, nil, http.StatusOK)
	if ct := getResp.Headers.Get("Content-Type"); ct != "image/png" {
		t.Fatalf("GET %s Content-Type = %q, want image/png", uploadOut.Media.URL, ct)
	}
	if getResp.Headers.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("GET %s missing X-Content-Type-Options: nosniff", uploadOut.Media.URL)
	}
	if len(getResp.Body) < 8 || !bytes.Equal(getResp.Body[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) {
		t.Fatalf("GET %s did not return valid PNG bytes (len=%d)", uploadOut.Media.URL, len(getResp.Body))
	}

	// 3. Send a chat message kind=image using the buyer's uploaded media URL on the allowlisted gateway host -> 201 Created.
	convResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/chat/conversations", buyer.AccessToken, nil, map[string]any{
		"shop_id":   seller1.ShopID,
		"site_host": "e2e-buyer-media." + env.cfg.SiteRootDomain,
	}, http.StatusCreated, http.StatusOK)
	var convOut e2eCreateConversationResponse
	if err := DecodeJSON(convResp, &convOut); err != nil {
		t.Fatalf("decode conversation: %v", err)
	}
	if convOut.Conversation.ID == "" {
		t.Fatalf("empty conversation id: %+v", convOut)
	}

	absMediaURL := strings.TrimRight(env.cfg.GatewayURL, "/") + uploadOut.Media.URL
	chatImgResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/chat/conversations/"+convOut.Conversation.ID+"/messages", buyer.AccessToken, nil, map[string]any{
		"kind":          "image",
		"body":          absMediaURL,
		"metadata":      map[string]any{"content_type": uploadOut.Media.ContentType, "size_bytes": uploadOut.Media.Bytes},
		"client_msg_id": "cli-buyer-media-" + uuid.NewString(),
	}, http.StatusCreated)
	var chatImgOut e2eSendMessageResponse
	if err := DecodeJSON(chatImgResp, &chatImgOut); err != nil {
		t.Fatalf("decode chat image message: %v", err)
	}
	if chatImgOut.Message.Kind != "image" || chatImgOut.Message.Body != absMediaURL {
		t.Fatalf("unexpected chat image message: %+v", chatImgOut.Message)
	}

	// 4. Update buyer profile avatar_url to the uploaded /media/users/... path -> 200 OK.
	patchResp := env.mustDoJSON(t, http.MethodPatch, "/api/v1/users/me", buyer.AccessToken, nil, map[string]any{
		"avatar_url": uploadOut.Media.URL,
	}, http.StatusOK)
	var patchOut struct {
		User struct {
			ID        string `json:"id"`
			AvatarURL string `json:"avatar_url"`
		} `json:"user"`
	}
	if err := DecodeJSON(patchResp, &patchOut); err != nil {
		t.Fatalf("decode PATCH /users/me: %v", err)
	}
	if patchOut.User.AvatarURL != uploadOut.Media.URL {
		t.Fatalf("PATCH /users/me avatar_url = %q, want %q", patchOut.User.AvatarURL, uploadOut.Media.URL)
	}
}
