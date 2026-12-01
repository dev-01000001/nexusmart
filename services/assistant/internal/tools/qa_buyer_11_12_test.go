package tools_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

func TestQABuyer11_GetOrderStatusResolvesOrderCodeFallback(t *testing.T) {
	t.Parallel()

	gw := &mockGateway{
		getOrderErr: &resilience.HTTPStatusError{StatusCode: http.StatusNotFound, Body: "not found"},
		buyerOrders: []map[string]any{
			{
				"id":                 "e243dd48-5554-42e5-919f-9250cf5d9d9f",
				"order_code":         "NM-20261201-E7B7899A",
				"shop_id":            "shop-gml",
				"storefront_shop_id": "shop-gml",
				"sales_channel":      "STOREFRONT",
				"status":             "COMPLETED",
				"total_payable_vnd":  int64(428000),
			},
		},
	}
	reg := tools.NewRegistry(nil, nil, gw, testGuardrail{}, nil)
	cc := tools.CallContext{
		UserID:    "buyer-3",
		UserRole:  "buyer",
		ShopID:    "shop-gml",
		RawBearer: "Bearer buyer-jwt-123",
	}

	res := reg.Execute(context.Background(), cc, tools.ToolGetOrderStatus, map[string]any{
		"order_id": "NM-20261201-E7B7899A",
	})
	if !res.OK || !res.Private {
		t.Fatalf("expected order_code fallback lookup to succeed, got %+v", res)
	}
	if gw.lastBearer != "Bearer buyer-jwt-123" {
		t.Errorf("expected buyer JWT forwarded verbatim, got %q", gw.lastBearer)
	}
	ord, ok := res.Data["order"].(map[string]any)
	if !ok || ord["order_code"] != "NM-20261201-E7B7899A" {
		t.Fatalf("expected matched order in Data.order, got %+v", res.Data)
	}

	// Non-existent order_code still fails safely without leaking details.
	resMiss := reg.Execute(context.Background(), cc, tools.ToolGetOrderStatus, map[string]any{
		"order_id": "NM-20261201-NOTFOUND",
	})
	if resMiss.OK {
		t.Fatalf("expected non-existent order_code to fail, got %+v", resMiss)
	}
}

func TestQABuyer12_AddToCartSKUCodeOutOfStockConfirmAndExecute(t *testing.T) {
	t.Parallel()

	const (
		shopGML      = "shop-gml"
		skuUUIDS     = "641e6ea6-25f9-4e3d-a445-589413332388"
		skuUUIDOOS   = "752f7fb7-36fa-4e3d-a445-589413332399"
		skuUUIDOther = "863a8ac8-47ab-4e3d-a445-589413332300"
	)

	memRet := retriever.NewInMemoryRetriever([]retriever.ProductHit{
		{
			ID:          "prod-am-chen",
			ShopID:      shopGML,
			Name:        "Bộ ấm chén gốm mộc pha trà xanh",
			MinPriceVND: 520000,
			MaxPriceVND: 680000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: skuUUIDS, SKUCode: "GML-AC01-S", Name: "Size S", PriceVND: 520000, AvailableStock: 8},
				{ID: skuUUIDOOS, SKUCode: "GML-AC01-L", Name: "Size L", PriceVND: 680000, AvailableStock: 0},
			},
		},
		{
			ID:          "prod-other",
			ShopID:      "shop-other",
			Name:        "Áo thun đối thủ",
			MinPriceVND: 199000,
			InStock:     true,
			SKUs: []retriever.SKUHit{
				{ID: skuUUIDOther, SKUCode: "OTH-01-M", Name: "M", PriceVND: 199000, AvailableStock: 5},
			},
		},
	}, testGuardrail{})

	gw := &mockGateway{}
	reg := tools.NewRegistry(memRet, nil, gw, testGuardrail{}, nil)
	ctx := context.Background()
	buyerCC := tools.CallContext{
		UserID:    "buyer-3",
		UserRole:  "buyer",
		ShopID:    shopGML,
		RawBearer: "Bearer buyer-own-jwt",
	}

	t.Run("resolves real sku_code to canonical UUID and asks for confirmation", func(t *testing.T) {
		res := reg.Execute(ctx, buyerCC, tools.ToolAddToCart, map[string]any{
			"sku_id":   "GML-AC01-S",
			"quantity": 1,
		})
		if !res.OK || !res.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("expected requires_confirmation without mutating cart, got res=%+v calls=%d", res, gw.addCartCalls)
		}
		if res.Data["sku_id"] != skuUUIDS {
			t.Errorf("expected canonical UUID sku_id=%q, got %v", skuUUIDS, res.Data["sku_id"])
		}
		if res.Data["sku_code"] != "GML-AC01-S" {
			t.Errorf("expected sku_code=GML-AC01-S, got %v", res.Data["sku_code"])
		}
		if res.Data["product_name"] != "Bộ ấm chén gốm mộc pha trà xanh" {
			t.Errorf("expected authoritative product_name, got %v", res.Data["product_name"])
		}
		if res.Data["price_vnd"] != int64(520000) {
			t.Errorf("expected authoritative price_vnd=520000, got %v", res.Data["price_vnd"])
		}
	})

	t.Run("out of stock SKU is rejected BEFORE confirmation (no confirmation prompt)", func(t *testing.T) {
		resByCode := reg.Execute(ctx, buyerCC, tools.ToolAddToCart, map[string]any{
			"sku_id":   "GML-AC01-L",
			"quantity": 1,
		})
		if resByCode.OK || resByCode.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("out-of-stock SKU must fail without confirmation, got res=%+v calls=%d", resByCode, gw.addCartCalls)
		}
		if !strings.Contains(strings.ToLower(resByCode.Error), "hết hàng") {
			t.Errorf("expected Vietnamese out-of-stock message, got %q", resByCode.Error)
		}

		resByUUID := reg.Execute(ctx, buyerCC, tools.ToolAddToCart, map[string]any{
			"sku_id":   skuUUIDOOS,
			"quantity": 1,
		})
		if resByUUID.OK || resByUUID.RequiresConfirmation {
			t.Fatalf("out-of-stock SKU by UUID must fail without confirmation, got %+v", resByUUID)
		}
	})

	t.Run("cross-shop sku_code is rejected", func(t *testing.T) {
		res := reg.Execute(ctx, buyerCC, tools.ToolAddToCart, map[string]any{
			"sku_id":   "OTH-01-M",
			"quantity": 1,
		})
		if res.OK || res.RequiresConfirmation || gw.addCartCalls != 0 {
			t.Fatalf("cross-shop sku_code must be rejected, got %+v", res)
		}
	})

	t.Run("confirmed add_to_cart calls gateway with canonical UUID and buyer JWT", func(t *testing.T) {
		confirmedCC := buyerCC
		confirmedCC.Confirmed = true
		res := reg.Execute(ctx, confirmedCC, tools.ToolAddToCart, map[string]any{
			"sku_id":   "GML-AC01-S",
			"quantity": 2,
		})
		if !res.OK || res.RequiresConfirmation || gw.addCartCalls != 1 {
			t.Fatalf("expected confirmed add_to_cart to call gateway once, got res=%+v calls=%d", res, gw.addCartCalls)
		}
		if gw.lastBearer != "Bearer buyer-own-jwt" {
			t.Errorf("expected verbatim buyer JWT, got %q", gw.lastBearer)
		}
		if res.Data["sku_id"] != skuUUIDS || res.Data["sku_code"] != "GML-AC01-S" {
			t.Errorf("unexpected confirmed data: %+v", res.Data)
		}
	})
}
