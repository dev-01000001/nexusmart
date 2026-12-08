package router

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type f06CoinAuditPromoClient struct {
	promotionv1.PromotionServiceClient
	authMgr     *auth.Manager
	balances    map[string]int64
	lastGetRole string
	lastGetUser string
}

func (c *f06CoinAuditPromoClient) verifyCaller(ctx context.Context) (*auth.Claims, error) {
	md, ok := metadata.FromOutgoingContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "missing metadata")
	}
	vals := md.Get(auth.MDAuthorization)
	if len(vals) == 0 {
		return nil, status.Error(codes.Unauthenticated, "missing auth header")
	}
	raw := strings.TrimSpace(strings.TrimPrefix(vals[0], "Bearer "))
	return c.authMgr.VerifyAccessToken(raw)
}

func (c *f06CoinAuditPromoClient) GetCoinBalance(ctx context.Context, in *promotionv1.GetCoinBalanceRequest, _ ...grpc.CallOption) (*promotionv1.GetCoinBalanceResponse, error) {
	claims, err := c.verifyCaller(ctx)
	if err != nil {
		return nil, status.Error(codes.Unauthenticated, err.Error())
	}
	c.lastGetRole = claims.Role
	c.lastGetUser = in.GetUserId()
	if !auth.HasCapability(claims, auth.CapCoinsCredit) && claims.UserID() != in.GetUserId() {
		return nil, status.Error(codes.PermissionDenied, "cannot access another user's resources")
	}
	return &promotionv1.GetCoinBalanceResponse{
		UserId:  in.GetUserId(),
		Balance: c.balances[in.GetUserId()],
	}, nil
}

func (c *f06CoinAuditPromoClient) CreditCoins(ctx context.Context, in *promotionv1.CreditCoinsRequest, _ ...grpc.CallOption) (*promotionv1.CreditCoinsResponse, error) {
	claims, err := c.verifyCaller(ctx)
	if err != nil {
		return nil, status.Error(codes.Unauthenticated, err.Error())
	}
	if !auth.HasCapability(claims, auth.CapCoinsCredit) {
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions")
	}
	c.balances[in.GetUserId()] += in.GetAmount()
	return &promotionv1.CreditCoinsResponse{
		UserId:  in.GetUserId(),
		Balance: c.balances[in.GetUserId()],
	}, nil
}

func TestReviewR3_F06_GatewayAccountantCreditCoinsAuditBeforeCapturesBalance(t *testing.T) {
	authMgr, err := authtest.NewManager("r3-f06-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	accountantTok, _, _, err := authMgr.SignAccessToken("acc-f06-1", auth.RoleAccountant, "")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	auditUser := &b2AuditCaptureUserClient{}
	promoCli := &f06CoinAuditPromoClient{
		authMgr:  authMgr,
		balances: map[string]int64{"buyer-u1": 10000},
	}

	h := New(Dependencies{
		ServiceName: "gateway-r3-f06",
		AuthManager: authMgr,
		Clients: &clients.Clients{
			User:      auditUser,
			Promotion: promoCli,
			Timeout:   5 * time.Second,
		},
		Logger: logger.New("gateway-r3-f06", logger.WithWriter(io.Discard)),
	})

	req := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/admin/coins/credit",
		bytes.NewBufferString(`{"user_id":"buyer-u1","amount":50000,"reason":"bồi hoàn sự cố","reference_id":"ref-f06-1"}`),
	)
	req.Header.Set("Authorization", "Bearer "+accountantTok)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("accountant POST /admin/coins/credit: want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if promoCli.lastGetRole != auth.RoleAccountant || promoCli.lastGetUser != "buyer-u1" {
		t.Fatalf("expected captureCoinBalanceAuditBefore to forward accountant JWT for buyer-u1, got role=%q user=%q",
			promoCli.lastGetRole, promoCli.lastGetUser)
	}
	entry := auditUser.lastLog()
	if entry == nil {
		t.Fatalf("expected audit log entry")
	}
	var before map[string]any
	if err := json.Unmarshal([]byte(entry.GetBeforeJson()), &before); err != nil {
		t.Fatalf("invalid before_json %q: %v", entry.GetBeforeJson(), err)
	}
	if before["user_id"] != "buyer-u1" || before["balance"] != float64(10000) {
		t.Fatalf("F-06: before_json must contain pre-credit balance 10000 for buyer-u1, got %s", entry.GetBeforeJson())
	}
}
