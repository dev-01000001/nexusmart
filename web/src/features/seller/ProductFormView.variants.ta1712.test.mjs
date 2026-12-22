// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/ProductFormView.variants.ta1712.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { aiPanelNotice, evaluateDescribeProductReadiness } from "./ProductFormView.variants.ts";

const nothing = evaluateDescribeProductReadiness({});
const nameOnly = evaluateDescribeProductReadiness({ name: "Áo thun cotton" });
const enough = evaluateDescribeProductReadiness({
  name: "Áo thun cotton",
  categoryName: "Áo thun",
});

test("aiPanelNotice: missing info is a hint first and an error after a refused attempt", () => {
  assert.deepEqual(aiPanelNotice(nothing, false, null), { text: nothing.reason, isError: false });
  assert.deepEqual(aiPanelNotice(nothing, true, null), { text: nothing.reason, isError: true });
});

test("aiPanelNotice: the missing-info error follows the inputs and leaves once they suffice", () => {
  assert.deepEqual(aiPanelNotice(nameOnly, true, null), { text: nameOnly.reason, isError: true });
  assert.equal(aiPanelNotice(enough, true, null), null);
});

test("aiPanelNotice: a failed request stays visible while the inputs are complete", () => {
  const failed = "Đã dùng hết lượt tạo mô tả AI trong ngày.";
  assert.deepEqual(aiPanelNotice(enough, false, failed), { text: failed, isError: true });
});
