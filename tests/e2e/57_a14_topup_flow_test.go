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

type a14QueueItemDTO struct {
	ID                string `json:"id"`
	ProviderTxID      string `json:"provider_tx_id"`
	ExpectedPaymentID string `json:"expected_payment_id"`
	ExpectedAmountVND int64  `json:"expected_amount_vnd"`
	ActualAmountVND   int64  `json:"actual_amount_vnd"`
	ShortfallVND      int64  `json:"shortfall_vnd"`
	TopupPaymentID    string `json:"topup_payment_id"`
	Reason            string `json:"reason"`
	ResolutionStatus  string `json:"resolution_status"`
	Status            string `json:"status"`
	Notes             string `json:"notes"`
}

type a14QueueListResp struct {
	Items []a14QueueItemDTO `json:"items"`
	Total int64             `json:"total"`
}

type a14TopupPaymentDTO struct {
	PaymentID string `json:"payment_id"`
	AmountVND int64  `json:"amount_vnd"`
	Method    string `json:"method"`
	QRURL     string `json:"qr_url"`
	QRCode    string `json:"qr_code"`
	PayURL    string `json:"pay_url"`
	ExpiresAt string `json:"expires_at"`
}

type a14ResolveResp struct {
	Item            a14QueueItemDTO     `json:"item"`
	Refund          *payW2RefundDTO     `json:"refund"`
	TopupPayment    *a14TopupPaymentDTO `json:"topup_payment"`
	AlreadyResolved bool                `json:"already_resolved"`
}

type a14AwaitingTopupDTO struct {
	TopupPaymentID string `json:"topup_payment_id"`
	ReceivedVND    int64  `json:"received_vnd"`
	ShortfallVND   int64  `json:"shortfall_vnd"`
}

type a14PaymentWithTopupResp struct {
	Payment struct {
		PaymentID     string               `json:"payment_id"`
		OrderID       string               `json:"order_id"`
		OrderGroupID  string               `json:"order_group_id"`
		AmountVND     int64                `json:"amount_vnd"`
		Status        string               `json:"status"`
		AwaitingTopup *a14AwaitingTopupDTO `json:"awaiting_topup"`
	} `json:"payment"`
}

// TestE2E_A14_TopupFlow verifies UC-A14 reconciliation top-up end-to-end:
//
// Scenario A (happy path + awaiting_topup DTO + synthetic retry guard):
//  1. Underpaid VietQR transfer -> reconciliation_queue(pending, amount_mismatch).
//  2. Accountant resolves with REQUEST_TOPUP -> creates synthetic VietQR top-up payment for shortfall.
//  3. GET /api/v1/payments/{orig} returns awaiting_topup {topup_payment_id, received_vnd, shortfall_vnd}.
//  4. POST /api/v1/payments/{topup}/retry returns 4xx (never 5xx).
//  5. Paying top-up confirms original payment (SUCCEEDED), clears awaiting_topup, moves order to
//     CONFIRMED/SUCCEEDED, finalizes queue item as assigned, and keeps ledger balanced.
//
// Scenario B (original paid in full during awaiting_topup + late top-up transfer):
//  1. Underpaid VietQR transfer -> accountant resolves with REQUEST_TOPUP.
//  2. Full payment webhook arrives on original payment -> original becomes SUCCEEDED, awaiting_topup
//     clears, top-up payment automatically becomes CANCELLED, original queue item reverts to pending
//     with an already-paid note (never falsely claiming order cancelled).
//  3. Late top-up webhook arrives -> returns queued_for_reconciliation:topup_order_already_paid,
//     creates a pending reconciliation_queue row with reason=topup_order_already_paid, and leaves
//     escrow_liability & gateway_clearing completely unchanged and balanced.
func TestE2E_A14_TopupFlow(t *testing.T) {
	env := getEnv()
	superTok := env.adminLogin(t)
	accountant := w3b45ProvisionStaff(t, t, env, superTok, "a14-topup", "accountant")
	acctTok := accountant.AccessToken

	cat := env.ensureCategory(t)
	seller := env.createApprovedSeller(t, "a14-topup-seller")
	_, sku := env.createApprovedProduct(t, seller, cat.ID, "A14 Topup Ceramic Set", 193_000, 20, 500)

	buyer := env.registerVerifyAndLogin(t, "a14-topup-buyer")
	env.addAddress(t, buyer)
	quote := env.calculateShippingQuote(t, buyer.AccessToken, seller.ShopID, 500, 0)

	getLedger := func() LedgerSummaryResponse {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodGet, "/api/v1/admin/ledger/summary", acctTok, nil, nil, http.StatusOK)
		var out LedgerSummaryResponse
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode ledger summary: %v", err)
		}
		if !out.IsBalanced || out.TotalDebitsVND != out.TotalCreditsVND {
			t.Fatalf("ledger unbalanced: is_balanced=%v debits=%d credits=%d",
				out.IsBalanced, out.TotalDebitsVND, out.TotalCreditsVND)
		}
		return out
	}

	findQueueItemByProviderTx := func(statusFilter, providerTxID string) a14QueueItemDTO {
		t.Helper()
		var found a14QueueItemDTO
		env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "reconciliation queue tx="+providerTxID, func() (bool, string) {
			path := fmt.Sprintf("/api/v1/admin/reconciliation/queue?status=%s&page=1&page_size=100", url.QueryEscape(statusFilter))
			resp := env.mustDoJSON(t, http.MethodGet, path, acctTok, nil, nil, http.StatusOK)
			var list a14QueueListResp
			if err := DecodeJSON(resp, &list); err != nil {
				return false, fmt.Sprintf("decode error: %v", err)
			}
			for _, it := range list.Items {
				if it.ProviderTxID == providerTxID {
					found = it
					return true, "found"
				}
			}
			return false, fmt.Sprintf("not found in %d items (status=%s)", len(list.Items), statusFilter)
		})
		return found
	}

	findQueueItemByID := func(statusFilter, itemID string) a14QueueItemDTO {
		t.Helper()
		var found a14QueueItemDTO
		env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "reconciliation queue item="+itemID+" status="+statusFilter, func() (bool, string) {
			path := fmt.Sprintf("/api/v1/admin/reconciliation/queue?status=%s&page=1&page_size=100", url.QueryEscape(statusFilter))
			resp := env.mustDoJSON(t, http.MethodGet, path, acctTok, nil, nil, http.StatusOK)
			var list a14QueueListResp
			if err := DecodeJSON(resp, &list); err != nil {
				return false, fmt.Sprintf("decode error: %v", err)
			}
			for _, it := range list.Items {
				if it.ID == itemID {
					found = it
					return true, "found"
				}
			}
			return false, fmt.Sprintf("not found in %d items (status=%s)", len(list.Items), statusFilter)
		})
		return found
	}

	getPayment := func(tok, paymentID string) a14PaymentWithTopupResp {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodGet, "/api/v1/payments/"+url.PathEscape(paymentID), tok, nil, nil, http.StatusOK)
		var out a14PaymentWithTopupResp
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode GET /payments/%s: %v", paymentID, err)
		}
		return out
	}

	resolveRequestTopup := func(itemID, origPaymentID, note string) a14ResolveResp {
		t.Helper()
		path := fmt.Sprintf("/api/v1/admin/reconciliation/queue/%s/resolve", url.PathEscape(itemID))
		resp := env.mustDoJSON(t, http.MethodPost, path, acctTok, map[string]string{
			"Idempotency-Key": "a14-req-topup-" + uuid.NewString(),
		}, map[string]string{
			"action":     "REQUEST_TOPUP",
			"payment_id": origPaymentID,
			"note":       note,
		}, http.StatusOK)
		var out a14ResolveResp
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode REQUEST_TOPUP response: %v", err)
		}
		if out.Refund != nil {
			t.Fatalf("REQUEST_TOPUP must return refund=null, got %+v", out.Refund)
		}
		if out.TopupPayment == nil || strings.TrimSpace(out.TopupPayment.PaymentID) == "" {
			t.Fatalf("REQUEST_TOPUP must return topup_payment, got %+v", out.TopupPayment)
		}
		return out
	}

	// =========================================================================
	// Scenario A: Underpay -> REQUEST_TOPUP -> awaiting_topup on GET payment ->
	// retry on synthetic topup returns 4xx -> pay topup -> orig SUCCEEDED,
	// order CONFIRMED/paid, item assigned.
	// =========================================================================
	t.Run("A_Underpay_RequestTopup_GetAwaitingTopup_Retry4xx_PayTopupCompletesOrder", func(t *testing.T) {
		co := payW2CreateVietQRCheckout(t, env, buyer, seller, sku, quote, "a14-topup-a")
		ord := co.Orders[0]
		shortfall := int64(13_000)
		underpay := co.TotalPayableVND - shortfall
		if underpay <= 0 {
			t.Fatalf("unexpected total_payable_vnd=%d too small for shortfall %d", co.TotalPayableVND, shortfall)
		}

		underTx := "A14-A-UNDER-" + uuid.NewString()
		whUnder := payW2SendVietQRWebhook(t, env, co.PaymentID, co.CheckoutGroupID, underTx, underpay)
		if !strings.HasPrefix(whUnder.Status, "queued_for_reconciliation:") {
			t.Fatalf("underpay webhook status=%q, want queued_for_reconciliation:*", whUnder.Status)
		}

		item := findQueueItemByProviderTx("pending", underTx)
		res := resolveRequestTopup(item.ID, co.PaymentID, "Khách chuyển thiếu 13.000đ")
		topupID := res.TopupPayment.PaymentID
		if !strings.EqualFold(res.Item.ResolutionStatus, "awaiting_topup") ||
			res.Item.ShortfallVND != shortfall ||
			res.Item.TopupPaymentID != topupID ||
			res.TopupPayment.AmountVND != shortfall ||
			!strings.EqualFold(res.TopupPayment.Method, "VIETQR") {
			t.Fatalf("unexpected REQUEST_TOPUP output: item=%+v topup=%+v", res.Item, res.TopupPayment)
		}

		// GET original payment must include awaiting_topup with exact amounts.
		origPay := getPayment(buyer.AccessToken, co.PaymentID)
		if origPay.Payment.AwaitingTopup == nil {
			t.Fatalf("expected GET /payments/%s to populate awaiting_topup while awaiting_topup", co.PaymentID)
		}
		if origPay.Payment.AwaitingTopup.TopupPaymentID != topupID ||
			origPay.Payment.AwaitingTopup.ReceivedVND != underpay ||
			origPay.Payment.AwaitingTopup.ShortfallVND != shortfall {
			t.Fatalf("unexpected awaiting_topup on original payment: got %+v, want topup=%s received=%d shortfall=%d",
				origPay.Payment.AwaitingTopup, topupID, underpay, shortfall)
		}

		// Calling retry on the synthetic top-up payment MUST return 4xx (never 5xx).
		for _, method := range []string{"VIETQR", "ZALOPAY"} {
			retryPath := fmt.Sprintf("/api/v1/payments/%s/retry", url.PathEscape(topupID))
			retryResp, err := env.client.DoJSON(env.ctx(t), http.MethodPost, retryPath, buyer.AccessToken, map[string]string{
				"Idempotency-Key": "a14-retry-topup-" + uuid.NewString(),
			}, map[string]string{
				"method": method,
			})
			if err != nil {
				t.Fatalf("POST %s (%s): %v", retryPath, method, err)
			}
			if retryResp.StatusCode < 400 || retryResp.StatusCode >= 500 {
				t.Fatalf("retry on synthetic topup payment (%s): want 4xx, got HTTP %d (%s)",
					method, retryResp.StatusCode, string(retryResp.Body))
			}
		}

		// Pay the top-up payment via signed VietQR webhook.
		topupTx := "A14-A-TOPUP-" + uuid.NewString()
		whTopup := payW2SendVietQRWebhook(t, env, topupID, "reconciliation-topup:"+item.ID, topupTx, shortfall)
		if whTopup.Status != "processed" {
			t.Fatalf("topup webhook status=%q, want processed", whTopup.Status)
		}

		// Original payment succeeds and clears awaiting_topup.
		env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "orig payment SUCCEEDED", func() (bool, string) {
			p := getPayment(buyer.AccessToken, co.PaymentID)
			return StatusEquals(p.Payment.Status, "SUCCEEDED") && p.Payment.AwaitingTopup == nil,
				fmt.Sprintf("status=%s awaiting_topup=%+v", p.Payment.Status, p.Payment.AwaitingTopup)
		})

		// Order moves to CONFIRMED / paid.
		env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "order CONFIRMED and paid", func() (bool, string) {
			o := env.getOrder(t, buyer.AccessToken, ord.ID)
			return StatusEquals(o.Status, "CONFIRMED") && StatusEquals(o.PaymentStatus, "SUCCEEDED"),
				fmt.Sprintf("order=%s payment=%s", o.Status, o.PaymentStatus)
		})

		// Queue item finalized as assigned.
		assignedItem := findQueueItemByID("assigned", item.ID)
		if !strings.EqualFold(assignedItem.ResolutionStatus, "assigned") {
			t.Fatalf("expected queue item %s status=assigned, got %q", item.ID, assignedItem.ResolutionStatus)
		}

		_ = getLedger()
	})

	// =========================================================================
	// Scenario B: Underpay -> REQUEST_TOPUP -> full payment on original ->
	// top-up cancelled + item pending with already-paid note -> late top-up
	// transfer queued as topup_order_already_paid with 0 ledger delta.
	// =========================================================================
	t.Run("B_Underpay_RequestTopup_FullPayOriginal_CancelsTopup_LateTopupQueued", func(t *testing.T) {
		co := payW2CreateVietQRCheckout(t, env, buyer, seller, sku, quote, "a14-topup-b")
		ord := co.Orders[0]
		shortfall := int64(13_000)
		underpay := co.TotalPayableVND - shortfall

		underTx := "A14-B-UNDER-" + uuid.NewString()
		whUnder := payW2SendVietQRWebhook(t, env, co.PaymentID, co.CheckoutGroupID, underTx, underpay)
		if !strings.HasPrefix(whUnder.Status, "queued_for_reconciliation:") {
			t.Fatalf("underpay webhook status=%q, want queued_for_reconciliation:*", whUnder.Status)
		}

		item := findQueueItemByProviderTx("pending", underTx)
		res := resolveRequestTopup(item.ID, co.PaymentID, "Thiếu 13.000đ")
		topupID := res.TopupPayment.PaymentID

		// Buyer pays FULL original amount on the original payment while awaiting_topup.
		fullTx := "A14-B-FULL-" + uuid.NewString()
		whFull := payW2SendVietQRWebhook(t, env, co.PaymentID, co.CheckoutGroupID, fullTx, co.TotalPayableVND)
		if whFull.Status != "processed" {
			t.Fatalf("full payment webhook status=%q, want processed", whFull.Status)
		}

		// Original payment succeeds & clears awaiting_topup; order confirms.
		origPay := getPayment(buyer.AccessToken, co.PaymentID)
		if !StatusEquals(origPay.Payment.Status, "SUCCEEDED") || origPay.Payment.AwaitingTopup != nil {
			t.Fatalf("expected orig payment SUCCEEDED with nil awaiting_topup, got status=%s awaiting_topup=%+v",
				origPay.Payment.Status, origPay.Payment.AwaitingTopup)
		}
		env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "order B CONFIRMED", func() (bool, string) {
			o := env.getOrder(t, buyer.AccessToken, ord.ID)
			return StatusEquals(o.Status, "CONFIRMED"), o.Status
		})

		// Top-up payment MUST be cancelled.
		env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "topup payment CANCELLED", func() (bool, string) {
			tp := getPayment(buyer.AccessToken, topupID)
			return StatusEquals(tp.Payment.Status, "CANCELLED"), tp.Payment.Status
		})

		// Original underpayment queue item MUST revert to pending with accurate already-paid note.
		revertedItem := findQueueItemByID("pending", item.ID)
		if strings.TrimSpace(revertedItem.TopupPaymentID) != "" || revertedItem.ShortfallVND != 0 {
			t.Fatalf("reverted item must clear topup pointers, got %+v", revertedItem)
		}
		if !strings.Contains(revertedItem.Notes, "thanh toán đủ") || strings.Contains(revertedItem.Notes, "đã hủy") {
			t.Fatalf("reverted item note must state original was paid in full (not cancelled), got %q", revertedItem.Notes)
		}

		ledgerBeforeLate := getLedger()
		escBefore, _ := payW2FindAccount(ledgerBeforeLate, "escrow_liability")
		clrBefore, _ := payW2FindAccount(ledgerBeforeLate, "gateway_clearing")

		// Late top-up transfer arrives -> MUST enter reconciliation_queue with topup_order_already_paid and 0 ledger delta.
		lateTx := "A14-B-LATE-TOPUP-" + uuid.NewString()
		whLate := payW2SendVietQRWebhook(t, env, topupID, "reconciliation-topup:"+item.ID, lateTx, shortfall)
		if whLate.Status != "queued_for_reconciliation:topup_order_already_paid" {
			t.Fatalf("late topup webhook status=%q, want queued_for_reconciliation:topup_order_already_paid", whLate.Status)
		}

		lateItem := findQueueItemByProviderTx("pending", lateTx)
		if lateItem.Reason != "topup_order_already_paid" || lateItem.ActualAmountVND != shortfall {
			t.Fatalf("unexpected late topup queue item: %+v", lateItem)
		}

		ledgerAfterLate := getLedger()
		escAfter, _ := payW2FindAccount(ledgerAfterLate, "escrow_liability")
		clrAfter, _ := payW2FindAccount(ledgerAfterLate, "gateway_clearing")
		if escAfter.BalanceVND != escBefore.BalanceVND || clrAfter.BalanceVND != clrBefore.BalanceVND {
			t.Fatalf("late topup transfer mutated ledger: escrow %d->%d clearing %d->%d",
				escBefore.BalanceVND, escAfter.BalanceVND, clrBefore.BalanceVND, clrAfter.BalanceVND)
		}
	})
}
