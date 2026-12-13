package e2e

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// TestE2E_T27j_SurchargeRefundLegsVisibleAndSettleable verifies end-to-end across gateway, order,
// and payment that cancelling a paid VietQR order with an applied address-change surcharge exposes
// BOTH the primary payment refund leg and the address-surcharge refund leg via
// `GET /api/v1/orders/{id}/refunds`, enforces 403 for another buyer, allows the owning buyer to
// submit destination bank details for every leg, lets admin settle every leg without a manual
// note, and transitions the order's `payment_status` to `REFUNDED` with a balanced ledger.
func TestE2E_T27j_SurchargeRefundLegsVisibleAndSettleable(t *testing.T) {
	env := getEnv()
	adminTok := env.adminLogin(t)
	cat, seller1, seller2 := env.ensureBaseMarketplace(t)
	w3b46EnsureKnownShippingAndPaymentState(t, env, adminTok, seller1, seller2)
	buyer := env.ensureVerifiedBuyer(t)
	otherBuyer := env.registerVerifyAndLogin(t, "t27j-other-buyer")

	baseProv, baseWard := env.ensureProvinceAndWard(t)
	baseQuote := w3b46QuoteForRoute(t, env, buyer.AccessToken, seller1.ShopID, baseProv.Code, baseWard.Code, baseProv.Code, baseWard.Code, 500, 250000, "mock_express", "STANDARD")
	farProv, farWard, _ := w3b46FindHigherFeeDestination(t, env, buyer.AccessToken, seller1.ShopID, baseProv, baseWard, baseQuote.FeeVND)

	addrSame := w3b46CreateAddress(t, env, buyer, "Nguyễn T27j A", buyer.Phone, baseProv, baseWard, "Số 10 Phố T27j "+env.runID)
	addrFar := w3b46CreateAddress(t, env, buyer, "Nguyễn T27j B", buyer.Phone, farProv, farWard, "Số 99 Đường Xa T27j "+env.runID)
	_, sku1 := env.createApprovedProduct(t, seller1, cat.ID, "T27j VietQR Surcharge "+env.runID, 250000, 100, 500)

	// 1. Place VietQR order at addrSame and confirm primary payment P1.
	coResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/checkout", buyer.AccessToken, map[string]string{
		"Idempotency-Key": "t27j-co-" + uuid.NewString(),
	}, CheckoutRequest{
		SalesChannel:  "MARKETPLACE",
		AddressID:     addrSame.ID,
		Items:         []CheckoutItemInputDTO{{SKUID: sku1.ID, Quantity: 1}},
		PaymentMethod: "VIETQR",
		ShippingChoices: []ShopShippingChoiceDTO{
			{ShopID: seller1.ShopID, CarrierCode: "mock_express", ServiceCode: "STANDARD"},
		},
	}, http.StatusCreated)
	var co CheckoutResponse
	if err := DecodeJSON(coResp, &co); err != nil || len(co.Orders) != 1 {
		t.Fatalf("T27j VietQR checkout failed: err=%v body=%s", err, string(coResp.Body))
	}
	ord := co.Orders[0]
	origPayableVND := ord.TotalPayableVND

	origWh, err := env.client.PostSignedWebhook(env.ctx(t), "/webhooks/payment", PaymentWebhookPayload{
		Provider:     "vietqr_mock",
		ProviderTxID: "T27J-ORIG-" + uuid.NewString(),
		PaymentID:    co.PaymentID,
		OrderGroupID: co.CheckoutGroupID,
		AmountVND:    co.TotalPayableVND,
		Status:       "SUCCEEDED",
		Reference:    "NEXUSMART " + co.CheckoutGroupID,
		OccurredAt:   time.Now().UTC().Format(time.RFC3339),
	}, env.cfg.PaymentWebhookSecret, time.Now().UTC(), "")
	if err != nil || origWh.StatusCode != http.StatusOK {
		t.Fatalf("T27j base VietQR webhook failed: err=%v resp=%+v", err, origWh)
	}
	env.pollUntil(t, env.cfg.PollTimeout, 250*time.Millisecond, "T27j order CONFIRMED", func() (bool, string) {
		o := env.getOrder(t, buyer.AccessToken, ord.ID)
		return StatusEquals(o.Status, "CONFIRMED"), o.Status
	})

	// 2. Update shipping address to higher-fee destination -> pay surcharge P2 -> wait until applied.
	addrPath := fmt.Sprintf("/api/v1/orders/%s/address", url.PathEscape(ord.ID))
	prevResp := env.mustDoJSON(t, http.MethodPatch, addrPath, buyer.AccessToken, nil, w3b46UpdateAddressRequest{
		AddressID:   addrFar.ID,
		PreviewOnly: true,
	}, http.StatusOK)
	var prev w3b46UpdateAddressResponse
	if err := DecodeJSON(prevResp, &prev); err != nil || prev.FeeDeltaVND <= 0 {
		t.Fatalf("T27j surcharge preview failed: err=%v prev=%+v", err, prev)
	}
	applyResp := env.mustDoJSON(t, http.MethodPatch, addrPath, buyer.AccessToken, map[string]string{
		"Idempotency-Key": "t27j-addr-" + uuid.NewString(),
	}, w3b46UpdateAddressRequest{
		AddressID:                 addrFar.ID,
		AcceptFeeIncrease:         true,
		ExpectedNewShippingFeeVND: prev.NewShippingFeeVND,
	}, http.StatusOK)
	var applied w3b46UpdateAddressResponse
	if err := DecodeJSON(applyResp, &applied); err != nil || applied.AddressChangePaymentID == "" {
		t.Fatalf("T27j surcharge apply failed: err=%v applied=%+v", err, applied)
	}
	surPay := w3b46GetPaymentDetail(t, env, buyer.AccessToken, applied.AddressChangePaymentID)
	surWh, err := env.client.PostSignedWebhook(env.ctx(t), "/webhooks/payment", PaymentWebhookPayload{
		Provider:     "vietqr_mock",
		ProviderTxID: "T27J-SUR-" + uuid.NewString(),
		PaymentID:    applied.AddressChangePaymentID,
		OrderGroupID: surPay.OrderGroupID,
		AmountVND:    surPay.AmountVND,
		Status:       "SUCCEEDED",
		Reference:    "NEXUSMART " + surPay.OrderGroupID,
		OccurredAt:   time.Now().UTC().Format(time.RFC3339),
	}, env.cfg.PaymentWebhookSecret, time.Now().UTC(), "")
	if err != nil || surWh.StatusCode != http.StatusOK {
		t.Fatalf("T27j surcharge VietQR webhook failed: err=%v resp=%+v", err, surWh)
	}
	expectedTotalPayable := origPayableVND + prev.FeeDeltaVND
	env.pollUntil(t, env.cfg.PollTimeout, 250*time.Millisecond, "T27j surcharge applied to order", func() (bool, string) {
		o := w3b46GetOrderWithAddress(t, env, buyer.AccessToken, ord.ID)
		return o.TotalPayableVND == expectedTotalPayable && o.PendingAddressChangePaymentID == "",
			fmt.Sprintf("total=%d (want %d) pendingSur=%q", o.TotalPayableVND, expectedTotalPayable, o.PendingAddressChangePaymentID)
	})

	// 3. Buyer cancels the paid order -> both primary P1 and surcharge P2 refund legs must be created.
	cancelPath := fmt.Sprintf("/api/v1/orders/%s/cancel", url.PathEscape(ord.ID))
	env.mustDoJSON(t, http.MethodPost, cancelPath, buyer.AccessToken, nil, map[string]string{
		"reason": "T27j buyer cancel with surcharge",
	}, http.StatusOK)
	env.pollUntil(t, env.cfg.PollTimeout, 250*time.Millisecond, "T27j order CANCELLED", func() (bool, string) {
		o := env.getOrder(t, buyer.AccessToken, ord.ID)
		return StatusEquals(o.Status, "CANCELLED"), o.Status
	})

	// 4. Buyer GET /api/v1/orders/{id}/refunds MUST return BOTH legs summing to total_payable_vnd.
	buyerRefundsPath := fmt.Sprintf("/api/v1/orders/%s/refunds", url.PathEscape(ord.ID))
	var buyerList payW2RefundListResp
	env.pollUntil(t, env.cfg.PollTimeout, 250*time.Millisecond, "T27j buyer sees 2 refund legs", func() (bool, string) {
		resp := env.mustDoJSON(t, http.MethodGet, buyerRefundsPath, buyer.AccessToken, nil, nil, http.StatusOK)
		if err := DecodeJSON(resp, &buyerList); err != nil {
			return false, fmt.Sprintf("decode err: %v", err)
		}
		return buyerList.Total == 2 && len(buyerList.Items) == 2,
			fmt.Sprintf("total=%d len=%d", buyerList.Total, len(buyerList.Items))
	})

	var primaryLeg, surchargeLeg *payW2RefundDTO
	var legSum int64
	for i := range buyerList.Items {
		item := &buyerList.Items[i]
		legSum += item.AmountVND
		if item.BankAccountNumber != "" {
			t.Fatalf("buyer list refunds leaked full bank_account_number on leg %s", item.RefundID)
		}
		if strings.HasPrefix(item.OrderID, "address-surcharge:") {
			surchargeLeg = item
		} else if item.OrderID == ord.ID {
			primaryLeg = item
		}
	}
	if primaryLeg == nil || surchargeLeg == nil {
		t.Fatalf("expected 1 primary leg and 1 surcharge leg, got items=%+v", buyerList.Items)
	}
	if primaryLeg.AmountVND != origPayableVND || surchargeLeg.AmountVND != prev.FeeDeltaVND || legSum != expectedTotalPayable {
		t.Fatalf("refund leg amounts mismatch: primary=%d (want %d), surcharge=%d (want %d), sum=%d (want %d)",
			primaryLeg.AmountVND, origPayableVND, surchargeLeg.AmountVND, prev.FeeDeltaVND, legSum, expectedTotalPayable)
	}

	// 5. Another buyer MUST receive 403 Forbidden on both order refunds list and surcharge bank-account submission.
	env.mustDoJSON(t, http.MethodGet, buyerRefundsPath, otherBuyer.AccessToken, nil, nil, http.StatusForbidden)
	otherBankPath := fmt.Sprintf("/api/v1/refunds/%s/bank-account", url.PathEscape(surchargeLeg.RefundID))
	env.mustDoJSON(t, http.MethodPost, otherBankPath, otherBuyer.AccessToken, nil, map[string]string{
		"bank_code":           "VCB",
		"bank_account_number": "012345678901",
		"bank_account_name":   "OTHER BUYER",
	}, http.StatusForbidden)

	// 6. Owning buyer submits bank account for EACH leg (primary + surcharge).
	const bankNum = "012345678901"
	for _, leg := range []*payW2RefundDTO{primaryLeg, surchargeLeg} {
		bankPath := fmt.Sprintf("/api/v1/refunds/%s/bank-account", url.PathEscape(leg.RefundID))
		bankResp := env.mustDoJSON(t, http.MethodPost, bankPath, buyer.AccessToken, nil, map[string]string{
			"bank_code":           "VCB",
			"bank_account_number": bankNum,
			"bank_account_name":   "NGUYEN VAN T27J",
		}, http.StatusOK)
		var wrapped payW2RefundWrap
		if err := DecodeJSON(bankResp, &wrapped); err != nil {
			t.Fatalf("decode bank account response for leg %s: %v", leg.RefundID, err)
		}
		if wrapped.Refund.BankCode != "VCB" || wrapped.Refund.BankAccountMasked != "****8901" || wrapped.Refund.BankAccountNumber != "" {
			t.Fatalf("unexpected buyer bank response on leg %s: %+v", leg.RefundID, wrapped.Refund)
		}
	}

	// Admin sees BOTH legs via order_id filter with full bank account numbers ready for transfer.
	adminRefundsPath := fmt.Sprintf("/api/v1/admin/refunds?order_id=%s", url.QueryEscape(ord.ID))
	adminResp := env.mustDoJSON(t, http.MethodGet, adminRefundsPath, adminTok, nil, nil, http.StatusOK)
	var adminList payW2RefundListResp
	if err := DecodeJSON(adminResp, &adminList); err != nil {
		t.Fatalf("decode admin list refunds: %v", err)
	}
	if adminList.Total != 2 || len(adminList.Items) != 2 {
		t.Fatalf("admin list refunds by order_id got total=%d len=%d, want 2", adminList.Total, len(adminList.Items))
	}
	for _, rf := range adminList.Items {
		if rf.BankAccountNumber != bankNum {
			t.Fatalf("admin list refunds missing full bank_account_number on leg %s: got %q", rf.RefundID, rf.BankAccountNumber)
		}
	}

	// 7. Admin settles EACH leg WITHOUT needing a manual fallback note.
	for i, leg := range []*payW2RefundDTO{primaryLeg, surchargeLeg} {
		settlePath := fmt.Sprintf("/api/v1/admin/refunds/%s/settle", url.PathEscape(leg.RefundID))
		settleResp := env.mustDoJSON(t, http.MethodPost, settlePath, adminTok, map[string]string{
			"Idempotency-Key": fmt.Sprintf("t27j-settle-%d-%s", i, uuid.NewString()),
		}, map[string]string{
			"provider_refund_id": fmt.Sprintf("FT-T27J-%d-%s", i, uuid.NewString()[:8]),
			"note":               "",
		}, http.StatusOK)
		var settled payW2RefundWrap
		if err := DecodeJSON(settleResp, &settled); err != nil {
			t.Fatalf("decode settle response for leg %s: %v", leg.RefundID, err)
		}
		if !StatusEquals(settled.Refund.Status, "DONE") {
			t.Fatalf("expected settled leg %s DONE, got %q", leg.RefundID, settled.Refund.Status)
		}
	}

	// 8a. Poll GET /api/v1/orders/{id} until payment_status transitions to REFUNDED.
	env.pollUntil(t, env.cfg.PollTimeout, 250*time.Millisecond, "T27j order payment_status REFUNDED", func() (bool, string) {
		o := env.getOrder(t, buyer.AccessToken, ord.ID)
		return StatusEquals(o.PaymentStatus, "REFUNDED"), fmt.Sprintf("payment_status=%s (want REFUNDED)", o.PaymentStatus)
	})

	// 8b. Buyer GET /api/v1/orders/{id}/refunds: 2 legs, both DONE, sum == expectedTotalPayable.
	settledListResp := env.mustDoJSON(t, http.MethodGet, buyerRefundsPath, buyer.AccessToken, nil, nil, http.StatusOK)
	var settledList payW2RefundListResp
	if err := DecodeJSON(settledListResp, &settledList); err != nil {
		t.Fatalf("decode final buyer refunds list: %v", err)
	}
	if settledList.Total != 2 || len(settledList.Items) != 2 {
		t.Fatalf("final buyer refunds got total=%d len=%d, want 2", settledList.Total, len(settledList.Items))
	}
	var settledSum int64
	for _, rf := range settledList.Items {
		if !StatusEquals(rf.Status, "DONE") {
			t.Fatalf("final buyer refund leg %s status=%q, want DONE", rf.RefundID, rf.Status)
		}
		settledSum += rf.AmountVND
	}
	if settledSum != expectedTotalPayable {
		t.Fatalf("final buyer refund legs sum=%d, want %d", settledSum, expectedTotalPayable)
	}

	// 8c. Poll GET /api/v1/seller/customers/{buyer.UserID} (paginated, orders_page_size=50) until
	//     ord.ID reflects full orders.refunded_vnd == expectedTotalPayable.
	const customerOrdersPageSize int32 = 50
	customerBasePath := fmt.Sprintf("/api/v1/seller/customers/%s", url.PathEscape(buyer.UserID))
	env.pollUntil(t, env.cfg.PollTimeout, 250*time.Millisecond, "T27j seller customer detail refunded_vnd", func() (bool, string) {
		for page := int32(1); ; page++ {
			path := fmt.Sprintf("%s?orders_page=%d&orders_page_size=%d", customerBasePath, page, customerOrdersPageSize)
			resp := env.mustDoJSON(t, http.MethodGet, path, seller1.AccessToken, nil, nil, http.StatusOK)
			var out w2GetShopCustomerResp
			if err := DecodeJSON(resp, &out); err != nil {
				return false, fmt.Sprintf("decode page %d err: %v", page, err)
			}
			for _, o := range out.Orders {
				if o.OrderID == ord.ID {
					return o.RefundedVND == expectedTotalPayable,
						fmt.Sprintf("order=%s refunded_vnd=%d (want %d)", ord.ID, o.RefundedVND, expectedTotalPayable)
				}
			}
			if len(out.Orders) == 0 || int64(page)*int64(customerOrdersPageSize) >= out.OrdersTotal {
				return false, fmt.Sprintf("order %s not found across %d page(s) (orders_total=%d)", ord.ID, page, out.OrdersTotal)
			}
		}
	})
	w3b44AssertLedgerBalanced(t, env)
}
