// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/account/refundBankAccountView.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { localizeRefundReason, resolveBuyerReturnRefundSummary } from "./orderMeta.ts";
import {
  bindSurchargeRefundToVerifiedOrder,
  createRefundBankEditDraft,
  getBuyerRefundLegLabel,
  isAddressSurchargeRefund,
  resolveRefundBankAccountMode,
  resolveRefundBankName,
  submitRefundBankAccountForLegs,
  summarizeBuyerOrderRefunds,
} from "./refundBankAccountView.ts";

test("L10: resolveRefundBankAccountMode covers all 4 modes", () => {
  // 1. needsBank=false: none when no account, readonly when account exists
  assert.equal(
    resolveRefundBankAccountMode({ needsBank: false, hasAccount: false, editing: false }),
    "none"
  );
  assert.equal(
    resolveRefundBankAccountMode({ needsBank: false, hasAccount: true, editing: true }),
    "readonly"
  );

  // 2. needsBank=true, no account yet -> form
  assert.equal(
    resolveRefundBankAccountMode({ needsBank: true, hasAccount: false, editing: false }),
    "form"
  );

  // 3. needsBank=true, saved account, not editing -> received
  assert.equal(
    resolveRefundBankAccountMode({ needsBank: true, hasAccount: true, editing: false }),
    "received"
  );

  // 4. needsBank=true, saved account, editing -> form
  assert.equal(
    resolveRefundBankAccountMode({ needsBank: true, hasAccount: true, editing: true }),
    "form"
  );
});

test("L10: resolveRefundBankName maps VN_BANK_OPTIONS and falls back to code", () => {
  assert.equal(resolveRefundBankName("VCB"), "Vietcombank (VCB)");
  assert.equal(resolveRefundBankName("vtb"), "VietinBank (VTB)");
  assert.equal(resolveRefundBankName("ACB"), "ACB");
  assert.equal(resolveRefundBankName("EXIMBANK"), "EXIMBANK");
  assert.equal(resolveRefundBankName("  "), "");
});

test("L10: createRefundBankEditDraft prefills bank and holder name with blank account number", () => {
  assert.deepEqual(
    createRefundBankEditDraft(
      { bank_code: "mb", bank_account_name: "NGUYEN VAN A" },
      "FALLBACK NAME"
    ),
    {
      bankCode: "MB",
      accountNumber: "",
      accountName: "NGUYEN VAN A",
    }
  );

  assert.deepEqual(createRefundBankEditDraft({ bank_code: "", bank_account_name: "" }, "TRAN B"), {
    bankCode: "VCB",
    accountNumber: "",
    accountName: "TRAN B",
  });
});

test("T27j: summarizeBuyerOrderRefunds merges primary + surcharge legs, sums totals, and hides raw address-surcharge prefix", () => {
  const surchargeLeg = {
    refund_id: "rf-sur-1",
    order_id: "address-surcharge:d3931479-1111-4222-8333-444455556666",
    order_code: "NM-20261213-C9BBEE9E",
    amount_vnd: 8000,
    status: "PENDING",
    idempotency_key: "order-cancel-refund:ord-1:pay-2",
  };
  const primaryLeg = {
    refund_id: "rf-main-1",
    order_id: "ord-1",
    order_code: "NM-20261213-C9BBEE9E",
    amount_vnd: 338000,
    status: "PENDING",
    idempotency_key: "order-cancel-refund:ord-1",
  };
  const rejectedLeg = {
    refund_id: "rf-rej-1",
    order_id: "ord-1",
    order_code: "NM-20261213-C9BBEE9E",
    amount_vnd: 50000,
    status: "REJECTED",
    idempotency_key: "manual-rej",
  };

  // Even when surcharge arrives first from DB (created_at DESC), primary leg is shown first.
  const summary = summarizeBuyerOrderRefunds([surchargeLeg, primaryLeg, rejectedLeg]);
  assert.equal(summary.totalCount, 3);
  assert.equal(summary.activeTotalVnd, 346000);
  assert.equal(summary.legs[0].refund_id, "rf-main-1");
  assert.equal(summary.legs[1].refund_id, "rf-rej-1");
  assert.equal(summary.legs[2].refund_id, "rf-sur-1");
  assert.equal(summary.pendingBankLegs.length, 2);
  assert.equal(summary.pendingBankTotalVnd, 346000);

  assert.equal(isAddressSurchargeRefund(primaryLeg), false);
  assert.equal(isAddressSurchargeRefund(surchargeLeg), true);
  assert.equal(getBuyerRefundLegLabel(primaryLeg), "Hoàn tiền đơn hàng");
  assert.equal(getBuyerRefundLegLabel(surchargeLeg), "Hoàn phụ phí đổi địa chỉ");
  assert.equal(getBuyerRefundLegLabel(surchargeLeg).includes("address-surcharge:"), false);

  // Reason localization never leaks `address-surcharge:` prefix.
  const abortedReason = localizeRefundReason("Address update aborted surcharge refund");
  assert.equal(abortedReason.includes("address-surcharge:"), false);
  assert.ok(abortedReason.includes("phụ phí đổi địa chỉ"));
  const leakedReason = localizeRefundReason("Refund for address-surcharge:ch-123 failed");
  assert.equal(leakedReason.includes("address-surcharge:"), false);

  // Multi-leg fallback in resolveBuyerReturnRefundSummary only runs when refund_amount_vnd is missing.
  const fallbackSummary = resolveBuyerReturnRefundSummary(
    { status: "REFUNDING", return_type: "REFUND" },
    [primaryLeg, surchargeLeg, rejectedLeg]
  );
  assert.equal(fallbackSummary.netRefundAmountVnd, 346000);

  // Explicit refund_amount_vnd === 0 is a valid zero net refund and must not fall back to leg sum.
  const explicitZeroSummary = resolveBuyerReturnRefundSummary(
    { status: "REFUNDING", return_type: "REFUND", refund_amount_vnd: 0 },
    [primaryLeg, surchargeLeg, rejectedLeg]
  );
  assert.equal(explicitZeroSummary.netRefundAmountVnd, 0);
});

test("T27j: bindSurchargeRefundToVerifiedOrder binds ONLY surcharge legs with matching order_code", () => {
  const validSurcharge = {
    refund_id: "rf-sur-1",
    order_id: "address-surcharge:ch-1",
    order_code: "NM-20261213-C9BBEE9E",
  };
  assert.equal(
    bindSurchargeRefundToVerifiedOrder(validSurcharge, "ord-1", "nm-20261213-c9bbee9e").order_id,
    "ord-1"
  );

  // Mismatched order_code -> MUST NOT rebind (so verifySiteRefundAccess rejects with 404).
  const foreignSurcharge = {
    refund_id: "rf-sur-other",
    order_id: "address-surcharge:ch-other",
    order_code: "NM-20261213-OTHER999",
  };
  assert.equal(
    bindSurchargeRefundToVerifiedOrder(foreignSurcharge, "ord-1", "NM-20261213-C9BBEE9E").order_id,
    "address-surcharge:ch-other"
  );

  // Non-surcharge foreign order_id -> MUST NOT rebind even if order_code matches.
  const foreignPrimary = {
    refund_id: "rf-other",
    order_id: "ord-2",
    order_code: "NM-20261213-C9BBEE9E",
  };
  assert.equal(
    bindSurchargeRefundToVerifiedOrder(foreignPrimary, "ord-1", "NM-20261213-C9BBEE9E").order_id,
    "ord-2"
  );
});

test("T27j: submitRefundBankAccountForLegs submits every pending leg and reports partial/full failure without false success", async () => {
  const legs = [
    {
      refund_id: "rf-main-1",
      order_id: "ord-1",
      order_code: "NM-20261213-C9BBEE9E",
      amount_vnd: 338000,
      status: "PENDING",
    },
    {
      refund_id: "rf-sur-1",
      order_id: "address-surcharge:ch-1",
      order_code: "NM-20261213-C9BBEE9E",
      amount_vnd: 8000,
      status: "PENDING",
    },
  ];
  const payload = {
    bank_code: "VCB",
    bank_account_number: "0123456789",
    bank_account_name: "NGUYEN VAN A",
  };

  // 1. All legs succeed.
  const calledIds = [];
  const okResult = await submitRefundBankAccountForLegs(legs, payload, async (leg, body) => {
    calledIds.push(leg.refund_id);
    assert.deepEqual(body, payload);
    return {
      ...leg,
      bank_code: body.bank_code,
      bank_account_masked: "****6789",
      bank_account_name: body.bank_account_name,
    };
  });
  assert.deepEqual(calledIds, ["rf-main-1", "rf-sur-1"]);
  assert.equal(okResult.allSucceeded, true);
  assert.equal(okResult.errorMessage, null);
  assert.deepEqual(okResult.succeededIds, ["rf-main-1", "rf-sur-1"]);
  assert.equal(okResult.updatedById["rf-main-1"].bank_account_masked, "****6789");
  assert.equal(okResult.updatedById["rf-sur-1"].bank_account_masked, "****6789");

  // 2. Partial failure: main leg succeeds, surcharge leg fails -> MUST NOT report success, MUST name failed leg.
  const partialResult = await submitRefundBankAccountForLegs(legs, payload, async (leg) => {
    if (leg.refund_id === "rf-sur-1") {
      throw new Error("Không thể kết nối dịch vụ thanh toán");
    }
    return { ...leg, bank_code: "VCB", bank_account_masked: "****6789" };
  });
  assert.equal(partialResult.allSucceeded, false);
  assert.deepEqual(partialResult.succeededIds, ["rf-main-1"]);
  assert.equal(partialResult.failed.length, 1);
  assert.equal(partialResult.failed[0].refundId, "rf-sur-1");
  assert.equal(partialResult.failed[0].legLabel, "Hoàn phụ phí đổi địa chỉ");
  assert.ok(partialResult.errorMessage?.includes("1/2"));
  assert.ok(partialResult.errorMessage?.includes("Hoàn phụ phí đổi địa chỉ"));
  assert.ok(partialResult.errorMessage?.includes("8.000₫"));
  assert.ok(partialResult.errorMessage?.includes("Không thể kết nối dịch vụ thanh toán"));
  assert.equal(partialResult.errorMessage?.includes("address-surcharge:"), false);

  // 3. Full failure: both legs fail -> names both legs.
  const failAllResult = await submitRefundBankAccountForLegs(legs, payload, async () => {
    throw new Error("Lỗi máy chủ");
  });
  assert.equal(failAllResult.allSucceeded, false);
  assert.deepEqual(failAllResult.succeededIds, []);
  assert.equal(failAllResult.failed.length, 2);
  assert.ok(failAllResult.errorMessage?.includes("Hoàn tiền đơn hàng"));
  assert.ok(failAllResult.errorMessage?.includes("Hoàn phụ phí đổi địa chỉ"));
});
