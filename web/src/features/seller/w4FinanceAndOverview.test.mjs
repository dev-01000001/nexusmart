// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/w4FinanceAndOverview.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  formatLedgerAccountLabel,
  resolveWithdrawableHint,
  resolveWithdrawableVnd,
  withdrawableShortfallVnd,
} from "./SellerFinancePayoutHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("R6-ui-08a: formatLedgerAccountLabel maps seller_fee_receivable (exact and colon-prefixed) to Công nợ phí trả hàng", () => {
  assert.equal(formatLedgerAccountLabel("seller_fee_receivable"), "Công nợ phí trả hàng");
  assert.equal(formatLedgerAccountLabel("seller_fee_receivable:shop-123"), "Công nợ phí trả hàng");
  assert.equal(
    formatLedgerAccountLabel("  SELLER_FEE_RECEIVABLE:shop-uuid-1  "),
    "Công nợ phí trả hàng"
  );
  // Must not match unrelated codes merely sharing the prefix without ':'
  assert.equal(formatLedgerAccountLabel("seller_fee_receivable_other"), "Khác");
});

test("R6-ui-08b: SellerOverviewClient uses resolveWithdrawableVnd, Có thể rút label, and debt shortfall note matching /seller/finance", () => {
  // Confirm existing helpers produce exact expected values for fee-debt scenario
  const debtBalance = { available_vnd: 300_000, withdrawable_vnd: 0 };
  const withdrawableVnd = resolveWithdrawableVnd(debtBalance);
  const shortfallVnd = withdrawableShortfallVnd(debtBalance);
  assert.equal(withdrawableVnd, 0);
  assert.equal(shortfallVnd, 300_000);
  assert.equal(
    resolveWithdrawableHint({
      hasBalance: true,
      withdrawableVnd,
      shortfallVnd,
      availableVnd: debtBalance.available_vnd,
    }),
    "Đã trừ 300.000₫ phí còn nợ từ số dư khả dụng 300.000₫"
  );

  const src = readFileSync(resolve(__dirname, "SellerOverviewClient.tsx"), "utf8");
  assert.ok(
    src.includes("resolveWithdrawableVnd(initialBalance)"),
    "SellerOverviewClient must compute withdrawable balance via resolveWithdrawableVnd(initialBalance)"
  );
  assert.ok(
    src.includes("withdrawableShortfallVnd(initialBalance)"),
    "SellerOverviewClient must compute fee shortfall via withdrawableShortfallVnd(initialBalance)"
  );
  assert.ok(
    src.includes("resolveWithdrawableHint("),
    "SellerOverviewClient must reuse resolveWithdrawableHint for fee-debt note"
  );

  const queueHeadingIdx = src.indexOf('id="today-queue-heading"');
  const linkStart = src.indexOf('href="/seller/finance"', queueHeadingIdx);
  const linkEnd = src.indexOf("</Link>", linkStart);
  assert.ok(
    queueHeadingIdx > 0 && linkStart > queueHeadingIdx && linkEnd > linkStart,
    "locate /seller/finance balance link in today queue section"
  );
  const balanceCard = src.slice(linkStart, linkEnd);

  assert.ok(
    balanceCard.includes("<span>Có thể rút</span>"),
    "Overview balance badge must use 'Có thể rút' label matching /seller/finance"
  );
  assert.equal(
    balanceCard.includes("<span>Khả dụng</span>"),
    false,
    "Overview balance badge must not show 'Khả dụng' label"
  );
  assert.ok(
    balanceCard.includes("formatVnd(withdrawableVnd)"),
    "Overview balance badge must format withdrawableVnd"
  );
  assert.equal(
    balanceCard.includes("formatVnd(availableVnd)"),
    false,
    "Overview balance badge must not display raw availableVnd"
  );
  assert.ok(
    balanceCard.includes("withdrawableDebtNote"),
    "Overview balance badge must render fee-debt note when shortfall > 0"
  );
});
