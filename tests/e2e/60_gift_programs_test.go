package e2e

import (
	"bytes"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

type giftLineE2E struct {
	GiftProgramID    string `json:"gift_program_id"`
	SKUID            string `json:"sku_id"`
	Quantity         int32  `json:"quantity"`
	EntitledQuantity int32  `json:"entitled_quantity"`
	ShortageReason   string `json:"shortage_reason"`
}

type giftOrderE2E struct {
	OrderDTO
	Items []struct {
		OrderItemDTO
		GiftProgramID string `json:"gift_program_id"`
	} `json:"items"`
}

// TestE2E_GiftProgram_CheckoutInvoiceCancel follows "Mua X tặng Y" through gateway, promotion, order,
// product and shipping: what the preview promises is what the order gives, gifts cost nothing and
// add nothing to the shipping fee, they use stock and quota, and a cancelled order gives both back.
func TestE2E_GiftProgram_CheckoutInvoiceCancel(t *testing.T) {
	env := getEnv()
	cat := env.ensureCategory(t)
	seller := env.createApprovedSeller(t, "gift-seller")
	buyer := env.registerVerifyAndLogin(t, "gift-buyer")
	env.verifyBuyerPhone(t, buyer) // COD needs it
	stranger := env.registerVerifyAndLogin(t, "gift-stranger")
	addr := env.addAddress(t, buyer)

	const price, weight, stock = int64(200000), int32(500), int32(5)
	prod, sku := env.createApprovedProduct(t, seller, cat.ID, "Gift tee "+env.runID, price, stock, weight)
	capProd, capSKU := env.createApprovedProduct(t, seller, cat.ID, "Gift cap "+env.runID, 50000, 10, 100)

	createProgram := func(giftSKUID string, wantStatus int) (string, string) {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/gift-programs", seller.AccessToken, nil, map[string]any{
			"name":          "E2E gift " + env.uniqueCode("GP"),
			"starts_at":     time.Now().Add(-time.Minute).UTC().Format(time.RFC3339),
			"ends_at":       time.Now().Add(2 * time.Hour).UTC().Format(time.RFC3339),
			"sku_ids":       []string{sku.ID},
			"buy_quantity":  2,
			"gift_quantity": 1,
			"gift_sku_id":   giftSKUID,
		}, wantStatus)
		var out struct {
			Program struct {
				ID string `json:"id"`
			} `json:"program"`
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode gift program: %v (body=%s)", err, resp.Body)
		}
		return out.Program.ID, out.Error.Code
	}
	giftedCount := func(programID string) int32 {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/gift-programs?page_size=50", seller.AccessToken, nil, nil, http.StatusOK)
		var out struct {
			Items []struct {
				ID          string `json:"id"`
				GiftedCount int32  `json:"gifted_count"`
			} `json:"items"`
		}
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode gift programs: %v", err)
		}
		for _, p := range out.Items {
			if p.ID == programID {
				return p.GiftedCount
			}
		}
		t.Fatalf("gift program %s not listed: %s", programID, resp.Body)
		return 0
	}
	previewGift := func(qty int32) giftLineE2E {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodPost, "/api/v1/promotions/preview", buyer.AccessToken, nil, map[string]any{
			"sales_channel":      "STOREFRONT",
			"storefront_shop_id": seller.ShopID,
			"shop_items": []map[string]any{{
				"shop_id": seller.ShopID,
				"items":   []map[string]any{{"sku_id": sku.ID, "quantity": qty}},
			}},
		}, http.StatusOK)
		var out struct {
			Breakdown struct {
				Shops []struct {
					Gifts []giftLineE2E `json:"gifts"`
				} `json:"shops"`
			} `json:"breakdown"`
		}
		if err := DecodeJSON(resp, &out); err != nil || len(out.Breakdown.Shops) != 1 || len(out.Breakdown.Shops[0].Gifts) != 1 {
			t.Fatalf("expected one gift line in the preview: err=%v body=%s", err, resp.Body)
		}
		return out.Breakdown.Shops[0].Gifts[0]
	}
	quote := env.calculateShippingQuote(t, buyer.AccessToken, seller.ShopID, 4*weight, 4*price)
	checkout := func(qty int32, expected giftLineE2E, wantStatus int) *RawResponse {
		t.Helper()
		return env.mustDoJSON(t, http.MethodPost, "/api/v1/checkout", buyer.AccessToken,
			map[string]string{"Idempotency-Key": "gift-" + uuid.NewString()}, struct {
				CheckoutRequest
				ExpectedGifts []giftLineE2E `json:"expected_gifts"`
			}{
				CheckoutRequest: CheckoutRequest{
					SalesChannel:     "STOREFRONT",
					StorefrontShopID: seller.ShopID,
					AddressID:        addr.ID,
					Items:            []CheckoutItemInputDTO{{SKUID: sku.ID, Quantity: qty}},
					PaymentMethod:    "COD",
					ShippingChoices:  []ShopShippingChoiceDTO{{ShopID: seller.ShopID, CarrierCode: quote.CarrierCode, ServiceCode: quote.ServiceCode}},
				},
				ExpectedGifts: []giftLineE2E{expected},
			}, wantStatus)
	}
	placedOrder := func(resp *RawResponse) giftOrderE2E {
		t.Helper()
		var out struct {
			Orders []giftOrderE2E `json:"orders"`
		}
		if err := DecodeJSON(resp, &out); err != nil || len(out.Orders) != 1 || len(out.Orders[0].Items) != 2 {
			t.Fatalf("expected one order with a paid row and a gift row: err=%v body=%s", err, resp.Body)
		}
		return out.Orders[0]
	}
	cancelOrder := func(orderID string) {
		t.Helper()
		env.mustDoJSON(t, http.MethodPost, fmt.Sprintf("/api/v1/orders/%s/cancel", url.PathEscape(orderID)), buyer.AccessToken, nil,
			map[string]string{"reason": "e2e gift program"}, http.StatusOK)
	}

	// The gift is the bought product: 4 paid units earn 2, but only 1 of the 5 in stock is left to give.
	sameID, _ := createProgram("", http.StatusCreated)
	if _, code := createProgram(capSKU.ID, http.StatusConflict); code != "GIFT_PROGRAM_OVERLAP" {
		t.Fatalf("a second program on the same SKU: code=%q, want GIFT_PROGRAM_OVERLAP", code)
	}
	gift := previewGift(4)
	if gift.GiftProgramID != sameID || gift.SKUID != sku.ID || gift.EntitledQuantity != 2 || gift.Quantity != 1 || gift.ShortageReason != "OUT_OF_GIFTS" {
		t.Fatalf("preview with 1 unit left for gifts: %+v", gift)
	}

	// A buyer who was promised more than can be given is told first, and nothing is held.
	tooMany := gift
	tooMany.Quantity = 2
	if resp := checkout(4, tooMany, http.StatusConflict); !strings.Contains(string(resp.Body), "GIFT_CHANGED") {
		t.Fatalf("expected GIFT_CHANGED, got %s", resp.Body)
	}
	if cur := env.getProductSKU(t, prod.ID, sku.ID); cur.AvailableStock != stock {
		t.Fatalf("a refused checkout holds stock: available=%d, want %d", cur.AvailableStock, stock)
	}

	ord := placedOrder(checkout(4, gift, http.StatusCreated))
	for _, item := range ord.Items {
		wantQty, wantTotal := int32(4), 4*price
		if item.GiftProgramID != "" {
			wantQty, wantTotal = 1, 0
		}
		if item.SKUID != sku.ID || item.Quantity != wantQty || item.LineTotalVND != wantTotal || item.UnitPriceVND != price {
			t.Fatalf("order row %+v: want qty=%d total=%d list price=%d", item, wantQty, wantTotal, price)
		}
	}
	if ord.SubtotalVND != 4*price || ord.ShippingFeeVND != quote.FeeVND || ord.TotalPayableVND != 4*price+quote.FeeVND {
		t.Fatalf("a gift changed the amounts: subtotal=%d shipping=%d total=%d, want %d / %d / %d",
			ord.SubtotalVND, ord.ShippingFeeVND, ord.TotalPayableVND, 4*price, quote.FeeVND, 4*price+quote.FeeVND)
	}
	if cur := env.getProductSKU(t, prod.ID, sku.ID); cur.AvailableStock != 0 {
		t.Fatalf("4 paid units and 1 gift should empty the stock, available=%d", cur.AvailableStock)
	}
	if n := giftedCount(sameID); n != 1 {
		t.Fatalf("gifted_count=%d, want 1", n)
	}

	invoicePath := fmt.Sprintf("/api/v1/orders/%s/invoice", url.PathEscape(ord.ID))
	for who, token := range map[string]string{"buyer": buyer.AccessToken, "seller": seller.AccessToken} {
		if resp := env.mustDoJSON(t, http.MethodGet, invoicePath, token, nil, nil, http.StatusOK); !bytes.HasPrefix(resp.Body, []byte("%PDF-")) {
			t.Fatalf("%s invoice is not a PDF (%s)", who, resp.Headers.Get("Content-Type"))
		}
	}
	env.mustDoJSON(t, http.MethodGet, invoicePath, stranger.AccessToken, nil, nil, http.StatusForbidden)

	cancelOrder(ord.ID)
	env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "stock and gift quota returned after cancelling", func() (bool, string) {
		cur, n := env.getProductSKU(t, prod.ID, sku.ID), giftedCount(sameID)
		return cur.AvailableStock == stock && n == 0, fmt.Sprintf("available=%d gifted_count=%d", cur.AvailableStock, n)
	})
	env.mustDoJSON(t, http.MethodGet, invoicePath, buyer.AccessToken, nil, nil, http.StatusConflict)

	// The gift is another product: it leaves that product's stock and comes back with it.
	env.mustDoJSON(t, http.MethodPost, fmt.Sprintf("/api/v1/seller/gift-programs/%s/end", url.PathEscape(sameID)), seller.AccessToken, nil, nil, http.StatusOK)
	capID, _ := createProgram(capSKU.ID, http.StatusCreated)
	gift = previewGift(2)
	if gift.GiftProgramID != capID || gift.SKUID != capSKU.ID || gift.Quantity != 1 || gift.ShortageReason != "" {
		t.Fatalf("preview of a different product as the gift: %+v", gift)
	}
	ord = placedOrder(checkout(2, gift, http.StatusCreated))
	if cur := env.getProductSKU(t, capProd.ID, capSKU.ID); cur.AvailableStock != 9 {
		t.Fatalf("gift product available=%d, want 9", cur.AvailableStock)
	}
	cancelOrder(ord.ID)
	env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "gift product stock returned after cancelling", func() (bool, string) {
		cur := env.getProductSKU(t, capProd.ID, capSKU.ID)
		return cur.AvailableStock == 10, fmt.Sprintf("available=%d", cur.AvailableStock)
	})
}
