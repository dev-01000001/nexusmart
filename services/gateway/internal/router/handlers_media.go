package router

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/storage"
	"github.com/nexusmart/core/services/gateway/internal/config"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
	"golang.org/x/image/webp"
)

const (
	mediaMaxUploadBytes        int64 = 5 << 20 // 5 MiB
	mediaMaxDimension                = 6000
	mediaMaxPixels             int64 = 40_000_000 // 40 MP decompression-bomb guard (SEC-05)
	mediaJPEGQuality                 = 90
	mediaMaxIfNoneMatchLen           = 256 // SEC-11
	mediaUploadRetryAfterSec         = "5"
	mediaCacheControl                = "public, max-age=31536000, immutable"
	mediaCSPHeader                   = "default-src 'none'; frame-ancestors 'none'"
	defaultMediaStorageTimeout       = 15 * time.Second
	userMediaRoutePath               = "/api/v1/me/media"
	userMediaRatePerMin              = 10
	userMediaDailyLimit              = 30
	userMediaDailyWindow             = 24 * time.Hour
)

const (
	webpVP8XXMPBit  byte = 1 << 2
	webpVP8XEXIFBit byte = 1 << 3
	webpVP8XICCBit  byte = 1 << 5
)

// mediaUploadSem caps simultaneous in-flight media uploads per gateway process (SEC-04).
var mediaUploadSem = make(chan struct{}, config.LoadMediaUploadMaxConcurrency())

func (h *handler) mediaOpTimeout() time.Duration {
	if h != nil && h.mediaStorageTimeout > 0 {
		return h.mediaStorageTimeout
	}
	return defaultMediaStorageTimeout
}

var (
	mediaKeyPattern     = regexp.MustCompile(`^(shops|users)/[0-9a-f-]{36}/[0-9a-f]{64}\.(jpg|png|webp)$`)
	userMediaURLPattern = regexp.MustCompile(`^/media/users/[0-9a-f-]{36}/[0-9a-f]{64}\.(jpg|png|webp)$`)
	mediaShopIDPattern  = regexp.MustCompile(`^[0-9a-f-]{36}$`)
	pngMagicBytes       = []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}
)

type mediaUploadDTO struct {
	URL         string `json:"url"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	Bytes       int64  `json:"bytes"`
	ContentType string `json:"content_type"`
}

func (h *handler) handleSellerUploadMedia(w http.ResponseWriter, req *http.Request) {
	if h.mediaStore == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "media storage not configured")
		return
	}

	claims, ok := auth.ClaimsFromContext(req.Context())
	if !ok {
		httpx.WriteError(w, req, http.StatusUnauthorized, "UNAUTHENTICATED", "authentication required")
		return
	}
	shopID := strings.ToLower(strings.TrimSpace(claims.ShopID))
	if !mediaShopIDPattern.MatchString(shopID) {
		httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "seller shop context is invalid")
		return
	}
	if _, err := uuid.Parse(shopID); err != nil {
		httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "seller shop context is invalid")
		return
	}

	// SECURITY (M-02): Verify live shop status so owners of SUSPENDED shops cannot re-login and
	// upload arbitrary public media assets to S3 under /media/shops/<suspended_shop_id>/.
	if h.clients != nil && h.clients.User != nil {
		shopCtx, shopCancel := h.clients.OutgoingContext(req.Context())
		shopResp, shopErr := h.clients.User.GetShop(shopCtx, &userv1.GetShopRequest{ShopId: shopID})
		shopCancel()
		if shopErr != nil {
			httpx.WriteGRPCError(w, req, shopErr)
			return
		}
		switch shopResp.GetShop().GetStatus() {
		case userv1.ShopStatus_SHOP_STATUS_ACTIVE:
			// allowed
		case userv1.ShopStatus_SHOP_STATUS_SUSPENDED:
			httpx.WriteError(w, req, http.StatusConflict, "SHOP_SUSPENDED", "suspended shop cannot upload media")
			return
		default:
			httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "shop is not active")
			return
		}
	}

	h.uploadPublicMedia(w, req, "shops/"+shopID)
}

// handleUserUploadMedia uploads a public image (JPEG, PNG, or WebP, <= 5 MiB) for any authenticated user
// (review photos UC-B10, chat images UC-B14, profile avatar UC-B19) under users/<user_id>/<sha256>.<ext>.
func (h *handler) handleUserUploadMedia(w http.ResponseWriter, req *http.Request) {
	if h.mediaStore == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "media storage not configured")
		return
	}

	claims, ok := auth.ClaimsFromContext(req.Context())
	if !ok {
		httpx.WriteError(w, req, http.StatusUnauthorized, "UNAUTHENTICATED", "authentication required")
		return
	}
	userID := strings.ToLower(strings.TrimSpace(claims.UserID()))
	if !mediaShopIDPattern.MatchString(userID) {
		httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "invalid user identity")
		return
	}
	if _, err := uuid.Parse(userID); err != nil {
		httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "invalid user identity")
		return
	}

	// Fail-closed per-user upload limits (10/min + 30/24h); Redis outage returns 503.
	if !h.allowFailClosedRateLimit(w, req, "rl:user_media:"+userID, userMediaRatePerMin, time.Minute,
		"user media upload rate limit unavailable",
		"Bạn tải ảnh lên quá nhanh. Vui lòng thử lại sau.",
	) {
		return
	}
	// ponytail: chưa có job dọn ảnh users/* mồ côi (trần tối đa 30 ảnh × 5 MiB = 150 MiB/người dùng/ngày);
	// nâng cấp: cron dọn object quá 72 giờ không được tham chiếu bởi users.avatar_url, product_reviews.image_urls hoặc tin nhắn chat.
	if !h.allowFailClosedRateLimit(w, req, "rl:user_media_24h:"+userID, userMediaDailyLimit, userMediaDailyWindow,
		"user media daily quota unavailable",
		"Bạn đã vượt hạn mức tải lên 30 ảnh trong 24 giờ. Vui lòng thử lại sau.",
	) {
		return
	}

	h.uploadPublicMedia(w, req, "users/"+userID)
}

func (h *handler) uploadPublicMedia(w http.ResponseWriter, req *http.Request, keyPrefix string) {
	if req.ContentLength > mediaMaxUploadBytes {
		httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "image exceeds 5 MB limit")
		return
	}

	declaredMIME, ok := parseAllowedImageContentType(req.Header.Get("Content-Type"))
	if !ok {
		httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "only image/jpeg, image/png, and image/webp are supported")
		return
	}

	if req.Body == nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "image body is required")
		return
	}

	sem := mediaUploadSem
	select {
	case sem <- struct{}{}:
		defer func() { <-sem }()
	default:
		w.Header().Set("Retry-After", mediaUploadRetryAfterSec)
		httpx.WriteError(w, req, http.StatusTooManyRequests, "RATE_LIMITED", "too many concurrent media uploads, please retry later")
		return
	}

	req.Body = http.MaxBytesReader(w, req.Body, mediaMaxUploadBytes)
	data, err := io.ReadAll(req.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "image exceeds 5 MB limit")
			return
		}
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "failed to read image body")
		return
	}
	if int64(len(data)) > mediaMaxUploadBytes {
		httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "image exceeds 5 MB limit")
		return
	}
	if len(data) == 0 {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "image body is empty")
		return
	}

	detectedMIME := detectAllowedImageMIME(data)
	if detectedMIME == "" || detectedMIME != declaredMIME {
		httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "file content does not match allowed image type")
		return
	}

	imgCfg, err := decodeAllowedImageConfig(detectedMIME, data)
	if err != nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid or corrupted image")
		return
	}
	if dimErr := validateImageDimensions(imgCfg.Width, imgCfg.Height); dimErr != "" {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", dimErr)
		return
	}

	cleanData, width, height, err := sanitizeUploadedImage(detectedMIME, data)
	if err != nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid or corrupted image")
		return
	}
	if dimErr := validateImageDimensions(width, height); dimErr != "" {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", dimErr)
		return
	}
	if int64(len(cleanData)) > mediaMaxUploadBytes {
		httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "image exceeds 5 MB limit")
		return
	}

	sum := sha256.Sum256(cleanData)
	hashHex := hex.EncodeToString(sum[:])
	key := fmt.Sprintf("%s/%s.%s", keyPrefix, hashHex, extForImageMIME(detectedMIME))

	storeCtx, cancel := context.WithTimeout(req.Context(), h.mediaOpTimeout())
	defer cancel()

	_, headErr := h.mediaStore.Head(storeCtx, key)
	if headErr != nil {
		if !errors.Is(headErr, storage.ErrNotFound) {
			h.logMediaError(req, "head media object failed", key, headErr)
			httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "media storage temporarily unavailable")
			return
		}
		if _, putErr := h.mediaStore.Put(storeCtx, key, bytes.NewReader(cleanData), int64(len(cleanData)), detectedMIME); putErr != nil {
			h.logMediaError(req, "put media object failed", key, putErr)
			httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "media storage temporarily unavailable")
			return
		}
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"media": mediaUploadDTO{
			URL:         "/media/" + key,
			Width:       width,
			Height:      height,
			Bytes:       int64(len(cleanData)),
			ContentType: detectedMIME,
		},
	})
}

func (h *handler) handleGetMedia(w http.ResponseWriter, req *http.Request) {
	key, ok := extractStrictMediaKey(req)
	if !ok {
		httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "media not found")
		return
	}
	if h.mediaStore == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "media storage not configured")
		return
	}

	fallbackETag := mediaFallbackETag(key)

	storeCtx, cancel := context.WithTimeout(req.Context(), h.mediaOpTimeout())
	defer cancel()

	if inm := sanitizeIfNoneMatch(req.Header.Get("If-None-Match")); inm != "" {
		meta, err := h.mediaStore.Head(storeCtx, key)
		if err != nil {
			if errors.Is(err, storage.ErrNotFound) {
				httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "media not found")
				return
			}
			h.logMediaError(req, "head media object failed", key, err)
			httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "media storage temporarily unavailable")
			return
		}
		etag := normalizeETag(meta.ETag, fallbackETag)
		if etagMatchesIfNoneMatch(inm, etag) {
			setMediaHeaders(w, safeServedImageContentType(meta.ContentType, key), etag, 0)
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}

	obj, err := h.mediaStore.Get(storeCtx, key)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "media not found")
			return
		}
		h.logMediaError(req, "get media object failed", key, err)
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "media storage temporarily unavailable")
		return
	}
	defer func() { _ = obj.Body.Close() }()

	etag := normalizeETag(obj.ETag, fallbackETag)
	setMediaHeaders(w, safeServedImageContentType(obj.ContentType, key), etag, obj.ContentLength)
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, obj.Body)
}

func (h *handler) logMediaError(req *http.Request, msg, key string, err error) {
	log := h.log
	if log == nil {
		log = slog.Default()
	}
	log.ErrorContext(req.Context(), msg,
		slog.String("media_key", key),
		slog.String("error", err.Error()),
	)
}

func extractStrictMediaKey(req *http.Request) (string, bool) {
	if req == nil || req.URL == nil {
		return "", false
	}
	if !strings.HasPrefix(req.URL.Path, "/media/") {
		return "", false
	}
	key := strings.TrimPrefix(req.URL.Path, "/media/")
	// Reject any URL-encoded path tricks (%2e, %2f, %5c, etc.) where RawPath diverges from Path.
	if req.URL.RawPath != "" && strings.TrimPrefix(req.URL.RawPath, "/media/") != key {
		return "", false
	}
	if !mediaKeyPattern.MatchString(key) {
		return "", false
	}
	// (shops|users)/<36-char-uuid>/<64-hex>.<ext>
	slash := strings.IndexByte(key, '/')
	if slash < 0 || slash+1+36 > len(key) {
		return "", false
	}
	ownerSeg := key[slash+1 : slash+1+36]
	if _, err := uuid.Parse(ownerSeg); err != nil {
		return "", false
	}
	return key, true
}

func isStrictUserMediaURL(u string) bool {
	if !userMediaURLPattern.MatchString(u) {
		return false
	}
	const prefix = "/media/users/"
	_, err := uuid.Parse(u[len(prefix) : len(prefix)+36])
	return err == nil
}

func parseAllowedImageContentType(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", false
	}
	mt, _, err := mime.ParseMediaType(raw)
	if err != nil {
		return "", false
	}
	switch strings.ToLower(strings.TrimSpace(mt)) {
	case "image/jpeg":
		return "image/jpeg", true
	case "image/png":
		return "image/png", true
	case "image/webp":
		return "image/webp", true
	default:
		return "", false
	}
}

func detectAllowedImageMIME(data []byte) string {
	switch {
	case len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF:
		return "image/jpeg"
	case len(data) >= 8 && bytes.Equal(data[:8], pngMagicBytes):
		return "image/png"
	case len(data) >= 12 && string(data[0:4]) == "RIFF" && string(data[8:12]) == "WEBP":
		return "image/webp"
	default:
		return ""
	}
}

func decodeAllowedImageConfig(mimeType string, data []byte) (image.Config, error) {
	r := bytes.NewReader(data)
	switch mimeType {
	case "image/jpeg":
		return jpeg.DecodeConfig(r)
	case "image/png":
		return png.DecodeConfig(r)
	case "image/webp":
		return webp.DecodeConfig(r)
	default:
		return image.Config{}, errors.New("unsupported image format")
	}
}

func validateImageDimensions(w, h int) string {
	if w <= 0 || h <= 0 {
		return "invalid or corrupted image"
	}
	if int64(w) > mediaMaxPixels/int64(h) {
		return "image pixel count exceeds 40 million limit"
	}
	if w > mediaMaxDimension || h > mediaMaxDimension {
		return "image dimensions exceed 6000x6000 limit"
	}
	return ""
}

// sanitizeUploadedImage strips EXIF/GPS/XMP/ICC metadata and trailing polyglot bytes
// before content hashing and storage (SEC-05). For JPEG, EXIF Orientation (tag 0x0112)
// is baked into the decoded pixels before re-encoding so phone photos keep upright orientation.
func sanitizeUploadedImage(mimeType string, data []byte) ([]byte, int, int, error) {
	switch mimeType {
	case "image/jpeg":
		orient := parseJPEGEXIFOrientation(data)
		img, err := jpeg.Decode(bytes.NewReader(data))
		if err != nil {
			return nil, 0, 0, err
		}
		img = applyEXIFOrientation(img, orient)
		var out bytes.Buffer
		if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: mediaJPEGQuality}); err != nil {
			return nil, 0, 0, err
		}
		b := img.Bounds()
		return out.Bytes(), b.Dx(), b.Dy(), nil
	case "image/png":
		img, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			return nil, 0, 0, err
		}
		var out bytes.Buffer
		if err := png.Encode(&out, img); err != nil {
			return nil, 0, 0, err
		}
		b := img.Bounds()
		return out.Bytes(), b.Dx(), b.Dy(), nil
	case "image/webp":
		clean, err := stripWebPMetadata(data)
		if err != nil {
			return nil, 0, 0, err
		}
		cfg, err := webp.DecodeConfig(bytes.NewReader(clean))
		if err != nil {
			return nil, 0, 0, err
		}
		return clean, cfg.Width, cfg.Height, nil
	default:
		return nil, 0, 0, errors.New("unsupported image format")
	}
}

// parseJPEGEXIFOrientation reads EXIF IFD0 Orientation (tag 0x0112, SHORT) from APP1 "Exif\x00\x00".
// Missing, malformed, or out-of-range EXIF defaults safely to 1 (no rotation).
func parseJPEGEXIFOrientation(data []byte) int {
	if len(data) < 4 || data[0] != 0xFF || data[1] != 0xD8 {
		return 1
	}
	pos := 2
	for pos < len(data) {
		if data[pos] != 0xFF {
			return 1
		}
		for pos < len(data) && data[pos] == 0xFF {
			pos++
		}
		if pos >= len(data) {
			return 1
		}
		marker := data[pos]
		pos++
		if marker == 0xDA || marker == 0xD9 {
			return 1
		}
		if marker == 0x00 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD8) {
			continue
		}
		if pos+2 > len(data) {
			return 1
		}
		segLen := int(binary.BigEndian.Uint16(data[pos : pos+2]))
		if segLen < 2 || pos+segLen > len(data) {
			return 1
		}
		payload := data[pos+2 : pos+segLen]
		pos += segLen
		if marker == 0xE1 && len(payload) >= 6 && string(payload[:6]) == "Exif\x00\x00" {
			return parseTIFFOrientation(payload[6:])
		}
	}
	return 1
}

func parseTIFFOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 1
	}
	var bo binary.ByteOrder
	switch {
	case tiff[0] == 'I' && tiff[1] == 'I':
		bo = binary.LittleEndian
	case tiff[0] == 'M' && tiff[1] == 'M':
		bo = binary.BigEndian
	default:
		return 1
	}
	if bo.Uint16(tiff[2:4]) != 0x002A {
		return 1
	}
	rawOff := bo.Uint32(tiff[4:8])
	if int64(rawOff)+2 > int64(len(tiff)) {
		return 1
	}
	ifdOff := int(rawOff)
	count := int(bo.Uint16(tiff[ifdOff : ifdOff+2]))
	entryPos := ifdOff + 2
	for i := 0; i < count; i++ {
		if entryPos > len(tiff)-12 {
			return 1
		}
		entry := tiff[entryPos : entryPos+12]
		entryPos += 12
		if bo.Uint16(entry[0:2]) != 0x0112 {
			continue
		}
		if bo.Uint16(entry[2:4]) != 3 || bo.Uint32(entry[4:8]) != 1 {
			return 1
		}
		val := int(bo.Uint16(entry[8:10]))
		if val >= 1 && val <= 8 {
			return val
		}
		return 1
	}
	return 1
}

// applyEXIFOrientation transforms pixel coordinates according to standard EXIF Orientation (1..8).
func applyEXIFOrientation(src image.Image, orient int) image.Image {
	if orient < 2 || orient > 8 {
		return src
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	dstW, dstH := w, h
	if orient >= 5 {
		dstW, dstH = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	for sy := 0; sy < h; sy++ {
		for sx := 0; sx < w; sx++ {
			var dx, dy int
			switch orient {
			case 2:
				dx, dy = w-1-sx, sy
			case 3:
				dx, dy = w-1-sx, h-1-sy
			case 4:
				dx, dy = sx, h-1-sy
			case 5:
				dx, dy = sy, sx
			case 6:
				dx, dy = h-1-sy, sx
			case 7:
				dx, dy = h-1-sy, w-1-sx
			case 8:
				dx, dy = sy, w-1-sx
			}
			r, g, bl, a := src.At(b.Min.X+sx, b.Min.Y+sy).RGBA()
			off := dst.PixOffset(dx, dy)
			dst.Pix[off] = uint8(r >> 8)
			dst.Pix[off+1] = uint8(g >> 8)
			dst.Pix[off+2] = uint8(bl >> 8)
			dst.Pix[off+3] = uint8(a >> 8)
		}
	}
	return dst
}

// stripWebPMetadata parses the WebP RIFF container, strips EXIF/XMP/ICCP and unknown chunks
// plus any trailing bytes outside the RIFF size, clears VP8X metadata flags, and updates RIFF size.
func stripWebPMetadata(data []byte) ([]byte, error) {
	if len(data) < 12 || string(data[0:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
		return nil, errors.New("invalid webp riff header")
	}
	riffSize := binary.LittleEndian.Uint32(data[4:8])
	if riffSize < 4 || int64(8)+int64(riffSize) > int64(len(data)) {
		return nil, errors.New("invalid webp riff size")
	}

	body := data[12 : 8+int(riffSize)]
	var chunksBuf bytes.Buffer
	offset := 0
	chunkIndex := 0
	seenVP8X := false
	hasImageChunk := false

	for offset < len(body) {
		if len(body)-offset < 8 {
			return nil, errors.New("truncated webp chunk header")
		}
		fourCC := string(body[offset : offset+4])
		chunkSize := binary.LittleEndian.Uint32(body[offset+4 : offset+8])
		offset += 8
		if int64(chunkSize) > int64(len(body)-offset) {
			return nil, errors.New("truncated webp chunk payload")
		}
		payload := body[offset : offset+int(chunkSize)]
		offset += int(chunkSize)
		if chunkSize%2 == 1 && offset < len(body) {
			offset++
		}

		switch fourCC {
		case "EXIF", "XMP ", "ICCP":
			// Strip metadata chunks.
		case "VP8X":
			if seenVP8X || chunkIndex > 0 || len(payload) != 10 {
				return nil, errors.New("invalid webp VP8X chunk")
			}
			seenVP8X = true
			vp8x := make([]byte, 10)
			copy(vp8x, payload)
			vp8x[0] &^= webpVP8XEXIFBit | webpVP8XXMPBit | webpVP8XICCBit
			writeRIFFChunk(&chunksBuf, fourCC, vp8x)
		case "VP8 ", "VP8L", "ANMF":
			hasImageChunk = true
			writeRIFFChunk(&chunksBuf, fourCC, payload)
		case "ALPH", "ANIM":
			writeRIFFChunk(&chunksBuf, fourCC, payload)
		default:
			// Drop unknown ancillary chunks.
		}
		chunkIndex++
	}

	if !hasImageChunk {
		return nil, errors.New("webp missing image bitstream")
	}

	out := make([]byte, 12+chunksBuf.Len())
	copy(out[0:4], "RIFF")
	binary.LittleEndian.PutUint32(out[4:8], uint32(4+chunksBuf.Len()))
	copy(out[8:12], "WEBP")
	copy(out[12:], chunksBuf.Bytes())
	return out, nil
}

func writeRIFFChunk(dst *bytes.Buffer, fourCC string, payload []byte) {
	dst.WriteString(fourCC)
	var sizeBuf [4]byte
	binary.LittleEndian.PutUint32(sizeBuf[:], uint32(len(payload)))
	dst.Write(sizeBuf[:])
	dst.Write(payload)
	if len(payload)%2 == 1 {
		dst.WriteByte(0)
	}
}

func sanitizeIfNoneMatch(raw string) string {
	inm := strings.TrimSpace(raw)
	if inm == "" || len(inm) > mediaMaxIfNoneMatchLen {
		return ""
	}
	for i := 0; i < len(inm); i++ {
		if inm[i] < 0x20 || inm[i] == 0x7f {
			return ""
		}
	}
	return inm
}

func extForImageMIME(mimeType string) string {
	switch mimeType {
	case "image/jpeg":
		return "jpg"
	case "image/png":
		return "png"
	case "image/webp":
		return "webp"
	default:
		return ""
	}
}

func safeServedImageContentType(stored, key string) string {
	if mt, ok := parseAllowedImageContentType(stored); ok {
		return mt
	}
	switch {
	case strings.HasSuffix(key, ".jpg"):
		return "image/jpeg"
	case strings.HasSuffix(key, ".png"):
		return "image/png"
	case strings.HasSuffix(key, ".webp"):
		return "image/webp"
	default:
		return "application/octet-stream"
	}
}

func mediaFallbackETag(key string) string {
	slash := strings.LastIndex(key, "/")
	dot := strings.LastIndex(key, ".")
	if slash >= 0 && dot > slash+1 {
		return fmt.Sprintf("%q", key[slash+1:dot])
	}
	return ""
}

func normalizeETag(etag, fallback string) string {
	etag = strings.TrimSpace(etag)
	if etag == "" {
		return fallback
	}
	return etag
}

func etagMatchesIfNoneMatch(headerVal, etag string) bool {
	if etag == "" {
		return false
	}
	if strings.TrimSpace(headerVal) == "*" {
		return true
	}
	cleanTarget := strings.TrimPrefix(strings.TrimSpace(etag), "W/")
	for _, part := range strings.Split(headerVal, ",") {
		cand := strings.TrimPrefix(strings.TrimSpace(part), "W/")
		if cand == cleanTarget {
			return true
		}
	}
	return false
}

func setMediaHeaders(w http.ResponseWriter, contentType, etag string, contentLength int64) {
	h := w.Header()
	h.Set("Content-Type", contentType)
	h.Set("Content-Disposition", "inline")
	h.Set("Cache-Control", mediaCacheControl)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", mediaCSPHeader)
	if etag != "" {
		h.Set("ETag", etag)
	}
	if contentLength > 0 {
		h.Set("Content-Length", strconv.FormatInt(contentLength, 10))
	}
}
