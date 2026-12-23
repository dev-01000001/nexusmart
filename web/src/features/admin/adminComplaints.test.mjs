// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/adminComplaints.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatAdminOrderPaymentDisplay,
  getAccountTypeLabelVi,
  getActorRoleLabelVi,
  getAdminOrderStatusMeta,
  getProductReviewStatusMeta,
  getReconItemStatusMeta,
  getSearchReindexStatusMeta,
} from "./adminApiTypes.ts";
import {
  formatApprovalActorDisplay,
  formatUserActivityEventType,
  getAdminAuditTargetTypeLabel,
  getAdminOrderStatusMeta as getAdminOrderStatusMetaFromTypes,
  getAdminProductStatusMeta,
  getAdminRefundStatusMeta,
  getAdminReturnStatusMeta,
  getAdminShopStatusMeta,
  getAdminUserStatusMeta,
  isAdminRefundManuallySettleable,
} from "./types.ts";
import { getAdminAuditActionLabelVi } from "./AdminAuditHelpers.ts";
import { USER_ROLE_LABELS } from "../../lib/admin-rbac.ts";
import { GATEWAY_ORDER_STATUS_LABELS } from "../../lib/format.ts";
import { localVnInputToIso } from "./adminMeta.ts";
import {
  canModifyUserAccount,
  formatCommissionBps,
  getComplaintResolutionLabelVi,
  getComplaintStatusMeta,
  getVoucherScopeMeta,
  isComplaintResolved,
  normalizeComplaint,
  normalizeComplaintsListResponse,
  slugifyCategoryName,
  validateAdminVoucherInput,
  validateCategoryInput,
  validateComplaintResolution,
} from "./adminComplaintsTypes.ts";

test("normalizeComplaint sanitizes evidence photo URLs and maps gateway complaintDTO fields", () => {
  const c = normalizeComplaint({
    id: "cmp-9f8e7d6c-1234",
    return_request_id: "ret-1",
    order_id: "ord-aabbccdd",
    buyer_id: "usr-buyer-01",
    shop_id: "shop-01",
    reason: "Áo nhận được bị rách đường chỉ ở vai phải",
    evidence_urls: [
      "https://cdn.nexusmart.vn/evidence/photo-1.jpg",
      "/uploads/return-proof.png",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://insecure.example.com/img.jpg",
      "//protocol-relative.evil/x.png",
    ],
    status: "OPEN",
    resolution: "",
    admin_note: "",
    resolved_by: "",
    created_at: "2026-11-21T08:30:00Z",
    resolved_at: "",
  });

  assert.equal(c.id, "cmp-9f8e7d6c-1234");
  assert.equal(c.complaint_code, "KN-CMP-9F8E");
  assert.equal(c.order_code, "DH-ORD-AABB");
  assert.equal(c.buyer_name, "Khách hàng usr-buye");
  assert.equal(c.shop_name, "Cửa hàng shop-01");
  assert.equal(c.status, "OPEN");
  assert.equal(c.buyer_reason, "Áo nhận được bị rách đường chỉ ở vai phải");
  assert.deepEqual(c.evidence_urls, [
    "https://cdn.nexusmart.vn/evidence/photo-1.jpg",
    "/uploads/return-proof.png",
  ]);
});

test("normalizeComplaintsListResponse reads gateway `items` strictly without dual-key fallback", () => {
  const fromItems = normalizeComplaintsListResponse({
    items: [
      {
        id: "cmp-1",
        return_request_id: "ret-1",
        order_id: "ord-1",
        buyer_id: "buyer-1",
        shop_id: "shop-42",
        reason: "Defective item",
        evidence_urls: [],
        status: "RESOLVED",
        resolution: "REFUND",
        admin_note: "Approved in buyer favor",
        resolved_by: "admin-1",
        created_at: "2026-11-21T08:30:00Z",
        resolved_at: "2026-11-21T09:00:00Z",
      },
    ],
    page: 1,
    page_size: 20,
    total: 1,
  });
  assert.equal(fromItems.total, 1);
  assert.equal(fromItems.items.length, 1);
  assert.equal(fromItems.items[0].resolution, "REFUND");
  assert.equal(fromItems.items[0].resolution_note, "Approved in buyer favor");

  // Legacy `complaints` key must NOT be read as a fallback.
  const wrongKey = normalizeComplaintsListResponse({
    complaints: [{ id: "KN-101", status: "OPEN" }],
    total: 1,
  });
  assert.deepEqual(wrongKey.items, []);
});

test("getComplaintStatusMeta and resolution state helpers return Vietnamese labels & tones", () => {
  assert.deepEqual(getComplaintStatusMeta("OPEN"), { label: "Chờ xử lý", tone: "warning" });
  assert.deepEqual(getComplaintStatusMeta("RESOLVED"), {
    label: "Đã giải quyết",
    tone: "positive",
  });
  assert.deepEqual(getComplaintStatusMeta("DISMISSED"), {
    label: "Đã bác khiếu nại",
    tone: "negative",
  });

  assert.equal(isComplaintResolved("OPEN"), false);
  assert.equal(isComplaintResolved("RESOLVED"), true);
  assert.equal(isComplaintResolved("DISMISSED"), true);

  assert.equal(getComplaintResolutionLabelVi("REFUND"), "Hoàn tiền cho khách hàng");
  assert.equal(getComplaintResolutionLabelVi("REPLACE"), "Đổi sản phẩm thay thế");
  assert.equal(getComplaintResolutionLabelVi("DISMISS"), "Bác khiếu nại");
});

test("validateComplaintResolution enforces gateway {resolution, note, require_return_shipping} contract", () => {
  const immediateRefund = validateComplaintResolution({
    resolution: "REFUND",
    note: "Ảnh mở hộp xác nhận sản phẩm rách từ trước khi giao.",
    require_return_shipping: false,
  });
  assert.equal(immediateRefund.ok, true);
  if (immediateRefund.ok) {
    assert.deepEqual(immediateRefund.value, {
      resolution: "REFUND",
      note: "Ảnh mở hộp xác nhận sản phẩm rách từ trước khi giao.",
      require_return_shipping: false,
    });
  }

  const returnThenRefund = validateComplaintResolution({
    resolution: "refund",
    note: "Người mua cần gửi trả hàng trước khi hoàn tiền.",
    require_return_shipping: true,
  });
  assert.equal(returnThenRefund.ok, true);
  if (returnThenRefund.ok) {
    assert.deepEqual(returnThenRefund.value, {
      resolution: "REFUND",
      note: "Người mua cần gửi trả hàng trước khi hoàn tiền.",
      require_return_shipping: true,
    });
  }

  const replace = validateComplaintResolution({
    resolution: "REPLACE",
    note: "Đổi sản phẩm mới đúng kích cỡ đã đặt.",
    require_return_shipping: true,
  });
  assert.equal(replace.ok, true);
  if (replace.ok) {
    assert.deepEqual(replace.value, {
      resolution: "REPLACE",
      note: "Đổi sản phẩm mới đúng kích cỡ đã đặt.",
      require_return_shipping: true,
    });
  }

  const dismiss = validateComplaintResolution({
    resolution: "DISMISS",
    note: "Bằng chứng không đủ cơ sở để chấp thuận khiếu nại.",
    require_return_shipping: true,
  });
  assert.equal(dismiss.ok, true);
  if (dismiss.ok) {
    assert.deepEqual(dismiss.value, {
      resolution: "DISMISS",
      note: "Bằng chứng không đủ cơ sở để chấp thuận khiếu nại.",
      require_return_shipping: false,
    });
  }

  // Unsupported / legacy decisions & dual-key `decision` must be rejected.
  for (const invalidInput of [
    { resolution: "PARTIAL_REFUND", note: "Không hỗ trợ hoàn một phần trên gateway." },
    { resolution: "REFUND_BUYER", note: "Legacy enum không được hỗ trợ." },
    { resolution: "APPROVE_RETURN", note: "Legacy enum không được hỗ trợ." },
    { resolution: "REJECT_COMPLAINT", note: "Legacy enum không được hỗ trợ." },
    { decision: "DISMISS", note: "Không dùng khóa decision cũ." },
    { resolution: "FREE_MONEY", note: "Quyết định không có trong danh sách hợp lệ." },
  ]) {
    const res = validateComplaintResolution(invalidInput);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "INVALID_RESOLUTION");
  }

  const badReturnFlag = validateComplaintResolution({
    resolution: "REFUND",
    note: "Kiểm tra kiểu boolean của require_return_shipping.",
    require_return_shipping: "yes",
  });
  assert.equal(badReturnFlag.ok, false);
  if (!badReturnFlag.ok) assert.equal(badReturnFlag.code, "INVALID_RETURN_SHIPPING");

  const shortNote = validateComplaintResolution({
    resolution: "DISMISS",
    note: "Ok",
  });
  assert.equal(shortNote.ok, false);
  if (!shortNote.ok) assert.equal(shortNote.code, "NOTE_TOO_SHORT");
});

test("formatCommissionBps formats basis points as Vietnamese percentage strings", () => {
  assert.equal(formatCommissionBps(0), "0,00%");
  assert.equal(formatCommissionBps(500), "5,00%");
  assert.equal(formatCommissionBps(1250), "12,50%");
  assert.equal(formatCommissionBps(5000), "50,00%");
  assert.equal(formatCommissionBps(-200), "0,00%");
  assert.equal(formatCommissionBps(Number.NaN), "0,00%");
});

test("validateCategoryInput and slugifyCategoryName validate category creation and fee bounds", () => {
  assert.equal(slugifyCategoryName("Áo Thun Đồng Phục Đẹp"), "ao-thun-dong-phuc-dep");

  const ok = validateCategoryInput({
    name: "Áo khoác gió",
    slug: "ao-khoac-gio",
    parent_id: "cat-root-1",
    commission_rate_bps: 650,
    sort_order: 3,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.value, {
      name: "Áo khoác gió",
      slug: "ao-khoac-gio",
      parent_id: "cat-root-1",
      commission_rate_bps: 650,
      sort_order: 3,
    });
  }

  const maxEdge = validateCategoryInput({
    name: "Hàng cao cấp",
    slug: "hang-cao-cap",
    commission_rate_bps: 5000,
  });
  assert.equal(maxEdge.ok, true);
  if (maxEdge.ok) assert.equal(maxEdge.value.sort_order, 0);

  const tooHighBps = validateCategoryInput({
    name: "Danh mục vượt trần",
    slug: "vuot-tran",
    commission_rate_bps: 5001,
  });
  assert.equal(tooHighBps.ok, false);
  if (!tooHighBps.ok) assert.equal(tooHighBps.code, "INVALID_COMMISSION_BPS");

  const floatBps = validateCategoryInput({
    name: "Danh mục lẻ",
    slug: "danh-muc-le",
    commission_rate_bps: 500.5,
  });
  assert.equal(floatBps.ok, false);

  const badSlug = validateCategoryInput({
    name: "Áo sơ mi",
    slug: "Áo Sơ Mi!",
    commission_rate_bps: 400,
  });
  assert.equal(badSlug.ok, false);
  if (!badSlug.ok) assert.equal(badSlug.code, "INVALID_CATEGORY_SLUG");

  const negativeSort = validateCategoryInput({
    name: "Áo sơ mi",
    slug: "ao-so-mi",
    commission_rate_bps: 400,
    sort_order: -1,
  });
  assert.equal(negativeSort.ok, false);
});

test("validateAdminVoucherInput validates PLATFORM and FREESHIP integer-VND vouchers", () => {
  const fixedPlatform = validateAdminVoucherInput({
    code: "nexus50k",
    name: "Giảm 50.000đ đơn từ 300.000đ",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 50000,
    min_order_vnd: 300000,
    quota: 1000,
    per_user_limit: 2,
    budget_vnd: 50000000,
    starts_at: "2026-11-21T00:00:00Z",
    ends_at: "2026-12-01T23:59:59Z",
  });
  assert.equal(fixedPlatform.ok, true);
  if (fixedPlatform.ok) {
    assert.equal(fixedPlatform.value.code, "NEXUS50K");
    assert.equal(fixedPlatform.value.value_vnd, 50000);
    assert.equal(fixedPlatform.value.scope, "PLATFORM");
  }

  const percentFreeship = validateAdminVoucherInput({
    code: "FREESHIP20",
    name: "Giảm 20% phí vận chuyển tối đa 25.000đ",
    scope: "FREESHIP",
    discount_type: "PERCENT",
    discount_percent: 20,
    max_discount_vnd: 25000,
    min_order_vnd: 99000,
    quota: 500,
    per_user_limit: 1,
    starts_at: "2026-11-21T00:00:00Z",
    ends_at: "2026-11-30T23:59:59Z",
  });
  assert.equal(percentFreeship.ok, true);
  if (percentFreeship.ok) {
    assert.equal(percentFreeship.value.discount_percent, 20);
    assert.equal(percentFreeship.value.max_discount_vnd, 25000);
  }

  const rejectedShopScope = validateAdminVoucherInput({
    code: "SHOP10K",
    name: "Voucher riêng của shop",
    scope: "SHOP",
    discount_type: "FIXED",
    value_vnd: 10000,
    quota: 100,
    starts_at: "2026-11-21T00:00:00Z",
    ends_at: "2026-11-25T00:00:00Z",
  });
  assert.equal(rejectedShopScope.ok, false);
  if (!rejectedShopScope.ok) assert.equal(rejectedShopScope.code, "INVALID_VOUCHER_SCOPE");

  const floatVnd = validateAdminVoucherInput({
    code: "FLOAT10",
    name: "Sai định dạng VND",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 10000.25,
    quota: 100,
    starts_at: "2026-11-21T00:00:00Z",
    ends_at: "2026-11-25T00:00:00Z",
  });
  assert.equal(floatVnd.ok, false);
  if (!floatVnd.ok) assert.equal(floatVnd.code, "INVALID_VALUE_VND");

  const percentWithoutCap = validateAdminVoucherInput({
    code: "PCTNOCAP",
    name: "Thiếu trần giảm tối đa",
    scope: "PLATFORM",
    discount_type: "PERCENT",
    discount_percent: 15,
    max_discount_vnd: 0,
    quota: 50,
    starts_at: "2026-11-21T00:00:00Z",
    ends_at: "2026-11-25T00:00:00Z",
  });
  assert.equal(percentWithoutCap.ok, false);
  if (!percentWithoutCap.ok) assert.equal(percentWithoutCap.code, "INVALID_MAX_DISCOUNT_VND");

  const invertedWindow = validateAdminVoucherInput({
    code: "BADTIME",
    name: "Hết hạn trước khi bắt đầu",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 20000,
    quota: 50,
    starts_at: "2026-11-25T00:00:00Z",
    ends_at: "2026-11-21T00:00:00Z",
  });
  assert.equal(invertedWindow.ok, false);
  if (!invertedWindow.ok) assert.equal(invertedWindow.code, "INVALID_VOUCHER_WINDOW");

  const perUserExceedsQuota = validateAdminVoucherInput({
    code: "LIMITERR",
    name: "Giới hạn mỗi người vượt tổng lượt",
    scope: "FREESHIP",
    discount_type: "FIXED",
    value_vnd: 15000,
    quota: 5,
    per_user_limit: 10,
    starts_at: "2026-11-21T00:00:00Z",
    ends_at: "2026-11-25T00:00:00Z",
  });
  assert.equal(perUserExceedsQuota.ok, false);
  if (!perUserExceedsQuota.ok) assert.equal(perUserExceedsQuota.code, "INVALID_PER_USER_LIMIT");
});

test("canModifyUserAccount blocks self-lock and self-role edits while permitting other accounts", () => {
  const selfStatus = canModifyUserAccount("usr-admin-1", "usr-admin-1", "status");
  assert.equal(selfStatus.allowed, false);
  assert.ok(selfStatus.reason && selfStatus.reason.includes("tự khóa"));

  const selfRole = canModifyUserAccount("usr-admin-1", "usr-admin-1", "role");
  assert.equal(selfRole.allowed, false);
  assert.ok(selfRole.reason && selfRole.reason.includes("vai trò"));

  const emptyTarget = canModifyUserAccount("usr-admin-1", "  ", "status");
  assert.equal(emptyTarget.allowed, false);

  const otherUser = canModifyUserAccount("usr-admin-1", "usr-buyer-99", "status");
  assert.deepEqual(otherUser, { allowed: true });
});

test("getAdminOrderStatusMeta localizes every proto OrderStatus enum value into Vietnamese and matches GATEWAY_ORDER_STATUS_LABELS", () => {
  const expected = {
    PENDING: { label: "Chờ thanh toán", tone: "warning" },
    CONFIRMED: { label: "Đã xác nhận", tone: "warning" },
    PREPARING: { label: "Đang chuẩn bị", tone: "neutral" },
    SHIPPING: { label: "Đang giao", tone: "neutral" },
    DELIVERED: { label: "Đã giao", tone: "positive" },
    COMPLETED: { label: "Hoàn tất", tone: "positive" },
    CANCELLED: { label: "Đã hủy", tone: "negative" },
    RETURN_REQUESTED: { label: "Yêu cầu trả hàng/hoàn tiền", tone: "warning" },
    RETURN_APPROVED: { label: "Đã duyệt trả hàng", tone: "warning" },
    RETURN_REJECTED: { label: "Từ chối trả hàng", tone: "negative" },
    RETURNING: { label: "Đang hoàn hàng", tone: "warning" },
    RETURNED: { label: "Trả hàng/Hoàn tiền", tone: "negative" },
    REFUNDED: { label: "Đã hoàn tiền", tone: "positive" },
    UNSPECIFIED: { label: "Đang xử lý", tone: "neutral" },
  };

  for (const [code, want] of Object.entries(expected)) {
    assert.deepEqual(getAdminOrderStatusMeta(code), want, `status ${code}`);
    assert.deepEqual(
      getAdminOrderStatusMeta(`ORDER_STATUS_${code}`),
      want,
      `prefixed ORDER_STATUS_${code}`
    );
    assert.deepEqual(
      getAdminOrderStatusMetaFromTypes(code),
      want,
      `types.ts getAdminOrderStatusMeta(${code}) must share canonical mapping`
    );
  }

  for (const [code, canonicalLabel] of Object.entries(GATEWAY_ORDER_STATUS_LABELS)) {
    assert.equal(
      getAdminOrderStatusMeta(code).label,
      canonicalLabel,
      `status ${code} must match GATEWAY_ORDER_STATUS_LABELS`
    );
  }

  assert.deepEqual(getAdminOrderStatusMeta("return_rejected"), {
    label: "Từ chối trả hàng",
    tone: "negative",
  });
  assert.deepEqual(getAdminOrderStatusMeta(""), { label: "Đang xử lý", tone: "neutral" });
});

test("formatAdminOrderPaymentDisplay renders Vietnamese COD and online payment labels using shared getPaymentStatusInfo", () => {
  // Real gateway JSON order shapes after main + phase-0b merge:
  // New COD order has status=CONFIRMED, payment_method=COD, payment_status=PENDING
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "CONFIRMED",
      payment_method: "COD",
      payment_status: "PENDING",
    }),
    "Thanh toán khi nhận hàng (COD) (Thu hộ khi giao)"
  );

  // Cancelled COD order has status=CANCELLED, payment_status=CANCELLED
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "CANCELLED",
      payment_method: "COD",
      payment_status: "CANCELLED",
    }),
    "Thanh toán khi nhận hàng (COD) (Không thu hộ)"
  );

  // Delivered COD order
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "DELIVERED",
      payment_method: "COD",
      payment_status: "PENDING",
    }),
    "Thanh toán khi nhận hàng (COD) (Đã thu hộ COD)"
  );

  // COD RETURN_REQUESTED (already delivered & collected) and RETURNED states
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "RETURN_REQUESTED",
      payment_method: "COD",
      payment_status: "PENDING",
    }),
    "Thanh toán khi nhận hàng (COD) (Đã thu hộ COD)"
  );
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "RETURNED",
      payment_method: "COD",
      payment_status: "SUCCEEDED",
    }),
    "Thanh toán khi nhận hàng (COD) (Đang hoàn tiền)"
  );
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "RETURNED",
      payment_method: "COD",
      payment_status: "CANCELLED",
    }),
    "Thanh toán khi nhận hàng (COD) (Không thu hộ)"
  );
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "RETURNED",
      payment_method: "COD",
      payment_status: "REFUNDED",
    }),
    "Thanh toán khi nhận hàng (COD) (Đã hoàn tiền)"
  );

  // VietQR pending & paid
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "PENDING",
      payment_method: "VIETQR",
      payment_status: "PENDING",
    }),
    "Chuyển khoản VietQR (Chờ thanh toán)"
  );
  assert.equal(
    formatAdminOrderPaymentDisplay({
      status: "CONFIRMED",
      payment_method: "VIETQR",
      payment_status: "SUCCEEDED",
    }),
    "Chuyển khoản VietQR (Đã thanh toán)"
  );
});

test("every shared.tableWrap across admin has a paired shared.mobileList so 390px viewports never lose tables", () => {
  const webSrc = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  const roots = [resolve(webSrc, "features/admin"), resolve(webSrc, "app/(admin)")];

  const tsxFiles = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (entry.endsWith(".tsx")) tsxFiles.push(full);
    }
  };
  for (const r of roots) walk(r);

  assert.ok(tsxFiles.length > 0, "expected admin .tsx files");

  const uncovered = [];
  for (const file of tsxFiles) {
    const src = readFileSync(file, "utf8");
    const tableWrapCount = (src.match(/shared\.tableWrap\b/g) ?? []).length;
    const mobileListCount = (src.match(/shared\.mobileList\b/g) ?? []).length;
    if (tableWrapCount !== mobileListCount) {
      uncovered.push({ file, tableWrapCount, mobileListCount });
    }
  }
  assert.deepEqual(
    uncovered,
    [],
    `Found admin files where shared.tableWrap has no paired shared.mobileList: ${JSON.stringify(uncovered)}`
  );
});

test("localVnInputToIso converts UTC+7 datetime-local inputs to UTC ISO timestamps", () => {
  assert.equal(localVnInputToIso("2026-11-25T12:00"), "2026-11-25T05:00:00.000Z");
  assert.equal(localVnInputToIso("2026-11-25T00:30"), "2026-11-24T17:30:00.000Z");
  assert.equal(localVnInputToIso("2026-11-25T23:59:30"), "2026-11-25T16:59:30.000Z");
  assert.equal(localVnInputToIso("  2026-11-25T07:00  "), "2026-11-25T00:00:00.000Z");
  assert.equal(localVnInputToIso(""), "");
  assert.equal(localVnInputToIso("not-a-date"), "");
});

test("getActorRoleLabelVi reuses USER_ROLE_LABELS for all roles and maps unknown codes to Khác", () => {
  for (const [role, expectedLabel] of Object.entries(USER_ROLE_LABELS)) {
    assert.equal(getActorRoleLabelVi(role), expectedLabel, `role ${role}`);
    assert.equal(getActorRoleLabelVi(role.toUpperCase()), expectedLabel, `UPPER ${role}`);
  }
  assert.equal(getActorRoleLabelVi(""), "Hệ thống");
  assert.equal(getActorRoleLabelVi("system"), "Hệ thống");
  assert.equal(getActorRoleLabelVi("unknown_staff_role"), "Khác");

  assert.equal(
    formatApprovalActorDisplay("usr-1", "unknown_role", {
      "usr-1": { full_name: "Nguyễn Văn A" },
    }),
    "Nguyễn Văn A (Khác)"
  );
});

test("canonical admin status helpers match manager decisions and r-status matrix", () => {
  assert.equal(getAdminShopStatusMeta("ACTIVE").label, "Đang hoạt động");
  assert.equal(getAdminShopStatusMeta("REJECTED").label, "Đã từ chối");
  assert.equal(getAdminShopStatusMeta("SUSPENDED").label, "Tạm khóa");
  assert.equal(getAdminUserStatusMeta("SUSPENDED").label, "Tạm khóa");

  assert.equal(getProductReviewStatusMeta("PENDING").label, "Chờ duyệt");
  assert.equal(getProductReviewStatusMeta("APPROVED").label, "Đã duyệt");
  assert.equal(getProductReviewStatusMeta("REJECTED").label, "Đã từ chối");

  assert.equal(getReconItemStatusMeta("MATCHED").label, "Khớp");
  assert.equal(getReconItemStatusMeta("MISSING_LOCAL").label, "Thiếu trên hệ thống");
  assert.equal(getReconItemStatusMeta("MISSING_PROVIDER").label, "Thiếu ở đối tác");

  assert.equal(getSearchReindexStatusMeta("COMPLETED").label, "Hoàn tất");
  assert.equal(getSearchReindexStatusMeta("FAILED").label, "Thất bại");

  assert.equal(getAdminReturnStatusMeta("ESCALATED").label, "Đang khiếu nại");
  assert.equal(getAdminReturnStatusMeta("EVIDENCE_REQUESTED").label, "Cần bổ sung bằng chứng");
  assert.equal(getAdminReturnStatusMeta("PENDING").label, "Chờ cửa hàng phản hồi");
  assert.equal(getAdminReturnStatusMeta("AWAITING_SHIPMENT").label, "Chờ gửi trả hàng");
  assert.equal(getAdminReturnStatusMeta("IN_TRANSIT").label, "Đang vận chuyển hàng trả");

  assert.equal(getAdminRefundStatusMeta("DONE").label, "Đã hoàn tiền");
  assert.equal(getAdminRefundStatusMeta("FAILED").label, "Hoàn tiền thất bại");
  assert.equal(getAdminRefundStatusMeta("PENDING_APPROVAL").label, "Chờ phê duyệt 2 người");
  assert.equal(getAdminRefundStatusMeta("REJECTED").label, "Đã từ chối");
  assert.equal(getAdminRefundStatusMeta("MANUAL_REVIEW").label, "Cần xử lý thủ công");
  assert.equal(
    getAdminRefundStatusMeta("PENDING", { provider_m_refund_id: "zp-1" }).label,
    "Đang hoàn về ví ZaloPay"
  );

  // Item 31: added Vietnamese labels and safe fallbacks (no raw UPPER_SNAKE_CASE enum leaks)
  assert.equal(getAdminOrderStatusMeta("EXPIRED").label, "Hết hạn thanh toán");
  assert.equal(getAdminOrderStatusMeta("PAYMENT_FAILED").label, "Thanh toán thất bại");
  assert.equal(getAdminOrderStatusMeta("UNKNOWN_ORDER_CODE").label, "Đang xử lý");

  assert.equal(getReconItemStatusMeta("ALREADY_RECONCILED").label, "Đã đối soát trước đó");
  assert.equal(getReconItemStatusMeta("NOT_DELIVERED").label, "Chưa giao hàng");
  assert.equal(getReconItemStatusMeta("UNKNOWN_RECON_CODE").label, "Đang kiểm tra");

  assert.equal(getAccountTypeLabelVi("EQUITY"), "Vốn chủ sở hữu");
  assert.equal(getAccountTypeLabelVi("UNKNOWN_ACCOUNT_TYPE"), "Tài khoản sổ cái");
  assert.equal(getAdminAuditTargetTypeLabel("payout"), "Yêu cầu rút tiền");
  assert.equal(getAdminAuditActionLabelVi("UNKNOWN_AUDIT_ACTION"), "Thao tác quản trị");

  assert.equal(getProductReviewStatusMeta("DRAFT").label, "Bản nháp");
  assert.equal(getProductReviewStatusMeta("SUSPENDED").label, "Tạm khóa");
  assert.equal(getProductReviewStatusMeta("UNKNOWN_PRODUCT_CODE").label, "Đang xử lý");

  assert.equal(getAdminShopStatusMeta("UNKNOWN_SHOP_CODE").label, "Không xác định");
  assert.equal(getAdminProductStatusMeta("UNKNOWN_PRODUCT_CODE").label, "Không xác định");
  assert.equal(getAdminUserStatusMeta("SUSPENDED").label, "Tạm khóa");
  assert.equal(getAdminUserStatusMeta("INACTIVE").label, "Ngưng hoạt động");
  assert.equal(getAdminUserStatusMeta("UNKNOWN_USER_CODE").label, "Không xác định");
  assert.equal(formatUserActivityEventType("UNKNOWN_EVENT_TYPE"), "Hoạt động tài khoản");
  assert.equal(getVoucherScopeMeta("UNKNOWN_SCOPE_CODE").label, "Khuyến mãi");
});

test("a refund the shop pays itself is never offered to accountants for settlement", () => {
  const refund = { status: "PENDING", direct_to_shop: true };
  assert.equal(isAdminRefundManuallySettleable(refund), false);
  assert.equal(getAdminRefundStatusMeta("PENDING", refund).label, "Chờ cửa hàng tự hoàn");
  assert.equal(isAdminRefundManuallySettleable({ status: "PENDING" }), true);
});
