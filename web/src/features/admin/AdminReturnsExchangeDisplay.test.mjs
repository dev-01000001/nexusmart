// Unit tests for UC-B09 admin return/dispute EXCHANGE amount, copy, and SKU label helpers.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReturnsExchangeDisplay.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAdminExchangeSkuOptions,
  formatAdminExchangeSkuDisplay,
  formatAdminReturnOverviewMeta,
  getAdminReturnAmountDisplay,
  getAdminReturnCopy,
  getAdminReturnResolveToast,
  isAdminExchangeReturn,
} from "./AdminReturnsHelpers.ts";

const SKU_SIZE_S = "aaaa1111-2222-4333-8444-555555555501";
const SKU_SIZE_M = "bbbb2222-3333-4444-8555-666666666602";
const SKU_CODE_ONLY = "cccc3333-4444-4555-8666-777777777703";
const SKU_UNKNOWN = "dddd4444-5555-4666-8777-888888888804";

test("UC-B09: getAdminReturnAmountDisplay never returns refund VND for EXCHANGE and preserves REFUND", () => {
  const exchange = getAdminReturnAmountDisplay({
    return_type: "EXCHANGE",
    status: "ESCALATED",
    refund_amount_vnd: 213000,
  });
  assert.equal(exchange.isExchange, true);
  assert.equal(exchange.refundAmountVnd, null);
  assert.equal(exchange.tableLabel, "Đổi hàng");
  assert.equal(exchange.mobileLabel, "Đổi hàng, không hoàn tiền");
  assert.equal(exchange.detailTerm, "Hình thức");
  assert.equal(exchange.detailValue, "Đổi sang phân loại khác, không hoàn tiền");

  const exchangedStatus = getAdminReturnAmountDisplay({
    return_type: "",
    status: "EXCHANGED",
    refund_amount_vnd: 213000,
  });
  assert.equal(exchangedStatus.isExchange, true);
  assert.equal(exchangedStatus.refundAmountVnd, null);
  assert.equal(isAdminExchangeReturn({ return_type: "RETURN_TYPE_EXCHANGE" }), true);

  const refund = getAdminReturnAmountDisplay({
    return_type: "REFUND",
    status: "ESCALATED",
    refund_amount_vnd: 213000,
  });
  assert.equal(refund.isExchange, false);
  assert.equal(refund.refundAmountVnd, 213000);
  assert.equal(refund.tableLabel, null);
  assert.equal(refund.detailTerm, "Số tiền hoàn dự kiến");
  assert.equal(refund.detailValue, null);
});

test("UC-B09: formatAdminReturnOverviewMeta shows exchange label instead of 'Hoàn dự kiến'", () => {
  const exMeta = formatAdminReturnOverviewMeta({
    return_type: "EXCHANGE",
    status: "ESCALATED",
    refund_amount_vnd: 213000,
    reason: "Đổi từ size S sang M",
  });
  assert.equal(exMeta, "Đổi hàng, không hoàn tiền");
  assert.equal(exMeta.includes("Hoàn dự kiến"), false);
  assert.equal(exMeta.includes("213"), false);

  const rfMeta = formatAdminReturnOverviewMeta({
    return_type: "REFUND",
    status: "ESCALATED",
    refund_amount_vnd: 213000,
    reason: "Hàng bị rách",
  });
  assert.equal(rfMeta, "Hoàn dự kiến 213.000₫");

  const rfZero = formatAdminReturnOverviewMeta({
    return_type: "REFUND",
    status: "ESCALATED",
    refund_amount_vnd: 0,
    reason: "Thiếu phụ kiện",
  });
  assert.equal(rfZero, "Thiếu phụ kiện");
});

test("UC-B09: admin return copy and resolve toast adapt cleanly for EXCHANGE vs REFUND", () => {
  const exCopy = getAdminReturnCopy({ return_type: "EXCHANGE", status: "ESCALATED" });
  assert.equal(exCopy.isExchange, true);
  assert.equal(exCopy.sheetTitlePrefix, "Yêu cầu đổi hàng");
  assert.equal(exCopy.reasonHeading, "Lý do khách hàng yêu cầu đổi hàng");
  assert.ok(exCopy.radioAriaLabel.includes("đổi hàng"));
  assert.ok(exCopy.closedConversationNotice.includes("Yêu cầu đổi hàng"));

  const rfCopy = getAdminReturnCopy({ return_type: "REFUND", status: "ESCALATED" });
  assert.equal(rfCopy.isExchange, false);
  assert.equal(rfCopy.sheetTitlePrefix, "Yêu cầu trả hàng/hoàn tiền");
  assert.equal(rfCopy.reasonHeading, "Lý do khách hàng yêu cầu trả hàng");

  assert.equal(
    getAdminReturnResolveToast("NM-1001", "EXCHANGE", "EXCHANGE"),
    "Đã chấp nhận đổi hàng đơn NM-1001 và tạo đơn thay thế 0₫."
  );
  assert.equal(
    getAdminReturnResolveToast("NM-1001", "REJECT", "EXCHANGE"),
    "Đã từ chối yêu cầu đổi hàng đơn NM-1001."
  );
  assert.equal(
    getAdminReturnResolveToast("NM-1001", "REFUND", "REFUND"),
    "Đã phân xử đơn NM-1001: Hoàn tiền ngay (không cần gửi trả hàng)."
  );
});

test("UC-B09: admin exchange SKU display resolves variant name or sku_code without raw UUID", () => {
  const options = buildAdminExchangeSkuOptions({
    products: [
      {
        id: "prod-1",
        name: "Áo thun cotton",
        skus: [
          {
            id: SKU_SIZE_S,
            sku_code: "AT-S",
            name: "Size S",
            available_stock: 4,
          },
          {
            id: SKU_SIZE_M,
            sku_code: "AT-M",
            name: "Size M",
            available_stock: 9,
          },
          {
            id: SKU_CODE_ONLY,
            sku_code: "AT-XL-01",
            name: "",
            available_stock: 1,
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

  const resolvedM = formatAdminExchangeSkuDisplay(SKU_SIZE_M, options);
  assert.ok(resolvedM);
  assert.equal(resolvedM.isFallback, false);
  assert.equal(resolvedM.label, "Áo thun cotton (Size M)");
  assert.equal(resolvedM.shortLabel, "Size M");
  assert.equal(resolvedM.skuCode, "AT-M");
  assert.equal(resolvedM.placeholder.includes(SKU_SIZE_M), false);
  assert.ok(resolvedM.placeholder.includes("Size M"));

  const resolvedCode = formatAdminExchangeSkuDisplay(SKU_CODE_ONLY, options);
  assert.ok(resolvedCode);
  assert.equal(resolvedCode.isFallback, false);
  assert.equal(resolvedCode.label, "Áo thun cotton (AT-XL-01)");
  assert.equal(resolvedCode.placeholder.includes(SKU_CODE_ONLY), false);

  const fallback = formatAdminExchangeSkuDisplay(SKU_UNKNOWN, options);
  assert.ok(fallback);
  assert.equal(fallback.isFallback, true);
  assert.equal(fallback.label, "Mã phân loại dddd4444");
  assert.equal(fallback.label.includes(SKU_UNKNOWN), false);
  assert.equal(fallback.placeholder.includes(SKU_UNKNOWN), false);
  assert.ok(fallback.placeholder.includes("Mã phân loại dddd4444"));

  assert.equal(formatAdminExchangeSkuDisplay(undefined, options), null);
});
