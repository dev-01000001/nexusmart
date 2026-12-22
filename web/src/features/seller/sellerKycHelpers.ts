// Pure KYC document & Shop Violation helpers shared by Admin & Seller UI and BFF routes.
// Zero I/O, zero DOM, safe for Server Components, Route Handlers, Client Components, and Node tests.
import type { StatusTone } from "../../components/app/statusTone.ts";

export const KYC_MAX_BYTES = 5 * 1024 * 1024;
export const KYC_MAX_FILES = 5;
export const ALLOWED_KYC_CONTENT_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;
export type AllowedKycContentType = (typeof ALLOWED_KYC_CONTENT_TYPES)[number];

const STRICT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STRICT_KYC_FILENAME_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|png|pdf)$/;
const SAFE_REF_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export interface ParsedKycDocKey {
  key: string;
  ownerId: string;
  filename: string;
  ext: "jpg" | "png" | "pdf";
  isImage: boolean;
}

export function normalizeKycContentType(
  raw: string | null | undefined
): AllowedKycContentType | null {
  if (typeof raw !== "string") return null;
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "image/jpeg" || base === "image/png" || base === "application/pdf") {
    return base;
  }
  return null;
}

export function safeKycContentTypeFromFilename(
  upstreamType: string | null | undefined,
  filename: string
): AllowedKycContentType {
  const normalized = normalizeKycContentType(upstreamType);
  if (normalized) return normalized;
  if (filename.endsWith(".jpg")) return "image/jpeg";
  if (filename.endsWith(".png")) return "image/png";
  return "application/pdf";
}

/**
 * F-03: PDFs must always download as `attachment` (never rendered inline on the app origin),
 * while verified JPEG/PNG images remain `inline` unless `?download=1` is requested.
 */
export function resolveKycContentDisposition(
  contentType: AllowedKycContentType,
  filename: string,
  opts?: { download?: boolean }
): string {
  const mode =
    contentType === "application/pdf" || filename.endsWith(".pdf") || opts?.download
      ? "attachment"
      : "inline";
  return `${mode}; filename="${filename}"`;
}

export function parseKycRouteParams(
  ownerId: string | null | undefined,
  filename: string | null | undefined
): { ownerId: string; filename: string; key: string } | null {
  const cleanOwner = (ownerId ?? "").trim();
  const cleanFile = (filename ?? "").trim();
  if (!STRICT_UUID_RE.test(cleanOwner) || !STRICT_KYC_FILENAME_RE.test(cleanFile)) {
    return null;
  }
  return {
    ownerId: cleanOwner,
    filename: cleanFile,
    key: `kyc/${cleanOwner}/${cleanFile}`,
  };
}

export function parseKycDocKey(raw: string | null | undefined): ParsedKycDocKey | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const parts = trimmed.split("/");
  if (parts.length !== 3 || parts[0] !== "kyc") return null;
  const ownerId = parts[1];
  const filename = parts[2];
  if (!STRICT_UUID_RE.test(ownerId)) return null;
  const fileMatch = STRICT_KYC_FILENAME_RE.exec(filename);
  if (!fileMatch) return null;
  const ext = fileMatch[2] as "jpg" | "png" | "pdf";
  return {
    key: `kyc/${ownerId}/${filename}`,
    ownerId,
    filename,
    ext,
    isImage: ext === "jpg" || ext === "png",
  };
}

export function buildKycBffUrl(
  key: string | null | undefined,
  scope: "admin" | "seller",
  opts?: { download?: boolean }
): string | null {
  const parsed = parseKycDocKey(key);
  if (!parsed) return null;
  const prefix = scope === "admin" ? "/api/admin/shops/kyc-documents" : "/api/seller/kyc-documents";
  const base = `${prefix}/${parsed.ownerId}/${parsed.filename}`;
  return opts?.download ? `${base}?download=1` : base;
}

export function mapKycUploadError(status: number, code?: string): string {
  const upper = (code ?? "").trim().toUpperCase();
  if (status === 413 || upper === "PAYLOAD_TOO_LARGE") {
    return "Tệp giấy tờ vượt quá giới hạn 5 MB. Vui lòng nén nhỏ hơn và thử lại.";
  }
  if (status === 415 || upper === "UNSUPPORTED_MEDIA_TYPE") {
    return "Chỉ hỗ trợ định dạng ảnh JPG, PNG hoặc tệp PDF.";
  }
  if (status === 429 || upper === "RATE_LIMITED") {
    return "Bạn tải tệp quá nhanh. Vui lòng chờ ít phút rồi thử lại.";
  }
  if (status === 409) {
    if (upper === "SHOP_SUSPENDED") {
      return "Cửa hàng đang bị tạm khóa nên không thể tải lên giấy tờ.";
    }
    return "Cửa hàng đã hoạt động nên không cần tải lại giấy tờ đăng ký.";
  }
  if (status === 401) {
    return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  }
  if (status === 403) {
    return "Bạn không có quyền tải lên giấy tờ cho hồ sơ này.";
  }
  if (status === 400) {
    return "Tệp giấy tờ không hợp lệ hoặc bị hỏng. Vui lòng kiểm tra và thử lại.";
  }
  return "Không thể tải tệp giấy tờ lên lúc này. Vui lòng thử lại sau.";
}

export interface ShopViolationDTO {
  id: string;
  shop_id: string;
  kind: string;
  ref_type: string;
  ref_id: string;
  note: string;
  created_by_service?: string;
  created_at: string;
}

export interface ShopViolationsPage {
  items: ShopViolationDTO[];
  page: number;
  page_size: number;
  total: number;
}

export function normalizeShopViolation(raw: unknown): ShopViolationDTO | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!id) return null;
  const readStr = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const createdByService = readStr(obj.created_by_service);
  return {
    id,
    shop_id: readStr(obj.shop_id),
    kind: readStr(obj.kind).toUpperCase(),
    ref_type: readStr(obj.ref_type).toLowerCase(),
    ref_id: readStr(obj.ref_id),
    note: readStr(obj.note),
    ...(createdByService ? { created_by_service: createdByService } : {}),
    created_at: readStr(obj.created_at),
  };
}

export function normalizeShopViolationsPage(raw: unknown): ShopViolationsPage {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items = rawItems
    .map(normalizeShopViolation)
    .filter((v): v is ShopViolationDTO => v !== null);
  const page =
    typeof obj.page === "number" && Number.isFinite(obj.page)
      ? Math.max(1, Math.trunc(obj.page))
      : 1;
  const pageSize =
    typeof obj.page_size === "number" && Number.isFinite(obj.page_size)
      ? Math.max(1, Math.trunc(obj.page_size))
      : 20;
  const total =
    typeof obj.total === "number" && Number.isFinite(obj.total)
      ? Math.max(items.length, Math.trunc(obj.total))
      : items.length;
  return { items, page, page_size: pageSize, total };
}

export function getShopViolationKindMeta(kind: string): { label: string; tone: StatusTone } {
  switch ((kind ?? "").trim().toUpperCase()) {
    case "PROHIBITED_CATEGORY_PRODUCT":
      return { label: "Sản phẩm thuộc danh mục hàng cấm", tone: "critical" };
    case "ORDER_CONFIRM_TIMEOUT":
      return { label: "Đơn hàng quá hạn xác nhận (48 giờ)", tone: "warning" };
    case "ORDER_SHIP_TIMEOUT":
      return { label: "Đơn hàng quá hạn bàn giao cho đơn vị vận chuyển", tone: "warning" };
    case "PRICE_INFLATION":
      return { label: "Nâng giá trước khuyến mãi", tone: "warning" };
    default:
      return { label: "Vi phạm vận hành", tone: "attention" };
  }
}

export function getShopViolationRefLabel(refType: string): string {
  switch ((refType ?? "").trim().toLowerCase()) {
    case "product":
      return "Sản phẩm";
    case "order":
      return "Đơn hàng";
    case "shop_discount_program":
      return "Chương trình giảm giá của cửa hàng";
    default:
      return "Tham chiếu";
  }
}

export function getShopViolationRefHref(
  v: { ref_type?: string | null; ref_id?: string | null },
  scope: "admin" | "seller"
): string | null {
  const refId = (v.ref_id ?? "").trim();
  if (!refId || !SAFE_REF_ID_RE.test(refId)) return null;
  const refType = (v.ref_type ?? "").trim().toLowerCase();
  if (scope === "seller") {
    if (refType === "product") return `/seller/products/${encodeURIComponent(refId)}`;
    if (refType === "order") return `/seller/orders/${encodeURIComponent(refId)}`;
    if (refType === "shop_discount_program") return "/seller/promotions";
    return null;
  }
  if (refType === "product") return `/admin/moderation?selected=${encodeURIComponent(refId)}`;
  return null;
}
