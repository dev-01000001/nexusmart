// Unit tests for L-06 manual refund settlement UI rules and bank-account display
// in AdminReconciliationClient.tsx.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReconciliationSettleRefund.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const WEB_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function resolveTsFile(basePath) {
  for (const candidate of [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

const VIRTUAL_MODULES = {
  "virtual:next-navigation": `
    export function useRouter() {
      return { push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} };
    }
    export function usePathname() { return "/admin/reconciliation"; }
    export function useSearchParams() { return new URLSearchParams(); }
  `,
  "virtual:next-link": `
    export default function Link({ children }) {
      return children ?? null;
    }
  `,
  "virtual:next-dynamic": `
    export default function dynamic() {
      return function DynamicStub() { return null; };
    }
  `,
  "virtual:next-image": `
    export default function Image() {
      return null;
    }
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/navigation") {
      return { shortCircuit: true, url: "virtual:next-navigation" };
    }
    if (specifier === "next/link") {
      return { shortCircuit: true, url: "virtual:next-link" };
    }
    if (specifier === "next/dynamic") {
      return { shortCircuit: true, url: "virtual:next-dynamic" };
    }
    if (specifier === "next/image") {
      return { shortCircuit: true, url: "virtual:next-image" };
    }
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return { shortCircuit: true, url: resolved };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
      if (!existsSync(base)) {
        const resolved = resolveTsFile(base);
        if (resolved) return { shortCircuit: true, url: resolved };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    if (url.startsWith("file:") && (url.endsWith(".tsx") || url.endsWith(".ts"))) {
      const src = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(src, {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ESNext,
        },
        fileName: fileURLToPath(url),
      });
      return { shortCircuit: true, format: "module", source: out.outputText };
    }
    return nextLoad(url, context);
  },
});

const mod = await import("./AdminReconciliationClient.tsx");

const REFUND_WITHOUT_BANK = {
  refund_id: "rf-no-bank-1",
  payment_id: "pay-1",
  order_id: "ord-1",
  amount_vnd: 199_000,
  status: "PENDING",
  reason: "Trả hàng",
  idempotency_key: "idem-1",
};

const REFUND_WITH_BANK = {
  ...REFUND_WITHOUT_BANK,
  refund_id: "rf-with-bank-1",
  bank_code: "VCB",
  bank_account_number: "0123456789",
  bank_account_masked: "******6789",
  bank_account_name: "NGUYEN VAN A",
};

test("L-06: refund without buyer bank account requires manual transfer note and blocks empty submit", () => {
  assert.equal(typeof mod.hasRefundReceivingBankAccount, "function");
  assert.equal(typeof mod.validateAdminRefundSettleForm, "function");
  assert.equal(typeof mod.getRefundSettleNoteFieldConfig, "function");

  assert.equal(mod.hasRefundReceivingBankAccount(REFUND_WITHOUT_BANK), false);
  assert.equal(
    mod.hasRefundReceivingBankAccount({
      ...REFUND_WITHOUT_BANK,
      bank_code: "VCB",
      bank_account_number: "   ",
      bank_account_masked: "",
    }),
    false
  );

  const noteCfg = mod.getRefundSettleNoteFieldConfig(REFUND_WITHOUT_BANK);
  assert.equal(noteCfg.required, true);
  assert.equal(noteCfg.label.includes("tùy chọn"), false);

  // Empty or whitespace-only note must be blocked before calling the API.
  const blockedEmpty = mod.validateAdminRefundSettleForm(
    { provider_refund_id: "FT2612120001", note: "" },
    REFUND_WITHOUT_BANK
  );
  assert.equal(blockedEmpty.ok, false);
  if (!blockedEmpty.ok) {
    assert.equal(blockedEmpty.code, "SETTLE_NOTE_REQUIRED");
  }

  const blockedWhitespace = mod.validateAdminRefundSettleForm(
    { provider_refund_id: "FT2612120001", note: "   " },
    REFUND_WITHOUT_BANK
  );
  assert.equal(blockedWhitespace.ok, false);

  // Non-empty note passes validation.
  const allowedWithNote = mod.validateAdminRefundSettleForm(
    {
      provider_refund_id: "FT2612120001",
      note: "Chuyển hoàn qua Vietcombank theo xác nhận CSKH",
    },
    REFUND_WITHOUT_BANK
  );
  assert.equal(allowedWithNote.ok, true);
});

test("L-06: refund with buyer bank account keeps note optional and formats bank details", () => {
  assert.equal(typeof mod.formatRefundReceivingBankAccount, "function");
  assert.equal(mod.hasRefundReceivingBankAccount(REFUND_WITH_BANK), true);
  assert.equal(
    mod.formatRefundReceivingBankAccount(REFUND_WITH_BANK),
    "VCB · 0123456789 (NGUYEN VAN A)"
  );
  // Still formats cleanly if bank_code is omitted or only masked account is present.
  assert.equal(
    mod.formatRefundReceivingBankAccount({
      bank_account_number: "0123456789",
      bank_account_name: "NGUYEN VAN A",
    }),
    "0123456789 (NGUYEN VAN A)"
  );
  assert.equal(mod.hasRefundReceivingBankAccount({ bank_account_masked: "******6789" }), true);

  const noteCfg = mod.getRefundSettleNoteFieldConfig(REFUND_WITH_BANK);
  assert.equal(noteCfg.required, false);
  assert.match(noteCfg.label, /\(tùy chọn\)/);

  // Empty note is allowed when buyer already has a receiving bank account.
  const allowedEmpty = mod.validateAdminRefundSettleForm(
    { provider_refund_id: "FT2612120002", note: "" },
    REFUND_WITH_BANK
  );
  assert.equal(allowedEmpty.ok, true);
});

test("L-06: RefundSettleForm renders required note without bank account and shows buyer bank account when present", () => {
  assert.equal(typeof mod.RefundSettleForm, "function");

  const htmlWithoutBank = renderToStaticMarkup(
    React.createElement(mod.RefundSettleForm, {
      refund: REFUND_WITHOUT_BANK,
      settleRefId: "FT2612120001",
      settleNote: "",
      refundBusy: false,
      refundFormError: null,
      onChangeSettleRefId: () => {},
      onChangeSettleNote: () => {},
      onSubmit: () => {},
    })
  );
  assert.doesNotMatch(htmlWithoutBank, /\(tùy chọn\)/);
  assert.match(htmlWithoutBank, /id="rf-settle-note"[^>]*required/);
  assert.match(htmlWithoutBank, /aria-required="true"/);
  assert.match(htmlWithoutBank, /chưa khai báo tài khoản ngân hàng/i);

  const htmlWithBank = renderToStaticMarkup(
    React.createElement(mod.RefundSettleForm, {
      refund: REFUND_WITH_BANK,
      settleRefId: "FT2612120002",
      settleNote: "",
      refundBusy: false,
      refundFormError: null,
      onChangeSettleRefId: () => {},
      onChangeSettleNote: () => {},
      onSubmit: () => {},
    })
  );
  assert.match(htmlWithBank, /VCB/);
  assert.match(htmlWithBank, /0123456789/);
  assert.match(htmlWithBank, /NGUYEN VAN A/);
  assert.match(htmlWithBank, /\(tùy chọn\)/);
  assert.doesNotMatch(htmlWithBank, /id="rf-settle-note"[^>]*required/);
});
