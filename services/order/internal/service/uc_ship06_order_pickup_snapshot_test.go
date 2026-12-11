package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/services/order/internal/db"
)

func TestUCSHIP06_OrderPickupSnapshotPreservesBuyerFeeAcrossPickupMove(t *testing.T) {
	setupHarness := func() (*testHarness, string, string, string) {
		h := newTestHarness()
		// Shop starts in Hanoi (01 / 00070), later moves to HCMC (79 / 26734).
		pickupHN := registerBuyerAddr(h, "addr-pickup-hn", "seller-1", "Kho Ha Noi", "0901112222", "01", "Ha Noi", "00070", "Phuong Trang Tien", "10 Trang Tien")
		pickupHCM := registerBuyerAddr(h, "addr-pickup-hcm", "seller-1", "Kho TP.HCM", "0901112222", "79", "TP. Ho Chi Minh", "26734", "Phuong Ben Nghe", "20 Le Loi")
		h.user.mu.Lock()
		h.user.shops["shop-1"].PickupAddressId = pickupHN
		h.user.mu.Unlock()

		// Buyer addresses in Hanoi (same ward 01/00070, different street number).
		buyerHN1 := registerBuyerAddr(h, "addr-buyer-hn-1", "buyer-1", "Nguyen Van A", "0912345678", "01", "Ha Noi", "00070", "Phuong Trang Tien", "15 Hai Ba Trung")
		buyerHN2 := registerBuyerAddr(h, "addr-buyer-hn-2", "buyer-1", "Nguyen Van A", "0912345678", "01", "Ha Noi", "00070", "Phuong Trang Tien", "99 Hai Ba Trung")

		// Intra-province = 15,000 VND; cross-province = 35,000 VND.
		h.shipping.onCalculateFee = func(req *shippingv1.CalculateFeeRequest) (*shippingv1.CalculateFeeResponse, error) {
			fee := int64(35000)
			if req.GetFromProvinceCode() == req.GetToProvinceCode() {
				fee = 15000
			}
			return &shippingv1.CalculateFeeResponse{
				Quotes: []*shippingv1.CarrierQuote{{
					CarrierCode:  "GHN",
					ServiceCode:  "STANDARD",
					FeeVnd:       fee,
					CodSupported: true,
				}},
			}, nil
		}
		return h, pickupHCM, buyerHN1, buyerHN2
	}

	t.Run("COD order keeps intra-HN fee after shop moves to HCMC, while shipment uses current HCMC pickup", func(t *testing.T) {
		h, pickupHCM, buyerHN1, buyerHN2 := setupHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		checkoutResp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "idem-ship06-cod-snap",
			BuyerId:        "buyer-1",
			AddressId:      buyerHN1,
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		})
		if err != nil {
			t.Fatalf("CreateCheckout COD: %v", err)
		}
		ord := checkoutResp.GetOrders()[0]
		if ord.GetShippingFeeVnd() != 15000 {
			t.Fatalf("initial COD shipping_fee_vnd = %d, want 15000", ord.GetShippingFeeVnd())
		}
		origPayable := ord.GetTotalPayableVnd()

		// Ship while shop is still in Hanoi so order has an active shipment to recreate.
		if _, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
			OrderId: ord.GetId(),
			ShopId:  "shop-1",
		}); err != nil {
			t.Fatalf("SellerShipOrder (initial HN): %v", err)
		}

		// Shop now changes its pickup address to HCMC.
		h.user.mu.Lock()
		h.user.shops["shop-1"].PickupAddressId = pickupHCM
		h.user.mu.Unlock()

		// Buyer edits street number within same Hanoi ward: fee MUST remain 15,000 VND (no COD surcharge).
		updResp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:        ord.GetId(),
			AddressId:      buyerHN2,
			IdempotencyKey: "addr-upd-cod-same-ward",
		})
		if err != nil {
			t.Fatalf("UpdateOrderAddress COD after shop moved pickup: %v", err)
		}
		if updResp.GetFeeAdjusted() || updResp.GetFeeDeltaVnd() != 0 || updResp.GetNewShippingFeeVnd() != 15000 || updResp.GetNewTotalPayableVnd() != origPayable {
			t.Fatalf("COD fee should remain unchanged after shop moved pickup: got old=%d new=%d delta=%d adjusted=%v total=%d (want %d)",
				updResp.GetOldShippingFeeVnd(), updResp.GetNewShippingFeeVnd(), updResp.GetFeeDeltaVnd(),
				updResp.GetFeeAdjusted(), updResp.GetNewTotalPayableVnd(), origPayable)
		}

		// Recreated shipment MUST still use the shop's CURRENT pickup address (HCMC 79/26734).
		h.shipping.mu.Lock()
		lastShip := h.shipping.createShipCalls[len(h.shipping.createShipCalls)-1]
		h.shipping.mu.Unlock()
		if lastShip.GetFromAddress().GetProvinceCode() != "79" || lastShip.GetFromAddress().GetWardCode() != "26734" {
			t.Fatalf("recreated shipment FromAddress = (%q, %q), want current shop pickup (79, 26734)",
				lastShip.GetFromAddress().GetProvinceCode(), lastShip.GetFromAddress().GetWardCode())
		}
	})

	t.Run("prepaid VietQR order is not blocked by ADDRESS_FEE_INCREASE_PREPAID after shop moves to HCMC", func(t *testing.T) {
		h, pickupHCM, buyerHN1, buyerHN2 := setupHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

		checkoutResp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
			IdempotencyKey: "idem-ship06-prepaid-snap",
			BuyerId:        "buyer-1",
			AddressId:      buyerHN1,
			Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
			PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		})
		if err != nil {
			t.Fatalf("CreateCheckout VIETQR: %v", err)
		}
		if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
			EventID:         "ev-paid-ship06-prepaid",
			CheckoutGroupID: checkoutResp.GetCheckoutGroupId(),
			PaymentID:       checkoutResp.GetPaymentId(),
			Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
		}); err != nil {
			t.Fatalf("HandlePaymentResult: %v", err)
		}
		ord := checkoutResp.GetOrders()[0]

		// Shop moves pickup to HCMC before buyer edits street address.
		h.user.mu.Lock()
		h.user.shops["shop-1"].PickupAddressId = pickupHCM
		h.user.mu.Unlock()

		previewResp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:     ord.GetId(),
			AddressId:   buyerHN2,
			PreviewOnly: true,
		})
		if err != nil {
			t.Fatalf("UpdateOrderAddress preview prepaid: %v", err)
		}
		if previewResp.GetBlockedPrepaidIncrease() || previewResp.GetNewShippingFeeVnd() != 15000 || previewResp.GetFeeDeltaVnd() != 0 {
			t.Fatalf("prepaid preview must not treat shop pickup move as fee increase: blocked=%v new=%d delta=%d",
				previewResp.GetBlockedPrepaidIncrease(), previewResp.GetNewShippingFeeVnd(), previewResp.GetFeeDeltaVnd())
		}

		applyResp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:        ord.GetId(),
			AddressId:      buyerHN2,
			IdempotencyKey: "addr-upd-prepaid-same-ward",
		})
		if err != nil {
			t.Fatalf("UpdateOrderAddress apply prepaid after shop moved pickup: %v", err)
		}
		if applyResp.GetNewShippingFeeVnd() != 15000 || applyResp.GetFeeDeltaVnd() != 0 {
			t.Fatalf("prepaid apply fee changed unexpectedly: new=%d delta=%d",
				applyResp.GetNewShippingFeeVnd(), applyResp.GetFeeDeltaVnd())
		}

		// SellerShipOrder on this order MUST still pick up from shop's CURRENT HCMC warehouse.
		if _, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
			OrderId: ord.GetId(),
			ShopId:  "shop-1",
		}); err != nil {
			t.Fatalf("SellerShipOrder after pickup move: %v", err)
		}
		h.shipping.mu.Lock()
		lastShip := h.shipping.createShipCalls[len(h.shipping.createShipCalls)-1]
		h.shipping.mu.Unlock()
		if lastShip.GetFromAddress().GetProvinceCode() != "79" || lastShip.GetFromAddress().GetWardCode() != "26734" {
			t.Fatalf("SellerShipOrder FromAddress = (%q, %q), want current shop pickup (79, 26734)",
				lastShip.GetFromAddress().GetProvinceCode(), lastShip.GetFromAddress().GetWardCode())
		}
	})

	t.Run("legacy order without pickup snapshot falls back to current resolveShopPickupAddress", func(t *testing.T) {
		h, pickupHCM, _, buyerHN2 := setupHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")

		// Shop has moved to HCMC.
		h.user.mu.Lock()
		h.user.shops["shop-1"].PickupAddressId = pickupHCM
		h.user.mu.Unlock()

		oldAddrJSON, err := json.Marshal(&orderv1.OrderAddressSnapshot{
			RecipientName:  "Nguyen Van A",
			RecipientPhone: "0912345678",
			ProvinceCode:   "01",
			ProvinceName:   "Ha Noi",
			WardCode:       "00070",
			WardName:       "Phuong Trang Tien",
			StreetAddress:  "15 Hai Ba Trung",
		})
		if err != nil {
			t.Fatalf("marshal shipping address: %v", err)
		}

		now := time.Now().UTC()
		h.store.SeedLegacyOrder(
			db.CheckoutGroup{
				ID:             "grp-legacy-no-snap",
				BuyerID:        "buyer-1",
				IdempotencyKey: "idem-legacy-no-snap",
				Status:         "COMPLETED",
				PaymentMethod:  "VIETQR",
				PaymentStatus:  "SUCCEEDED",
				CreatedAt:      now,
				UpdatedAt:      now,
			},
			db.Order{
				ID:                  "ord-legacy-no-snap",
				OrderCode:           "NM-LEGACY-001",
				CheckoutGroupID:     "grp-legacy-no-snap",
				BuyerID:             "buyer-1",
				ShopID:              "shop-1",
				Status:              "CONFIRMED",
				PaymentMethod:       "VIETQR",
				PaymentStatus:       "SUCCEEDED",
				SubtotalVND:         200000,
				ShippingFeeVND:      15000,
				TotalPayableVND:     215000,
				CarrierCode:         "GHN",
				ServiceCode:         "STANDARD",
				ShippingAddressJSON: oldAddrJSON,
				SalesChannel:        "MARKETPLACE",
				// Empty PickupProvinceCode & PickupWardCode => legacy fallback.
				CreatedAt: now,
				UpdatedAt: now,
			},
			[]db.OrderItem{{
				ID:                    "item-legacy-1",
				OrderID:               "ord-legacy-no-snap",
				SKUID:                 "sku-1",
				ProductID:             "prod-1",
				ProductName:           "San pham cu",
				SKUName:               "Mac dinh",
				UnitPriceVND:          200000,
				EffectiveUnitPriceVND: 200000,
				Quantity:              1,
				LineTotalVND:          200000,
				WeightGrams:           500,
			}},
		)

		previewResp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:     "ord-legacy-no-snap",
			AddressId:   buyerHN2,
			PreviewOnly: true,
		})
		if err != nil {
			t.Fatalf("UpdateOrderAddress preview legacy order: %v", err)
		}
		if previewResp.GetBlockedPrepaidIncrease() || !previewResp.GetRequiresFeeConfirmation() || previewResp.GetSurchargeAmountVnd() != 20000 || previewResp.GetNewShippingFeeVnd() != 35000 || previewResp.GetFeeDeltaVnd() != 20000 {
			t.Fatalf("legacy order without snapshot must fall back to current HCMC pickup (35000): got blocked=%v confirm=%v surcharge=%d new=%d delta=%d",
				previewResp.GetBlockedPrepaidIncrease(), previewResp.GetRequiresFeeConfirmation(), previewResp.GetSurchargeAmountVnd(), previewResp.GetNewShippingFeeVnd(), previewResp.GetFeeDeltaVnd())
		}
	})
}
