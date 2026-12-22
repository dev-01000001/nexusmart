import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";
import {
  BUYER_RETURN_REASONS,
  INITIAL_BUYER_RETURN_REASON,
  SELECT_RETURN_REASON_HINT,
  buildEvidenceDownloadPath,
  buildExchangeSkuOptionsForOrder,
  canAdvanceReturnWizardStep,
  getBuyerReturnCopy,
  getBuyerReturnStatusDescription,
  isBuyerReturnReasonSelected,
  validateEvidenceKeys,
  validateReturnTypeAndExchange,
} from "./orderReturnExchangeB09.ts";
import { getReturnLifecycleProgress, getReturnStatusInfo } from "./orderMeta.ts";

const SHA = "b".repeat(64);
setupRouteTestLoader();

const gwSku = (id, available_stock, extra = {}) => ({
  id,
  sku_code: id.toUpperCase(),
  price_vnd: 250000,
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

test("B09 pure exchange SKU options, evidence key validation, and EXCHANGED lifecycle", () => {
  const options = buildExchangeSkuOptionsForOrder(
    {
      items: [{ productId: "prod-1" }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      gwProduct("prod-1", [
        gwSku("sku-m", 3, { attributes: { color: "Đen", size: "M" } }),
        gwSku("sku-l", 5, { attributes: { color: "Đen", size: "L" } }),
        gwSku("sku-xl", 0, { attributes: { color: "Đen", size: "XL" } }),
      ]),
    ]
  );

  // Alternate in-stock SKU comes first, out-of-stock excluded
  assert.equal(options.length, 2);
  assert.equal(options[0].skuId, "sku-l");
  assert.equal(options[0].isCurrentSku, false);
  assert.equal(options[1].skuId, "sku-m");
  assert.equal(options[1].isCurrentSku, true);

  // Return type validation
  assert.deepEqual(validateReturnTypeAndExchange("EXCHANGE", ""), {
    ok: false,
    code: "MISSING_EXCHANGE_SKU",
    error: "Vui lòng chọn phân loại sản phẩm thay thế để đổi hàng.",
  });
  assert.deepEqual(validateReturnTypeAndExchange("EXCHANGE", "sku-l"), {
    ok: true,
    returnType: "EXCHANGE",
    exchangeSkuId: "sku-l",
  });

  // Evidence key validation rejects keys for another order
  assert.equal(validateEvidenceKeys([`evidence/other-order/${SHA}.png`], "ord-1").ok, false);
  assert.deepEqual(validateEvidenceKeys([`evidence/ord-1/${SHA}.png`], "ord-1"), {
    ok: true,
    keys: [`evidence/ord-1/${SHA}.png`],
  });
  assert.equal(
    buildEvidenceDownloadPath("ord-1", `evidence/ord-1/${SHA}.png`),
    `/api/orders/ord-1/evidence/${SHA}.png`
  );

  // EXCHANGED status & milestone progress
  assert.equal(getReturnStatusInfo("EXCHANGED").label, "Đã duyệt đổi hàng");
  const progress = getReturnLifecycleProgress("EXCHANGED", { returnType: "EXCHANGE" });
  assert.equal(progress.percent, 100);
  assert.equal(progress.milestones.at(-1)?.key, "EXCHANGED");
});

test("Bug C (B09): buyer exchange copy uses 'đổi hàng' while refund keeps 'trả hàng/hoàn tiền' and includes size reason", () => {
  const exchangeCopy = getBuyerReturnCopy("EXCHANGE");
  assert.equal(exchangeCopy.cardTitle, "Yêu cầu đổi hàng");
  assert.equal(exchangeCopy.cardAriaLabel, "Yêu cầu đổi hàng");
  assert.equal(exchangeCopy.progressAriaLabel, "Tiến độ xử lý đổi hàng");
  assert.equal(exchangeCopy.sheetTitle, "Yêu cầu đổi hàng");
  assert.equal(exchangeCopy.submitButtonLabel, "Gửi yêu cầu đổi hàng");
  assert.equal(
    exchangeCopy.submitSuccessToast("Gốm Việt"),
    "Đã gửi yêu cầu đổi hàng tới Gốm Việt."
  );
  assert.equal(
    exchangeCopy.submitErrorFallback,
    "Không thể gửi yêu cầu đổi hàng lúc này. Vui lòng thử lại sau."
  );
  assert.equal(exchangeCopy.escalateSuccessToast, "Đã gửi khiếu nại đổi hàng.");
  assert.equal(exchangeCopy.escalateReasonAriaLabel, "Lý do khiếu nại đổi hàng");

  // Proto-prefixed return type also resolves to EXCHANGE copy.
  assert.equal(getBuyerReturnCopy("RETURN_TYPE_EXCHANGE").cardTitle, "Yêu cầu đổi hàng");

  // Refund copy remains unchanged.
  const refundCopy = getBuyerReturnCopy("REFUND");
  assert.equal(refundCopy.cardTitle, "Yêu cầu trả hàng/hoàn tiền");
  assert.equal(refundCopy.sheetTitle, "Yêu cầu trả hàng/hoàn tiền");
  assert.equal(refundCopy.submitButtonLabel, "Gửi yêu cầu trả hàng/hoàn tiền");
  assert.equal(
    refundCopy.submitSuccessToast("Gốm Việt"),
    "Đã gửi yêu cầu trả hàng/hoàn tiền tới Gốm Việt."
  );
  assert.equal(refundCopy.escalateSuccessToast, "Đã gửi khiếu nại trả hàng/hoàn tiền.");

  // Status descriptions adapt to exchange wording without mentioning "hoàn tiền".
  for (const status of ["PENDING", "AWAITING_SHIPMENT", "RECEIVED", "CLOSED"]) {
    const desc = getBuyerReturnStatusDescription({
      status,
      returnType: "EXCHANGE",
      defaultDescription: getReturnStatusInfo(status).description,
    });
    assert.ok(desc.includes("đổi hàng"), `status=${status} exchange copy must mention 'đổi hàng'`);
    assert.ok(
      !desc.includes("hoàn tiền"),
      `status=${status} exchange copy must not mention 'hoàn tiền', got: ${desc}`
    );
  }

  // Refund status descriptions remain intact.
  const refundPendingBank = getBuyerReturnStatusDescription({
    status: "REFUNDING",
    returnType: "REFUND",
    hasPendingBankRefund: true,
    defaultDescription: getReturnStatusInfo("REFUNDING").description,
  });
  assert.ok(refundPendingBank.includes("trả hàng/hoàn tiền"));
  assert.ok(refundPendingBank.includes("tài khoản ngân hàng"));

  // BUYER_RETURN_REASONS includes "Không vừa kích cỡ" strictly before "Lý do khác".
  const sizeIdx = BUYER_RETURN_REASONS.indexOf("Không vừa kích cỡ");
  const otherIdx = BUYER_RETURN_REASONS.indexOf("Lý do khác");
  assert.ok(sizeIdx >= 0, "BUYER_RETURN_REASONS must include 'Không vừa kích cỡ'");
  assert.ok(otherIdx > sizeIdx, "'Không vừa kích cỡ' must appear before 'Lý do khác'");
});

test("L5: buyer return reason starts empty and gates step 1 advancement", () => {
  assert.equal(INITIAL_BUYER_RETURN_REASON, "");
  assert.equal(SELECT_RETURN_REASON_HINT, "Chọn lý do trả hàng");
  assert.equal(isBuyerReturnReasonSelected(INITIAL_BUYER_RETURN_REASON), false);
  assert.equal(isBuyerReturnReasonSelected(BUYER_RETURN_REASONS[0]), true);
  assert.equal(canAdvanceReturnWizardStep({ step: 1, reason: INITIAL_BUYER_RETURN_REASON }), false);
  assert.equal(canAdvanceReturnWizardStep({ step: 1, reason: BUYER_RETURN_REASONS[0] }), true);
});

test("H-doi-hang: gateway product outside bundle builds in-stock options and filters inactive/zero/non-sellable", () => {
  const options = buildExchangeSkuOptionsForOrder(
    {
      items: [
        { productId: "prod-18900" },
        { productId: "prod-oos" },
        { productId: "prod-hidden" },
        { productId: "prod-rejected" },
        { productId: "prod-pending" },
      ],
      itemSkuIds: { "SKU-A": "sku-a" },
    },
    [
      gwProduct(
        "prod-18900",
        [
          gwSku("sku-a", 0, { attributes: { color: "Đen", size: "M" }, price_vnd: 390000 }),
          gwSku("sku-b", 12, { attributes: { color: "Xanh navy", size: "L" }, price_vnd: 390000 }),
          gwSku("sku-c", 4, { name: "Hộp 2 chiếc", attributes: {}, price_vnd: 410000 }),
          gwSku("sku-d", 2, { name: "Default", attributes: {}, price_vnd: 420000 }),
          gwSku("sku-off", 9, { is_active: false }),
        ],
        { name: "Áo khoác gió", shop_id: "shop-kho-dai-ly" }
      ),
      gwProduct("prod-oos", [gwSku("sku-oos", 2, { name: "Nắp đen", price_vnd: 45000 })], {
        name: "Nắp thay thế",
        status: "OUT_OF_STOCK",
      }),
      gwProduct("prod-hidden", [gwSku("sku-hid", 5)], { status: "HIDDEN" }),
      gwProduct("prod-rejected", [gwSku("sku-rej", 5)], { status: "REJECTED" }),
      gwProduct("prod-pending", [gwSku("sku-pen", 5)], { status: "PENDING" }),
    ]
  );

  assert.deepEqual(
    options.map((o) => ({
      skuId: o.skuId,
      label: o.label,
      stock: o.stock,
      priceVnd: o.priceVnd,
      disabled: o.disabled,
      ineligibleReason: o.ineligibleReason,
    })),
    [
      {
        skuId: "sku-b",
        label: "Áo khoác gió · Màu sắc: Xanh navy · Kích cỡ: L",
        stock: 12,
        priceVnd: 390000,
        disabled: false,
        ineligibleReason: null,
      },
      {
        skuId: "sku-oos",
        label: "Nắp thay thế · Nắp đen",
        stock: 2,
        priceVnd: 45000,
        disabled: false,
        ineligibleReason: null,
      },
      {
        skuId: "sku-c",
        label: "Áo khoác gió · Hộp 2 chiếc",
        stock: 4,
        priceVnd: 410000,
        disabled: true,
        ineligibleReason: "PRICE_HIGHER",
      },
      {
        skuId: "sku-d",
        label: "Áo khoác gió · SKU-D",
        stock: 2,
        priceVnd: 420000,
        disabled: true,
        ineligibleReason: "PRICE_HIGHER",
      },
    ]
  );
});

test("H-doi-hang: current SKU sorts last with '(Phân loại đang mua)' on single and multi-product orders", () => {
  const single = buildExchangeSkuOptionsForOrder(
    { items: [{ productId: "prod-1" }], itemSkuIds: { "SKU-M": "sku-m" } },
    [
      gwProduct(
        "prod-1",
        [
          gwSku("sku-m", 4, { attributes: { color: "Be", size: "M" } }),
          gwSku("sku-l", 9, { attributes: { color: "Be", size: "L" } }),
        ],
        { name: "Quần kaki" }
      ),
    ]
  );
  assert.deepEqual(
    single.map((o) => ({ skuId: o.skuId, isCurrentSku: o.isCurrentSku, label: o.label })),
    [
      { skuId: "sku-l", isCurrentSku: false, label: "Màu sắc: Be · Kích cỡ: L" },
      {
        skuId: "sku-m",
        isCurrentSku: true,
        label: "Màu sắc: Be · Kích cỡ: M (Phân loại đang mua)",
      },
    ]
  );

  const multi = buildExchangeSkuOptionsForOrder(
    { items: [{ productId: "prod-1" }, { productId: "prod-2" }], itemSkuIds: { "SKU-M": "sku-m" } },
    [
      gwProduct("prod-1", [gwSku("sku-m", 4, { attributes: { size: "M" } })], {
        name: "Quần kaki",
      }),
      gwProduct("prod-2", [gwSku("sku-belt", 7, { attributes: { color: "Nâu" } })], {
        name: "Thắt lưng da",
      }),
    ]
  );
  assert.deepEqual(
    multi.map((o) => ({ skuId: o.skuId, label: o.label })),
    [
      { skuId: "sku-belt", label: "Thắt lưng da · Màu sắc: Nâu" },
      { skuId: "sku-m", label: "Quần kaki · Kích cỡ: M (Phân loại đang mua)" },
    ]
  );
});

test("H-doi-hang loader: tolerates not_found, deduplicates IDs, and filters foreign shops", async () => {
  const { fetchOrderExchangeProducts } = await import("./orders.server.ts");
  const { GatewayError } = await import("@/lib/server/errors");

  const calledIds = [];
  const p1 = gwProduct("prod-1", [gwSku("sku-1", 12)], { shop_id: "shop-kho-dai-ly" });
  const pForeign = gwProduct("prod-3", [gwSku("sku-3", 5)], { shop_id: "shop-khac" });

  const loaded = await fetchOrderExchangeProducts(
    ["prod-1", "prod-2", "prod-1", "prod-3", " "],
    "shop-kho-dai-ly",
    async (id) => {
      calledIds.push(id);
      if (id === "prod-1") return p1;
      if (id === "prod-2") throw new GatewayError("not_found");
      if (id === "prod-3") return pForeign;
      return null;
    }
  );

  assert.deepEqual(calledIds, ["prod-1", "prod-2", "prod-3"]);
  assert.deepEqual(loaded, [p1]);
});

test("exchange: gifts of the bought product count, a product that was only a gift is not offered", () => {
  const options = buildExchangeSkuOptionsForOrder(
    {
      items: [
        { productId: "prod-1", skuCode: "SKU-M", quantity: 1, unitPrice: 100000 },
        { productId: "prod-1", skuCode: "SKU-M", quantity: 1, unitPrice: 100000, isGift: true },
        { productId: "prod-bag", skuCode: "SKU-BAG", quantity: 1, unitPrice: 50000, isGift: true },
      ],
      itemSkuIds: { "SKU-M": "sku-m", "SKU-BAG": "sku-bag" },
    },
    [
      gwProduct("prod-1", [gwSku("sku-m", 3), gwSku("sku-l", 5)]),
      gwProduct("prod-bag", [gwSku("sku-bag", 9), gwSku("sku-bag-2", 9)]),
    ]
  );
  assert.deepEqual(options.map((o) => [o.skuId, o.requiredQuantity]).sort(), [
    ["sku-l", 2],
    ["sku-m", 2],
  ]);
});
