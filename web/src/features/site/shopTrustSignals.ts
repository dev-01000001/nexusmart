// Pure shop trust-signal formatting and normalization helpers for UC-B21.
// Zero React or Next.js imports so Node `--test` executes directly.
import { formatInt } from "../../lib/format.ts";

export interface ShopRatingSummary {
  rating_avg_x100: number;
  rating_count: number;
}

export interface ShopRatingDisplay {
  hasRatings: boolean;
  scoreText: string | null;
  countText: string;
  label: string;
}

export interface ShopResponseStats {
  response_rate_pct: number;
  avg_first_response_seconds: number;
  window_days: number;
  conversations_considered: number;
}

export interface ShopResponseDisplay {
  hasStats: boolean;
  rateText: string | null;
  timeText: string | null;
  label: string;
}

export interface ShopFollowState {
  following: boolean;
  follower_count: number;
}

export interface ShopVacationInput {
  vacation_mode?: boolean;
  vacation_message?: string | null;
  vacation_until?: string | null;
}

export interface ShopVacationState {
  isOnVacation: boolean;
  message: string;
  untilIso: string | null;
  untilLabel: string | null;
}

export interface ShopTrustSignals {
  joinedLabel: string | null;
  rating: ShopRatingDisplay | null;
  response: ShopResponseDisplay | null;
  followerLabel: string | null;
}

const VN_MONTH_YEAR_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
});

const VN_DATE_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export const DEFAULT_SHOP_VACATION_MESSAGE = "Cửa hàng đang tạm nghỉ, hiện chưa nhận đơn hàng mới.";

/**
 * Validates and normalizes `GET /api/v1/shops/{id}/rating-summary` payload.
 * Returns `null` on missing/corrupt data so callers hide the block safely.
 */
export function normalizeShopRatingSummary(raw: unknown): ShopRatingSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const rawAvg = rec.rating_avg_x100;
  const rawCount = rec.rating_count;
  if (
    typeof rawAvg !== "number" ||
    !Number.isFinite(rawAvg) ||
    !Number.isInteger(rawAvg) ||
    rawAvg < 0 ||
    rawAvg > 500
  ) {
    return null;
  }
  if (
    typeof rawCount !== "number" ||
    !Number.isFinite(rawCount) ||
    !Number.isInteger(rawCount) ||
    rawCount < 0
  ) {
    return null;
  }
  return {
    rating_avg_x100: rawAvg,
    rating_count: rawCount,
  };
}

/**
 * Formats an RFC3339 shop creation timestamp into `"Tham gia từ tháng MM/YYYY"`
 * in Vietnam time (`Asia/Ho_Chi_Minh`). Returns `null` when missing or invalid.
 */
export function formatShopJoinedMonthYear(createdAt: string | null | undefined): string | null {
  const clean = (createdAt ?? "").trim();
  if (!clean) return null;
  const ms = Date.parse(clean);
  if (!Number.isFinite(ms)) return null;
  const parts = VN_MONTH_YEAR_FORMATTER.formatToParts(new Date(ms));
  const month = parts.find((p) => p.type === "month")?.value;
  const year = parts.find((p) => p.type === "year")?.value;
  if (!month || !year) return null;
  return `Tham gia từ tháng ${month}/${year}`;
}

/**
 * Formats shop rating summary into Vietnamese display text:
 * - `rating_count > 0` → `"★ 4,6 · 128 đánh giá"` (Vietnamese comma decimal + thousands separator)
 * - `rating_count === 0` → `"Chưa có đánh giá"`
 * - `null | undefined` → `null` (hide block on upstream error/timeout)
 */
export function formatShopRatingDisplay(
  summary: ShopRatingSummary | null | undefined
): ShopRatingDisplay | null {
  if (!summary) return null;
  if (summary.rating_count <= 0) {
    return {
      hasRatings: false,
      scoreText: null,
      countText: "0",
      label: "Chưa có đánh giá",
    };
  }
  if (summary.rating_avg_x100 <= 0) {
    return null;
  }
  const clamped = Math.min(500, Math.max(0, Math.trunc(summary.rating_avg_x100)));
  const scoreText = (clamped / 100).toFixed(1).replace(".", ",");
  const countText = formatInt(summary.rating_count);
  return {
    hasRatings: true,
    scoreText,
    countText,
    label: `★ ${scoreText} · ${countText} đánh giá`,
  };
}

/**
 * Validates and normalizes `GET /api/v1/shops/{id}/response-stats` payload (UC-B21).
 */
export function normalizeShopResponseStats(raw: unknown): ShopResponseStats | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const rate = rec.response_rate_pct;
  const avgSec = rec.avg_first_response_seconds;
  const windowDays = rec.window_days ?? 30;
  const considered = rec.conversations_considered ?? 0;

  if (
    typeof rate !== "number" ||
    !Number.isFinite(rate) ||
    !Number.isInteger(rate) ||
    rate < 0 ||
    rate > 100
  ) {
    return null;
  }
  if (
    typeof avgSec !== "number" ||
    !Number.isFinite(avgSec) ||
    !Number.isInteger(avgSec) ||
    avgSec < 0
  ) {
    return null;
  }
  if (
    typeof windowDays !== "number" ||
    !Number.isFinite(windowDays) ||
    !Number.isInteger(windowDays) ||
    windowDays < 0
  ) {
    return null;
  }
  if (
    typeof considered !== "number" ||
    !Number.isFinite(considered) ||
    !Number.isInteger(considered) ||
    considered < 0
  ) {
    return null;
  }

  return {
    response_rate_pct: rate,
    avg_first_response_seconds: avgSec,
    window_days: windowDays || 30,
    conversations_considered: considered,
  };
}

function formatResponseDuration(seconds: number, hasReplied = false): string | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds === 0) return hasReplied ? "dưới 1 phút" : null;
  if (seconds < 60) return "dưới 1 phút";
  if (seconds < 3600) return `trong ${Math.max(1, Math.round(seconds / 60))} phút`;
  if (seconds < 86400) return `trong ${Math.max(1, Math.round(seconds / 3600))} giờ`;
  return `trong ${Math.max(1, Math.round(seconds / 86400))} ngày`;
}

export function formatShopResponseDisplay(
  stats: ShopResponseStats | null | undefined
): ShopResponseDisplay | null {
  if (!stats) return null;
  if (stats.conversations_considered <= 0) {
    return {
      hasStats: false,
      rateText: null,
      timeText: null,
      label: "Chưa có dữ liệu phản hồi",
    };
  }
  const clampedRate = Math.min(100, Math.max(0, Math.trunc(stats.response_rate_pct)));
  const rateText = `${clampedRate}%`;
  const timeText = formatResponseDuration(stats.avg_first_response_seconds, clampedRate > 0);
  return {
    hasStats: true,
    rateText,
    timeText,
    label: timeText ? `Phản hồi ${rateText} · ${timeText}` : `Phản hồi ${rateText}`,
  };
}

export function normalizeShopFollowState(raw: unknown): ShopFollowState | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const count = rec.follower_count;
  if (
    typeof count !== "number" ||
    !Number.isFinite(count) ||
    !Number.isInteger(count) ||
    count < 0
  ) {
    return null;
  }
  return {
    following: Boolean(rec.following),
    follower_count: count,
  };
}

export function formatShopFollowerCount(count: number | null | undefined): string | null {
  if (
    typeof count !== "number" ||
    !Number.isFinite(count) ||
    !Number.isInteger(count) ||
    count < 0
  ) {
    return null;
  }
  return `${formatInt(count)} người theo dõi`;
}

export function resolveShopVacationState(
  shop: ShopVacationInput | null | undefined,
  nowMs = Date.now()
): ShopVacationState {
  if (!shop?.vacation_mode) {
    return {
      isOnVacation: false,
      message: "",
      untilIso: null,
      untilLabel: null,
    };
  }

  const rawUntil = (shop.vacation_until ?? "").trim();
  let untilIso: string | null = null;
  let untilLabel: string | null = null;
  if (rawUntil) {
    const parsedMs = Date.parse(rawUntil);
    if (Number.isFinite(parsedMs)) {
      if (parsedMs <= nowMs) {
        return {
          isOnVacation: false,
          message: "",
          untilIso: null,
          untilLabel: null,
        };
      }
      untilIso = rawUntil;
      untilLabel = VN_DATE_FORMATTER.format(new Date(parsedMs));
    }
  }

  const rawMsg = (shop.vacation_message ?? "").trim();
  return {
    isOnVacation: true,
    message: rawMsg || DEFAULT_SHOP_VACATION_MESSAGE,
    untilIso,
    untilLabel,
  };
}

export function resolveShopTrustSignals(input: {
  createdAt?: string | null;
  ratingSummary?: ShopRatingSummary | null;
  responseStats?: ShopResponseStats | null;
  followerCount?: number | null;
}): ShopTrustSignals | null {
  const joinedLabel = formatShopJoinedMonthYear(input.createdAt);
  const rating = formatShopRatingDisplay(input.ratingSummary);
  const response = formatShopResponseDisplay(input.responseStats);
  const followerLabel = formatShopFollowerCount(input.followerCount);
  if (!joinedLabel && !rating && !response && !followerLabel) return null;
  return { joinedLabel, rating, response, followerLabel };
}

/**
 * Fail-safe wrapper around any shop rating-summary fetcher: returns `null` on empty ID,
 * 404, timeout, or upstream error so storefront pages never fail because of trust metrics.
 */
export async function fetchShopRatingSummaryWith(
  shopId: string | null | undefined,
  fetcher: (cleanShopId: string) => Promise<unknown>
): Promise<ShopRatingSummary | null> {
  const cleanId = (shopId ?? "").trim();
  if (!cleanId) return null;
  try {
    const raw = await fetcher(cleanId);
    return normalizeShopRatingSummary(raw);
  } catch {
    return null;
  }
}

/**
 * Fail-safe wrapper around any shop response-stats fetcher (UC-B21).
 */
export async function fetchShopResponseStatsWith(
  shopId: string | null | undefined,
  fetcher: (cleanShopId: string) => Promise<unknown>
): Promise<ShopResponseStats | null> {
  const cleanId = (shopId ?? "").trim();
  if (!cleanId) return null;
  try {
    const raw = await fetcher(cleanId);
    return normalizeShopResponseStats(raw);
  } catch {
    return null;
  }
}
