package router

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
)

type auditFilterUserClient struct {
	userv1.UserServiceClient
	calls   int
	lastReq *userv1.ListAuditLogsRequest
}

func (c *auditFilterUserClient) ListAuditLogs(_ context.Context, in *userv1.ListAuditLogsRequest, _ ...grpc.CallOption) (*userv1.ListAuditLogsResponse, error) {
	c.calls++
	c.lastReq = in
	return &userv1.ListAuditLogsResponse{Logs: []*userv1.AuditLog{}, Total: 0}, nil
}

func TestUCA11_GatewayAdminListAuditLogsActionAndActorRole(t *testing.T) {
	authMgr, err := authtest.NewManager("uca11-audit-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	adminTok, _, _, _ := authMgr.SignAccessToken("admin-1", "super_admin", "")

	uc := &auditFilterUserClient{}
	h := New(Dependencies{
		ServiceName: "gateway-uca11-test",
		AuthManager: authMgr,
		Clients:     &clients.Clients{User: uc, Timeout: 5 * time.Second},
		Logger:      logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	doGet := func(rawQuery string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/audit-logs?"+rawQuery, nil)
		req.Header.Set("Authorization", "Bearer "+adminTok)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("forwards trimmed action and lowercased actor_role to gRPC", func(t *testing.T) {
		q := url.Values{}
		q.Set("action", "  seller.shop  ")
		q.Set("actor_role", "  SELLER  ")
		rec := doGet(q.Encode())
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		if uc.calls != 1 {
			t.Fatalf("expected 1 gRPC call, got %d", uc.calls)
		}
		if uc.lastReq.GetAction() != "seller.shop" || uc.lastReq.GetActorRole() != "seller" {
			t.Fatalf("unexpected forwarded filters: action=%q actor_role=%q", uc.lastReq.GetAction(), uc.lastReq.GetActorRole())
		}
	})

	t.Run("rejects overlong action or invalid actor_role with 400 without calling gRPC", func(t *testing.T) {
		callsBefore := uc.calls

		qLong := url.Values{}
		qLong.Set("action", strings.Repeat("a", 101))
		if rec := doGet(qLong.Encode()); rec.Code != http.StatusBadRequest {
			t.Fatalf("action >100 runes: want 400, got %d body=%s", rec.Code, rec.Body.String())
		}

		qBadRole := url.Values{}
		qBadRole.Set("actor_role", "root")
		if rec := doGet(qBadRole.Encode()); rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid actor_role: want 400, got %d body=%s", rec.Code, rec.Body.String())
		}

		if uc.calls != callsBefore {
			t.Fatalf("expected 0 extra gRPC calls for invalid filters, got %d", uc.calls-callsBefore)
		}
	})
}
