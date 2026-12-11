import assert from "node:assert/strict";
import test from "node:test";
import * as chatTypes from "./chatTypes.ts";

test("B22 chat normalizes kind=voucher messages and parses voucher ref card + new-user error", () => {
  assert.equal(chatTypes.normalizeMessageKind("voucher"), "voucher");
  assert.equal(chatTypes.normalizeMessageKind("MESSAGE_KIND_VOUCHER"), "voucher");
  assert.equal(chatTypes.normalizeMessageKind(5), "voucher");

  const normalized = chatTypes.normalizeMessage({
    id: "msg-v1",
    conversation_id: "conv-1",
    sender_id: "seller-1",
    sender_role: "seller",
    kind: "voucher",
    body: "WELCOME50",
    ref_id: "v-new-1",
    metadata: {
      voucher_id: "v-new-1",
      code: "WELCOME50",
      title: "Ưu đãi khách mới",
      discount_label: "Giảm 50.000₫",
      min_order_vnd: 200000,
      ends_at: "2026-12-31T23:59:59Z",
    },
    created_at: "2026-12-11T10:00:00Z",
  });
  assert.ok(normalized);
  assert.equal(normalized.kind, "voucher");

  assert.equal(typeof chatTypes.parseVoucherRefCard, "function");
  const card = chatTypes.parseVoucherRefCard(normalized);
  assert.equal(card.voucherId, "v-new-1");
  assert.equal(card.code, "WELCOME50");
  assert.equal(card.title, "Ưu đãi khách mới");
  assert.equal(card.discountLabel, "Giảm 50.000₫");
  assert.equal(card.minOrderVnd, 200000);
  assert.equal(card.endsAt, "2026-12-31T23:59:59Z");

  assert.equal(typeof chatTypes.formatChatVoucherSaveError, "function");
  assert.equal(
    chatTypes.formatChatVoucherSaveError({ code: "VOUCHER_NEW_USER_ONLY", message: "raw" }),
    "Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng."
  );
});
