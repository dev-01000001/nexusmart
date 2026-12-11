import { formatCarrierLabel, formatVnd, GATEWAY_PAYMENT_METHOD_LABELS } from "../../lib/format.ts";
import { getOptionalSalesChannelMeta } from "../../lib/salesChannel.ts";
import { getReconItemStatusMeta } from "./adminApiTypes.ts";

export const UTF8_BOM = "\uFEFF";

const RECON_PROVIDER_LABELS: Readonly<Record<string, string>> = {
  vietqr: GATEWAY_PAYMENT_METHOD_LABELS.VIETQR,
  vietqr_mock: "VietQR (thử nghiệm)",
  sepay: "SePay (VietQR)",
  payos: "payOS (VietQR)",
  zalopay: GATEWAY_PAYMENT_METHOD_LABELS.ZALOPAY,
  zalopay_mock: "ZaloPay (thử nghiệm)",
  cod: GATEWAY_PAYMENT_METHOD_LABELS.COD,
  mock: "Mô phỏng (Mock)",
};

const RECON_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReconciliationRefDisplay {
  display: string;
  full: string;
  shortened: boolean;
}

/**
 * Shortens raw 36-char UUIDs (and long opaque reference tokens without spaces) for compact
 * table display while preserving `full` so accountants can copy the complete ID.
 */
export function formatReconciliationRefDisplay(
  raw: string | null | undefined
): ReconciliationRefDisplay {
  const clean = (raw ?? "").trim();
  if (!clean) {
    return { display: "", full: "", shortened: false };
  }
  if (RECON_UUID_RE.test(clean)) {
    return { display: `#${clean.slice(0, 8)}`, full: clean, shortened: true };
  }
  if (clean.length >= 28 && !/\s/.test(clean)) {
    return {
      display: `${clean.slice(0, 12)}...${clean.slice(-4)}`,
      full: clean,
      shortened: true,
    };
  }
  return { display: clean, full: clean, shortened: false };
}

/**
 * Formats reconciliation provider / carrier codes (`vietqr`, `vietqr_mock`, `zalopay_mock`,
 * `sepay`, `payos`, `ghn`, `ghtk`, `mock_express`) into readable Vietnamese labels without
 * leaking raw snake_case.
 */
export function formatReconciliationProviderLabel(
  provider: string | null | undefined,
  kind?: string | null
): string {
  const raw = (provider ?? "").trim();
  const normalizedKind = (kind ?? "").trim().toLowerCase();
  if (!raw) {
    return normalizedKind === "cod_file" ? "Đơn vị vận chuyển" : "VietQR";
  }
  const key = raw.toLowerCase();
  if (normalizedKind === "cod_file") {
    return formatCarrierLabel(raw);
  }
  if (RECON_PROVIDER_LABELS[key]) {
    return RECON_PROVIDER_LABELS[key];
  }
  if (key.endsWith("_mock")) {
    const baseKey = key.slice(0, -"_mock".length);
    const baseLabel = RECON_PROVIDER_LABELS[baseKey] || formatCarrierLabel(baseKey);
    if (baseLabel) {
      return `${baseLabel} (thử nghiệm)`;
    }
  }
  return formatCarrierLabel(raw);
}

export const MAX_COD_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_COD_CSV_ROWS = 5000;
export const COD_RESULT_PAGE_SIZE = 50;

export interface CodCarrierOption {
  code: string;
  label: string;
}

/**
 * Fallback active carrier codes matching services/shipping/migrations/000003_shipping_ops.sql
 * when the current admin role (e.g. accountant) has `reconciliation.write` without `carriers.read`.
 */
export const DEFAULT_COD_FALLBACK_CARRIER_CODES = ["ghn", "ghtk", "mock_express"] as const;

const DEFAULT_COD_FALLBACK_CARRIER_NAMES: Record<
  (typeof DEFAULT_COD_FALLBACK_CARRIER_CODES)[number],
  string | undefined
> = {
  ghn: undefined,
  ghtk: "Giao Hàng Tiết Kiệm (GHTK)",
  mock_express: undefined,
};

export function buildCodCarrierOptions(
  carriers?: readonly { carrier_code: string; name?: string | null }[]
): CodCarrierOption[] {
  if (carriers && carriers.length > 0) {
    return carriers.map((c) => ({
      code: c.carrier_code,
      label: formatCarrierLabel(c.carrier_code, c.name),
    }));
  }
  return DEFAULT_COD_FALLBACK_CARRIER_CODES.map((code) => ({
    code,
    label: formatCarrierLabel(code, DEFAULT_COD_FALLBACK_CARRIER_NAMES[code]),
  }));
}

export function validateCodCsvFile(file: { name: string; size: number } | null | undefined): {
  error: string | null;
} {
  if (!file) {
    return { error: "Vui lòng chọn tệp CSV đối soát COD từ đơn vị vận chuyển." };
  }
  const lowerName = file.name.trim().toLowerCase();
  if (!lowerName.endsWith(".csv")) {
    return { error: "Tệp đối soát COD phải có định dạng .csv (UTF-8)." };
  }
  if (file.size <= 0) {
    return { error: "Tệp CSV đang trống, không có dữ liệu đối soát." };
  }
  if (file.size > MAX_COD_CSV_BYTES) {
    return { error: "Dung lượng tệp CSV vượt quá giới hạn tối đa 2 MB." };
  }
  return { error: null };
}

/**
 * Lightweight pre-upload guard for COD CSV text.
 * Header and per-row RFC 4180 CSV validation (including quoted headers/cells) is delegated
 * to the gateway's stdlib `encoding/csv` parser so valid quoted files are never rejected early.
 */
export function validateCodCsvText(rawText: string): { error: string | null; rowCount: number } {
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    return { error: "Tệp CSV đang trống, không có dữ liệu đối soát.", rowCount: 0 };
  }
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) {
    return { error: "Tệp CSV cần có dòng tiêu đề và ít nhất 1 dòng dữ liệu COD.", rowCount: 0 };
  }
  const rowCount = lines.length - 1;
  if (rowCount > MAX_COD_CSV_ROWS) {
    return {
      error: `Tệp CSV vượt quá tối đa ${MAX_COD_CSV_ROWS.toLocaleString("vi-VN")} dòng dữ liệu (đang có ${rowCount.toLocaleString("vi-VN")} dòng).`,
      rowCount,
    };
  }
  return { error: null, rowCount };
}

export function paginateCodItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number = COD_RESULT_PAGE_SIZE
): {
  page: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  slice: T[];
} {
  const safeSize = Math.max(1, Math.trunc(pageSize));
  const totalPages = Math.max(1, Math.ceil(items.length / safeSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.trunc(page) || 1));
  const startIndex = (safePage - 1) * safeSize;
  const endIndex = Math.min(items.length, startIndex + safeSize);
  return {
    page: safePage,
    totalPages,
    startIndex,
    endIndex,
    slice: items.slice(startIndex, endIndex),
  };
}

const RECONCILIATION_REASON_LABELS: Record<string, string> = {
  cod_missing_local: "Không tìm thấy đơn COD trên hệ thống",
  cod_amount_mismatch: "Lệch số tiền COD giữa hệ thống và tệp đơn vị vận chuyển",
  cod_not_delivered: "Đơn COD chưa giao thành công",
  cod_order_cancelled: "Đơn COD đã hủy, không thể đối soát",
  cod_carrier_mismatch: "Sai đơn vị vận chuyển so với đơn trên hệ thống",
  cod_invalid_row: "Dòng CSV thiếu mã vận đơn",
  amount_mismatch: "Lệch số tiền thanh toán",
  missing_local: "Thiếu giao dịch trên hệ thống",
  late_payment: "Thanh toán sau khi đơn hết hạn",
  orphan_payment: "Thanh toán chưa gán đơn hàng",
};

const RECONCILIATION_NOTE_LABELS: Record<string, string> = {
  "auto_closed:cod_file_matched": "Tự đóng: đã khớp đối soát COD từ tệp đơn vị vận chuyển",
  "auto_closed:cod_already_reconciled": "Tự đóng: đơn COD đã được đối soát trước đó",
  "auto_closed:webhook_confirm": "Tự đóng: đã xác nhận từ cổng thanh toán",
  "auto_closed:webhook_late_refund": "Tự đóng: đã tạo hoàn tiền cho thanh toán trễ",
  "auto_closed:expiry_scan_confirm": "Tự đóng: đã xác nhận khi quét đơn hết hạn",
  "auto_closed:expiry_scan_late_refund": "Tự đóng: đã hoàn tiền thanh toán trễ khi quét hết hạn",
  "auto_closed:reconciliation_auto_heal": "Tự đóng: hệ thống tự đồng bộ khi đối soát",
  "auto_closed:reconciliation_late_refund": "Tự đóng: đã hoàn tiền thanh toán trễ khi đối soát",
  "matched and cleared cod_receivable into gateway_clearing":
    "Khớp số tiền — đã kết chuyển phải thu COD sang tài khoản trung gian",
  "cod allocation already reconciled previously":
    "Đơn COD đã được đối soát trước đó (không ghi thêm bút toán)",
  "tracking_code not found in local cod allocations":
    "Không tìm thấy mã vận đơn trong danh sách đơn COD trên hệ thống",
  "invalid row: tracking_code is empty": "Dòng không hợp lệ: thiếu mã vận đơn",
  "cod order allocation is cancelled; cannot reconcile": "Đơn COD đã hủy, không thể đối soát",
  "cod order not yet delivered (awaiting_collection)":
    "Đơn COD chưa giao thành công (đang chờ thu hộ)",
  "amount mismatch between local payment and provider":
    "Lệch số tiền giữa hệ thống và cổng thanh toán",
};

const VN_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const RECONCILIATION_SOURCE_TYPE_LABELS: Record<string, string> = {
  webhook: "Cổng thanh toán",
  reconciliation: "Đối soát định kỳ",
  cod_file: "Tệp COD CSV",
};

export function getReconciliationSourceTypeLabelVi(sourceType: string | null | undefined): string {
  const trimmed = (sourceType ?? "").trim().toLowerCase();
  if (!trimmed) return "";
  return RECONCILIATION_SOURCE_TYPE_LABELS[trimmed] ?? "Khác";
}

export function formatReconciliationReason(reason: string | undefined): string {
  const trimmed = (reason ?? "").trim();
  if (!trimmed) return "—";
  const exact = RECONCILIATION_REASON_LABELS[trimmed.toLowerCase()];
  if (exact) return exact;
  return VN_DIACRITIC_RE.test(trimmed) ? trimmed : "Khác";
}

export function formatReconciliationNote(note: string | undefined): string {
  const trimmed = (note ?? "").trim();
  if (!trimmed) return "";
  const exact = RECONCILIATION_NOTE_LABELS[trimmed.toLowerCase()];
  if (exact) return exact;

  const amountMatch = /^COD amount mismatch:\s*local=(\d+)\s*VND\s*vs\s*carrier=(\d+)\s*VND$/i.exec(
    trimmed
  );
  if (amountMatch) {
    return `Lệch tiền COD: trên hệ thống ${formatVnd(Number(amountMatch[1]))} · tệp đơn vị vận chuyển ${formatVnd(Number(amountMatch[2]))}`;
  }

  const carrierMatch =
    /^carrier mismatch:\s*allocation carrier='([^']+)'\s*vs\s*file carrier='([^']+)'$/i.exec(
      trimmed
    );
  if (carrierMatch) {
    return `Sai đơn vị vận chuyển: trên đơn là ${formatCarrierLabel(carrierMatch[1])} · tệp tải lên là ${formatCarrierLabel(carrierMatch[2])}`;
  }

  return VN_DIACRITIC_RE.test(trimmed) ? trimmed : "Ghi chú từ hệ thống đối soát";
}

const CSV_FORMULA_PREFIX_RE = /^(?:[\s\t\r\n]*[=+\-@]|[\t\r\n])/;

/**
 * Escapes a single CSV cell per RFC 4180 while neutralizing spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, tab/CR/LF or leading whitespace + formula char -> prefixed with `'`)
 * and quoting cells containing `"`, `,`, `;` (vi-VN Excel delimiter), `\t`, `\r`, or `\n`.
 * Numbers are serialized as unformatted integers (VND).
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(Math.trunc(value)) : "0";
  }
  let text = String(value);
  if (CSV_FORMULA_PREFIX_RE.test(text)) {
    text = `'${text}`;
  }
  if (/[",;\t\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Builds a UTF-8 with BOM CSV document using CRLF line endings for Vietnamese Excel compatibility.
 */
export function buildCsvDocument(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>
): string {
  const lines: string[] = [headers.map((h) => sanitizeCsvCell(h)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => sanitizeCsvCell(cell)).join(","));
  }
  return `${UTF8_BOM}${lines.join("\r\n")}\r\n`;
}

function sanitizeFilenameSegment(raw: string | null | undefined, maxLen = 24): string {
  return (raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen);
}

export interface OnlineReconciliationCsvItem {
  payment_id?: string | null;
  provider_tx_id?: string | null;
  sales_channel?: string | null;
  local_amount_vnd?: number | null;
  provider_amount_vnd?: number | null;
  status: string;
  note?: string | null;
}

export function buildOnlineReconciliationCsv(report: {
  items: readonly OnlineReconciliationCsvItem[];
}): string {
  const headers = [
    "Mã giao dịch nội bộ",
    "Mã tham chiếu cổng",
    "Kênh bán",
    "Số tiền nội bộ (VND)",
    "Số tiền sao kê (VND)",
    "Trạng thái",
    "Ghi chú",
  ];
  const rows = (report.items ?? []).map((item) => [
    item.payment_id ?? "",
    item.provider_tx_id ?? "",
    getOptionalSalesChannelMeta(item.sales_channel)?.label ?? "",
    typeof item.local_amount_vnd === "number" ? Math.trunc(item.local_amount_vnd) : 0,
    typeof item.provider_amount_vnd === "number" ? Math.trunc(item.provider_amount_vnd) : 0,
    getReconItemStatusMeta(item.status).label,
    formatReconciliationNote(item.note ?? undefined),
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildOnlineReconciliationCsvFilename(
  dateIso: string | null | undefined,
  runId: string | null | undefined
): string {
  const datePart = sanitizeFilenameSegment(dateIso, 16) || "ngay";
  const runPart = sanitizeFilenameSegment(runId, 12);
  return runPart ? `doi-soat-online-${datePart}-${runPart}.csv` : `doi-soat-online-${datePart}.csv`;
}

export interface CodReconciliationCsvItem {
  line_number?: number | null;
  tracking_code?: string | null;
  provider_tx_id?: string | null;
  local_amount_vnd?: number | null;
  provider_amount_vnd?: number | null;
  status: string;
  note?: string | null;
}

export function buildCodReconciliationCsv(codResult: {
  items: readonly CodReconciliationCsvItem[];
}): string {
  const headers = [
    "Dòng",
    "Mã vận đơn",
    "Mã tham chiếu",
    "Số tiền hệ thống (VND)",
    "Số tiền đơn vị vận chuyển (VND)",
    "Trạng thái",
    "Ghi chú",
  ];
  const rows = (codResult.items ?? []).map((item, idx) => [
    typeof item.line_number === "number" && Number.isFinite(item.line_number)
      ? Math.trunc(item.line_number)
      : idx + 1,
    item.tracking_code ?? "",
    item.provider_tx_id ?? "",
    typeof item.local_amount_vnd === "number" ? Math.trunc(item.local_amount_vnd) : 0,
    typeof item.provider_amount_vnd === "number" ? Math.trunc(item.provider_amount_vnd) : 0,
    getReconItemStatusMeta(item.status).label,
    formatReconciliationNote(item.note ?? undefined),
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildCodReconciliationCsvFilename(run?: {
  provider?: string | null;
  run_date?: string | null;
  run_id?: string | null;
}): string {
  const providerPart = sanitizeFilenameSegment(run?.provider, 16) || "cod";
  const datePart = sanitizeFilenameSegment(run?.run_date, 16) || "ngay";
  const runPart = sanitizeFilenameSegment(run?.run_id, 12);
  return runPart
    ? `doi-soat-cod-${providerPart}-${datePart}-${runPart}.csv`
    : `doi-soat-cod-${providerPart}-${datePart}.csv`;
}

export interface ReconciliationRunHistoryItem {
  payment_id?: string | null;
  provider_tx_id?: string | null;
  local_amount_vnd?: number | null;
  provider_amount_vnd?: number | null;
  status: string;
  note?: string | null;
  tracking_code?: string | null;
  order_id?: string | null;
  line_number?: number | null;
  sales_channel?: string | null;
  storefront_shop_id?: string | null;
}

export function formatReconciliationRunTypeLabel(runType: string | null | undefined): string {
  switch ((runType ?? "").trim().toLowerCase()) {
    case "cod_file":
      return "COD CSV";
    case "zalopay":
      return "ZaloPay";
    case "payos":
      return "payOS";
    case "vietqr":
    default:
      return "VietQR";
  }
}

export function buildRunHistoryCsvPayload(
  run: {
    run_id?: string | null;
    run_type?: string | null;
    provider?: string | null;
    run_date?: string | null;
  },
  items: readonly ReconciliationRunHistoryItem[]
): { csv: string; filename: string } {
  const isCod = (run.run_type ?? "").trim().toLowerCase() === "cod_file";
  if (isCod) {
    return {
      csv: buildCodReconciliationCsv({ items }),
      filename: buildCodReconciliationCsvFilename(run),
    };
  }
  return {
    csv: buildOnlineReconciliationCsv({ items }),
    filename: buildOnlineReconciliationCsvFilename(run.run_date, run.run_id),
  };
}
