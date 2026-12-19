import assert from "node:assert/strict";
import test from "node:test";

import {
  buildVoucherMessagePayload,
  filterActiveShopVouchers,
  formatAvgResponseTimeVi,
  formatVoucherDiscountLabel,
  normalizeQuickReplies,
  normalizeShopResponseStats,
  parseVoucherCard,
  validateBlockBuyerInput,
  validateQuickReplies,
  validateSellerOutgoingMessage,
} from "./sellerChatHelpers.ts";
import {
  datetimeLocalVnToIso,
  isoToDatetimeLocalVn,
  normalizeShippingSettingsUpdateResponse,
  validateShopVacationInput,
} from "./sellerShopSettingsHelpers.ts";
import {
  formatCsvImportRowErrorDetail,
  getImportModeLabel,
  translateProductImportRowErrorExtended,
  validateProductImportMode,
} from "./SellerProductsHelpers.ts";
import {
  getShopViolationKindMeta,
  getShopViolationRefHref,
  getShopViolationRefLabel,
} from "./sellerKycHelpers.ts";

test("S09: voucher card filtering, payload builder, validator, and card parser", () => {
  const nowMs = Date.parse("2026-12-11T05:00:00Z");
  const vouchers = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      code: "SHOP15",
      name: "Giảm 15% đơn mùa đông",
      scope: "SHOP",
      shop_id: "shop-1",
      discount_type: "PERCENT",
      value_vnd: 0,
      discount_percent: 15,
      max_discount_vnd: 50000,
      min_order_vnd: 200000,
      quota: 100,
      used_count: 10,
      remaining_quota: 90,
      per_user_limit: 1,
      budget_vnd: 5000000,
      used_budget_vnd: 0,
      ends_at: "2026-12-31T16:59:59Z",
      is_active: true,
      status: "ACTIVE",
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      code: "EXPIRED",
      name: "Đã hết hạn",
      scope: "SHOP",
      shop_id: "shop-1",
      discount_type: "FIXED",
      value_vnd: 20000,
      discount_percent: 0,
      max_discount_vnd: 0,
      min_order_vnd: 100000,
      quota: 10,
      used_count: 1,
      remaining_quota: 9,
      per_user_limit: 1,
      budget_vnd: 200000,
      used_budget_vnd: 0,
      ends_at: "2026-12-01T00:00:00Z",
      is_active: true,
      status: "ACTIVE",
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      code: "OUTOFQUOTA",
      name: "Hết lượt",
      scope: "SHOP",
      shop_id: "shop-1",
      discount_type: "FIXED",
      value_vnd: 20000,
      discount_percent: 0,
      max_discount_vnd: 0,
      min_order_vnd: 0,
      quota: 10,
      used_count: 10,
      remaining_quota: 0,
      per_user_limit: 1,
      budget_vnd: 200000,
      used_budget_vnd: 200000,
      ends_at: "2026-12-31T00:00:00Z",
      is_active: true,
      status: "ACTIVE",
    },
  ];

  const active = filterActiveShopVouchers(vouchers, nowMs);
  assert.equal(active.length, 1);
  assert.equal(active[0].code, "SHOP15");
  assert.match(formatVoucherDiscountLabel(active[0]), /15%/);

  const payload = buildVoucherMessagePayload(active[0]);
  assert.equal(payload.kind, "voucher");
  assert.equal(payload.body, "SHOP15");
  assert.equal(payload.ref_id, active[0].id);
  assert.equal(payload.metadata.min_order_vnd, 200000);

  const validated = validateSellerOutgoingMessage(payload);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.value.kind, "voucher");
    assert.equal(validated.value.ref_id, active[0].id);
  }

  const badVoucher = validateSellerOutgoingMessage({ kind: "voucher", body: "", ref_id: "" });
  assert.equal(badVoucher.ok, false);

  const card = parseVoucherCard({
    kind: "voucher",
    body: payload.body,
    ref_id: payload.ref_id,
    metadata: payload.metadata,
  });
  assert.equal(card.code, "SHOP15");
  assert.equal(card.title, "Giảm 15% đơn mùa đông");
  assert.equal(card.minOrderVnd, 200000);
});

test("S09: quick replies validation, normalization, block buyer validation, and response stats formatting", () => {
  const validQr = validateQuickReplies([
    { id: "qr-1", title: "  Chào khách  ", text: "  Cảm ơn bạn đã nhắn tin!  " },
    { title: "Giao hàng", text: "Đơn giao trong 1-3 ngày." },
  ]);
  assert.equal(validQr.ok, true);
  if (validQr.ok) {
    assert.equal(validQr.value.length, 2);
    assert.equal(validQr.value[0].title, "Chào khách");
    assert.ok(validQr.value[1].id.length > 0);
  }

  const tooMany = validateQuickReplies(
    Array.from({ length: 21 }, (_, i) => ({ title: `Mẫu ${i}`, text: "Nội dung" }))
  );
  assert.equal(tooMany.ok, false);

  const longTitle = validateQuickReplies([{ title: "a".repeat(41), text: "ok" }]);
  assert.equal(longTitle.ok, false);

  const norm = normalizeQuickReplies({
    config: { quick_replies: [{ id: "1", title: "Tư vấn", text: "Mời bạn chọn size" }] },
  });
  assert.equal(norm.length, 1);
  assert.equal(norm[0].title, "Tư vấn");

  const validBlock = validateBlockBuyerInput({
    buyer_id: "11111111-1111-4111-8111-111111111111",
    reason: "Gửi tin nhắn rác liên tục",
  });
  assert.equal(validBlock.ok, true);

  const badBlock = validateBlockBuyerInput({ buyer_id: "not-uuid", reason: "spam" });
  assert.equal(badBlock.ok, false);

  const stats = normalizeShopResponseStats({
    shop_id: "shop-1",
    response_rate_pct: 95,
    avg_first_response_seconds: 180,
    window_days: 30,
    conversations_considered: 24,
  });
  assert.ok(stats);
  assert.equal(stats.response_rate_pct, 95);
  assert.equal(formatAvgResponseTimeVi(180, 24), "3 phút");
  assert.equal(formatAvgResponseTimeVi(45, 5), "dưới 1 phút");
  assert.equal(formatAvgResponseTimeVi(5400, 10), "1 giờ 30 phút");
  assert.equal(formatAvgResponseTimeVi(0, 0), "Chưa có dữ liệu");
});

test("B21: shop vacation mode validation and VN datetime conversion", () => {
  const nowMs = Date.parse("2026-12-11T05:00:00Z");

  const off = validateShopVacationInput(
    { vacation_mode: false, vacation_message: "ignored", vacation_until: "2020-01-01T00:00:00Z" },
    nowMs
  );
  assert.deepEqual(off, {
    ok: true,
    value: { vacation_mode: false, vacation_message: "", vacation_until: "" },
  });

  const onOk = validateShopVacationInput(
    {
      vacation_mode: true,
      vacation_message: "Nghỉ lễ 2 ngày",
      vacation_until: "2026-12-20T00:00:00Z",
    },
    nowMs
  );
  assert.equal(onOk.ok, true);

  const pastUntil = validateShopVacationInput(
    {
      vacation_mode: true,
      vacation_message: "Nghỉ lễ",
      vacation_until: "2026-12-10T00:00:00Z",
    },
    nowMs
  );
  assert.equal(pastUntil.ok, false);
  if (!pastUntil.ok) assert.equal(pastUntil.code, "INVALID_VACATION_UNTIL");

  const dayMs = 24 * 60 * 60 * 1000;
  const plus89Days = validateShopVacationInput(
    {
      vacation_mode: true,
      vacation_message: "Nghỉ dài ngày",
      vacation_until: new Date(nowMs + 89 * dayMs).toISOString(),
    },
    nowMs
  );
  assert.equal(plus89Days.ok, true);

  const plus91Days = validateShopVacationInput(
    {
      vacation_mode: true,
      vacation_message: "Nghỉ quá hạn",
      vacation_until: new Date(nowMs + 91 * dayMs).toISOString(),
    },
    nowMs
  );
  assert.equal(plus91Days.ok, false);
  if (!plus91Days.ok) {
    assert.equal(plus91Days.code, "VACATION_UNTIL_TOO_FAR");
    assert.match(plus91Days.error, /90 ngày/);
  }

  const tooLongMsg = validateShopVacationInput(
    { vacation_mode: true, vacation_message: "ă".repeat(201), vacation_until: "" },
    nowMs
  );
  assert.equal(tooLongMsg.ok, false);

  const local = isoToDatetimeLocalVn("2026-12-20T01:30:00Z");
  assert.equal(local, "2026-12-20T08:30");
  assert.equal(datetimeLocalVnToIso("2026-12-20T08:30"), "2026-12-20T01:30:00.000Z");
});

test("SHIP06: normalizeShippingSettingsUpdateResponse preserves warnings and disabled_carrier_codes", () => {
  const parsed = normalizeShippingSettingsUpdateResponse({
    settings: {
      shop_id: "shop-1",
      enabled_carrier_codes: ["MOCK_EXPRESS"],
      default_weight_grams: 500,
      default_length_cm: 20,
      default_width_cm: 15,
      default_height_cm: 10,
      free_ship_enabled: false,
      free_ship_min_order_vnd: 0,
      free_ship_max_vnd: 0,
    },
    warnings: ["GHN không hỗ trợ lấy hàng tại địa chỉ kho hiện tại và đã được tự động tắt."],
    disabled_carrier_codes: ["GHN"],
  });
  assert.equal(parsed.warnings.length, 1);
  assert.deepEqual(parsed.disabledCarrierCodes, ["GHN"]);
  assert.ok(parsed.settings);
});

test("S13: product CSV import mode validation and STOCK_BELOW_RESERVED localization", () => {
  assert.deepEqual(validateProductImportMode(undefined), { ok: true, value: "CREATE" });
  assert.deepEqual(validateProductImportMode("upsert"), { ok: true, value: "UPSERT" });
  const badMode = validateProductImportMode("DELETE_ALL");
  assert.equal(badMode.ok, false);
  if (!badMode.ok) assert.equal(badMode.code, "INVALID_IMPORT_MODE");

  assert.equal(getImportModeLabel("UPSERT"), "Cập nhật theo mã SKU");
  assert.equal(getImportModeLabel("CREATE"), "Thêm mới");

  const msg = translateProductImportRowErrorExtended("STOCK_BELOW_RESERVED", "stock < reserved");
  assert.match(msg, /giữ/i);
  const detail = formatCsvImportRowErrorDetail({
    row_number: 5,
    error_code: "STOCK_BELOW_RESERVED",
    error_message: "stock below reserved",
  });
  assert.equal(detail.columnLabel, "Tồn kho");
  assert.equal(detail.columnLabel.includes("(stock)"), false);
  assert.match(detail.reason, /giữ/i);
});

test("S18: PRICE_INFLATION violation kind and shop_discount_program ref label/href", () => {
  const meta = getShopViolationKindMeta("PRICE_INFLATION");
  assert.equal(meta.tone, "warning");
  assert.match(meta.label, /giá|khuyến mãi/i);
  assert.notEqual(meta.label, "Vi phạm vận hành");

  assert.equal(
    getShopViolationRefLabel("shop_discount_program"),
    "Chương trình giảm giá của cửa hàng"
  );
  assert.equal(
    getShopViolationRefHref({ ref_type: "shop_discount_program", ref_id: "prog-123" }, "seller"),
    "/seller/promotions"
  );
});
