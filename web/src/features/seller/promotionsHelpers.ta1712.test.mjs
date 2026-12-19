// Unit tests for U13 (promotions per-field errors, dirty-state discard guards, status label).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  VOUCHER_FILTER_TAB_OPTIONS,
  hasDiscountProgramFieldErrors,
  hasVoucherFieldErrors,
  isDiscountProgramFormDirty,
  isVoucherFormDirty,
  resolveVoucherDisplayBadge,
  shouldConfirmDiscard,
  validateDiscountProgramFields,
  validateSellerVoucherCreateFields,
  validateSellerVoucherEditFields,
} from "./promotionsHelpers.ts";

const NOW_MS = Date.parse("2026-12-19T06:00:00Z");

describe("U13: Voucher filter label matches table status badge", () => {
  test("disabled tab option uses Tạm dừng matching resolveVoucherDisplayBadge", () => {
    const disabledTab = VOUCHER_FILTER_TAB_OPTIONS.find((opt) => opt.key === "disabled");
    assert.ok(disabledTab);
    const badge = resolveVoucherDisplayBadge(
      {
        status: "PAUSED",
        is_active: false,
        starts_at: "2026-12-01T00:00:00Z",
        ends_at: "2026-12-31T23:59:59Z",
      },
      NOW_MS
    );
    assert.equal(disabledTab.label, "Tạm dừng");
    assert.equal(disabledTab.label, badge.label);
  });
});

describe("U13: Per-field validation for voucher create/edit", () => {
  test("validateSellerVoucherCreateFields attaches errors to exact fields", () => {
    const errs = validateSellerVoucherCreateFields({
      code: "ab",
      discountType: "FIXED",
      value: 500,
      quota: 0,
      startIso: "2026-12-20T10:00:00Z",
      endIso: "2026-12-20T09:00:00Z",
    });
    assert.equal(hasVoucherFieldErrors(errs), true);
    assert.ok(errs.code);
    assert.ok(errs.value);
    assert.ok(errs.quota);
    assert.ok(errs.ends_at);

    const pctErrs = validateSellerVoucherCreateFields({
      code: "SALE95",
      discountType: "PERCENT",
      value: 95,
      quota: 10,
      startIso: "2026-12-20T10:00:00Z",
      endIso: "2026-12-25T10:00:00Z",
    });
    assert.equal(hasVoucherFieldErrors(pctErrs), true);
    assert.ok(pctErrs.value);
    assert.equal(pctErrs.code, undefined);

    const ok = validateSellerVoucherCreateFields({
      code: "GIAM25K",
      discountType: "FIXED",
      value: 25000,
      quota: 100,
      startIso: "2026-12-20T10:00:00Z",
      endIso: "2026-12-30T10:00:00Z",
    });
    assert.equal(hasVoucherFieldErrors(ok), false);
    assert.deepEqual(ok, {});
  });

  test("validateSellerVoucherEditFields validates unused value and used voucher lower bounds", () => {
    const unusedErrs = validateSellerVoucherEditFields(
      {
        discountType: "FIXED",
        value: 500,
        quota: 10,
        budgetVnd: 100000,
        startsIso: undefined,
        endsIso: undefined,
      },
      {
        used_count: 0,
        quota: 10,
        budget_vnd: 100000,
        starts_at: "2026-12-20T10:00:00Z",
        ends_at: "2026-12-30T10:00:00Z",
      }
    );
    assert.ok(unusedErrs.value);
    assert.equal(unusedErrs.quota, undefined);

    const usedErrs = validateSellerVoucherEditFields(
      {
        discountType: "FIXED",
        value: 500,
        quota: 5,
        budgetVnd: 50000,
        startsIso: undefined,
        endsIso: "2026-12-25T10:00:00Z",
      },
      {
        used_count: 2,
        quota: 10,
        budget_vnd: 100000,
        starts_at: "2026-12-20T10:00:00Z",
        ends_at: "2026-12-30T10:00:00Z",
      }
    );
    assert.equal(usedErrs.value, undefined);
    assert.ok(usedErrs.quota);
    assert.ok(usedErrs.budget);
    assert.ok(usedErrs.ends_at);
  });
});

describe("U13: Per-field validation for discount programs", () => {
  test("validateDiscountProgramFields reports row-level discounted_price_vnd and sku_id errors", () => {
    const errs = validateDiscountProgramFields({
      name: "ab",
      items: [
        { sku_id: "sku-1", discounted_price_vnd: "0", original_price_vnd: 200000, sku_code: "A1" },
        {
          sku_id: "sku-2",
          discounted_price_vnd: "250000",
          original_price_vnd: 200000,
          sku_code: "A2",
        },
        {
          sku_id: "sku-2",
          discounted_price_vnd: "150000",
          original_price_vnd: 200000,
          sku_code: "A2",
        },
      ],
      startsIso: "2026-12-20T10:00:00Z",
      endsIso: "2026-12-20T09:00:00Z",
      editingProgram: null,
    });
    assert.equal(hasDiscountProgramFieldErrors(errs), true);
    assert.ok(errs.name);
    assert.ok(errs.ends_at);
    assert.ok(errs.itemRows[0]?.discounted_price_vnd);
    assert.ok(errs.itemRows[1]?.discounted_price_vnd);
    assert.ok(errs.itemRows[2]?.sku_id);

    const activeStartErrs = validateDiscountProgramFields({
      name: "Ưu đãi cuối tuần",
      items: [
        {
          sku_id: "sku-1",
          discounted_price_vnd: "150000",
          original_price_vnd: 200000,
          sku_code: "A1",
        },
      ],
      startsIso: "2026-12-21T10:00:00Z",
      endsIso: undefined,
      editingProgram: {
        status: "ACTIVE",
        starts_at: "2026-12-19T00:00:00Z",
        ends_at: "2026-12-25T00:00:00Z",
      },
    });
    assert.ok(activeStartErrs.starts_at);
    assert.equal(activeStartErrs.name, undefined);

    const emptyItems = validateDiscountProgramFields({
      name: "Ưu đãi hợp lệ",
      items: [],
      startsIso: "2026-12-20T10:00:00Z",
      endsIso: "2026-12-25T10:00:00Z",
      editingProgram: null,
    });
    assert.ok(emptyItems.items);
  });
});

describe("U13: Dirty-state guards for discard confirmation dialog", () => {
  test("voucher and discount program dirty checks trigger confirm dialog only when changed", () => {
    const voucherBase = {
      code: "",
      name: "",
      type: "FIXED",
      value: "25000",
      maxDiscount: "50000",
      minOrder: "300000",
      quota: "100",
      perUser: "1",
      budget: "2500000",
      startsAt: "2026-12-19T13:00",
      endsAt: "2027-01-02T13:00",
      newUserOnly: false,
    };
    assert.equal(shouldConfirmDiscard(isVoucherFormDirty({ ...voucherBase }, voucherBase)), false);
    assert.equal(
      shouldConfirmDiscard(isVoucherFormDirty({ ...voucherBase, value: "30000" }, voucherBase)),
      true
    );

    const programBase = {
      name: "",
      startsAt: "2026-12-19T13:00",
      endsAt: "2026-12-26T13:00",
      items: [{ sku_id: "sku-1", discounted_price_vnd: "170000", per_user_limit: "0" }],
    };
    assert.equal(
      shouldConfirmDiscard(
        isDiscountProgramFormDirty(
          { ...programBase, items: programBase.items.map((it) => ({ ...it })) },
          programBase
        )
      ),
      false
    );
    assert.equal(
      shouldConfirmDiscard(
        isDiscountProgramFormDirty(
          {
            ...programBase,
            items: [{ sku_id: "sku-1", discounted_price_vnd: "160000", per_user_limit: "0" }],
          },
          programBase
        )
      ),
      true
    );
  });
});
