// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReturnsHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canAdminResolveReturn,
  formatAdminBuyerDisplay,
  getReturnDecisionLabelVi,
  getReturnFeeBearerLabelVi,
  isValidAdminPathId,
  maskEmailForAdmin,
  normalizeDisputeOrderItems,
  validateReturnResolveInput,
} from "./AdminReturnsHelpers.ts";

const WEB_SRC = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("isValidAdminPathId accepts UUIDs/safe IDs and rejects traversal, slashes, spaces, and empty strings", () => {
  assert.equal(isValidAdminPathId("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isValidAdminPathId("ret_01-abc"), true);
  assert.equal(isValidAdminPathId(""), false);
  assert.equal(isValidAdminPathId("   "), false);
  assert.equal(isValidAdminPathId("../admin"), false);
  assert.equal(isValidAdminPathId("abc/def"), false);
  assert.equal(isValidAdminPathId("abc%2fdef"), false);
  assert.equal(isValidAdminPathId("abc def"), false);
  assert.equal(isValidAdminPathId("-leading-dash"), false);
  assert.equal(isValidAdminPathId("a".repeat(129)), false);
});

test("canAdminResolveReturn allows only ESCALATED and EVIDENCE_REQUESTED states", () => {
  assert.equal(canAdminResolveReturn("ESCALATED"), true);
  assert.equal(canAdminResolveReturn("RETURN_STATUS_ESCALATED"), true);
  assert.equal(canAdminResolveReturn("EVIDENCE_REQUESTED"), true);
  assert.equal(canAdminResolveReturn("PENDING"), false);
  assert.equal(canAdminResolveReturn("REFUNDED"), false);
  assert.equal(canAdminResolveReturn("CLOSED"), false);
});

test("validateReturnResolveInput validates all 4 decisions, fee bearer, goods_received guard, and note rules", () => {
  const refund = validateReturnResolveInput({
    decision: "REFUND",
    return_fee_bearer: "SELLER",
    note: "Xác nhận lỗi nhà sản xuất",
  });
  assert.equal(refund.ok, true);
  if (refund.ok) {
    assert.deepEqual(refund.value, {
      decision: "REFUND",
      return_fee_bearer: "SELLER",
      note: "Xác nhận lỗi nhà sản xuất",
    });
  }

  const returnAndRefund = validateReturnResolveInput(
    {
      decision: "RETURN_AND_REFUND",
      return_fee_bearer: "PLATFORM",
      note: "",
    },
    { goodsReceived: false }
  );
  assert.equal(returnAndRefund.ok, true);
  if (returnAndRefund.ok) {
    assert.equal(returnAndRefund.value.return_fee_bearer, "PLATFORM");
  }

  const blockedAlreadyReceived = validateReturnResolveInput(
    {
      decision: "RETURN_AND_REFUND",
      return_fee_bearer: "SELLER",
      note: "Thử tạo vận đơn lại",
    },
    { goodsReceived: true }
  );
  assert.equal(blockedAlreadyReceived.ok, false);
  if (!blockedAlreadyReceived.ok) {
    assert.equal(blockedAlreadyReceived.code, "GOODS_ALREADY_RECEIVED");
  }

  const reqEvidenceShort = validateReturnResolveInput({
    decision: "REQUEST_EVIDENCE",
    note: "abc",
  });
  assert.equal(reqEvidenceShort.ok, false);
  if (!reqEvidenceShort.ok) assert.equal(reqEvidenceShort.code, "NOTE_REQUIRED");

  const reqEvidenceOk = validateReturnResolveInput({
    decision: "REQUEST_EVIDENCE",
    return_fee_bearer: "BUYER",
    note: "Cần bổ sung video mở hộp nguyên seal",
  });
  assert.equal(reqEvidenceOk.ok, true);
  if (reqEvidenceOk.ok) {
    // Fee bearer cleared for non-refund decisions
    assert.equal(reqEvidenceOk.value.return_fee_bearer, "");
  }

  const rejectNoNote = validateReturnResolveInput({
    decision: "REJECT",
    note: " ",
  });
  assert.equal(rejectNoNote.ok, false);
  if (!rejectNoNote.ok) assert.equal(rejectNoNote.code, "NOTE_REQUIRED");

  const badDecision = validateReturnResolveInput({
    decision: "REPLACE",
    note: "Old complaint decision",
  });
  assert.equal(badDecision.ok, false);
  if (!badDecision.ok) assert.equal(badDecision.code, "INVALID_DECISION");

  const badBearer = validateReturnResolveInput({
    decision: "REFUND",
    return_fee_bearer: "CARRIER",
    note: "Ghi chú hợp lệ",
  });
  assert.equal(badBearer.ok, false);
  if (!badBearer.ok) assert.equal(badBearer.code, "INVALID_FEE_BEARER");

  assert.equal(getReturnFeeBearerLabelVi("SELLER"), "Cửa hàng chịu phí");
  assert.equal(getReturnFeeBearerLabelVi("BUYER"), "Khách hàng chịu phí");
  assert.equal(getReturnFeeBearerLabelVi("PLATFORM"), "Nền tảng hỗ trợ phí");
  assert.equal(
    getReturnDecisionLabelVi("REQUEST_EVIDENCE"),
    "Yêu cầu khách hàng bổ sung bằng chứng"
  );
});

test("normalizeDisputeOrderItems extracts product name, variant, quantity, and VND prices; BFF + UI wired (UC-A05)", () => {
  assert.deepEqual(normalizeDisputeOrderItems(null), []);
  assert.deepEqual(normalizeDisputeOrderItems({ items: [] }), []);

  const items = normalizeDisputeOrderItems({
    items: [
      {
        id: "item-1",
        product_name: "  Áo thun cotton  ",
        sku_name: "  Đen / L ",
        quantity: 2,
        unit_price_vnd: 199000,
        effective_unit_price_vnd: 159000,
        line_total_vnd: 318000,
      },
      {
        id: "",
        product_name: "   ",
        sku_name: "",
        quantity: 3,
        unit_price_vnd: 50000,
        line_total_vnd: 0,
      },
      {
        id: "item-gift",
        product_name: "Túi vải",
        sku_name: "Trắng",
        quantity: 1,
        unit_price_vnd: 50000,
        effective_unit_price_vnd: 0,
        line_total_vnd: 0,
        gift_program_id: "gp-1",
      },
    ],
  });

  assert.deepEqual(items, [
    {
      id: "item-1",
      productName: "Áo thun cotton",
      variantName: "Đen / L",
      quantity: 2,
      unitPriceVnd: 159000,
      lineTotalVnd: 318000,
      isGift: false,
    },
    {
      id: "item-1-fallback",
      productName: "Sản phẩm",
      variantName: "",
      quantity: 3,
      unitPriceVnd: 50000,
      lineTotalVnd: 150000,
      isGift: false,
    },
    {
      id: "item-gift",
      productName: "Túi vải",
      variantName: "Trắng",
      quantity: 1,
      unitPriceVnd: 0,
      lineTotalVnd: 0,
      isGift: true,
    },
  ]);

  const routeSrc = readFileSync(resolve(WEB_SRC, "app/api/admin/orders/[id]/route.ts"), "utf8");
  assert.ok(routeSrc.includes('assertCapability("orders.read")'));
  assert.ok(routeSrc.includes("isValidAdminPathId("));
  assert.ok(routeSrc.includes("/api/v1/orders/"));

  const clientSrc = readFileSync(resolve(WEB_SRC, "features/admin/AdminReturnsClient.tsx"), "utf8");
  assert.ok(clientSrc.includes("/api/admin/orders/"));
  assert.ok(clientSrc.includes("normalizeDisputeOrderItems("));
  assert.ok(clientSrc.includes("Sản phẩm trong đơn hàng"));
});

test("manager-13: maskEmailForAdmin and formatAdminBuyerDisplay prioritize full_name, masked email, recipient_name, then fallback", () => {
  assert.equal(maskEmailForAdmin("nguyen.minh@example.com"), "ng***@example.com");
  assert.equal(maskEmailForAdmin("a@b.vn"), "a***@b.vn");
  assert.equal(maskEmailForAdmin("not-an-email"), "");

  assert.deepEqual(
    formatAdminBuyerDisplay({
      buyerId: "7f016f4d-73b0-4000-8000-000000000001",
      user: { full_name: "Nguyễn Minh Quân", email: "quan@example.com" },
      recipientName: "Người nhận khác",
    }),
    { label: "Nguyễn Minh Quân", shortCode: "7f016f4d" }
  );

  assert.deepEqual(
    formatAdminBuyerDisplay({
      buyerId: "7f016f4d-73b0-4000-8000-000000000001",
      user: { full_name: "   ", email: "quan.buyer@example.com" },
      recipientName: "Người nhận",
    }),
    { label: "qu***@example.com", shortCode: "7f016f4d" }
  );

  assert.deepEqual(
    formatAdminBuyerDisplay({
      buyerId: "7f016f4d-73b0-4000-8000-000000000001",
      user: null,
      recipientName: "Đặng Thị Mai Lan",
    }),
    { label: "Đặng Thị Mai Lan", shortCode: "7f016f4d" }
  );

  assert.deepEqual(
    formatAdminBuyerDisplay({
      buyerId: "7f016f4d-73b0-4000-8000-000000000001",
      user: null,
      recipientName: "",
    }),
    { label: "Khách hàng", shortCode: "7f016f4d" }
  );
});
