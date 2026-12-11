// Pure validation and display helpers for Admin Flash Sale (/admin/flash-sale).
// Zero I/O, zero DOM, safe for server components, route handlers, client components, and Node tests.
import { formatInt } from "../../lib/format.ts";
import { localVnInputToIso, resolveSubmitVnDatetimeLocal, type PillTone } from "./adminMeta.ts";
import type {
  AdminVoucherDiscountType,
  AdminVoucherScope,
  ValidationResult,
} from "./adminComplaintsTypes.ts";
import { isValidAdminPathId } from "./AdminReturnsHelpers.ts";

export const MAX_FLASH_SALE_DISCOUNT_PERCENT = 90;
export const MAX_FLASH_SALE_CATEGORIES = 50;
export const FLASH_SALE_ITEMS_PAGE_SIZE = 100;
export const FLASH_SALE_ITEMS_MAX_PAGES = 5;
export const FLASH_SALE_PENDING_MAX_PAGES = 100;
export const FLASH_SALE_WINDOWS_PAGE_SIZE = 100;
export const FLASH_SALE_WINDOWS_MAX_PAGES = 10;
export const FLASH_SALE_AUTO_REFRESH_INTERVAL_MS = 30_000;

const ALLOWED_FLASH_SALE_ITEM_STATUSES = new Set(["PENDING", "APPROVED", "REJECTED"]);

export function validateFlashSaleItemStatusFilter(raw: string | null | undefined): string | null {
  const clean = (raw ?? "").trim().toUpperCase();
  if (!clean) return "";
  return ALLOWED_FLASH_SALE_ITEM_STATUSES.has(clean) ? clean : null;
}

export interface PaginatedFlashSaleItemsResult<T> {
  items: T[];
  total: number;
  truncated: boolean;
  unloadedCount: number;
}

export interface FlashSaleItemsLoadMeta {
  loadedCount: number;
  totalCount: number;
  unloadedCount: number;
  pendingUnloadedCount: number;
}

export interface AdminFlashSaleItemsLoadResult<T> {
  items: T[];
  meta: FlashSaleItemsLoadMeta;
  error: string | null;
}

export async function collectPaginatedFlashSaleItemsWithMeta<T>(
  fetchPage: (
    page: number,
    pageSize: number
  ) => Promise<{ items?: T[]; total?: number } | null | undefined>,
  opts?: { pageSize?: number; maxPages?: number }
): Promise<PaginatedFlashSaleItemsResult<T>> {
  const pageSize = Math.max(
    1,
    Math.min(100, Math.trunc(opts?.pageSize ?? FLASH_SALE_ITEMS_PAGE_SIZE))
  );
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? FLASH_SALE_ITEMS_MAX_PAGES));
  const collected: T[] = [];
  let reportedTotal = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const res = await fetchPage(page, pageSize);
    const batch = Array.isArray(res?.items) ? res.items : [];
    if (typeof res?.total === "number" && Number.isFinite(res.total) && res.total > reportedTotal) {
      reportedTotal = Math.trunc(res.total);
    }
    if (batch.length === 0) break;
    collected.push(...batch);
    if ((reportedTotal > 0 && collected.length >= reportedTotal) || batch.length < pageSize) break;
  }

  const total = Math.max(reportedTotal, collected.length);
  const unloadedCount = Math.max(0, total - collected.length);
  return {
    items: collected,
    total,
    truncated: unloadedCount > 0,
    unloadedCount,
  };
}

export async function collectPaginatedFlashSaleItems<T>(
  fetchPage: (
    page: number,
    pageSize: number
  ) => Promise<{ items?: T[]; total?: number } | null | undefined>,
  opts?: { pageSize?: number; maxPages?: number }
): Promise<T[]> {
  const result = await collectPaginatedFlashSaleItemsWithMeta(fetchPage, opts);
  return result.items;
}

/**
 * Loads admin Flash Sale windows across pages (up to `FLASH_SALE_WINDOWS_MAX_PAGES` safety cap),
 * deduplicating by `id` in case a new window shifts pages mid-fetch, and preserving server `total`.
 */
export async function loadAdminFlashSaleWindows<T extends { id: string }>(
  fetchPage: (
    page: number,
    pageSize: number
  ) => Promise<{ items?: T[]; total?: number } | null | undefined>,
  opts?: { pageSize?: number; maxPages?: number }
): Promise<PaginatedFlashSaleItemsResult<T>> {
  const pageSize = Math.max(
    1,
    Math.min(100, Math.trunc(opts?.pageSize ?? FLASH_SALE_WINDOWS_PAGE_SIZE))
  );
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? FLASH_SALE_WINDOWS_MAX_PAGES));
  const seen = new Set<string>();
  const items: T[] = [];
  let reportedTotal = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const res = await fetchPage(page, pageSize);
    const batch = Array.isArray(res?.items) ? res.items : [];
    if (typeof res?.total === "number" && Number.isFinite(res.total) && res.total > reportedTotal) {
      reportedTotal = Math.trunc(res.total);
    }
    if (batch.length === 0) break;
    let added = 0;
    for (const win of batch) {
      if (!win?.id || seen.has(win.id)) continue;
      seen.add(win.id);
      items.push(win);
      added += 1;
    }
    if (
      added === 0 ||
      (reportedTotal > 0 && items.length >= reportedTotal) ||
      batch.length < pageSize
    ) {
      break;
    }
  }

  const total = Math.max(reportedTotal, items.length);
  const unloadedCount = Math.max(0, total - items.length);
  return {
    items,
    total,
    truncated: unloadedCount > 0,
    unloadedCount,
  };
}

/**
 * Loads admin Flash sale item registrations via two parallel queries:
 * 1) Full `status=PENDING` pagination so older pending slots are never pushed off by history.
 * 2) Recent all-status pages for APPROVED/REJECTED history.
 * Uses `Promise.allSettled` so a failure in one sub-fetch never discards the other or crashes the page.
 */
export async function loadAdminFlashSaleItems<T extends { id: string }>(
  fetchItems: (params: {
    status?: "PENDING";
    page: number;
    pageSize: number;
  }) => Promise<{ items?: T[]; total?: number } | null | undefined>,
  opts?: { pageSize?: number; allMaxPages?: number; pendingMaxPages?: number }
): Promise<AdminFlashSaleItemsLoadResult<T>> {
  const pageSize = opts?.pageSize ?? FLASH_SALE_ITEMS_PAGE_SIZE;
  const [pendingSettled, allSettled] = await Promise.allSettled([
    collectPaginatedFlashSaleItemsWithMeta(
      (page, size) => fetchItems({ status: "PENDING", page, pageSize: size }),
      { pageSize, maxPages: opts?.pendingMaxPages ?? FLASH_SALE_PENDING_MAX_PAGES }
    ),
    collectPaginatedFlashSaleItemsWithMeta((page, size) => fetchItems({ page, pageSize: size }), {
      pageSize,
      maxPages: opts?.allMaxPages ?? FLASH_SALE_ITEMS_MAX_PAGES,
    }),
  ]);

  const seen = new Set<string>();
  const items: T[] = [];
  const appendUnique = (list: readonly T[]) => {
    for (const item of list) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  };

  if (pendingSettled.status === "fulfilled") {
    appendUnique(pendingSettled.value.items);
  }
  if (allSettled.status === "fulfilled") {
    appendUnique(allSettled.value.items);
  }

  const pendingTotal = pendingSettled.status === "fulfilled" ? pendingSettled.value.total : 0;
  const allTotal = allSettled.status === "fulfilled" ? allSettled.value.total : 0;
  const pendingUnloadedCount =
    pendingSettled.status === "fulfilled" ? pendingSettled.value.unloadedCount : 0;
  const totalCount = Math.max(allTotal, pendingTotal, items.length);
  const unloadedCount = Math.max(pendingUnloadedCount, Math.max(0, totalCount - items.length));

  let error: string | null = null;
  if (pendingSettled.status === "rejected" && allSettled.status === "rejected") {
    error = "Không thể tải danh sách suất đăng ký Flash Sale. Vui lòng thử lại.";
  } else if (allSettled.status === "rejected") {
    error =
      "Không thể tải đầy đủ danh sách suất đã xử lý; các suất chờ duyệt vẫn hiển thị bên dưới.";
  } else if (pendingSettled.status === "rejected") {
    error =
      "Không thể tải riêng toàn bộ suất chờ duyệt; một số suất chờ duyệt cũ hơn có thể chưa hiển thị.";
  }

  return {
    items,
    meta: {
      loadedCount: items.length,
      totalCount,
      unloadedCount,
      pendingUnloadedCount,
    },
    error,
  };
}

export function formatFlashSaleItemsNotice(
  meta: FlashSaleItemsLoadMeta | null | undefined
): string | null {
  if (!meta || meta.unloadedCount <= 0) return null;
  if (meta.pendingUnloadedCount > 0) {
    return `Còn ${formatInt(meta.unloadedCount)} suất đăng ký chưa tải (gồm ${formatInt(meta.pendingUnloadedCount)} suất chờ duyệt).`;
  }
  return `Còn ${formatInt(meta.unloadedCount)} suất đăng ký cũ hơn chưa tải; toàn bộ suất chờ duyệt đã được tải đầy đủ.`;
}

/**
 * Merges all-status Flash sale items from `GET /api/v1/admin/flash-sale-items` into the
 * flash sale windows returned by `GET /api/v1/admin/flash-sales` (which only embeds APPROVED items).
 * Deduplicates by `item.id`, preferring fresh records from `allItems`.
 */
export function mergeFlashSaleItems<
  TItem extends { id: string; flash_sale_id: string },
  TSale extends { id: string; items?: TItem[] },
>(flashSales: readonly TSale[], allItems: readonly TItem[]): TSale[] {
  const byFlashSaleId = new Map<string, TItem[]>();
  for (const item of allItems) {
    if (!item?.id || !item.flash_sale_id) continue;
    let list = byFlashSaleId.get(item.flash_sale_id);
    if (!list) {
      list = [];
      byFlashSaleId.set(item.flash_sale_id, list);
    }
    list.push(item);
  }

  return flashSales.map((fs) => {
    const seen = new Set<string>();
    const merged: TItem[] = [];

    for (const item of byFlashSaleId.get(fs.id) ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    for (const existing of fs.items ?? []) {
      if (!existing?.id || seen.has(existing.id)) continue;
      seen.add(existing.id);
      merged.push(existing);
    }

    return {
      ...fs,
      items: merged,
    };
  });
}

export interface ValidatedApproveFlashSaleItemInput {
  approve: boolean;
  reason: string;
}

export function validateApproveFlashSaleItemInput(
  input: unknown
): ValidationResult<ValidatedApproveFlashSaleItemInput> {
  const rec = asRecord(input);
  if (typeof rec.approve !== "boolean") {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Quyết định duyệt suất Flash Sale không hợp lệ.",
    };
  }
  return {
    ok: true,
    value: {
      approve: rec.approve,
      reason: asString(rec.reason),
    },
  };
}

export interface ValidatedCreateFlashSaleInput {
  name: string;
  starts_at: string;
  ends_at: string;
  min_discount_percent: number;
  category_ids: string[];
  queue_enabled: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function validateCreateFlashSaleInput(
  input: unknown
): ValidationResult<ValidatedCreateFlashSaleInput> {
  const rec = asRecord(input);
  const name = asString(rec.name);
  if (name.length < 2 || name.length > 160) {
    return {
      ok: false,
      code: "INVALID_FLASH_SALE_NAME",
      message: "Tên khung giờ cần từ 2 đến 160 ký tự.",
    };
  }

  const startsAt = asString(rec.starts_at);
  const endsAt = asString(rec.ends_at);
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(endsAt);
  if (!startsAt || !endsAt || !Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return {
      ok: false,
      code: "INVALID_FLASH_SALE_WINDOW",
      message: "Thời gian bắt đầu và kết thúc khung giờ chưa hợp lệ.",
    };
  }
  if (endMs <= startMs) {
    return {
      ok: false,
      code: "INVALID_FLASH_SALE_WINDOW",
      message: "Thời gian kết thúc phải sau thời gian bắt đầu.",
    };
  }

  let minDiscount = 0;
  if (
    rec.min_discount_percent !== undefined &&
    rec.min_discount_percent !== null &&
    rec.min_discount_percent !== ""
  ) {
    const raw =
      typeof rec.min_discount_percent === "string"
        ? Number(rec.min_discount_percent.trim())
        : rec.min_discount_percent;
    if (
      typeof raw !== "number" ||
      !Number.isInteger(raw) ||
      raw < 0 ||
      raw > MAX_FLASH_SALE_DISCOUNT_PERCENT
    ) {
      return {
        ok: false,
        code: "INVALID_MIN_DISCOUNT",
        message: `Mức giảm tối thiểu phải là số nguyên từ 0 đến ${MAX_FLASH_SALE_DISCOUNT_PERCENT}%.`,
      };
    }
    minDiscount = raw;
  }

  const categoryIds: string[] = [];
  if (rec.category_ids !== undefined && rec.category_ids !== null) {
    if (!Array.isArray(rec.category_ids)) {
      return {
        ok: false,
        code: "INVALID_CATEGORY_IDS",
        message: "Danh sách danh mục áp dụng không hợp lệ.",
      };
    }
    if (rec.category_ids.length > MAX_FLASH_SALE_CATEGORIES) {
      return {
        ok: false,
        code: "INVALID_CATEGORY_IDS",
        message: `Chỉ được chọn tối đa ${MAX_FLASH_SALE_CATEGORIES} danh mục cho một khung giờ.`,
      };
    }
    const seen = new Set<string>();
    for (const item of rec.category_ids) {
      if (typeof item !== "string" || !isValidAdminPathId(item)) {
        return {
          ok: false,
          code: "INVALID_CATEGORY_IDS",
          message: "Mã danh mục áp dụng không hợp lệ.",
        };
      }
      const clean = item.trim();
      if (!seen.has(clean)) {
        seen.add(clean);
        categoryIds.push(clean);
      }
    }
  }

  let queueEnabled = false;
  if (rec.queue_enabled !== undefined && rec.queue_enabled !== null) {
    if (typeof rec.queue_enabled !== "boolean") {
      return {
        ok: false,
        code: "INVALID_QUEUE_ENABLED",
        message: "Tùy chọn bật hàng chờ Flash Sale không hợp lệ.",
      };
    }
    queueEnabled = rec.queue_enabled;
  }

  return {
    ok: true,
    value: {
      name,
      starts_at: new Date(startMs).toISOString(),
      ends_at: new Date(endMs).toISOString(),
      min_discount_percent: minDiscount,
      category_ids: categoryIds,
      queue_enabled: queueEnabled,
    },
  };
}

export function getFlashSaleWindowMeta(
  fs: { status?: string; starts_at?: string; ends_at?: string },
  nowMs: number
): { label: string; tone: PillTone; state: "UPCOMING" | "ACTIVE" | "ENDED" } {
  const explicit = (fs.status ?? "").trim().toUpperCase();
  if (explicit === "ENDED") {
    return { label: "Đã kết thúc", tone: "neutral", state: "ENDED" };
  }
  const start = fs.starts_at ? Date.parse(fs.starts_at) : Number.NaN;
  const end = fs.ends_at ? Date.parse(fs.ends_at) : Number.NaN;
  if (!Number.isNaN(end) && end <= nowMs) {
    return { label: "Đã kết thúc", tone: "neutral", state: "ENDED" };
  }
  if (explicit === "ACTIVE" || (!Number.isNaN(start) && start <= nowMs)) {
    return { label: "Đang diễn ra", tone: "positive", state: "ACTIVE" };
  }
  return { label: "Sắp diễn ra", tone: "warning", state: "UPCOMING" };
}

export function canEndFlashSaleEarly(
  fs: { status?: string; starts_at?: string; ends_at?: string },
  nowMs: number
): boolean {
  return getFlashSaleWindowMeta(fs, nowMs).state !== "ENDED";
}

export interface FlashSaleItemReviewState {
  canReview: boolean;
  canApprove: boolean;
  canReject: boolean;
  windowEnded: boolean;
  statusLabel: string;
}

/**
 * Determines whether an admin can approve/reject a Flash Sale slot.
 * Mirrors `services/promotion`: only `PENDING` slots in a non-`ENDED` window may transition;
 * other states return a Vietnamese status label instead of actionable buttons.
 */
export function getFlashSaleItemReviewState(
  item: { status?: string | null },
  flashSale: { status?: string; starts_at?: string; ends_at?: string },
  nowMs: number
): FlashSaleItemReviewState {
  const status = (item.status ?? "").trim().toUpperCase();
  if (status === "APPROVED") {
    return {
      canReview: false,
      canApprove: false,
      canReject: false,
      windowEnded: false,
      statusLabel: "Đã duyệt",
    };
  }
  if (status === "REJECTED") {
    return {
      canReview: false,
      canApprove: false,
      canReject: false,
      windowEnded: false,
      statusLabel: "Đã từ chối",
    };
  }
  if (status !== "PENDING") {
    return {
      canReview: false,
      canApprove: false,
      canReject: false,
      windowEnded: false,
      statusLabel: "Đang xử lý",
    };
  }
  if (getFlashSaleWindowMeta(flashSale, nowMs).state === "ENDED") {
    return {
      canReview: false,
      canApprove: false,
      canReject: false,
      windowEnded: true,
      statusLabel: "Khung giờ đã kết thúc",
    };
  }
  return {
    canReview: true,
    canApprove: true,
    canReject: true,
    windowEnded: false,
    statusLabel: "Chờ duyệt",
  };
}

export function computeFlashDiscountPercent(
  originalPriceVnd: number | undefined,
  flashPriceVnd: number
): number | null {
  if (
    typeof originalPriceVnd !== "number" ||
    !Number.isFinite(originalPriceVnd) ||
    originalPriceVnd <= 0 ||
    !Number.isFinite(flashPriceVnd) ||
    flashPriceVnd >= originalPriceVnd
  ) {
    return null;
  }
  return Math.min(99, Math.round(((originalPriceVnd - flashPriceVnd) / originalPriceVnd) * 100));
}

export interface VoucherCampaignStateInput {
  scope?: string;
  status?: string;
  is_active?: boolean;
  starts_at?: string;
  ends_at?: string;
  used_count?: number;
  quota?: number;
  used_budget_vnd?: number;
  budget_vnd?: number;
}

function isPlatformVoucherLive(v: VoucherCampaignStateInput, nowMs: number): boolean {
  const st = (v.status ?? "").trim().toUpperCase();
  if (st === "DELETED" || st === "PAUSED" || v.is_active === false) return false;
  const start = v.starts_at ? Date.parse(v.starts_at) : Number.NaN;
  const end = v.ends_at ? Date.parse(v.ends_at) : Number.NaN;
  if (!Number.isNaN(end) && end <= nowMs) return false;
  if (!Number.isNaN(start) && start > nowMs) return false;
  return true;
}

function isPlatformVoucherEnded(v: VoucherCampaignStateInput, nowMs: number): boolean {
  const st = (v.status ?? "").trim().toUpperCase();
  if (st === "DELETED") return true;
  const end = v.ends_at ? Date.parse(v.ends_at) : Number.NaN;
  return !Number.isNaN(end) && end <= nowMs;
}

/**
 * Returns true when at least one Flash Sale window or platform/freeship voucher is live,
 * enabling bounded >=30s auto-refresh while the browser tab is visible (UC-A07 B5).
 */
export function hasLivePromotionCampaign(
  flashSales: readonly { status?: string; starts_at?: string; ends_at?: string }[],
  vouchers: readonly VoucherCampaignStateInput[],
  nowMs: number
): boolean {
  if (flashSales.some((fs) => getFlashSaleWindowMeta(fs, nowMs).state === "ACTIVE")) {
    return true;
  }
  return vouchers.some((v) => isPlatformVoucherLive(v, nowMs));
}

export interface FlashSaleWindowSummary {
  approvedItemCount: number;
  pendingItemCount: number;
  rejectedItemCount: number;
  participatingShopCount: number;
  totalApprovedSlots: number;
  soldSlots: number;
  remainingSlots: number;
  sellThroughPercent: number;
  estimatedSalesVnd: number;
}

/**
 * Builds an integer post-campaign / live-progress summary from a Flash Sale window's items
 * (`total_slots`, `remaining_slots`, `flash_price_vnd`, `status`).
 */
export function buildFlashSaleWindowSummary(fs: {
  items?: ReadonlyArray<{
    shop_id?: string;
    status?: string;
    total_slots?: number;
    remaining_slots?: number;
    flash_price_vnd?: number;
  }>;
}): FlashSaleWindowSummary {
  const items = fs.items ?? [];
  let approvedItemCount = 0;
  let pendingItemCount = 0;
  let rejectedItemCount = 0;
  let totalApprovedSlots = 0;
  let soldSlots = 0;
  let remainingSlots = 0;
  let estimatedSalesVnd = 0;
  const shopIds = new Set<string>();

  for (const item of items) {
    const st = (item.status ?? "").trim().toUpperCase();
    if (st === "PENDING") {
      pendingItemCount += 1;
      continue;
    }
    if (st === "REJECTED") {
      rejectedItemCount += 1;
      continue;
    }
    if (st !== "APPROVED") continue;

    approvedItemCount += 1;
    if (item.shop_id) shopIds.add(item.shop_id);
    const total = Math.max(0, Math.trunc(item.total_slots ?? 0));
    const rem = Math.max(0, Math.min(total, Math.trunc(item.remaining_slots ?? 0)));
    const sold = Math.max(0, total - rem);
    const price = Math.max(0, Math.trunc(item.flash_price_vnd ?? 0));

    totalApprovedSlots += total;
    remainingSlots += rem;
    soldSlots += sold;
    estimatedSalesVnd += sold * price;
  }

  const sellThroughPercent =
    totalApprovedSlots > 0 ? Math.round((soldSlots * 100) / totalApprovedSlots) : 0;

  return {
    approvedItemCount,
    pendingItemCount,
    rejectedItemCount,
    participatingShopCount: shopIds.size,
    totalApprovedSlots,
    soldSlots,
    remainingSlots,
    sellThroughPercent,
    estimatedSalesVnd,
  };
}

export interface PlatformVouchersSummary {
  totalCount: number;
  liveCount: number;
  endedCount: number;
  totalUsedCount: number;
  totalQuota: number;
  totalUsedBudgetVnd: number;
  totalCappedBudgetVnd: number;
  hasUnlimitedBudgetVoucher: boolean;
}

/**
 * Aggregates usage and spent budget (`used_budget_vnd`, integer VND) across platform vouchers.
 */
export function buildPlatformVouchersSummary(
  vouchers: readonly VoucherCampaignStateInput[],
  nowMs: number
): PlatformVouchersSummary {
  let liveCount = 0;
  let endedCount = 0;
  let totalUsedCount = 0;
  let totalQuota = 0;
  let totalUsedBudgetVnd = 0;
  let totalCappedBudgetVnd = 0;
  let hasUnlimitedBudgetVoucher = false;

  for (const v of vouchers) {
    if (isPlatformVoucherLive(v, nowMs)) liveCount += 1;
    if (isPlatformVoucherEnded(v, nowMs)) endedCount += 1;
    totalUsedCount += Math.max(0, Math.trunc(v.used_count ?? 0));
    totalQuota += Math.max(0, Math.trunc(v.quota ?? 0));
    totalUsedBudgetVnd += Math.max(0, Math.trunc(v.used_budget_vnd ?? 0));
    const cap = Math.max(0, Math.trunc(v.budget_vnd ?? 0));
    if (cap > 0) {
      totalCappedBudgetVnd += cap;
    } else {
      hasUnlimitedBudgetVoucher = true;
    }
  }

  return {
    totalCount: vouchers.length,
    liveCount,
    endedCount,
    totalUsedCount,
    totalQuota,
    totalUsedBudgetVnd,
    totalCappedBudgetVnd,
    hasUnlimitedBudgetVoucher,
  };
}

export interface AdminVoucherFormState {
  code: string;
  name: string;
  scope: AdminVoucherScope;
  discountType: AdminVoucherDiscountType;
  valueVnd: string;
  discountPercent: string;
  maxDiscountVnd: string;
  minOrderVnd: string;
  quota: string;
  perUserLimit: string;
  budgetVnd: string;
  startLocal: string;
  endLocal: string;
}

export function parseStrictWholeNumber(raw: string): number {
  const clean = raw.trim();
  if (!clean) return Number.NaN;
  if (!/^\d+$/.test(clean)) return Number.NaN;
  const n = Number(clean);
  return Number.isSafeInteger(n) ? n : Number.NaN;
}

export interface LatestRequestGuard {
  next: () => number;
  isLatest: (seq: number) => boolean;
}

/**
 * Monotonic generation guard so stale async responses (such as a 30s background auto-refresh
 * completing after a newer status filter selection) never overwrite newer UI state.
 */
export function createLatestRequestGuard(): LatestRequestGuard {
  let seq = 0;
  return {
    next: () => {
      seq += 1;
      return seq;
    },
    isLatest: (token: number) => token === seq,
  };
}

export { resolveSubmitVnDatetimeLocal as resolveVoucherSubmitTimestamp };

/**
 * Builds the raw POST /api/admin/vouchers payload from form state.
 * For `FIXED` vouchers, always sends `max_discount_vnd: 0` and ignores the hidden field.
 */
export function buildAdminVoucherCreatePayload(form: AdminVoucherFormState) {
  const quota = parseStrictWholeNumber(form.quota);
  const budgetVnd = form.budgetVnd.trim() === "" ? 0 : parseStrictWholeNumber(form.budgetVnd);
  const minOrderVnd = form.minOrderVnd.trim() === "" ? 0 : parseStrictWholeNumber(form.minOrderVnd);
  const perUserLimit = parseStrictWholeNumber(form.perUserLimit);
  return {
    code: form.code.trim().toUpperCase(),
    name: form.name.trim(),
    scope: form.scope,
    discount_type: form.discountType,
    value_vnd: form.discountType === "FIXED" ? parseStrictWholeNumber(form.valueVnd) : 0,
    discount_percent:
      form.discountType === "PERCENT" ? parseStrictWholeNumber(form.discountPercent) : 0,
    max_discount_vnd:
      form.discountType === "PERCENT" ? parseStrictWholeNumber(form.maxDiscountVnd) : 0,
    min_order_vnd: minOrderVnd,
    quota,
    per_user_limit: perUserLimit,
    budget_vnd: budgetVnd,
    starts_at: localVnInputToIso(form.startLocal),
    ends_at: localVnInputToIso(form.endLocal),
  };
}

/**
 * Builds the raw PUT /api/admin/vouchers/[id] payload from form state and the existing voucher.
 * - Preserves exact `ends_at` (and `starts_at` on unused edits) when unchanged on the form.
 * - Keeps `budget_vnd: 0` when editing a used unlimited-budget voucher.
 * - For `FIXED` vouchers (unused edit), always sends `max_discount_vnd: 0` and ignores the hidden field.
 */
export function buildAdminVoucherUpdatePayload(
  form: AdminVoucherFormState,
  editingVoucher: {
    used_count: number;
    budget_vnd?: number;
    starts_at?: string | null;
    ends_at?: string | null;
  }
) {
  const isUsed = editingVoucher.used_count > 0;
  const quota = parseStrictWholeNumber(form.quota);
  const currentBudget = editingVoucher.budget_vnd ?? 0;
  const budgetVnd =
    isUsed && currentBudget === 0
      ? 0
      : form.budgetVnd.trim() === ""
        ? 0
        : parseStrictWholeNumber(form.budgetVnd);
  const endsIso = resolveSubmitVnDatetimeLocal(form.endLocal, editingVoucher.ends_at);

  if (isUsed) {
    return {
      name: form.name.trim(),
      quota,
      budget_vnd: budgetVnd,
      ...(endsIso !== undefined ? { ends_at: endsIso } : {}),
    };
  }

  const startsIso = resolveSubmitVnDatetimeLocal(form.startLocal, editingVoucher.starts_at);
  return {
    name: form.name.trim(),
    discount_type: form.discountType,
    value_vnd: form.discountType === "FIXED" ? parseStrictWholeNumber(form.valueVnd) : 0,
    discount_percent:
      form.discountType === "PERCENT" ? parseStrictWholeNumber(form.discountPercent) : 0,
    max_discount_vnd:
      form.discountType === "PERCENT" ? parseStrictWholeNumber(form.maxDiscountVnd) : 0,
    min_order_vnd: form.minOrderVnd.trim() === "" ? 0 : parseStrictWholeNumber(form.minOrderVnd),
    quota,
    per_user_limit: parseStrictWholeNumber(form.perUserLimit),
    budget_vnd: budgetVnd,
    ...(startsIso !== undefined ? { starts_at: startsIso } : {}),
    ...(endsIso !== undefined ? { ends_at: endsIso } : {}),
  };
}

export interface FlashSaleCatalogProduct {
  id: string;
  name: string;
  images?: readonly string[] | null;
  skus?: ReadonlyArray<{
    id: string;
    sku_code?: string | null;
    name?: string | null;
  }> | null;
}

export interface FlashSaleSkuEnrichment {
  product_id?: string;
  product_name?: string;
  sku_name?: string;
  sku_code?: string;
  product_image?: string;
}

const FLASH_SALE_SKU_LOOKUP_BATCH_SIZE = 50;

/**
 * Enriches admin Flash Sale items with product name, variant, seller `sku_code`, and thumbnail
 * by querying unique `sku_id`s in bounded batches; silently preserves original items on failure (manager-15).
 */
export async function enrichFlashSaleItemsWithSkuCatalog<T extends { sku_id: string }>(
  items: readonly T[],
  fetchProductsBySkuIds: (
    skuIds: string[]
  ) => Promise<readonly FlashSaleCatalogProduct[] | null | undefined>
): Promise<Array<T & FlashSaleSkuEnrichment>> {
  const seen = new Set<string>();
  const uniqueSkuIds: string[] = [];
  for (const item of items) {
    const skuId = (item.sku_id ?? "").trim();
    if (!skuId || seen.has(skuId) || !isValidAdminPathId(skuId)) continue;
    seen.add(skuId);
    uniqueSkuIds.push(skuId);
  }
  if (uniqueSkuIds.length === 0) return items.map((item) => ({ ...item }));

  const bySkuId = new Map<string, FlashSaleSkuEnrichment>();
  for (let i = 0; i < uniqueSkuIds.length; i += FLASH_SALE_SKU_LOOKUP_BATCH_SIZE) {
    const batch = uniqueSkuIds.slice(i, i + FLASH_SALE_SKU_LOOKUP_BATCH_SIZE);
    try {
      const products = await fetchProductsBySkuIds(batch);
      for (const product of products ?? []) {
        const productName = (product.name ?? "").trim();
        const productImage = (product.images?.[0] ?? "").trim() || undefined;
        for (const sku of product.skus ?? []) {
          const id = (sku.id ?? "").trim();
          if (!id) continue;
          const skuName = (sku.name ?? "").trim() || undefined;
          const skuCode = (sku.sku_code ?? "").trim() || undefined;
          bySkuId.set(id, {
            product_id: product.id || undefined,
            product_name: productName || undefined,
            sku_name: skuName,
            sku_code: skuCode,
            product_image: productImage,
          });
        }
      }
    } catch {
      // Non-fatal: keep short-code fallback when catalog lookup fails.
    }
  }

  return items.map((item) => {
    const meta = bySkuId.get((item.sku_id ?? "").trim());
    return meta ? { ...item, ...meta } : { ...item };
  });
}

export interface AdminFlashSaleCampaignItemReport {
  item_id: string;
  shop_id: string;
  sku_id: string;
  original_price_vnd: number;
  flash_price_vnd: number;
  total_slots: number;
  remaining_slots: number;
  sold_slots: number;
  per_user_limit: number;
  status: string;
}

export interface AdminFlashSaleOrderItemStats {
  flash_sale_item_id: string;
  sku_id: string;
  orders_count: number;
  units_sold: number;
  gross_vnd: number;
  net_vnd: number;
  subsidy_vnd: number;
}

export interface AdminFlashSaleReportResponse {
  flash_sale?: {
    id?: string;
    name?: string;
    status?: string;
    starts_at?: string;
    ends_at?: string;
  };
  campaign?: {
    total_items?: number;
    approved_items?: number;
    total_slots?: number;
    sold_slots?: number;
    remaining_slots?: number;
    items?: AdminFlashSaleCampaignItemReport[];
  };
  orders?: {
    orders_count?: number;
    units_sold?: number;
    gross_vnd?: number;
    net_vnd?: number;
    unique_buyers?: number;
    subsidy_vnd?: number;
    items?: AdminFlashSaleOrderItemStats[];
  };
}

export interface NormalizedFlashSaleReportItemView {
  itemId: string;
  shopId: string;
  skuId: string;
  status: string;
  originalPriceVnd: number;
  flashPriceVnd: number;
  totalSlots: number;
  soldSlots: number;
  remainingSlots: number;
  ordersCount: number;
  unitsSold: number;
  grossVnd: number;
  netVnd: number;
  subsidyVnd: number;
}

export interface NormalizedFlashSaleReportView {
  totalItems: number;
  approvedItems: number;
  totalSlots: number;
  soldSlots: number;
  remainingSlots: number;
  sellThroughPercent: number;
  ordersCount: number;
  unitsSold: number;
  grossVnd: number;
  netVnd: number;
  uniqueBuyers: number;
  subsidyVnd: number;
  items: NormalizedFlashSaleReportItemView[];
}

function safeNonNegInt(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0;
}

/**
 * Normalizes backend `GET /api/v1/admin/flash-sales/{id}/report` combining authoritative
 * promotion slot metrics and order gross/net/subsidy/unique-buyer totals (UC-A07).
 */
export function normalizeFlashSaleCampaignReport(
  raw: AdminFlashSaleReportResponse | null | undefined
): NormalizedFlashSaleReportView {
  const campaign = raw?.campaign;
  const orders = raw?.orders;

  const totalItems = safeNonNegInt(campaign?.total_items);
  const approvedItems = safeNonNegInt(campaign?.approved_items);
  const totalSlots = safeNonNegInt(campaign?.total_slots);
  const soldSlots = safeNonNegInt(campaign?.sold_slots);
  const remainingSlots = safeNonNegInt(campaign?.remaining_slots);
  const sellThroughPercent = totalSlots > 0 ? Math.round((soldSlots * 100) / totalSlots) : 0;

  const orderByItemId = new Map<string, AdminFlashSaleOrderItemStats>();
  for (const row of orders?.items ?? []) {
    if (row?.flash_sale_item_id) {
      orderByItemId.set(row.flash_sale_item_id, row);
    }
  }

  const items: NormalizedFlashSaleReportItemView[] = (campaign?.items ?? []).map((item) => {
    const ord = orderByItemId.get(item.item_id);
    return {
      itemId: item.item_id,
      shopId: item.shop_id ?? "",
      skuId: item.sku_id ?? "",
      status: item.status ?? "",
      originalPriceVnd: safeNonNegInt(item.original_price_vnd),
      flashPriceVnd: safeNonNegInt(item.flash_price_vnd),
      totalSlots: safeNonNegInt(item.total_slots),
      soldSlots: safeNonNegInt(item.sold_slots),
      remainingSlots: safeNonNegInt(item.remaining_slots),
      ordersCount: safeNonNegInt(ord?.orders_count),
      unitsSold: safeNonNegInt(ord?.units_sold),
      grossVnd: safeNonNegInt(ord?.gross_vnd),
      netVnd: safeNonNegInt(ord?.net_vnd),
      subsidyVnd: safeNonNegInt(ord?.subsidy_vnd),
    };
  });

  return {
    totalItems,
    approvedItems,
    totalSlots,
    soldSlots,
    remainingSlots,
    sellThroughPercent,
    ordersCount: safeNonNegInt(orders?.orders_count),
    unitsSold: safeNonNegInt(orders?.units_sold),
    grossVnd: safeNonNegInt(orders?.gross_vnd),
    netVnd: safeNonNegInt(orders?.net_vnd),
    uniqueBuyers: safeNonNegInt(orders?.unique_buyers),
    subsidyVnd: safeNonNegInt(orders?.subsidy_vnd),
    items,
  };
}
