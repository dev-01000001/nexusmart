// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminAuditHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GatewayError, errorResponse } from "../../lib/server/errors.ts";
import {
  ALLOWED_AUDIT_ACTOR_ROLES,
  AUDIT_ACTION_MAX_LENGTH,
  AUDIT_LOGS_BFF_ERROR_MESSAGES,
  buildAuditLogBrowserUrlQuery,
  buildAuditLogsQueryParams,
  filterAuditLogsClientSide,
  getAdminAuditActionLabelVi,
  getAdminAuditReasonText,
  normalizeAuditTimeParam,
  parseAuditLogUrlFilters,
  parseAuditLogsBffQuery,
  validateAuditActionParam,
  validateAuditActorRoleParam,
} from "./AdminAuditHelpers.ts";
import { ADMIN_AUDIT_TARGET_TYPE_LABELS, getAdminAuditTargetTypeLabel } from "./types.ts";

const WEB_SRC = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("normalizeAuditTimeParam converts YYYY-MM-DD in UTC+7 and rejects invalid calendar dates", () => {
  assert.equal(normalizeAuditTimeParam("2026-11-25", "start"), "2026-11-25T00:00:00+07:00");
  assert.equal(normalizeAuditTimeParam("2026-11-25", "end"), "2026-11-25T23:59:59+07:00");
  assert.equal(
    normalizeAuditTimeParam("2026-11-25T08:00:00Z", "start"),
    "2026-11-25T08:00:00.000Z"
  );
  assert.equal(normalizeAuditTimeParam("", "start"), "");
  assert.equal(normalizeAuditTimeParam("2026-02-30", "start"), null);
  assert.equal(normalizeAuditTimeParam("not-a-date", "end"), null);
});

test("buildAuditLogsQueryParams populates server filter params cleanly", () => {
  const qs = buildAuditLogsQueryParams({
    targetType: "refund",
    actorId: "usr-acc-1",
    targetId: "rf-99",
    fromDate: "2026-11-01",
    toDate: "2026-11-25",
    page: 2,
    pageSize: 20,
  });
  assert.equal(qs.get("target_type"), "refund");
  assert.equal(qs.get("actor_id"), "usr-acc-1");
  assert.equal(qs.get("target_id"), "rf-99");
  assert.equal(qs.get("from_time"), "2026-11-01T00:00:00+07:00");
  assert.equal(qs.get("to_time"), "2026-11-25T23:59:59+07:00");
  assert.equal(qs.get("page"), "2");
  assert.equal(qs.get("page_size"), "20");
});

test("filterAuditLogsClientSide filters by action/reason and staff role", () => {
  const sample = [
    {
      id: "1",
      actor_id: "a1",
      actor_role: "accountant",
      action: "admin.refund.approve",
      target_type: "refund",
      target_id: "rf-1",
      before_json: "",
      after_json: "",
      reason: "Đã kiểm tra sao kê",
      ip_address: "127.0.0.1",
    },
    {
      id: "2",
      actor_id: "a2",
      actor_role: "moderator",
      action: "admin.product.review",
      target_type: "product",
      target_id: "p-1",
      before_json: "",
      after_json: "",
      reason: "Đạt chuẩn",
      ip_address: "127.0.0.1",
    },
  ];
  assert.equal(
    filterAuditLogsClientSide(sample, { actionQuery: "hoàn tiền", roleFilter: "all" }).length,
    1
  );
  assert.equal(
    filterAuditLogsClientSide(sample, { actionQuery: "", roleFilter: "moderator" }).length,
    1
  );
  assert.equal(
    filterAuditLogsClientSide(sample, { actionQuery: "product", roleFilter: "accountant" }).length,
    0
  );
});

test("ADMIN_AUDIT_TARGET_TYPE_LABELS matches real gateway auditTargetType and services/user target_types without dead filter keys", () => {
  // Dead keys that gateway & services/user never write (previously caused 0-row filter results)
  for (const deadKey of [
    "payment_method",
    "payout",
    "shop_approval",
    "shop_suspension_approval",
    "staff",
  ]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(ADMIN_AUDIT_TARGET_TYPE_LABELS, deadKey),
      false,
      `dead target_type key "${deadKey}" must not be in filter options`
    );
  }

  // Every real target_type written by gateway middleware/audit.go:346-406 and services/user
  const realTargetTypes = [
    "shop",
    "site",
    "domain",
    "user",
    "product",
    "category",
    "banned_keyword",
    "voucher",
    "flash_sale",
    "flash_sale_item",
    "coin",
    "order",
    "payment",
    "refund",
    "seller_payout",
    "reconciliation_item",
    "reconciliation_run",
    "return_request",
    "carrier",
    "payment_method_config",
    "shop_bank_account",
    "category_fee_schedule",
    "payment_fee_config",
    "vat_rate",
    "search_reindex",
    "admin",
  ];
  for (const t of realTargetTypes) {
    assert.ok(
      ADMIN_AUDIT_TARGET_TYPE_LABELS[t],
      `missing target_type "${t}" in ADMIN_AUDIT_TARGET_TYPE_LABELS`
    );
    if (t !== "admin") {
      assert.notEqual(
        getAdminAuditTargetTypeLabel(t),
        "Trang quản trị",
        `target_type "${t}" must not fall back to generic "Trang quản trị"`
      );
    }
  }
});

test("getAdminAuditActionLabelVi localizes real gateway METHOD /api/v1/admin/... actions and services/user actions", () => {
  // Real gateway middleware/audit.go:227 action strings
  const gatewayActions = [
    "POST /api/v1/admin/approvals/refund/{id}/decide",
    "POST /api/v1/admin/categories",
    "PUT /api/v1/admin/categories/{id}",
    "DELETE /api/v1/admin/categories/{id}",
    "POST /api/v1/admin/fees/categories/{id}",
    "POST /api/v1/admin/products/{id}/review",
    "POST /api/v1/admin/banned-keywords",
    "PUT /api/v1/admin/banned-keywords/{id}",
    "DELETE /api/v1/admin/banned-keywords/{id}",
    "POST /api/v1/admin/banned-keywords/preview",
    "POST /api/v1/admin/banned-keywords/rescan",
    "POST /api/v1/admin/vouchers",
    "PUT /api/v1/admin/vouchers/{id}",
    "PATCH /api/v1/admin/vouchers/{id}/status",
    "DELETE /api/v1/admin/vouchers/{id}",
    "POST /api/v1/admin/flash-sales",
    "POST /api/v1/admin/flash-sales/{id}/end",
    "POST /api/v1/admin/flash-sale-items/{item_id}/approve",
    "POST /api/v1/admin/coins/credit",
    "POST /api/v1/admin/orders/{id}/resolve-review",
    "POST /api/v1/admin/returns/{id}/resolve",
    "PUT /api/v1/admin/payment-methods/{method}",
    "POST /api/v1/admin/fees/payment",
    "POST /api/v1/admin/payments/{id}/refund",
    "POST /api/v1/admin/refunds/{id}/settle",
    "POST /api/v1/admin/payments/reconcile",
    "POST /api/v1/admin/reconciliation/cod/import",
    "POST /api/v1/admin/reconciliation/queue/{id}/resolve",
    "PUT /api/v1/admin/carriers/{code}",
    "POST /api/v1/admin/carriers/{code}/test",
    "POST /api/v1/admin/search/reindex",
  ];
  for (const act of gatewayActions) {
    const label = getAdminAuditActionLabelVi(act);
    assert.notEqual(label, act, `gateway action "${act}" must be translated to Vietnamese`);
    assert.equal(label.includes("/api/v1/"), false, `label for "${act}" must not leak raw route`);
  }

  // Real services/user InsertAuditLog action strings
  const userServiceActions = [
    "admin.user.update_status",
    "admin.user.update_role",
    "admin.staff.create",
    "admin.shop.review",
    "admin.shop.suspend_request",
    "admin.shop.suspend_approve",
    "admin.shop.suspend_reject",
    "admin.shop.unsuspend",
    "admin.shop_bank_account.review",
    "admin.site.suspend",
    "admin.site.unsuspend",
    "site.save_draft",
    "site.publish",
    "site.rollback",
    "site.apply_template",
    "site.domain.add",
    "site.domain.check",
    "site.domain.activated",
    "site.domain.remove",
    "seller.shop_bank_account.add",
    "seller.shop_bank_account.verify_otp",
    "user.phone.verify_otp",
  ];
  for (const act of userServiceActions) {
    const label = getAdminAuditActionLabelVi(act);
    assert.notEqual(label, act, `user service action "${act}" must be translated to Vietnamese`);
  }

  // Real gateway JSON audit log fixture searchable by Vietnamese label
  const gwLogs = [
    {
      id: "al-1",
      actor_id: "usr-mod-1",
      actor_role: "moderator",
      action: "POST /api/v1/admin/banned-keywords",
      target_type: "banned_keyword",
      target_id: "kw-1",
      before_json: "{}",
      after_json: '{"keyword":"fake"}',
      reason: "",
      ip_address: "10.0.0.1",
      created_at: "2026-11-25T10:00:00Z",
    },
    {
      id: "al-2",
      actor_id: "usr-acc-1",
      actor_role: "accountant",
      action: "admin.shop_bank_account.review",
      target_type: "shop_bank_account",
      target_id: "ba-1",
      before_json: "{}",
      after_json: '{"status":"VERIFIED"}',
      reason: "",
      ip_address: "10.0.0.2",
      created_at: "2026-11-25T11:00:00Z",
    },
  ];
  assert.equal(
    filterAuditLogsClientSide(gwLogs, { actionQuery: "từ khóa cấm", roleFilter: "all" }).length,
    1
  );
  assert.equal(
    filterAuditLogsClientSide(gwLogs, { actionQuery: "ngân hàng", roleFilter: "accountant" })
      .length,
    1
  );

  // Item 31: newer gateway mutating routes & unknown action fallback never leak raw codes
  const extraGatewayActions = [
    "POST /api/v1/admin/payouts/{id}/decision",
    "POST /api/v1/admin/orders/{id}/escrow/release",
    "POST /api/v1/admin/approvals/shop/{id}/decide",
    "DELETE /api/v1/admin/sites/{shop_id}/domains/{id}",
    "POST /api/v1/admin/sites/{site_id}/suspend",
    "POST /api/v1/admin/staff",
    "PATCH /api/v1/admin/users/{id}/status",
    "PATCH /api/v1/admin/users/{id}/role",
    "POST /api/v1/admin/shops/{id}/review",
    "POST /api/v1/admin/shops/{id}/suspend",
    "POST /api/v1/admin/shops/{id}/unsuspend",
    "POST /api/v1/admin/shops/{id}/bank-account/review",
  ];
  for (const act of extraGatewayActions) {
    const label = getAdminAuditActionLabelVi(act);
    assert.notEqual(label, act);
    assert.notEqual(label, "Thao tác quản trị");
    assert.equal(label.includes("/api/v1/"), false);
  }
  assert.equal(getAdminAuditActionLabelVi("UNKNOWN_ACTION_CODE"), "Thao tác quản trị");
  assert.equal(getAdminAuditTargetTypeLabel("seller_payout"), "Yêu cầu rút tiền");
  assert.equal(getAdminAuditTargetTypeLabel("payout"), "Yêu cầu rút tiền");
  assert.equal(
    getAdminAuditTargetTypeLabel("shop_suspension_approval"),
    "Phê duyệt tạm khóa cửa hàng"
  );
});

test("UC-A11: URL filter helpers preserve server-backed audit filters and UI marks client-only filters clearly", () => {
  const parsed = parseAuditLogUrlFilters({
    target_type: "REFUND",
    actor_id: "usr-1",
    target_id: "rf-2",
    from: "2026-11-01",
    to: "2026-12-01",
    page: "3",
  });
  assert.deepEqual(parsed, {
    targetType: "refund",
    actorId: "usr-1",
    targetId: "rf-2",
    action: "",
    actorRole: "",
    fromDate: "2026-11-01",
    toDate: "2026-12-01",
    page: 3,
  });

  // Invalid dates or inverted range are sanitized cleanly
  const badRange = parseAuditLogUrlFilters({
    target_type: "../evil",
    from: "2026-12-10",
    to: "2026-12-01",
    page: "-5",
  });
  assert.equal(badRange.targetType, "");
  assert.equal(badRange.fromDate, "");
  assert.equal(badRange.toDate, "");
  assert.equal(badRange.page, 1);

  const urlQs = buildAuditLogBrowserUrlQuery({
    targetType: "shop",
    actorId: "",
    targetId: "sh-1",
    action: "admin.shop",
    actorRole: "admin",
    fromDate: "2026-11-15",
    toDate: "2026-12-02",
    page: 2,
  });
  assert.equal(
    urlQs,
    "target_type=shop&target_id=sh-1&action=admin.shop&actor_role=admin&from=2026-11-15&to=2026-12-02&page=2"
  );
  assert.equal(
    buildAuditLogBrowserUrlQuery({
      targetType: "",
      actorId: "",
      targetId: "",
      action: "",
      actorRole: "",
      fromDate: "",
      toDate: "",
      page: 1,
    }),
    ""
  );

  const pageSrc = readFileSync(resolve(WEB_SRC, "app/(admin)/admin/audit-log/page.tsx"), "utf8");
  assert.ok(pageSrc.includes("parseAuditLogUrlFilters("));
  assert.ok(pageSrc.includes("from_time"));
  assert.ok(pageSrc.includes("to_time"));

  const clientSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminAuditLogClient.tsx"),
    "utf8"
  );
  assert.ok(clientSrc.includes("buildAuditLogBrowserUrlQuery("));
  assert.ok(clientSrc.includes("Lọc trong trang hiện tại"));
});

test("UC-A11 (Item 44): server-side action prefix and actor_role whitelist across URL, BFF, SSR, and UI", async () => {
  // Literal %, _, \ are preserved and trimmed cleanly
  const parsed = parseAuditLogUrlFilters({
    action: "  admin.shop_%_\\  ",
    actor_role: "SELLER",
    page: "2",
  });
  assert.equal(parsed.action, "admin.shop_%_\\");
  assert.equal(parsed.actorRole, "seller");

  // Oversized action (>100 runes) or invalid role are sanitized out of URL filters
  const sanitized = parseAuditLogUrlFilters({
    action: "a".repeat(AUDIT_ACTION_MAX_LENGTH + 1),
    actor_role: "root",
  });
  assert.equal(sanitized.action, "");
  assert.equal(sanitized.actorRole, "");

  // Exact 100-rune action (including multibyte Vietnamese characters) passes; 101 fails
  assert.equal(validateAuditActionParam("ă".repeat(AUDIT_ACTION_MAX_LENGTH)).ok, true);
  const tooLongAction = validateAuditActionParam("ă".repeat(AUDIT_ACTION_MAX_LENGTH + 1));
  assert.equal(tooLongAction.ok, false);
  if (!tooLongAction.ok) assert.equal(tooLongAction.code, "INVALID_ACTION");

  // All 8 whitelisted actor roles (derived from ALL_USER_ROLES) pass (case-insensitive); anything else fails
  assert.deepEqual([...ALLOWED_AUDIT_ACTOR_ROLES].sort(), [
    "accountant",
    "admin",
    "buyer",
    "cskh",
    "moderator",
    "ops",
    "seller",
    "super_admin",
  ]);
  for (const role of ALLOWED_AUDIT_ACTOR_ROLES) {
    const check = validateAuditActorRoleParam(` ${role.toUpperCase()} `);
    assert.deepEqual(check, { ok: true, value: role });
  }
  const badRole = validateAuditActorRoleParam("super_root");
  assert.equal(badRole.ok, false);
  if (!badRole.ok) assert.equal(badRole.code, "INVALID_ACTOR_ROLE");

  // BFF query parser enforces exact same limits before calling gateway
  const okBff = parseAuditLogsBffQuery(
    new URLSearchParams({
      action: "  POST /api/v1/admin_%\\  ",
      actor_role: "Accountant",
      target_type: "refund",
      page: "1",
      page_size: "20",
    })
  );
  assert.equal(okBff.ok, true);
  if (okBff.ok) {
    assert.equal(okBff.value.action, "POST /api/v1/admin_%\\");
    assert.equal(okBff.value.actor_role, "accountant");
    assert.equal(okBff.value.target_type, "refund");
  }

  const badActionBff = parseAuditLogsBffQuery(
    new URLSearchParams({ action: "x".repeat(AUDIT_ACTION_MAX_LENGTH + 1) })
  );
  assert.deepEqual(badActionBff, { ok: false, code: "INVALID_ACTION" });

  const badRoleBff = parseAuditLogsBffQuery(new URLSearchParams({ actor_role: "ghost" }));
  assert.deepEqual(badRoleBff, { ok: false, code: "INVALID_ACTOR_ROLE" });

  // BFF error responses return 400 + Vietnamese messages
  for (const code of ["INVALID_ACTION", "INVALID_ACTOR_ROLE"]) {
    const res = errorResponse(new GatewayError("invalid", code), AUDIT_LOGS_BFF_ERROR_MESSAGES);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body?.error?.code, code);
    assert.ok(typeof body?.error?.message === "string" && body.error.message.length > 0);
  }

  const qs = buildAuditLogsQueryParams({
    action: "admin.shop",
    actorRole: "admin",
    page: 1,
    pageSize: 20,
  });
  assert.equal(qs.get("action"), "admin.shop");
  assert.equal(qs.get("actor_role"), "admin");

  // Reason-only client filter matches only reason text
  const reasonSample = [
    {
      id: "1",
      actor_id: "a1",
      actor_role: "admin",
      action: "admin.shop.suspend_approve",
      target_type: "shop",
      target_id: "s-1",
      before_json: "",
      after_json: "",
      reason: "Vi phạm chính sách hàng giả",
      ip_address: "127.0.0.1",
    },
    {
      id: "2",
      actor_id: "a2",
      actor_role: "ops",
      action: "admin.shop.unsuspend",
      target_type: "shop",
      target_id: "s-2",
      before_json: "",
      after_json: "",
      reason: "Đã khắc phục hồ sơ",
      ip_address: "127.0.0.1",
    },
  ];
  assert.equal(filterAuditLogsClientSide(reasonSample, { reasonQuery: "hàng giả" }).length, 1);
  assert.equal(filterAuditLogsClientSide(reasonSample, { reasonQuery: "admin.shop" }).length, 0);

  const routeSrc = readFileSync(resolve(WEB_SRC, "app/api/admin/audit-logs/route.ts"), "utf8");
  assert.ok(
    routeSrc.includes("parseAuditLogsBffQuery("),
    "BFF route must validate with parseAuditLogsBffQuery"
  );
  assert.ok(routeSrc.includes("AUDIT_LOGS_BFF_ERROR_MESSAGES"));

  const pageSrc = readFileSync(resolve(WEB_SRC, "app/(admin)/admin/audit-log/page.tsx"), "utf8");
  assert.ok(pageSrc.includes("actor_role:"), "SSR page must forward actor_role");
  assert.ok(pageSrc.includes("action:"), "SSR page must forward action");

  const clientSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminAuditLogClient.tsx"),
    "utf8"
  );
  assert.equal(
    clientSrc.includes("Hành động / lý do (Lọc trong trang hiện tại)"),
    false,
    "Action input must no longer be labeled page-scoped"
  );
  assert.equal(
    clientSrc.includes("Vai trò thực hiện (Lọc trong trang hiện tại)"),
    false,
    "Actor role select must no longer be labeled page-scoped"
  );
  assert.ok(
    clientSrc.includes("Lý do (Lọc trong trang hiện tại)"),
    "Reason-only client filter keeps its own page-scoped label"
  );
  assert.ok(clientSrc.includes("handleActorRoleChange"));
  assert.ok(clientSrc.includes("page: 1"));
});

test("manager-16: site_page.* actions and site_page target type localize into Vietnamese Website cửa hàng", () => {
  assert.equal(getAdminAuditActionLabelVi("site_page.publish"), "Xuất bản trang website");
  assert.equal(getAdminAuditActionLabelVi("site_page.unpublish"), "Gỡ trang website");
  assert.equal(getAdminAuditActionLabelVi("site_page.delete"), "Xóa trang website");
  assert.equal(getAdminAuditTargetTypeLabel("site_page"), "Website cửa hàng");
});

test("qa-ops4-01: payout decision audit logs distinguish approve vs reject, surface reject reason, and map seller_payout", () => {
  const approveAfter = JSON.stringify({
    request: { decision: "APPROVE", reason: "" },
    response: { payout: { id: "po-1", status: "COMPLETED", reject_reason: "" } },
  });
  const rejectAfter = JSON.stringify({
    request: { decision: "REJECT", reason: "Kiểm thử từ chối rút tiền QA4" },
    response: {
      payout: { id: "po-2", status: "REJECTED", reject_reason: "Kiểm thử từ chối rút tiền QA4" },
    },
  });
  const responseOnlyRejectAfter = JSON.stringify({
    response: {
      payout: { id: "po-3", status: "REJECTED", reject_reason: "Sai thông tin tài khoản" },
    },
  });

  assert.equal(
    getAdminAuditActionLabelVi("POST /api/v1/admin/payouts/{id}/decision", approveAfter),
    "Duyệt yêu cầu rút tiền cửa hàng"
  );
  assert.equal(
    getAdminAuditActionLabelVi("POST /api/v1/admin/payouts/{id}/decision", rejectAfter),
    "Từ chối yêu cầu rút tiền cửa hàng"
  );
  assert.equal(
    getAdminAuditActionLabelVi("POST /api/v1/admin/payouts/{id}/decision", responseOnlyRejectAfter),
    "Từ chối yêu cầu rút tiền cửa hàng"
  );
  assert.equal(
    getAdminAuditActionLabelVi("POST /api/v1/admin/payouts/{id}/decision", "{}"),
    "Xử lý yêu cầu rút tiền cửa hàng"
  );

  const approveLog = {
    id: "al-po-1",
    actor_id: "adm-1",
    actor_role: "super_admin",
    action: "POST /api/v1/admin/payouts/{id}/decision",
    target_type: "seller_payout",
    target_id: "po-1",
    before_json: "{}",
    after_json: approveAfter,
    reason: "",
    ip_address: "172.31.253.3",
  };
  const rejectLog = {
    id: "al-po-2",
    actor_id: "adm-1",
    actor_role: "super_admin",
    action: "POST /api/v1/admin/payouts/{id}/decision",
    target_type: "seller_payout",
    target_id: "po-2",
    before_json: "{}",
    after_json: rejectAfter,
    reason: "",
    ip_address: "172.31.253.3",
  };

  assert.equal(getAdminAuditReasonText(approveLog), "");
  assert.equal(getAdminAuditReasonText(rejectLog), "Kiểm thử từ chối rút tiền QA4");
  assert.equal(
    getAdminAuditReasonText({ ...rejectLog, after_json: responseOnlyRejectAfter }),
    "Sai thông tin tài khoản"
  );
  assert.equal(
    getAdminAuditReasonText({ ...rejectLog, reason: "Lý do ưu tiên từ cột reason" }),
    "Lý do ưu tiên từ cột reason"
  );

  // Client-side filtering matches both Vietnamese reject label and extracted reject reason
  assert.deepEqual(
    filterAuditLogsClientSide([approveLog, rejectLog], {
      reasonQuery: "từ chối rút tiền QA4",
    }).map((l) => l.id),
    ["al-po-2"]
  );
  assert.deepEqual(
    filterAuditLogsClientSide([approveLog, rejectLog], {
      actionQuery: "từ chối yêu cầu rút tiền",
    }).map((l) => l.id),
    ["al-po-2"]
  );
});
