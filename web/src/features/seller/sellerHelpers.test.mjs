// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canSubmitShopApplication,
  getShopStatusInfo,
  isShopInfoRequested,
} from "../account/orderMeta.ts";
import {
  isSafeEvidenceUrl,
  isSellerRouteAllowedWhenSuspended,
  isValidDateParam,
  isValidResourceId,
  isValidTrackingCode,
  resolveLegacyInteractionTab,
  validateEvidenceUrls,
  validateResourceIdList,
  validateShopRegisterInput,
  validateTrackingCodeList,
} from "./sellerValidation.ts";
import { GATEWAY_PAYMENT_METHOD_LABELS } from "../../lib/format.ts";
import {
  computeSellerNetReceivable,
  computeSellerOrderDeductions,
  countSellerGmvOrders,
  extractSellerUnreadChatCount,
  formatPaymentMethodVi,
  formatPaymentStatusVi,
  formatSellerMobileCardMeta,
  getNextBackendOrderAction,
  getSellerOrderStatusMeta,
  getSellerProductStatusMeta,
  getShopStatusLabel,
  normalizeSellerShipmentResponse,
  resolveSellerShipmentFeeVnd,
} from "./sellerApiTypes.ts";
import {
  CARRIER_OPTIONS,
  PAYMENT_METHOD_TEXT,
  buildCarrierSelectOptions,
  buildSellerDiscountProgramUpdatePayload,
  buildSellerVoucherUpdatePayload,
  canSellerConfirmOrder,
  formatDeletedSkuDisplay,
  getBankAccountStatusMeta,
  getDiscountProgramStatusMeta,
  getFlashItemStatusMeta,
  getOrderStatusMeta,
  getProductStatusMeta,
  getShopStatusMeta,
} from "./types.ts";
import { isoToVnLocalInput, resolveSubmitVnDatetimeLocal } from "../admin/adminMeta.ts";
import { endsWithSentencePunctuation } from "./sellerHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("isValidResourceId and isValidTrackingCode reject traversal, spaces, and empty values", () => {
  assert.equal(isValidResourceId("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isValidResourceId("ord_123-abc"), true);
  assert.equal(isValidResourceId(""), false);
  assert.equal(isValidResourceId("   "), false);
  assert.equal(isValidResourceId("../admin"), false);
  assert.equal(isValidResourceId("id/with/slash"), false);
  assert.equal(isValidResourceId("id with space"), false);
  assert.equal(isValidResourceId("a".repeat(129)), false);
  assert.equal(isValidResourceId(12345), false);

  assert.equal(isValidTrackingCode("GHN-20261125-001"), true);
  assert.equal(isValidTrackingCode("A"), false);
  assert.equal(isValidTrackingCode("../etc/passwd"), false);
  assert.equal(isValidTrackingCode("code?foo=1"), false);
  assert.equal(isValidTrackingCode("X".repeat(65)), false);
});

test("isValidDateParam validates real calendar dates and rejects impossible dates", () => {
  assert.equal(isValidDateParam("2026-11-25"), true);
  assert.equal(isValidDateParam("2024-02-29"), true);
  assert.equal(isValidDateParam("2025-02-29"), false);
  assert.equal(isValidDateParam("2026-02-30"), false);
  assert.equal(isValidDateParam("2026-13-01"), false);
  assert.equal(isValidDateParam("25-11-2026"), false);
  assert.equal(isValidDateParam(""), false);
  assert.equal(isValidDateParam(null), false);
});

test("isSafeEvidenceUrl and validateEvidenceUrls enforce protocol, length, and count limits", () => {
  assert.equal(isSafeEvidenceUrl("https://cdn.nexusmart.vn/evidence/1.jpg"), true);
  assert.equal(isSafeEvidenceUrl("http://localhost:9000/img.png"), true);
  assert.equal(isSafeEvidenceUrl("/products/ao-thun.png"), true);
  assert.equal(isSafeEvidenceUrl("/products/../secret"), false);
  assert.equal(isSafeEvidenceUrl("javascript:alert(1)"), false);
  assert.equal(isSafeEvidenceUrl("data:image/svg+xml,<svg/>"), false);
  assert.equal(isSafeEvidenceUrl("https://example.com/" + "a".repeat(500)), false);
  assert.equal(isSafeEvidenceUrl("https://example.com/a\nb"), false);

  assert.deepEqual(validateEvidenceUrls(undefined), { ok: true, urls: [] });
  assert.equal(validateEvidenceUrls("not-array").ok, false);
  assert.equal(validateEvidenceUrls([123]).ok, false);
  assert.equal(validateEvidenceUrls(["javascript:alert(1)"]).ok, false);

  const tooMany = validateEvidenceUrls(
    Array.from({ length: 6 }, (_, i) => `https://cdn.nexusmart.vn/${i}.jpg`),
    5
  );
  assert.equal(tooMany.ok, false);

  const valid = validateEvidenceUrls(["  https://cdn.nexusmart.vn/a.jpg ", "", "/products/x.png"]);
  assert.deepEqual(valid, {
    ok: true,
    urls: ["https://cdn.nexusmart.vn/a.jpg", "/products/x.png"],
  });
});

test("validateResourceIdList and validateTrackingCodeList dedupe and enforce max 50 cap", () => {
  assert.equal(validateResourceIdList("bad").ok, false);
  assert.equal(validateResourceIdList([]).ok, false);
  assert.equal(validateResourceIdList(["ok-1", "../bad"]).ok, false);
  assert.deepEqual(validateResourceIdList(["ord-1", "ord-2", "ord-1"]), {
    ok: true,
    ids: ["ord-1", "ord-2"],
  });
  const over50 = validateResourceIdList(
    Array.from({ length: 51 }, (_, i) => `ord-${i + 1}`),
    50
  );
  assert.deepEqual(over50, { ok: false, code: "TOO_MANY_IDS" });

  assert.equal(validateTrackingCodeList([]).ok, false);
  assert.equal(validateTrackingCodeList(["GHN-1", "bad/code"]).ok, false);
  assert.deepEqual(validateTrackingCodeList(["GHN-1", "GHN-1", "GHN-2"]), {
    ok: true,
    codes: ["GHN-1", "GHN-2"],
  });
  const over50Codes = validateTrackingCodeList(
    Array.from({ length: 51 }, (_, i) => `GHN-${1000 + i}`),
    50
  );
  assert.deepEqual(over50Codes, { ok: false, code: "TOO_MANY_TRACKING_CODES" });
});

test("validateShopRegisterInput whitelists fields and strips client shop_id/user_id", () => {
  const valid = validateShopRegisterInput({
    name: "  Xưởng Dệt Bạch Đằng  ",
    slug: "xuong-det-bach-dang",
    description: "Chuyên áo thun cotton",
    pickup_address_id: "addr-123",
    contact_phone: "0901 234 567",
    business_license_doc: "GPKD-010203",
    shop_id: "injected-shop",
    user_id: "injected-user",
    role: "super_admin",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.payload, {
      name: "Xưởng Dệt Bạch Đằng",
      slug: "xuong-det-bach-dang",
      description: "Chuyên áo thun cotton",
      pickup_address_id: "addr-123",
      contact_phone: "0901234567",
      business_license_doc: "GPKD-010203",
    });
    assert.equal("shop_id" in valid.payload, false);
    assert.equal("user_id" in valid.payload, false);
  }

  assert.equal(validateShopRegisterInput(null).ok, false);
  assert.equal(
    validateShopRegisterInput({
      name: "A",
      pickup_address_id: "addr-1",
      contact_phone: "0901234567",
    }).ok,
    false
  );
  assert.equal(
    validateShopRegisterInput({
      name: "Shop Hợp Lệ",
      slug: "bad slug!",
      pickup_address_id: "addr-1",
      contact_phone: "0901234567",
    }).ok,
    false
  );
  assert.equal(
    validateShopRegisterInput({
      name: "Shop Hợp Lệ",
      pickup_address_id: "../bad",
      contact_phone: "0901234567",
    }).ok,
    false
  );
  assert.equal(
    validateShopRegisterInput({
      name: "Shop Hợp Lệ",
      pickup_address_id: "addr-1",
      contact_phone: "12345",
      business_license_doc: "GPKD-010203",
    }).ok,
    false
  );

  // Strict VN phone rules matching services/user (via @/lib/phone):
  // reject invalid prefixes (01x/00x/04x/06x), 9-digit mobile, 11-digit mobile, 10-digit landline
  for (const invalidPhone of [
    "0123456789",
    "0012345678",
    "0412345678",
    "090123456",
    "09012345678",
    "0281234567",
  ]) {
    const res = validateShopRegisterInput({
      name: "Shop Hợp Lệ",
      pickup_address_id: "addr-1",
      contact_phone: invalidPhone,
      business_license_doc: "GPKD-010203",
    });
    assert.equal(res.ok, false, `expected invalid phone ${invalidPhone} to be rejected`);
    if (!res.ok) {
      assert.equal(res.code, "INVALID_CONTACT_PHONE");
    }
  }

  // Accept valid +84 mobile and 11-digit 02x landline, normalized consistently
  for (const [rawPhone, normalized] of [
    ["+84 912-345-678", "+84912345678"],
    ["028 3822 1234", "02838221234"],
  ]) {
    const res = validateShopRegisterInput({
      name: "Shop Hợp Lệ",
      pickup_address_id: "addr-1",
      contact_phone: rawPhone,
      business_license_doc: "GPKD-010203",
    });
    assert.equal(res.ok, true, `expected valid phone ${rawPhone} to be accepted`);
    if (res.ok) {
      assert.equal(res.payload.contact_phone, normalized);
    }
  }

  // business_license_doc is mandatory to match services/user RegisterShop
  for (const emptyLicense of [undefined, "", "   "]) {
    const missingLic = validateShopRegisterInput({
      name: "Shop Hợp Lệ",
      pickup_address_id: "addr-1",
      contact_phone: "0901234567",
      business_license_doc: emptyLicense,
    });
    assert.equal(missingLic.ok, false);
    if (!missingLic.ok) {
      assert.equal(missingLic.code, "INVALID_BUSINESS_LICENSE");
      assert.ok(missingLic.message.includes("giấy phép kinh doanh"));
    }
  }
  assert.equal(
    validateShopRegisterInput({
      name: "Shop Hợp Lệ",
      pickup_address_id: "addr-1",
      contact_phone: "0901234567",
      business_license_doc: "x".repeat(501),
    }).ok,
    false
  );
});

test("SellerShopOnboarding enforces mandatory business_license_doc and handles REQUEST_INFO / REJECTED resubmission", () => {
  // Helper behavior across all shop states
  assert.equal(canSubmitShopApplication(null), true);
  assert.equal(
    isShopInfoRequested({ status: "PENDING", rejection_reason: "Cần ảnh GPKD rõ nét" }),
    true
  );
  assert.equal(
    canSubmitShopApplication({ status: "PENDING", rejection_reason: "Cần ảnh GPKD rõ nét" }),
    true
  );
  assert.equal(getShopStatusInfo("PENDING", "Cần ảnh GPKD rõ nét").label, "Yêu cầu bổ sung");
  assert.equal(isShopInfoRequested({ status: "PENDING", rejection_reason: "" }), false);
  assert.equal(canSubmitShopApplication({ status: "PENDING", rejection_reason: "" }), false);
  assert.equal(
    isShopInfoRequested({ status: "REJECTED", rejection_reason: "Sai thông tin" }),
    false
  );
  assert.equal(
    canSubmitShopApplication({ status: "REJECTED", rejection_reason: "Sai thông tin" }),
    true
  );
  assert.equal(canSubmitShopApplication({ status: "REJECTED", rejection_reason: "" }), true);
  assert.equal(canSubmitShopApplication({ status: "ACTIVE", rejection_reason: "" }), false);
  assert.equal(
    canSubmitShopApplication({ status: "SUSPENDED", rejection_reason: "Vi phạm" }),
    false
  );

  // Component wiring assertions
  const src = readFileSync(resolve(__dirname, "SellerShopOnboarding.tsx"), "utf8");
  assert.equal(
    src.includes("Giấy phép kinh doanh (tùy chọn)"),
    false,
    "SellerShopOnboarding must not label business_license_doc as optional"
  );
  const licenseStart = src.indexOf('id="shop-reg-license"');
  assert.ok(licenseStart >= 0, "shop-reg-license input must exist");
  const licenseEnd = src.indexOf("/>", licenseStart);
  assert.ok(
    licenseEnd > licenseStart && /\brequired\b/.test(src.slice(licenseStart, licenseEnd)),
    "shop-reg-license input must have required attribute"
  );
  assert.ok(
    src.includes("validateShopRegisterInput") &&
      src.includes("isShopInfoRequested") &&
      src.includes("canSubmitShopApplication"),
    "SellerShopOnboarding must reuse validateShopRegisterInput, isShopInfoRequested, and canSubmitShopApplication"
  );
});

test("resolveLegacyInteractionTab redirects legacy return/complaint/waiting tabs cleanly", () => {
  assert.deepEqual(resolveLegacyInteractionTab("returns"), {
    kind: "redirect",
    href: "/seller/returns",
  });
  assert.deepEqual(
    resolveLegacyInteractionTab("complaints", { selected: "ret-123", status: "DISPUTED" }),
    {
      kind: "redirect",
      href: "/seller/returns?selected=ret-123&status=DISPUTED",
    }
  );
  // Rejects invalid selected/status query values when redirecting
  assert.deepEqual(
    resolveLegacyInteractionTab("khieu-nai", { selected: "../evil", status: "bad status!" }),
    {
      kind: "redirect",
      href: "/seller/returns",
    }
  );
  assert.deepEqual(resolveLegacyInteractionTab("waiting"), {
    kind: "redirect",
    href: "/seller/products?filter=LOW_OOS",
  });
  assert.deepEqual(resolveLegacyInteractionTab("notifications"), {
    kind: "tab",
    tab: "notifications",
  });
  assert.deepEqual(resolveLegacyInteractionTab("reviews"), {
    kind: "tab",
    tab: "reviews",
  });
  assert.deepEqual(resolveLegacyInteractionTab(undefined), {
    kind: "tab",
    tab: "reviews",
  });
});

test("isSellerRouteAllowedWhenSuspended allows only overview, orders, returns, and finance", () => {
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller"), true);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/"), true);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/orders"), true);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/orders/ord-123"), true);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/returns"), true);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/finance"), true);

  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/products"), false);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/promotions"), false);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/profile"), false);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/site"), false);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/chat"), false);
  assert.equal(isSellerRouteAllowedWhenSuspended("/seller/engagement"), false);
});

test("computeSellerNetReceivable deducts all 6 seller costs and prefers server field when present", () => {
  const order = {
    subtotal_vnd: 500_000,
    flash_sale_discount_vnd: 20_000,
    shop_program_discount_vnd: 15_000,
    shop_voucher_discount_vnd: 30_000,
    shop_freeship_discount_vnd: 10_000,
    commission_vnd: 25_000,
    payment_fee_vnd: 12_500,
  };
  assert.equal(computeSellerOrderDeductions(order), 112_500);
  assert.equal(computeSellerNetReceivable(order), 387_500);

  // Server-provided seller_net_receivable_vnd overrides client arithmetic
  assert.equal(
    computeSellerNetReceivable({ ...order, seller_net_receivable_vnd: 390_000 }),
    390_000
  );

  // Floors at 0 VND if deductions exceed subtotal
  assert.equal(computeSellerNetReceivable({ ...order, subtotal_vnd: 50_000 }), 0);
});

test("L-41: computeSellerNetReceivable returns 0 for RETURNED and CANCELLED orders (case-insensitive) and preserves COMPLETED", () => {
  const baseOrder = {
    subtotal_vnd: 500_000,
    flash_sale_discount_vnd: 20_000,
    shop_program_discount_vnd: 15_000,
    shop_voucher_discount_vnd: 30_000,
    shop_freeship_discount_vnd: 10_000,
    commission_vnd: 25_000,
    payment_fee_vnd: 12_500,
  };

  assert.equal(computeSellerNetReceivable({ ...baseOrder, status: "RETURNED" }), 0);
  assert.equal(computeSellerNetReceivable({ ...baseOrder, status: "CANCELLED" }), 0);
  assert.equal(computeSellerNetReceivable({ ...baseOrder, status: "COMPLETED" }), 387_500);
  assert.equal(computeSellerNetReceivable({ ...baseOrder, status: "returned" }), 0);
  assert.equal(computeSellerNetReceivable({ ...baseOrder, status: "cancelled" }), 0);
  assert.equal(
    computeSellerNetReceivable({
      ...baseOrder,
      status: "RETURNED",
      seller_net_receivable_vnd: 387_500,
    }),
    0
  );
  // Partial-return / in-flight non-RETURNED orders remain estimated via subtotal minus deductions
  assert.equal(computeSellerNetReceivable({ ...baseOrder, status: "RETURN_REQUESTED" }), 387_500);
});

test("getSellerOrderStatusMeta, getNextBackendOrderAction, and formatPaymentStatusVi align with real backend order lifecycle", () => {
  // Real backend keeps CONFIRMED when async shipment creation queues/fails (lifecycle.go:852-891)
  const confirmedQueued = getSellerOrderStatusMeta("CONFIRMED", "QUEUED", "");
  assert.equal(confirmedQueued.tone, "warn");
  assert.equal(confirmedQueued.label, "Đang chờ tạo vận đơn");
  assert.equal(getNextBackendOrderAction("CONFIRMED", "", "QUEUED")?.kind, "ship");
  assert.equal(getNextBackendOrderAction("CONFIRMED", "", "QUEUED")?.label, "Thử tạo lại ngay");
  assert.equal(canSellerConfirmOrder("CONFIRMED", "QUEUED"), false);

  const confirmedFailed = getSellerOrderStatusMeta("CONFIRMED", "FAILED", "");
  assert.equal(confirmedFailed.tone, "neg");
  assert.equal(confirmedFailed.label, "Tạo vận đơn thất bại");
  assert.equal(getNextBackendOrderAction("CONFIRMED", "", "FAILED")?.kind, "ship");
  assert.equal(getNextBackendOrderAction("CONFIRMED", "", "FAILED")?.label, "Thử tạo lại ngay");
  assert.equal(canSellerConfirmOrder("CONFIRMED", "FAILED"), false);

  // Normal CONFIRMED uses shared GATEWAY_ORDER_STATUS_LABELS.CONFIRMED
  const confirmedPlain = getSellerOrderStatusMeta("CONFIRMED", "", "");
  assert.equal(confirmedPlain.label, "Đã xác nhận");
  assert.equal(confirmedPlain.description.includes("xác nhận chuẩn bị"), false);
  assert.equal(canSellerConfirmOrder("CONFIRMED", ""), true);
  assert.deepEqual(getNextBackendOrderAction("CONFIRMED", "", ""), {
    kind: "confirm",
    label: "Chuẩn bị hàng",
    shortLabel: "Chuẩn bị hàng",
  });

  // PREPARING async job states
  const queued = getSellerOrderStatusMeta("PREPARING", "QUEUED", "");
  assert.equal(queued.tone, "warn");
  assert.equal(queued.label, "Đang chờ tạo vận đơn");

  const failed = getSellerOrderStatusMeta("PREPARING", "FAILED", "");
  assert.equal(failed.tone, "neg");
  assert.equal(failed.label, "Tạo vận đơn thất bại");

  // Real backend sets PREPARING + tracking_code when shipment created (no READY_TO_SHIP)
  const withTracking = getSellerOrderStatusMeta("PREPARING", "", "GHN-001");
  assert.equal(withTracking.tone, "warn");
  assert.equal(withTracking.label, "Chờ lấy hàng");
  assert.equal(getSellerOrderStatusMeta("PREPARING", "QUEUED", "GHN-001").label, "Chờ lấy hàng");

  assert.equal(getNextBackendOrderAction("PREPARING", "", "")?.label, "Tạo vận đơn");
  assert.equal(getNextBackendOrderAction("PREPARING", "", "FAILED")?.label, "Thử tạo lại ngay");
  assert.equal(getNextBackendOrderAction("PREPARING", "", "QUEUED")?.label, "Thử tạo lại ngay");
  assert.equal(getNextBackendOrderAction("PREPARING", "GHN-001", "QUEUED"), null);

  assert.equal(formatPaymentMethodVi("ZALOPAY"), GATEWAY_PAYMENT_METHOD_LABELS.ZALOPAY);
  assert.equal(formatPaymentMethodVi("VIETQR"), GATEWAY_PAYMENT_METHOD_LABELS.VIETQR);
  assert.equal(formatPaymentMethodVi("COD"), GATEWAY_PAYMENT_METHOD_LABELS.COD);
  assert.equal(PAYMENT_METHOD_TEXT.COD, GATEWAY_PAYMENT_METHOD_LABELS.COD);
  assert.equal(PAYMENT_METHOD_TEXT.VIETQR, GATEWAY_PAYMENT_METHOD_LABELS.VIETQR);
  assert.equal(PAYMENT_METHOD_TEXT.ZALOPAY, GATEWAY_PAYMENT_METHOD_LABELS.ZALOPAY);

  assert.equal(getShopStatusLabel("PENDING").label, "Chờ duyệt");
  assert.equal(getShopStatusLabel("REJECTED").label, "Đã từ chối");
  assert.equal(getShopStatusLabel("SUSPENDED").label, "Tạm khóa");
  assert.equal(getSellerProductStatusMeta("OUT_OF_STOCK").label, "Hết hàng");
  assert.equal(getSellerProductStatusMeta("REJECTED").label, "Đã từ chối");

  // Shared getPaymentStatusInfo semantics for real backend COD & online payment_status
  assert.equal(formatPaymentStatusVi("PENDING", "COD", "CONFIRMED"), "Thu hộ khi giao");
  assert.equal(formatPaymentStatusVi("CANCELLED", "COD", "CANCELLED"), "Không thu hộ");
  assert.equal(formatPaymentStatusVi("PENDING", "COD", "DELIVERED"), "Đã thu hộ COD");
  assert.equal(formatPaymentStatusVi("PENDING", "COD", "RETURN_REQUESTED"), "Đã thu hộ COD");
  assert.equal(formatPaymentStatusVi("COD_PENDING", "COD", "RETURN_REQUESTED"), "Đã thu hộ COD");
  assert.equal(formatPaymentStatusVi("SUCCEEDED", "COD", "RETURNED"), "Đang hoàn tiền");
  assert.equal(formatPaymentStatusVi("CANCELLED", "COD", "RETURNED"), "Không thu hộ");
  assert.equal(formatPaymentStatusVi("REFUNDED", "COD", "RETURNED"), "Đã hoàn tiền");
  assert.equal(formatPaymentStatusVi("SUCCEEDED", "COD", "CONFIRMED"), "Đã thanh toán");
  assert.equal(formatPaymentStatusVi("PENDING", "VIETQR", "PENDING"), "Chờ thanh toán");
  assert.equal(formatPaymentStatusVi("SUCCEEDED", "VIETQR", "CONFIRMED"), "Đã thanh toán");
  assert.equal(formatPaymentStatusVi("EXPIRED", "VIETQR", "CANCELLED"), "Hết hạn thanh toán");
});

test("normalizeSellerShipmentResponse preserves root events & fee_vnd from real gateway GET /api/v1/shipping/shipments/{id}", () => {
  // Real gateway payload shape (handlers_shipping.go:43-59, 90-97, 595-598)
  const gatewayPayload = {
    shipment: {
      shipment_id: "ship-001",
      order_id: "ord-001",
      shop_id: "shop-001",
      carrier_code: "ghn",
      service_code: "STANDARD",
      tracking_code: "GHN-20261125-001",
      label_url: "/api/v1/shipping/labels/GHN-20261125-001",
      status: "DELIVERING",
      fee_vnd: 28000,
      cod_amount_vnd: 338000,
      direction: "FORWARD",
      return_request_id: "",
      redelivery_count: 0,
      created_at: "2026-11-25T08:00:00Z",
      updated_at: "2026-11-25T10:30:00Z",
    },
    events: [
      {
        id: "ev-1",
        shipment_id: "ship-001",
        status: "CREATED",
        raw_status: "ready_to_pick",
        description: "Đã tiếp nhận vận đơn",
        occurred_at: "2026-11-25T08:00:00Z",
      },
      {
        id: "ev-2",
        shipment_id: "ship-001",
        status: "DELIVERING",
        raw_status: "delivering",
        description: "Bưu tá đang giao hàng",
        occurred_at: "2026-11-25T10:30:00Z",
      },
    ],
  };

  const normalized = normalizeSellerShipmentResponse(gatewayPayload);
  assert.ok(normalized.shipment);
  assert.equal(normalized.shipment.id, "ship-001");
  assert.equal(normalized.shipment.fee_vnd, 28000);
  assert.equal(resolveSellerShipmentFeeVnd(normalized.shipment), 28000);
  assert.equal(normalized.events.length, 2);
  assert.equal(normalized.events[1].status, "DELIVERING");
  assert.equal(normalized.events[1].description, "Bưu tá đang giao hàng");
  assert.deepEqual(normalized.shipment.events, normalized.events);

  // Handles null shipment cleanly
  assert.deepEqual(normalizeSellerShipmentResponse({ shipment: null, events: [] }), {
    shipment: null,
    events: [],
  });

  // SellerOrderDetailClient wires root events, fee_vnd helper, and pollTick loop for QUEUED polling
  const detailSrc = readFileSync(resolve(__dirname, "SellerOrderDetailClient.tsx"), "utf8");
  assert.ok(detailSrc.includes("initialShipmentEvents"), "must accept initialShipmentEvents prop");
  assert.ok(detailSrc.includes("resolveSellerShipmentFeeVnd"), "must read fee_vnd via helper");
  assert.ok(
    detailSrc.includes("setPollTick") &&
      detailSrc.includes("[isShipmentQueued, reloadDetail, pollTick]"),
    "QUEUED polling effect must re-trigger via pollTick"
  );
});

test("extractSellerUnreadChatCount reads gateway total_unread and SellerLayout uses loadSellerShell (/api/v1/seller/shell)", () => {
  // Real gateway GET /api/v1/seller/chat/conversations?page=1&page_size=1 response (handlers_chat.go:872-878)
  assert.equal(
    extractSellerUnreadChatCount({
      items: [{ id: "conv-1", unread_count: 2 }],
      total: 12,
      total_unread: 7,
      page: 1,
      page_size: 1,
    }),
    7
  );
  // Zero total_unread overrides stale/empty items
  assert.equal(
    extractSellerUnreadChatCount({
      items: [],
      total: 0,
      total_unread: 0,
      page: 1,
      page_size: 1,
    }),
    0
  );
  // Falls back to summing items when total_unread is absent
  assert.equal(
    extractSellerUnreadChatCount({
      items: [{ unread_count: 3 }, { unread_count: 1 }],
    }),
    4
  );

  const layoutSrc = readFileSync(resolve(__dirname, "../../app/(seller)/layout.tsx"), "utf8");
  assert.ok(
    layoutSrc.includes("loadSellerShell"),
    "SellerLayout must load aggregated shell data via loadSellerShell (/api/v1/seller/shell)"
  );
  assert.equal(
    layoutSrc.includes("/api/v1/chat/conversations"),
    false,
    "SellerLayout must not query unscoped /api/v1/chat/conversations"
  );
  assert.equal(
    layoutSrc.includes('role: "seller"'),
    false,
    "SellerLayout must not pass ignored query param role=seller"
  );
});

test("Item 31: seller status and payment method helpers localize extended enums and never leak raw codes", () => {
  assert.equal(getSellerOrderStatusMeta("PAID").label, "Đã thanh toán");
  assert.equal(getSellerOrderStatusMeta("RETURN_APPROVED").label, "Đã duyệt trả hàng/hoàn tiền");
  assert.equal(getSellerOrderStatusMeta("RETURN_REJECTED").label, "Từ chối trả hàng/hoàn tiền");
  assert.equal(getSellerOrderStatusMeta("RETURNING").label, "Đang hoàn hàng");
  assert.equal(getSellerOrderStatusMeta("EXPIRED").label, "Hết hạn thanh toán");
  assert.equal(getSellerOrderStatusMeta("PAYMENT_FAILED").label, "Thanh toán thất bại");
  assert.equal(getSellerOrderStatusMeta("UNKNOWN_ORDER_ENUM").label, "Không xác định");

  assert.equal(getSellerProductStatusMeta("DRAFT").label, "Bản nháp");
  assert.equal(getSellerProductStatusMeta("SUSPENDED").label, "Tạm khóa");
  assert.equal(getSellerProductStatusMeta("UNKNOWN_PRODUCT_ENUM").label, "Đang cập nhật");
  assert.equal(getShopStatusLabel("UNKNOWN_SHOP_ENUM").label, "Đang xử lý");

  assert.equal(formatPaymentMethodVi("MOMO"), "Ví MoMo");
  assert.equal(formatPaymentMethodVi("VNPAY"), "VNPay");
  assert.equal(formatPaymentMethodVi("BANK_TRANSFER"), "Chuyển khoản ngân hàng");
  assert.equal(formatPaymentMethodVi("WALLET"), "Ví điện tử");
  assert.equal(formatPaymentMethodVi("UNKNOWN_PAY_METHOD"), "Khác");

  assert.equal(
    getOrderStatusMeta("ORDER_STATUS_RETURN_APPROVED").label,
    "Đã duyệt trả hàng/hoàn tiền"
  );
  assert.equal(getOrderStatusMeta("UNKNOWN_ORDER_ENUM").label, "Không xác định");
  assert.equal(getShopStatusMeta("UNKNOWN_SHOP_ENUM").label, "Không xác định");
  assert.equal(getProductStatusMeta("UNKNOWN_PRODUCT_ENUM").label, "Không xác định");
  assert.equal(getDiscountProgramStatusMeta("ACTIVE").label, "Đang diễn ra");
  assert.equal(getDiscountProgramStatusMeta("UNKNOWN_PROGRAM_ENUM").label, "Không xác định");
  assert.equal(getFlashItemStatusMeta("PENDING").label, "Chờ duyệt");
  assert.equal(getFlashItemStatusMeta("UNKNOWN_FLASH_ENUM").label, "Không xác định");
  assert.equal(getBankAccountStatusMeta("PENDING_ADMIN_REVIEW").label, "Chờ duyệt");
  assert.equal(getBankAccountStatusMeta("UNKNOWN_BANK_ENUM").label, "Chờ cập nhật");
});

test("qa-ops3-04: seller voucher & shop discount program updates omit unchanged timestamps via shared helper and include changed ones", () => {
  // Exact scenario from qa-ops3-04: used shop voucher BACHDANG20 has non-zero seconds in ends_at
  const usedVoucher = {
    id: "ce9d496b-064b-4a25-bdf3-7b117c0fdc1e",
    used_count: 3,
    quota: 120,
    budget_vnd: 0,
    starts_at: "2026-11-01T00:59:23Z",
    ends_at: "2027-01-01T00:59:23Z",
  };
  const displayedStart = isoToVnLocalInput(usedVoucher.starts_at); // "2026-11-01T07:59"
  const displayedEnd = isoToVnLocalInput(usedVoucher.ends_at); // "2027-01-01T07:59"
  assert.equal(displayedStart, "2026-11-01T07:59");
  assert.equal(displayedEnd, "2027-01-01T07:59");
  assert.equal(resolveSubmitVnDatetimeLocal(displayedEnd, usedVoucher.ends_at), undefined);

  // 1. Used voucher: only bump quota 120 -> 121 without touching ends_at -> MUST omit ends_at & starts_at
  const unchangedUsed = buildSellerVoucherUpdatePayload(
    {
      name: "Giảm 20.000₫ Xưởng Dệt Bạch Đằng",
      discountType: "FIXED",
      value: 20000,
      maxDiscountVnd: 0,
      minOrderVnd: 150000,
      quota: 121,
      perUserLimit: 1,
      budgetVnd: 0,
      startsAtLocal: displayedStart,
      endsAtLocal: displayedEnd,
    },
    usedVoucher
  );
  assert.equal(unchangedUsed.ok, true);
  if (unchangedUsed.ok) {
    assert.deepEqual(unchangedUsed.payload, {
      name: "Giảm 20.000₫ Xưởng Dệt Bạch Đằng",
      quota: 121,
      budget_vnd: 0,
    });
    assert.equal("ends_at" in unchangedUsed.payload, false);
    assert.equal("starts_at" in unchangedUsed.payload, false);
  }

  // 2. Used voucher: user extends ends_at -> MUST send updated UTC ISO ends_at (still omits starts_at)
  const extendedUsed = buildSellerVoucherUpdatePayload(
    {
      name: "Giảm 20.000₫ Xưởng Dệt Bạch Đằng",
      discountType: "FIXED",
      value: 20000,
      maxDiscountVnd: 0,
      minOrderVnd: 150000,
      quota: 121,
      perUserLimit: 1,
      budgetVnd: 0,
      startsAtLocal: displayedStart,
      endsAtLocal: "2027-01-02T07:59",
    },
    usedVoucher
  );
  assert.equal(extendedUsed.ok, true);
  if (extendedUsed.ok) {
    assert.equal(extendedUsed.payload.ends_at, "2027-01-02T00:59:00.000Z");
    assert.equal("starts_at" in extendedUsed.payload, false);
  }

  // 3. Used voucher: user tries to shorten ends_at -> rejected client-side
  const shortenedUsed = buildSellerVoucherUpdatePayload(
    {
      name: "Giảm 20.000₫ Xưởng Dệt Bạch Đằng",
      discountType: "FIXED",
      value: 20000,
      maxDiscountVnd: 0,
      minOrderVnd: 150000,
      quota: 120,
      perUserLimit: 1,
      budgetVnd: 0,
      startsAtLocal: displayedStart,
      endsAtLocal: "2026-12-31T07:59",
    },
    usedVoucher
  );
  assert.equal(shortenedUsed.ok, false);

  // 4. Unused voucher: unchanged timestamps omitted; modified starts_at/ends_at included
  const unusedVoucher = {
    id: "v-unused",
    used_count: 0,
    quota: 50,
    budget_vnd: 1000000,
    starts_at: "2026-12-10T01:30:45Z",
    ends_at: "2026-12-20T16:59:59Z",
  };
  const unusedUnchanged = buildSellerVoucherUpdatePayload(
    {
      name: "Mã mới đổi tên",
      discountType: "PERCENT",
      value: 15,
      maxDiscountVnd: 50000,
      minOrderVnd: 200000,
      quota: 60,
      perUserLimit: 2,
      budgetVnd: 1500000,
      startsAtLocal: isoToVnLocalInput(unusedVoucher.starts_at),
      endsAtLocal: isoToVnLocalInput(unusedVoucher.ends_at),
    },
    unusedVoucher
  );
  assert.equal(unusedUnchanged.ok, true);
  if (unusedUnchanged.ok) {
    assert.equal("starts_at" in unusedUnchanged.payload, false);
    assert.equal("ends_at" in unusedUnchanged.payload, false);
    assert.equal(unusedUnchanged.payload.discount_percent, 15);
    assert.equal(unusedUnchanged.payload.value_vnd, 0);
  }

  const unusedChanged = buildSellerVoucherUpdatePayload(
    {
      name: "Mã mới đổi lịch",
      discountType: "FIXED",
      value: 25000,
      maxDiscountVnd: 99999,
      minOrderVnd: 200000,
      quota: 60,
      perUserLimit: 2,
      budgetVnd: 1500000,
      startsAtLocal: "2026-12-11T09:00",
      endsAtLocal: "2026-12-25T23:59",
    },
    unusedVoucher
  );
  assert.equal(unusedChanged.ok, true);
  if (unusedChanged.ok) {
    assert.equal(unusedChanged.payload.starts_at, "2026-12-11T02:00:00.000Z");
    assert.equal(unusedChanged.payload.ends_at, "2026-12-25T16:59:00.000Z");
    assert.equal(unusedChanged.payload.max_discount_vnd, 0);
  }

  // 5. Active shop discount program with non-zero seconds: editing name/items/ends_at omits unchanged starts_at
  const activeProgram = {
    id: "prog-1",
    status: "ACTIVE",
    starts_at: "2026-12-01T02:15:37Z",
    ends_at: "2026-12-31T16:59:59Z",
  };
  const progItems = [{ sku_id: "sku-1", discounted_price_vnd: 120000, per_user_limit: 2 }];
  const progRenameOnly = buildSellerDiscountProgramUpdatePayload(
    {
      name: "Ưu đãi mùa đông mới",
      startsAtLocal: isoToVnLocalInput(activeProgram.starts_at),
      endsAtLocal: isoToVnLocalInput(activeProgram.ends_at),
      items: progItems,
    },
    activeProgram
  );
  assert.equal(progRenameOnly.ok, true);
  if (progRenameOnly.ok) {
    assert.equal("starts_at" in progRenameOnly.payload, false);
    assert.equal("ends_at" in progRenameOnly.payload, false);
    assert.equal(progRenameOnly.payload.name, "Ưu đãi mùa đông mới");
    assert.equal(progRenameOnly.payload.replace_items, true);
  }

  const progExtendEnd = buildSellerDiscountProgramUpdatePayload(
    {
      name: "Ưu đãi mùa đông kéo dài",
      startsAtLocal: isoToVnLocalInput(activeProgram.starts_at),
      endsAtLocal: "2027-01-05T23:59",
      items: progItems,
    },
    activeProgram
  );
  assert.equal(progExtendEnd.ok, true);
  if (progExtendEnd.ok) {
    assert.equal("starts_at" in progExtendEnd.payload, false);
    assert.equal(progExtendEnd.payload.ends_at, "2027-01-05T16:59:00.000Z");
  }

  // 6. Active shop discount program rejects changing starts_at
  const progChangeActiveStart = buildSellerDiscountProgramUpdatePayload(
    {
      name: "Ưu đãi sửa giờ bắt đầu",
      startsAtLocal: "2026-12-02T09:00",
      endsAtLocal: isoToVnLocalInput(activeProgram.ends_at),
      items: progItems,
    },
    activeProgram
  );
  assert.equal(progChangeActiveStart.ok, false);
});

test("qa-ops3-10: formatDeletedSkuDisplay hides raw 36-char UUIDs for deleted SKUs", () => {
  assert.deepEqual(formatDeletedSkuDisplay("7076482c-8fbf-496f-b5c6-3bb2a1f4ed0b"), {
    productName: "Phân loại đã xóa",
    shortCode: "#7076482c",
  });
  assert.deepEqual(formatDeletedSkuDisplay("BD-AT01-M"), {
    productName: "Phân loại đã xóa",
    shortCode: "BD-AT01-M",
  });
  assert.deepEqual(formatDeletedSkuDisplay(""), {
    productName: "Phân loại đã xóa",
    shortCode: "—",
  });
});

test("manager-18: mobile 390 seller order/return cards keep full order codes, unify Thực nhận/Hoàn labels, and omit dangling separators", () => {
  assert.equal(
    formatSellerMobileCardMeta(["Nguyễn Minh Quân", "TP. Hồ Chí Minh"]),
    "Nguyễn Minh Quân · TP. Hồ Chí Minh"
  );
  assert.equal(formatSellerMobileCardMeta(["Nguyễn Minh Quân", "   ", null]), "Nguyễn Minh Quân");
  assert.equal(formatSellerMobileCardMeta(["", undefined, "Hà Nội"]), "Hà Nội");
  assert.equal(formatSellerMobileCardMeta(["", "   ", null]), "");

  const sellerDir = dirname(fileURLToPath(import.meta.url));
  const ordersSrc = readFileSync(resolve(sellerDir, "SellerOrdersClient.tsx"), "utf8");
  const overviewSrc = readFileSync(resolve(sellerDir, "SellerOverviewClient.tsx"), "utf8");
  const returnsSrc = readFileSync(resolve(sellerDir, "SellerReturnsClient.tsx"), "utf8");

  // None of the 3 mobile card lists should pass order_code into IndexRowCard's truncated header
  assert.equal(ordersSrc.includes("<IndexRowCard"), false);
  assert.equal(overviewSrc.includes("<IndexRowCard"), false);
  assert.equal(returnsSrc.includes("<IndexRowCard"), false);

  // Orders & Overview unify to Thực nhận using computeSellerNetReceivable
  assert.ok(ordersSrc.includes("Thực nhận:"));
  assert.ok(overviewSrc.includes("computeSellerNetReceivable("));
  assert.ok(overviewSrc.includes("Thực nhận:"));

  // Returns mobile card labels Hoàn: without inline `·` next to Money
  assert.ok(returnsSrc.includes("Hoàn:"));
});

test("qa-order4-10: countSellerGmvOrders matches SQL GMV filter (excludes PENDING, CANCELLED, RETURNED)", () => {
  // Real bep-nho-tien-ich case: 13 total orders, 5 cancelled => 8 valid GMV orders
  assert.equal(
    countSellerGmvOrders({
      total_orders: 13,
      cancelled_orders: 5,
      returned_orders: 0,
      orders_by_status: [
        { status: "CONFIRMED", count: 1 },
        { status: "PREPARING", count: 1 },
        { status: "DELIVERED", count: 1 },
        { status: "COMPLETED", count: 5 },
        { status: "CANCELLED", count: 5 },
      ],
    }),
    8
  );

  // Excludes PENDING, CANCELLED, RETURNED (case-insensitive & proto prefix safe)
  assert.equal(
    countSellerGmvOrders({
      total_orders: 16,
      cancelled_orders: 5,
      returned_orders: 1,
      orders_by_status: [
        { status: "ORDER_STATUS_PENDING", count: 2 },
        { status: "confirmed", count: 3 },
        { status: "SHIPPING", count: 2 },
        { status: "COMPLETED", count: 3 },
        { status: "CANCELLED", count: 5 },
        { status: "RETURNED", count: 1 },
      ],
    }),
    8
  );

  // Fallback when orders_by_status is absent/empty
  assert.equal(
    countSellerGmvOrders({
      total_orders: 176,
      cancelled_orders: 117,
      returned_orders: 4,
      orders_by_status: [],
    }),
    55
  );
});

test("endsWithSentencePunctuation prevents duplicate periods after rejection reasons", () => {
  assert.equal(endsWithSentencePunctuation("x"), false);
  assert.equal(endsWithSentencePunctuation("x."), true);
  assert.equal(endsWithSentencePunctuation("x. "), true);
  assert.equal(endsWithSentencePunctuation("x…"), true);
  assert.equal(endsWithSentencePunctuation("x!"), true);
  assert.equal(endsWithSentencePunctuation("x?"), true);
  assert.equal(endsWithSentencePunctuation(""), false);
  assert.equal(endsWithSentencePunctuation("   "), false);

  const productFormSrc = readFileSync(resolve(__dirname, "ProductFormView.tsx"), "utf8");
  assert.equal(
    productFormSrc.includes("</strong>. Chỉnh sửa"),
    false,
    "ProductFormView must not unconditionally append a period after rejection_reason"
  );
  assert.ok(
    productFormSrc.includes("endsWithSentencePunctuation("),
    "ProductFormView must guard the trailing period with endsWithSentencePunctuation"
  );
});

test("buildCarrierSelectOptions only offers the carrier and service the buyer chose", () => {
  const codes = (order) =>
    buildCarrierSelectOptions(order).map((c) => [
      c.carrierCode,
      c.services.map((s) => s.serviceCode),
    ]);

  assert.deepEqual(codes({ carrier_code: "mock_express", service_code: "STANDARD" }), [
    ["mock_express", ["STANDARD"]],
  ]);
  assert.deepEqual(codes({ carrier_code: "GHN", service_code: "express" }), [["ghn", ["EXPRESS"]]]);
  assert.deepEqual(codes({ carrier_code: "ghtk", service_code: "ROAD" }), [["ghtk", ["ROAD"]]]);
  assert.deepEqual(codes({ carrier_code: "mock_express", service_code: "" }), [
    ["mock_express", ["STANDARD", "FAST"]],
  ]);

  // order-service lets the seller choose when the buyer had no carrier or only a fallback quote.
  const all = CARRIER_OPTIONS.map((c) => c.carrierCode);
  assert.deepEqual(
    codes({ carrier_code: "", service_code: "" }).map(([c]) => c),
    all
  );
  assert.deepEqual(
    codes({ carrier_code: "fallback", service_code: "STANDARD" }).map(([c]) => c),
    [...all, "fallback"]
  );
});
