// Unit tests for UC-A14 (ASSIGN order lookup filter) & UC-PAY03/PAY07 (run history CSV export).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReconciliationA14.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAssignOrderLookupQuery,
  validateAdminOrdersLookupParams,
} from "./AdminReconciliationHelpers.ts";
import {
  buildRunHistoryCsvPayload,
  formatReconciliationRunTypeLabel,
  UTF8_BOM,
} from "./codReconciliationHelper.ts";

test("UC-A14: validateAdminOrdersLookupParams validates amount_vnd, buyer_phone_suffix, order_code_prefix", () => {
  const ok = validateAdminOrdersLookupParams({
    amount_vnd: "250000",
    buyer_phone_suffix: "6789",
    order_code_prefix: "NM-202612",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.value, {
      amount_vnd: "250000",
      buyer_phone_suffix: "6789",
      order_code_prefix: "NM-202612",
    });
  }

  // Invalid phone suffix (< 4 digits or non-digits)
  assert.equal(validateAdminOrdersLookupParams({ buyer_phone_suffix: "123" }).ok, false);
  assert.equal(validateAdminOrdersLookupParams({ buyer_phone_suffix: "12ab" }).ok, false);
  // Zero / negative / float amount
  assert.equal(validateAdminOrdersLookupParams({ amount_vnd: "0" }).ok, false);
  assert.equal(validateAdminOrdersLookupParams({ amount_vnd: "-500" }).ok, false);
  assert.equal(validateAdminOrdersLookupParams({ amount_vnd: "100.5" }).ok, false);
  // Oversized / bad prefix
  assert.equal(validateAdminOrdersLookupParams({ order_code_prefix: "A".repeat(65) }).ok, false);
  assert.equal(validateAdminOrdersLookupParams({ order_code_prefix: "../etc" }).ok, false);
});

test("UC-A14: buildAssignOrderLookupQuery normalizes formatted VND and requires at least one filter", () => {
  const empty = buildAssignOrderLookupQuery({ amount: "", phoneSuffix: "", orderCodePrefix: "" });
  assert.equal(empty.ok, false);

  const ok = buildAssignOrderLookupQuery({
    amount: "250.000",
    phoneSuffix: " 8901 ",
    orderCodePrefix: " NM-2026 ",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.value, {
      amount_vnd: "250000",
      buyer_phone_suffix: "8901",
      order_code_prefix: "NM-2026",
    });
  }
});

test("UC-PAY03/PAY07: buildRunHistoryCsvPayload selects COD vs online CSV schema and guards formulas", () => {
  assert.equal(formatReconciliationRunTypeLabel("cod_file"), "COD CSV");
  assert.equal(formatReconciliationRunTypeLabel("vietqr"), "VietQR");
  assert.equal(formatReconciliationRunTypeLabel("zalopay"), "ZaloPay");
  assert.equal(formatReconciliationRunTypeLabel("payos"), "payOS");

  const codOut = buildRunHistoryCsvPayload(
    {
      run_id: "run-cod-001",
      run_type: "cod_file",
      provider: "ghn",
      run_date: "2026-12-10",
    },
    [
      {
        line_number: 1,
        tracking_code: "GHN123456",
        provider_tx_id: "cod:ghn:GHN123456",
        local_amount_vnd: 320000,
        provider_amount_vnd: 320000,
        status: "MATCHED",
        note: "=SUM(A1:A2)",
      },
    ]
  );
  assert.ok(codOut.filename.startsWith("doi-soat-cod-ghn-2026-12-10-run-cod-001"));
  assert.ok(codOut.csv.startsWith(UTF8_BOM));
  assert.ok(codOut.csv.includes("Mã vận đơn"));
  assert.ok(codOut.csv.includes("GHN123456"));
  assert.ok(!codOut.csv.includes(",=SUM("));

  const onlineOut = buildRunHistoryCsvPayload(
    {
      run_id: "run-zp-001",
      run_type: "zalopay",
      provider: "zalopay",
      run_date: "2026-12-10",
    },
    [
      {
        payment_id: "pay-1",
        provider_tx_id: "zp-999",
        sales_channel: "STOREFRONT",
        local_amount_vnd: 150000,
        provider_amount_vnd: 150000,
        status: "MATCHED",
        note: "",
      },
    ]
  );
  assert.ok(onlineOut.filename.startsWith("doi-soat-online-2026-12-10-run-zp-001"));
  assert.ok(onlineOut.csv.includes("Mã giao dịch nội bộ"));
  assert.ok(onlineOut.csv.includes("zp-999"));
});
