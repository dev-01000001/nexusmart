package router

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
)

func TestUCB11_GatewayForgotPasswordForwardsSiteHost(t *testing.T) {
	uMock := &w2aUserClient{}
	h := New(Dependencies{
		ServiceName: "uc-b11-forgot-host",
		Clients:     &clients.Clients{User: uMock, Timeout: 5 * time.Second},
		Logger:      logger.New("uc-b11-forgot-host", logger.WithWriter(io.Discard)),
	})

	// 1. JSON body site_host forwarded.
	rec1 := httptest.NewRecorder()
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/forgot-password",
		strings.NewReader(`{"email":"u@example.com","site_host":"bach-dang.nexusmart.localhost:3300"}`))
	req1.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusOK {
		t.Fatalf("body site_host: want 200, got %d (%s)", rec1.Code, rec1.Body.String())
	}
	if got := uMock.lastForgotReq.GetSiteHost(); got != "bach-dang.nexusmart.localhost:3300" {
		t.Fatalf("forwarded SiteHost = %q, want %q", got, "bach-dang.nexusmart.localhost:3300")
	}

	// 2. X-Site-Host header fallback when body omits site_host.
	rec2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/forgot-password",
		strings.NewReader(`{"email":"u@example.com"}`))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("X-Site-Host", "hanoiknit.vn")
	h.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("header X-Site-Host: want 200, got %d (%s)", rec2.Code, rec2.Body.String())
	}
	if got := uMock.lastForgotReq.GetSiteHost(); got != "hanoiknit.vn" {
		t.Fatalf("forwarded X-Site-Host = %q, want %q", got, "hanoiknit.vn")
	}
}
