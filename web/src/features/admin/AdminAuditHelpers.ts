// Pure query builder, filter, and label helpers for Admin Audit Log (/admin/audit-log).
// Zero I/O, zero DOM, safe for server components, route handlers, client components, and Node tests.
import type { GwAuditLog } from "./adminApiTypes.ts";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
  fromDate?: string;
  toDate?: string;
  page?: number;
  pageSize?: number;
}

export function buildAuditLogsQueryParams(filters: AuditLogFilterInput): URLSearchParams {
  const qs = new URLSearchParams();
  const targetType = (filters.targetType ?? "").trim();
  const actorId = (filters.actorId ?? "").trim();
  const targetId = (filters.targetId ?? "").trim();
  if (targetType) qs.set("target_type", targetType);
  if (actorId) qs.set("actor_id", actorId);
  if (targetId) qs.set("target_id", targetId);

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
  "seller.shop_bank_account.add": "Cửa hàng thêm tài khoản ngân hàng",
  "seller.shop_bank_account.verify_otp": "Cửa hàng xác minh OTP tài khoản ngân hàng",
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
  "POST /api/v1/admin/payouts/{id}/decision": "Duyệt yêu cầu rút tiền cửa hàng",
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

export function getAdminAuditActionLabelVi(action: string): string {
  const key = (action ?? "").trim();
  if (!key) return "Thao tác quản trị";
  const direct = ADMIN_AUDIT_ACTION_LABELS[key];
  if (direct) return direct;

  // Normalize extra spaces or lowercase HTTP method in `METHOD /api/v1/admin/...`
  const routeMatch = /^([a-zA-Z]+)\s+(\/\S+)$/.exec(key);
  if (routeMatch) {
    const normalized = `${routeMatch[1].toUpperCase()} ${routeMatch[2]}`;
    if (ADMIN_AUDIT_ACTION_LABELS[normalized]) {
      return ADMIN_AUDIT_ACTION_LABELS[normalized];
    }
  }
  return "Thao tác quản trị";
}

export function filterAuditLogsClientSide(
  logs: readonly GwAuditLog[],
  opts: { actionQuery?: string; roleFilter?: string }
): GwAuditLog[] {
  const actionQ = (opts.actionQuery ?? "").trim().toLowerCase();
  const role = (opts.roleFilter ?? "").trim().toLowerCase();
  return logs.filter((log) => {
    if (role && role !== "all" && log.actor_role.toLowerCase() !== role) {
      return false;
    }
    if (!actionQ) return true;
    return (
      log.action.toLowerCase().includes(actionQ) ||
      getAdminAuditActionLabelVi(log.action).toLowerCase().includes(actionQ) ||
      (log.reason ?? "").toLowerCase().includes(actionQ) ||
      log.target_id.toLowerCase().includes(actionQ) ||
      log.actor_id.toLowerCase().includes(actionQ)
    );
  });
}
