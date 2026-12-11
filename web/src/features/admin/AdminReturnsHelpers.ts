// Pure validation and display helpers for Admin Returns (/admin/disputes) and path ID validation.
// Zero I/O, zero DOM, safe for server components, BFF route handlers, client components, and Node tests.
import type {
  GatewayReturnRequest,
  ReturnAdminDecision,
  ReturnFeeBearer,
} from "../../lib/gateway-types.ts";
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
}

export interface DisputeOrderItemView {
  id: string;
  productName: string;
  variantName: string;
  quantity: number;
  unitPriceVnd: number;
  lineTotalVnd: number;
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
    const unitPriceVnd = effective > 0 ? effective : base;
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
