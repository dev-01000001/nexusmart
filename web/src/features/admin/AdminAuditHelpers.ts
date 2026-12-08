// Pure query builder, filter, and label helpers for Admin Audit Log (/admin/audit-log).
// Zero I/O, zero DOM, safe for server components, route handlers, client components, and Node tests.
import { ALL_USER_ROLES } from "../../lib/admin-rbac.ts";
import type { UserRole } from "../../lib/gateway-types.ts";
import type { GwAuditLog } from "./adminApiTypes.ts";
import { isValidAdminPathId } from "./AdminReturnsHelpers.ts";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TARGET_TYPE_RE = /^[a-z0-9_]{1,40}$/;

export const AUDIT_ACTION_MAX_LENGTH = 100;

/**
 * Exact `actor_role` whitelist accepted by `GET /api/v1/admin/audit-logs`, derived directly
 * from `ALL_USER_ROLES` (8 roles, staff roles ordered first for the admin filter select).
 */
export const ALLOWED_AUDIT_ACTOR_ROLES: readonly UserRole[] = [...ALL_USER_ROLES].reverse();

export type AuditActorRole = UserRole;
const ALLOWED_AUDIT_ACTOR_ROLE_SET = new Set<string>(ALLOWED_AUDIT_ACTOR_ROLES);

export const AUDIT_LOGS_BFF_ERROR_MESSAGES: Record<string, string> = {
  INVALID_ACTOR_ID: "Mã người thực hiện không đúng định dạng.",
  INVALID_TARGET_ID: "Mã đối tượng không đúng định dạng.",
  INVALID_TARGET_TYPE: "Loại đối tượng không hợp lệ.",
  INVALID_ACTION: `Bộ lọc hành động không vượt quá ${AUDIT_ACTION_MAX_LENGTH} ký tự.`,
  INVALID_ACTOR_ROLE: "Vai trò thực hiện không hợp lệ.",
  INVALID_TIME_RANGE: "Khoảng thời gian lọc nhật ký hoạt động chưa hợp lệ.",
  INVALID_ARGUMENT: "Tham số lọc nhật ký hoạt động không hợp lệ.",
};

export function validateAuditActionParam(
  raw: string | null | undefined
): { ok: true; value: string } | { ok: false; code: "INVALID_ACTION"; message: string } {
  const trimmed = (raw ?? "").trim();
  if (Array.from(trimmed).length > AUDIT_ACTION_MAX_LENGTH) {
    return {
      ok: false,
      code: "INVALID_ACTION",
      message: AUDIT_LOGS_BFF_ERROR_MESSAGES.INVALID_ACTION,
    };
  }
  return { ok: true, value: trimmed };
}

export function validateAuditActorRoleParam(
  raw: string | null | undefined
): { ok: true; value: string } | { ok: false; code: "INVALID_ACTOR_ROLE"; message: string } {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (!normalized) return { ok: true, value: "" };
  if (!ALLOWED_AUDIT_ACTOR_ROLE_SET.has(normalized)) {
    return {
      ok: false,
      code: "INVALID_ACTOR_ROLE",
      message: AUDIT_LOGS_BFF_ERROR_MESSAGES.INVALID_ACTOR_ROLE,
    };
  }
  return { ok: true, value: normalized };
}

/**
 * Normalizes a date (`YYYY-MM-DD`, interpreted in Asia/Ho_Chi_Minh UTC+7) or RFC3339 timestamp
 * into an RFC3339 string for gateway `ListAuditLogs` (`from_time`/`to_time`).
 * Returns `""` when empty, or `null` when malformed.
 */
export function normalizeAuditTimeParam(
  raw: string | null | undefined,
  bound: "start" | "end"
): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (ISO_DATE_RE.test(trimmed)) {
    const suffix = bound === "start" ? "T00:00:00+07:00" : "T23:59:59+07:00";
    const candidate = `${trimmed}${suffix}`;
    const parsed = Date.parse(candidate);
    if (!Number.isFinite(parsed)) return null;
    // Verify calendar date did not roll over (e.g. 2026-02-30).
    const [y, m, d] = trimmed.split("-").map((v) => Number.parseInt(v, 10));
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== m || check.getUTCDate() !== d) {
      return null;
    }
    return candidate;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export interface AuditLogFilterInput {
  targetType?: string;
  actorId?: string;
  targetId?: string;
  action?: string;
  actorRole?: string;
  fromDate?: string;
  toDate?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditLogUrlFilters {
  targetType: string;
  actorId: string;
  targetId: string;
  action: string;
  actorRole: string;
  fromDate: string;
  toDate: string;
  page: number;
}

function pickFirstQueryValue(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return (raw[0] ?? "").trim();
  return (raw ?? "").trim();
}

/**
 * Parses and sanitizes server-supported audit log filters from URL searchParams (UC-A11).
 * Gateway `GET /api/v1/admin/audit-logs` supports `target_type`, `actor_id`, `target_id`,
 * `action` (case-insensitive prefix <= 100 chars), `actor_role` (whitelist), `from_time`,
 * `to_time`, and `page`.
 */
export function parseAuditLogUrlFilters(
  params?: Record<string, string | string[] | undefined> | null
): AuditLogUrlFilters {
  const rawTargetType = pickFirstQueryValue(params?.target_type).toLowerCase();
  const targetType = TARGET_TYPE_RE.test(rawTargetType) ? rawTargetType : "";

  const rawActorId = pickFirstQueryValue(params?.actor_id);
  const actorId = isValidAdminPathId(rawActorId) ? rawActorId : "";

  const rawTargetId = pickFirstQueryValue(params?.target_id);
  const targetId = isValidAdminPathId(rawTargetId) ? rawTargetId : "";

  const actionCheck = validateAuditActionParam(pickFirstQueryValue(params?.action));
  const action = actionCheck.ok ? actionCheck.value : "";

  const roleCheck = validateAuditActorRoleParam(pickFirstQueryValue(params?.actor_role));
  const actorRole = roleCheck.ok ? roleCheck.value : "";

  const rawFrom = pickFirstQueryValue(params?.from ?? params?.from_time).slice(0, 10);
  const rawTo = pickFirstQueryValue(params?.to ?? params?.to_time).slice(0, 10);
  const validFrom =
    ISO_DATE_RE.test(rawFrom) && normalizeAuditTimeParam(rawFrom, "start") ? rawFrom : "";
  const validTo = ISO_DATE_RE.test(rawTo) && normalizeAuditTimeParam(rawTo, "end") ? rawTo : "";
  const isRangeInverted = Boolean(validFrom && validTo && validFrom > validTo);

  const rawPage = Number.parseInt(pickFirstQueryValue(params?.page), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(10_000, rawPage) : 1;

  return {
    targetType,
    actorId,
    targetId,
    action,
    actorRole,
    fromDate: isRangeInverted ? "" : validFrom,
    toDate: isRangeInverted ? "" : validTo,
    page,
  };
}

/**
 * Serializes active server-backed audit filters into clean browser URL query params.
 */
export function buildAuditLogBrowserUrlQuery(filters: AuditLogUrlFilters): string {
  const qs = new URLSearchParams();
  if (filters.targetType.trim()) qs.set("target_type", filters.targetType.trim().toLowerCase());
  if (filters.actorId.trim()) qs.set("actor_id", filters.actorId.trim());
  if (filters.targetId.trim()) qs.set("target_id", filters.targetId.trim());
  if (filters.action.trim()) qs.set("action", filters.action.trim());
  if (filters.actorRole.trim()) qs.set("actor_role", filters.actorRole.trim().toLowerCase());
  if (filters.fromDate.trim()) qs.set("from", filters.fromDate.trim());
  if (filters.toDate.trim()) qs.set("to", filters.toDate.trim());
  if (filters.page > 1) qs.set("page", String(Math.trunc(filters.page)));
  return qs.toString();
}

export function buildAuditLogsQueryParams(filters: AuditLogFilterInput): URLSearchParams {
  const qs = new URLSearchParams();
  const targetType = (filters.targetType ?? "").trim();
  const actorId = (filters.actorId ?? "").trim();
  const targetId = (filters.targetId ?? "").trim();
  const action = (filters.action ?? "").trim();
  const actorRole = (filters.actorRole ?? "").trim().toLowerCase();
  if (targetType) qs.set("target_type", targetType);
  if (actorId) qs.set("actor_id", actorId);
  if (targetId) qs.set("target_id", targetId);
  if (action) qs.set("action", action);
  if (actorRole) qs.set("actor_role", actorRole);

  const fromTime = normalizeAuditTimeParam(filters.fromDate, "start");
  if (fromTime) qs.set("from_time", fromTime);
  const toTime = normalizeAuditTimeParam(filters.toDate, "end");
  if (toTime) qs.set("to_time", toTime);

  const page = Math.max(1, Math.trunc(filters.page ?? 1));
  const pageSize = Math.max(1, Math.min(100, Math.trunc(filters.pageSize ?? 20)));
  qs.set("page", String(page));
  qs.set("page_size", String(pageSize));
  return qs;
}

export type ValidatedAuditLogsBffQuery = {
  actor_id?: string;
  target_type?: string;
  target_id?: string;
  action?: string;
  actor_role?: string;
  from_time?: string;
  to_time?: string;
  page: string | null;
  page_size: string | null;
};

export type AuditLogsBffQueryResult =
  | { ok: true; value: ValidatedAuditLogsBffQuery }
  | {
      ok: false;
      code:
        | "INVALID_ACTOR_ID"
        | "INVALID_TARGET_ID"
        | "INVALID_TARGET_TYPE"
        | "INVALID_ACTION"
        | "INVALID_ACTOR_ROLE"
        | "INVALID_TIME_RANGE";
    };

/**
 * Validates `GET /api/admin/audit-logs` query parameters before forwarding to gateway.
 * Enforces the same `action` (<= 100 runes, `%`/`_`/`\` preserved literally) and `actor_role`
 * whitelist limits as `services/gateway` + `services/user`.
 */
export function parseAuditLogsBffQuery(q: URLSearchParams): AuditLogsBffQueryResult {
  const actorId = (q.get("actor_id") ?? "").trim();
  const targetId = (q.get("target_id") ?? "").trim();
  const targetType = (q.get("target_type") ?? "").trim().toLowerCase();

  if (actorId && !isValidAdminPathId(actorId)) {
    return { ok: false, code: "INVALID_ACTOR_ID" };
  }
  if (targetId && !isValidAdminPathId(targetId)) {
    return { ok: false, code: "INVALID_TARGET_ID" };
  }
  if (targetType && !TARGET_TYPE_RE.test(targetType)) {
    return { ok: false, code: "INVALID_TARGET_TYPE" };
  }

  const actionCheck = validateAuditActionParam(q.get("action"));
  if (!actionCheck.ok) {
    return { ok: false, code: actionCheck.code };
  }
  const roleCheck = validateAuditActorRoleParam(q.get("actor_role"));
  if (!roleCheck.ok) {
    return { ok: false, code: roleCheck.code };
  }

  const rawFrom = q.get("from_time") ?? q.get("from");
  const rawTo = q.get("to_time") ?? q.get("to");
  const fromTime = normalizeAuditTimeParam(rawFrom, "start");
  const toTime = normalizeAuditTimeParam(rawTo, "end");
  if (fromTime === null || toTime === null) {
    return { ok: false, code: "INVALID_TIME_RANGE" };
  }
  if (fromTime && toTime && Date.parse(fromTime) > Date.parse(toTime)) {
    return { ok: false, code: "INVALID_TIME_RANGE" };
  }

  return {
    ok: true,
    value: {
      actor_id: actorId || undefined,
      target_type: targetType || undefined,
      target_id: targetId || undefined,
      action: actionCheck.value || undefined,
      actor_role: roleCheck.value || undefined,
      from_time: fromTime || undefined,
      to_time: toTime || undefined,
      page: q.get("page"),
      page_size: q.get("page_size"),
    },
  };
}

export const ADMIN_AUDIT_ACTION_LABELS: Record<string, string> = {
  // Real transactional audit actions written by services/user
  "admin.shop.review": "Thẩm định hồ sơ cửa hàng",
  "admin.shop.suspend_request": "Đề xuất tạm khóa cửa hàng",
  "admin.shop.suspend_approve": "Phê duyệt tạm khóa cửa hàng",
  "admin.shop.suspend_reject": "Từ chối tạm khóa cửa hàng",
  "admin.shop.unsuspend": "Mở khóa cửa hàng",
  "admin.shop_bank_account.review": "Duyệt tài khoản ngân hàng cửa hàng",
  "admin.user.update_status": "Cập nhật trạng thái tài khoản",
  "admin.user.update_role": "Thay đổi phân quyền tài khoản",
  "admin.staff.create": "Tạo tài khoản nhân viên nội bộ",
  "admin.site.suspend": "Tạm khóa website cửa hàng",
  "admin.site.unsuspend": "Mở khóa website cửa hàng",
  "site.save_draft": "Lưu bản nháp website",
  "site.publish": "Xuất bản website cửa hàng",
  "site.rollback": "Khôi phục phiên bản website",
  "site.apply_template": "Áp dụng mẫu giao diện website",
  "site.domain.add": "Thêm tên miền riêng",
  "site.domain.check": "Kiểm tra DNS tên miền riêng",
  "site.domain.activated": "Kích hoạt tên miền riêng",
  "site.domain.remove": "Gỡ tên miền riêng",
  "site_page.publish": "Xuất bản trang website",
  "site_page.unpublish": "Gỡ trang website",
  "site_page.delete": "Xóa trang website",
  "seller.shop_bank_account.add": "Cửa hàng thêm tài khoản ngân hàng",
  "seller.shop_bank_account.verify_otp": "Cửa hàng xác minh OTP tài khoản ngân hàng",
  "seller.shop.pickup_address.update": "Cửa hàng đổi địa chỉ kho lấy hàng",
  "user.phone.verify_otp": "Người dùng xác minh số điện thoại",

  // Real gateway middleware AdminAudit actions (`METHOD /api/v1/admin/...`)
  "POST /api/v1/admin/staff": "Tạo tài khoản nhân viên nội bộ",
  "PATCH /api/v1/admin/users/{id}/status": "Cập nhật trạng thái tài khoản",
  "PATCH /api/v1/admin/users/{id}/role": "Thay đổi phân quyền tài khoản",
  "POST /api/v1/admin/shops/{id}/review": "Thẩm định hồ sơ cửa hàng",
  "POST /api/v1/admin/shops/{id}/suspend": "Tạm khóa cửa hàng",
  "POST /api/v1/admin/shops/{id}/unsuspend": "Mở khóa cửa hàng",
  "POST /api/v1/admin/shops/{id}/bank-account/review": "Duyệt tài khoản ngân hàng cửa hàng",
  "DELETE /api/v1/admin/sites/{shop_id}/domains/{id}": "Gỡ tên miền riêng của cửa hàng",
  "POST /api/v1/admin/sites/{site_id}/suspend": "Tạm khóa / mở khóa website cửa hàng",
  "POST /api/v1/admin/approvals/shop/{id}/decide": "Phê duyệt tạm khóa cửa hàng (2 người)",
  "POST /api/v1/admin/approvals/refund/{id}/decide": "Phê duyệt lệnh hoàn tiền (2 người)",
  "POST /api/v1/admin/categories": "Tạo danh mục ngành hàng",
  "PUT /api/v1/admin/categories/{id}": "Cập nhật danh mục ngành hàng",
  "DELETE /api/v1/admin/categories/{id}": "Xóa danh mục ngành hàng",
  "POST /api/v1/admin/fees/categories/{id}": "Cập nhật biểu phí ngành hàng",
  "POST /api/v1/admin/products/{id}/review": "Kiểm duyệt sản phẩm",
  "POST /api/v1/admin/banned-keywords": "Thêm từ khóa cấm",
  "PUT /api/v1/admin/banned-keywords/{id}": "Cập nhật từ khóa cấm",
  "DELETE /api/v1/admin/banned-keywords/{id}": "Xóa từ khóa cấm",
  "POST /api/v1/admin/banned-keywords/preview": "Xem trước ảnh hưởng từ khóa cấm",
  "POST /api/v1/admin/banned-keywords/rescan": "Quét lại sản phẩm theo từ khóa cấm",
  "POST /api/v1/admin/vouchers": "Tạo mã giảm giá của nền tảng",
  "PUT /api/v1/admin/vouchers/{id}": "Cập nhật mã giảm giá của nền tảng",
  "PATCH /api/v1/admin/vouchers/{id}/status": "Đổi trạng thái mã giảm giá của nền tảng",
  "DELETE /api/v1/admin/vouchers/{id}": "Xóa mã giảm giá của nền tảng",
  "POST /api/v1/admin/flash-sales": "Mở khung giờ Flash Sale",
  "POST /api/v1/admin/flash-sales/{id}/end": "Kết thúc sớm khung giờ Flash Sale",
  "POST /api/v1/admin/flash-sale-items/{item_id}/approve": "Duyệt suất Flash Sale",
  "POST /api/v1/admin/coins/credit": "Cộng Xu thành viên",
  "POST /api/v1/admin/orders/{id}/resolve-review": "Xử lý đơn cần rà soát",
  "POST /api/v1/admin/orders/{id}/escrow/release": "Giải ngân sớm đơn hàng",
  "POST /api/v1/admin/returns/{id}/resolve": "Phân xử yêu cầu trả hàng/hoàn tiền",
  "PUT /api/v1/admin/payment-methods/{method}": "Cập nhật phương thức thanh toán",
  "POST /api/v1/admin/fees/payment": "Cập nhật cấu hình phí thanh toán",
  "POST /api/v1/admin/payments/{id}/refund": "Tạo lệnh hoàn tiền thủ công",
  "POST /api/v1/admin/refunds/{id}/settle": "Tất toán chuyển khoản hoàn tiền",
  "POST /api/v1/admin/payouts/{id}/decision": "Xử lý yêu cầu rút tiền cửa hàng",
  "POST /api/v1/admin/payments/reconcile": "Chạy đối soát giao dịch",
  "POST /api/v1/admin/reconciliation/cod/import": "Nhập tệp CSV đối soát COD",
  "POST /api/v1/admin/reconciliation/queue/{id}/resolve": "Xử lý giao dịch không khớp",
  "PUT /api/v1/admin/carriers/{code}": "Cập nhật đơn vị vận chuyển",
  "POST /api/v1/admin/carriers/{code}/test": "Kiểm tra kết nối đơn vị vận chuyển",
  "POST /api/v1/admin/search/reindex": "Dựng lại chỉ mục tìm kiếm",

  // Legacy dot-notation aliases preserved for historical log records
  "admin.shop.suspend": "Tạm khóa cửa hàng",
  "admin.shop.bank.review": "Duyệt tài khoản ngân hàng cửa hàng",
  "admin.user.status": "Cập nhật trạng thái tài khoản",
  "admin.user.role": "Thay đổi phân quyền tài khoản",
  "admin.product.review": "Kiểm duyệt sản phẩm",
  "admin.banned_keyword.create": "Thêm từ khóa cấm",
  "admin.banned_keyword.update": "Cập nhật từ khóa cấm",
  "admin.banned_keyword.delete": "Xóa từ khóa cấm",
  "admin.banned_keyword.rescan": "Quét lại sản phẩm theo từ khóa cấm",
  "admin.return.resolve": "Phân xử yêu cầu trả hàng/hoàn tiền",
  "admin.order.resolve_review": "Xử lý đơn cần rà soát",
  "admin.reconcile.run": "Chạy đối soát giao dịch",
  "admin.reconcile.cod_import": "Nhập tệp CSV đối soát COD",
  "admin.reconcile.queue.resolve": "Xử lý giao dịch không khớp",
  "admin.refund.create": "Tạo lệnh hoàn tiền thủ công",
  "admin.refund.approve": "Phê duyệt lệnh hoàn tiền (2 người)",
  "admin.refund.reject": "Từ chối lệnh hoàn tiền (2 người)",
  "admin.refund.settle": "Tất toán chuyển khoản hoàn tiền",
  "admin.flash_sale.create": "Mở khung giờ Flash Sale",
  "admin.flash_sale.end": "Kết thúc sớm khung giờ Flash Sale",
  "admin.flash_sale_item.approve": "Duyệt suất Flash Sale",
  "admin.category.create": "Tạo danh mục ngành hàng",
  "admin.category.update": "Cập nhật danh mục ngành hàng",
  "admin.voucher.create": "Tạo mã giảm giá của nền tảng",
};

const PAYOUT_DECISION_ACTION = "POST /api/v1/admin/payouts/{id}/decision";

function normalizeAuditActionKey(action: string): string {
  const key = (action ?? "").trim();
  if (!key) return "";
  const routeMatch = /^([a-zA-Z]+)\s+(\/\S+)$/.exec(key);
  if (routeMatch) {
    return `${routeMatch[1].toUpperCase()} ${routeMatch[2]}`;
  }
  return key;
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractPayoutDecisionDetails(
  afterJson?: string
): { decision: "APPROVE" | "REJECT" | ""; reason: string } | null {
  const raw = (afterJson ?? "").trim();
  if (!raw || raw === "{}" || raw === "null") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const root = asPlainObject(parsed);
  if (!root) return null;

  const req = asPlainObject(root.request);
  const resp = asPlainObject(root.response);
  const payout = asPlainObject(resp?.payout);

  const reqDecision = typeof req?.decision === "string" ? req.decision.trim().toUpperCase() : "";
  let decision: "APPROVE" | "REJECT" | "" =
    reqDecision === "APPROVE" || reqDecision === "REJECT" ? reqDecision : "";
  if (!decision && typeof payout?.status === "string") {
    const status = payout.status.trim().toUpperCase();
    if (status === "REJECTED") decision = "REJECT";
    else if (status === "COMPLETED" || status === "APPROVED") decision = "APPROVE";
  }

  const reqReason = typeof req?.reason === "string" ? req.reason.trim() : "";
  const payoutRejectReason =
    typeof payout?.reject_reason === "string" ? payout.reject_reason.trim() : "";
  const reason = reqReason || payoutRejectReason;

  return { decision, reason };
}

export function getAdminAuditActionLabelVi(action: string, afterJson?: string): string {
  const key = (action ?? "").trim();
  if (!key) return "Thao tác quản trị";
  const normalized = normalizeAuditActionKey(key);
  if (normalized === PAYOUT_DECISION_ACTION) {
    const details = extractPayoutDecisionDetails(afterJson);
    if (details?.decision === "APPROVE") return "Duyệt yêu cầu rút tiền cửa hàng";
    if (details?.decision === "REJECT") return "Từ chối yêu cầu rút tiền cửa hàng";
  }
  return (
    ADMIN_AUDIT_ACTION_LABELS[key] ?? ADMIN_AUDIT_ACTION_LABELS[normalized] ?? "Thao tác quản trị"
  );
}

export function getAdminAuditReasonText(
  log: Pick<GwAuditLog, "action" | "reason" | "after_json">
): string {
  const direct = (log.reason ?? "").trim();
  if (direct) return direct;
  if (normalizeAuditActionKey(log.action) === PAYOUT_DECISION_ACTION) {
    return extractPayoutDecisionDetails(log.after_json)?.reason ?? "";
  }
  return "";
}

export function filterAuditLogsClientSide(
  logs: readonly GwAuditLog[],
  opts: { actionQuery?: string; roleFilter?: string; reasonQuery?: string }
): GwAuditLog[] {
  const actionQ = (opts.actionQuery ?? "").trim().toLowerCase();
  const role = (opts.roleFilter ?? "").trim().toLowerCase();
  const reasonQ = (opts.reasonQuery ?? "").trim().toLowerCase();
  return logs.filter((log) => {
    const reasonText = getAdminAuditReasonText(log);
    if (role && role !== "all" && log.actor_role.toLowerCase() !== role) {
      return false;
    }
    if (reasonQ && !reasonText.toLowerCase().includes(reasonQ)) {
      return false;
    }
    if (!actionQ) return true;
    return (
      log.action.toLowerCase().includes(actionQ) ||
      getAdminAuditActionLabelVi(log.action, log.after_json).toLowerCase().includes(actionQ) ||
      reasonText.toLowerCase().includes(actionQ) ||
      log.target_id.toLowerCase().includes(actionQ) ||
      log.actor_id.toLowerCase().includes(actionQ)
    );
  });
}

export type AuditDiffKind = "changed" | "added" | "removed" | "unchanged";

export interface AuditFieldDiffRow {
  key: string;
  before: string | null;
  after: string | null;
  kind: AuditDiffKind;
}

export interface AuditJsonDiffResult {
  rows: AuditFieldDiffRow[];
  hasBefore: boolean;
  hasAfter: boolean;
  changedCount: number;
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

function parseAuditJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "{}" || trimmed === "null") return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const obj = asPlainObject(parsed);
    if (!obj || Object.keys(obj).length === 0) return null;
    return obj;
  } catch {
    return null;
  }
}

function countSharedKeys(a: Record<string, unknown>, b: Record<string, unknown>): number {
  let shared = 0;
  for (const key of Object.keys(a)) {
    if (Object.prototype.hasOwnProperty.call(b, key)) shared += 1;
  }
  return shared;
}

/**
 * Unwraps gateway `AdminAudit` `{ request, response }` envelopes when comparing against a flat
 * `SetAuditBefore` snapshot (or when showing an after-only entity creation payload).
 */
function unwrapAuditAfterObject(
  before: Record<string, unknown> | null,
  after: Record<string, unknown>
): Record<string, unknown> {
  const afterKeys = Object.keys(after);
  const isEnvelope =
    afterKeys.length > 0 && afterKeys.every((k) => k === "request" || k === "response");
  if (!isEnvelope) return after;
  if (
    before &&
    (Object.prototype.hasOwnProperty.call(before, "request") ||
      Object.prototype.hasOwnProperty.call(before, "response"))
  ) {
    return after;
  }

  const resp = asPlainObject(after.response);
  if (before && resp) {
    let best: Record<string, unknown> | null = null;
    let bestScore = 0;
    const directScore = countSharedKeys(before, resp);
    if (directScore > bestScore) {
      best = resp;
      bestScore = directScore;
    }
    const respEntries = Object.entries(resp);
    for (const [, val] of respEntries) {
      const child = asPlainObject(val);
      if (!child) continue;
      const score = countSharedKeys(before, child);
      if (score > bestScore || (score > 0 && score === bestScore && respEntries.length === 1)) {
        best = child;
        bestScore = score;
      }
    }
    if (best) return best;
    return after;
  }

  if (!before) {
    if (resp && Object.keys(resp).length > 0) {
      const respEntries = Object.entries(resp);
      if (respEntries.length === 1) {
        const onlyChild = asPlainObject(respEntries[0][1]);
        if (onlyChild && Object.keys(onlyChild).length > 0) return onlyChild;
      }
      return resp;
    }
    const req = asPlainObject(after.request);
    if (req && Object.keys(req).length > 0) return req;
  }

  return after;
}

function canonicalAuditValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalAuditValue(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  return `{${sortedKeys
    .map((k) => `${JSON.stringify(k)}:${canonicalAuditValue(obj[k])}`)
    .join(",")}}`;
}

function formatAuditFieldValue(value: unknown): string {
  if (value === null || value === undefined) return "(trống)";
  if (typeof value === "string") return value === "" ? "(trống)" : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/**
 * Builds a field-by-field before/after diff for UC-A11 audit logs.
 * Changed, removed, and added fields are ordered ahead of unchanged fields.
 */
export function buildAuditJsonDiff(
  beforeJson: string | null | undefined,
  afterJson: string | null | undefined
): AuditJsonDiffResult {
  const beforeObj = parseAuditJsonObject(beforeJson);
  const rawAfterObj = parseAuditJsonObject(afterJson);
  const afterObj = rawAfterObj ? unwrapAuditAfterObject(beforeObj, rawAfterObj) : null;

  if (!beforeObj && !afterObj) {
    return {
      rows: [],
      hasBefore: false,
      hasAfter: false,
      changedCount: 0,
      addedCount: 0,
      removedCount: 0,
      unchangedCount: 0,
    };
  }

  const keys: string[] = [];
  const seen = new Set<string>();
  for (const k of Object.keys(beforeObj ?? {})) {
    seen.add(k);
    keys.push(k);
  }
  for (const k of Object.keys(afterObj ?? {})) {
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }

  const diffRows: AuditFieldDiffRow[] = [];
  const unchangedRows: AuditFieldDiffRow[] = [];
  let changedCount = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  for (const key of keys) {
    const inBefore = Boolean(beforeObj && Object.prototype.hasOwnProperty.call(beforeObj, key));
    const inAfter = Boolean(afterObj && Object.prototype.hasOwnProperty.call(afterObj, key));
    const beforeVal = inBefore ? beforeObj![key] : undefined;
    const afterVal = inAfter ? afterObj![key] : undefined;

    if (inBefore && inAfter) {
      const same = canonicalAuditValue(beforeVal) === canonicalAuditValue(afterVal);
      if (same) {
        unchangedCount += 1;
        unchangedRows.push({
          key,
          before: formatAuditFieldValue(beforeVal),
          after: formatAuditFieldValue(afterVal),
          kind: "unchanged",
        });
      } else {
        changedCount += 1;
        diffRows.push({
          key,
          before: formatAuditFieldValue(beforeVal),
          after: formatAuditFieldValue(afterVal),
          kind: "changed",
        });
      }
    } else if (inBefore) {
      removedCount += 1;
      diffRows.push({
        key,
        before: formatAuditFieldValue(beforeVal),
        after: null,
        kind: "removed",
      });
    } else {
      addedCount += 1;
      diffRows.push({
        key,
        before: null,
        after: formatAuditFieldValue(afterVal),
        kind: "added",
      });
    }
  }

  return {
    rows: [...diffRows, ...unchangedRows],
    hasBefore: Boolean(beforeObj),
    hasAfter: Boolean(afterObj),
    changedCount,
    addedCount,
    removedCount,
    unchangedCount,
  };
}
