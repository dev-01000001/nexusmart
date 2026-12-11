// Unit tests for UC-B22 seller new_user_only voucher update & chat voucher card metadata.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerVoucherNewUser.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildVoucherMessagePayload,
  parseVoucherCard,
  validateSellerOutgoingMessage,
} from "./sellerChatHelpers.ts";
import { buildSellerVoucherUpdatePayload, canEditVoucherField } from "./types.ts";

test("UC-B22: canEditVoucherField and buildSellerVoucherUpdatePayload handle new_user_only", () => {
  assert.equal(canEditVoucherField({ used_count: 0 }, "new_user_only"), true);
  assert.equal(canEditVoucherField({ used_count: 3 }, "new_user_only"), false);

  const unusedRef = {
    used_count: 0,
    quota: 50,
    budget_vnd: 1000000,
    starts_at: "2026-12-10T01:30:00Z",
    ends_at: "2026-12-20T16:59:00Z",
  };
  const unusedRes = buildSellerVoucherUpdatePayload(
    {
      name: "Ưu đãi khách mới",
      discountType: "FIXED",
      value: 30000,
      maxDiscountVnd: 0,
      minOrderVnd: 150000,
      quota: 50,
      perUserLimit: 1,
      budgetVnd: 1000000,
      startsAtLocal: "2026-12-10T08:30",
      endsAtLocal: "2026-12-20T23:59",
      newUserOnly: true,
    },
    unusedRef
  );
  assert.equal(unusedRes.ok, true);
  if (unusedRes.ok) {
    assert.equal(unusedRes.payload.new_user_only, true);
  }

  // Used voucher must NOT send new_user_only (backend rejects modifying after use)
  const usedRes = buildSellerVoucherUpdatePayload(
    {
      name: "Ưu đãi khách mới",
      discountType: "FIXED",
      value: 30000,
      maxDiscountVnd: 0,
      minOrderVnd: 150000,
      quota: 60,
      perUserLimit: 1,
      budgetVnd: 1000000,
      startsAtLocal: "2026-12-10T08:30",
      endsAtLocal: "2026-12-20T23:59",
      newUserOnly: false,
    },
    { ...unusedRef, used_count: 2 }
  );
  assert.equal(usedRes.ok, true);
  if (usedRes.ok) {
    assert.equal("new_user_only" in usedRes.payload, false);
  }
});

test("UC-B22: chat voucher card metadata preserves new_user_only end-to-end", () => {
  const newUserVoucher = {
    id: "11111111-1111-4111-8111-111111111111",
    code: "WELCOME30K",
    name: "Chào khách hàng mới",
    scope: "SHOP",
    shop_id: "shop-1",
    discount_type: "FIXED",
    value_vnd: 30000,
    discount_percent: 0,
    max_discount_vnd: 0,
    min_order_vnd: 150000,
    quota: 100,
    used_count: 0,
    remaining_quota: 100,
    per_user_limit: 1,
    budget_vnd: 3000000,
    used_budget_vnd: 0,
    ends_at: "2026-12-31T16:59:59Z",
    is_active: true,
    status: "ACTIVE",
    new_user_only: true,
  };

  const payload = buildVoucherMessagePayload(newUserVoucher);
  assert.equal(payload.metadata.new_user_only, true);

  const validated = validateSellerOutgoingMessage(payload);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.value.metadata?.new_user_only, true);
    const card = parseVoucherCard({
      kind: "voucher",
      body: validated.value.body,
      ref_id: validated.value.ref_id,
      metadata: validated.value.metadata,
    });
    assert.equal(card.newUserOnly, true);
  }

  const regularPayload = buildVoucherMessagePayload({ ...newUserVoucher, new_user_only: false });
  assert.equal(regularPayload.metadata.new_user_only, false);
  const regularCard = parseVoucherCard({
    kind: "voucher",
    body: regularPayload.body,
    ref_id: regularPayload.ref_id,
    metadata: regularPayload.metadata,
  });
  assert.equal(regularCard.newUserOnly, false);
});
