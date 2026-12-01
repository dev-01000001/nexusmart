// Shared DTO types and pure display helpers for Admin Portal backend integration.
import type { PillTone } from "./adminMeta.ts";
import { USER_ROLE_LABELS } from "../../lib/admin-rbac.ts";
import { GATEWAY_ORDER_STATUS_LABELS, GATEWAY_PAYMENT_METHOD_LABELS } from "../../lib/format.ts";
import {
  normalizeSalesChannel,
  normalizeStorefrontShopId,
  type SalesChannel,
} from "../../lib/salesChannel.ts";
import { getPaymentMethodLabel, getPaymentStatusInfo } from "../account/orderMeta.ts";

export interface GwAdminShop {
  id: string;
  owner_user_id: string;
  name: string;
  description: string;
  pickup_address_id: string;
  contact_phone: string;
  business_license_doc: string;
  status: string;
  rejection_reason: string;
  created_at?: string;
  updated_at?: string;
}

export interface GwAccountBalance {
  account_code: string;
  account_type: string;
  debit_total_vnd: number;
  credit_total_vnd: number;
  balance_vnd: number;
}

export interface GwLedgerSummary {
  total_debits_vnd: number;
  total_credits_vnd: number;
  is_balanced: boolean;
  sales_channel?: string;
  accounts: GwAccountBalance[];
}

export interface GwReconciliationItem {
  payment_id: string;
  provider_tx_id: string;
  local_amount_vnd: number;
  provider_amount_vnd: number;
  status: string;
  note: string;
  sales_channel?: string;
  storefront_shop_id?: string;
}

export interface GwReconciliationReport {
  run_id: string;
  matched_count: number;
  missing_local_count: number;
  missing_provider_count: number;
  amount_mismatch_count: number;
  sales_channel?: string;
  items: GwReconciliationItem[];
}

export interface GwAuditLog {
  id: string;
  actor_id: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  before_json: string;
  after_json: string;
  reason: string;
  ip_address: string;
  created_at?: string;
}

export interface GwAdminOrderItem {
  id: string;
  order_id?: string;
  sku_id?: string;
  product_id?: string;
  product_name: string;
  sku_name?: string;
  unit_price_vnd: number;
  effective_unit_price_vnd?: number;
  quantity: number;
  line_total_vnd: number;
}

export interface GwAdminOrder {
  id: string;
  order_code: string;
  shop_id: string;
  buyer_id: string;
  status: string;
  payment_method: string;
  payment_status: string;
  subtotal_vnd: number;
  commission_vnd: number;
  total_payable_vnd: number;
  items?: GwAdminOrderItem[];
  sales_channel?: SalesChannel | string;
  storefront_shop_id?: string;
  created_at?: string;
}

export function normalizeAdminOrder(order: GwAdminOrder): GwAdminOrder {
  const salesChannel = normalizeSalesChannel(order.sales_channel);
  return {
    ...order,
    sales_channel: salesChannel,
    storefront_shop_id: normalizeStorefrontShopId(order.storefront_shop_id, salesChannel),
  };
}

export function getAdminOrderStatusMeta(status: string): { label: string; tone: PillTone } {
  const normalized = status
    .trim()
    .toUpperCase()
    .replace(/^ORDER_STATUS_/, "");
  switch (normalized) {
    case "PENDING":
    case "PENDING_PAYMENT":
      return { label: GATEWAY_ORDER_STATUS_LABELS.PENDING, tone: "warning" };
    case "PAID":
      return { label: "Đã thanh toán", tone: "positive" };
    case "CONFIRMED":
      return { label: GATEWAY_ORDER_STATUS_LABELS.CONFIRMED, tone: "warning" };
    case "PREPARING":
    case "PROCESSING":
    case "PACKING":
      return { label: GATEWAY_ORDER_STATUS_LABELS.PREPARING, tone: "neutral" };
    case "SHIPPING":
    case "SHIPPED":
      return { label: GATEWAY_ORDER_STATUS_LABELS.SHIPPING, tone: "neutral" };
    case "DELIVERED":
      return { label: GATEWAY_ORDER_STATUS_LABELS.DELIVERED, tone: "positive" };
    case "COMPLETED":
      return { label: GATEWAY_ORDER_STATUS_LABELS.COMPLETED, tone: "positive" };
    case "RETURN_REQUESTED":
      return { label: GATEWAY_ORDER_STATUS_LABELS.RETURN_REQUESTED, tone: "warning" };
    case "RETURN_APPROVED":
      return { label: "Đã duyệt trả hàng", tone: "warning" };
    case "RETURN_REJECTED":
      return { label: "Từ chối trả hàng", tone: "negative" };
    case "RETURNING":
      return { label: "Đang hoàn hàng", tone: "warning" };
    case "RETURNED":
      return { label: GATEWAY_ORDER_STATUS_LABELS.RETURNED, tone: "negative" };
    case "REFUNDED":
      return { label: "Đã hoàn tiền", tone: "positive" };
    case "CANCELLED":
    case "CANCELED":
      return { label: GATEWAY_ORDER_STATUS_LABELS.CANCELLED, tone: "negative" };
    case "EXPIRED":
      return { label: "Hết hạn thanh toán", tone: "negative" };
    case "PAYMENT_FAILED":
      return { label: "Thanh toán thất bại", tone: "negative" };
    case "UNSPECIFIED":
    case "":
    default:
      return { label: "Đang xử lý", tone: "neutral" };
  }
}

export function formatAdminOrderPaymentDisplay(
  order: Pick<GwAdminOrder, "status" | "payment_method" | "payment_status">
): string {
  const methodLabel = getPaymentMethodLabel(order.payment_method);
  const statusInfo = getPaymentStatusInfo(order.payment_status, order.payment_method, order.status);
  return `${methodLabel} (${statusInfo.label})`;
}

export interface GwAdminProduct {
  id: string;
  shop_id: string;
  category_id: string;
  name: string;
  description: string;
  images: string[];
  status: string;
  rejection_reason: string;
  min_price_vnd: number;
  max_price_vnd: number;
  skus: Array<{
    id: string;
    sku_code: string;
    name: string;
    price_vnd: number;
    stock: number;
    available_stock: number;
  }>;
  created_at?: string;
}

export interface GwAdminFlashSaleItem {
  id: string;
  flash_sale_id: string;
  shop_id: string;
  sku_id: string;
  flash_price_vnd: number;
  total_slots: number;
  remaining_slots: number;
  per_user_limit: number;
  status: string;
  rejection_reason: string;
}

export interface GwAdminFlashSale {
  id: string;
  name: string;
  starts_at?: string;
  ends_at?: string;
  items: GwAdminFlashSaleItem[];
}

export function getAdminShopStatusMeta(
  status: string,
  rejectionReason?: string | null
): { label: string; tone: PillTone } {
  switch ((status ?? "").trim().toUpperCase()) {
    case "PENDING":
      if ((rejectionReason ?? "").trim()) {
        return { label: "Yêu cầu bổ sung", tone: "warning" };
      }
      return { label: "Chờ duyệt", tone: "warning" };
    case "ACTIVE":
      return { label: "Đang hoạt động", tone: "positive" };
    case "REJECTED":
      return { label: "Đã từ chối", tone: "negative" };
    case "SUSPENDED":
      return { label: "Tạm khóa", tone: "negative" };
    default:
      return { label: "Đang xử lý", tone: "neutral" };
  }
}

export function getReconItemStatusMeta(status: string): { label: string; tone: PillTone } {
  switch ((status ?? "").trim().toUpperCase()) {
    case "MATCHED":
      return { label: "Khớp", tone: "positive" };
    case "ALREADY_RECONCILED":
      return { label: "Đã đối soát trước đó", tone: "neutral" };
    case "AMOUNT_MISMATCH":
      return { label: "Lệch số tiền", tone: "negative" };
    case "MISSING_LOCAL":
      return { label: "Thiếu trên hệ thống", tone: "negative" };
    case "MISSING_PROVIDER":
      return { label: "Thiếu ở đối tác", tone: "warning" };
    case "NOT_DELIVERED":
      return { label: "Chưa giao hàng", tone: "warning" };
    default:
      return { label: "Đang kiểm tra", tone: "neutral" };
  }
}

export function getAccountTypeLabelVi(accountType: string): string {
  switch ((accountType ?? "").trim().toUpperCase()) {
    case "ASSET":
      return "Tài sản";
    case "LIABILITY":
      return "Công nợ phải trả";
    case "EQUITY":
      return "Vốn chủ sở hữu";
    case "REVENUE":
      return "Doanh thu nền tảng";
    case "EXPENSE":
      return "Chi phí / hoàn trả";
    default:
      return "Tài khoản sổ cái";
  }
}

export function getAuditTargetLabelVi(targetType: string): string {
  switch ((targetType ?? "").trim().toLowerCase()) {
    case "shop":
      return "Cửa hàng";
    case "site":
      return "Website cửa hàng";
    case "domain":
      return "Tên miền riêng";
    case "shop_bank_account":
      return "Tài khoản ngân hàng cửa hàng";
    case "shop_suspension_approval":
      return "Phê duyệt tạm khóa cửa hàng";
    case "user":
      return "Tài khoản";
    case "product":
      return "Sản phẩm";
    case "category":
      return "Danh mục";
    case "banned_keyword":
      return "Từ khóa cấm";
    case "voucher":
      return "Mã giảm giá";
    case "flash_sale":
      return "Flash Sale";
    case "flash_sale_item":
      return "Sản phẩm Flash Sale";
    case "coin":
      return "Xu thành viên";
    case "order":
      return "Đơn hàng";
    case "payment":
      return "Đối soát";
    case "refund":
      return "Hoàn tiền";
    case "payout":
      return "Yêu cầu rút tiền";
    case "reconciliation_item":
      return "Đối soát giao dịch";
    case "reconciliation_run":
      return "Phiên đối soát COD";
    case "return_request":
      return "Trả hàng/Hoàn tiền & khiếu nại";
    case "carrier":
      return "Đơn vị vận chuyển";
    case "payment_method_config":
      return "Phương thức thanh toán";
    case "category_fee_schedule":
      return "Biểu phí ngành hàng";
    case "payment_fee_config":
      return "Cấu hình phí thanh toán";
    case "search_reindex":
      return "Dựng lại chỉ mục tìm kiếm";
    default:
      return "Hệ thống";
  }
}

export function getAuditActionLabelVi(action: string): string {
  switch (action) {
    case "admin.shop.review":
      return "Thẩm định hồ sơ cửa hàng";
    case "admin.user.status":
      return "Cập nhật trạng thái tài khoản";
    case "admin.user.role":
      return "Thay đổi phân quyền tài khoản";
    case "admin.site.suspend":
      return "Tạm khóa website cửa hàng";
    case "admin.site.unsuspend":
      return "Mở khóa website cửa hàng";
    case "site.save_draft":
      return "Lưu bản nháp website";
    case "site.publish":
      return "Xuất bản website cửa hàng";
    case "site.rollback":
      return "Khôi phục phiên bản website";
    default:
      return "Thao tác quản trị";
  }
}

export function getAdminPaymentMethodLabelVi(method: string | null | undefined): string {
  const key = (method ?? "").trim().toUpperCase();
  if (!key) return "Khác";
  return (GATEWAY_PAYMENT_METHOD_LABELS as Record<string, string>)[key] ?? "Khác";
}

export function getReconciliationRunStatusMeta(status: string | null | undefined): {
  label: string;
  tone: PillTone;
} {
  switch ((status ?? "").trim().toUpperCase()) {
    case "COMPLETED":
      return { label: "Hoàn tất", tone: "positive" };
    case "RUNNING":
      return { label: "Đang chạy", tone: "warning" };
    case "PENDING":
    case "QUEUED":
      return { label: "Chờ xử lý", tone: "warning" };
    case "FAILED":
      return { label: "Thất bại", tone: "negative" };
    default:
      return { label: "Khác", tone: "neutral" };
  }
}

export function getActorRoleLabelVi(role: string | null | undefined): string {
  const key = (role ?? "").trim().toLowerCase();
  if (!key || key === "system") return "Hệ thống";
  return (USER_ROLE_LABELS as Record<string, string>)[key] ?? "Khác";
}

export function getProductReviewStatusMeta(status: string): { label: string; tone: PillTone } {
  switch (status.toUpperCase()) {
    case "PENDING":
      return { label: "Chờ duyệt", tone: "warning" };
    case "APPROVED":
      return { label: "Đã duyệt", tone: "positive" };
    case "REJECTED":
      return { label: "Đã từ chối", tone: "negative" };
    case "OUT_OF_STOCK":
      return { label: "Hết hàng", tone: "neutral" };
    case "HIDDEN":
      return { label: "Đang ẩn", tone: "neutral" };
    case "DRAFT":
      return { label: "Bản nháp", tone: "neutral" };
    case "SUSPENDED":
      return { label: "Tạm khóa", tone: "negative" };
    default:
      return { label: "Đang xử lý", tone: "neutral" };
  }
}

export function getSearchReindexStatusMeta(status: string | null | undefined): {
  label: string;
  tone: PillTone;
  state: "RUNNING" | "COMPLETED" | "FAILED" | "UNKNOWN";
} {
  switch ((status ?? "").trim().toUpperCase()) {
    case "RUNNING":
      return { label: "Đang chạy", tone: "warning", state: "RUNNING" };
    case "COMPLETED":
      return { label: "Hoàn tất", tone: "positive", state: "COMPLETED" };
    case "FAILED":
      return { label: "Thất bại", tone: "negative", state: "FAILED" };
    default:
      return { label: "Đang xử lý", tone: "neutral", state: "UNKNOWN" };
  }
}

export interface GwAdminProductExtended extends GwAdminProduct {
  slug?: string;
  flagged_keywords?: string[];
  rating_avg_x100?: number;
  review_count?: number;
}

export interface GwAdminFlashSaleItemExtended extends GwAdminFlashSaleItem {
  original_price_vnd?: number;
  created_at?: string;
}

export interface GwAdminFlashSaleExtended extends GwAdminFlashSale {
  status?: string;
  min_discount_percent?: number;
  category_ids?: string[];
  items: GwAdminFlashSaleItemExtended[];
}

export interface GwReconciliationReportExtended extends GwReconciliationReport {
  auto_healed_count?: number;
}

export interface GwReconciliationRunSummaryExtended {
  run_id: string;
  run_type: string;
  provider: string;
  run_date: string;
  file_name?: string;
  sales_channel?: string;
  total_rows: number;
  matched_count: number;
  already_reconciled_count: number;
  missing_local_count: number;
  missing_provider_count: number;
  amount_mismatch_count: number;
  not_delivered_count: number;
  total_matched_vnd: number;
  status: string;
  created_by: string;
  created_at?: string;
}
