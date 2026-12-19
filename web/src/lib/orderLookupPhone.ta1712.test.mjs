// Regression tests for M3: /track-order browser & BFF phone validation must reuse
// isValidVietnamesePhone matching backend lookup rules (10-digit mobile / 11-digit landline).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/orderLookupPhone.ta1712.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { validateOrderLookupInput } from "./a8-types.ts";
import { VN_PHONE_ERROR_MESSAGE } from "./phone.ts";
import { GatewayError } from "./server/errors.ts";
import { buildOrderLookupGatewayBody } from "./server/storefront.ts";

test("M3: validateOrderLookupInput rejects 8-9 digit phones with format error", () => {
  for (const phone of ["09123456", "091234567"]) {
    const res = validateOrderLookupInput("NM-20261217-12345678", phone);
    assert.equal(res.ok, false, `expected invalid phone: ${phone}`);
    assert.equal(res.errors.orderCode, undefined);
    assert.equal(res.errors.phone, VN_PHONE_ERROR_MESSAGE);
    assert.equal(res.errors.phone.includes("tối thiểu 8 chữ số"), false);
  }
});

test("M3: validateOrderLookupInput accepts 0..., 84..., and +84... matching backend lookup.go", () => {
  for (const phone of ["0912345678", "+84912345678", "84912345678", "02412345678"]) {
    const res = validateOrderLookupInput("NM-20261217-12345678", phone);
    assert.deepEqual(res, {
      ok: true,
      orderCode: "NM-20261217-12345678",
      phone,
    });
  }
});

test("M3: buildOrderLookupGatewayBody rejects 8-9 digit phones with specific format error", () => {
  for (const phone of ["09123456", "091234567"]) {
    assert.throws(
      () =>
        buildOrderLookupGatewayBody({
          orderCode: "NM-20261217-12345678",
          phone,
          storefrontShopId: "shop-a",
        }),
      (err) =>
        err instanceof GatewayError &&
        err.status === 400 &&
        err.code === "INVALID_ARGUMENT" &&
        err.safeMessage === VN_PHONE_ERROR_MESSAGE &&
        err.safeMessageSpecific === true
    );
  }
});

test("M3: buildOrderLookupGatewayBody accepts 0912345678, 84912345678, and +84912345678", () => {
  for (const phone of ["0912345678", "84912345678", "+84912345678"]) {
    assert.deepEqual(
      buildOrderLookupGatewayBody({
        orderCode: "NM-20261217-12345678",
        phone,
        storefrontShopId: "shop-a",
      }),
      {
        order_code: "NM-20261217-12345678",
        phone,
        storefront_shop_id: "shop-a",
      }
    );
  }
});
