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

export interface ShopTrustSignals {
  joinedLabel: string | null;
  rating: ShopRatingDisplay | null;
}

const VN_MONTH_YEAR_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
});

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

export function resolveShopTrustSignals(input: {
  createdAt?: string | null;
  ratingSummary?: ShopRatingSummary | null;
}): ShopTrustSignals | null {
  const joinedLabel = formatShopJoinedMonthYear(input.createdAt);
  const rating = formatShopRatingDisplay(input.ratingSummary);
  if (!joinedLabel && !rating) return null;
  return { joinedLabel, rating };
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
