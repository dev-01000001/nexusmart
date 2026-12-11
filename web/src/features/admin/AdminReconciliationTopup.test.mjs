// Unit tests for UC-A14 REQUEST_TOPUP helpers and awaiting_topup status badge.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReconciliationTopup.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canRequestReconciliationTopup,
  computeReconciliationShortfallVnd,
  formatReconciliationQueueResolveToast,
  getReconciliationQueueItemStatus,
  normalizeReconciliationQueueItem,
  validateReconciliationQueueResolveInput,
} from "./AdminReconciliationHelpers.ts";
import { getReconciliationQueueStatusMeta } from "./types.ts";

test("UC-A14: validateReconciliationQueueResolveInput accepts REQUEST_TOPUP with valid payment_id", () => {
  const ok = validateReconciliationQueueResolveInput({
    action: "REQUEST_TOPUP",
    payment_id: "pay-order-123",
    note: "Khách chuyển thiếu 50.000₫",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.value, {
      action: "REQUEST_TOPUP",
      payment_id: "pay-order-123",
      note: "Khách chuyển thiếu 50.000₫",
    });
  }

  const missingPid = validateReconciliationQueueResolveInput({
    action: "REQUEST_TOPUP",
    payment_id: "",
    note: "",
  });
  assert.equal(missingPid.ok, false);
  if (!missingPid.ok) assert.equal(missingPid.code, "INVALID_PAYMENT_ID");

  const badPid = validateReconciliationQueueResolveInput({
    action: "REQUEST_TOPUP",
    payment_id: "../bad",
  });
  assert.equal(badPid.ok, false);
  if (!badPid.ok) assert.equal(badPid.code, "INVALID_PAYMENT_ID");
});

test("UC-A14: computeReconciliationShortfallVnd and canRequestReconciliationTopup detect eligible underpayments", () => {
  const underpaid = {
    expected_payment_id: "pay-1",
    expected_amount_vnd: 250000,
    actual_amount_vnd: 200000,
    source_type: "webhook",
  };
  assert.equal(computeReconciliationShortfallVnd(underpaid), 50000);
  assert.equal(canRequestReconciliationTopup(underpaid), true);

  // Explicit shortfall_vnd takes precedence
  assert.equal(computeReconciliationShortfallVnd({ ...underpaid, shortfall_vnd: 45000 }), 45000);

  // Overpaid / exact / missing payment / cod_file are NOT eligible
  assert.equal(canRequestReconciliationTopup({ ...underpaid, actual_amount_vnd: 250000 }), false);
  assert.equal(canRequestReconciliationTopup({ ...underpaid, actual_amount_vnd: 300000 }), false);
  assert.equal(canRequestReconciliationTopup({ ...underpaid, expected_payment_id: "" }), false);
  assert.equal(canRequestReconciliationTopup({ ...underpaid, source_type: "cod_file" }), false);
});

test("UC-A14: awaiting_topup status badge, item normalizer, and toast show shortfall in VND", () => {
  const metaWithAmount = getReconciliationQueueStatusMeta("awaiting_topup", {
    shortfallVnd: 50000,
  });
  assert.equal(metaWithAmount.label, "Chờ chuyển bù (50.000₫)");
  assert.equal(metaWithAmount.tone, "warning");

  const metaNoAmount = getReconciliationQueueStatusMeta("awaiting_topup");
  assert.equal(metaNoAmount.label, "Chờ chuyển bù");
  assert.equal(metaNoAmount.tone, "warning");

  const normalized = normalizeReconciliationQueueItem({
    id: "q-1",
    webhook_event_id: "wh-1",
    provider: "sepay",
    provider_tx_id: "tx-1",
    expected_payment_id: "pay-1",
    order_ref: "NM-01",
    expected_amount_vnd: 250000,
    actual_amount_vnd: 200000,
    reason: "underpayment",
    resolution_status: "",
    status: "awaiting_topup",
    shortfall_vnd: 50000,
    topup_payment_id: "pay-topup-1",
    notes: "",
  });
  assert.equal(getReconciliationQueueItemStatus(normalized), "awaiting_topup");
  assert.equal(normalized.resolution_status, "awaiting_topup");

  assert.equal(
    formatReconciliationQueueResolveToast({
      action: "REQUEST_TOPUP",
      hasExpectedPayment: true,
      hasRefund: false,
      shortfallVnd: 50000,
    }),
    "Đã gửi yêu cầu chuyển bù 50.000₫."
  );
});
