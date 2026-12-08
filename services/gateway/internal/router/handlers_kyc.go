package router

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/storage"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	kycDocUploadRoutePath          = "/api/v1/shops/kyc-documents"
	kycDocMaxUploadBytes     int64 = 5 << 20 // 5 MiB
	kycDocUploadRatePerMin         = 10
	kycDocPrivateCacheHeader       = "private, no-store"
)

var (
	kycFilenamePattern = regexp.MustCompile(`^[0-9a-f-]{36}\.(jpg|png|pdf)$`)
	pdfMagicPrefix1    = []byte("%PDF-1.")
	pdfMagicPrefix2    = []byte("%PDF-2.")
	pdfEOFMarker       = []byte("%%EOF")
)

type kycDocumentUploadDTO struct {
	Key          string `json:"key"`
	ContentType  string `json:"content_type"`
	Bytes        int64  `json:"bytes"`
	DownloadPath string `json:"download_path"`
}

// handleUploadShopKYCDocument uploads a private KYC document (JPG, PNG, or PDF, <= 5 MiB)
// for an authenticated user who is applying for a shop (no shop yet, PENDING, or REJECTED).
// Stored under the private prefix kyc/<owner_user_id>/<random_uuid>.<ext>, which is never served by /media/*.
func (h *handler) handleUploadShopKYCDocument(w http.ResponseWriter, req *http.Request) {
	if h.mediaStore == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "document storage not configured")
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

	// Dedicated per-user KYC upload rate limit (on top of global RateLimitByUser middleware).
	if h.rateLimiter != nil {
		res, rlErr := h.rateLimiter.Allow(req.Context(), "rl:kyc_upload:"+userID, kycDocUploadRatePerMin, time.Minute)
		if rlErr == nil && !res.Allowed {
			sec := int(math.Ceil(res.RetryAfter.Seconds()))
			if sec < 1 {
				sec = 1
			}
			w.Header().Set("Retry-After", strconv.Itoa(sec))
			httpx.WriteError(w, req, http.StatusTooManyRequests, "RATE_LIMITED", "too many KYC document uploads, please retry later")
			return
		}
	}

	// Verify caller is eligible to upload KYC documents (no shop yet, PENDING, or REJECTED).
	if h.clients == nil || h.clients.User == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "user verification service unavailable")
		return
	}
	shopCtx, shopCancel := h.clients.OutgoingContext(req.Context())
	shopResp, shopErr := h.clients.User.GetShop(shopCtx, &userv1.GetShopRequest{OwnerUserId: userID})
	shopCancel()
	if shopErr != nil {
		if status.Code(shopErr) != codes.NotFound {
			httpx.WriteGRPCError(w, req, shopErr)
			return
		}
		// NotFound means user has not created a shop yet (currently onboarding) -> allowed.
	} else if shopResp.GetShop() != nil {
		switch shopResp.GetShop().GetStatus() {
		case userv1.ShopStatus_SHOP_STATUS_PENDING, userv1.ShopStatus_SHOP_STATUS_REJECTED:
			// Allowed for initial pending application, REQUEST_INFO, or resubmission after REJECTED.
		case userv1.ShopStatus_SHOP_STATUS_SUSPENDED:
			httpx.WriteError(w, req, http.StatusConflict, "SHOP_SUSPENDED", "suspended shop cannot upload KYC documents")
			return
		default:
			httpx.WriteError(w, req, http.StatusConflict, "SHOP_ALREADY_ACTIVE", "active shop cannot upload onboarding KYC documents")
			return
		}
	}

	if req.ContentLength > kycDocMaxUploadBytes {
		httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "document exceeds 5 MB limit")
		return
	}

	declaredMIME, ok := parseAllowedKYCContentType(req.Header.Get("Content-Type"))
	if !ok {
		httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "only image/jpeg, image/png, and application/pdf are supported")
		return
	}

	if req.Body == nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "document body is required")
		return
	}

	sem := mediaUploadSem
	select {
	case sem <- struct{}{}:
		defer func() { <-sem }()
	default:
		w.Header().Set("Retry-After", mediaUploadRetryAfterSec)
		httpx.WriteError(w, req, http.StatusTooManyRequests, "RATE_LIMITED", "too many concurrent uploads, please retry later")
		return
	}

	req.Body = http.MaxBytesReader(w, req.Body, kycDocMaxUploadBytes)
	data, err := io.ReadAll(req.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "document exceeds 5 MB limit")
			return
		}
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "failed to read document body")
		return
	}
	if int64(len(data)) > kycDocMaxUploadBytes {
		httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "document exceeds 5 MB limit")
		return
	}
	if len(data) == 0 {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "document body is empty")
		return
	}

	detectedMIME := detectAllowedKYCMIME(data)
	if detectedMIME == "" || detectedMIME != declaredMIME {
		httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "file content does not match allowed document type")
		return
	}

	cleanData := data
	if detectedMIME == "image/jpeg" || detectedMIME == "image/png" {
		imgCfg, cfgErr := decodeAllowedImageConfig(detectedMIME, data)
		if cfgErr != nil {
			httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid or corrupted image")
			return
		}
		if dimErr := validateImageDimensions(imgCfg.Width, imgCfg.Height); dimErr != "" {
			httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", dimErr)
			return
		}
		sanitized, width, height, sanErr := sanitizeUploadedImage(detectedMIME, data)
		if sanErr != nil {
			httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid or corrupted image")
			return
		}
		if dimErr := validateImageDimensions(width, height); dimErr != "" {
			httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", dimErr)
			return
		}
		if int64(len(sanitized)) > kycDocMaxUploadBytes {
			httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "document exceeds 5 MB limit")
			return
		}
		cleanData = sanitized
	}

	filename := fmt.Sprintf("%s.%s", uuid.NewString(), extForKYCMIME(detectedMIME))
	key := fmt.Sprintf("kyc/%s/%s", userID, filename)

	storeCtx, cancel := context.WithTimeout(req.Context(), h.mediaOpTimeout())
	defer cancel()

	if _, putErr := h.mediaStore.Put(storeCtx, key, bytes.NewReader(cleanData), int64(len(cleanData)), detectedMIME); putErr != nil {
		h.logMediaError(req, "put kyc document failed", key, putErr)
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "document storage temporarily unavailable")
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"document": kycDocumentUploadDTO{
			Key:          key,
			ContentType:  detectedMIME,
			Bytes:        int64(len(cleanData)),
			DownloadPath: fmt.Sprintf("%s/%s/%s", kycDocUploadRoutePath, userID, filename),
		},
	})
}

// handleGetShopKYCDocument streams a private KYC document exclusively to the document owner
// or internal staff holding shops.review (after verifying the key is attached to the owner's shop).
func (h *handler) handleGetShopKYCDocument(w http.ResponseWriter, req *http.Request) {
	if h.mediaStore == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "document storage not configured")
		return
	}
	claims, ok := auth.ClaimsFromContext(req.Context())
	if !ok {
		httpx.WriteError(w, req, http.StatusUnauthorized, "UNAUTHENTICATED", "authentication required")
		return
	}

	ownerID, filename, key, valid := extractStrictKYCKey(req)
	if !valid {
		httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "document not found")
		return
	}

	isOwner := strings.EqualFold(strings.TrimSpace(claims.UserID()), ownerID)
	canReviewShop := auth.HasCapability(claims, auth.CapShopsReview)
	if !isOwner && !canReviewShop {
		httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "not authorized to access this KYC document")
		return
	}

	// Non-owner reviewers may only read KYC files attached to an existing shop application.
	if !isOwner {
		if h.clients == nil || h.clients.User == nil {
			httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "user verification service unavailable")
			return
		}
		shopCtx, shopCancel := h.clients.OutgoingContext(req.Context())
		shopResp, shopErr := h.clients.User.GetShop(shopCtx, &userv1.GetShopRequest{OwnerUserId: ownerID})
		shopCancel()
		if shopErr != nil {
			if status.Code(shopErr) == codes.NotFound {
				httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "document not found")
				return
			}
			httpx.WriteGRPCError(w, req, shopErr)
			return
		}
		if shopResp.GetShop() == nil || !slices.Contains(shopResp.GetShop().GetKycDocKeys(), key) {
			httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "document not found")
			return
		}
	}

	storeCtx, cancel := context.WithTimeout(req.Context(), h.mediaOpTimeout())
	defer cancel()

	obj, err := h.mediaStore.Get(storeCtx, key)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "document not found")
			return
		}
		h.logMediaError(req, "get kyc document failed", key, err)
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "document storage temporarily unavailable")
		return
	}
	defer func() { _ = obj.Body.Close() }()

	disp := "inline"
	if req.URL.Query().Get("download") == "1" {
		disp = "attachment"
	}
	hdr := w.Header()
	hdr.Set("Content-Type", safeServedKYCContentType(obj.ContentType, key))
	hdr.Set("Content-Disposition", fmt.Sprintf("%s; filename=%q", disp, filename))
	hdr.Set("Cache-Control", kycDocPrivateCacheHeader)
	hdr.Set("Pragma", "no-cache")
	hdr.Set("X-Content-Type-Options", "nosniff")
	hdr.Set("Content-Security-Policy", mediaCSPHeader)
	if obj.ContentLength > 0 {
		hdr.Set("Content-Length", strconv.FormatInt(obj.ContentLength, 10))
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, obj.Body)
}

func extractStrictKYCKey(req *http.Request) (ownerID, filename, key string, ok bool) {
	if req == nil || req.URL == nil {
		return "", "", "", false
	}
	if req.URL.RawPath != "" && req.URL.RawPath != req.URL.Path {
		return "", "", "", false
	}
	ownerID = strings.TrimSpace(chi.URLParam(req, "owner_id"))
	filename = strings.TrimSpace(chi.URLParam(req, "filename"))
	if !mediaShopIDPattern.MatchString(ownerID) || !kycFilenamePattern.MatchString(filename) {
		return "", "", "", false
	}
	if _, err := uuid.Parse(ownerID); err != nil {
		return "", "", "", false
	}
	dot := strings.LastIndex(filename, ".")
	if dot <= 0 {
		return "", "", "", false
	}
	if _, err := uuid.Parse(filename[:dot]); err != nil {
		return "", "", "", false
	}
	return ownerID, filename, fmt.Sprintf("kyc/%s/%s", ownerID, filename), true
}

func parseAllowedKYCContentType(raw string) (string, bool) {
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
	case "application/pdf":
		return "application/pdf", true
	default:
		return "", false
	}
}

func detectAllowedKYCMIME(data []byte) string {
	switch {
	case len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF:
		return "image/jpeg"
	case len(data) >= 8 && bytes.Equal(data[:8], pngMagicBytes):
		return "image/png"
	case len(data) >= 12 &&
		(bytes.HasPrefix(data, pdfMagicPrefix1) || bytes.HasPrefix(data, pdfMagicPrefix2)) &&
		bytes.Contains(data, pdfEOFMarker):
		return "application/pdf"
	default:
		return ""
	}
}

func extForKYCMIME(mimeType string) string {
	switch mimeType {
	case "image/jpeg":
		return "jpg"
	case "image/png":
		return "png"
	case "application/pdf":
		return "pdf"
	default:
		return ""
	}
}

func safeServedKYCContentType(stored, key string) string {
	if mt, ok := parseAllowedKYCContentType(stored); ok {
		return mt
	}
	switch {
	case strings.HasSuffix(key, ".jpg"):
		return "image/jpeg"
	case strings.HasSuffix(key, ".png"):
		return "image/png"
	case strings.HasSuffix(key, ".pdf"):
		return "application/pdf"
	default:
		return "application/octet-stream"
	}
}
