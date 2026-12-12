package tools_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func TestAllowedToolsExposesListVouchersToBuyerRoles(t *testing.T) {
	t.Parallel()

	reg := tools.NewRegistry(nil, nil, nil, nil, nil)
	for _, role := range []string{"", "buyer", "seller", "admin"} {
		found := false
		for _, td := range reg.AllowedTools(tools.CallContext{UserRole: role, ShopID: "shop-a", SellerShopID: "shop-a"}) {
			if td.Name == tools.ToolListVouchers {
				found = true
				if td.InputSchema["type"] != "object" {
					t.Errorf("role %q: expected object input schema, got %+v", role, td.InputSchema)
				}
				props, _ := td.InputSchema["properties"].(map[string]any)
				if len(props) != 0 {
					t.Errorf("role %q: expected empty properties for list_vouchers, got %+v", role, props)
				}
			}
		}
		if !found {
			t.Errorf("role %q: expected list_vouchers in AllowedTools", role)
		}
	}
}

func TestListVouchers_FilterSortCapAndDiscountMath(t *testing.T) {
	t.Parallel()

	const shopID = "shop-nha-co-be"
	gw := &mockGateway{
		cartResp: map[string]any{
			"user_id": "buyer-1",
			"shop_groups": []map[string]any{
				{
					"shop_id": shopID,
					"items": []map[string]any{
						{"sku_id": "sku-1", "shop_id": shopID, "price_vnd": int64(200000), "quantity": int32(2), "unavailable": false}, // 400.000
						{"sku_id": "sku-2", "shop_id": shopID, "price_vnd": int64(150000), "quantity": int32(1), "unavailable": false}, // 150.000
						{"sku_id": "sku-oos", "shop_id": shopID, "price_vnd": int64(999000), "quantity": int32(1), "unavailable": true},
					},
				},
				{
					"shop_id": "shop-other",
					"items": []map[string]any{
						{"sku_id": "sku-x", "shop_id": "shop-other", "price_vnd": int64(500000), "quantity": int32(1), "unavailable": false},
					},
				},
			},
		},
		vouchersResp: []map[string]any{
			// Must be filtered out: PLATFORM scope
			{"id": "v-plat", "code": "PLAT50", "scope": "PLATFORM", "shop_id": shopID, "is_active": true, "eligible": true, "discount_type": "FIXED", "value_vnd": int64(50000)},
			// Must be filtered out: FREESHIP scope
			{"id": "v-fs", "code": "FREESHIP", "scope": "FREESHIP", "shop_id": shopID, "is_active": true, "eligible": true, "discount_type": "FIXED", "value_vnd": int64(30000)},
			// Must be filtered out: other shop
			{"id": "v-other", "code": "OTHER10", "scope": "SHOP", "shop_id": "shop-other", "is_active": true, "eligible": true, "discount_type": "FIXED", "value_vnd": int64(100000)},
			// Must be filtered out: inactive
			{"id": "v-inact", "code": "INACTIVE", "scope": "SHOP", "shop_id": shopID, "is_active": false, "eligible": false, "discount_type": "FIXED", "value_vnd": int64(80000)},
			// Eligible FIXED 25.000
			{"id": "v-fix", "code": "MEVABE25", "name": "Giảm 25K", "scope": "SHOP", "shop_id": shopID, "is_active": true, "eligible": true, "discount_type": "FIXED", "value_vnd": int64(25000), "min_order_vnd": int64(200000), "remaining_quota": int32(50)},
			// Eligible PERCENT 10% capped at 40.000 (subtotal 550.000 * 10% = 55.000 -> capped 40.000)
			{"id": "v-pct-cap", "code": "NHACOBE10", "name": "Giảm 10%", "scope": "SHOP", "shop_id": shopID, "is_active": true, "eligible": true, "discount_type": "PERCENT", "discount_percent": int32(10), "max_discount_vnd": int64(40000), "min_order_vnd": int64(250000), "remaining_quota": int32(120)},
			// Eligible PERCENT 15% uncapped (subtotal 550.000 * 15% = 82.500)
			{"id": "v-pct-nocap", "code": "VIP15", "name": "Giảm 15%", "scope": "SHOP", "shop_id": shopID, "is_active": true, "eligible": true, "discount_type": "PERCENT", "discount_percent": int32(15), "max_discount_vnd": int64(0), "min_order_vnd": int64(500000), "remaining_quota": int32(10)},
			// Ineligible (shortfall = 700.000 - 550.000 = 150.000), even if gateway didn't mark ineligible
			{"id": "v-short", "code": "BIG100K", "name": "Giảm 100K", "scope": "SHOP", "shop_id": shopID, "is_active": true, "eligible": true, "discount_type": "FIXED", "value_vnd": int64(100000), "min_order_vnd": int64(700000), "remaining_quota": int32(5)},
		},
	}

	reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
	res := reg.Execute(context.Background(), tools.CallContext{
		UserID:    "buyer-1",
		UserRole:  "buyer",
		ShopID:    shopID,
		RawBearer: "Bearer buyer-jwt",
	}, tools.ToolListVouchers, map[string]any{})

	if !res.OK {
		t.Fatalf("expected OK=true, got %+v", res)
	}
	if !res.Private {
		t.Fatalf("expected Private=true when cart_subtotal_vnd is present")
	}
	if gw.getCartCalls != 1 || gw.lastVoucherOrderAmt != 550000 {
		t.Fatalf("expected 1 GetCart call and order_amount_vnd=550000, got cartCalls=%d orderAmt=%d", gw.getCartCalls, gw.lastVoucherOrderAmt)
	}
	if gotSub, _ := res.Data["cart_subtotal_vnd"].(int64); gotSub != 550000 {
		t.Fatalf("cart_subtotal_vnd = %v, want 550000", res.Data["cart_subtotal_vnd"])
	}

	items, ok := res.Data["vouchers"].([]tools.VoucherItem)
	if !ok {
		t.Fatalf("expected []tools.VoucherItem, got %T", res.Data["vouchers"])
	}
	if len(items) != 4 {
		t.Fatalf("expected 4 filtered SHOP active vouchers, got %d: %+v", len(items), items)
	}

	// Expected order: eligible sorted by estimated_discount desc -> VIP15 (82500), NHACOBE10 (40000), MEVABE25 (25000), then ineligible BIG100K.
	wantOrder := []struct {
		code      string
		eligible  bool
		shortfall int64
		estimated int64
	}{
		{"VIP15", true, 0, 82500},
		{"NHACOBE10", true, 0, 40000},
		{"MEVABE25", true, 0, 25000},
		{"BIG100K", false, 150000, 0},
	}
	for i, w := range wantOrder {
		got := items[i]
		if got.Code != w.code || got.Eligible != w.eligible || got.ShortfallVND != w.shortfall || got.EstimatedDiscountVND != w.estimated {
			t.Errorf("items[%d] = {code:%s eligible:%v shortfall:%d est:%d}, want %+v",
				i, got.Code, got.Eligible, got.ShortfallVND, got.EstimatedDiscountVND, w)
		}
	}
}

func TestListVouchers_CapsAtEight(t *testing.T) {
	t.Parallel()

	const shopID = "shop-cap"
	vouchers := make([]map[string]any, 0, 12)
	for i := 1; i <= 12; i++ {
		vouchers = append(vouchers, map[string]any{
			"id":            fmt.Sprintf("v-%02d", i),
			"code":          fmt.Sprintf("CODE%02d", i),
			"scope":         "SHOP",
			"shop_id":       shopID,
			"is_active":     true,
			"eligible":      true,
			"discount_type": "FIXED",
			"value_vnd":     int64(i * 10000),
		})
	}
	gw := &mockGateway{vouchersResp: vouchers}
	reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
	res := reg.Execute(context.Background(), tools.CallContext{ShopID: shopID}, tools.ToolListVouchers, nil)
	if !res.OK {
		t.Fatalf("expected OK, got %+v", res)
	}
	items := res.Data["vouchers"].([]tools.VoucherItem)
	if len(items) != 8 {
		t.Fatalf("expected cap at 8 vouchers, got %d", len(items))
	}
	if items[0].Code != "CODE12" || items[7].Code != "CODE05" {
		t.Fatalf("expected top 8 highest discount vouchers CODE12..CODE05, got first=%s last=%s", items[0].Code, items[7].Code)
	}
}

func TestListVouchers_CartErrorAnonymousAndMissingShop(t *testing.T) {
	t.Parallel()

	const shopID = "shop-nha-co-be"
	sampleVouchers := []map[string]any{
		{
			"id": "v-1", "code": "MEVABE25", "scope": "SHOP", "shop_id": shopID,
			"is_active": true, "eligible": true, "discount_type": "FIXED",
			"value_vnd": int64(25000), "min_order_vnd": int64(200000),
		},
	}

	t.Run("missing shop_id returns exact error message", func(t *testing.T) {
		gw := &mockGateway{vouchersResp: sampleVouchers}
		reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
		res := reg.Execute(context.Background(), tools.CallContext{UserID: "u1", RawBearer: "Bearer tok"}, tools.ToolListVouchers, nil)
		if res.OK {
			t.Fatalf("expected OK=false without shop_id")
		}
		const wantErr = "Chỉ tra cứu mã giảm giá trên website cửa hàng."
		if res.Error != wantErr {
			t.Fatalf("error = %q, want %q", res.Error, wantErr)
		}
		if gw.getCartCalls != 0 || gw.listVouchersCalls != 0 {
			t.Fatalf("must not call gateway when shop_id is empty")
		}
	})

	t.Run("anonymous user does not call GetCart and omits cart_subtotal_vnd", func(t *testing.T) {
		gw := &mockGateway{vouchersResp: sampleVouchers}
		reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
		res := reg.Execute(context.Background(), tools.CallContext{ShopID: shopID}, tools.ToolListVouchers, nil)
		if !res.OK {
			t.Fatalf("expected OK=true, got %+v", res)
		}
		if gw.getCartCalls != 0 {
			t.Fatalf("anonymous user must NOT read cart, got %d GetCart calls", gw.getCartCalls)
		}
		if res.Private {
			t.Fatalf("anonymous list_vouchers without cart_subtotal_vnd must have Private=false")
		}
		if _, hasSub := res.Data["cart_subtotal_vnd"]; hasSub {
			t.Fatalf("anonymous list_vouchers must omit cart_subtotal_vnd")
		}
		items := res.Data["vouchers"].([]tools.VoucherItem)
		if len(items) != 1 || items[0].EstimatedDiscountVND != 0 || items[0].ShortfallVND != 0 {
			t.Fatalf("unexpected anonymous voucher result: %+v", items)
		}
	})

	t.Run("cart error degrades gracefully and still returns vouchers without cart_subtotal_vnd", func(t *testing.T) {
		gw := &mockGateway{
			cartErr:      errors.New("cart service 503"),
			vouchersResp: sampleVouchers,
		}
		reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
		res := reg.Execute(context.Background(), tools.CallContext{
			UserID:    "buyer-1",
			UserRole:  "buyer",
			ShopID:    shopID,
			RawBearer: "Bearer buyer-jwt",
		}, tools.ToolListVouchers, nil)
		if !res.OK {
			t.Fatalf("expected OK=true on cart error, got %+v", res)
		}
		if gw.getCartCalls != 1 || gw.listVouchersCalls != 1 || gw.lastVoucherOrderAmt != 0 {
			t.Fatalf("unexpected gateway calls: cart=%d vouchers=%d orderAmt=%d", gw.getCartCalls, gw.listVouchersCalls, gw.lastVoucherOrderAmt)
		}
		if _, hasSub := res.Data["cart_subtotal_vnd"]; hasSub {
			t.Fatalf("cart error must omit cart_subtotal_vnd")
		}
		if res.Private {
			t.Fatalf("without cart_subtotal_vnd, Private should be false")
		}
		items := res.Data["vouchers"].([]tools.VoucherItem)
		if len(items) != 1 || items[0].Code != "MEVABE25" {
			t.Fatalf("expected vouchers returned on cart error, got %+v", items)
		}
	})
}

func TestHTTPGatewayClient_ListShopVouchersAndGetCart(t *testing.T) {
	t.Parallel()

	var voucherAttempts atomic.Int32
	var cartAttempts atomic.Int32
	var lastVoucherQuery string
	var lastVoucherAuth string
	var lastCartQuery string
	var lastCartAuth string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/vouchers":
			lastVoucherQuery = r.URL.RawQuery
			lastVoucherAuth = r.Header.Get("Authorization")
			if voucherAttempts.Add(1) == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"vouchers": []map[string]any{
					{"id": "v-1", "code": "NHACOBE10", "scope": "SHOP", "shop_id": "shop-1", "is_active": true},
				},
			})
		case "/api/v1/cart":
			lastCartQuery = r.URL.RawQuery
			lastCartAuth = r.Header.Get("Authorization")
			if cartAttempts.Add(1) == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"cart": map[string]any{
					"user_id": "u-1",
					"shop_groups": []map[string]any{
						{"shop_id": "shop-1", "subtotal_vnd": 300000},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client, err := tools.NewHTTPGatewayClient(srv.URL, 2*time.Second, resilience.NewCircuitBreaker(5, time.Second))
	if err != nil {
		t.Fatalf("NewHTTPGatewayClient: %v", err)
	}

	// Anonymous ListShopVouchers succeeds without Authorization header and retries GET on 503.
	vouchers, err := client.ListShopVouchers(context.Background(), "", "shop-1", 0)
	if err != nil {
		t.Fatalf("anonymous ListShopVouchers: %v", err)
	}
	if len(vouchers) != 1 || voucherAttempts.Load() != 2 {
		t.Fatalf("expected 1 voucher after 2 attempts, got len=%d attempts=%d", len(vouchers), voucherAttempts.Load())
	}
	if lastVoucherAuth != "" {
		t.Fatalf("anonymous ListShopVouchers must not send Authorization header, got %q", lastVoucherAuth)
	}
	if lastVoucherQuery != "sales_channel=STOREFRONT&scope=SHOP&shop_id=shop-1&storefront_shop_id=shop-1" {
		t.Fatalf("unexpected voucher query: %q", lastVoucherQuery)
	}

	// Authenticated ListShopVouchers forwards JWT and order_amount_vnd.
	_, err = client.ListShopVouchers(context.Background(), "buyer.jwt.tok", "shop-1", 450000)
	if err != nil {
		t.Fatalf("authed ListShopVouchers: %v", err)
	}
	if lastVoucherAuth != "Bearer buyer.jwt.tok" {
		t.Fatalf("expected Bearer JWT on ListShopVouchers, got %q", lastVoucherAuth)
	}
	if lastVoucherQuery != "order_amount_vnd=450000&sales_channel=STOREFRONT&scope=SHOP&shop_id=shop-1&storefront_shop_id=shop-1" {
		t.Fatalf("unexpected authed voucher query: %q", lastVoucherQuery)
	}

	// GetCart requires JWT.
	if _, err := client.GetCart(context.Background(), "", "shop-1"); !errors.Is(err, tools.ErrMissingBearerToken) {
		t.Fatalf("GetCart without token: got %v, want ErrMissingBearerToken", err)
	}

	// GetCart retries GET on 503, forwards JWT, and unwraps "cart" object.
	cart, err := client.GetCart(context.Background(), "buyer.jwt.tok", "shop-1")
	if err != nil {
		t.Fatalf("GetCart: %v", err)
	}
	if cartAttempts.Load() != 2 || lastCartAuth != "Bearer buyer.jwt.tok" || lastCartQuery != "shop_id=shop-1" {
		t.Fatalf("unexpected GetCart request: attempts=%d auth=%q query=%q", cartAttempts.Load(), lastCartAuth, lastCartQuery)
	}
	if cart["user_id"] != "u-1" {
		t.Fatalf("expected unwrapped cart user_id=u-1, got %+v", cart)
	}
}

func TestListVouchers_LocalizesIneligibleReason(t *testing.T) {
	t.Parallel()

	const shopID = "shop-nha-co-be"

	cases := []struct {
		name            string
		eligible        bool
		rawReason       string
		minOrderVND     int64
		cartSubtotalVND int64
		wantReason      string
		wantShortfall   int64
	}{
		{
			name:       "deleted",
			rawReason:  "voucher has been deleted",
			wantReason: "Mã giảm giá đã bị xóa.",
		},
		{
			name:       "paused",
			rawReason:  "voucher is paused",
			wantReason: "Mã giảm giá đang tạm ngưng.",
		},
		{
			name:       "inactive",
			rawReason:  "voucher is inactive",
			wantReason: "Mã giảm giá hiện không còn hiệu lực.",
		},
		{
			name:       "not started yet",
			rawReason:  "voucher has not started yet",
			wantReason: "Mã chưa đến thời gian áp dụng.",
		},
		{
			name:       "expired",
			rawReason:  "voucher has expired",
			wantReason: "Mã giảm giá đã hết hạn sử dụng.",
		},
		{
			name:       "out of quota",
			rawReason:  "voucher is out of quota",
			wantReason: "Mã giảm giá đã hết lượt sử dụng.",
		},
		{
			name:       "budget exhausted",
			rawReason:  "voucher budget exhausted",
			wantReason: "Mã giảm giá đã hết ngân sách khuyến mãi.",
		},
		{
			name:       "per-user limit reached",
			rawReason:  "per-user usage limit reached",
			wantReason: "Bạn đã dùng hết lượt áp dụng mã này.",
		},
		{
			name:       "new user only code",
			rawReason:  "VOUCHER_NEW_USER_ONLY",
			wantReason: "Mã chỉ áp dụng cho khách hàng mua lần đầu tại cửa hàng.",
		},
		{
			name:       "new user only with detail message",
			rawReason:  "VOUCHER_NEW_USER_ONLY: Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng.",
			wantReason: "Mã chỉ áp dụng cho khách hàng mua lần đầu tại cửa hàng.",
		},
		{
			name:       "order history check unavailable code",
			rawReason:  "ORDER_HISTORY_CHECK_UNAVAILABLE",
			wantReason: "Không thể xác minh lịch sử đơn hàng lúc này. Vui lòng thử lại sau.",
		},
		{
			name:       "order history check unavailable with detail message",
			rawReason:  "ORDER_HISTORY_CHECK_UNAVAILABLE: Không thể xác minh lịch sử đơn hàng. Vui lòng thử lại sau.",
			wantReason: "Không thể xác minh lịch sử đơn hàng lúc này. Vui lòng thử lại sau.",
		},
		{
			name:            "minimum order with shortfall leaves ineligible_reason empty",
			rawReason:       "minimum order 250000 VND not met (shortfall 50000 VND)",
			minOrderVND:     250000,
			cartSubtotalVND: 200000,
			wantReason:      "",
			wantShortfall:   50000,
		},
		{
			name:        "minimum order without shortfall formats min_order_vnd",
			rawReason:   "minimum order 250000 VND not met (shortfall 50000 VND)",
			minOrderVND: 250000,
			wantReason:  "Áp dụng cho đơn từ 250.000₫",
		},
		{
			name:       "minimum order without shortfall parses amount from reason when min_order_vnd is zero",
			rawReason:  "minimum order 300000 VND not met (shortfall 100000 VND)",
			wantReason: "Áp dụng cho đơn từ 300.000₫",
		},
		{
			name:       "minimum order without amount falls back to generic Vietnamese message",
			rawReason:  "minimum order not met",
			wantReason: "Mã giảm giá chưa đủ điều kiện áp dụng.",
		},
		{
			name:       "unknown English string falls back and never leaks English",
			rawReason:  "voucher requires vip membership",
			wantReason: "Mã giảm giá chưa đủ điều kiện áp dụng.",
		},
		{
			name:       "unknown internal error code falls back",
			rawReason:  "CATEGORY_MISMATCH",
			wantReason: "Mã giảm giá chưa đủ điều kiện áp dụng.",
		},
		{
			name:       "eligible voucher clears stale ineligible_reason",
			eligible:   true,
			rawReason:  "voucher is paused",
			wantReason: "",
		},
		{
			name:       "empty raw reason stays empty",
			rawReason:  "",
			wantReason: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			gw := &mockGateway{
				vouchersResp: []map[string]any{
					{
						"id":                "v-1",
						"code":              "TEST10",
						"name":              "Giảm 10%",
						"scope":             "SHOP",
						"shop_id":           shopID,
						"is_active":         true,
						"eligible":          tc.eligible,
						"ineligible_reason": tc.rawReason,
						"discount_type":     "PERCENT",
						"discount_percent":  int32(10),
						"min_order_vnd":     tc.minOrderVND,
					},
				},
			}
			cc := tools.CallContext{ShopID: shopID}
			if tc.cartSubtotalVND > 0 {
				gw.cartResp = map[string]any{
					"user_id": "buyer-1",
					"shop_groups": []map[string]any{
						{
							"shop_id": shopID,
							"items": []map[string]any{
								{"sku_id": "sku-1", "shop_id": shopID, "price_vnd": tc.cartSubtotalVND, "quantity": int32(1), "unavailable": false},
							},
						},
					},
				}
				cc.UserID = "buyer-1"
				cc.UserRole = "buyer"
				cc.RawBearer = "Bearer buyer-jwt"
			}

			reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
			res := reg.Execute(context.Background(), cc, tools.ToolListVouchers, nil)
			if !res.OK {
				t.Fatalf("expected OK=true, got %+v", res)
			}
			items := res.Data["vouchers"].([]tools.VoucherItem)
			if len(items) != 1 {
				t.Fatalf("expected 1 voucher, got %d", len(items))
			}
			if items[0].IneligibleReason != tc.wantReason {
				t.Errorf("IneligibleReason = %q, want %q", items[0].IneligibleReason, tc.wantReason)
			}
			if items[0].ShortfallVND != tc.wantShortfall {
				t.Errorf("ShortfallVND = %d, want %d", items[0].ShortfallVND, tc.wantShortfall)
			}
		})
	}
}
