package router

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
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
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type b3KYCUserClient struct {
	userv1.UserServiceClient
	mu             sync.Mutex
	shopsByOwner   map[string]*userv1.Shop
	lastRegRequest *userv1.RegisterShopRequest
}

func (c *b3KYCUserClient) GetShop(_ context.Context, in *userv1.GetShopRequest, _ ...grpc.CallOption) (*userv1.GetShopResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if sh, ok := c.shopsByOwner[in.GetOwnerUserId()]; ok {
		return &userv1.GetShopResponse{Shop: sh}, nil
	}
	return nil, status.Error(codes.NotFound, "shop not found")
}

func (c *b3KYCUserClient) RegisterShop(_ context.Context, in *userv1.RegisterShopRequest, _ ...grpc.CallOption) (*userv1.RegisterShopResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.lastRegRequest = in
	sh := &userv1.Shop{
		Id:                 uuid.NewString(),
		OwnerUserId:        in.GetUserId(),
		Name:               in.GetName(),
		PickupAddressId:    in.GetPickupAddressId(),
		ContactPhone:       in.GetContactPhone(),
		BusinessLicenseDoc: in.GetBusinessLicenseDoc(),
		KycDocKeys:         append([]string{}, in.GetKycDocKeys()...),
		Status:             userv1.ShopStatus_SHOP_STATUS_PENDING,
	}
	c.shopsByOwner[in.GetUserId()] = sh
	return &userv1.RegisterShopResponse{Shop: sh}, nil
}

type b3FixedRateLimiter struct {
	mu     sync.Mutex
	counts map[string]int
}

func (l *b3FixedRateLimiter) Allow(_ context.Context, key string, limit int, _ time.Duration) (middleware.RateLimitResult, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.counts == nil {
		l.counts = make(map[string]int)
	}
	l.counts[key]++
	if l.counts[key] > limit {
		return middleware.RateLimitResult{Allowed: false, Remaining: 0, RetryAfter: 30 * time.Second}, nil
	}
	return middleware.RateLimitResult{Allowed: true, Remaining: limit - l.counts[key]}, nil
}

func makeSamplePNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	img.Set(0, 0, color.RGBA{R: 255, G: 0, B: 0, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	return buf.Bytes()
}

func makeSampleJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg.Encode: %v", err)
	}
	return buf.Bytes()
}

func TestB3_PrivateKYCDocumentUploadAndDownloadSecurity(t *testing.T) {
	authMgr, err := authtest.NewManager("b3-kyc-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	ownerID := uuid.NewString()
	otherBuyerID := uuid.NewString()
	activeOwnerID := uuid.NewString()
	suspendedOwnerID := uuid.NewString()

	ownerTok, _, _, _ := authMgr.SignAccessToken(ownerID, "buyer", "")
	otherBuyerTok, _, _, _ := authMgr.SignAccessToken(otherBuyerID, "buyer", "")
	activeOwnerTok, _, _, _ := authMgr.SignAccessToken(activeOwnerID, "seller", uuid.NewString())
	suspendedOwnerTok, _, _, _ := authMgr.SignAccessToken(suspendedOwnerID, "seller", uuid.NewString())
	moderatorTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), "moderator", "")
	cskhTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), "cskh", "")

	mediaStore := newMemMediaStore()
	privateMediaStore := newMemMediaStore()
	uc := &b3KYCUserClient{
		shopsByOwner: map[string]*userv1.Shop{
			activeOwnerID: {
				Id:          uuid.NewString(),
				OwnerUserId: activeOwnerID,
				Status:      userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			},
			suspendedOwnerID: {
				Id:          uuid.NewString(),
				OwnerUserId: suspendedOwnerID,
				Status:      userv1.ShopStatus_SHOP_STATUS_SUSPENDED,
			},
		},
	}
	rl := &b3FixedRateLimiter{}

	h := New(Dependencies{
		ServiceName:         "gateway-b3-test",
		AuthManager:         authMgr,
		Clients:             &clients.Clients{User: uc, Timeout: 5 * time.Second},
		MediaStore:          mediaStore,
		PrivateMediaStore:   privateMediaStore,
		RateLimiter:         rl,
		RateLimitIPPerMin:   1000,
		RateLimitUserPerMin: 1000,
		Logger:              logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	samplePDF := []byte("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n")
	samplePNG := makeSamplePNG(t)
	sampleJPG := makeSampleJPEG(t)

	upload := func(tok, ct string, data []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/shops/kyc-documents", bytes.NewReader(data))
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		if ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// 1. Unauthenticated upload rejected with 401.
	if rec := upload("", "application/pdf", samplePDF); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauth upload: want 401, got %d", rec.Code)
	}

	// 2. Active & suspended shops cannot upload onboarding KYC docs (409).
	if rec := upload(activeOwnerTok, "application/pdf", samplePDF); rec.Code != http.StatusConflict {
		t.Fatalf("active shop upload: want 409, got %d body=%s", rec.Code, rec.Body.String())
	}
	if rec := upload(suspendedOwnerTok, "application/pdf", samplePDF); rec.Code != http.StatusConflict {
		t.Fatalf("suspended shop upload: want 409, got %d body=%s", rec.Code, rec.Body.String())
	}

	// 3. Unsupported type (SVG/WebP) and MIME spoofing rejected with 415.
	if rec := upload(ownerTok, "image/svg+xml", []byte("<svg></svg>")); rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("svg upload: want 415, got %d", rec.Code)
	}
	if rec := upload(ownerTok, "application/pdf", []byte("<html>not a pdf</html>")); rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("fake pdf upload: want 415, got %d", rec.Code)
	}
	if rec := upload(ownerTok, "image/jpeg", samplePDF); rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("mime mismatch upload: want 415, got %d", rec.Code)
	}

	// 4. Oversized (> 5 MiB) rejected with 413.
	tooBig := make([]byte, kycDocMaxUploadBytes+1)
	copy(tooBig, samplePDF)
	if rec := upload(ownerTok, "application/pdf", tooBig); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized upload: want 413, got %d body=%s", rec.Code, rec.Body.String())
	}

	// 5. Buyer (no shop yet) uploads valid PDF, PNG, JPEG -> 201 with private key.
	pdfRec := upload(ownerTok, "application/pdf", samplePDF)
	if pdfRec.Code != http.StatusCreated {
		t.Fatalf("pdf upload: want 201, got %d body=%s", pdfRec.Code, pdfRec.Body.String())
	}
	var pdfResp struct {
		Document kycDocumentUploadDTO `json:"document"`
	}
	if err := json.Unmarshal(pdfRec.Body.Bytes(), &pdfResp); err != nil {
		t.Fatalf("decode pdf response: %v", err)
	}
	if !strings.HasPrefix(pdfResp.Document.Key, "kyc/"+ownerID+"/") || !strings.HasSuffix(pdfResp.Document.Key, ".pdf") {
		t.Fatalf("unexpected kyc pdf key: %q", pdfResp.Document.Key)
	}
	if rec := upload(ownerTok, "image/png", samplePNG); rec.Code != http.StatusCreated {
		t.Fatalf("png upload: want 201, got %d body=%s", rec.Code, rec.Body.String())
	}
	if rec := upload(ownerTok, "image/jpeg", sampleJPG); rec.Code != http.StatusCreated {
		t.Fatalf("jpg upload: want 201, got %d body=%s", rec.Code, rec.Body.String())
	}

	// 6. CRITICAL PRIVACY: public /media/<key> MUST NEVER serve private KYC documents (404).
	pubReq := httptest.NewRequest(http.MethodGet, "/media/"+pdfResp.Document.Key, nil)
	pubRec := httptest.NewRecorder()
	h.ServeHTTP(pubRec, pubReq)
	if pubRec.Code != http.StatusNotFound {
		t.Fatalf("public /media/ serving private KYC key MUST be 404, got %d", pubRec.Code)
	}

	// 7. Private download route RBAC & privacy headers.
	getDoc := func(path, tok string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	dlPath := pdfResp.Document.DownloadPath
	if rec := getDoc(dlPath, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauth kyc download: want 401, got %d", rec.Code)
	}
	if rec := getDoc(dlPath, otherBuyerTok); rec.Code != http.StatusForbidden {
		t.Fatalf("other buyer kyc download: want 403, got %d", rec.Code)
	}
	if rec := getDoc(dlPath, cskhTok); rec.Code != http.StatusForbidden {
		t.Fatalf("cskh (without shops.review) kyc download: want 403, got %d", rec.Code)
	}
	// Owner can preview their own uploaded doc before submitting shop registration.
	ownerDL := getDoc(dlPath, ownerTok)
	if ownerDL.Code != http.StatusOK {
		t.Fatalf("owner kyc download: want 200, got %d body=%s", ownerDL.Code, ownerDL.Body.String())
	}
	if ownerDL.Header().Get("Cache-Control") != kycDocPrivateCacheHeader || ownerDL.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing private security headers: cache=%q nosniff=%q", ownerDL.Header().Get("Cache-Control"), ownerDL.Header().Get("X-Content-Type-Options"))
	}
	if !bytes.Equal(ownerDL.Body.Bytes(), samplePDF) {
		t.Fatalf("owner downloaded PDF bytes mismatch")
	}
	// Moderator (has shops.review) cannot read unattached draft file before shop registration (404).
	if rec := getDoc(dlPath, moderatorTok); rec.Code != http.StatusNotFound {
		t.Fatalf("moderator before shop submission: want 404, got %d", rec.Code)
	}

	// 8. Register shop with kyc_doc_keys -> forwarded to UserService & returned in shop DTO; moderator can now view!
	regBody, _ := json.Marshal(map[string]any{
		"name":              "Cua Hang KYC Test",
		"pickup_address_id": uuid.NewString(),
		"contact_phone":     "0901234567",
		"kyc_doc_keys":      []string{pdfResp.Document.Key},
	})
	regReq := httptest.NewRequest(http.MethodPost, "/api/v1/shops/register", bytes.NewReader(regBody))
	regReq.Header.Set("Authorization", "Bearer "+ownerTok)
	regReq.Header.Set("Content-Type", "application/json")
	regRec := httptest.NewRecorder()
	h.ServeHTTP(regRec, regReq)
	if regRec.Code != http.StatusCreated {
		t.Fatalf("RegisterShop with kyc_doc_keys: want 201, got %d body=%s", regRec.Code, regRec.Body.String())
	}
	if uc.lastRegRequest == nil || len(uc.lastRegRequest.GetKycDocKeys()) != 1 || uc.lastRegRequest.GetKycDocKeys()[0] != pdfResp.Document.Key {
		t.Fatalf("RegisterShop did not forward kyc_doc_keys: %+v", uc.lastRegRequest)
	}

	// Moderator (shops.review) can now download the attached KYC PDF.
	modDL := getDoc(dlPath, moderatorTok)
	if modDL.Code != http.StatusOK || modDL.Header().Get("Cache-Control") != kycDocPrivateCacheHeader || !bytes.Equal(modDL.Body.Bytes(), samplePDF) {
		t.Fatalf("moderator download attached kyc doc: code=%d cache=%q", modDL.Code, modDL.Header().Get("Cache-Control"))
	}

	// 9. Per-user KYC upload rate limit returns 429 after 10 attempts/min.
	rateUserID := uuid.NewString()
	rateUserTok, _, _, _ := authMgr.SignAccessToken(rateUserID, "buyer", "")
	for i := 0; i < kycDocUploadRatePerMin; i++ {
		if rec := upload(rateUserTok, "application/pdf", samplePDF); rec.Code != http.StatusCreated {
			t.Fatalf("upload %d within rate limit: want 201, got %d", i+1, rec.Code)
		}
	}
	limitedRec := upload(rateUserTok, "application/pdf", samplePDF)
	if limitedRec.Code != http.StatusTooManyRequests || limitedRec.Header().Get("Retry-After") == "" {
		t.Fatalf("11th upload should be rate limited 429 with Retry-After, got code=%d retry=%q", limitedRec.Code, limitedRec.Header().Get("Retry-After"))
	}
}
