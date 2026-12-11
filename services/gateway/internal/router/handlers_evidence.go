package router

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/storage"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

const (
	evidenceUploadRatePerMin   = 10
	evidenceUploadDailyLimit   = 30
	evidenceUploadDailyWindow  = 24 * time.Hour
	evidencePrivateCacheHeader = "private, no-store"
	evidenceMultipartOverhead  = 64 << 10 // 64 KiB multipart framing overhead
)

var (
	evidenceFilenamePattern = regexp.MustCompile(`^[0-9a-f]{64}\.(jpg|png|webp)$`)
	evidenceFullKeyPattern  = regexp.MustCompile(`^evidence/[0-9a-f-]{36}/[0-9a-f]{64}\.(jpg|png|webp)$`)
)

type orderEvidenceUploadDTO struct {
	Key          string `json:"key"`
	ContentType  string `json:"content_type"`
	Bytes        int64  `json:"bytes"`
	DownloadPath string `json:"download_path"`
}

func isOrderEvidenceUploadPath(p string) bool {
	if !strings.HasPrefix(p, "/api/v1/orders/") || !strings.HasSuffix(p, "/evidence") {
		return false
	}
	mid := strings.TrimSuffix(strings.TrimPrefix(p, "/api/v1/orders/"), "/evidence")
	return mid != "" && !strings.Contains(mid, "/")
}

// handleUploadOrderEvidence uploads a private return/dispute evidence image (JPEG, PNG, or WebP, <= 5 MiB)
// for the buyer owner of order {id}, stored strictly in the private S3 bucket under evidence/<order_id>/<sha256>.<ext>.
func (h *handler) handleUploadOrderEvidence(w http.ResponseWriter, req *http.Request) {
	if h.privateMediaStore == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "evidence storage not configured")
		return
	}
	if h.clients == nil || h.clients.Order == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "order verification service unavailable")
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

	rawOrderID := strings.TrimSpace(chi.URLParam(req, "id"))
	parsedOrderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid order id")
		return
	}
	orderID := parsedOrderID.String()

	// Dedicated per-user per-minute upload quota (fail-closed on Redis outage).
	if !h.allowFailClosedRateLimit(w, req, "rl:evidence_upload:"+userID, evidenceUploadRatePerMin, time.Minute,
		"evidence upload rate limit unavailable",
		"Bạn tải ảnh bằng chứng lên quá nhanh. Vui lòng thử lại sau.",
	) {
		return
	}

	// Verify caller is the buyer owner of order {id} forwarding the caller's JWT.
	orderCtx, orderCancel := h.clients.OutgoingContext(req.Context())
	orderResp, orderErr := h.clients.Order.GetOrder(orderCtx, &orderv1.GetOrderRequest{OrderId: orderID})
	orderCancel()
	if orderErr != nil {
		httpx.WriteGRPCError(w, req, orderErr)
		return
	}
	order := orderResp.GetOrder()
	if order == nil {
		httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "order not found")
		return
	}
	if !strings.EqualFold(strings.TrimSpace(order.GetBuyerId()), userID) {
		httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "only the buyer who placed the order can upload evidence")
		return
	}

	mt, _, ctErr := mime.ParseMediaType(strings.TrimSpace(req.Header.Get("Content-Type")))
	if ctErr != nil || !strings.EqualFold(strings.TrimSpace(mt), "multipart/form-data") {
		httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be multipart/form-data")
		return
	}
	if req.Body == nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "multipart body is required")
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

	req.Body = http.MaxBytesReader(w, req.Body, mediaMaxUploadBytes+evidenceMultipartOverhead)
	mr, mrErr := req.MultipartReader()
	if mrErr != nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid multipart form")
		return
	}

	var (
		data           []byte
		declaredPartCT string
		foundFile      bool
	)
	for {
		part, pErr := mr.NextPart()
		if errors.Is(pErr, io.EOF) {
			break
		}
		if pErr != nil {
			var maxErr *http.MaxBytesError
			if errors.As(pErr, &maxErr) {
				httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "image exceeds 5 MB limit")
				return
			}
			httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "failed to read multipart upload")
			return
		}
		if part.FormName() != "file" {
			_ = part.Close()
			continue
		}
		foundFile = true
		declaredPartCT = strings.TrimSpace(part.Header.Get("Content-Type"))
		buf, readErr := io.ReadAll(io.LimitReader(part, mediaMaxUploadBytes+1))
		_ = part.Close()
		if readErr != nil {
			var maxErr *http.MaxBytesError
			if errors.As(readErr, &maxErr) {
				httpx.WriteError(w, req, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "image exceeds 5 MB limit")
				return
			}
			httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "failed to read image file")
			return
		}
		data = buf
		break
	}
	if !foundFile {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "file field is required")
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
	if detectedMIME == "" {
		httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "only image/jpeg, image/png, and image/webp are supported")
		return
	}
	if declaredPartCT != "" {
		partMT, _, parseErr := mime.ParseMediaType(declaredPartCT)
		if parseErr != nil {
			httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "invalid part content type")
			return
		}
		lowerMT := strings.ToLower(strings.TrimSpace(partMT))
		if lowerMT != "application/octet-stream" {
			allowedCT, okCT := parseAllowedImageContentType(lowerMT)
			if !okCT || allowedCT != detectedMIME {
				httpx.WriteError(w, req, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "file content does not match allowed image type")
				return
			}
		}
	}

	imgCfg, cfgErr := decodeAllowedImageConfig(detectedMIME, data)
	if cfgErr != nil {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid or corrupted image")
		return
	}
	if dimErr := validateImageDimensions(imgCfg.Width, imgCfg.Height); dimErr != "" {
		httpx.WriteError(w, req, http.StatusBadRequest, "INVALID_ARGUMENT", dimErr)
		return
	}

	cleanData, width, height, sanErr := sanitizeUploadedImage(detectedMIME, data)
	if sanErr != nil {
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

	// Dedicated per-user 24-hour evidence upload quota (30/24h, fail-closed on Redis outage).
	if !h.allowFailClosedRateLimit(w, req, "rl:evidence_upload_24h:"+userID, evidenceUploadDailyLimit, evidenceUploadDailyWindow,
		"evidence upload daily quota unavailable",
		"Bạn đã vượt hạn mức tải lên 30 ảnh bằng chứng trong 24 giờ. Vui lòng thử lại sau.",
	) {
		return
	}

	sum := sha256.Sum256(cleanData)
	hashHex := hex.EncodeToString(sum[:])
	filename := fmt.Sprintf("%s.%s", hashHex, extForImageMIME(detectedMIME))
	key := fmt.Sprintf("evidence/%s/%s", orderID, filename)

	storeCtx, cancel := context.WithTimeout(req.Context(), h.mediaOpTimeout())
	defer cancel()

	_, headErr := h.privateMediaStore.Head(storeCtx, key)
	if headErr != nil {
		if !errors.Is(headErr, storage.ErrNotFound) {
			h.logMediaError(req, "head evidence object failed", key, headErr)
			httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "evidence storage temporarily unavailable")
			return
		}
		if _, putErr := h.privateMediaStore.Put(storeCtx, key, bytes.NewReader(cleanData), int64(len(cleanData)), detectedMIME); putErr != nil {
			h.logMediaError(req, "put evidence object failed", key, putErr)
			httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "evidence storage temporarily unavailable")
			return
		}
	}

	httpx.WriteJSON(w, http.StatusCreated, orderEvidenceUploadDTO{
		Key:          key,
		ContentType:  detectedMIME,
		Bytes:        int64(len(cleanData)),
		DownloadPath: fmt.Sprintf("/api/v1/orders/%s/evidence/%s", orderID, filename),
	})
}

// handleGetOrderEvidence streams a private order evidence image exclusively to the buyer owner,
// owning shop seller, or internal staff holding returns.read (verified via OrderService.GetOrder).
func (h *handler) handleGetOrderEvidence(w http.ResponseWriter, req *http.Request) {
	if h.privateMediaStore == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "evidence storage not configured")
		return
	}
	if h.clients == nil || h.clients.Order == nil {
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "order verification service unavailable")
		return
	}

	claims, ok := auth.ClaimsFromContext(req.Context())
	if !ok {
		httpx.WriteError(w, req, http.StatusUnauthorized, "UNAUTHENTICATED", "authentication required")
		return
	}

	orderID, name, key, valid := extractStrictEvidenceKey(req)
	if !valid {
		httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "evidence not found")
		return
	}

	orderCtx, orderCancel := h.clients.OutgoingContext(req.Context())
	orderResp, orderErr := h.clients.Order.GetOrder(orderCtx, &orderv1.GetOrderRequest{OrderId: orderID})
	orderCancel()
	if orderErr != nil {
		httpx.WriteGRPCError(w, req, orderErr)
		return
	}
	order := orderResp.GetOrder()
	if order == nil {
		httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "evidence not found")
		return
	}

	isBuyer := strings.EqualFold(strings.TrimSpace(order.GetBuyerId()), strings.TrimSpace(claims.UserID()))
	isShopSeller := claims.Role == auth.RoleSeller &&
		strings.TrimSpace(claims.ShopID) != "" &&
		strings.EqualFold(strings.TrimSpace(order.GetShopId()), strings.TrimSpace(claims.ShopID))
	canReadReturns := auth.HasCapability(claims, auth.CapReturnsRead)
	if !isBuyer && !isShopSeller && !canReadReturns {
		httpx.WriteError(w, req, http.StatusForbidden, "PERMISSION_DENIED", "not authorized to access this order evidence")
		return
	}

	storeCtx, cancel := context.WithTimeout(req.Context(), h.mediaOpTimeout())
	defer cancel()

	obj, err := h.privateMediaStore.Get(storeCtx, key)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			httpx.WriteError(w, req, http.StatusNotFound, "NOT_FOUND", "evidence not found")
			return
		}
		h.logMediaError(req, "get evidence object failed", key, err)
		httpx.WriteError(w, req, http.StatusServiceUnavailable, "UNAVAILABLE", "evidence storage temporarily unavailable")
		return
	}
	defer func() { _ = obj.Body.Close() }()

	servedMIME := safeServedImageContentType(obj.ContentType, key)
	hdr := w.Header()
	hdr.Set("Content-Type", servedMIME)
	hdr.Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", name))
	hdr.Set("Cache-Control", evidencePrivateCacheHeader)
	hdr.Set("Pragma", "no-cache")
	hdr.Set("X-Content-Type-Options", "nosniff")
	hdr.Set("Content-Security-Policy", mediaCSPHeader)
	if obj.ContentLength > 0 {
		hdr.Set("Content-Length", strconv.FormatInt(obj.ContentLength, 10))
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, obj.Body)
}

func extractStrictEvidenceKey(req *http.Request) (orderID, name, key string, ok bool) {
	if req == nil || req.URL == nil {
		return "", "", "", false
	}
	if req.URL.RawPath != "" && req.URL.RawPath != req.URL.Path {
		return "", "", "", false
	}
	orderID = strings.TrimSpace(chi.URLParam(req, "id"))
	name = strings.TrimSpace(chi.URLParam(req, "name"))
	if !mediaShopIDPattern.MatchString(orderID) || !evidenceFilenamePattern.MatchString(name) {
		return "", "", "", false
	}
	if _, err := uuid.Parse(orderID); err != nil {
		return "", "", "", false
	}
	return orderID, name, fmt.Sprintf("evidence/%s/%s", orderID, name), true
}

// validateEvidenceKeysForOrder verifies every key strictly matches evidence/<order_id>/<64-hex>.(jpg|png|webp).
func validateEvidenceKeysForOrder(orderID string, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	parsedOrderID, err := uuid.Parse(strings.TrimSpace(orderID))
	if err != nil {
		return errors.New("invalid order id for evidence_keys")
	}
	prefix := "evidence/" + parsedOrderID.String() + "/"
	for _, k := range keys {
		if !strings.HasPrefix(k, prefix) {
			return errors.New("evidence_keys must belong to this order (evidence/<order_id>/<sha256>.(jpg|png|webp))")
		}
		name := strings.TrimPrefix(k, prefix)
		if !evidenceFilenamePattern.MatchString(name) {
			return errors.New("evidence_keys must match evidence/<order_id>/<sha256>.(jpg|png|webp)")
		}
	}
	return nil
}

// validateEvidenceKeysForReturn resolves the owning order_id for returnRequestID and validates evidence_keys.
// When keys is empty, no extra RPC is made.
func (h *handler) validateEvidenceKeysForReturn(ctx context.Context, returnRequestID string, keys []string) (int, string, string, bool) {
	if len(keys) == 0 {
		return 0, "", "", true
	}
	for _, k := range keys {
		if !evidenceFullKeyPattern.MatchString(k) {
			return http.StatusBadRequest, "INVALID_ARGUMENT", "evidence_keys must match evidence/<order_id>/<sha256>.(jpg|png|webp)", false
		}
	}
	if h.clients == nil || h.clients.Order == nil {
		return http.StatusServiceUnavailable, "UNAVAILABLE", "order verification service unavailable", false
	}
	resp, err := h.clients.Order.GetReturnRequest(ctx, &orderv1.GetReturnRequestRequest{
		ReturnRequestId: returnRequestID,
	})
	if err != nil {
		httpStatus, code, msg := httpx.MapGRPCError(err)
		return httpStatus, code, msg, false
	}
	rr := resp.GetReturnRequest()
	if rr == nil || strings.TrimSpace(rr.GetOrderId()) == "" {
		return http.StatusNotFound, "NOT_FOUND", "return request not found", false
	}
	if err := validateEvidenceKeysForOrder(rr.GetOrderId(), keys); err != nil {
		return http.StatusBadRequest, "INVALID_ARGUMENT", err.Error(), false
	}
	return 0, "", "", true
}
