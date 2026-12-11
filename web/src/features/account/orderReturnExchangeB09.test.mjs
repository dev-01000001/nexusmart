import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEvidenceDownloadPath,
  buildExchangeSkuOptionsForOrder,
  validateEvidenceKeys,
  validateReturnTypeAndExchange,
} from "./orderReturnExchangeB09.ts";
import { getReturnLifecycleProgress, getReturnStatusInfo } from "./orderMeta.ts";

const SHA = "b".repeat(64);

test("B09 pure exchange SKU options, evidence key validation, and EXCHANGED lifecycle", () => {
  const options = buildExchangeSkuOptionsForOrder(
    {
      items: [{ productId: "prod-1" }],
      itemSkuIds: { "SKU-M": "sku-m" },
    },
    [
      {
        id: "prod-1",
        backendId: "prod-1",
        name: "Áo thun Cotton",
        colors: [{ code: "den", name: "Đen", hex: "#000", image: "" }],
        skus: [
          {
            skuId: "sku-m",
            skuCode: "SKU-M",
            colorCode: "den",
            size: "M",
            stock: 3,
            price: 250000,
          },
          {
            skuId: "sku-l",
            skuCode: "SKU-L",
            colorCode: "den",
            size: "L",
            stock: 5,
            price: 250000,
          },
          {
            skuId: "sku-xl",
            skuCode: "SKU-XL",
            colorCode: "den",
            size: "XL",
            stock: 0,
            price: 250000,
          },
        ],
      },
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
