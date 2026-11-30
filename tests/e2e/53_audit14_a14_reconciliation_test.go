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

// TestE2E_A14_UnmatchedVietQRManualRefund verifies UC-A14 for unmatched VietQR transfers:
//  1. A valid HMAC-signed VietQR webhook whose transfer reference does not match any order/payment
//     creates a pending reconciliation_queue item with empty expected_payment_id.
//  2. Calling POST /api/v1/admin/reconciliation/queue/{id}/resolve with action=REFUND and empty
//     (or whitespace-only) note is rejected with HTTP 400 validation error.
//  3. Calling resolve with action=REFUND and a non-empty manual bank transfer reference note
//     succeeds (HTTP 200), marks the queue item as refunded without creating a Refund record,
//     and leaves double-entry ledger totals unchanged & balanced.
//  4. Replaying the same REFUND request with the same Idempotency-Key succeeds idempotently
//     (already_resolved=true) without changing ledger totals or item state.
func TestE2E_A14_UnmatchedVietQRManualRefund(t *testing.T) {
	env := getEnv()
	superTok := env.adminLogin(t)

	// Provision a dedicated ephemeral accountant so reconciliation/ledger requests never compete
	// with the demo admin's 180 req/min rate-limit bucket.
	accountant := w3b45ProvisionStaff(t, t, env, superTok, "a14-recon", "accountant")
	acctTok := accountant.AccessToken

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

	// 1. Send a validly signed VietQR webhook with unrecognized transfer content (no matching payment).
	providerTxID := "A14-UNMATCHED-" + uuid.NewString()
	wrongRef := "CHUYEN KHOAN SAI NOI DUNG " + strings.ToUpper(uuid.NewString()[:8])
	amountVND := int64(150_000)

	whResp, err := env.client.PostSignedWebhook(env.ctx(t), "/webhooks/vietqr", PaymentWebhookPayload{
		Provider:     "vietqr_mock",
		ProviderTxID: providerTxID,
		PaymentID:    "",
		OrderGroupID: "",
		AmountVND:    amountVND,
		Status:       "SUCCEEDED",
		Reference:    wrongRef,
		OccurredAt:   time.Now().UTC().Format(time.RFC3339),
	}, env.cfg.PaymentWebhookSecret, time.Now().UTC(), "")
	if err != nil {
		t.Fatalf("post unmatched VietQR webhook %s: %v", providerTxID, err)
	}
	if whResp.StatusCode != http.StatusOK {
		t.Fatalf("unmatched VietQR webhook HTTP %d: %s", whResp.StatusCode, string(whResp.Body))
	}

	// 2. Locate the newly created pending reconciliation_queue item and verify expected_payment_id is empty.
	var qItem payW2QueueItemDTO
	env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "unmatched reconciliation queue item "+providerTxID, func() (bool, string) {
		resp := env.mustDoJSON(t, http.MethodGet, "/api/v1/admin/reconciliation/queue?status=pending&page=1&page_size=100", acctTok, nil, nil, http.StatusOK)
		var list payW2QueueListResp
		if decErr := DecodeJSON(resp, &list); decErr != nil {
			return false, fmt.Sprintf("decode error: %v", decErr)
		}
		for _, it := range list.Items {
			if it.ProviderTxID == providerTxID {
				qItem = it
				return true, "found"
			}
		}
		return false, fmt.Sprintf("not found yet in %d pending items (total=%d)", len(list.Items), list.Total)
	})

	if strings.TrimSpace(qItem.ExpectedPaymentID) != "" {
		t.Fatalf("expected unmatched queue item %s to have empty expected_payment_id, got %q", qItem.ID, qItem.ExpectedPaymentID)
	}
	if !strings.EqualFold(qItem.ResolutionStatus, "pending") {
		t.Fatalf("expected queue item %s status=pending, got %q", qItem.ID, qItem.ResolutionStatus)
	}
	if qItem.ActualAmountVND != amountVND {
		t.Fatalf("expected actual_amount_vnd=%d, got %d", amountVND, qItem.ActualAmountVND)
	}

	resolvePath := fmt.Sprintf("/api/v1/admin/reconciliation/queue/%s/resolve", url.PathEscape(qItem.ID))

	// 3. REFUND without note (empty or whitespace) must fail validation (HTTP 400).
	for _, blankNote := range []string{"", "   "} {
		badResp, badErr := env.client.DoJSON(env.ctx(t), http.MethodPost, resolvePath, acctTok, map[string]string{
			"Idempotency-Key": "a14-empty-note-" + uuid.NewString(),
		}, map[string]string{
			"action": "REFUND",
			"note":   blankNote,
		})
		if badErr != nil {
			t.Fatalf("POST %s (blank note %q): %v", resolvePath, blankNote, badErr)
		}
		if badResp.StatusCode != http.StatusBadRequest {
			t.Fatalf("REFUND unmatched item with blank note %q: want HTTP 400, got %d (%s)",
				blankNote, badResp.StatusCode, string(badResp.Body))
		}
	}

	// Snapshot double-entry ledger totals immediately before valid manual-refund mark.
	ledgerBefore := getLedger()

	// 4. REFUND with manual transfer reference note succeeds, marks item refunded, no refund row, ledger unchanged.
	transferRef := "FT261201A14" + strings.ToUpper(uuid.NewString()[:8])
	idemKey := "a14-manual-refund-" + uuid.NewString()

	okResp := env.mustDoJSON(t, http.MethodPost, resolvePath, acctTok, map[string]string{
		"Idempotency-Key": idemKey,
	}, map[string]string{
		"action": "REFUND",
		"note":   transferRef,
	}, http.StatusOK)

	var firstOut payW2ResolveQueueResp
	if err := DecodeJSON(okResp, &firstOut); err != nil {
		t.Fatalf("decode first A14 resolve response: %v", err)
	}
	if firstOut.AlreadyResolved {
		t.Fatalf("first REFUND resolve must have already_resolved=false, got true")
	}
	if firstOut.Refund != nil {
		t.Fatalf("unmatched REFUND must not create a refunds row, got %+v", firstOut.Refund)
	}
	if !strings.EqualFold(firstOut.Item.ResolutionStatus, "refunded") {
		t.Fatalf("expected item resolution_status=refunded, got %q", firstOut.Item.ResolutionStatus)
	}
	if strings.TrimSpace(firstOut.Item.ExpectedPaymentID) != "" {
		t.Fatalf("expected item expected_payment_id to stay empty, got %q", firstOut.Item.ExpectedPaymentID)
	}
	if firstOut.Item.Notes != transferRef {
		t.Fatalf("expected item notes=%q, got %q", transferRef, firstOut.Item.Notes)
	}
	if strings.TrimSpace(firstOut.Item.ResolvedAt) == "" {
		t.Fatalf("expected item resolved_at to be populated")
	}

	ledgerAfterFirst := getLedger()
	if ledgerAfterFirst.TotalDebitsVND != ledgerBefore.TotalDebitsVND ||
		ledgerAfterFirst.TotalCreditsVND != ledgerBefore.TotalCreditsVND {
		t.Fatalf("unmatched manual refund must not alter ledger totals: before=(dr:%d cr:%d) after=(dr:%d cr:%d)",
			ledgerBefore.TotalDebitsVND, ledgerBefore.TotalCreditsVND,
			ledgerAfterFirst.TotalDebitsVND, ledgerAfterFirst.TotalCreditsVND)
	}

	// 5. Idempotent replay with the same Idempotency-Key returns 200 without errors or state/ledger changes.
	replayResp := env.mustDoJSON(t, http.MethodPost, resolvePath, acctTok, map[string]string{
		"Idempotency-Key": idemKey,
	}, map[string]string{
		"action": "REFUND",
		"note":   transferRef,
	}, http.StatusOK)

	var replayOut payW2ResolveQueueResp
	if err := DecodeJSON(replayResp, &replayOut); err != nil {
		t.Fatalf("decode replay A14 resolve response: %v", err)
	}
	if !replayOut.AlreadyResolved {
		t.Fatalf("idempotent replay must return already_resolved=true, got false")
	}
	if replayOut.Refund != nil {
		t.Fatalf("idempotent replay must not create a refunds row, got %+v", replayOut.Refund)
	}
	if replayOut.Item.ID != qItem.ID || !strings.EqualFold(replayOut.Item.ResolutionStatus, "refunded") {
		t.Fatalf("replay item mismatch: got id=%q status=%q", replayOut.Item.ID, replayOut.Item.ResolutionStatus)
	}
	if replayOut.Item.Notes != transferRef {
		t.Fatalf("replay item notes changed: want %q, got %q", transferRef, replayOut.Item.Notes)
	}

	ledgerAfterReplay := getLedger()
	if ledgerAfterReplay.TotalDebitsVND != ledgerBefore.TotalDebitsVND ||
		ledgerAfterReplay.TotalCreditsVND != ledgerBefore.TotalCreditsVND {
		t.Fatalf("idempotent replay altered ledger totals: before=(dr:%d cr:%d) after=(dr:%d cr:%d)",
			ledgerBefore.TotalDebitsVND, ledgerBefore.TotalCreditsVND,
			ledgerAfterReplay.TotalDebitsVND, ledgerAfterReplay.TotalCreditsVND)
	}
}
