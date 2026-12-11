import assert from "node:assert/strict";
import test from "node:test";
import { mergeVouchers } from "../../lib/catalog-map.ts";
import * as pdpVouchers from "./pdpVoucherHelpers.ts";

test("B22 annotateVouchersNewUserOnly preserves new_user_only after mergeVouchers and resolves badge state", () => {
  assert.equal(typeof pdpVouchers.annotateVouchersNewUserOnly, "function");
  assert.equal(typeof pdpVouchers.extractNewUserOnlyVoucherKeys, "function");
  assert.equal(typeof pdpVouchers.isNewUserOnlyVoucher, "function");
  assert.equal(pdpVouchers.NEW_USER_VOUCHER_BADGE_LABEL, "Khách mới");

  const rawVouchers = [
    {
      id: "v-new-1",
      code: "NEW50",
      name: "Giảm 50.000₫ cho khách mới",
      scope: "SHOP",
      shop_id: "shop-1",
      discount_type: "FIXED",
      value_vnd: 50000,
      discount_percent: 0,
      max_discount_vnd: 0,
      min_order_vnd: 200000,
      quota: 100,
      used_count: 5,
      remaining_quota: 95,
      per_user_limit: 1,
      budget_vnd: 5000000,
      used_budget_vnd: 250000,
      is_active: true,
      saved: false,
      eligible: true,
      ineligible_reason: "",
      new_user_only: true,
    },
    {
      id: "v-all-2",
      code: "ALL10",
      name: "Giảm 10% toàn cửa hàng",
      scope: "SHOP",
      shop_id: "shop-1",
      discount_type: "PERCENT",
      value_vnd: 0,
      discount_percent: 10,
      max_discount_vnd: 40000,
      min_order_vnd: 100000,
      quota: 200,
      used_count: 10,
      remaining_quota: 190,
      per_user_limit: 2,
      budget_vnd: 8000000,
      used_budget_vnd: 400000,
      is_active: true,
      saved: false,
      eligible: true,
      ineligible_reason: "",
      new_user_only: false,
    },
  ];

  const shopIdMap = new Map([["shop-1", "shop-1"]]);
  const merged = mergeVouchers(rawVouchers, [], shopIdMap, new Set(["shop-1"]));
  const annotated = pdpVouchers.annotateVouchersNewUserOnly(merged, rawVouchers);

  const newVoucher = annotated.find((v) => v.code === "NEW50");
  const allVoucher = annotated.find((v) => v.code === "ALL10");
  assert.ok(newVoucher);
  assert.ok(allVoucher);
  assert.equal(pdpVouchers.isNewUserOnlyVoucher(newVoucher), true);
  assert.equal(pdpVouchers.isNewUserOnlyVoucher(allVoucher), false);

  // Client hydration from /api/vouchers also marks new_user_only keys
  const hydratedKeys = pdpVouchers.extractNewUserOnlyVoucherKeys([
    { id: "v-new-1", code: "new50", new_user_only: true },
    { id: "v-all-2", code: "ALL10", new_user_only: false },
  ]);
  assert.equal(
    pdpVouchers.isNewUserOnlyVoucher({ id: "v-new-1", code: "NEW50" }, hydratedKeys),
    true
  );
  assert.equal(pdpVouchers.isNewUserOnlyVoucher({ code: "NEW50" }, hydratedKeys), true);
  assert.equal(
    pdpVouchers.isNewUserOnlyVoucher({ id: "v-all-2", code: "ALL10" }, hydratedKeys),
    false
  );
});
