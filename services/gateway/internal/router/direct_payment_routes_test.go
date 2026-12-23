package router

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
)

type directPaymentClient struct {
	paymentv1.PaymentServiceClient
	provider    string
	confirmErr  error
	refundsReq  *paymentv1.ListRefundsRequest
	confirmReq  *paymentv1.ConfirmDirectPaymentRequest
	settleReq   *paymentv1.SettleRefundRequest
	configsReq  *paymentv1.GetPaymentMethodConfigsRequest
	settleCalls int
}

func (p *directPaymentClient) payment() *paymentv1.Payment {
	return &paymentv1.Payment{
		PaymentId: "pay-1", Provider: p.provider, ProviderRef: "NM260001",
		AmountVnd: 150000, Status: paymentv1.PaymentStatus_PAYMENT_STATUS_PENDING,
	}
}

func (p *directPaymentClient) GetPayment(context.Context, *paymentv1.GetPaymentRequest, ...grpc.CallOption) (*paymentv1.GetPaymentResponse, error) {
	return &paymentv1.GetPaymentResponse{Payment: p.payment()}, nil
}

func (p *directPaymentClient) ListRefunds(_ context.Context, in *paymentv1.ListRefundsRequest, _ ...grpc.CallOption) (*paymentv1.ListRefundsResponse, error) {
	p.refundsReq = in
	return &paymentv1.ListRefundsResponse{Refunds: []*paymentv1.Refund{{RefundId: "ref-1", BankAccountNumber: "0123456789", DirectToShop: true}}, Total: 1}, nil
}

func (p *directPaymentClient) ConfirmDirectPayment(_ context.Context, in *paymentv1.ConfirmDirectPaymentRequest, _ ...grpc.CallOption) (*paymentv1.ConfirmDirectPaymentResponse, error) {
	p.confirmReq = in
	if p.confirmErr != nil {
		return nil, p.confirmErr
	}
	return &paymentv1.ConfirmDirectPaymentResponse{Payment: p.payment()}, nil
}

func (p *directPaymentClient) SettleRefund(_ context.Context, in *paymentv1.SettleRefundRequest, _ ...grpc.CallOption) (*paymentv1.SettleRefundResponse, error) {
	p.settleReq = in
	p.settleCalls++
	return &paymentv1.SettleRefundResponse{Refund: &paymentv1.Refund{RefundId: in.GetRefundId()}}, nil
}

func (p *directPaymentClient) GetPaymentMethodConfigs(_ context.Context, in *paymentv1.GetPaymentMethodConfigsRequest, _ ...grpc.CallOption) (*paymentv1.GetPaymentMethodConfigsResponse, error) {
	p.configsReq = in
	return &paymentv1.GetPaymentMethodConfigsResponse{Configs: []*paymentv1.PaymentMethodConfig{{
		Method: paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR, Enabled: true, DirectToShop: true,
	}}}, nil
}

func TestSellerDirectPaymentRoutes(t *testing.T) {
	authMgr, err := authtest.NewManager("direct-payment-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	seller, _, _, _ := authMgr.SignAccessToken("seller-a", "seller", "shop-a")
	noShop, _, _, _ := authMgr.SignAccessToken("seller-0", "seller", "")
	buyer, _, _, _ := authMgr.SignAccessToken("buyer-1", "buyer", "")

	pay := &directPaymentClient{provider: providerShopDirect}
	h := New(Dependencies{
		ServiceName: "direct-payment-test",
		Clients:     &clients.Clients{Payment: pay, Timeout: 5 * time.Second},
		AuthManager: authMgr,
		Logger:      logger.New("direct-payment-test", logger.WithWriter(io.Discard)),
	})
	do := func(method, path, token, body, idem string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if idem != "" {
			req.Header.Set("Idempotency-Key", idem)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	const (
		info    = "/api/v1/seller/orders/ord-1/direct-payment"
		confirm = info + "/confirm"
		settle  = "/api/v1/seller/refunds/ref-1/settle"
	)
	for _, rt := range [][2]string{{http.MethodGet, info}, {http.MethodPost, confirm}, {http.MethodPost, settle}} {
		for _, tok := range []string{buyer, noShop} {
			if rec := do(rt[0], rt[1], tok, "", "k"); rec.Code != http.StatusForbidden {
				t.Fatalf("%s %s without a shop: want 403, got %d", rt[0], rt[1], rec.Code)
			}
		}
	}
	if pay.confirmReq != nil || pay.settleCalls != 0 {
		t.Fatal("forbidden callers must not reach payment service")
	}

	rec := do(http.MethodGet, info, seller, "", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"transfer_code":"NM260001"`) ||
		!strings.Contains(rec.Body.String(), `"bank_account_number":"0123456789"`) {
		t.Fatalf("direct payment info: %d %s", rec.Code, rec.Body.String())
	}
	if !pay.refundsReq.GetOwnShopDirect() || pay.refundsReq.GetOrderId() != "ord-1" {
		t.Fatalf("refunds must be limited to the shop's own direct refunds: %+v", pay.refundsReq)
	}

	// Money that went through the platform is not the shop's to confirm or refund.
	pay.provider, pay.refundsReq = "vietqr_mock", nil
	rec = do(http.MethodGet, info, seller, "", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"payment":null`) || pay.refundsReq != nil {
		t.Fatalf("platform payment must return null: %d %s", rec.Code, rec.Body.String())
	}
	pay.provider = providerShopDirect

	if rec = do(http.MethodPost, confirm, seller, "", ""); rec.Code != http.StatusOK || pay.confirmReq.GetOrderId() != "ord-1" {
		t.Fatalf("confirm: %d %s", rec.Code, rec.Body.String())
	}
	pay.confirmErr = status.Error(codes.FailedPrecondition, "DIRECT_PAYMENT_CLOSED: payment is expired")
	if rec = do(http.MethodPost, confirm, seller, "", ""); rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "DIRECT_PAYMENT_CLOSED") {
		t.Fatalf("confirm after expiry: %d %s", rec.Code, rec.Body.String())
	}

	if rec = do(http.MethodPost, settle, seller, `{"provider_refund_id":"FT1"}`, ""); rec.Code != http.StatusBadRequest || pay.settleCalls != 0 {
		t.Fatalf("settle without Idempotency-Key: %d", rec.Code)
	}
	if rec = do(http.MethodPost, settle, seller, `{"provider_refund_id":"FT1"}`, "idem-1"); rec.Code != http.StatusOK ||
		pay.settleReq.GetRefundId() != "ref-1" || pay.settleReq.GetProviderRefundId() != "FT1" {
		t.Fatalf("settle: %d %s", rec.Code, rec.Body.String())
	}

	rec = do(http.MethodGet, "/api/v1/payment-methods?shop_id=shop-a", "", "", "")
	if rec.Code != http.StatusOK || pay.configsReq.GetShopId() != "shop-a" || !strings.Contains(rec.Body.String(), `"direct_to_shop":true`) {
		t.Fatalf("payment methods: %d %s", rec.Code, rec.Body.String())
	}
}
