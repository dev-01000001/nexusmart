// Pure validation and display helpers for Admin Returns (/admin/disputes) and path ID validation.
// Zero I/O, zero DOM, safe for server components, BFF route handlers, client components, and Node tests.
import type {
  GatewayReturnRequest,
  ReturnAdminDecision,
  ReturnFeeBearer,
} from "../../lib/gateway-types.ts";
import { formatVnd } from "../../lib/format.ts";
import { formatVariantLabel } from "../../lib/formatVariant.ts";
import type { ValidationResult } from "./adminComplaintsTypes.ts";

const SAFE_PATH_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVIDENCE_FILENAME_RE = /^[0-9a-f]{64}\.(jpg|png|webp)$/;

export type AdminReturnDecision = ReturnAdminDecision | "EXCHANGE";

export type AdminReturnRequest = GatewayReturnRequest & {
  return_type?: "REFUND" | "EXCHANGE" | string;
  exchange_sku_id?: string;
  replacement_order_id?: string;
  evidence_keys?: string[];
  seller_evidence_keys?: string[];
};

export interface AdminCaseChatMessage {
  id: string;
  conversation_id?: string;
  seq?: number;
  sender_id: string;
  sender_role: string;
  kind: string;
  body: string;
  ref_id?: string;
  metadata?: Record<string, unknown>;
  is_auto_reply?: boolean;
  created_at?: string;
}

export interface AdminCaseConversationResponse {
  conversation: {
    id: string;
    buyer_id?: string;
    shop_id?: string;
    shop_name?: string;
    buyer_name?: string;
    created_at?: string;
  } | null;
  items: AdminCaseChatMessage[];
  next_page_token: string;
  has_more: boolean;
}

export const RETURN_ADMIN_DECISIONS: readonly AdminReturnDecision[] = [
  "REFUND",
  "RETURN_AND_REFUND",
  "EXCHANGE",
  "REQUEST_EVIDENCE",
  "REJECT",
] as const;

export const RETURN_FEE_BEARERS: readonly ReturnFeeBearer[] = [
  "SELLER",
  "BUYER",
  "PLATFORM",
] as const;

export interface ValidatedReturnResolution {
  decision: AdminReturnDecision;
  note: string;
  return_fee_bearer: "" | ReturnFeeBearer;
  exchange_sku_id?: string;
}

export interface ParsedAdminEvidenceParams {
  orderId: string;
  filename: string;
  contentType: "image/jpeg" | "image/png" | "image/webp";
}

export interface ParsedPrivateEvidenceKey {
  key: string;
  orderId: string;
  filename: string;
  href: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Validates path parameter IDs forwarded by BFF routes to the gateway.
 * Rejects empty values, path traversal, slashes, whitespace, encoded separators, and oversized IDs.
 */
export function isValidAdminPathId(raw: string | null | undefined): boolean {
  const clean = (raw ?? "").trim();
  if (!clean) return false;
  return SAFE_PATH_ID_RE.test(clean);
}

/**
 * Matches backend services/order AdminResolveReturn: only ESCALATED and EVIDENCE_REQUESTED
 * return disputes can receive an admin arbitration decision.
 */
export function canAdminResolveReturn(status: string | null | undefined): boolean {
  const norm = (status ?? "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_STATUS_/, "");
  return norm === "ESCALATED" || norm === "EVIDENCE_REQUESTED";
}

export function getReturnDecisionLabelVi(decision: string): string {
  switch (decision.trim().toUpperCase()) {
    case "REFUND":
      return "Hoàn tiền ngay (không cần gửi trả hàng)";
    case "RETURN_AND_REFUND":
      return "Trả hàng và hoàn tiền";
    case "EXCHANGE":
      return "Đổi hàng (tạo đơn thay thế 0₫)";
    case "REQUEST_EVIDENCE":
      return "Yêu cầu khách hàng bổ sung bằng chứng";
    case "REJECT":
      return "Từ chối khiếu nại";
    default:
      return "Phân xử yêu cầu";
  }
}

export function getReturnTypeLabelVi(returnType: string | null | undefined): string {
  const norm = (returnType ?? "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_TYPE_/, "");
  return norm === "EXCHANGE" ? "Đổi hàng" : "Trả hàng/Hoàn tiền";
}

export function isAdminExchangeReturn(ret: {
  return_type?: string | null;
  status?: string | null;
}): boolean {
  const normType = (ret.return_type ?? "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_TYPE_/, "");
  if (normType === "EXCHANGE") return true;
  const normStatus = (ret.status ?? "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_STATUS_/, "");
  return normStatus === "EXCHANGED";
}

export type AdminReturnAmountDisplay =
  | {
      isExchange: true;
      refundAmountVnd: null;
      tableLabel: string;
      mobileLabel: string;
      detailTerm: string;
      detailValue: string;
    }
  | {
      isExchange: false;
      refundAmountVnd: number;
      tableLabel: null;
      mobileLabel: null;
      detailTerm: string;
      detailValue: null;
    };

/**
 * Resolves how amount/type is shown for an admin return/dispute row or inspector.
 * EXCHANGE requests create a 0-VND replacement order with no refund and never return a refund amount.
 */
export function getAdminReturnAmountDisplay(ret: {
  return_type?: string | null;
  status?: string | null;
  refund_amount_vnd?: number | null;
}): AdminReturnAmountDisplay {
  if (isAdminExchangeReturn(ret)) {
    return {
      isExchange: true,
      refundAmountVnd: null,
      tableLabel: "Đổi hàng",
      mobileLabel: "Đổi hàng, không hoàn tiền",
      detailTerm: "Hình thức",
      detailValue: "Đổi sang phân loại khác, không hoàn tiền",
    };
  }
  const raw = Number(ret.refund_amount_vnd ?? 0);
  const refundAmountVnd = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 0;
  return {
    isExchange: false,
    refundAmountVnd,
    tableLabel: null,
    mobileLabel: null,
    detailTerm: "Số tiền hoàn dự kiến",
    detailValue: null,
  };
}

/**
 * Formats the secondary metadata line for escalated returns on Admin Overview.
 * Never shows "Hoàn dự kiến ..." for EXCHANGE requests.
 */
export function formatAdminReturnOverviewMeta(ret: {
  return_type?: string | null;
  status?: string | null;
  refund_amount_vnd?: number | null;
  reason?: string | null;
}): string {
  const display = getAdminReturnAmountDisplay(ret);
  if (display.isExchange) {
    return "Đổi hàng, không hoàn tiền";
  }
  if (display.refundAmountVnd > 0) {
    return `Hoàn dự kiến ${formatVnd(display.refundAmountVnd)}`;
  }
  return (ret.reason ?? "").trim() || "Đang khiếu nại";
}

export interface AdminReturnCopy {
  isExchange: boolean;
  sheetTitlePrefix: string;
  reasonHeading: string;
  radioAriaLabel: string;
  closedConversationNotice: string;
}

export function getAdminReturnCopy(ret: {
  return_type?: string | null;
  status?: string | null;
}): AdminReturnCopy {
  if (isAdminExchangeReturn(ret)) {
    return {
      isExchange: true,
      sheetTitlePrefix: "Yêu cầu đổi hàng",
      reasonHeading: "Lý do khách hàng yêu cầu đổi hàng",
      radioAriaLabel: "Chọn quyết định phân xử yêu cầu đổi hàng",
      closedConversationNotice:
        "Yêu cầu đổi hàng đã đóng hoặc đã hoàn tất nên không thể xem lịch sử trao đổi.",
    };
  }
  return {
    isExchange: false,
    sheetTitlePrefix: "Yêu cầu trả hàng/hoàn tiền",
    reasonHeading: "Lý do khách hàng yêu cầu trả hàng",
    radioAriaLabel: "Chọn quyết định phân xử yêu cầu trả hàng/hoàn tiền",
    closedConversationNotice:
      "Yêu cầu trả hàng/hoàn tiền đã đóng hoặc đã hoàn tiền nên không thể xem lịch sử trao đổi.",
  };
}

export function getAdminReturnResolveToast(
  orderLabel: string,
  decision: AdminReturnDecision,
  returnType?: string | null
): string {
  if (decision === "EXCHANGE") {
    return `Đã chấp nhận đổi hàng đơn ${orderLabel} và tạo đơn thay thế 0₫.`;
  }
  if (decision === "REJECT" && isAdminExchangeReturn({ return_type: returnType })) {
    return `Đã từ chối yêu cầu đổi hàng đơn ${orderLabel}.`;
  }
  return `Đã phân xử đơn ${orderLabel}: ${getReturnDecisionLabelVi(decision)}.`;
}

export interface AdminExchangeSkuOption {
  skuId: string;
  productId: string;
  productName: string;
  variantLabel: string;
  skuCode: string;
  availableStock: number | null;
  isActive: boolean;
}

export interface AdminExchangeSkuDisplay {
  skuId: string;
  label: string;
  shortLabel: string;
  skuCode: string;
  placeholder: string;
  isFallback: boolean;
}

export interface AdminSkuSourceProduct {
  id?: string | null;
  name?: string | null;
  skus?: ReadonlyArray<{
    id?: string | null;
    sku_code?: string | null;
    name?: string | null;
    attributes?: Record<string, string> | null;
    available_stock?: number | null;
    is_active?: boolean | null;
  }> | null;
}

export interface AdminSkuSourceOrderItem {
  sku_id?: string | null;
  product_id?: string | null;
  product_name?: string | null;
  sku_name?: string | null;
}

export function buildAdminExchangeSkuOptions(input: {
  products?: ReadonlyArray<AdminSkuSourceProduct | null | undefined>;
  orderItems?: ReadonlyArray<AdminSkuSourceOrderItem | null | undefined>;
}): AdminExchangeSkuOption[] {
  const seen = new Map<string, AdminExchangeSkuOption>();

  for (const product of input.products ?? []) {
    if (!product) continue;
    const productId = (product.id ?? "").trim();
    const productName = (product.name ?? "").trim();
    for (const sku of product.skus ?? []) {
      const skuId = (sku?.id ?? "").trim();
      if (!skuId) continue;
      const key = skuId.toLowerCase();
      if (seen.has(key)) continue;
      const variantLabel = formatVariantLabel({
        attributes: sku.attributes,
        skuName: sku.name,
      });
      const skuCode = (sku.sku_code ?? "").trim();
      const avail =
        typeof sku.available_stock === "number" && Number.isFinite(sku.available_stock)
          ? Math.max(0, Math.trunc(sku.available_stock))
          : null;
      seen.set(key, {
        skuId,
        productId,
        productName,
        variantLabel,
        skuCode,
        availableStock: avail,
        isActive: sku.is_active !== false,
      });
    }
  }

  for (const item of input.orderItems ?? []) {
    if (!item) continue;
    const skuId = (item.sku_id ?? "").trim();
    if (!skuId) continue;
    const key = skuId.toLowerCase();
    if (seen.has(key)) continue;
    seen.set(key, {
      skuId,
      productId: (item.product_id ?? "").trim(),
      productName: (item.product_name ?? "").trim(),
      variantLabel: formatVariantLabel({ skuName: item.sku_name }),
      skuCode: "",
      availableStock: null,
      isActive: true,
    });
  }

  return Array.from(seen.values());
}

/**
 * Formats an exchange SKU ID for Admin Disputes UI without exposing a raw 36-char UUID as primary text
 * or input placeholder.
 */
export function formatAdminExchangeSkuDisplay(
  rawSkuId: string | null | undefined,
  options: ReadonlyArray<AdminExchangeSkuOption> = []
): AdminExchangeSkuDisplay | null {
  const cleanId = (rawSkuId ?? "").trim();
  if (!cleanId) return null;

  const targetLower = cleanId.toLowerCase();
  const matched = options.find((opt) => opt.skuId.toLowerCase() === targetLower);

  if (matched) {
    if (matched.variantLabel) {
      const label = matched.productName
        ? `${matched.productName} (${matched.variantLabel})`
        : matched.variantLabel;
      return {
        skuId: cleanId,
        label,
        shortLabel: matched.variantLabel,
        skuCode: matched.skuCode,
        placeholder: `Để trống để giữ phân loại khách đã chọn (${matched.variantLabel})`,
        isFallback: false,
      };
    }
    if (matched.skuCode) {
      const label = matched.productName
        ? `${matched.productName} (${matched.skuCode})`
        : `Mã phân loại ${matched.skuCode}`;
      return {
        skuId: cleanId,
        label,
        shortLabel: matched.skuCode,
        skuCode: matched.skuCode,
        placeholder: `Để trống để giữ phân loại khách đã chọn (${matched.skuCode})`,
        isFallback: false,
      };
    }
  }

  const shortToken = UUID_RE.test(cleanId) ? cleanId.slice(0, 8) : cleanId;
  const fallbackLabel = `Mã phân loại ${shortToken}`;
  return {
    skuId: cleanId,
    label: fallbackLabel,
    shortLabel: fallbackLabel,
    skuCode: "",
    placeholder: `Để trống để giữ phân loại khách đã chọn (${fallbackLabel})`,
    isFallback: true,
  };
}

export function isCaseConversationReadable(status: string | null | undefined): boolean {
  const norm = (status ?? "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_STATUS_/, "");
  return norm !== "CLOSED" && norm !== "REFUNDED";
}

export function parseAdminOrderEvidenceParams(
  orderId: string | null | undefined,
  filename: string | null | undefined
): ParsedAdminEvidenceParams | null {
  const cleanOrderId = (orderId ?? "").trim();
  const cleanName = (filename ?? "").trim();
  if (!UUID_RE.test(cleanOrderId)) return null;
  const match = EVIDENCE_FILENAME_RE.exec(cleanName);
  if (!match) return null;
  const ext = match[1];
  const contentType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return {
    orderId: cleanOrderId,
    filename: cleanName,
    contentType,
  };
}

export function parsePrivateEvidenceKey(
  rawKey: string | null | undefined,
  expectedOrderId?: string | null
): ParsedPrivateEvidenceKey | null {
  const clean = (rawKey ?? "").trim();
  if (!clean.startsWith("evidence/")) return null;
  const parts = clean.split("/");
  if (parts.length !== 3 || parts[0] !== "evidence") return null;
  const parsed = parseAdminOrderEvidenceParams(parts[1], parts[2]);
  if (!parsed) return null;
  const expected = (expectedOrderId ?? "").trim();
  if (expected && parsed.orderId.toLowerCase() !== expected.toLowerCase()) {
    return null;
  }
  return {
    key: `evidence/${parsed.orderId}/${parsed.filename}`,
    orderId: parsed.orderId,
    filename: parsed.filename,
    href: `/api/admin/orders/${encodeURIComponent(parsed.orderId)}/evidence/${encodeURIComponent(parsed.filename)}`,
  };
}

export function getReturnFeeBearerLabelVi(bearer: string | null | undefined): string {
  switch ((bearer ?? "").trim().toUpperCase()) {
    case "SELLER":
      return "Cửa hàng chịu phí";
    case "BUYER":
      return "Khách hàng chịu phí";
    case "PLATFORM":
      return "Nền tảng hỗ trợ phí";
    default:
      return "Chưa ấn định";
  }
}

export function validateReturnResolveInput(
  input: unknown,
  opts: { goodsReceived?: boolean; requireExchangeSkuId?: boolean } = {}
): ValidationResult<ValidatedReturnResolution> {
  const rec = asRecord(input);
  const rawDecision = asString(rec.decision).toUpperCase();
  if (!(RETURN_ADMIN_DECISIONS as readonly string[]).includes(rawDecision)) {
    return {
      ok: false,
      code: "INVALID_DECISION",
      message: "Quyết định phân xử yêu cầu trả hàng/hoàn tiền không hợp lệ.",
    };
  }
  const decision = rawDecision as AdminReturnDecision;

  if (opts.goodsReceived && decision === "RETURN_AND_REFUND") {
    return {
      ok: false,
      code: "GOODS_ALREADY_RECEIVED",
      message: "Cửa hàng đã nhận hàng trả; vui lòng chọn hoàn tiền trực tiếp hoặc từ chối.",
    };
  }

  const exchangeSkuId = asString(rec.exchange_sku_id);
  if (decision === "EXCHANGE") {
    if (exchangeSkuId && !isValidAdminPathId(exchangeSkuId)) {
      return {
        ok: false,
        code: "INVALID_EXCHANGE_SKU_ID",
        message: "Mã SKU đổi hàng không hợp lệ.",
      };
    }
    if (opts.requireExchangeSkuId && !exchangeSkuId) {
      return {
        ok: false,
        code: "EXCHANGE_SKU_REQUIRED",
        message: "Vui lòng chọn hoặc nhập mã SKU sản phẩm cần đổi.",
      };
    }
  }

  const rawBearer = asString(rec.return_fee_bearer).toUpperCase();
  if (rawBearer && !(RETURN_FEE_BEARERS as readonly string[]).includes(rawBearer)) {
    return {
      ok: false,
      code: "INVALID_FEE_BEARER",
      message: "Bên chịu phí hoàn hàng không hợp lệ.",
    };
  }

  const note = asString(rec.note);
  if ((decision === "REJECT" || decision === "REQUEST_EVIDENCE") && note.length < 4) {
    return {
      ok: false,
      code: "NOTE_REQUIRED",
      message:
        decision === "REQUEST_EVIDENCE"
          ? "Vui lòng ghi rõ loại bằng chứng cần khách hàng bổ sung (tối thiểu 4 ký tự)."
          : "Vui lòng nhập lý do từ chối khiếu nại (tối thiểu 4 ký tự).",
    };
  }
  if (note.length > 2000) {
    return {
      ok: false,
      code: "NOTE_TOO_LONG",
      message: "Ghi chú phân xử không được vượt quá 2.000 ký tự.",
    };
  }

  const returnFeeBearer: "" | ReturnFeeBearer =
    decision === "RETURN_AND_REFUND" || decision === "REFUND"
      ? (rawBearer as "" | ReturnFeeBearer)
      : "";

  const value: ValidatedReturnResolution = {
    decision,
    note,
    return_fee_bearer: returnFeeBearer,
    ...(decision === "EXCHANGE" && exchangeSkuId ? { exchange_sku_id: exchangeSkuId } : {}),
  };

  return {
    ok: true,
    value,
  };
}

export interface DisputeOrderItemInput {
  id?: string | null;
  product_name?: string | null;
  sku_name?: string | null;
  quantity?: number | null;
  unit_price_vnd?: number | null;
  effective_unit_price_vnd?: number | null;
  line_total_vnd?: number | null;
  gift_program_id?: string | null;
}

export interface DisputeOrderItemView {
  id: string;
  productName: string;
  variantName: string;
  quantity: number;
  unitPriceVnd: number;
  lineTotalVnd: number;
  isGift: boolean;
}

/**
 * Normalizes order line items returned by `/api/admin/orders/[id]` for the dispute detail Sheet
 * (UC-A05), using effective unit price when discounted and computing integer VND line totals.
 */
export function normalizeDisputeOrderItems(
  order: { items?: readonly DisputeOrderItemInput[] | null } | null | undefined
): DisputeOrderItemView[] {
  const rawItems = Array.isArray(order?.items) ? order.items : [];
  return rawItems.map((item, idx) => {
    const id = (item.id ?? "").trim() || `item-${idx}-fallback`;
    const productName = (item.product_name ?? "").trim() || "Sản phẩm";
    const variantName = (item.sku_name ?? "").trim();
    const quantity =
      typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
        ? Math.trunc(item.quantity)
        : 1;
    const effective =
      typeof item.effective_unit_price_vnd === "number" &&
      Number.isFinite(item.effective_unit_price_vnd) &&
      item.effective_unit_price_vnd > 0
        ? Math.trunc(item.effective_unit_price_vnd)
        : 0;
    const base =
      typeof item.unit_price_vnd === "number" &&
      Number.isFinite(item.unit_price_vnd) &&
      item.unit_price_vnd > 0
        ? Math.trunc(item.unit_price_vnd)
        : 0;
    // A gift cost 0₫: without this it would be shown at its list price in a refund decision.
    const isGift = Boolean(item.gift_program_id);
    const unitPriceVnd = isGift ? 0 : effective > 0 ? effective : base;
    const rawLineTotal =
      typeof item.line_total_vnd === "number" &&
      Number.isFinite(item.line_total_vnd) &&
      item.line_total_vnd > 0
        ? Math.trunc(item.line_total_vnd)
        : 0;
    const lineTotalVnd = rawLineTotal > 0 ? rawLineTotal : unitPriceVnd * quantity;

    return {
      id,
      productName,
      variantName,
      quantity,
      unitPriceVnd,
      lineTotalVnd,
      isGift,
    };
  });
}

export function maskEmailForAdmin(email: string | null | undefined): string {
  const clean = (email ?? "").trim();
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0 || atIdx >= clean.length - 1) return "";
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visible = local.length <= 1 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/**
 * Formats buyer identity for Admin Dispute Detail (manager-13), falling back cleanly
 * when the viewer role lacks `users.read` or user/order lookup returns no name.
 */
export function formatAdminBuyerDisplay(opts: {
  buyerId: string | null | undefined;
  user?: { full_name?: string | null; email?: string | null } | null;
  recipientName?: string | null;
}): { label: string; shortCode: string } {
  const shortCode = (opts.buyerId ?? "").trim().slice(0, 8);
  const fullName = (opts.user?.full_name ?? "").trim();
  if (fullName) return { label: fullName, shortCode };
  const masked = maskEmailForAdmin(opts.user?.email);
  if (masked) return { label: masked, shortCode };
  const recipient = (opts.recipientName ?? "").trim();
  if (recipient) return { label: recipient, shortCode };
  return { label: "Khách hàng", shortCode };
}
