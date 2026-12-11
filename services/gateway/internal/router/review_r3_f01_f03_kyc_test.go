package router

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
)

type controllableKYCRateLimiter struct {
	mu      sync.Mutex
	counts  map[string]int
	errFor  map[string]error
	anyErr  error
	windows map[string]time.Duration
	limits  map[string]int
}

func (l *controllableKYCRateLimiter) Allow(_ context.Context, key string, limit int, window time.Duration) (middleware.RateLimitResult, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.counts == nil {
		l.counts = make(map[string]int)
	}
	if l.windows == nil {
		l.windows = make(map[string]time.Duration)
	}
	if l.limits == nil {
		l.limits = make(map[string]int)
	}
	l.windows[key] = window
	l.limits[key] = limit
	if l.anyErr != nil {
		return middleware.RateLimitResult{}, l.anyErr
	}
	for prefix, err := range l.errFor {
		if strings.HasPrefix(key, prefix) && err != nil {
			return middleware.RateLimitResult{}, err
		}
	}
	l.counts[key]++
	if l.counts[key] > limit {
		return middleware.RateLimitResult{Allowed: false, Remaining: 0, RetryAfter: time.Minute}, nil
	}
	return middleware.RateLimitResult{Allowed: true, Remaining: limit - l.counts[key]}, nil
}

func (l *controllableKYCRateLimiter) resetPrefix(prefix string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for k := range l.counts {
		if strings.HasPrefix(k, prefix) {
			delete(l.counts, k)
		}
	}
}

func TestReviewR3_F01_F03_KYCHardening(t *testing.T) {
	authMgr, err := authtest.NewManager("r3-kyc-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	pendingCleanOwner := uuid.NewString()
	pendingReqInfoOwner := uuid.NewString()
	rejectedOwner := uuid.NewString()
	quotaOwner := uuid.NewString()
	pdfOwner := uuid.NewString()

	tokFor := func(uid string) string {
		tok, _, _, sErr := authMgr.SignAccessToken(uid, "buyer", "")
		if sErr != nil {
			t.Fatalf("SignAccessToken: %v", sErr)
		}
		return tok
	}

	mediaStore := newMemMediaStore()
	privateMediaStore := newMemMediaStore()
	uc := &b3KYCUserClient{
		shopsByOwner: map[string]*userv1.Shop{
			pendingCleanOwner: {
				Id:              uuid.NewString(),
				OwnerUserId:     pendingCleanOwner,
				Status:          userv1.ShopStatus_SHOP_STATUS_PENDING,
				RejectionReason: "",
			},
			pendingReqInfoOwner: {
				Id:              uuid.NewString(),
				OwnerUserId:     pendingReqInfoOwner,
				Status:          userv1.ShopStatus_SHOP_STATUS_PENDING,
				RejectionReason: "Vui lòng bổ sung mặt sau CCCD",
			},
			rejectedOwner: {
				Id:              uuid.NewString(),
				OwnerUserId:     rejectedOwner,
				Status:          userv1.ShopStatus_SHOP_STATUS_REJECTED,
				RejectionReason: "Ảnh mờ",
			},
		},
	}
	rl := &controllableKYCRateLimiter{}

	h := New(Dependencies{
		ServiceName:         "gateway-r3-kyc",
		AuthManager:         authMgr,
		Clients:             &clients.Clients{User: uc, Timeout: 5 * time.Second},
		MediaStore:          mediaStore,
		PrivateMediaStore:   privateMediaStore,
		RateLimiter:         rl,
		RateLimitIPPerMin:   10000,
		RateLimitUserPerMin: 10000,
		Logger:              logger.New("gateway-r3-kyc", logger.WithWriter(io.Discard)),
	})

	samplePDF := []byte("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n")
	samplePNG := makeSamplePNG(t)

	upload := func(tok, ct string, data []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/shops/kyc-documents", bytes.NewReader(data))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("F01a_PendingShopEligibilityMatchesRegisterShop", func(t *testing.T) {
		// PENDING without rejection_reason -> 409 Conflict.
		if rec := upload(tokFor(pendingCleanOwner), "application/pdf", samplePDF); rec.Code != http.StatusConflict {
			t.Fatalf("F-01a: PENDING with empty rejection_reason must be 409, got %d (%s)", rec.Code, rec.Body.String())
		}
		// PENDING with rejection_reason (REQUEST_INFO) -> 201 Created.
		if rec := upload(tokFor(pendingReqInfoOwner), "application/pdf", samplePDF); rec.Code != http.StatusCreated {
			t.Fatalf("F-01a: PENDING with rejection_reason must be 201, got %d (%s)", rec.Code, rec.Body.String())
		}
		// REJECTED -> 201 Created.
		if rec := upload(tokFor(rejectedOwner), "application/pdf", samplePDF); rec.Code != http.StatusCreated {
			t.Fatalf("F-01a: REJECTED shop must be 201, got %d (%s)", rec.Code, rec.Body.String())
		}
	})

	t.Run("F01b_RateLimitFailClosedOnRedisError", func(t *testing.T) {
		rl.mu.Lock()
		rl.errFor = map[string]error{"rl:kyc_upload:": errors.New("redis down")}
		rl.mu.Unlock()
		defer func() {
			rl.mu.Lock()
			rl.errFor = nil
			rl.mu.Unlock()
		}()

		beforeObjs := len(privateMediaStore.objects)
		rec := upload(tokFor(pdfOwner), "application/pdf", samplePDF)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("F-01b: Redis error on KYC per-min rate limit must fail-closed 503, got %d (%s)", rec.Code, rec.Body.String())
		}
		if len(privateMediaStore.objects) != beforeObjs {
			t.Fatalf("F-01b: file must not be written when rate limit fails closed")
		}

		// Also fail-closed when 24h quota Redis key errors.
		rl.mu.Lock()
		rl.errFor = map[string]error{"rl:kyc_upload_24h:": errors.New("redis 24h quota down")}
		rl.mu.Unlock()
		rec24 := upload(tokFor(pdfOwner), "application/pdf", samplePDF)
		if rec24.Code != http.StatusServiceUnavailable {
			t.Fatalf("F-01b: Redis error on KYC 24h quota must fail-closed 503, got %d (%s)", rec24.Code, rec24.Body.String())
		}
	})

	t.Run("F01c_DailyQuota20FilesPer24h", func(t *testing.T) {
		tok := tokFor(quotaOwner)
		for i := 0; i < 20; i++ {
			if i > 0 && i%10 == 0 {
				// Simulate 1-minute burst window advancing while 24h quota persists.
				rl.resetPrefix("rl:kyc_upload:" + quotaOwner)
			}
			rec := upload(tok, "image/png", samplePNG)
			if rec.Code != http.StatusCreated {
				t.Fatalf("F-01c: upload %d/20 should succeed, got %d (%s)", i+1, rec.Code, rec.Body.String())
			}
		}
		// Reset per-minute window again; 21st upload within 24h MUST fail with 429.
		rl.resetPrefix("rl:kyc_upload:" + quotaOwner)
		rec21 := upload(tok, "image/png", samplePNG)
		if rec21.Code != http.StatusTooManyRequests {
			t.Fatalf("F-01c: 21st upload in 24h must be 429, got %d (%s)", rec21.Code, rec21.Body.String())
		}
		if rec21.Header().Get("Retry-After") == "" {
			t.Fatalf("F-01c: 429 response must include Retry-After header")
		}
	})

	t.Run("F03_PDFEOFTailAndActiveTokensAndAttachmentDisposition", func(t *testing.T) {
		tok := tokFor(pdfOwner)
		rl.resetPrefix("rl:kyc_upload:" + pdfOwner)
		rl.resetPrefix("rl:kyc_upload_24h:" + pdfOwner)

		// 1. Polyglot PDF where %%EOF is NOT in the last 1024 bytes -> rejected (415).
		polyglot := append([]byte("%PDF-1.4\n%%EOF\n"), bytes.Repeat([]byte("A"), 2048)...)
		if rec := upload(tok, "application/pdf", polyglot); rec.Code != http.StatusUnsupportedMediaType {
			t.Fatalf("F-03: PDF with %%EOF outside last 1024 bytes must be rejected 415, got %d (%s)", rec.Code, rec.Body.String())
		}

		// 2. PDF containing any forbidden active token -> rejected (400).
		forbidden := []string{"/JavaScript", "/JS", "/OpenAction", "/AA", "/Launch", "/EmbeddedFile", "/RichMedia"}
		for _, token := range forbidden {
			rl.resetPrefix("rl:kyc_upload:" + pdfOwner)
			badPDF := []byte("%PDF-1.7\n1 0 obj\n<< " + token + " (evil) >>\nendobj\n%%EOF\n")
			rec := upload(tok, "application/pdf", badPDF)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("F-03: PDF containing %s must be rejected 400, got %d (%s)", token, rec.Code, rec.Body.String())
			}
		}

		// 3. Valid PDF uploads cleanly and is served with Content-Disposition: attachment (even without ?download=1).
		rl.resetPrefix("rl:kyc_upload:" + pdfOwner)
		pdfRec := upload(tok, "application/pdf", samplePDF)
		if pdfRec.Code != http.StatusCreated {
			t.Fatalf("valid PDF upload: want 201, got %d (%s)", pdfRec.Code, pdfRec.Body.String())
		}
		var pdfDTO struct {
			Document kycDocumentUploadDTO `json:"document"`
		}
		if err := json.Unmarshal(pdfRec.Body.Bytes(), &pdfDTO); err != nil {
			t.Fatalf("decode pdf DTO: %v", err)
		}
		dlReq := httptest.NewRequest(http.MethodGet, pdfDTO.Document.DownloadPath, nil)
		dlReq.Header.Set("Authorization", "Bearer "+tok)
		dlRec := httptest.NewRecorder()
		h.ServeHTTP(dlRec, dlReq)
		if dlRec.Code != http.StatusOK {
			t.Fatalf("GET KYC PDF: want 200, got %d", dlRec.Code)
		}
		cd := dlRec.Header().Get("Content-Disposition")
		if !strings.HasPrefix(cd, "attachment;") {
			t.Fatalf("F-03: KYC PDF must be served with Content-Disposition: attachment, got %q", cd)
		}

		// 4. Sanitized PNG still serves inline when ?download=1 is not set.
		pngRec := upload(tok, "image/png", samplePNG)
		if pngRec.Code != http.StatusCreated {
			t.Fatalf("valid PNG upload: want 201, got %d (%s)", pngRec.Code, pngRec.Body.String())
		}
		var pngDTO struct {
			Document kycDocumentUploadDTO `json:"document"`
		}
		if err := json.Unmarshal(pngRec.Body.Bytes(), &pngDTO); err != nil {
			t.Fatalf("decode png DTO: %v", err)
		}
		imgReq := httptest.NewRequest(http.MethodGet, pngDTO.Document.DownloadPath, nil)
		imgReq.Header.Set("Authorization", "Bearer "+tok)
		imgRec := httptest.NewRecorder()
		h.ServeHTTP(imgRec, imgReq)
		if imgRec.Code != http.StatusOK || !strings.HasPrefix(imgRec.Header().Get("Content-Disposition"), "inline;") {
			t.Fatalf("sanitized KYC PNG should serve inline by default, got code=%d cd=%q", imgRec.Code, imgRec.Header().Get("Content-Disposition"))
		}
	})
}
