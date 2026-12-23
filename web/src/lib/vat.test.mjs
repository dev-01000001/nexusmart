// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/vat.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVatPercentToBps, vatIncludedVnd, vatLabel } from "./vat.ts";

// services/order/internal/service/vat_test.go checks the same cases.
test("vatIncludedVnd matches the backend", () => {
  for (const [total, bps, want] of [
    [540_000, 800, 40_000],
    [108_000, 800, 8_000],
    [100_000, 1000, 9_091],
    [1, 800, 0],
    [0, 800, 0],
    [540_000, 0, 0],
  ]) {
    assert.equal(vatIncludedVnd(total, bps), want, `${total} at ${bps}`);
  }
});

test("vatLabel writes the rate with a decimal comma", () => {
  assert.equal(vatLabel(800), "Đã gồm thuế GTGT (8%)");
  assert.equal(vatLabel(850), "Đã gồm thuế GTGT (8,5%)");
});

test("parseVatPercentToBps reads a percentage, never basis points", () => {
  for (const [input, want] of [
    ["8", 800],
    ["8,5", 850],
    ["8.5", 850],
    [" 8,25 ", 825],
    ["0", 0],
    ["20", 2000],
    ["20.01", null],
    ["-1", null],
    ["", null],
    ["abc", null],
    ["8.123", null],
  ]) {
    assert.equal(parseVatPercentToBps(input), want, JSON.stringify(input));
  }
});
