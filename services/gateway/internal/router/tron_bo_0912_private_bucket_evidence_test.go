package router

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type tbEvidenceOrderClient struct {
	orderv1.OrderServiceClient
	mu                    sync.Mutex
	orders                map[string]*orderv1.Order
	returns               map[string]*orderv1.ReturnRequest
	lastRequestReturn     *orderv1.RequestReturnRequest
	lastEscalateReturn    *orderv1.EscalateReturnRequest
	lastAddReturnEvidence *orderv1.AddReturnEvidenceRequest
	lastRespondReturn     *orderv1.RespondReturnRequest
	lastDisputeReturn     *orderv1.DisputeReturnGoodsRequest
	rpcMutationCalls      int
}

func (c *tbEvidenceOrderClient) GetOrder(_ context.Context, in *orderv1.GetOrderRequest, _ ...grpc.CallOption) (*orderv1.GetOrderResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	ord, ok := c.orders[in.GetOrderId()]
	if !ok {
		return nil, status.Error(codes.NotFound, "order not found")
	}
	return &orderv1.GetOrderResponse{Order: ord}, nil
}

func (c *tbEvidenceOrderClient) GetReturnRequest(_ context.Context, in *orderv1.GetReturnRequestRequest, _ ...grpc.CallOption) (*orderv1.GetReturnRequestResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	rr, ok := c.returns[in.GetReturnRequestId()]
	if !ok {
		return nil, status.Error(codes.NotFound, "return request not found")
	}
	return &orderv1.GetReturnRequestResponse{ReturnRequest: rr}, nil
}

func (c *tbEvidenceOrderClient) RequestReturn(_ context.Context, in *orderv1.RequestReturnRequest, _ ...grpc.CallOption) (*orderv1.RequestReturnResponse, error) {
	c.mu.Lock()
	c.lastRequestReturn = in
	c.rpcMutationCalls++
	c.mu.Unlock()
	return &orderv1.RequestReturnResponse{
		Order:           &orderv1.Order{Id: in.GetOrderId()},
		ReturnRequestId: "ret-created",
	}, nil
}

func (c *tbEvidenceOrderClient) EscalateReturn(_ context.Context, in *orderv1.EscalateReturnRequest, _ ...grpc.CallOption) (*orderv1.EscalateReturnResponse, error) {
	c.mu.Lock()
	c.lastEscalateReturn = in
	c.rpcMutationCalls++
	c.mu.Unlock()
	return &orderv1.EscalateReturnResponse{ReturnRequest: &orderv1.ReturnRequest{Id: in.GetReturnRequestId(), EvidenceKeys: in.GetEvidenceKeys()}}, nil
}

func (c *tbEvidenceOrderClient) AddReturnEvidence(_ context.Context, in *orderv1.AddReturnEvidenceRequest, _ ...grpc.CallOption) (*orderv1.AddReturnEvidenceResponse, error) {
	c.mu.Lock()
	c.lastAddReturnEvidence = in
	c.rpcMutationCalls++
	c.mu.Unlock()
	return &orderv1.AddReturnEvidenceResponse{ReturnRequest: &orderv1.ReturnRequest{Id: in.GetReturnRequestId(), EvidenceKeys: in.GetEvidenceKeys()}}, nil
}

func (c *tbEvidenceOrderClient) RespondReturn(_ context.Context, in *orderv1.RespondReturnRequest, _ ...grpc.CallOption) (*orderv1.RespondReturnResponse, error) {
	c.mu.Lock()
	c.lastRespondReturn = in
	c.rpcMutationCalls++
	c.mu.Unlock()
	return &orderv1.RespondReturnResponse{ReturnRequest: &orderv1.ReturnRequest{Id: in.GetReturnRequestId(), SellerEvidenceKeys: in.GetEvidenceKeys()}}, nil
}

func (c *tbEvidenceOrderClient) DisputeReturnGoods(_ context.Context, in *orderv1.DisputeReturnGoodsRequest, _ ...grpc.CallOption) (*orderv1.DisputeReturnGoodsResponse, error) {
	c.mu.Lock()
	c.lastDisputeReturn = in
	c.rpcMutationCalls++
	c.mu.Unlock()
	return &orderv1.DisputeReturnGoodsResponse{ReturnRequest: &orderv1.ReturnRequest{Id: in.GetReturnRequestId(), SellerEvidenceKeys: in.GetEvidenceKeys()}}, nil
}

func TestF02_KYCPrivateBucketIsolationAndLegacyFallback(t *testing.T) {
	authMgr, err := authtest.NewManager("f02-private-bucket-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	ownerID := uuid.NewString()
	ownerTok, _, _, _ := authMgr.SignAccessToken(ownerID, auth.RoleBuyer, "")

	publicStore := newMemMediaStore()
	privateStore := newMemMediaStore()
	uc := &b3KYCUserClient{shopsByOwner: map[string]*userv1.Shop{}}
	rl := &controllableKYCRateLimiter{}

	h := New(Dependencies{
		ServiceName:         "gateway-f02-test",
		AuthManager:         authMgr,
		Clients:             &clients.Clients{User: uc, Timeout: 5 * time.Second},
		MediaStore:          publicStore,
		PrivateMediaStore:   privateStore,
		RateLimiter:         rl,
		RateLimitIPPerMin:   1000,
		RateLimitUserPerMin: 1000,
		Logger:              logger.New("gateway-f02-test", logger.WithWriter(io.Discard)),
	})

	// 1. New KYC upload writes ONLY to private bucket; public bucket stays empty.
	samplePNG := makeSamplePNG(t)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/shops/kyc-documents", bytes.NewReader(samplePNG))
	req.Header.Set("Authorization", "Bearer "+ownerTok)
	req.Header.Set("Content-Type", "image/png")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("KYC upload want 201, got %d (%s)", rec.Code, rec.Body.String())
	}
	var upResp struct {
		Document kycDocumentUploadDTO `json:"document"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &upResp); err != nil {
		t.Fatalf("decode KYC upload: %v", err)
	}
	if len(privateStore.objects) != 1 {
		t.Fatalf("expected KYC file in private bucket, got %d objects", len(privateStore.objects))
	}
	if len(publicStore.objects) != 0 {
		t.Fatalf("KYC upload MUST NOT write to public bucket, got %d objects", len(publicStore.objects))
	}
	if _, exists := privateStore.objects[upResp.Document.Key]; !exists {
		t.Fatalf("expected key %q in private bucket", upResp.Document.Key)
	}

	// 2. Reading KYC fetches from private bucket.
	getReq := httptest.NewRequest(http.MethodGet, upResp.Document.DownloadPath, nil)
	getReq.Header.Set("Authorization", "Bearer "+ownerTok)
	getRec := httptest.NewRecorder()
	h.ServeHTTP(getRec, getReq)
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET KYC from private bucket: want 200, got %d (%s)", getRec.Code, getRec.Body.String())
	}

	// 3. Legacy KYC object stored ONLY in public bucket is readable via fallback on ErrNotFound.
	legacyFile := uuid.NewString() + ".pdf"
	legacyKey := fmt.Sprintf("kyc/%s/%s", ownerID, legacyFile)
	legacyBytes := []byte("%PDF-1.7\nlegacy\n%%EOF\n")
	_, _ = publicStore.Put(context.Background(), legacyKey, bytes.NewReader(legacyBytes), int64(len(legacyBytes)), "application/pdf")

	legacyReq := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/shops/kyc-documents/%s/%s", ownerID, legacyFile), nil)
	legacyReq.Header.Set("Authorization", "Bearer "+ownerTok)
	legacyRec := httptest.NewRecorder()
	h.ServeHTTP(legacyRec, legacyReq)
	if legacyRec.Code != http.StatusOK || !bytes.Equal(legacyRec.Body.Bytes(), legacyBytes) {
		t.Fatalf("legacy KYC fallback: want 200 with legacy bytes, got %d (%q)", legacyRec.Code, legacyRec.Body.String())
	}

	// 4. Non-NotFound error on private bucket returns 503 and does NOT fall back to public bucket.
	privateStore.getErr = errors.New("s3 private timeout")
	errReq := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/shops/kyc-documents/%s/%s", ownerID, legacyFile), nil)
	errReq.Header.Set("Authorization", "Bearer "+ownerTok)
	errRec := httptest.NewRecorder()
	h.ServeHTTP(errRec, errReq)
	privateStore.getErr = nil
	if errRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("private bucket outage must return 503, got %d (%s)", errRec.Code, errRec.Body.String())
	}

	// 5. Public /media/* MUST NEVER read private bucket — even for shops/<uuid>/<sha256>.png placed only in private bucket.
	fakeHash := strings.Repeat("a", 64)
	privShopKey := fmt.Sprintf("shops/%s/%s.png", uuid.NewString(), fakeHash)
	_, _ = privateStore.Put(context.Background(), privShopKey, bytes.NewReader(samplePNG), int64(len(samplePNG)), "image/png")

	for _, mediaPath := range []string{
		"/media/" + upResp.Document.Key,
		"/media/" + privShopKey,
		"/media/evidence/" + uuid.NewString() + "/" + fakeHash + ".jpg",
	} {
		mReq := httptest.NewRequest(http.MethodGet, mediaPath, nil)
		mRec := httptest.NewRecorder()
		h.ServeHTTP(mRec, mReq)
		if mRec.Code != http.StatusNotFound {
			t.Fatalf("GET %s must never serve private bucket (want 404), got %d", mediaPath, mRec.Code)
		}
	}

	// 6. Missing PrivateMediaStore fails closed 503 on KYC upload (never falls back to public bucket).
	hNoPrivate := New(Dependencies{
		ServiceName:         "gateway-f02-nopriv",
		AuthManager:         authMgr,
		Clients:             &clients.Clients{User: uc, Timeout: 5 * time.Second},
		MediaStore:          publicStore,
		RateLimiter:         rl,
		RateLimitIPPerMin:   1000,
		RateLimitUserPerMin: 1000,
		Logger:              logger.New("gateway-f02-nopriv", logger.WithWriter(io.Discard)),
	})
	noPrivReq := httptest.NewRequest(http.MethodPost, "/api/v1/shops/kyc-documents", bytes.NewReader(samplePNG))
	noPrivReq.Header.Set("Authorization", "Bearer "+ownerTok)
	noPrivReq.Header.Set("Content-Type", "image/png")
	noPrivRec := httptest.NewRecorder()
	hNoPrivate.ServeHTTP(noPrivRec, noPrivReq)
	if noPrivRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("KYC upload without PrivateMediaStore must fail-closed 503, got %d", noPrivRec.Code)
	}
}

func makeMultipartImageRequest(t *testing.T, urlPath, token, fieldName, filename, partCT string, payload []byte) *http.Request {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	hdr := make(textproto.MIMEHeader)
	hdr.Set("Content-Disposition", fmt.Sprintf(`form-data; name=%q; filename=%q`, fieldName, filename))
	if partCT != "" {
		hdr.Set("Content-Type", partCT)
	}
	part, err := mw.CreatePart(hdr)
	if err != nil {
		t.Fatalf("CreatePart: %v", err)
	}
	if _, err := part.Write(payload); err != nil {
		t.Fatalf("part.Write: %v", err)
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("mw.Close: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, urlPath, &buf)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	return req
}

// makeJPEGWithEXIFMarker builds a valid JPEG containing an APP1 EXIF segment that should be stripped on upload.
func makeJPEGWithEXIFMarker(t *testing.T) []byte {
	t.Helper()
	base := makeSampleJPEG(t)
	exifPayload := []byte("Exif\x00\x00SECRET_GPS_COORDS_123456")
	segLen := len(exifPayload) + 2
	var out bytes.Buffer
	out.Write(base[:2]) // SOI 0xFFD8
	out.Write([]byte{0xFF, 0xE1, byte(segLen >> 8), byte(segLen)})
	out.Write(exifPayload)
	out.Write(base[2:])
	return out.Bytes()
}

func TestOrderEvidence_UploadDownloadQuotasAndValidation(t *testing.T) {
	authMgr, err := authtest.NewManager("evidence-test-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	buyerID := uuid.NewString()
	otherBuyerID := uuid.NewString()
	shopID := uuid.NewString()
	otherShopID := uuid.NewString()
	orderID := uuid.NewString()
	otherOrderID := uuid.NewString()
	returnID := uuid.NewString()

	buyerTok, _, _, _ := authMgr.SignAccessToken(buyerID, auth.RoleBuyer, "")
	otherBuyerTok, _, _, _ := authMgr.SignAccessToken(otherBuyerID, auth.RoleBuyer, "")
	sellerTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleSeller, shopID)
	otherSellerTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleSeller, otherShopID)
	cskhTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleCSKH, "")
	modTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleModerator, "")

	publicStore := newMemMediaStore()
	privateStore := newMemMediaStore()
	oc := &tbEvidenceOrderClient{
		orders: map[string]*orderv1.Order{
			orderID: {
				Id:      orderID,
				BuyerId: buyerID,
				ShopId:  shopID,
			},
			otherOrderID: {
				Id:      otherOrderID,
				BuyerId: otherBuyerID,
				ShopId:  otherShopID,
			},
		},
		returns: map[string]*orderv1.ReturnRequest{
			returnID: {
				Id:      returnID,
				OrderId: orderID,
				BuyerId: buyerID,
				ShopId:  shopID,
			},
		},
	}
	rl := &controllableKYCRateLimiter{}

	h := New(Dependencies{
		ServiceName:         "gateway-evidence-test",
		AuthManager:         authMgr,
		Clients:             &clients.Clients{Order: oc, Timeout: 5 * time.Second},
		MediaStore:          publicStore,
		PrivateMediaStore:   privateStore,
		RateLimiter:         rl,
		RateLimitIPPerMin:   10000,
		RateLimitUserPerMin: 10000,
		Logger:              logger.New("gateway-evidence-test", logger.WithWriter(io.Discard)),
	})

	// 1. Buyer uploads JPEG with EXIF -> 201, stored in private bucket, EXIF stripped, public bucket empty.
	jpegWithEXIF := makeJPEGWithEXIFMarker(t)
	upReq := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "proof.jpg", "image/jpeg", jpegWithEXIF)
	upRec := httptest.NewRecorder()
	h.ServeHTTP(upRec, upReq)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("POST evidence want 201, got %d (%s)", upRec.Code, upRec.Body.String())
	}
	var upDTO orderEvidenceUploadDTO
	if err := json.Unmarshal(upRec.Body.Bytes(), &upDTO); err != nil {
		t.Fatalf("decode evidence DTO: %v", err)
	}
	wantPrefix := "evidence/" + orderID + "/"
	if !strings.HasPrefix(upDTO.Key, wantPrefix) || !strings.HasSuffix(upDTO.Key, ".jpg") {
		t.Fatalf("unexpected evidence key %q", upDTO.Key)
	}
	if upDTO.ContentType != "image/jpeg" || upDTO.Bytes <= 0 {
		t.Fatalf("unexpected DTO metadata: %+v", upDTO)
	}
	if len(publicStore.objects) != 0 {
		t.Fatalf("evidence MUST NOT touch public bucket")
	}
	storedObj, exists := privateStore.objects[upDTO.Key]
	if !exists {
		t.Fatalf("evidence key %q not stored in private bucket", upDTO.Key)
	}
	if bytes.Contains(storedObj.data, []byte("SECRET_GPS_COORDS_123456")) {
		t.Fatalf("EXIF secret was not stripped from stored evidence image")
	}
	sum := sha256.Sum256(storedObj.data)
	expectedName := hex.EncodeToString(sum[:]) + ".jpg"
	if upDTO.DownloadPath != "/api/v1/orders/"+orderID+"/evidence/"+expectedName {
		t.Fatalf("unexpected download_path: want /api/v1/orders/%s/evidence/%s, got %q", orderID, expectedName, upDTO.DownloadPath)
	}

	// 2. Non-buyer (other buyer, seller, staff) cannot upload evidence -> 403.
	for name, tok := range map[string]string{
		"other_buyer": otherBuyerTok,
		"shop_seller": sellerTok,
		"cskh":        cskhTok,
	} {
		req := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", tok, "file", "proof.jpg", "image/jpeg", jpegWithEXIF)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("upload as %s: want 403, got %d (%s)", name, rec.Code, rec.Body.String())
		}
	}

	// 3. Reject non-multipart (415), disallowed file magic bytes (415), and >5 MiB (413).
	rawReq := httptest.NewRequest(http.MethodPost, "/api/v1/orders/"+orderID+"/evidence", bytes.NewReader(jpegWithEXIF))
	rawReq.Header.Set("Authorization", "Bearer "+buyerTok)
	rawReq.Header.Set("Content-Type", "image/jpeg")
	rawRec := httptest.NewRecorder()
	h.ServeHTTP(rawRec, rawReq)
	if rawRec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("non-multipart evidence upload: want 415, got %d", rawRec.Code)
	}

	svgReq := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "xss.svg", "image/svg+xml", []byte("<svg></svg>"))
	svgRec := httptest.NewRecorder()
	h.ServeHTTP(svgRec, svgReq)
	if svgRec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("SVG evidence upload: want 415, got %d", svgRec.Code)
	}

	bigPayload := make([]byte, mediaMaxUploadBytes+1024)
	copy(bigPayload, jpegWithEXIF)
	bigReq := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "huge.jpg", "image/jpeg", bigPayload)
	bigRec := httptest.NewRecorder()
	h.ServeHTTP(bigRec, bigReq)
	if bigRec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf(">5 MiB evidence upload: want 413, got %d (%s)", bigRec.Code, bigRec.Body.String())
	}

	// 4. GET /orders/{id}/evidence/{name}: buyer owner, shop seller, and CSKH (returns.read) -> 200 with security headers.
	for name, tok := range map[string]string{
		"buyer":  buyerTok,
		"seller": sellerTok,
		"cskh":   cskhTok,
	} {
		gReq := httptest.NewRequest(http.MethodGet, upDTO.DownloadPath, nil)
		gReq.Header.Set("Authorization", "Bearer "+tok)
		gRec := httptest.NewRecorder()
		h.ServeHTTP(gRec, gReq)
		if gRec.Code != http.StatusOK {
			t.Fatalf("GET evidence as %s: want 200, got %d (%s)", name, gRec.Code, gRec.Body.String())
		}
		if gRec.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("missing nosniff header for %s", name)
		}
		if gRec.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("unexpected Cache-Control for %s: %q", name, gRec.Header().Get("Cache-Control"))
		}
		if gRec.Header().Get("Content-Security-Policy") != mediaCSPHeader {
			t.Fatalf("missing strict CSP header for %s", name)
		}
		if !bytes.Equal(gRec.Body.Bytes(), storedObj.data) {
			t.Fatalf("body mismatch for %s", name)
		}
	}

	// 5. GET evidence denied for other buyer, other shop seller, and moderator (lacks returns.read) -> 403.
	for name, tok := range map[string]string{
		"other_buyer":  otherBuyerTok,
		"other_seller": otherSellerTok,
		"moderator":    modTok,
	} {
		gReq := httptest.NewRequest(http.MethodGet, upDTO.DownloadPath, nil)
		gReq.Header.Set("Authorization", "Bearer "+tok)
		gRec := httptest.NewRecorder()
		h.ServeHTTP(gRec, gReq)
		if gRec.Code != http.StatusForbidden {
			t.Fatalf("GET evidence as %s: want 403, got %d (%s)", name, gRec.Code, gRec.Body.String())
		}
	}

	// 6. Invalid filename / missing file -> 404.
	for _, badPath := range []string{
		"/api/v1/orders/" + orderID + "/evidence/not-a-sha256.jpg",
		"/api/v1/orders/" + orderID + "/evidence/" + strings.Repeat("b", 64) + ".jpg",
	} {
		gReq := httptest.NewRequest(http.MethodGet, badPath, nil)
		gReq.Header.Set("Authorization", "Bearer "+buyerTok)
		gRec := httptest.NewRecorder()
		h.ServeHTTP(gRec, gReq)
		if gRec.Code != http.StatusNotFound {
			t.Fatalf("GET %s: want 404, got %d", badPath, gRec.Code)
		}
	}

	// 7. Quotas: 10/min, 30/24h, and fail-closed 503 on Redis error.
	t.Run("QuotasAndFailClosed", func(t *testing.T) {
		rl.resetPrefix("rl:evidence_upload:")
		rl.resetPrefix("rl:evidence_upload_24h:")
		samplePNG := makeSamplePNG(t)

		// Per-minute limit (10/min): 10 succeed, 11th -> 429 + Retry-After.
		for i := 1; i <= 10; i++ {
			req := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "p.png", "image/png", samplePNG)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != http.StatusCreated {
				t.Fatalf("per-min upload %d: want 201, got %d (%s)", i, rec.Code, rec.Body.String())
			}
		}
		req11 := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "p.png", "image/png", samplePNG)
		rec11 := httptest.NewRecorder()
		h.ServeHTTP(rec11, req11)
		if rec11.Code != http.StatusTooManyRequests || rec11.Header().Get("Retry-After") == "" {
			t.Fatalf("11th upload within 1m: want 429 + Retry-After, got %d (Retry-After=%q)", rec11.Code, rec11.Header().Get("Retry-After"))
		}

		// 24h quota (30/24h): reset per-min counter after each 10 until 30 succeed, then 31st -> 429.
		for batch := 0; batch < 2; batch++ {
			rl.resetPrefix("rl:evidence_upload:")
			for i := 1; i <= 10; i++ {
				req := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "p.png", "image/png", samplePNG)
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, req)
				if rec.Code != http.StatusCreated {
					t.Fatalf("24h batch %d upload %d: want 201, got %d", batch, i, rec.Code)
				}
			}
		}
		rl.resetPrefix("rl:evidence_upload:")
		req31 := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "p.png", "image/png", samplePNG)
		rec31 := httptest.NewRecorder()
		h.ServeHTTP(rec31, req31)
		if rec31.Code != http.StatusTooManyRequests {
			t.Fatalf("31st upload in 24h: want 429, got %d (%s)", rec31.Code, rec31.Body.String())
		}

		// Fail-closed 503 when Redis errors on either per-minute or 24h quota bucket.
		for _, errPrefix := range []string{"rl:evidence_upload:", "rl:evidence_upload_24h:"} {
			rl.resetPrefix("rl:evidence_upload:")
			rl.resetPrefix("rl:evidence_upload_24h:")
			rl.mu.Lock()
			rl.errFor = map[string]error{errPrefix: errors.New("redis down")}
			rl.mu.Unlock()
			reqErr := makeMultipartImageRequest(t, "/api/v1/orders/"+orderID+"/evidence", buyerTok, "file", "p.png", "image/png", samplePNG)
			recErr := httptest.NewRecorder()
			h.ServeHTTP(recErr, reqErr)
			rl.mu.Lock()
			rl.errFor = nil
			rl.mu.Unlock()
			if recErr.Code != http.StatusServiceUnavailable {
				t.Fatalf("Redis outage on %s must fail closed 503, got %d", errPrefix, recErr.Code)
			}
		}
	})

	// 8. evidence_keys cross-order validation on ALL 5 return/dispute routes.
	t.Run("EvidenceKeysScopedToExactOrderID", func(t *testing.T) {
		validKey := upDTO.Key
		foreignKey := fmt.Sprintf("evidence/%s/%s", otherOrderID, expectedName)
		kycKey := fmt.Sprintf("kyc/%s/%s.jpg", buyerID, uuid.NewString())

		routes := []struct {
			name     string
			path     string
			token    string
			bodyTmpl string
		}{
			{"request_return", "/api/v1/orders/" + orderID + "/return", buyerTok, `{"reason":"broken","evidence_keys":[%q]}`},
			{"escalate_return", "/api/v1/returns/" + returnID + "/escalate", buyerTok, `{"reason":"dispute","evidence_keys":[%q]}`},
			{"add_evidence", "/api/v1/returns/" + returnID + "/evidence", buyerTok, `{"note":"more proof","evidence_keys":[%q]}`},
			{"seller_respond", "/api/v1/seller/returns/" + returnID + "/respond", sellerTok, `{"decision":"REJECT","note":"not damaged","evidence_keys":[%q]}`},
			{"seller_dispute", "/api/v1/seller/returns/" + returnID + "/dispute", sellerTok, `{"reason":"empty box","evidence_keys":[%q]}`},
		}

		for _, rt := range routes {
			// Foreign order's evidence key MUST be rejected with 400 without mutating upstream.
			beforeCalls := oc.rpcMutationCalls
			for _, badKey := range []string{foreignKey, kycKey, "../secret.jpg"} {
				req := httptest.NewRequest(http.MethodPost, rt.path, strings.NewReader(fmt.Sprintf(rt.bodyTmpl, badKey)))
				req.Header.Set("Authorization", "Bearer "+rt.token)
				req.Header.Set("Content-Type", "application/json")
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, req)
				if rec.Code != http.StatusBadRequest {
					t.Fatalf("%s with bad key %q: want 400, got %d (%s)", rt.name, badKey, rec.Code, rec.Body.String())
				}
			}
			if oc.rpcMutationCalls != beforeCalls {
				t.Fatalf("%s forwarded rejected evidence_keys to upstream RPC", rt.name)
			}

			// Own order's valid evidence key MUST succeed and forward evidence_keys.
			reqOK := httptest.NewRequest(http.MethodPost, rt.path, strings.NewReader(fmt.Sprintf(rt.bodyTmpl, validKey)))
			reqOK.Header.Set("Authorization", "Bearer "+rt.token)
			reqOK.Header.Set("Content-Type", "application/json")
			recOK := httptest.NewRecorder()
			h.ServeHTTP(recOK, reqOK)
			if recOK.Code != http.StatusOK {
				t.Fatalf("%s with valid key: want 200, got %d (%s)", rt.name, recOK.Code, recOK.Body.String())
			}
		}
	})
}
