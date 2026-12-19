// Pure helpers for Seller Promotions:
// - L4: Flash Sale window status, slot stats, SKU row pairing, and tab filtering.
// - C7: Voucher lifecycle status classification, accent-insensitive search, and URL param sync.
// Kept free of React / Next runtime imports so `node --test` can import directly.
import type {
  GwFlashSale,
  GwFlashSaleItem,
  GwSellerProduct,
  GwSellerSku,
  GwSellerVoucher,
} from "./sellerApiTypes";

export type FlashWindowStatus = "live" | "upcoming" | "ended";

export const ENDED_FLASH_WINDOW_FALLBACK_NAME = "Khung giờ đã kết thúc";
export const UNLOADED_ENDED_WINDOW_TAB_ID = "__ended_unloaded__";

export const FLASH_WINDOW_STATUS_LABELS: Record<FlashWindowStatus, string> = {
  live: "Đang diễn ra",
  upcoming: "Sắp diễn ra",
  ended: "Đã kết thúc",
};

function formatViInt(n: number): string {
  const safe = Number.isFinite(n) ? Math.trunc(n) : 0;
  return safe.toLocaleString("vi-VN");
}

/**
 * Deduplicates flash sale windows by ID while preserving first-seen order
 * (typically ACTIVE -> UPCOMING -> ENDED).
 */
export function mergeFlashSaleWindows<T extends Pick<GwFlashSale, "id">>(
  windows: readonly T[]
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const win of windows) {
    const id = (win?.id ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(win);
  }
  return out;
}

/**
 * Resolves a Flash Sale window's effective time/lifecycle status from explicit `status`
 * (including early-ended `"ENDED"`), `starts_at`, and `ends_at`.
 * Missing windows always resolve to `"ended"`, never `"upcoming"`.
 */
export function resolveFlashWindowStatus(
  fs: Pick<GwFlashSale, "status" | "starts_at" | "ends_at"> | null | undefined,
  nowMs: number
): FlashWindowStatus {
  if (!fs) return "ended";
  const rawStatus = (fs.status ?? "").trim().toUpperCase();
  if (rawStatus === "ENDED") return "ended";

  const startMs = fs.starts_at ? Date.parse(fs.starts_at) : Number.NaN;
  const endMs = fs.ends_at ? Date.parse(fs.ends_at) : Number.NaN;

  if (Number.isFinite(endMs) && nowMs >= endMs) return "ended";
  if (Number.isFinite(startMs) && nowMs < startMs) return "upcoming";
  if (rawStatus === "UPCOMING") return "upcoming";
  if (rawStatus === "ACTIVE") return "live";
  if (Number.isFinite(startMs) && nowMs >= startMs) return "live";
  return "ended";
}

export interface FlashSlotStats {
  totalSlots: number;
  remainingSlots: number;
  soldSlots: number;
}

export function computeFlashSlotStats(
  item: Pick<GwFlashSaleItem, "total_slots" | "remaining_slots">
): FlashSlotStats {
  const totalSlots = Math.max(0, Math.trunc(Number(item.total_slots) || 0));
  const rawRemaining = Math.max(0, Math.trunc(Number(item.remaining_slots) || 0));
  const remainingSlots = Math.min(totalSlots, rawRemaining);
  const soldSlots = Math.max(0, totalSlots - remainingSlots);
  return { totalSlots, remainingSlots, soldSlots };
}

/**
 * Formats slot label for a Flash Sale SKU row:
 * - Ended window: `"Đã bán {sold}/{total}"` (never shows remaining slots after window ends).
 * - Live / upcoming window: `"Còn {remaining} suất"`.
 */
export function formatFlashSlotSummary(
  item: Pick<GwFlashSaleItem, "total_slots" | "remaining_slots">,
  windowStatus: FlashWindowStatus
): string {
  const { totalSlots, remainingSlots, soldSlots } = computeFlashSlotStats(item);
  if (windowStatus === "ended") {
    return `Đã bán ${formatViInt(soldSlots)}/${formatViInt(totalSlots)}`;
  }
  return `Còn ${formatViInt(remainingSlots)} suất`;
}

export interface SellerFlashSkuLookupEntry {
  product: Pick<GwSellerProduct, "name" | "images">;
  sku: Pick<GwSellerSku, "id" | "sku_code" | "price_vnd" | "image_url">;
}

export interface SellerFlashRow {
  item: GwFlashSaleItem;
  windowId: string;
  windowName: string;
  windowStartsAt: string | null;
  windowEndsAt: string | null;
  windowStatus: FlashWindowStatus;
  windowStatusLabel: string;
  isUnloadedWindow: boolean;
  productName: string;
  skuCode: string;
  originalPrice: number;
  thumb: string | null;
  totalSlots: number;
  remainingSlots: number;
  soldSlots: number;
  slotSummaryLabel: string;
}

export interface BuildSellerFlashRowsInput {
  items: readonly GwFlashSaleItem[];
  flashSales: readonly GwFlashSale[];
  skuById: ReadonlyMap<string, SellerFlashSkuLookupEntry>;
  nowMs: number;
  formatDeletedSku?: (skuId: string) => { productName: string; shortCode: string };
}

function defaultDeletedSku(skuId: string): { productName: string; shortCode: string } {
  const clean = (skuId ?? "").trim();
  return {
    productName: "Phân loại đã xóa",
    shortCode: clean ? `#${clean.slice(0, 8)}` : "—",
  };
}

/**
 * Pairs seller Flash Sale SKU items with loaded windows and shop SKU metadata.
 * SKUs whose `flash_sale_id` is not in the loaded windows are always classified as `"ended"`
 * with fallback name `"Khung giờ đã kết thúc"` (never `"#id"` and never `"upcoming"`).
 */
export function buildSellerFlashRows({
  items,
  flashSales,
  skuById,
  nowMs,
  formatDeletedSku = defaultDeletedSku,
}: BuildSellerFlashRowsInput): SellerFlashRow[] {
  const windowById = new Map<string, GwFlashSale>();
  for (const win of flashSales) {
    if (win.id) windowById.set(win.id, win);
  }

  return items.map((item) => {
    const win = windowById.get(item.flash_sale_id);
    const isUnloadedWindow = !win;
    const windowStatus = resolveFlashWindowStatus(win, nowMs);
    const windowName = win?.name?.trim() || ENDED_FLASH_WINDOW_FALLBACK_NAME;
    const info = skuById.get(item.sku_id);
    const deletedSku = info ? null : formatDeletedSku(item.sku_id);
    const { totalSlots, remainingSlots, soldSlots } = computeFlashSlotStats(item);

    return {
      item,
      windowId: item.flash_sale_id,
      windowName,
      windowStartsAt: win?.starts_at ?? null,
      windowEndsAt: win?.ends_at ?? null,
      windowStatus,
      windowStatusLabel: FLASH_WINDOW_STATUS_LABELS[windowStatus],
      isUnloadedWindow,
      productName: info?.product.name ?? deletedSku!.productName,
      skuCode: info?.sku.sku_code ?? deletedSku!.shortCode,
      originalPrice: item.original_price_vnd || info?.sku.price_vnd || 0,
      thumb: info?.sku.image_url || info?.product.images?.[0] || null,
      totalSlots,
      remainingSlots,
      soldSlots,
      slotSummaryLabel: formatFlashSlotSummary(item, windowStatus),
    };
  });
}

export interface SellerFlashWindowTab {
  id: string;
  name: string;
  status: FlashWindowStatus;
  statusLabel: string;
  minDiscountPercent: number;
  itemCount: number;
  isUnloadedFallback: boolean;
  startsAt: string | null;
  endsAt: string | null;
}

const FLASH_TAB_ORDER: Record<FlashWindowStatus, number> = {
  live: 0,
  upcoming: 1,
  ended: 2,
};

/**
 * Builds the visible Flash Sale window tabs:
 * - Keeps all UPCOMING and ACTIVE windows (available for registration),
 * - Keeps ENDED windows only when the shop has at least 1 SKU in that window,
 * - Adds a single fallback tab `"Khung giờ đã kết thúc"` when the shop has SKUs
 *   in older ended windows not present in the loaded list.
 */
export function buildFlashWindowTabs(
  flashSales: readonly GwFlashSale[],
  sellerFlashItems: readonly Pick<GwFlashSaleItem, "flash_sale_id">[],
  nowMs: number
): SellerFlashWindowTab[] {
  const countByWindowId = new Map<string, number>();
  for (const item of sellerFlashItems) {
    countByWindowId.set(item.flash_sale_id, (countByWindowId.get(item.flash_sale_id) ?? 0) + 1);
  }

  const dedupedWindows = mergeFlashSaleWindows(flashSales);
  const knownWindowIds = new Set<string>(dedupedWindows.map((w) => w.id));
  const tabs: SellerFlashWindowTab[] = [];

  for (const win of dedupedWindows) {
    const status = resolveFlashWindowStatus(win, nowMs);
    const itemCount = countByWindowId.get(win.id) ?? 0;
    if (status === "ended" && itemCount === 0) {
      continue;
    }
    tabs.push({
      id: win.id,
      name: win.name?.trim() || ENDED_FLASH_WINDOW_FALLBACK_NAME,
      status,
      statusLabel: FLASH_WINDOW_STATUS_LABELS[status],
      minDiscountPercent: win.min_discount_percent ?? 0,
      itemCount,
      isUnloadedFallback: false,
      startsAt: win.starts_at ?? null,
      endsAt: win.ends_at ?? null,
    });
  }

  tabs.sort((a, b) => FLASH_TAB_ORDER[a.status] - FLASH_TAB_ORDER[b.status]);

  let unloadedEndedCount = 0;
  for (const item of sellerFlashItems) {
    if (!knownWindowIds.has(item.flash_sale_id)) {
      unloadedEndedCount += 1;
    }
  }
  if (unloadedEndedCount > 0) {
    tabs.push({
      id: UNLOADED_ENDED_WINDOW_TAB_ID,
      name: ENDED_FLASH_WINDOW_FALLBACK_NAME,
      status: "ended",
      statusLabel: FLASH_WINDOW_STATUS_LABELS.ended,
      minDiscountPercent: 0,
      itemCount: unloadedEndedCount,
      isUnloadedFallback: true,
      startsAt: null,
      endsAt: null,
    });
  }

  return tabs;
}

export function filterSellerFlashRows(
  rows: readonly SellerFlashRow[],
  selectedSlotId: string,
  statusFilter: "ALL" | "PENDING" | "APPROVED" | "REJECTED"
): SellerFlashRow[] {
  return rows.filter((row) => {
    if (selectedSlotId === UNLOADED_ENDED_WINDOW_TAB_ID) {
      if (!row.isUnloadedWindow) return false;
    } else if (selectedSlotId !== "all" && row.windowId !== selectedSlotId) {
      return false;
    }
    if (statusFilter !== "ALL" && row.item.status.toUpperCase() !== statusFilter) {
      return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// C7: Voucher search & lifecycle status filtering
// ---------------------------------------------------------------------------

export type VoucherFilterStatus = "all" | "active" | "scheduled" | "expired" | "disabled";
export type VoucherLifecycleStatus = Exclude<VoucherFilterStatus, "all">;

export const VOUCHER_FILTER_TAB_OPTIONS: ReadonlyArray<{
  key: VoucherFilterStatus;
  label: string;
}> = [
  { key: "all", label: "Tất cả" },
  { key: "active", label: "Đang chạy" },
  { key: "scheduled", label: "Sắp chạy" },
  { key: "expired", label: "Đã hết hạn" },
  { key: "disabled", label: "Tạm dừng" },
];

const VALID_VOUCHER_FILTER_STATUSES = new Set<VoucherFilterStatus>([
  "all",
  "active",
  "scheduled",
  "expired",
  "disabled",
]);

export function parseVoucherFilterStatus(raw: string | null | undefined): VoucherFilterStatus {
  const clean = (raw ?? "").trim().toLowerCase() as VoucherFilterStatus;
  return VALID_VOUCHER_FILTER_STATUSES.has(clean) ? clean : "all";
}

export function buildVoucherFilterSearchParams(
  currentSearch: string,
  next: { status: VoucherFilterStatus; query: string }
): string {
  const sp = new URLSearchParams(currentSearch);
  if (next.status && next.status !== "all") {
    sp.set("voucher_status", next.status);
  } else {
    sp.delete("voucher_status");
  }
  const trimmedQ = next.query.trim();
  if (trimmedQ) {
    sp.set("voucher_q", trimmedQ);
  } else {
    sp.delete("voucher_q");
  }
  return sp.toString();
}

/** Normalizes Vietnamese text for case-insensitive and accent-insensitive substring search. */
export function normalizeVietnameseSearchText(input: string): string {
  return (input ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function getRawVoucherStatusKey(
  voucher: Pick<GwSellerVoucher, "status" | "is_active">
): string {
  const raw = (voucher.status ?? "").trim().toUpperCase();
  if (raw) return raw;
  return voucher.is_active ? "ACTIVE" : "PAUSED";
}

/**
 * Classifies a seller voucher into one of the 4 lifecycle buckets:
 * - `"disabled"`: PAUSED, DELETED, or `is_active === false`
 * - `"expired"`: `status === "EXPIRED"` or `ends_at <= nowMs`
 * - `"scheduled"`: `starts_at > nowMs` or `status === "SCHEDULED"`
 * - `"active"`: active right now
 */
export function resolveVoucherLifecycleStatus(
  voucher: Pick<GwSellerVoucher, "status" | "is_active" | "starts_at" | "ends_at">,
  nowMs: number
): VoucherLifecycleStatus {
  const raw = (voucher.status ?? "").trim().toUpperCase();
  if (raw === "DELETED" || raw === "PAUSED") return "disabled";
  if (raw === "EXPIRED") return "expired";
  if (voucher.is_active === false && raw !== "SCHEDULED") return "disabled";

  const endMs = voucher.ends_at ? Date.parse(voucher.ends_at) : Number.NaN;
  if (Number.isFinite(endMs) && nowMs >= endMs) return "expired";

  const startMs = voucher.starts_at ? Date.parse(voucher.starts_at) : Number.NaN;
  if (Number.isFinite(startMs) && nowMs < startMs) return "scheduled";
  if (raw === "SCHEDULED") return "scheduled";

  if (raw && raw !== "ACTIVE") return "disabled";
  return "active";
}

export type VoucherBadgeTone = "success" | "info" | "attention" | "critical" | "neutral";

export function resolveVoucherDisplayBadge(
  voucher: Pick<GwSellerVoucher, "status" | "is_active" | "starts_at" | "ends_at">,
  nowMs: number
): { label: string; tone: VoucherBadgeTone } {
  const raw = getRawVoucherStatusKey(voucher);
  if (raw === "DELETED") {
    return { label: "Đã xóa", tone: "critical" };
  }
  const lifecycle = resolveVoucherLifecycleStatus(voucher, nowMs);
  switch (lifecycle) {
    case "active":
      return { label: "Đang chạy", tone: "success" };
    case "scheduled":
      return { label: "Sắp chạy", tone: "info" };
    case "expired":
      return { label: "Đã hết hạn", tone: "neutral" };
    case "disabled":
    default:
      return { label: "Tạm dừng", tone: "attention" };
  }
}

export interface FilterSellerVouchersOptions {
  status: VoucherFilterStatus;
  query: string;
  nowMs: number;
}

export function filterSellerVouchers<
  T extends Pick<
    GwSellerVoucher,
    "code" | "name" | "status" | "is_active" | "starts_at" | "ends_at"
  >,
>(vouchers: readonly T[], options: FilterSellerVouchersOptions): T[] {
  const normalizedQuery = normalizeVietnameseSearchText(options.query);
  return vouchers.filter((voucher) => {
    if (options.status !== "all") {
      const bucket = resolveVoucherLifecycleStatus(voucher, options.nowMs);
      if (bucket !== options.status) return false;
    }
    if (normalizedQuery) {
      const haystack = `${normalizeVietnameseSearchText(voucher.code ?? "")} ${normalizeVietnameseSearchText(voucher.name ?? "")}`;
      if (!haystack.includes(normalizedQuery)) return false;
    }
    return true;
  });
}

export function countSellerVouchersByStatus(
  vouchers: readonly Pick<GwSellerVoucher, "status" | "is_active" | "starts_at" | "ends_at">[],
  nowMs: number
): Record<VoucherFilterStatus, number> {
  const counts: Record<VoucherFilterStatus, number> = {
    all: vouchers.length,
    active: 0,
    scheduled: 0,
    expired: 0,
    disabled: 0,
  };
  for (const voucher of vouchers) {
    counts[resolveVoucherLifecycleStatus(voucher, nowMs)] += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// U13: Per-field validation and dirty-state guards for promotions drawers
// ---------------------------------------------------------------------------

export type VoucherFormField = "code" | "value" | "quota" | "budget" | "starts_at" | "ends_at";
export type VoucherFieldErrors = Partial<Record<VoucherFormField, string>>;

export function hasVoucherFieldErrors(errors: VoucherFieldErrors): boolean {
  return Object.values(errors).some((msg) => Boolean(msg));
}

export function validateSellerVoucherCreateFields(input: {
  code: string;
  discountType: "FIXED" | "PERCENT";
  value: number;
  quota: number;
  startIso: string;
  endIso: string;
}): VoucherFieldErrors {
  const errors: VoucherFieldErrors = {};
  const code = input.code.trim().toUpperCase().replace(/\s+/g, "");
  const val = Math.trunc(Number(input.value) || 0);
  const quota = Math.trunc(Number(input.quota) || 0);

  if (code.length < 3) {
    errors.code = "Mã giảm giá cần tối thiểu 3 ký tự liền nhau.";
  }
  if (input.discountType === "FIXED" && val < 1000) {
    errors.value = "Mức giảm cố định tối thiểu 1.000₫.";
  } else if (input.discountType === "PERCENT" && (val < 1 || val > 90)) {
    errors.value = "Mức giảm phần trăm hợp lệ từ 1% đến 90%.";
  }
  if (quota < 1) {
    errors.quota = "Tổng lượt phát hành tối thiểu 1 suất.";
  }
  const startMs = input.startIso ? Date.parse(input.startIso) : Number.NaN;
  const endMs = input.endIso ? Date.parse(input.endIso) : Number.NaN;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
  }
  return errors;
}

export function validateSellerVoucherEditFields(
  input: {
    discountType: "FIXED" | "PERCENT";
    value: number;
    quota: number;
    budgetVnd: number;
    startsIso: string | undefined;
    endsIso: string | undefined;
  },
  editingVoucher: {
    used_count: number;
    quota: number;
    budget_vnd?: number;
    starts_at?: string | null;
    ends_at?: string | null;
  }
): VoucherFieldErrors {
  const errors: VoucherFieldErrors = {};
  const isUsed = editingVoucher.used_count > 0;
  const val = Math.trunc(Number(input.value) || 0);
  const quota = Math.trunc(Number(input.quota) || 0);
  const currentBudget = Math.max(0, Math.trunc(Number(editingVoucher.budget_vnd ?? 0) || 0));
  const rawBudget = Math.max(0, Math.trunc(Number(input.budgetVnd) || 0));
  const budgetVnd = isUsed && currentBudget === 0 ? 0 : rawBudget;

  if (!isUsed && input.discountType === "FIXED" && val < 1000) {
    errors.value = "Mức giảm cố định tối thiểu 1.000₫.";
  } else if (!isUsed && input.discountType === "PERCENT" && (val < 1 || val > 90)) {
    errors.value = "Mức giảm phần trăm hợp lệ từ 1% đến 90%.";
  }

  if (quota < 1) {
    errors.quota = "Tổng lượt phát hành tối thiểu 1 suất.";
  } else if (quota < editingVoucher.used_count) {
    errors.quota = `Tổng lượt mới không được nhỏ hơn số lượt đã dùng (${formatViInt(editingVoucher.used_count)}).`;
  } else if (isUsed && quota < editingVoucher.quota) {
    errors.quota = `Mã đã có lượt sử dụng không thể giảm tổng lượt phát hành dưới mức hiện tại (${formatViInt(editingVoucher.quota)}).`;
  }

  if (isUsed && currentBudget > 0 && budgetVnd < currentBudget) {
    errors.budget = `Mã đã có lượt sử dụng không thể giảm ngân sách tối đa dưới mức hiện tại (${formatViInt(currentBudget)}₫).`;
  }

  const origStartMs = editingVoucher.starts_at ? Date.parse(editingVoucher.starts_at) : Number.NaN;
  const origEndMs = editingVoucher.ends_at ? Date.parse(editingVoucher.ends_at) : Number.NaN;

  if (input.endsIso === "") {
    errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
  } else if (isUsed) {
    if (input.endsIso !== undefined) {
      const nextEndMs = Date.parse(input.endsIso);
      if (Number.isFinite(origEndMs) && nextEndMs < origEndMs) {
        errors.ends_at = "Mã giảm giá đã có lượt sử dụng không thể rút ngắn thời điểm kết thúc.";
      } else if (Number.isFinite(origStartMs) && nextEndMs <= origStartMs) {
        errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
      }
    }
  } else if (input.startsIso === "") {
    errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
  } else {
    const effectiveStartMs = input.startsIso !== undefined ? Date.parse(input.startsIso) : origStartMs;
    const effectiveEndMs = input.endsIso !== undefined ? Date.parse(input.endsIso) : origEndMs;
    if (
      !Number.isFinite(effectiveStartMs) ||
      !Number.isFinite(effectiveEndMs) ||
      effectiveEndMs <= effectiveStartMs
    ) {
      errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
    }
  }

  return errors;
}

export interface DiscountProgramFieldRowErrors {
  sku_id?: string;
  discounted_price_vnd?: string;
}

export interface DiscountProgramFieldErrors {
  name?: string;
  starts_at?: string;
  ends_at?: string;
  items?: string;
  itemRows: Record<number, DiscountProgramFieldRowErrors>;
}

export function hasDiscountProgramFieldErrors(errors: DiscountProgramFieldErrors): boolean {
  return Boolean(
    errors.name ||
      errors.starts_at ||
      errors.ends_at ||
      errors.items ||
      Object.values(errors.itemRows).some((row) => Boolean(row.sku_id || row.discounted_price_vnd))
  );
}

export interface DiscountProgramValidationRow {
  sku_id: string;
  discounted_price_vnd: string | number;
  original_price_vnd?: number;
  sku_code?: string;
}

export function validateDiscountProgramFields(input: {
  name: string;
  items: readonly DiscountProgramValidationRow[];
  startsIso: string | undefined;
  endsIso: string | undefined;
  editingProgram?: {
    status?: string | null;
    starts_at?: string | null;
    ends_at?: string | null;
  } | null;
}): DiscountProgramFieldErrors {
  const errors: DiscountProgramFieldErrors = { itemRows: {} };
  const cleanName = input.name.trim();
  if (cleanName.length < 3) {
    errors.name = "Tên chương trình giảm giá cần tối thiểu 3 ký tự.";
  }

  if (input.items.length === 0) {
    errors.items = "Vui lòng chọn ít nhất 1 biến thể SKU tham gia chương trình.";
  } else {
    const seenSkus = new Set<string>();
    input.items.forEach((row, idx) => {
      const rowErrors: DiscountProgramFieldRowErrors = {};
      if (!row.sku_id) {
        rowErrors.sku_id = "Có dòng chưa chọn biến thể SKU.";
      } else if (seenSkus.has(row.sku_id)) {
        rowErrors.sku_id = "Mỗi biến thể SKU chỉ được thêm một lần trong cùng chương trình.";
      } else {
        seenSkus.add(row.sku_id);
      }

      const discounted = Math.trunc(Number(row.discounted_price_vnd) || 0);
      const origPrice = Number(row.original_price_vnd ?? 0);
      if (discounted <= 0) {
        rowErrors.discounted_price_vnd = "Giá sau giảm phải là số nguyên lớn hơn 0₫.";
      } else if (origPrice > 0 && discounted >= origPrice) {
        const skuLabel = row.sku_code?.trim() || "SKU";
        rowErrors.discounted_price_vnd = `Giá giảm của ${skuLabel} phải thấp hơn giá gốc (${formatViInt(origPrice)}₫).`;
      }

      if (rowErrors.sku_id || rowErrors.discounted_price_vnd) {
        errors.itemRows[idx] = rowErrors;
      }
    });
  }

  if (input.editingProgram) {
    const isActive = (input.editingProgram.status ?? "").trim().toUpperCase() === "ACTIVE";
    if (isActive && input.startsIso !== undefined) {
      errors.starts_at =
        "Không thể thay đổi thời gian bắt đầu của chương trình giảm giá đang diễn ra.";
    }
    if (input.startsIso === "" || input.endsIso === "") {
      errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
    } else {
      const origStartMs = input.editingProgram.starts_at
        ? Date.parse(input.editingProgram.starts_at)
        : Number.NaN;
      const origEndMs = input.editingProgram.ends_at
        ? Date.parse(input.editingProgram.ends_at)
        : Number.NaN;
      const effectiveStartMs =
        input.startsIso !== undefined ? Date.parse(input.startsIso) : origStartMs;
      const effectiveEndMs = input.endsIso !== undefined ? Date.parse(input.endsIso) : origEndMs;
      if (
        !Number.isFinite(effectiveStartMs) ||
        !Number.isFinite(effectiveEndMs) ||
        effectiveEndMs <= effectiveStartMs
      ) {
        errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
      }
    }
  } else {
    const startMs = input.startsIso ? Date.parse(input.startsIso) : Number.NaN;
    const endMs = input.endsIso ? Date.parse(input.endsIso) : Number.NaN;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      errors.ends_at = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
    }
  }

  return errors;
}

export interface VoucherFormSnapshot {
  code: string;
  name: string;
  type: "FIXED" | "PERCENT";
  value: string;
  maxDiscount: string;
  minOrder: string;
  quota: string;
  perUser: string;
  budget: string;
  startsAt: string;
  endsAt: string;
  newUserOnly: boolean;
}

export function isVoucherFormDirty(
  current: VoucherFormSnapshot,
  baseline: VoucherFormSnapshot
): boolean {
  return (
    current.code !== baseline.code ||
    current.name !== baseline.name ||
    current.type !== baseline.type ||
    current.value !== baseline.value ||
    current.maxDiscount !== baseline.maxDiscount ||
    current.minOrder !== baseline.minOrder ||
    current.quota !== baseline.quota ||
    current.perUser !== baseline.perUser ||
    current.budget !== baseline.budget ||
    current.startsAt !== baseline.startsAt ||
    current.endsAt !== baseline.endsAt ||
    current.newUserOnly !== baseline.newUserOnly
  );
}

export interface DiscountProgramFormSnapshot {
  name: string;
  startsAt: string;
  endsAt: string;
  items: ReadonlyArray<{
    sku_id: string;
    discounted_price_vnd: string;
    per_user_limit: string;
  }>;
}

export function isDiscountProgramFormDirty(
  current: DiscountProgramFormSnapshot,
  baseline: DiscountProgramFormSnapshot
): boolean {
  if (
    current.name !== baseline.name ||
    current.startsAt !== baseline.startsAt ||
    current.endsAt !== baseline.endsAt ||
    current.items.length !== baseline.items.length
  ) {
    return true;
  }
  for (let i = 0; i < current.items.length; i += 1) {
    const a = current.items[i];
    const b = baseline.items[i];
    if (
      a.sku_id !== b.sku_id ||
      a.discounted_price_vnd !== b.discounted_price_vnd ||
      a.per_user_limit !== b.per_user_limit
    ) {
      return true;
    }
  }
  return false;
}

export function shouldConfirmDiscard(isDirty: boolean): boolean {
  return isDirty;
}
