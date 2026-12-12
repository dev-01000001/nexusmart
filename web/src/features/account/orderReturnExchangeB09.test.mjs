import assert from "node:assert/strict";
import test from "node:test";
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
