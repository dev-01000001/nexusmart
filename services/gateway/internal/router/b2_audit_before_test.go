package router

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type b2AuditCaptureUserClient struct {
	userv1.UserServiceClient
	mu   sync.Mutex
	logs []*userv1.WriteAuditLogRequest
}

func (c *b2AuditCaptureUserClient) WriteAuditLog(_ context.Context, in *userv1.WriteAuditLogRequest, _ ...grpc.CallOption) (*userv1.WriteAuditLogResponse, error) {
	c.mu.Lock()
	c.logs = append(c.logs, in)
	c.mu.Unlock()
	return &userv1.WriteAuditLogResponse{}, nil
}

func (c *b2AuditCaptureUserClient) lastLog() *userv1.WriteAuditLogRequest {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.logs) == 0 {
		return nil
	}
	return c.logs[len(c.logs)-1]
}

type b2ProductClient struct {
	productv1.ProductServiceClient
	failGet bool
}

func (c *b2ProductClient) GetProduct(_ context.Context, in *productv1.GetProductRequest, _ ...grpc.CallOption) (*productv1.GetProductResponse, error) {
	if c.failGet {
		return nil, status.Error(codes.Unavailable, "product read unavailable")
	}
	return &productv1.GetProductResponse{
		Product: &productv1.Product{
			Id:         in.GetId(),
			ShopId:     "shop-1",
			CategoryId: "cat-1",
			Name:       "Áo dài lụa",
			Slug:       "ao-dai-lua",
			Status:     productv1.ProductStatus_PRODUCT_STATUS_PENDING,
		},
	}, nil
}

func (c *b2ProductClient) AdminReviewProduct(_ context.Context, in *productv1.AdminReviewProductRequest, _ ...grpc.CallOption) (*productv1.AdminReviewProductResponse, error) {
	return &productv1.AdminReviewProductResponse{
		Product: &productv1.Product{
			Id:     in.GetProductId(),
			ShopId: "shop-1",
			Status: productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
		},
	}, nil
}

func (c *b2ProductClient) ListCategories(_ context.Context, _ *productv1.ListCategoriesRequest, _ ...grpc.CallOption) (*productv1.ListCategoriesResponse, error) {
	return &productv1.ListCategoriesResponse{
		Categories: []*productv1.Category{
			{
				Id:                "cat-1",
				Name:              "Thời trang",
				Slug:              "thoi-trang",
				CommissionRateBps: 500,
				IsProhibited:      false,
			},
		},
	}, nil
}

func (c *b2ProductClient) UpdateCategory(_ context.Context, in *productv1.UpdateCategoryRequest, _ ...grpc.CallOption) (*productv1.UpdateCategoryResponse, error) {
	return &productv1.UpdateCategoryResponse{
		Category: &productv1.Category{
			Id:                in.GetId(),
			Name:              in.GetName(),
			Slug:              "thoi-trang",
			CommissionRateBps: 800,
			IsProhibited:      in.GetIsProhibited(),
		},
	}, nil
}

func (c *b2ProductClient) ListBannedKeywords(_ context.Context, _ *productv1.ListBannedKeywordsRequest, _ ...grpc.CallOption) (*productv1.ListBannedKeywordsResponse, error) {
	return &productv1.ListBannedKeywordsResponse{
		Keywords: []*productv1.BannedKeyword{
			{
				Id:       "kw-1",
				Term:     "hàng giả",
				Category: "GENERAL",
				Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW,
				IsActive: true,
			},
		},
		Total: 1,
	}, nil
}

func (c *b2ProductClient) UpdateBannedKeyword(_ context.Context, in *productv1.UpdateBannedKeywordRequest, _ ...grpc.CallOption) (*productv1.UpdateBannedKeywordResponse, error) {
	return &productv1.UpdateBannedKeywordResponse{
		Keyword: &productv1.BannedKeyword{
			Id:       in.GetId(),
			Term:     in.GetTerm(),
			Category: in.GetCategory(),
			Action:   in.GetAction(),
			IsActive: in.GetIsActive(),
		},
	}, nil
}

type b2PromotionClient struct {
	promotionv1.PromotionServiceClient
	listCalls int
}

func (c *b2PromotionClient) ListAvailableVouchers(_ context.Context, _ *promotionv1.ListAvailableVouchersRequest, _ ...grpc.CallOption) (*promotionv1.ListAvailableVouchersResponse, error) {
	c.listCalls++
	return &promotionv1.ListAvailableVouchersResponse{
		Vouchers: []*promotionv1.Voucher{
			{
				Id:       "vch-1",
				Code:     "SAVE20K",
				Name:     "Giảm 20k",
				Scope:    promotionv1.VoucherScope_VOUCHER_SCOPE_PLATFORM,
				Status:   promotionv1.VoucherStatus_VOUCHER_STATUS_ACTIVE,
				ValueVnd: 20000,
				Quota:    100,
			},
		},
	}, nil
}

func (c *b2PromotionClient) SetVoucherStatus(_ context.Context, in *promotionv1.SetVoucherStatusRequest, _ ...grpc.CallOption) (*promotionv1.SetVoucherStatusResponse, error) {
	return &promotionv1.SetVoucherStatusResponse{
		Voucher: &promotionv1.Voucher{
			Id:     in.GetVoucherId(),
			Code:   "SAVE20K",
			Status: in.GetStatus(),
		},
	}, nil
}

type b2PaymentClient struct {
	paymentv1.PaymentServiceClient
}

func (c *b2PaymentClient) GetFeeConfig(_ context.Context, in *paymentv1.GetFeeConfigRequest, _ ...grpc.CallOption) (*paymentv1.GetFeeConfigResponse, error) {
	return &paymentv1.GetFeeConfigResponse{
		ActiveConfigs: []*paymentv1.PaymentFeeConfigItem{
			{
				Id:            "fee-old",
				PaymentMethod: in.GetPaymentMethod(),
				FeeBps:        150,
				Note:          "Cũ",
			},
		},
	}, nil
}

func (c *b2PaymentClient) SetFeeConfig(_ context.Context, in *paymentv1.SetFeeConfigRequest, _ ...grpc.CallOption) (*paymentv1.SetFeeConfigResponse, error) {
	return &paymentv1.SetFeeConfigResponse{
		Config: &paymentv1.PaymentFeeConfigItem{
			Id:            "fee-new",
			PaymentMethod: in.GetPaymentMethod(),
			FeeBps:        in.GetFeeBps(),
			Note:          in.GetNote(),
		},
	}, nil
}

func (c *b2PaymentClient) ListSellerPayouts(_ context.Context, _ *paymentv1.ListSellerPayoutsRequest, _ ...grpc.CallOption) (*paymentv1.ListSellerPayoutsResponse, error) {
	return &paymentv1.ListSellerPayoutsResponse{
		Items: []*paymentv1.SellerPayout{
			{
				Id:                "pay-1",
				ShopId:            "shop-1",
				AmountVnd:         500000,
				Status:            "PENDING",
				BankAccountMasked: "****9999",
				AccountHolderName: "NGUYEN VAN SECRET",
			},
		},
		Total: 1,
	}, nil
}

func (c *b2PaymentClient) DecideSellerPayout(_ context.Context, in *paymentv1.DecideSellerPayoutRequest, _ ...grpc.CallOption) (*paymentv1.DecideSellerPayoutResponse, error) {
	return &paymentv1.DecideSellerPayoutResponse{
		Payout: &paymentv1.SellerPayout{
			Id:        in.GetPayoutId(),
			ShopId:    "shop-1",
			AmountVnd: 500000,
			Status:    "COMPLETED",
		},
	}, nil
}

type b2OrderClient struct {
	orderv1.OrderServiceClient
}

func (c *b2OrderClient) GetOrder(_ context.Context, in *orderv1.GetOrderRequest, _ ...grpc.CallOption) (*orderv1.GetOrderResponse, error) {
	return &orderv1.GetOrderResponse{
		Order: &orderv1.Order{
			Id:                in.GetOrderId(),
			OrderCode:         "NM-20261208-ABCD1234",
			ShopId:            "shop-1",
			Status:            orderv1.OrderStatus_ORDER_STATUS_CONFIRMED,
			PaymentStatus:     "SUCCEEDED",
			NeedsManualReview: true,
			TotalPayableVnd:   250000,
			ShippingAddress: &orderv1.OrderAddressSnapshot{
				RecipientName:  "Nguyen PII",
				RecipientPhone: "0909999888",
				StreetAddress:  "123 Secret Street",
			},
		},
	}, nil
}

func (c *b2OrderClient) ResolveOrderReview(_ context.Context, in *orderv1.ResolveOrderReviewRequest, _ ...grpc.CallOption) (*orderv1.ResolveOrderReviewResponse, error) {
	return &orderv1.ResolveOrderReviewResponse{
		Order: &orderv1.Order{
			Id:                in.GetOrderId(),
			OrderCode:         "NM-20261208-ABCD1234",
			NeedsManualReview: false,
		},
	}, nil
}

type b2ShippingClient struct {
	shippingv1.ShippingServiceClient
}

func (c *b2ShippingClient) AdminListCarriers(_ context.Context, _ *shippingv1.AdminListCarriersRequest, _ ...grpc.CallOption) (*shippingv1.AdminListCarriersResponse, error) {
	return &shippingv1.AdminListCarriersResponse{
		Carriers: []*shippingv1.CarrierConfig{
			{
				CarrierCode:     "GHN",
				Name:            "Giao Hàng Nhanh",
				Enabled:         true,
				TokenConfigured: true,
			},
		},
	}, nil
}

func (c *b2ShippingClient) AdminUpdateCarrier(_ context.Context, in *shippingv1.AdminUpdateCarrierRequest, _ ...grpc.CallOption) (*shippingv1.AdminUpdateCarrierResponse, error) {
	return &shippingv1.AdminUpdateCarrierResponse{
		Carrier: &shippingv1.CarrierConfig{
			CarrierCode:     in.GetCarrierCode(),
			Name:            "Giao Hàng Nhanh",
			Enabled:         in.GetEnabled(),
			TokenConfigured: true,
		},
	}, nil
}

func TestB2_AdminMutationsRecordAuditBeforeJSON(t *testing.T) {
	authMgr, err := authtest.NewManager("b2-audit-before-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	adminTok, _, _, _ := authMgr.SignAccessToken("super-1", "super_admin", "")
	sellerTok, _, _, _ := authMgr.SignAccessToken("seller-1", "seller", "shop-1")

	auditUser := &b2AuditCaptureUserClient{}
	prodCli := &b2ProductClient{}
	promoCli := &b2PromotionClient{}
	payCli := &b2PaymentClient{}
	ordCli := &b2OrderClient{}
	shipCli := &b2ShippingClient{}

	h := New(Dependencies{
		ServiceName: "gateway-b2-test",
		AuthManager: authMgr,
		Clients: &clients.Clients{
			User:      auditUser,
			Product:   prodCli,
			Promotion: promoCli,
			Payment:   payCli,
			Order:     ordCli,
			Shipping:  shipCli,
			Timeout:   5 * time.Second,
		},
		Logger: logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	call := func(method, path, body, tok string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	assertBefore := func(t *testing.T, wantKey string, wantVal any, forbiddenSubstrings ...string) {
		t.Helper()
		entry := auditUser.lastLog()
		if entry == nil {
			t.Fatal("expected WriteAuditLog call")
		}
		if entry.GetBeforeJson() == "" || entry.GetBeforeJson() == "{}" {
			t.Fatalf("action=%s expected non-empty before_json, got %q", entry.GetAction(), entry.GetBeforeJson())
		}
		for _, bad := range forbiddenSubstrings {
			if strings.Contains(entry.GetBeforeJson(), bad) {
				t.Fatalf("before_json leaked forbidden substring %q: %s", bad, entry.GetBeforeJson())
			}
		}
		var parsed map[string]any
		if err := json.Unmarshal([]byte(entry.GetBeforeJson()), &parsed); err != nil {
			t.Fatalf("invalid before_json %q: %v", entry.GetBeforeJson(), err)
		}
		if got := parsed[wantKey]; got != wantVal {
			t.Fatalf("action=%s before_json[%q] = %#v, want %#v (raw=%s)", entry.GetAction(), wantKey, got, wantVal, entry.GetBeforeJson())
		}
	}

	t.Run("AdminReviewProduct captures product before state", func(t *testing.T) {
		rec := call(http.MethodPost, "/api/v1/admin/products/prod-1/review", `{"decision":"APPROVE"}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "status", "PENDING")
	})

	t.Run("UpdateCategory captures category before state", func(t *testing.T) {
		rec := call(http.MethodPut, "/api/v1/admin/categories/cat-1", `{"name":"Thời trang mới","is_prohibited":true}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "commission_rate_bps", float64(500))
	})

	t.Run("UpdateBannedKeyword captures keyword before state", func(t *testing.T) {
		rec := call(http.MethodPut, "/api/v1/admin/banned-keywords/kw-1", `{"term":"hàng giả","action":"BLOCK","is_active":true}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "action", "REVIEW")
	})

	t.Run("SetVoucherStatus on admin captures voucher before state, seller skips lookup", func(t *testing.T) {
		rec := call(http.MethodPatch, "/api/v1/admin/vouchers/vch-1/status", `{"status":"PAUSED"}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "status", "ACTIVE")
		beforeSellerCalls := promoCli.listCalls

		recSeller := call(http.MethodPatch, "/api/v1/seller/vouchers/vch-1/status", `{"status":"PAUSED"}`, sellerTok)
		if recSeller.Code != http.StatusOK {
			t.Fatalf("seller want 200, got %d body=%s", recSeller.Code, recSeller.Body.String())
		}
		if promoCli.listCalls != beforeSellerCalls {
			t.Fatalf("seller voucher mutation must not trigger admin audit-before lookup")
		}
	})

	t.Run("SetPaymentFeeConfig captures previous active fee_bps", func(t *testing.T) {
		rec := call(http.MethodPost, "/api/v1/admin/fees/payment", `{"payment_method":"VIETQR","fee_bps":200,"note":"Tăng"}`, adminTok)
		if rec.Code != http.StatusCreated {
			t.Fatalf("want 201, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "fee_bps", float64(150))
	})

	t.Run("DecidePayout captures payout before state without holder name PII", func(t *testing.T) {
		rec := call(http.MethodPost, "/api/v1/admin/payouts/pay-1/decision", `{"decision":"APPROVE"}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "status", "PENDING", "NGUYEN VAN SECRET", "****9999")
	})

	t.Run("ResolveOrderReview captures order before state without shipping PII", func(t *testing.T) {
		rec := call(http.MethodPost, "/api/v1/admin/orders/ord-1/resolve-review", `{"note":"ok"}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "needs_manual_review", true, "0909999888", "Nguyen PII", "123 Secret Street")
	})

	t.Run("AdminUpdateCarrier captures carrier before state without secret token", func(t *testing.T) {
		rec := call(http.MethodPut, "/api/v1/admin/carriers/GHN", `{"enabled":false,"api_token":"super-secret-ghn-tok"}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		assertBefore(t, "enabled", true, "super-secret-ghn-tok")
	})

	t.Run("Before lookup failure never blocks admin mutation", func(t *testing.T) {
		prodCli.failGet = true
		defer func() { prodCli.failGet = false }()

		rec := call(http.MethodPost, "/api/v1/admin/products/prod-2/review", `{"decision":"APPROVE"}`, adminTok)
		if rec.Code != http.StatusOK {
			t.Fatalf("mutation must succeed even if before lookup fails, got %d body=%s", rec.Code, rec.Body.String())
		}
		entry := auditUser.lastLog()
		if entry == nil || entry.GetBeforeJson() != "{}" {
			t.Fatalf("want fallback before_json=\"{}\", got %+v", entry)
		}
	})
}
