// Unit tests for UC-B09 seller return exchange & private evidence helpers.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerReturnExchangeHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSellerExchangeSkuOptions,
  countSellerReturnsByFilter,
  formatSellerExchangeSkuDisplay,
  formatSellerReplacementOrderLabel,
  getSellerReturnAmountDisplay,
  getSellerReturnCopy,
  getSellerReturnRespondToast,
  getSellerReturnTypeLabelVi,
  isSellerExchangeReturn,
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

const SKU_SIZE_S = "aaaa1111-2222-4333-8444-555555555501";
const SKU_SIZE_M = "bbbb2222-3333-4444-8555-666666666602";
const SKU_CODE_ONLY = "cccc3333-4444-4555-8666-777777777703";
const SKU_UNKNOWN = "dddd4444-5555-4666-8777-888888888804";

test("UC-B09: getSellerReturnAmountDisplay hides refund amount for EXCHANGE and preserves REFUND", () => {
  const exchange = getSellerReturnAmountDisplay({
    return_type: "EXCHANGE",
    status: "PENDING",
    refund_amount_vnd: 213000,
  });
  assert.equal(exchange.isExchange, true);
  assert.equal(exchange.refundAmountVnd, null);
  assert.equal(exchange.tableLabel, "Đổi hàng");
  assert.equal(exchange.mobileLabel, "Đổi hàng, không hoàn tiền");
  assert.equal(exchange.detailTerm, "Hình thức");
  assert.equal(exchange.detailValue, "Đổi sang phân loại khác, không hoàn tiền");

  const exchangedStatus = getSellerReturnAmountDisplay({
    return_type: "",
    status: "EXCHANGED",
    refund_amount_vnd: 213000,
  });
  assert.equal(exchangedStatus.isExchange, true);
  assert.equal(exchangedStatus.refundAmountVnd, null);
  assert.equal(isSellerExchangeReturn({ return_type: "RETURN_TYPE_EXCHANGE" }), true);

  const refund = getSellerReturnAmountDisplay({
    return_type: "REFUND",
    status: "PENDING",
    refund_amount_vnd: 213000,
  });
  assert.equal(refund.isExchange, false);
  assert.equal(refund.refundAmountVnd, 213000);
  assert.equal(refund.tableLabel, null);
  assert.equal(refund.detailTerm, "Hoàn dự kiến");
  assert.equal(refund.detailValue, null);
});

test("T27j F3: getSellerReturnAmountDisplay deducts buyer return fee pre-REFUNDING and avoids double-deduction in REFUNDING/REFUNDED", () => {
  // RECEIVED with BUYER fee 26,000 on gross 346,000 -> matches buyer UI at 320,000.
  const receivedBuyerFee = getSellerReturnAmountDisplay({
    return_type: "REFUND",
    status: "RECEIVED",
    refund_amount_vnd: 346000,
    return_fee_vnd: 26000,
    return_fee_bearer: "BUYER",
  });
  assert.equal(receivedBuyerFee.isExchange, false);
  assert.equal(receivedBuyerFee.refundAmountVnd, 320000);

  // REFUNDING already has backend-net-adjusted 320,000 -> must NOT deduct 26,000 twice.
  const refundingBuyerFee = getSellerReturnAmountDisplay({
    return_type: "REFUND",
    status: "REFUNDING",
    refund_amount_vnd: 320000,
    return_fee_vnd: 26000,
    return_fee_bearer: "BUYER",
  });
  assert.equal(refundingBuyerFee.isExchange, false);
  assert.equal(refundingBuyerFee.refundAmountVnd, 320000);

  // RECEIVED with SELLER fee 26,000 -> buyer gets full 346,000.
  const receivedSellerFee = getSellerReturnAmountDisplay({
    return_type: "REFUND",
    status: "RECEIVED",
    refund_amount_vnd: 346000,
    return_fee_vnd: 26000,
    return_fee_bearer: "SELLER",
  });
  assert.equal(receivedSellerFee.isExchange, false);
  assert.equal(receivedSellerFee.refundAmountVnd, 346000);
});

test("UC-B09: seller exchange copy and toasts use 'đổi hàng' for EXCHANGE and keep REFUND unchanged", () => {
  const exCopy = getSellerReturnCopy({ return_type: "EXCHANGE", status: "PENDING" });
  assert.equal(exCopy.isExchange, true);
  assert.equal(exCopy.sheetTitlePrefix, "Yêu cầu đổi hàng");
  assert.equal(exCopy.respondHeading, "Phản hồi yêu cầu đổi hàng");
  assert.ok(exCopy.notePlaceholder.includes("đổi hàng"));

  const rfCopy = getSellerReturnCopy({ return_type: "REFUND", status: "PENDING" });
  assert.equal(rfCopy.isExchange, false);
  assert.equal(rfCopy.sheetTitlePrefix, "Yêu cầu trả hàng/hoàn tiền");
  assert.equal(rfCopy.respondHeading, "Phản hồi yêu cầu");

  assert.equal(
    getSellerReturnRespondToast("EXCHANGE", "EXCHANGE"),
    "Đã chấp nhận đổi hàng và tạo đơn thay thế 0₫."
  );
  assert.equal(getSellerReturnRespondToast("REJECT", "EXCHANGE"), "Đã từ chối yêu cầu đổi hàng.");
  assert.equal(
    getSellerReturnRespondToast("REJECT", "REFUND"),
    "Đã từ chối yêu cầu trả hàng/hoàn tiền."
  );
  assert.equal(
    getSellerReturnRespondToast("ACCEPT_RETURN", "REFUND"),
    "Đã chấp nhận trả hàng và tạo vận đơn chiều trả."
  );
  assert.equal(
    getSellerReturnRespondToast("ACCEPT_REFUND", "REFUND"),
    "Đã chấp nhận hoàn tiền ngay không cần trả hàng."
  );
});

test("UC-B09: seller exchange SKU label resolves variant names, sku_code, or 8-char code without raw UUID", () => {
  const options = buildSellerExchangeSkuOptions({
    products: [
      {
        id: "prod-1",
        name: "Áo thun cotton",
        skus: [
          {
            id: SKU_SIZE_S,
            sku_code: "AT-S",
            name: "Size S",
            attributes: { size: "S" },
            available_stock: 5,
            is_active: true,
          },
          {
            id: SKU_SIZE_M,
            sku_code: "AT-M",
            name: "Size M",
            attributes: { size: "M" },
            available_stock: 8,
            is_active: true,
          },
          {
            id: SKU_CODE_ONLY,
            sku_code: "AT-XL-01",
            name: "",
            attributes: {},
            available_stock: 2,
            is_active: true,
          },
        ],
      },
    ],
    orderItems: [
      {
        sku_id: SKU_SIZE_S,
        product_id: "prod-1",
        product_name: "Áo thun cotton",
        sku_name: "Size S",
      },
    ],
  });

  const resolvedM = formatSellerExchangeSkuDisplay(SKU_SIZE_M, options);
  assert.ok(resolvedM);
  assert.equal(resolvedM.isFallback, false);
  assert.equal(resolvedM.label, "Áo thun cotton (Kích cỡ: M)");
  assert.equal(resolvedM.shortLabel, "Kích cỡ: M");
  assert.equal(resolvedM.skuCode, "AT-M");
  assert.equal(resolvedM.placeholder.includes(SKU_SIZE_M), false);
  assert.ok(resolvedM.placeholder.includes("Kích cỡ: M"));

  const resolvedCode = formatSellerExchangeSkuDisplay(SKU_CODE_ONLY, options);
  assert.ok(resolvedCode);
  assert.equal(resolvedCode.isFallback, false);
  assert.equal(resolvedCode.label, "Áo thun cotton (AT-XL-01)");
  assert.equal(resolvedCode.placeholder.includes(SKU_CODE_ONLY), false);

  const fallback = formatSellerExchangeSkuDisplay(SKU_UNKNOWN, options);
  assert.ok(fallback);
  assert.equal(fallback.isFallback, true);
  assert.equal(fallback.label, "Mã phân loại dddd4444");
  assert.equal(fallback.label.includes(SKU_UNKNOWN), false);
  assert.equal(fallback.placeholder.includes(SKU_UNKNOWN), false);
  assert.ok(fallback.placeholder.includes("Mã phân loại dddd4444"));

  assert.equal(formatSellerExchangeSkuDisplay("", options), null);
  assert.equal(formatSellerReplacementOrderLabel(ORDER_ID, "NM-2026-0099"), "Đơn NM-2026-0099");
  assert.equal(formatSellerReplacementOrderLabel(ORDER_ID, ""), "Mã đơn 11111111");
});
