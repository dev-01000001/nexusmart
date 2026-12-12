// Unit tests for customer CRM validation messages (Swarm D: "nhãn" instead of "tag").
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/customers/customerUtils.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CUSTOMER_MAX_TAGS,
  normalizeCustomerTag,
  normalizeCustomerTags,
  parseVndFilterInput,
  validateUpdateCustomerCRMBody,
} from "./customerUtils.ts";

test("customerUtils validation messages use 'nhãn' instead of 'tag' and '(₫)' instead of bare 'VND'", () => {
  const badType = normalizeCustomerTag(123);
  assert.equal(badType.ok, false);
  if (!badType.ok) {
    assert.equal(badType.message, "Nhãn không đúng định dạng.");
  }

  const emptyTag = normalizeCustomerTag("   ");
  assert.equal(emptyTag.ok, false);
  if (!emptyTag.ok) {
    assert.match(emptyTag.message, /^Mỗi nhãn dài từ 1 đến /);
    assert.doesNotMatch(emptyTag.message, /\btag\b/i);
  }

  const ctrlTag = normalizeCustomerTag("vip\u0007");
  assert.equal(ctrlTag.ok, false);
  if (!ctrlTag.ok) {
    assert.equal(ctrlTag.message, "Nhãn chứa ký tự không hợp lệ.");
  }

  const badList = normalizeCustomerTags("vip");
  assert.equal(badList.ok, false);
  if (!badList.ok) {
    assert.equal(badList.message, "Danh sách nhãn không đúng định dạng.");
  }

  const tooMany = normalizeCustomerTags(
    Array.from({ length: CUSTOMER_MAX_TAGS + 1 }, (_, i) => `nhom-${i}`)
  );
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) {
    assert.match(tooMany.message, /nhãn cho mỗi khách hàng/);
    assert.doesNotMatch(tooMany.message, /\btag\b/i);
  }

  const emptyBody = validateUpdateCustomerCRMBody({});
  assert.equal(emptyBody.ok, false);
  if (!emptyBody.ok) {
    assert.equal(emptyBody.message, "Cần cập nhật ít nhất ghi chú hoặc nhãn.");
  }

  const badSpent = parseVndFilterInput("abc");
  assert.equal(badSpent.ok, false);
  if (!badSpent.ok) {
    assert.equal(badSpent.message, "Chi tiêu tối thiểu phải là số nguyên không âm (₫).");
  }
});
