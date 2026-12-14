// Unit tests for round-4 R1-pay-01 admin payout decision error handling (PAYOUT_BLOCKED_BY_FEE_DEBT).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/payoutFeeDebt.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ApiError } from "../../lib/api.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const helpers = await import("./AdminReconciliationHelpers.ts");

const EXPECTED_ADMIN_MSG =
  "Không thể duyệt chi trả do cửa hàng còn công nợ phí trả hàng lớn hơn số dư khả dụng. Vui lòng từ chối yêu cầu rút tiền này để người bán gửi lại yêu cầu sau khi trừ công nợ.";

test("R1-pay-01 (round 4): resolveAdminPayoutDecisionError surfaces PAYOUT_BLOCKED_BY_FEE_DEBT with reject guidance and no pronoun 'bạn'", () => {
  assert.equal(
    typeof helpers.resolveAdminPayoutDecisionError,
    "function",
    "AdminReconciliationHelpers must export resolveAdminPayoutDecisionError"
  );

  // 1. Canonical 409 PAYOUT_BLOCKED_BY_FEE_DEBT from BFF
  const canonical = helpers.resolveAdminPayoutDecisionError(
    new ApiError(409, "PAYOUT_BLOCKED_BY_FEE_DEBT", EXPECTED_ADMIN_MSG)
  );
  assert.equal(canonical.code, "PAYOUT_BLOCKED_BY_FEE_DEBT");
  assert.equal(canonical.message, EXPECTED_ADMIN_MSG);
  assert.equal(canonical.requiresReject, true);
  assert.ok(canonical.suggestedRejectReason && canonical.suggestedRejectReason.length > 0);
  assert.doesNotMatch(canonical.message, /\bbạn\b/i);
  assert.doesNotMatch(canonical.suggestedRejectReason, /\bbạn\b/i);

  // 2. Empty message still falls back to canonical admin copy
  const emptyMsg = helpers.resolveAdminPayoutDecisionError(
    new ApiError(409, "PAYOUT_BLOCKED_BY_FEE_DEBT", "")
  );
  assert.equal(emptyMsg.code, "PAYOUT_BLOCKED_BY_FEE_DEBT");
  assert.equal(emptyMsg.message, EXPECTED_ADMIN_MSG);
  assert.equal(emptyMsg.requiresReject, true);

  // 3. Raw prefixed upstream message never leaks English or internal field names
  const rawPrefixed = helpers.resolveAdminPayoutDecisionError(
    new ApiError(
      409,
      "FAILED_PRECONDITION",
      "PAYOUT_BLOCKED_BY_FEE_DEBT: available_vnd=0 fee_receivable_vnd=30000; reject payout"
    )
  );
  assert.equal(rawPrefixed.code, "PAYOUT_BLOCKED_BY_FEE_DEBT");
  assert.equal(rawPrefixed.message, EXPECTED_ADMIN_MSG);
  assert.equal(rawPrefixed.requiresReject, true);

  // 4. Unrelated ApiError keeps its message without flagging requiresReject
  const makerChecker = helpers.resolveAdminPayoutDecisionError(
    new ApiError(403, "MAKER_CHECKER_CONFLICT", "Người tạo yêu cầu rút tiền không thể tự duyệt.")
  );
  assert.equal(makerChecker.code, "MAKER_CHECKER_CONFLICT");
  assert.equal(makerChecker.message, "Người tạo yêu cầu rút tiền không thể tự duyệt.");
  assert.equal(makerChecker.requiresReject, false);
  assert.equal(makerChecker.suggestedRejectReason, null);

  // 5. Generic Error uses safe fallback without leaking internal JS exception text
  const generic = helpers.resolveAdminPayoutDecisionError(
    new Error("TypeError: fetch failed"),
    "Không thể cập nhật quyết định chi trả. Vui lòng thử lại."
  );
  assert.equal(generic.code, null);
  assert.equal(generic.message, "Không thể cập nhật quyết định chi trả. Vui lòng thử lại.");
  assert.equal(generic.requiresReject, false);
  assert.equal(generic.suggestedRejectReason, null);
});

test("R1-pay-01 (round 4): AdminReconciliationClient wires resolveAdminPayoutDecisionError and surfaces destructive Alert + reject switch on Approve dialog", () => {
  const clientSrc = readFileSync(resolve(__dirname, "AdminReconciliationClient.tsx"), "utf8");
  assert.ok(
    clientSrc.includes("resolveAdminPayoutDecisionError("),
    "AdminReconciliationClient must use resolveAdminPayoutDecisionError in handleConfirmPayoutDecision"
  );
  assert.ok(
    clientSrc.includes("payoutDecisionBlockedByFeeDebt"),
    "AdminReconciliationClient must track payoutDecisionBlockedByFeeDebt state in the payout decision dialog"
  );
  assert.ok(
    clientSrc.includes("Chuyển sang từ chối"),
    "AdminReconciliationClient Approve dialog must offer direct switch to reject when blocked by fee debt"
  );
});
