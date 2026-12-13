import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogCountLabel } from "./catalogCountLabel.ts";

test("catalogCountLabel omits SKU count when loaded products are fewer than productTotal", () => {
  const products = [{ skus: [{}, {}] }, { skus: [{}] }];
  const label = catalogCountLabel(products, 19878);
  assert.equal(label, "19.878 sản phẩm");
  assert.equal(label.includes("SKU"), false);
});

test("catalogCountLabel shows product and SKU counts when all products are loaded", () => {
  const products = [{ skus: [{}, {}] }, { skus: [{}, {}] }, { skus: [{}] }];
  assert.equal(catalogCountLabel(products, 3), "3 sản phẩm · 5 SKU");
});

test("catalogCountLabel returns null when productTotal is missing or invalid", () => {
  const products = [{ skus: [{}] }];
  for (const invalid of [null, undefined, -1, Number.NaN, 1.5]) {
    assert.equal(catalogCountLabel(products, invalid), null);
  }
});
