package router

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestUCA01_AdminListShopsKeywordValidationAndForwarding(t *testing.T) {
	h, authMgr, userMock, _, _, _, _, _ := newW2BTestHarness(t)
	adminTok, _, _, err := authMgr.SignAccessToken("admin-1", "admin", "")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	doGet := func(rawQuery string) *httptest.ResponseRecorder {
		path := "/api/v1/admin/shops"
		if rawQuery != "" {
			path += "?" + rawQuery
		}
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+adminTok)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// 1. Trimmed keyword is forwarded to gRPC.
	rec := doGet("status=PENDING&keyword=" + url.QueryEscape("  Gốm Sứ Bát Tràng  "))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/shops with keyword: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if userMock.lastAdminShopsReq == nil || userMock.lastAdminShopsReq.GetKeyword() != "Gốm Sứ Bát Tràng" {
		t.Fatalf("forwarded keyword = %q, want %q", userMock.lastAdminShopsReq.GetKeyword(), "Gốm Sứ Bát Tràng")
	}

	// 2. Whitespace-only keyword trims to empty string (existing behavior).
	userMock.lastAdminShopsReq = nil
	rec = doGet("keyword=" + url.QueryEscape("   "))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/shops with whitespace keyword: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if userMock.lastAdminShopsReq == nil || userMock.lastAdminShopsReq.GetKeyword() != "" {
		t.Fatalf("whitespace keyword forwarded as %q, want empty", userMock.lastAdminShopsReq.GetKeyword())
	}

	// 3. Exactly 100 multi-byte runes (300 bytes) is accepted and forwarded.
	kw100 := strings.Repeat("ế", 100)
	userMock.lastAdminShopsReq = nil
	rec = doGet("keyword=" + url.QueryEscape(kw100))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/shops with 100 runes: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if userMock.lastAdminShopsReq == nil || userMock.lastAdminShopsReq.GetKeyword() != kw100 {
		t.Fatalf("100-rune keyword mismatch: got len=%d", len(userMock.lastAdminShopsReq.GetKeyword()))
	}

	// 4. 101 runes is rejected with 400 INVALID_ARGUMENT without calling gRPC.
	kw101 := strings.Repeat("ế", 101)
	userMock.lastAdminShopsReq = nil
	rec = doGet("keyword=" + url.QueryEscape(kw101))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("GET /admin/shops with 101 runes: want 400, got %d (%s)", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "INVALID_ARGUMENT") {
		t.Fatalf("400 response must contain INVALID_ARGUMENT, got %s", rec.Body.String())
	}
	if userMock.lastAdminShopsReq != nil {
		t.Fatalf("gRPC AdminListShops must not be called for >100-rune keyword")
	}
}
