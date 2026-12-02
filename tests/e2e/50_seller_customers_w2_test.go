package e2e

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

type w2CustomerAddressDTO struct {
	RecipientName  string `json:"recipient_name"`
	RecipientPhone string `json:"recipient_phone"`
	ProvinceCode   string `json:"province_code"`
	ProvinceName   string `json:"province_name"`
	WardCode       string `json:"ward_code"`
	WardName       string `json:"ward_name"`
	StreetAddress  string `json:"street_address"`
}

type w2ShopCustomerDTO struct {
	ShopID               string                `json:"shop_id"`
	BuyerID              string                `json:"buyer_id"`
	DisplayName          string                `json:"display_name"`
	PhoneMasked          string                `json:"phone_masked"`
	OrdersCount          int32                 `json:"orders_count"`
	CompletedOrdersCount int32                 `json:"completed_orders_count"`
	CancelledOrdersCount int32                 `json:"cancelled_orders_count"`
	ReturnedOrdersCount  int32                 `json:"returned_orders_count"`
	TotalSpentVND        int64                 `json:"total_spent_vnd"`
	LastOrderID          string                `json:"last_order_id"`
	LastOrderCode        string                `json:"last_order_code"`
	LastOrderStatus      string                `json:"last_order_status"`
	LastOrderAt          string                `json:"last_order_at"`
	FirstOrderAt         string                `json:"first_order_at"`
	LastShippingAddress  *w2CustomerAddressDTO `json:"last_shipping_address"`
	Note                 string                `json:"note"`
	Tags                 []string              `json:"tags"`
	NoteUpdatedAt        string                `json:"note_updated_at"`
}

type w2ShopCustomerOrderSummaryDTO struct {
	OrderID         string `json:"order_id"`
	OrderCode       string `json:"order_code"`
	Status          string `json:"status"`
	TotalPayableVND int64  `json:"total_payable_vnd"`
	RefundedVND     int64  `json:"refunded_vnd"`
	CreatedAt       string `json:"created_at"`
}

type w2ListShopCustomersResp struct {
	Items         []w2ShopCustomerDTO `json:"items"`
	AvailableTags []string            `json:"available_tags"`
	Page          int32               `json:"page"`
	PageSize      int32               `json:"page_size"`
	Total         int64               `json:"total"`
}

type w2GetShopCustomerResp struct {
	Customer       w2ShopCustomerDTO               `json:"customer"`
	Orders         []w2ShopCustomerOrderSummaryDTO `json:"orders"`
	OrdersPage     int32                           `json:"orders_page"`
	OrdersPageSize int32                           `json:"orders_page_size"`
	OrdersTotal    int64                           `json:"orders_total"`
}

type w2UpdateShopCustomerCRMResp struct {
	Customer w2ShopCustomerDTO `json:"customer"`
}

func w2AssertErrorCode(t *testing.T, label string, resp *RawResponse, wantCode string) {
	t.Helper()
	var envErr struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := DecodeJSON(resp, &envErr); err != nil {
		t.Fatalf("%s: decode error envelope: %v", label, err)
	}
	if envErr.Error.Code != wantCode {
		t.Fatalf("%s: error.code = %q, want %q (body=%s)", label, envErr.Error.Code, wantCode, string(resp.Body))
	}
}

func w2PlaceStorefrontOrder(
	t *testing.T,
	env *testEnv,
	buyer *userFixture,
	addrID string,
	seller *sellerFixture,
	sku SKUDTO,
	qty int32,
	paymentMethod string,
	carrierCode string,
	serviceCode string,
) CheckoutResponse {
	t.Helper()
	resp := env.mustDoJSON(t, http.MethodPost, "/api/v1/checkout", buyer.AccessToken, map[string]string{
		"Idempotency-Key": "w2cust-" + strings.ToLower(paymentMethod) + "-" + uuid.NewString(),
	}, CheckoutRequest{
		SalesChannel:     "STOREFRONT",
		StorefrontShopID: seller.ShopID,
		AddressID:        addrID,
		FromCart:         false,
		Items:            []CheckoutItemInputDTO{{SKUID: sku.ID, Quantity: qty}},
		PaymentMethod:    paymentMethod,
		ShippingChoices: []ShopShippingChoiceDTO{
			{ShopID: seller.ShopID, CarrierCode: carrierCode, ServiceCode: serviceCode},
		},
	}, http.StatusCreated, http.StatusOK)
	var out CheckoutResponse
	if err := DecodeJSON(resp, &out); err != nil || len(out.Orders) != 1 {
		t.Fatalf("decode %s checkout: err=%v body=%s", paymentMethod, err, string(resp.Body))
	}
	return out
}

func TestE2E_W2_SellerCustomers_OrdersPartialRefundCRMAndIsolation(t *testing.T) {
	env := getEnv()
	adminTok := env.adminLogin(t)
	cat := env.ensureCategory(t)

	// Fresh isolated sellers so counts and customer rows are 100% deterministic.
	sellerA := env.createApprovedSeller(t, "w2cust-a")
	sellerB := env.createApprovedSeller(t, "w2cust-b")
	w3b46EnsureKnownShippingAndPaymentState(t, env, adminTok, sellerA, sellerB)

	buyerA := env.registerVerifyAndLogin(t, "w2cust-ba")
	env.verifyBuyerPhone(t, buyerA)
	prov, ward := env.ensureProvinceAndWard(t)
	buyerAName := "Lê Thu Hà W2 " + env.runID
	buyerAAddr := w3b46CreateAddress(t, env, buyerA, buyerAName, buyerA.Phone, prov, ward, "18 Ngõ Gốm Bát Tràng")

	buyerB := env.registerVerifyAndLogin(t, "w2cust-bb")
	env.verifyBuyerPhone(t, buyerB)
	buyerBName := "Phạm Quốc Huy W2 " + env.runID
	buyerBAddr := w3b46CreateAddress(t, env, buyerB, buyerBName, buyerB.Phone, prov, ward, "24 Phố Huế")

	_, skuA := env.createApprovedProduct(t, sellerA, cat.ID, "W2 Cust Ấm Chén "+env.runID, 200000, 50, 400)

	// 1. Buyer A places COD order -> confirm, ship, deliver via HMAC webhook, buyer confirms received (COMPLETED).
	codCo := w2PlaceStorefrontOrder(t, env, buyerA, buyerAAddr.ID, sellerA, skuA, 1, "COD", "mock_express", "STANDARD")
	codOrd := codCo.Orders[0]
	payW2ShipAndDeliver(t, env, sellerA, buyerA, codOrd.ID, CarrierQuoteDTO{CarrierCode: "mock_express", ServiceCode: "STANDARD"})
	env.mustDoJSON(t, http.MethodPost, fmt.Sprintf("/api/v1/orders/%s/confirm-received", url.PathEscape(codOrd.ID)), buyerA.AccessToken, nil, nil, http.StatusOK)
	env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "COD order COMPLETED", func() (bool, string) {
		o := env.getOrder(t, buyerA.AccessToken, codOrd.ID)
		return StatusEquals(o.Status, "COMPLETED"), o.Status
	})

	// 2. Buyer A places VietQR order (qty=2) -> paid via signed webhook -> admin partial refund of 50,000 VND.
	qrCo := w2PlaceStorefrontOrder(t, env, buyerA, buyerAAddr.ID, sellerA, skuA, 2, "VIETQR", "mock_express", "STANDARD")
	qrOrd := qrCo.Orders[0]
	payW2SendVietQRWebhook(t, env, qrCo.PaymentID, qrCo.CheckoutGroupID, "W2CUST-TX-"+uuid.NewString(), qrCo.TotalPayableVND)
	env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "VietQR order CONFIRMED", func() (bool, string) {
		o := env.getOrder(t, buyerA.AccessToken, qrOrd.ID)
		return StatusEquals(o.Status, "CONFIRMED"), o.Status
	})

	const partialRefundVND int64 = 50000
	refundPath := fmt.Sprintf("/api/v1/admin/payments/%s/refund", url.PathEscape(qrCo.PaymentID))
	rfResp := env.mustDoJSON(t, http.MethodPost, refundPath, adminTok, map[string]string{
		"Idempotency-Key": "w2cust-prefund-" + uuid.NewString(),
	}, RefundRequest{
		OrderID:   qrOrd.ID,
		AmountVND: partialRefundVND,
		Reason:    "W2 E2E partial refund",
	}, http.StatusOK, http.StatusCreated)
	var partRefund payW2RefundWrap
	if err := DecodeJSON(rfResp, &partRefund); err != nil {
		t.Fatalf("decode partial refund: %v", err)
	}
	if !StatusEquals(partRefund.Refund.Status, "PENDING") {
		t.Fatalf("expected partial VietQR refund to start PENDING, got %q", partRefund.Refund.Status)
	}
	settleRefundE2E(t, env, buyerA.AccessToken, adminTok, partRefund.Refund.RefundID)

	// 3. Buyer A places a 3rd COD order and cancels it -> counts in orders_count & cancelled_orders_count,
	//    but MUST NOT contribute to total_spent_vnd.
	cancelCo := w2PlaceStorefrontOrder(t, env, buyerA, buyerAAddr.ID, sellerA, skuA, 1, "COD", "mock_express", "STANDARD")
	cancelOrd := cancelCo.Orders[0]
	env.mustDoJSON(t, http.MethodPost, fmt.Sprintf("/api/v1/orders/%s/cancel", url.PathEscape(cancelOrd.ID)), buyerA.AccessToken, nil, map[string]string{
		"reason": "W2 customer spend exclusion check",
	}, http.StatusOK)

	// 4. Buyer B places 1 COD order at sellerA (no tags) to verify filtering & sorting.
	bCo := w2PlaceStorefrontOrder(t, env, buyerB, buyerBAddr.ID, sellerA, skuA, 1, "COD", "mock_express", "STANDARD")
	_ = bCo

	expectedBuyerASpent := codOrd.TotalPayableVND + (qrOrd.TotalPayableVND - partialRefundVND)

	// Poll until payment.refund_settled NATS event has updated orders.refunded_vnd in order_db.
	detailPathA := fmt.Sprintf("/api/v1/seller/customers/%s", url.PathEscape(buyerA.UserID))
	var detailA w2GetShopCustomerResp
	var detailRawBody []byte
	env.pollUntil(t, env.cfg.PollTimeout, 400*time.Millisecond, "customer detail reflects partial refund", func() (bool, string) {
		resp := env.mustDoJSON(t, http.MethodGet, detailPathA, sellerA.AccessToken, nil, nil, http.StatusOK)
		var out w2GetShopCustomerResp
		if err := DecodeJSON(resp, &out); err != nil {
			return false, err.Error()
		}
		var qrRefunded int64
		for _, o := range out.Orders {
			if o.OrderID == qrOrd.ID {
				qrRefunded = o.RefundedVND
			}
		}
		if out.Customer.OrdersCount == 3 &&
			out.Customer.CompletedOrdersCount == 1 &&
			out.Customer.CancelledOrdersCount == 1 &&
			qrRefunded == partialRefundVND &&
			out.Customer.TotalSpentVND == expectedBuyerASpent {
			detailA = out
			detailRawBody = resp.Body
			return true, ""
		}
		return false, fmt.Sprintf("orders=%d completed=%d cancelled=%d qrRefunded=%d totalSpent=%d wantSpent=%d",
			out.Customer.OrdersCount, out.Customer.CompletedOrdersCount, out.Customer.CancelledOrdersCount,
			qrRefunded, out.Customer.TotalSpentVND, expectedBuyerASpent)
	})

	t.Run("RBACAndAntiEnumeration", func(t *testing.T) {
		env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers", "", nil, nil, http.StatusUnauthorized)
		env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers", buyerA.AccessToken, nil, nil, http.StatusForbidden)
		env.mustDoJSON(t, http.MethodPatch, detailPathA, buyerA.AccessToken, nil, map[string]any{
			"note": "unauthorized",
		}, http.StatusForbidden)

		// Full raw phone search must be rejected (400 INVALID_ARGUMENT).
		badSearch := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers?keyword="+url.QueryEscape(buyerA.Phone), sellerA.AccessToken, nil, nil, http.StatusBadRequest)
		w2AssertErrorCode(t, "full phone keyword rejected", badSearch, "INVALID_ARGUMENT")
	})

	t.Run("PIIMaskingAndSummaryShape", func(t *testing.T) {
		if detailA.Customer.DisplayName != buyerAName {
			t.Fatalf("display_name = %q, want %q", detailA.Customer.DisplayName, buyerAName)
		}
		if !strings.Contains(detailA.Customer.PhoneMasked, "*") || detailA.Customer.PhoneMasked == buyerA.Phone {
			t.Fatalf("phone_masked must be masked, got %q (raw=%q)", detailA.Customer.PhoneMasked, buyerA.Phone)
		}
		if strings.Contains(string(detailRawBody), buyerA.Phone) {
			t.Fatalf("customer detail response leaked raw phone %q: %s", buyerA.Phone, string(detailRawBody))
		}
		if detailA.Customer.LastShippingAddress == nil || !strings.Contains(detailA.Customer.LastShippingAddress.RecipientPhone, "*") {
			t.Fatalf("last_shipping_address.recipient_phone must be masked: %+v", detailA.Customer.LastShippingAddress)
		}
		if detailA.OrdersTotal != 3 || len(detailA.Orders) != 3 {
			t.Fatalf("expected 3 recent orders, got orders_total=%d len=%d", detailA.OrdersTotal, len(detailA.Orders))
		}
		// Ensure no email_masked or PII fields in order summaries.
		var raw map[string]any
		if err := json.Unmarshal(detailRawBody, &raw); err != nil {
			t.Fatalf("unmarshal raw detail: %v", err)
		}
		if custMap, ok := raw["customer"].(map[string]any); ok {
			if _, exists := custMap["email_masked"]; exists {
				t.Fatalf("customer DTO must not include email_masked: %s", string(detailRawBody))
			}
		}
		if ordersRaw, ok := raw["orders"].([]any); ok {
			for i, item := range ordersRaw {
				om, _ := item.(map[string]any)
				for _, forbidden := range []string{"shipping_address", "recipient_phone", "street_address"} {
					if _, exists := om[forbidden]; exists {
						t.Fatalf("orders[%d] leaked forbidden PII key %q", i, forbidden)
					}
				}
			}
		}
	})

	t.Run("PatchCRM_SearchByNameAndLast4_FilterByTag", func(t *testing.T) {
		// Empty PATCH body -> 400.
		env.mustDoJSON(t, http.MethodPatch, detailPathA, sellerA.AccessToken, nil, map[string]any{}, http.StatusBadRequest)

		// Upsert note + tags (mixed case + duplicate -> normalized & deduped).
		patchResp := env.mustDoJSON(t, http.MethodPatch, detailPathA, sellerA.AccessToken, nil, map[string]any{
			"note": "Khách thân thiết, ưu tiên đóng gói chống sốc",
			"tags": []string{"  VIP ", "mua-si", "vip"},
		}, http.StatusOK)
		var patchOut w2UpdateShopCustomerCRMResp
		if err := DecodeJSON(patchResp, &patchOut); err != nil {
			t.Fatalf("decode PATCH customer CRM: %v", err)
		}
		wantTags := []string{"vip", "mua-si"}
		if patchOut.Customer.Note != "Khách thân thiết, ưu tiên đóng gói chống sốc" ||
			!reflect.DeepEqual(patchOut.Customer.Tags, wantTags) ||
			patchOut.Customer.NoteUpdatedAt == "" {
			t.Fatalf("unexpected PATCH CRM customer: %+v", patchOut.Customer)
		}

		// Partial PATCH (note only) preserves existing tags.
		patchNoteOnly := env.mustDoJSON(t, http.MethodPatch, detailPathA, sellerA.AccessToken, nil, map[string]any{
			"note": "Khách VIP xác nhận giao giờ hành chính",
		}, http.StatusOK)
		var patchNoteOut w2UpdateShopCustomerCRMResp
		if err := DecodeJSON(patchNoteOnly, &patchNoteOut); err != nil {
			t.Fatalf("decode note-only PATCH: %v", err)
		}
		if patchNoteOut.Customer.Note != "Khách VIP xác nhận giao giờ hành chính" ||
			!reflect.DeepEqual(patchNoteOut.Customer.Tags, wantTags) {
			t.Fatalf("note-only PATCH must preserve tags: %+v", patchNoteOut.Customer)
		}

		// List all customers of sellerA (sorted by total_spent_desc -> buyerA first, buyerB second).
		listResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers?sort_by=total_spent_desc&page=1&page_size=20", sellerA.AccessToken, nil, nil, http.StatusOK)
		if strings.Contains(string(listResp.Body), buyerA.Phone) || strings.Contains(string(listResp.Body), buyerB.Phone) {
			t.Fatalf("list customers leaked raw buyer phone")
		}
		var listOut w2ListShopCustomersResp
		if err := DecodeJSON(listResp, &listOut); err != nil {
			t.Fatalf("decode list customers: %v", err)
		}
		if listOut.Total != 2 || len(listOut.Items) != 2 {
			t.Fatalf("expected 2 customers for sellerA, got total=%d len=%d", listOut.Total, len(listOut.Items))
		}
		if listOut.Items[0].BuyerID != buyerA.UserID {
			t.Fatalf("total_spent_desc expected buyerA (%s) first, got %s", buyerA.UserID, listOut.Items[0].BuyerID)
		}
		if !reflect.DeepEqual(listOut.AvailableTags, []string{"mua-si", "vip"}) {
			t.Fatalf("available_tags = %v, want [mua-si vip]", listOut.AvailableTags)
		}

		// Filter by tag=vip -> only buyerA.
		tagResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers?tag=vip", sellerA.AccessToken, nil, nil, http.StatusOK)
		var tagOut w2ListShopCustomersResp
		if err := DecodeJSON(tagResp, &tagOut); err != nil {
			t.Fatalf("decode tag-filtered list: %v", err)
		}
		if tagOut.Total != 1 || len(tagOut.Items) != 1 || tagOut.Items[0].BuyerID != buyerA.UserID {
			t.Fatalf("tag=vip expected only buyerA, got %+v", tagOut)
		}

		// Search by last 4 digits of phone -> buyerA.
		last4 := buyerA.Phone[len(buyerA.Phone)-4:]
		phoneResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers?keyword="+url.QueryEscape(last4), sellerA.AccessToken, nil, nil, http.StatusOK)
		var phoneOut w2ListShopCustomersResp
		if err := DecodeJSON(phoneResp, &phoneOut); err != nil {
			t.Fatalf("decode last4 search: %v", err)
		}
		foundA := false
		for _, it := range phoneOut.Items {
			if it.BuyerID == buyerA.UserID {
				foundA = true
			}
		}
		if !foundA {
			t.Fatalf("keyword=%q (last 4 digits) did not match buyerA: %+v", last4, phoneOut.Items)
		}

		// Search by display name -> buyerB.
		nameResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers?keyword="+url.QueryEscape("Quốc Huy"), sellerA.AccessToken, nil, nil, http.StatusOK)
		var nameOut w2ListShopCustomersResp
		if err := DecodeJSON(nameResp, &nameOut); err != nil {
			t.Fatalf("decode name search: %v", err)
		}
		if nameOut.Total != 1 || len(nameOut.Items) != 1 || nameOut.Items[0].BuyerID != buyerB.UserID {
			t.Fatalf("keyword='Quốc Huy' expected only buyerB, got %+v", nameOut)
		}
	})

	t.Run("CrossShopIsolation404", func(t *testing.T) {
		// Shop B has never had an order from buyerA -> GET and PATCH MUST return 404.
		env.mustDoJSON(t, http.MethodGet, detailPathA, sellerB.AccessToken, nil, nil, http.StatusNotFound)
		env.mustDoJSON(t, http.MethodPatch, detailPathA, sellerB.AccessToken, nil, map[string]any{
			"note": "cross-shop probe",
		}, http.StatusNotFound)

		// Spoofing ?shop_id=<sellerA.ShopID> as sellerB is ignored; returns sellerB's own empty list.
		spoofResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/customers?shop_id="+url.QueryEscape(sellerA.ShopID), sellerB.AccessToken, nil, nil, http.StatusOK)
		var spoofOut w2ListShopCustomersResp
		if err := DecodeJSON(spoofResp, &spoofOut); err != nil {
			t.Fatalf("decode sellerB spoofed list: %v", err)
		}
		if spoofOut.Total != 0 || len(spoofOut.Items) != 0 {
			t.Fatalf("sellerB spoofed shop_id leaked sellerA customers: %+v", spoofOut)
		}
	})
}
