// Unit tests for UC-B09 seller return exchange & private evidence helpers.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerReturnExchangeHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countSellerReturnsByFilter,
  getSellerReturnTypeLabelVi,
  matchesSellerReturnFilter,
  normalizeSellerReturnType,
  parseSellerOrderEvidenceParams,
  parseSellerPrivateEvidenceKey,
  validateSellerReturnRespondInput,
} from "./sellerReturnExchangeHelpers.ts";

const ORDER_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_ORDER_ID = "99999999-2222-4333-8444-555555555555";
const VALID_HASH = "a".repeat(64);

test("UC-B09: DONE tab filter and counts include EXCHANGED status", () => {
  assert.equal(matchesSellerReturnFilter("EXCHANGED", "DONE"), true);
  assert.equal(matchesSellerReturnFilter("RETURN_STATUS_EXCHANGED", "DONE"), true);
  assert.equal(matchesSellerReturnFilter("EXCHANGED", "PENDING"), false);
  assert.equal(matchesSellerReturnFilter("REFUNDED", "DONE"), true);
  assert.equal(matchesSellerReturnFilter("CLOSED", "DONE"), true);

  const counts = countSellerReturnsByFilter([
    { status: "PENDING" },
    { status: "EXCHANGED" },
    { status: "REFUNDED" },
    { status: "IN_TRANSIT" },
    { status: "RECEIVED" },
    { status: "ESCALATED" },
  ]);
  assert.deepEqual(counts, {
    all: 6,
    PENDING: 1,
    RETURNING: 1,
    RECEIVED: 1,
    ESCALATED: 1,
    DONE: 2,
  });
});

test("UC-B09: return type normalizer & Vietnamese labels", () => {
  assert.equal(normalizeSellerReturnType("EXCHANGE"), "EXCHANGE");
  assert.equal(normalizeSellerReturnType("RETURN_TYPE_EXCHANGE"), "EXCHANGE");
  assert.equal(normalizeSellerReturnType("REFUND"), "REFUND");
  assert.equal(normalizeSellerReturnType(undefined), "REFUND");
  assert.equal(getSellerReturnTypeLabelVi("EXCHANGE"), "Đổi hàng");
  assert.equal(getSellerReturnTypeLabelVi("REFUND"), "Trả hàng/Hoàn tiền");
});

test("UC-B09: parseSellerOrderEvidenceParams and parseSellerPrivateEvidenceKey enforce strict gateway format", () => {
  const ok = parseSellerOrderEvidenceParams(ORDER_ID, `${VALID_HASH}.webp`);
  assert.deepEqual(ok, {
    orderId: ORDER_ID,
    filename: `${VALID_HASH}.webp`,
    contentType: "image/webp",
  });
  assert.equal(parseSellerOrderEvidenceParams("not-a-uuid", `${VALID_HASH}.jpg`), null);
  assert.equal(parseSellerOrderEvidenceParams(ORDER_ID, `${"A".repeat(64)}.jpg`), null);
  assert.equal(parseSellerOrderEvidenceParams(ORDER_ID, `${VALID_HASH}.svg`), null);
  assert.equal(parseSellerOrderEvidenceParams(ORDER_ID, "../etc/passwd"), null);

  const keyOk = parseSellerPrivateEvidenceKey(`evidence/${ORDER_ID}/${VALID_HASH}.png`, ORDER_ID);
  assert.deepEqual(keyOk, {
    key: `evidence/${ORDER_ID}/${VALID_HASH}.png`,
    orderId: ORDER_ID,
    filename: `${VALID_HASH}.png`,
    href: `/api/seller/orders/${ORDER_ID}/evidence/${VALID_HASH}.png`,
  });
  assert.equal(
    parseSellerPrivateEvidenceKey(`evidence/${OTHER_ORDER_ID}/${VALID_HASH}.png`, ORDER_ID),
    null
  );
  assert.equal(parseSellerPrivateEvidenceKey(`media/${ORDER_ID}/${VALID_HASH}.png`), null);
});

test("UC-B09: validateSellerReturnRespondInput accepts EXCHANGE with exchange_sku_id and evidence_keys", () => {
  const validKey = `evidence/${ORDER_ID}/${VALID_HASH}.jpg`;
  const ok = validateSellerReturnRespondInput({
    decision: "exchange",
    note: "Đổi sang size M",
    exchange_sku_id: "sku-size-m",
    evidence_urls: ["https://cdn.example.com/photo.jpg"],
    evidence_keys: [validKey, validKey],
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.decision, "EXCHANGE");
    assert.equal(ok.value.exchange_sku_id, "sku-size-m");
    assert.deepEqual(ok.value.evidence_keys, [validKey]);
    assert.deepEqual(ok.value.evidence_urls, ["https://cdn.example.com/photo.jpg"]);
  }

  const badSku = validateSellerReturnRespondInput({
    decision: "EXCHANGE",
    exchange_sku_id: "../bad/sku",
  });
  assert.equal(badSku.ok, false);
  if (!badSku.ok) assert.equal(badSku.code, "INVALID_EXCHANGE_SKU_ID");

  const badKey = validateSellerReturnRespondInput({
    decision: "ACCEPT_RETURN",
    evidence_keys: ["evidence/bad-id/not-hex.jpg"],
  });
  assert.equal(badKey.ok, false);
  if (!badKey.ok) assert.equal(badKey.code, "INVALID_EVIDENCE_KEYS");

  const shortReject = validateSellerReturnRespondInput({
    decision: "REJECT",
    note: "abc",
  });
  assert.equal(shortReject.ok, false);
  if (!shortReject.ok) assert.equal(shortReject.code, "INVALID_RETURN_NOTE");
});
