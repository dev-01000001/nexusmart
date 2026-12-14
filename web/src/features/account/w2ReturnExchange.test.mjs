// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/account/w2ReturnExchange.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import * as orderMeta from "./orderMeta.ts";
import * as exchangeB09 from "./orderReturnExchangeB09.ts";
import { buildReturnConfirmationSummary } from "./returnRequestSummary.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

const FORBIDDEN_BUYER_COPY_RE =
  /(?<!\p{L})(?:gian hàng|shop|phí ship|ship|size|biến thể|chúng tôi|bấm|nhấn|khoá|huỷ|xoá|hoá|nhé|nha|ạ|VNĐ|VND|SL|SP|STK|SĐT)(?!\p{L})/iu;

const gwSku = (id, price_vnd, available_stock, extra = {}) => ({
  id,
  sku_code: id.toUpperCase(),
  price_vnd,
  available_stock,
  is_active: true,
  ...extra,
});

const gwProduct = (id, skus, extra = {}) => ({
  id,
  shop_id: "shop-1",
  name: "Áo thun Cotton",
  status: "APPROVED",
  skus,
  ...extra,
});

// ---------------------------------------------------------------------------
// R6-ui-01: Refund leg filtering (order.total scope) and valid refund_amount_vnd === 0
// ---------------------------------------------------------------------------

test("R6-ui-01: aborted address-surcharge refund leg (DONE) does not reduce expected refund below order.total", () => {
  const abortedSurchargeLeg = {
    refund_id: "rf-t27j-abort",
    payment_id: "pay-t27j-abort",
    order_id: "address-surcharge:ch-abort-1",
    order_code: "NM-20261213-T27J99",
    amount_vnd: 12000,
    status: "DONE",
    idempotency_key: "address-surcharge-refund:ch-abort-1",
    is_late_payment: false,
    affects_escrow: true,
  };

  const summary = buildReturnConfirmationSummary({
    order: { total: 338000, paymentMethodRaw: "VIETQR", paymentMethod: "vietqr" },
    reason: "Sản phẩm lỗi hoặc hư hỏng",
    returnType: "REFUND",
    refunds: [abortedSurchargeLeg],
  });

  assert.equal(summary.expectedRefundVnd, 338000);
  assert.equal(summary.refundAmountNote, null);
});

test("R6-ui-01: genuine partial refund and applied surcharge refund still subtract, while aborted/late/non-escrow legs do not", () => {
  const refunds = [
    // Genuine partial refund on primary payment -> belongs to order.total
    {
      refund_id: "rf-partial-1",
      order_id: "ord-1",
      amount_vnd: 100000,
      status: "DONE",
      idempotency_key: "manual-partial-100k",
      is_late_payment: false,
      affects_escrow: true,
    },
    // Pending refund on primary payment -> not settled yet, should not subtract from expected refund
    {
      refund_id: "rf-pending-1",
      order_id: "ord-1",
      amount_vnd: 20000,
      status: "PENDING",
      idempotency_key: "manual-pending-20k",
      is_late_payment: false,
      affects_escrow: true,
    },
    // Aborted address-change surcharge refund -> outside order.total
    {
      refund_id: "rf-abort-1",
      order_id: "address-surcharge:ch-abort",
      amount_vnd: 12000,
      status: "DONE",
      idempotency_key: "address-surcharge-refund:ch-abort",
      is_late_payment: false,
      affects_escrow: true,
    },
    // Late payment refund -> outside order.total
    {
      refund_id: "rf-late-1",
      order_id: "ord-1",
      amount_vnd: 50000,
      status: "DONE",
      idempotency_key: "late-pay:tx-1",
      is_late_payment: true,
      affects_escrow: false,
    },
    // Non-escrow reconciliation overpayment refund -> outside order.total (even without affects_escrow field)
    {
      refund_id: "rf-recon-1",
      order_id: "ord-1",
      amount_vnd: 15000,
      status: "DONE",
      idempotency_key: "recon-overpay:tx-2",
      is_late_payment: false,
    },
    // Explicit affects_escrow=false refund -> outside order.total
    {
      refund_id: "rf-nonescrow-1",
      order_id: "ord-1",
      amount_vnd: 9000,
      status: "DONE",
      idempotency_key: "custom-non-escrow",
      is_late_payment: false,
      affects_escrow: false,
    },
  ];

  const summary = buildReturnConfirmationSummary({
    order: { total: 346000, paymentMethodRaw: "VIETQR" },
    reason: "Giao sai sản phẩm hoặc phân loại",
    returnType: "REFUND",
    refunds,
  });

  assert.equal(summary.expectedRefundVnd, 246000);
  assert.match(summary.refundAmountNote ?? "", /Đã trừ 100\.000₫/);
  assert.match(summary.refundAmountNote ?? "", /346\.000₫/);

  // Settled refund of an APPLIED address surcharge (part of order.total = 346k) IS counted.
  const appliedSurchargeRefund = {
    refund_id: "rf-applied-sur",
    order_id: "address-surcharge:ch-applied",
    amount_vnd: 8000,
    status: "DONE",
    idempotency_key: "order-return-refund:ord-1:pay-p2",
    is_late_payment: false,
    affects_escrow: true,
  };
  const summaryWithApplied = buildReturnConfirmationSummary({
    order: { total: 346000, paymentMethodRaw: "VIETQR" },
    reason: "Giao sai sản phẩm hoặc phân loại",
    returnType: "REFUND",
    refunds: [...refunds, appliedSurchargeRefund],
  });
  assert.equal(summaryWithApplied.expectedRefundVnd, 238000);
});

test("R6-ui-01: resolveBuyerReturnRefundSummary returns 0 when refund_amount_vnd === 0 instead of summing unrelated or existing legs", () => {
  const unrelatedLegs = [
    {
      refund_id: "rf-abort",
      order_id: "address-surcharge:ch-1",
      idempotency_key: "address-surcharge-refund:ch-1",
      amount_vnd: 12000,
      status: "DONE",
      is_late_payment: false,
    },
    {
      refund_id: "rf-late",
      order_id: "ord-1",
      idempotency_key: "late-pay:1",
      amount_vnd: 50000,
      status: "DONE",
      is_late_payment: true,
    },
  ];

  // REFUNDED with buyer fee >= order value -> refund_amount_vnd = 0 must stay 0.
  const refundedZeroWithFee = orderMeta.resolveBuyerReturnRefundSummary(
    {
      status: "REFUNDED",
      return_type: "REFUND",
      refund_amount_vnd: 0,
      return_fee_vnd: 35000,
      return_fee_bearer: "BUYER",
    },
    unrelatedLegs
  );
  assert.equal(refundedZeroWithFee.netRefundAmountVnd, 0);

  // Even without return_fee_vnd, explicit refund_amount_vnd === 0 must not fall back to leg sum.
  const refundedZeroBare = orderMeta.resolveBuyerReturnRefundSummary(
    {
      status: "REFUNDED",
      return_type: "RETURN",
      refund_amount_vnd: 0,
    },
    [
      ...unrelatedLegs,
      {
        refund_id: "rf-prev-partial",
        order_id: "ord-1",
        idempotency_key: "manual-prev",
        amount_vnd: 80000,
        status: "DONE",
        is_late_payment: false,
      },
    ]
  );
  assert.equal(refundedZeroBare.netRefundAmountVnd, 0);

  // REFUNDING with explicit refund_amount_vnd === 0 also stays 0.
  const refundingZero = orderMeta.resolveBuyerReturnRefundSummary(
    {
      status: "REFUNDING",
      return_type: "REFUND",
      refund_amount_vnd: 0,
      return_fee_vnd: 30000,
      return_fee_bearer: "BUYER",
    },
    unrelatedLegs
  );
  assert.equal(refundingZero.netRefundAmountVnd, 0);
});

test("R6-ui-01: resolveBuyerReturnRefundSummary falls back to order-total active legs only when refund_amount_vnd is missing", () => {
  const legs = [
    {
      refund_id: "rf-main",
      order_id: "ord-1",
      idempotency_key: "order-return-refund:ord-1",
      amount_vnd: 338000,
      status: "PENDING",
      is_late_payment: false,
    },
    {
      refund_id: "rf-sur-applied",
      order_id: "address-surcharge:ch-applied",
      idempotency_key: "order-return-refund:ord-1:pay-2",
      amount_vnd: 8000,
      status: "PENDING",
      is_late_payment: false,
    },
    {
      refund_id: "rf-sur-aborted",
      order_id: "address-surcharge:ch-aborted",
      idempotency_key: "address-surcharge-refund:ch-aborted",
      amount_vnd: 12000,
      status: "DONE",
      is_late_payment: false,
    },
    {
      refund_id: "rf-late",
      order_id: "ord-1",
      idempotency_key: "late-pay:1",
      amount_vnd: 50000,
      status: "DONE",
      is_late_payment: true,
    },
    {
      refund_id: "rf-recon",
      order_id: "ord-1",
      idempotency_key: "recon-refund:tx-9",
      amount_vnd: 25000,
      status: "DONE",
      is_late_payment: false,
    },
    {
      refund_id: "rf-rej",
      order_id: "ord-1",
      idempotency_key: "manual-rej",
      amount_vnd: 40000,
      status: "REJECTED",
      is_late_payment: false,
    },
  ];

  // Missing field (undefined / null) -> sums primary (338k) + applied surcharge (8k) = 346k.
  const missingUndefined = orderMeta.resolveBuyerReturnRefundSummary(
    { status: "REFUNDING", return_type: "REFUND" },
    legs
  );
  assert.equal(missingUndefined.netRefundAmountVnd, 346000);

  const missingNull = orderMeta.resolveBuyerReturnRefundSummary(
    { status: "REFUNDED", return_type: "REFUND", refund_amount_vnd: null },
    legs
  );
  assert.equal(missingNull.netRefundAmountVnd, 346000);

  // Missing field with ONLY non-order-total legs -> null (or 0 when buyer pays return fee).
  const onlyUnrelated = orderMeta.resolveBuyerReturnRefundSummary(
    { status: "REFUNDED", return_type: "REFUND", refund_amount_vnd: null },
    legs.slice(2)
  );
  assert.equal(onlyUnrelated.netRefundAmountVnd, null);
});

test("R6-ui-01: shared order-total refund helper is exported from orderMeta and reused by returnRequestSummary", () => {
  assert.equal(typeof orderMeta.isOrderTotalRefundLeg, "function");
  assert.equal(typeof orderMeta.sumOrderTotalRefundsVnd, "function");

  assert.equal(
    orderMeta.isOrderTotalRefundLeg({
      idempotency_key: "address-surcharge-refund:ch-1",
      is_late_payment: false,
      affects_escrow: true,
    }),
    false
  );
  assert.equal(
    orderMeta.isOrderTotalRefundLeg({
      idempotency_key: "order-cancel-refund:ord-1:pay-2",
      is_late_payment: false,
      affects_escrow: true,
    }),
    true
  );
  assert.equal(
    orderMeta.isOrderTotalRefundLeg({
      idempotency_key: "manual-1",
      is_late_payment: true,
    }),
    false
  );
  assert.equal(
    orderMeta.isOrderTotalRefundLeg({
      idempotency_key: "manual-1",
      affects_escrow: false,
    }),
    false
  );

  const summarySrc = readFileSync(resolve(__dirname, "returnRequestSummary.ts"), "utf8");
  assert.ok(summarySrc.includes("sumOrderTotalRefundsVnd"));
});

// ---------------------------------------------------------------------------
// R6-ui-06: Exchange SKU validation (price ceiling, stock >= qty, no invalid auto-select, price shown)
// ---------------------------------------------------------------------------

test("R6-ui-06: higher-priced SKU and under-stocked SKU cannot be selected and are never auto-selected", () => {
  const options = exchangeB09.buildExchangeSkuOptionsForOrder(
    {
      shopId: "shop-1",
      items: [{ productId: "prod-1", skuCode: "SKU-M", unitPrice: 200000, quantity: 3 }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-m", 200000, 10, { attributes: { color: "Đen", size: "M" } }),
        gwSku("sku-l", 200000, 1, { attributes: { color: "Đen", size: "L" } }),
        gwSku("sku-xl", 250000, 10, { attributes: { color: "Đen", size: "XL" } }),
        gwSku("sku-s", 200000, 0, { attributes: { color: "Đen", size: "S" } }),
      ]),
    ]
  );

  assert.equal(typeof exchangeB09.getDefaultExchangeSkuId, "function");
  assert.equal(typeof exchangeB09.getSelectableExchangeSkuOptions, "function");
  assert.equal(typeof exchangeB09.findSelectableExchangeSkuOption, "function");

  const selectable = exchangeB09.getSelectableExchangeSkuOptions(options);
  assert.deepEqual(
    selectable.map((o) => o.skuId),
    ["sku-m"]
  );

  // Current SKU remains in list and is selectable when eligible (e.g. defective item replacement).
  const skuM = options.find((o) => o.skuId === "sku-m");
  assert.ok(skuM);
  assert.equal(skuM.isCurrentSku, true);
  assert.equal(skuM.disabled, false);

  // Higher-priced SKU is not selectable.
  const skuXl = options.find((o) => o.skuId === "sku-xl");
  assert.ok(skuXl, "disabled SKU kept with reason for buyer visibility");
  assert.equal(skuXl.disabled, true);
  assert.equal(skuXl.ineligibleReason, "PRICE_HIGHER");
  assert.ok(skuXl.disabledReason);
  assert.equal(exchangeB09.findSelectableExchangeSkuOption(options, "sku-xl"), null);

  // Under-stocked SKU (1 < 3) is not selectable.
  const skuL = options.find((o) => o.skuId === "sku-l");
  assert.ok(skuL);
  assert.equal(skuL.disabled, true);
  assert.equal(skuL.ineligibleReason, "INSUFFICIENT_STOCK");
  assert.ok(skuL.disabledReason?.includes("1/3"));
  assert.equal(exchangeB09.findSelectableExchangeSkuOption(options, "sku-l"), null);

  // Completely out-of-stock SKU (stock === 0) stays excluded.
  assert.equal(
    options.find((o) => o.skuId === "sku-s"),
    undefined
  );

  // Default selection picks eligible current SKU, never sku-xl or sku-l.
  assert.equal(exchangeB09.getDefaultExchangeSkuId(options), "sku-m");
  assert.equal(options[0].skuId, "sku-m");
});

test("R6-ui-06: same-price in-stock alternate SKU is selectable and preferred over current SKU", () => {
  const options = exchangeB09.buildExchangeSkuOptionsForOrder(
    {
      shopId: "shop-1",
      items: [{ productId: "prod-1", skuCode: "SKU-M", unitPrice: 200000, quantity: 2 }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-m", 200000, 5, { attributes: { color: "Đen", size: "M" } }),
        gwSku("sku-l", 200000, 2, { attributes: { color: "Đen", size: "L" } }),
        gwSku("sku-s", 180000, 4, { attributes: { color: "Đen", size: "S" } }),
        gwSku("sku-xl", 220000, 8, { attributes: { color: "Đen", size: "XL" } }),
      ]),
    ]
  );

  const selectable = exchangeB09.getSelectableExchangeSkuOptions(options);
  assert.deepEqual(
    selectable.map((o) => o.skuId),
    ["sku-l", "sku-s", "sku-m"]
  );
  assert.equal(exchangeB09.getDefaultExchangeSkuId(options), "sku-l");
  assert.equal(options.at(-1)?.skuId, "sku-xl");
  assert.equal(options.at(-1)?.disabled, true);
});

test("R6-ui-06: price ceiling follows backend weighted average of max(paid, origSkuPrice) across lines of same product", () => {
  // 1) Flash Sale purchase: paid 150k, original SKU catalog price is 200k -> cap = 200k.
  const flashSaleOptions = exchangeB09.buildExchangeSkuOptionsForOrder(
    {
      shopId: "shop-1",
      items: [{ productId: "prod-1", skuCode: "SKU-M", unitPrice: 150000, quantity: 1 }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-m", 200000, 0, { attributes: { size: "M" } }),
        gwSku("sku-l", 200000, 4, { attributes: { size: "L" } }),
        gwSku("sku-xl", 210000, 4, { attributes: { size: "XL" } }),
      ]),
    ]
  );
  assert.deepEqual(
    exchangeB09.getSelectableExchangeSkuOptions(flashSaleOptions).map((o) => o.skuId),
    ["sku-l"]
  );
  assert.equal(flashSaleOptions.find((o) => o.skuId === "sku-xl")?.disabled, true);

  // 2) Price dropped after purchase: paid 250k, original SKU catalog price is 200k -> cap = 250k.
  const priceDropOptions = exchangeB09.buildExchangeSkuOptionsForOrder(
    {
      shopId: "shop-1",
      items: [{ productId: "prod-1", skuCode: "SKU-M", unitPrice: 250000, quantity: 1 }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-m", 200000, 3, { attributes: { size: "M" } }),
        gwSku("sku-l", 240000, 2, { attributes: { size: "L" } }),
        gwSku("sku-xl", 260000, 2, { attributes: { size: "XL" } }),
      ]),
    ]
  );
  assert.deepEqual(
    exchangeB09.getSelectableExchangeSkuOptions(priceDropOptions).map((o) => o.skuId),
    ["sku-l", "sku-m"]
  );
  assert.equal(priceDropOptions.find((o) => o.skuId === "sku-xl")?.disabled, true);

  // 3) Multiple lines of same product: 1 x 200k + 2 x 250k = 700k / 3 = 233333 VND cap, qty = 3.
  const multiLineOptions = exchangeB09.buildExchangeSkuOptionsForOrder(
    {
      shopId: "shop-1",
      items: [
        { productId: "prod-1", skuCode: "SKU-S", unitPrice: 200000, quantity: 1 },
        { productId: "prod-1", skuCode: "SKU-M", unitPrice: 250000, quantity: 2 },
      ],
      itemSkuIds: { "SKU-S": "sku-s", "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-s", 200000, 2, { attributes: { size: "S" } }), // stock 2 < 3 -> INSUFFICIENT_STOCK
        gwSku("sku-m", 250000, 5, { attributes: { size: "M" } }), // 250000 > 233333 -> PRICE_HIGHER
        gwSku("sku-cap-ok", 233333, 3, { attributes: { size: "L" } }), // exact cap & stock -> OK
        gwSku("sku-cap-over", 233334, 5, { attributes: { size: "XL" } }), // 1 VND over cap -> PRICE_HIGHER
      ]),
    ]
  );
  assert.deepEqual(
    exchangeB09.getSelectableExchangeSkuOptions(multiLineOptions).map((o) => o.skuId),
    ["sku-cap-ok"]
  );
  assert.equal(
    multiLineOptions.find((o) => o.skuId === "sku-s")?.ineligibleReason,
    "INSUFFICIENT_STOCK"
  );
  assert.equal(multiLineOptions.find((o) => o.skuId === "sku-m")?.ineligibleReason, "PRICE_HIGHER");
  assert.equal(
    multiLineOptions.find((o) => o.skuId === "sku-cap-over")?.ineligibleReason,
    "PRICE_HIGHER"
  );
});

test("R6-ui-06: when no valid SKU remains, selectable list is empty and default SKU ID is blank", () => {
  const options = exchangeB09.buildExchangeSkuOptionsForOrder(
    {
      shopId: "shop-1",
      items: [{ productId: "prod-1", skuCode: "SKU-M", unitPrice: 200000, quantity: 3 }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-m", 200000, 1, { attributes: { size: "M" } }),
        gwSku("sku-xl", 250000, 9, { attributes: { size: "XL" } }),
      ]),
    ]
  );

  assert.equal(exchangeB09.getSelectableExchangeSkuOptions(options).length, 0);
  assert.equal(exchangeB09.getDefaultExchangeSkuId(options), "");
});

test("R6-ui-06: option display text shows VND price and glossary-compliant reason", () => {
  assert.equal(typeof exchangeB09.formatExchangeSkuOptionText, "function");

  const options = exchangeB09.buildExchangeSkuOptionsForOrder(
    {
      shopId: "shop-1",
      items: [{ productId: "prod-1", skuCode: "SKU-M", unitPrice: 200000, quantity: 3 }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-m", 200000, 5, { attributes: { color: "Đen", size: "M" } }),
        gwSku("sku-l", 200000, 1, { attributes: { color: "Đen", size: "L" } }),
        gwSku("sku-xl", 250000, 8, { attributes: { color: "Đen", size: "XL" } }),
      ]),
    ]
  );

  for (const opt of options) {
    const text = exchangeB09.formatExchangeSkuOptionText(opt);
    assert.match(text, /\d{1,3}(?:\.\d{3})*₫/, `option text must show VND price: ${text}`);
    assert.equal(
      FORBIDDEN_BUYER_COPY_RE.test(text),
      false,
      `option text must obey buyer glossary: ${text}`
    );
  }

  const okText = exchangeB09.formatExchangeSkuOptionText(options.find((o) => o.skuId === "sku-m"));
  assert.match(okText, /200\.000₫/);
  assert.match(okText, /Còn 5/);

  const overPriceText = exchangeB09.formatExchangeSkuOptionText(
    options.find((o) => o.skuId === "sku-xl")
  );
  assert.match(overPriceText, /250\.000₫/);
  assert.match(overPriceText, /Giá cao hơn/);

  const lowStockText = exchangeB09.formatExchangeSkuOptionText(
    options.find((o) => o.skuId === "sku-l")
  );
  assert.match(lowStockText, /200\.000₫/);
  assert.match(lowStockText, /1\/3/);
});

test("R6-ui-06: OrderDetailClientView wires safe default selection, disabled items, price label, and empty fallback", () => {
  const src = readFileSync(resolve(__dirname, "OrderDetailClientView.tsx"), "utf8");

  assert.equal(src.includes("useState<string>(exchangeOptions[0]?.skuId"), false);
  assert.equal(src.includes("setExchangeSkuId(exchangeOptions[0]?.skuId"), false);
  assert.equal(src.includes("setExchangeSkuId(exchangeOptions[0].skuId)"), false);
  assert.ok(src.includes("getDefaultExchangeSkuId"));
  assert.ok(src.includes("getSelectableExchangeSkuOptions"));
  assert.ok(src.includes("findSelectableExchangeSkuOption"));
  assert.ok(src.includes("formatExchangeSkuOptionText"));
  assert.ok(src.includes("disabled={opt.disabled}"));
});
