// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/account/refundBankAccountView.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createRefundBankEditDraft,
  resolveRefundBankAccountMode,
  resolveRefundBankName,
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
