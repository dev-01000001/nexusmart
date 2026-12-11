// Unit tests for UC-A05 admin returns/disputes helpers (exchange decision, private evidence keys, case conversation).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReturnsA05.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getReturnDecisionLabelVi,
  getReturnTypeLabelVi,
  isCaseConversationReadable,
  parseAdminOrderEvidenceParams,
  parsePrivateEvidenceKey,
  validateReturnResolveInput,
} from "./AdminReturnsHelpers.ts";
import { getAdminReturnStatusMeta } from "./types.ts";

const ORDER_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_ORDER_ID = "99999999-8888-4777-8666-555555555555";
const SHA256 = "a".repeat(64);

test("UC-A05: validateReturnResolveInput accepts EXCHANGE with optional exchange_sku_id and rejects bad SKU", () => {
  const withSku = validateReturnResolveInput({
    decision: "EXCHANGE",
    exchange_sku_id: "sku-replace-01",
    note: "Đổi sang size L theo yêu cầu khách hàng",
  });
  assert.equal(withSku.ok, true);
  if (withSku.ok) {
    assert.deepEqual(withSku.value, {
      decision: "EXCHANGE",
      note: "Đổi sang size L theo yêu cầu khách hàng",
      return_fee_bearer: "",
      exchange_sku_id: "sku-replace-01",
    });
  }

  // Empty exchange_sku_id is allowed when not explicitly required (server defaults to return_request.exchange_sku_id).
  const defaultSku = validateReturnResolveInput({
    decision: "EXCHANGE",
    note: "Chấp nhận đổi theo SKU đã chọn",
  });
  assert.equal(defaultSku.ok, true);
  if (defaultSku.ok) {
    assert.equal(defaultSku.value.decision, "EXCHANGE");
    assert.equal("exchange_sku_id" in defaultSku.value, false);
  }

  // When requireExchangeSkuId is set and SKU is missing, reject cleanly.
  const missingSku = validateReturnResolveInput(
    { decision: "EXCHANGE", note: "Đổi hàng" },
    { requireExchangeSkuId: true }
  );
  assert.equal(missingSku.ok, false);
  if (!missingSku.ok) {
    assert.equal(missingSku.code, "EXCHANGE_SKU_REQUIRED");
  }

  // Traversal / invalid characters in exchange_sku_id are rejected.
  const badSku = validateReturnResolveInput({
    decision: "EXCHANGE",
    exchange_sku_id: "../etc/passwd",
    note: "Đổi hàng",
  });
  assert.equal(badSku.ok, false);
  if (!badSku.ok) {
    assert.equal(badSku.code, "INVALID_EXCHANGE_SKU_ID");
  }

  assert.equal(getReturnDecisionLabelVi("EXCHANGE"), "Đổi hàng (tạo đơn thay thế 0₫)");
  assert.equal(getReturnTypeLabelVi("EXCHANGE"), "Đổi hàng");
  assert.equal(getReturnTypeLabelVi("REFUND"), "Trả hàng/Hoàn tiền");
  assert.equal(getAdminReturnStatusMeta("EXCHANGED").label, "Đã đổi hàng");
});

test("UC-A05: parseAdminOrderEvidenceParams & parsePrivateEvidenceKey enforce strict order/hash/extension rules", () => {
  const parsed = parseAdminOrderEvidenceParams(ORDER_ID, `${SHA256}.webp`);
  assert.deepEqual(parsed, {
    orderId: ORDER_ID,
    filename: `${SHA256}.webp`,
    contentType: "image/webp",
  });

  // Rejects svg, uppercase hash, short hash, traversal, non-UUID orderId
  assert.equal(parseAdminOrderEvidenceParams(ORDER_ID, `${SHA256}.svg`), null);
  assert.equal(parseAdminOrderEvidenceParams(ORDER_ID, `${"A".repeat(64)}.jpg`), null);
  assert.equal(parseAdminOrderEvidenceParams(ORDER_ID, "short.png"), null);
  assert.equal(parseAdminOrderEvidenceParams("../bad", `${SHA256}.jpg`), null);

  const keyOk = parsePrivateEvidenceKey(`evidence/${ORDER_ID}/${SHA256}.png`, ORDER_ID);
  assert.deepEqual(keyOk, {
    key: `evidence/${ORDER_ID}/${SHA256}.png`,
    orderId: ORDER_ID,
    filename: `${SHA256}.png`,
    href: `/api/admin/orders/${ORDER_ID}/evidence/${SHA256}.png`,
  });

  // Cross-order key is rejected when expectedOrderId does not match
  assert.equal(parsePrivateEvidenceKey(`evidence/${OTHER_ORDER_ID}/${SHA256}.png`, ORDER_ID), null);
  // Non-evidence prefix rejected
  assert.equal(parsePrivateEvidenceKey(`kyc/${ORDER_ID}/${SHA256}.png`, ORDER_ID), null);
});

test("UC-A05: isCaseConversationReadable blocks CLOSED and REFUNDED returns", () => {
  assert.equal(isCaseConversationReadable("ESCALATED"), true);
  assert.equal(isCaseConversationReadable("EVIDENCE_REQUESTED"), true);
  assert.equal(isCaseConversationReadable("PENDING"), true);
  assert.equal(isCaseConversationReadable("CLOSED"), false);
  assert.equal(isCaseConversationReadable("RETURN_STATUS_CLOSED"), false);
  assert.equal(isCaseConversationReadable("REFUNDED"), false);
});
