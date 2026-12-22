// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/SellerProductsHelpers.ta1712.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { stockDraftError } from "./SellerProductsHelpers.ts";

test("stockDraftError rejects drafts that are not a whole number from 0 up", () => {
  for (const draft of ["-1", "1.5", "", "  ", "abc"]) {
    assert.match(stockDraftError(draft, 0) ?? "", /số nguyên/, `draft "${draft}"`);
  }
});

test("stockDraftError rejects a stock below the reserved quantity and names that quantity", () => {
  assert.match(stockDraftError("3", 1_200) ?? "", /đang giữ \(1\.200\)/);
});

test("stockDraftError accepts zero, the reserved quantity itself and anything above it", () => {
  assert.equal(stockDraftError("0", 0), null);
  assert.equal(stockDraftError("5", 5), null);
  assert.equal(stockDraftError("120", 5), null);
});
