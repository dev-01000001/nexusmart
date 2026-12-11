// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/onePageLaunchHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLaunchVariantSummary } from "./onePageLaunchHelpers.ts";

test("groups Cartesian SKU attributes by attribute label without repeating labels", () => {
  const summary = formatLaunchVariantSummary([
    "Khối lượng: 100g · Quy cách: Hộp thiếc",
    "Khối lượng: 100g · Quy cách: Túi zip",
    "Khối lượng: 250g · Quy cách: Hộp thiếc",
    "Khối lượng: 250g · Quy cách: Túi zip",
  ]);
  assert.equal(summary, "Khối lượng: 100g, 250g · Quy cách: Hộp thiếc, Túi zip");
});

test("deduplicates values case-insensitively while preserving first-seen label and value order", () => {
  const summary = formatLaunchVariantSummary([
    "Khối lượng: 100g · Quy cách: Hộp thiếc · Hương vị: Matcha nguyên bản",
    "khối lượng:  100G · quy cách: hộp thiếc · Hương vị: Matcha rang",
    "Khối lượng: 500g · Quy cách: Túi zip · Hương vị: Matcha nguyên bản",
  ]);
  assert.equal(
    summary,
    "Khối lượng: 100g, 500g · Quy cách: Hộp thiếc, Túi zip · Hương vị: Matcha nguyên bản, Matcha rang"
  );
});

test("keeps colons inside attribute values intact by splitting on the first colon only", () => {
  const summary = formatLaunchVariantSummary([
    "Tỉ lệ pha: 1:10 · Dung tích: 250ml",
    "Tỉ lệ pha: 1:15 · Dung tích: 500ml",
  ]);
  assert.equal(summary, "Tỉ lệ pha: 1:10, 1:15 · Dung tích: 250ml, 500ml");
});

test("formats plain unlabeled variant tokens with a single Phân loại prefix and skips default sentinels", () => {
  assert.equal(
    formatLaunchVariantSummary(["S", "M", "L", "m", "Mặc định", "Default", ""]),
    "Phân loại: S, M, L"
  );
  assert.equal(formatLaunchVariantSummary(["Mặc định", "Default", "  ", null, undefined]), "");
  assert.equal(formatLaunchVariantSummary([]), "");
});
