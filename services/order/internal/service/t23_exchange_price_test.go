package service

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/services/order/internal/events"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const wantExchangePriceHigherMsg = "EXCHANGE_PRICE_HIGHER: Phân loại muốn đổi có giá cao hơn phân loại đã mua. Vui lòng chọn phân loại cùng giá hoặc chuyển sang trả hàng/hoàn tiền."

type t23SpyProductClient struct {
	*mockProductClient
	spyMu          sync.Mutex
	batchCallCount int
	lastBatchIDs   []string
}

func (c *t23SpyProductClient) GetSKUsBatch(ctx context.Context, req *productv1.GetSKUsBatchRequest, opts ...grpc.CallOption) (*productv1.GetSKUsBatchResponse, error) {
	c.spyMu.Lock()
	c.batchCallCount++
	c.lastBatchIDs = append([]string(nil), req.GetSkuIds()...)
	c.spyMu.Unlock()
	return c.mockProductClient.GetSKUsBatch(ctx, req, opts...)
}

func (c *t23SpyProductClient) resetBatchSpy() {
	c.spyMu.Lock()
	c.batchCallCount = 0
	c.lastBatchIDs = nil
	c.spyMu.Unlock()
}

func (c *t23SpyProductClient) snapshotBatchSpy() (int, []string) {
	c.spyMu.Lock()
	defer c.spyMu.Unlock()
	return c.batchCallCount, append([]string(nil), c.lastBatchIDs...)
}

func newT23ExchangeHarness() (*testHarness, *t23SpyProductClient) {
	h := newTestHarness()
	spy := &t23SpyProductClient{mockProductClient: h.product}
	h.svc.clients.Product = spy

	// Product phone-1 with multiple price tiers in shop-1.
	h.product.skus["sku-256gb"] = &productv1.SKU{
		Id:                "sku-256gb",
		ProductId:         "prod-phone",
		ShopId:            "shop-1",
		ProductName:       "Smartphone X",
		Name:              "256 GB / Black",
		PriceVnd:          10000000,
		Stock:             20,
		AvailableStock:    20,
		Version:           1,
		WeightGrams:       300,
		CommissionRateBps: 500,
		IsActive:          true,
	}
	h.product.skus["sku-256gb-white"] = &productv1.SKU{
		Id:                "sku-256gb-white",
		ProductId:         "prod-phone",
		ShopId:            "shop-1",
		ProductName:       "Smartphone X",
		Name:              "256 GB / White",
		PriceVnd:          10000000,
		Stock:             20,
		AvailableStock:    20,
		Version:           1,
		WeightGrams:       300,
		CommissionRateBps: 500,
		IsActive:          true,
	}
	h.product.skus["sku-128gb"] = &productv1.SKU{
		Id:                "sku-128gb",
		ProductId:         "prod-phone",
		ShopId:            "shop-1",
		ProductName:       "Smartphone X",
		Name:              "128 GB / Black",
		PriceVnd:          8000000,
		Stock:             20,
		AvailableStock:    20,
		Version:           1,
		WeightGrams:       300,
		CommissionRateBps: 500,
		IsActive:          true,
	}
	h.product.skus["sku-1tb"] = &productv1.SKU{
		Id:                "sku-1tb",
		ProductId:         "prod-phone",
		ShopId:            "shop-1",
		ProductName:       "Smartphone X",
		Name:              "1 TB / Titanium",
		PriceVnd:          15000000,
		Stock:             20,
		AvailableStock:    20,
		Version:           1,
		WeightGrams:       300,
		CommissionRateBps: 500,
		IsActive:          true,
	}
	return h, spy
}

func deliverT23Order(t *testing.T, h *testHarness, idemKey string, items []*orderv1.CheckoutItemInput) *orderv1.Order {
	t.Helper()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey:   idemKey,
		BuyerId:          "buyer-1",
		AddressId:        "addr-buyer-1",
		Items:            items,
		PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		SalesChannel:     SalesChannelStorefront,
		StorefrontShopId: "shop-1",
	})
	if err != nil {
		t.Fatalf("CreateCheckout(%s): %v", idemKey, err)
	}
	ord := resp.GetOrders()[0]
	if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
		EventID:         "ev-pay-" + idemKey,
		EventType:       events.SubjectPaymentSucceeded,
		CheckoutGroupID: resp.GetCheckoutGroupId(),
		PaymentID:       resp.GetPaymentId(),
		Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
	}); err != nil {
		t.Fatalf("HandlePaymentResult(%s): %v", idemKey, err)
	}
	shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
		OrderId: ord.GetId(),
		ShopId:  "shop-1",
	})
	if err != nil {
		t.Fatalf("SellerShipOrder(%s): %v", idemKey, err)
	}
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-deliv-"+idemKey, events.ShipmentUpdatedPayload{
		OrderID:      ord.GetId(),
		Status:       "delivered",
		TrackingCode: shipResp.GetTrackingCode(),
	}); err != nil {
		t.Fatalf("HandleShipmentUpdated(%s): %v", idemKey, err)
	}
	got, err := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord.GetId()})
	if err != nil {
		t.Fatalf("GetOrder(%s): %v", idemKey, err)
	}
	return got.GetOrder()
}

func assertExchangePriceHigherErr(t *testing.T, err error, contextLabel string) {
	t.Helper()
	if err == nil {
		t.Fatalf("%s: expected EXCHANGE_PRICE_HIGHER FailedPrecondition error, got nil", contextLabel)
	}
	if status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("%s: status code = %v, want FailedPrecondition (err=%v)", contextLabel, status.Code(err), err)
	}
	if gotMsg := status.Convert(err).Message(); gotMsg != wantExchangePriceHigherMsg {
		t.Fatalf("%s: error message = %q, want %q", contextLabel, gotMsg, wantExchangePriceHigherMsg)
	}
}

func TestT23_ExchangeToMoreExpensiveSKU_BlockedOnCreateAndExecutionPaths(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	t.Run("BuyerCreateRequest_HigherPriceSKU_Rejected", func(t *testing.T) {
		h, spy := newT23ExchangeHarness()
		ord := deliverT23Order(t, h, "t23-create-higher", []*orderv1.CheckoutItemInput{
			{SkuId: "sku-256gb", Quantity: 1},
		})

		spy.resetBatchSpy()
		_, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:       ord.GetId(),
			Reason:        "Muốn đổi sang bản 1 TB",
			ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId: "sku-1tb",
		})
		assertExchangePriceHigherErr(t, err, "RequestReturn higher-price SKU")

		calls, batchIDs := spy.snapshotBatchSpy()
		if calls != 1 {
			t.Fatalf("expected 1 GetSKUsBatch call in validateExchangeSKU, got %d", calls)
		}
		joined := strings.Join(batchIDs, ",")
		if !strings.Contains(joined, "sku-1tb") || !strings.Contains(joined, "sku-256gb") {
			t.Fatalf("expected GetSKUsBatch to include both target and original SKU IDs, got %v", batchIDs)
		}

		// Order must remain DELIVERED without creating a return request.
		got, gErr := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord.GetId()})
		if gErr != nil || got.GetOrder().GetStatus() != orderv1.OrderStatus_ORDER_STATUS_DELIVERED {
			t.Fatalf("order after rejected RequestReturn = (%v, %v), want DELIVERED", got.GetOrder().GetStatus(), gErr)
		}
	})

	t.Run("SellerExecutionWithOverride_HigherPriceSKU_Rejected", func(t *testing.T) {
		h, spy := newT23ExchangeHarness()
		ord := deliverT23Order(t, h, "t23-seller-override-higher", []*orderv1.CheckoutItemInput{
			{SkuId: "sku-256gb", Quantity: 1},
		})

		// Buyer creates a valid same-price exchange request first.
		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:       ord.GetId(),
			Reason:        "Đổi màu trắng",
			ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId: "sku-256gb-white",
		})
		if err != nil {
			t.Fatalf("RequestReturn(same price): %v", err)
		}
		retID := reqRet.GetReturnRequestId()

		reserveBefore := len(h.product.reserveCalls)
		spy.resetBatchSpy()
		// Seller tries to override exchange_sku_id to the more expensive 1 TB variant.
		_, err = h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
			ExchangeSkuId:   "sku-1tb",
			Note:            "Thử đổi sang 1 TB",
		})
		assertExchangePriceHigherErr(t, err, "RespondReturn seller override higher-price SKU")

		if len(h.product.reserveCalls) != reserveBefore {
			t.Fatalf("rejected exchange must NOT reserve stock, got %d new calls", len(h.product.reserveCalls)-reserveBefore)
		}
		if calls, _ := spy.snapshotBatchSpy(); calls != 1 {
			t.Fatalf("expected 1 GetSKUsBatch call during seller execution, got %d", calls)
		}
		retAfter, gErr := h.svc.GetReturnRequest(sellerCtx, &orderv1.GetReturnRequestRequest{ReturnRequestId: retID})
		if gErr != nil || retAfter.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_PENDING ||
			retAfter.GetReturnRequest().GetReplacementOrderId() != "" {
			t.Fatalf("return request must stay PENDING without replacement order, got (%+v, %v)", retAfter, gErr)
		}
	})

	t.Run("SellerExecutionAfterTargetPriceIncreasedAlone_Rejected", func(t *testing.T) {
		h, _ := newT23ExchangeHarness()
		ord := deliverT23Order(t, h, "t23-target-rose-later", []*orderv1.CheckoutItemInput{
			{SkuId: "sku-256gb", Quantity: 1},
		})

		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:       ord.GetId(),
			Reason:        "Đổi màu trắng",
			ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId: "sku-256gb-white",
		})
		if err != nil {
			t.Fatalf("RequestReturn(same price): %v", err)
		}

		// Only the target variant gets raised above the original SKU price before execution.
		h.product.skus["sku-256gb-white"].PriceVnd = 12000000

		reserveBefore := len(h.product.reserveCalls)
		_, err = h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: reqRet.GetReturnRequestId(),
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
		})
		assertExchangePriceHigherErr(t, err, "RespondReturn after target price rose alone")
		if len(h.product.reserveCalls) != reserveBefore {
			t.Fatalf("rejected exchange must NOT reserve stock")
		}
	})

	t.Run("AdminExecutionWithOverride_HigherPriceSKU_Rejected", func(t *testing.T) {
		h, _ := newT23ExchangeHarness()
		ord := deliverT23Order(t, h, "t23-admin-override-higher", []*orderv1.CheckoutItemInput{
			{SkuId: "sku-256gb", Quantity: 1},
		})

		reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId: ord.GetId(),
			Reason:  "Lỗi máy",
		})
		if err != nil {
			t.Fatalf("RequestReturn(REFUND): %v", err)
		}
		retID := reqRet.GetReturnRequestId()
		if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
			Note:            "Từ chối",
		}); err != nil {
			t.Fatalf("RespondReturn(REJECT): %v", err)
		}
		if _, err := h.svc.EscalateReturn(buyerCtx, &orderv1.EscalateReturnRequest{
			ReturnRequestId: retID,
			Reason:          "Khiếu nại",
		}); err != nil {
			t.Fatalf("EscalateReturn: %v", err)
		}

		reserveBefore := len(h.product.reserveCalls)
		_, err = h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
			ReturnRequestId: retID,
			Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_EXCHANGE,
			ExchangeSkuId:   "sku-1tb",
			Note:            "Thử đổi sang 1 TB",
		})
		assertExchangePriceHigherErr(t, err, "AdminResolveReturn override higher-price SKU")
		if len(h.product.reserveCalls) != reserveBefore {
			t.Fatalf("rejected admin exchange must NOT reserve stock")
		}
	})
}

func TestT23_ExchangeSamePriceAndCheaper_Allowed(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	cases := []struct {
		name      string
		idemKey   string
		targetSKU string
	}{
		{name: "SamePrice", idemKey: "t23-same-price", targetSKU: "sku-256gb-white"},
		{name: "CheaperPrice", idemKey: "t23-cheaper-price", targetSKU: "sku-128gb"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, _ := newT23ExchangeHarness()
			ord := deliverT23Order(t, h, tc.idemKey, []*orderv1.CheckoutItemInput{
				{SkuId: "sku-256gb", Quantity: 1},
			})

			reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
				OrderId:       ord.GetId(),
				Reason:        "Đổi phân loại",
				ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
				ExchangeSkuId: tc.targetSKU,
			})
			if err != nil {
				t.Fatalf("RequestReturn(%s): %v", tc.targetSKU, err)
			}

			resp, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
				ReturnRequestId: reqRet.GetReturnRequestId(),
				Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
				Note:            "Chấp nhận đổi hàng",
			})
			if err != nil {
				t.Fatalf("RespondReturn(%s): %v", tc.targetSKU, err)
			}
			if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED ||
				resp.GetReturnRequest().GetReplacementOrderId() == "" {
				t.Fatalf("expected EXCHANGED with replacement order, got %+v", resp.GetReturnRequest())
			}
		})
	}
}

func TestT23_ExchangeAfterFlashSale_UsesUnitPriceVNDNotEffectivePrice(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	h, _ := newT23ExchangeHarness()
	now := time.Now().UTC()
	// Flash sale: list price UnitPriceVND = 10,000,000, flash sale EffectiveUnitPriceVND = 7,000,000.
	h.promo.flashSales = []*promotionv1.FlashSale{
		{
			Id:       "fs-t23",
			StartsAt: timestamppb.New(now.Add(-10 * time.Minute)),
			EndsAt:   timestamppb.New(now.Add(30 * time.Minute)),
			Items: []*promotionv1.FlashSaleItem{
				{
					Id:             "fsi-t23-256gb",
					SkuId:          "sku-256gb",
					ShopId:         "shop-1",
					FlashPriceVnd:  7000000,
					TotalSlots:     10,
					RemainingSlots: 10,
				},
			},
		},
	}
	h.promo.breakdown = &promotionv1.DiscountBreakdown{
		Shops: []*promotionv1.ShopDiscountBreakdown{
			{
				ShopId:               "shop-1",
				SubtotalVnd:          10000000,
				FlashSaleDiscountVnd: 3000000,
				ShippingFeeVnd:       30000,
			},
		},
	}

	ord := deliverT23Order(t, h, "t23-flash-sale", []*orderv1.CheckoutItemInput{
		{SkuId: "sku-256gb", Quantity: 1, FlashSaleItemId: "fsi-t23-256gb"},
	})
	if len(ord.GetItems()) != 1 ||
		ord.GetItems()[0].GetUnitPriceVnd() != 10000000 ||
		ord.GetItems()[0].GetEffectiveUnitPriceVnd() != 7000000 {
		t.Fatalf("unexpected flash-sale order item prices: %+v", ord.GetItems())
	}

	// Lower original SKU's current catalog price to 7,500,000 so ONLY UnitPriceVND (10,000,000)
	// — and neither EffectiveUnitPriceVND (7,000,000) nor current original SKU price (7,500,000) —
	// allows exchanging to the 10,000,000 same-tier variant.
	h.product.skus["sku-256gb"].PriceVnd = 7500000

	// Target higher than list UnitPriceVND (15,000,000 > 10,000,000) must still be rejected.
	_, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Đổi sang 1 TB",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-1tb",
	})
	assertExchangePriceHigherErr(t, err, "FlashSale order exchange to 15M SKU")

	// Target equal to list UnitPriceVND (10,000,000) must succeed even though EffectiveUnitPriceVND was 7,000,000.
	reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Đổi sang màu trắng cùng phân khúc",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-256gb-white",
	})
	if err != nil {
		t.Fatalf("RequestReturn(same list UnitPriceVND after flash sale): %v", err)
	}
	resp, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: reqRet.GetReturnRequestId(),
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
	})
	if err != nil {
		t.Fatalf("RespondReturn(same list UnitPriceVND after flash sale): %v", err)
	}
	if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED {
		t.Fatalf("status = %v, want EXCHANGED", resp.GetReturnRequest().GetStatus())
	}
}

func TestT23_ExchangeAfterShopRaisesAllVariantPrices_AllowedAtNewOriginalPrice(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	h, _ := newT23ExchangeHarness()
	ord := deliverT23Order(t, h, "t23-price-raised-all", []*orderv1.CheckoutItemInput{
		{SkuId: "sku-256gb", Quantity: 1},
	})

	// Shop raises every variant's price after purchase:
	// 256 GB variants: 10,000,000 -> 12,000,000; 1 TB variant: 15,000,000 -> 18,000,000.
	h.product.skus["sku-256gb"].PriceVnd = 12000000
	h.product.skus["sku-256gb-white"].PriceVnd = 12000000
	h.product.skus["sku-1tb"].PriceVnd = 18000000

	// Upgrading to 1 TB (18M > 12M) is still blocked.
	_, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Đổi sang 1 TB",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-1tb",
	})
	assertExchangePriceHigherErr(t, err, "Raised prices: exchange to higher tier 1 TB")

	// Exchanging to the peer 256 GB variant at the new price (12M <= max(10M, 12M)) succeeds.
	reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Đổi sang màu trắng",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-256gb-white",
	})
	if err != nil {
		t.Fatalf("RequestReturn(peer variant at raised price): %v", err)
	}
	resp, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: reqRet.GetReturnRequestId(),
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
	})
	if err != nil {
		t.Fatalf("RespondReturn(peer variant at raised price): %v", err)
	}
	if resp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED {
		t.Fatalf("status = %v, want EXCHANGED", resp.GetReturnRequest().GetStatus())
	}
}

func TestT23_ExchangeMultiItemOrder_DoesNotLeakOtherProductOrUpgradeBundle(t *testing.T) {
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	t.Run("DifferentProductHigherPriceDoesNotInflateCap", func(t *testing.T) {
		h, _ := newT23ExchangeHarness()
		// Order has cheap product prod-1 (1M) + expensive product prod-phone (15M) in same shop.
		h.product.skus["sku-1-pro"] = &productv1.SKU{
			Id:                "sku-1-pro",
			ProductId:         "prod-1",
			ShopId:            "shop-1",
			ProductName:       "Mechanical Keyboard",
			Name:              "Pro Aluminum",
			PriceVnd:          2500000,
			Stock:             10,
			AvailableStock:    10,
			Version:           1,
			WeightGrams:       900,
			CommissionRateBps: 500,
			IsActive:          true,
		}
		ord := deliverT23Order(t, h, "t23-two-products", []*orderv1.CheckoutItemInput{
			{SkuId: "sku-1", Quantity: 1},   // prod-1 @ 1,000,000
			{SkuId: "sku-1tb", Quantity: 1}, // prod-phone @ 15,000,000
		})

		// Exchanging prod-1 (1M) to prod-1 Pro (2.5M) must fail even though prod-phone (15M) is in the order.
		_, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:       ord.GetId(),
			Reason:        "Đổi sang bản Pro",
			ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId: "sku-1-pro",
		})
		assertExchangePriceHigherErr(t, err, "Different product must not inflate price cap")
	})

	t.Run("MixedPriceVariantsOfSameProduct_BlocksUpgradingAllUnitsToHigherVariant", func(t *testing.T) {
		h, _ := newT23ExchangeHarness()
		// Order has 1x 256 GB (10M) + 1x 1 TB (15M) = 25M total for 2 units.
		// Replacing both units with 2x 1 TB would be 30M > 25M and must be blocked.
		ord := deliverT23Order(t, h, "t23-mixed-same-product", []*orderv1.CheckoutItemInput{
			{SkuId: "sku-256gb", Quantity: 1},
			{SkuId: "sku-1tb", Quantity: 1},
		})

		_, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:       ord.GetId(),
			Reason:        "Đổi cả 2 sang 1 TB",
			ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId: "sku-1tb",
		})
		assertExchangePriceHigherErr(t, err, "Mixed same-product variants cannot all upgrade to highest SKU")
	})
}
