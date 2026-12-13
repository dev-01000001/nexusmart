// Pure validation and display helpers for Seller Return Exchange & Private Evidence (UC-B09).
// Zero React/Next runtime imports so unit tests can import directly under node --test.

import { formatVariantLabel } from "../../lib/formatVariant.ts";
import { resolveBuyerReturnRefundSummary } from "../account/orderMeta.ts";
import { isValidResourceId, validateEvidenceUrls } from "./sellerValidation.ts";

export type SellerReturnDecision = "ACCEPT_REFUND" | "ACCEPT_RETURN" | "EXCHANGE" | "REJECT";
export type SellerReturnType = "REFUND" | "EXCHANGE";
export type SellerReturnFilterKey =
  "all" | "PENDING" | "RETURNING" | "RECEIVED" | "ESCALATED" | "DONE";

export const VALID_SELLER_RETURN_DECISIONS: ReadonlySet<SellerReturnDecision> = new Set([
  "ACCEPT_REFUND",
  "ACCEPT_RETURN",
  "EXCHANGE",
  "REJECT",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVIDENCE_FILENAME_RE = /^[0-9a-f]{64}\.(jpg|png|webp)$/;

export interface ParsedSellerEvidenceParams {
  orderId: string;
  filename: string;
  contentType: "image/jpeg" | "image/png" | "image/webp";
}

export interface ParsedSellerPrivateEvidenceKey {
  key: string;
  orderId: string;
  filename: string;
  href: string;
}

export type EvidenceKeysValidationResult =
  { ok: true; keys: string[] } | { ok: false; code: "INVALID_EVIDENCE_KEYS"; message: string };

export interface ValidatedSellerReturnRespondPayload {
  decision: SellerReturnDecision;
  note: string;
  evidence_urls: string[];
  evidence_keys: string[];
  exchange_sku_id?: string;
}

export type SellerReturnRespondValidationResult =
  | { ok: true; value: ValidatedSellerReturnRespondPayload }
  | { ok: false; code: string; message: string };

export function normalizeSellerReturnStatus(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_STATUS_/, "");
}

export function normalizeSellerReturnType(raw: string | null | undefined): SellerReturnType {
  const norm = (raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_TYPE_/, "");
  return norm === "EXCHANGE" ? "EXCHANGE" : "REFUND";
}

export function getSellerReturnTypeLabelVi(raw: string | null | undefined): string {
  return normalizeSellerReturnType(raw) === "EXCHANGE" ? "Đổi hàng" : "Trả hàng/Hoàn tiền";
}

export function isSellerExchangeReturn(ret: {
  return_type?: string | null;
  status?: string | null;
}): boolean {
  return (
    normalizeSellerReturnType(ret.return_type) === "EXCHANGE" ||
    normalizeSellerReturnStatus(ret.status) === "EXCHANGED"
  );
}

export type SellerReturnAmountDisplay =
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
      mobileLabel: string;
      detailTerm: string;
      detailValue: null;
    };

/**
 * Resolves how money/type is presented for a seller return request.
 * EXCHANGE creates a 0-VND replacement order with no refund, so it never returns a refund amount.
 * REFUND shares `resolveBuyerReturnRefundSummary` so pre-REFUNDING deducts buyer-borne return
 * shipping fee identically to buyer UI and REFUNDING/REFUNDED never double-deducts (T27j F3).
 */
export function getSellerReturnAmountDisplay(ret: {
  return_type?: string | null;
  status?: string | null;
  refund_amount_vnd?: number | null;
  return_fee_vnd?: number | null;
  return_fee_bearer?: string | null;
}): SellerReturnAmountDisplay {
  if (isSellerExchangeReturn(ret)) {
    return {
      isExchange: true,
      refundAmountVnd: null,
      tableLabel: "Đổi hàng",
      mobileLabel: "Đổi hàng, không hoàn tiền",
      detailTerm: "Hình thức",
      detailValue: "Đổi sang phân loại khác, không hoàn tiền",
    };
  }
  const summary = resolveBuyerReturnRefundSummary(ret);
  const refundAmountVnd = summary.netRefundAmountVnd ?? 0;
  return {
    isExchange: false,
    refundAmountVnd,
    tableLabel: null,
    mobileLabel: "Hoàn:",
    detailTerm: "Hoàn dự kiến",
    detailValue: null,
  };
}

export interface SellerReturnCopy {
  isExchange: boolean;
  sheetTitlePrefix: string;
  respondHeading: string;
  notePlaceholder: string;
}

export function getSellerReturnCopy(ret: {
  return_type?: string | null;
  status?: string | null;
}): SellerReturnCopy {
  const isExchange = isSellerExchangeReturn(ret);
  if (isExchange) {
    return {
      isExchange: true,
      sheetTitlePrefix: "Yêu cầu đổi hàng",
      respondHeading: "Phản hồi yêu cầu đổi hàng",
      notePlaceholder: "Nhập ghi chú đổi hàng hoặc lý do từ chối...",
    };
  }
  return {
    isExchange: false,
    sheetTitlePrefix: "Yêu cầu trả hàng/hoàn tiền",
    respondHeading: "Phản hồi yêu cầu",
    notePlaceholder: "Nhập hướng dẫn gửi trả hoặc lý do từ chối...",
  };
}

export function getSellerReturnRespondToast(
  decision: SellerReturnDecision,
  returnType?: string | null
): string {
  if (decision === "ACCEPT_REFUND") {
    return "Đã chấp nhận hoàn tiền ngay không cần trả hàng.";
  }
  if (decision === "ACCEPT_RETURN") {
    return "Đã chấp nhận trả hàng và tạo vận đơn chiều trả.";
  }
  if (decision === "EXCHANGE") {
    return "Đã chấp nhận đổi hàng và tạo đơn thay thế 0₫.";
  }
  return normalizeSellerReturnType(returnType) === "EXCHANGE"
    ? "Đã từ chối yêu cầu đổi hàng."
    : "Đã từ chối yêu cầu trả hàng/hoàn tiền.";
}

export interface SellerExchangeSkuOption {
  skuId: string;
  productId: string;
  productName: string;
  variantLabel: string;
  skuCode: string;
  availableStock: number | null;
  isActive: boolean;
}

export interface SellerExchangeSkuDisplay {
  skuId: string;
  label: string;
  shortLabel: string;
  skuCode: string;
  placeholder: string;
  isFallback: boolean;
}

export interface SellerSkuSourceProduct {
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

export interface SellerSkuSourceOrderItem {
  sku_id?: string | null;
  product_id?: string | null;
  product_name?: string | null;
  sku_name?: string | null;
}

/**
 * Builds deduplicated human-readable SKU options from fetched seller products and order items.
 */
export function buildSellerExchangeSkuOptions(input: {
  products?: ReadonlyArray<SellerSkuSourceProduct | null | undefined>;
  orderItems?: ReadonlyArray<SellerSkuSourceOrderItem | null | undefined>;
}): SellerExchangeSkuOption[] {
  const seen = new Map<string, SellerExchangeSkuOption>();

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
 * Formats an exchange SKU ID into a readable variant label.
 * Never returns a raw 36-char UUID as primary label or placeholder; falls back to
 * seller sku_code or `"Mã phân loại <8 chars>"`.
 */
export function formatSellerExchangeSkuDisplay(
  rawSkuId: string | null | undefined,
  options: ReadonlyArray<SellerExchangeSkuOption> = []
): SellerExchangeSkuDisplay | null {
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

export function formatSellerReplacementOrderLabel(
  orderId: string | null | undefined,
  orderCode?: string | null
): string {
  const cleanCode = (orderCode ?? "").trim();
  if (cleanCode) return `Đơn ${cleanCode}`;
  const cleanId = (orderId ?? "").trim();
  if (!cleanId) return "";
  return `Mã đơn ${UUID_RE.test(cleanId) ? cleanId.slice(0, 8) : cleanId}`;
}

/**
 * Matches SellerReturnsClient tab filters. Ensures EXCHANGED is included under DONE.
 */
export function matchesSellerReturnFilter(
  status: string | null | undefined,
  filter: SellerReturnFilterKey
): boolean {
  if (filter === "all") return true;
  const st = normalizeSellerReturnStatus(status);
  if (filter === "PENDING") return st === "PENDING";
  if (filter === "RETURNING") return st === "AWAITING_SHIPMENT" || st === "IN_TRANSIT";
  if (filter === "RECEIVED") return st === "RECEIVED";
  if (filter === "ESCALATED") return st === "ESCALATED" || st === "EVIDENCE_REQUESTED";
  if (filter === "DONE") {
    return (
      st === "REFUNDING" ||
      st === "REFUNDED" ||
      st === "EXCHANGED" ||
      st === "REJECTED" ||
      st === "CLOSED"
    );
  }
  return false;
}

export function countSellerReturnsByFilter(
  items: ReadonlyArray<{ status?: string | null }>
): Record<SellerReturnFilterKey, number> {
  const counts: Record<SellerReturnFilterKey, number> = {
    all: items.length,
    PENDING: 0,
    RETURNING: 0,
    RECEIVED: 0,
    ESCALATED: 0,
    DONE: 0,
  };
  for (const item of items) {
    if (matchesSellerReturnFilter(item.status, "PENDING")) counts.PENDING += 1;
    else if (matchesSellerReturnFilter(item.status, "RETURNING")) counts.RETURNING += 1;
    else if (matchesSellerReturnFilter(item.status, "RECEIVED")) counts.RECEIVED += 1;
    else if (matchesSellerReturnFilter(item.status, "ESCALATED")) counts.ESCALATED += 1;
    else if (matchesSellerReturnFilter(item.status, "DONE")) counts.DONE += 1;
  }
  return counts;
}

/**
 * Validates path params for GET /api/seller/orders/[id]/evidence/[name],
 * mirroring gateway extractStrictEvidenceKey (UUID orderId + 64-hex.(jpg|png|webp)).
 */
export function parseSellerOrderEvidenceParams(
  orderId: string | null | undefined,
  filename: string | null | undefined
): ParsedSellerEvidenceParams | null {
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

/**
 * Parses a private evidence key (`evidence/<order_id>/<64-hex>.(jpg|png|webp)`)
 * into a safe seller BFF image URL.
 */
export function parseSellerPrivateEvidenceKey(
  rawKey: string | null | undefined,
  expectedOrderId?: string | null
): ParsedSellerPrivateEvidenceKey | null {
  const clean = (rawKey ?? "").trim();
  if (!clean.startsWith("evidence/")) return null;
  const parts = clean.split("/");
  if (parts.length !== 3 || parts[0] !== "evidence") return null;
  const parsed = parseSellerOrderEvidenceParams(parts[1], parts[2]);
  if (!parsed) return null;
  const expected = (expectedOrderId ?? "").trim();
  if (expected && parsed.orderId.toLowerCase() !== expected.toLowerCase()) {
    return null;
  }
  return {
    key: `evidence/${parsed.orderId}/${parsed.filename}`,
    orderId: parsed.orderId,
    filename: parsed.filename,
    href: `/api/seller/orders/${encodeURIComponent(parsed.orderId)}/evidence/${encodeURIComponent(parsed.filename)}`,
  };
}

export function validateSellerEvidenceKeys(
  raw: unknown,
  maxCount = 5
): EvidenceKeysValidationResult {
  if (raw === undefined || raw === null) {
    return { ok: true, keys: [] };
  }
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_EVIDENCE_KEYS",
      message: "Danh sách ảnh bằng chứng không đúng định dạng.",
    };
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return {
        ok: false,
        code: "INVALID_EVIDENCE_KEYS",
        message: "Mã ảnh bằng chứng phải là chuỗi hợp lệ.",
      };
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    const parsed = parseSellerPrivateEvidenceKey(trimmed);
    if (!parsed) {
      return {
        ok: false,
        code: "INVALID_EVIDENCE_KEYS",
        message: "Mã ảnh bằng chứng không hợp lệ.",
      };
    }
    if (!seen.has(parsed.key)) {
      seen.add(parsed.key);
      cleaned.push(parsed.key);
    }
  }
  if (cleaned.length > maxCount) {
    return {
      ok: false,
      code: "INVALID_EVIDENCE_KEYS",
      message: `Tối đa ${maxCount} ảnh bằng chứng cho mỗi yêu cầu.`,
    };
  }
  return { ok: true, keys: cleaned };
}

export function validateSellerReturnRespondInput(
  raw: unknown
): SellerReturnRespondValidationResult {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const decisionRaw = typeof obj.decision === "string" ? obj.decision.trim().toUpperCase() : "";
  if (!VALID_SELLER_RETURN_DECISIONS.has(decisionRaw as SellerReturnDecision)) {
    return {
      ok: false,
      code: "INVALID_RETURN_DECISION",
      message: "Phương án phản hồi không hợp lệ.",
    };
  }
  const decision = decisionRaw as SellerReturnDecision;

  const note = typeof obj.note === "string" ? obj.note.trim().slice(0, 1000) : "";
  if (decision === "REJECT" && note.length < 5) {
    return {
      ok: false,
      code: "INVALID_RETURN_NOTE",
      message: "Vui lòng nhập ghi chú hoặc lý do từ chối (tối thiểu 5 ký tự).",
    };
  }

  const evidence = validateEvidenceUrls(obj.evidence_urls, 5);
  if (!evidence.ok) {
    return { ok: false, code: evidence.code, message: evidence.message };
  }

  const evidenceKeys = validateSellerEvidenceKeys(obj.evidence_keys, 5);
  if (!evidenceKeys.ok) {
    return { ok: false, code: evidenceKeys.code, message: evidenceKeys.message };
  }

  let exchangeSkuId = "";
  if (obj.exchange_sku_id !== undefined && obj.exchange_sku_id !== null) {
    if (typeof obj.exchange_sku_id !== "string") {
      return {
        ok: false,
        code: "INVALID_EXCHANGE_SKU_ID",
        message: "Mã SKU sản phẩm cần đổi không hợp lệ.",
      };
    }
    exchangeSkuId = obj.exchange_sku_id.trim();
    if (decision === "EXCHANGE" && exchangeSkuId && !isValidResourceId(exchangeSkuId)) {
      return {
        ok: false,
        code: "INVALID_EXCHANGE_SKU_ID",
        message: "Mã SKU sản phẩm cần đổi không hợp lệ.",
      };
    }
  }

  return {
    ok: true,
    value: {
      decision,
      note,
      evidence_urls: evidence.urls,
      evidence_keys: evidenceKeys.keys,
      ...(decision === "EXCHANGE" && exchangeSkuId ? { exchange_sku_id: exchangeSkuId } : {}),
    },
  };
}
