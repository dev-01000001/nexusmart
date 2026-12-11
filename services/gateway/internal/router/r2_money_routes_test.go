package router

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type r2MoneyOrderClient struct {
	orderv1.OrderServiceClient
}

func (c *r2MoneyOrderClient) GetReturnRequest(_ context.Context, in *orderv1.GetReturnRequestRequest, _ ...grpc.CallOption) (*orderv1.GetReturnRequestResponse, error) {
	return &orderv1.GetReturnRequestResponse{
		ReturnRequest: &orderv1.ReturnRequest{
			Id:              "ret-r2-1",
			OrderId:         in.GetOrderId(),
			OrderCode:       "NM-20261211-R2001",
			BuyerId:         "buyer-r2",
			ShopId:          "shop-r2",
			Status:          orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
			RefundAmountVnd: 175000,
			ReturnFeeVnd:    25000,
			ReturnFeeBearer: "BUYER",
			CreatedAt:       timestamppb.New(time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)),
			UpdatedAt:       timestamppb.New(time.Date(2026, 12, 11, 11, 0, 0, 0, time.UTC)),
		},
	}, nil
}

type r2MoneyPaymentClient struct {
	paymentv1.PaymentServiceClient
	mu             sync.Mutex
	lastResolveReq *paymentv1.ResolveReconciliationItemRequest
	resolveResp    *paymentv1.ResolveReconciliationItemResponse
	resolveErr     error
	listQueueResp  *paymentv1.ListReconciliationQueueResponse
	getPaymentResp *paymentv1.GetPaymentResponse
	getPaymentErr  error
}

func (c *r2MoneyPaymentClient) GetPayment(_ context.Context, _ *paymentv1.GetPaymentRequest, _ ...grpc.CallOption) (*paymentv1.GetPaymentResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.getPaymentErr != nil {
		return nil, c.getPaymentErr
	}
	if c.getPaymentResp != nil {
		return c.getPaymentResp, nil
	}
	return nil, status.Error(codes.NotFound, "payment not found")
}

func (c *r2MoneyPaymentClient) ListReconciliationQueue(_ context.Context, _ *paymentv1.ListReconciliationQueueRequest, _ ...grpc.CallOption) (*paymentv1.ListReconciliationQueueResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.listQueueResp != nil {
		return c.listQueueResp, nil
	}
	return &paymentv1.ListReconciliationQueueResponse{}, nil
}

func (c *r2MoneyPaymentClient) ResolveReconciliationItem(_ context.Context, in *paymentv1.ResolveReconciliationItemRequest, _ ...grpc.CallOption) (*paymentv1.ResolveReconciliationItemResponse, error) {
	c.mu.Lock()
	c.lastResolveReq = in
	resp := c.resolveResp
	err := c.resolveErr
	c.mu.Unlock()
	return resp, err
}

type r2MoneyUserClient struct {
	userv1.UserServiceClient
}

func (c *r2MoneyUserClient) WriteAuditLog(_ context.Context, _ *userv1.WriteAuditLogRequest, _ ...grpc.CallOption) (*userv1.WriteAuditLogResponse, error) {
	return &userv1.WriteAuditLogResponse{AuditLog: &userv1.AuditLog{Id: "audit-r2-1"}}, nil
}

type r2AllowRateLimiter struct{}

func (r2AllowRateLimiter) Allow(_ context.Context, _ string, _ int, _ time.Duration) (middleware.RateLimitResult, error) {
	return middleware.RateLimitResult{Allowed: true, Remaining: 999}, nil
}

func TestR2Money_SHIP08_And_A14_GatewayContracts(t *testing.T) {
	authMgr, err := authtest.NewManager("r2-money-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	buyerTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleBuyer, "")
	adminTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleAdmin, "")

	oc := &r2MoneyOrderClient{}
	payc := &r2MoneyPaymentClient{}
	uc := &r2MoneyUserClient{}

	h := New(Dependencies{
		ServiceName:          "gateway-r2-money-test",
		AuthManager:          authMgr,
		RateLimiter:          r2AllowRateLimiter{},
		RateLimitIPPerMin:    1000,
		RateLimitUserPerMin:  1000,
		RateLimitFlashPerMin: 100,
		RateLimitLoginPerMin: 100,
		Clients: &clients.Clients{
			User:    uc,
			Order:   oc,
			Payment: payc,
		},
		Logger: logger.New("gateway-r2-money-test"),
	})

	do := func(method, path, token, idemKey, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if idemKey != "" {
			req.Header.Set("Idempotency-Key", idemKey)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("SHIP08_BuyerReturnDTO_ExposesReturnFeeAndNetRefund", func(t *testing.T) {
		ordID := uuid.NewString()
		rec := do(http.MethodGet, "/api/v1/orders/"+ordID+"/return", buyerTok, "", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /orders/{id}/return code=%d body=%s", rec.Code, rec.Body.String())
		}
		var out struct {
			ReturnRequest struct {
				RefundAmountVND int64  `json:"refund_amount_vnd"`
				ReturnFeeVND    int64  `json:"return_fee_vnd"`
				ReturnFeeBearer string `json:"return_fee_bearer"`
			} `json:"return_request"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal buyer return response: %v", err)
		}
		if out.ReturnRequest.RefundAmountVND != 175000 ||
			out.ReturnRequest.ReturnFeeVND != 25000 ||
			out.ReturnRequest.ReturnFeeBearer != "BUYER" {
			t.Fatalf("unexpected buyer return DTO: %+v", out.ReturnRequest)
		}
	})

	t.Run("A14_ResolveRequestTopup_Returns200WithTopupPaymentAndItemFields", func(t *testing.T) {
		itemID := uuid.NewString()
		origPayID := uuid.NewString()
		topupPayID := uuid.NewString()
		expAt := time.Date(2026, 12, 11, 16, 0, 0, 0, time.UTC)

		payc.mu.Lock()
		payc.resolveErr = nil
		payc.resolveResp = &paymentv1.ResolveReconciliationItemResponse{
			Item: &paymentv1.ReconciliationQueueItem{
				Id:                itemID,
				ProviderTxId:      "tx-short-1",
				Provider:          "vietqr",
				ExpectedAmountVnd: 200000,
				ActualAmountVnd:   150000,
				ShortfallVnd:      50000,
				TopupPaymentId:    topupPayID,
				Reason:            "amount_mismatch",
				ResolutionStatus:  "awaiting_topup",
				Notes:             "Chuyển thiếu 50k",
				CreatedAt:         timestamppb.New(expAt.Add(-30 * time.Minute)),
			},
			TopupPayment: &paymentv1.Payment{
				PaymentId: topupPayID,
				AmountVnd: 50000,
				Method:    paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR,
				QrUrl:     "https://qr.example/topup-1",
				QrCode:    "000201010212...",
				PayUrl:    "https://pay.example/topup-1",
				ExpiresAt: timestamppb.New(expAt),
			},
			AlreadyResolved: false,
		}
		payc.listQueueResp = &paymentv1.ListReconciliationQueueResponse{
			Items: []*paymentv1.ReconciliationQueueItem{payc.resolveResp.Item},
			Total: 1,
		}
		payc.mu.Unlock()

		rec := do(
			http.MethodPost,
			"/api/v1/admin/reconciliation/queue/"+itemID+"/resolve",
			adminTok,
			"idem-topup-1",
			`{"action":"REQUEST_TOPUP","payment_id":"`+origPayID+`","note":"Chuyển thiếu 50k"}`,
		)
		if rec.Code != http.StatusOK {
			t.Fatalf("POST resolve REQUEST_TOPUP code=%d body=%s", rec.Code, rec.Body.String())
		}

		payc.mu.Lock()
		req := payc.lastResolveReq
		payc.mu.Unlock()
		if req == nil ||
			req.GetAction() != paymentv1.ReconciliationAction_RECONCILIATION_ACTION_REQUEST_TOPUP ||
			req.GetPaymentId() != origPayID ||
			req.GetIdempotencyKey() != "idem-topup-1" {
			t.Fatalf("unexpected forwarded gRPC request: %+v", req)
		}

		var out struct {
			Item struct {
				ID               string `json:"id"`
				Status           string `json:"status"`
				ResolutionStatus string `json:"resolution_status"`
				ShortfallVND     int64  `json:"shortfall_vnd"`
				TopupPaymentID   string `json:"topup_payment_id"`
			} `json:"item"`
			Refund       any `json:"refund"`
			TopupPayment struct {
				PaymentID string `json:"payment_id"`
				AmountVND int64  `json:"amount_vnd"`
				Method    string `json:"method"`
				QrURL     string `json:"qr_url"`
				QrCode    string `json:"qr_code"`
				PayURL    string `json:"pay_url"`
				ExpiresAt string `json:"expires_at"`
			} `json:"topup_payment"`
			AlreadyResolved bool `json:"already_resolved"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal resolve response: %v", err)
		}
		if out.Item.Status != "awaiting_topup" ||
			out.Item.ResolutionStatus != "awaiting_topup" ||
			out.Item.ShortfallVND != 50000 ||
			out.Item.TopupPaymentID != topupPayID {
			t.Fatalf("unexpected item DTO: %+v", out.Item)
		}
		if out.Refund != nil {
			t.Fatalf("expected refund=null on REQUEST_TOPUP, got %#v", out.Refund)
		}
		if out.TopupPayment.PaymentID != topupPayID ||
			out.TopupPayment.AmountVND != 50000 ||
			out.TopupPayment.Method != "VIETQR" ||
			out.TopupPayment.QrURL != "https://qr.example/topup-1" ||
			out.TopupPayment.QrCode != "000201010212..." ||
			out.TopupPayment.PayURL != "https://pay.example/topup-1" ||
			out.TopupPayment.ExpiresAt != "2026-12-11T16:00:00Z" {
			t.Fatalf("unexpected topup_payment DTO: %+v", out.TopupPayment)
		}
		if out.AlreadyResolved {
			t.Fatalf("expected already_resolved=false")
		}

		// Queue list endpoint also exposes shortfall_vnd, topup_payment_id, status, resolution_status.
		recList := do(http.MethodGet, "/api/v1/admin/reconciliation/queue?status=awaiting_topup", adminTok, "", "")
		if recList.Code != http.StatusOK {
			t.Fatalf("GET reconciliation queue code=%d body=%s", recList.Code, recList.Body.String())
		}
		var listOut struct {
			Items []struct {
				Status           string `json:"status"`
				ResolutionStatus string `json:"resolution_status"`
				ShortfallVND     int64  `json:"shortfall_vnd"`
				TopupPaymentID   string `json:"topup_payment_id"`
			} `json:"items"`
		}
		if err := json.Unmarshal(recList.Body.Bytes(), &listOut); err != nil || len(listOut.Items) != 1 {
			t.Fatalf("unmarshal queue list: err=%v items=%+v", err, listOut.Items)
		}
		if listOut.Items[0].Status != "awaiting_topup" || listOut.Items[0].ShortfallVND != 50000 || listOut.Items[0].TopupPaymentID != topupPayID {
			t.Fatalf("unexpected queue list item: %+v", listOut.Items[0])
		}
	})

	t.Run("A14_ResolveRequestTopup_MapsNotApplicableTo409AndEnforcesGuards", func(t *testing.T) {
		itemID := uuid.NewString()
		payc.mu.Lock()
		payc.resolveResp = nil
		payc.resolveErr = status.Error(codes.FailedPrecondition, "RECONCILIATION_TOPUP_NOT_APPLICABLE: actual_amount_vnd is not less than payment amount")
		payc.mu.Unlock()

		rec := do(
			http.MethodPost,
			"/api/v1/admin/reconciliation/queue/"+itemID+"/resolve",
			adminTok,
			"idem-topup-err",
			`{"action":"REQUEST_TOPUP","payment_id":"`+uuid.NewString()+`","note":""}`,
		)
		if rec.Code != http.StatusConflict {
			t.Fatalf("expected 409 Conflict for RECONCILIATION_TOPUP_NOT_APPLICABLE, got %d body=%s", rec.Code, rec.Body.String())
		}
		var errBody struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &errBody); err != nil {
			t.Fatalf("unmarshal 409 error: %v", err)
		}
		if errBody.Error.Code != "RECONCILIATION_TOPUP_NOT_APPLICABLE" {
			t.Fatalf("error.code = %q, want RECONCILIATION_TOPUP_NOT_APPLICABLE", errBody.Error.Code)
		}

		// Missing Idempotency-Key -> 400.
		recNoIdem := do(http.MethodPost, "/api/v1/admin/reconciliation/queue/"+itemID+"/resolve", adminTok, "", `{"action":"REQUEST_TOPUP"}`)
		if recNoIdem.Code != http.StatusBadRequest {
			t.Fatalf("missing Idempotency-Key code=%d, want 400", recNoIdem.Code)
		}
		// Buyer JWT -> 403 Forbidden (RBAC preserved).
		recBuyer := do(http.MethodPost, "/api/v1/admin/reconciliation/queue/"+itemID+"/resolve", buyerTok, "idem-buyer", `{"action":"REQUEST_TOPUP"}`)
		if recBuyer.Code != http.StatusForbidden {
			t.Fatalf("buyer resolve code=%d, want 403", recBuyer.Code)
		}
	})

	t.Run("A14_GetPayment_AwaitingTopupDTO_PresentOmittedAndSellerRedacted", func(t *testing.T) {
		ownerID := uuid.NewString()
		shopID := uuid.NewString()
		ownerBuyerTok, _, _, _ := authMgr.SignAccessToken(ownerID, auth.RoleBuyer, "")
		sellerTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleSeller, shopID)

		origPayID := uuid.NewString()
		topupPayID := uuid.NewString()

		// 1. With awaiting_topup populated on proto -> buyer & admin receive awaiting_topup object; seller omits it.
		payc.mu.Lock()
		payc.getPaymentErr = nil
		payc.getPaymentResp = &paymentv1.GetPaymentResponse{
			Payment: &paymentv1.Payment{
				PaymentId:              origPayID,
				OrderGroupId:           "grp-topup-dto",
				OrderId:                "ord-topup-dto",
				UserId:                 ownerID,
				AmountVnd:              213000,
				Method:                 paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR,
				Status:                 paymentv1.PaymentStatus_PAYMENT_STATUS_PENDING,
				QrUrl:                  "https://qr.example/orig",
				QrCode:                 "QR-ORIG",
				SalesChannel:           "STOREFRONT",
				StorefrontShopId:       shopID,
				AwaitingTopupPaymentId: topupPayID,
				TopupReceivedVnd:       200000,
				TopupShortfallVnd:      13000,
				ShopAllocations: []*paymentv1.ShopAllocation{
					{
						OrderId:          "ord-topup-dto",
						ShopId:           shopID,
						SubtotalVnd:      193000,
						CommissionVnd:    10000,
						ShippingFeeVnd:   20000,
						SalesChannel:     "STOREFRONT",
						StorefrontShopId: shopID,
					},
				},
			},
		}
		payc.mu.Unlock()

		for _, tc := range []struct {
			name string
			tok  string
		}{
			{name: "buyer", tok: ownerBuyerTok},
			{name: "admin", tok: adminTok},
		} {
			rec := do(http.MethodGet, "/api/v1/payments/"+origPayID, tc.tok, "", "")
			if rec.Code != http.StatusOK {
				t.Fatalf("%s GET /payments/{id} code=%d body=%s", tc.name, rec.Code, rec.Body.String())
			}
			var out struct {
				Payment struct {
					PaymentID     string `json:"payment_id"`
					AwaitingTopup *struct {
						TopupPaymentID string `json:"topup_payment_id"`
						ReceivedVND    int64  `json:"received_vnd"`
						ShortfallVND   int64  `json:"shortfall_vnd"`
					} `json:"awaiting_topup"`
				} `json:"payment"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
				t.Fatalf("%s unmarshal payment: %v", tc.name, err)
			}
			if out.Payment.AwaitingTopup == nil ||
				out.Payment.AwaitingTopup.TopupPaymentID != topupPayID ||
				out.Payment.AwaitingTopup.ReceivedVND != 200000 ||
				out.Payment.AwaitingTopup.ShortfallVND != 13000 {
				t.Fatalf("%s unexpected awaiting_topup DTO: %+v", tc.name, out.Payment.AwaitingTopup)
			}
		}

		// Seller caller MUST have awaiting_topup omitted from JSON.
		recSeller := do(http.MethodGet, "/api/v1/payments/"+origPayID, sellerTok, "", "")
		if recSeller.Code != http.StatusOK {
			t.Fatalf("seller GET /payments/{id} code=%d body=%s", recSeller.Code, recSeller.Body.String())
		}
		var sellerRaw map[string]map[string]any
		if err := json.Unmarshal(recSeller.Body.Bytes(), &sellerRaw); err != nil {
			t.Fatalf("unmarshal seller payment raw: %v", err)
		}
		if _, exists := sellerRaw["payment"]["awaiting_topup"]; exists {
			t.Fatalf("seller payment response must omit awaiting_topup, got %v", sellerRaw["payment"]["awaiting_topup"])
		}

		// 2. Without awaiting_topup on proto -> key MUST be omitted completely from JSON.
		payc.mu.Lock()
		payc.getPaymentResp.Payment.AwaitingTopupPaymentId = ""
		payc.getPaymentResp.Payment.TopupReceivedVnd = 0
		payc.getPaymentResp.Payment.TopupShortfallVnd = 0
		payc.mu.Unlock()

		recPlain := do(http.MethodGet, "/api/v1/payments/"+origPayID, ownerBuyerTok, "", "")
		if recPlain.Code != http.StatusOK {
			t.Fatalf("plain GET /payments/{id} code=%d body=%s", recPlain.Code, recPlain.Body.String())
		}
		var plainRaw map[string]map[string]any
		if err := json.Unmarshal(recPlain.Body.Bytes(), &plainRaw); err != nil {
			t.Fatalf("unmarshal plain payment raw: %v", err)
		}
		if _, exists := plainRaw["payment"]["awaiting_topup"]; exists {
			t.Fatalf("payment without awaiting_topup must omit JSON key, got %v", plainRaw["payment"]["awaiting_topup"])
		}
	})
}
