// Pure validation and display helpers for Seller Return Exchange & Private Evidence (UC-B09).
// Zero React/Next runtime imports so unit tests can import directly under node --test.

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
