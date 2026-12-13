// Pure helpers for storefront /flash-sale (UC-B16).
// Kept React/Next-free so Node unit tests execute directly.
import { formatVnDayKey, getVnDateParts } from "../../lib/format.ts";

export function vnDayKey(ms: number): string {
  return formatVnDayKey(ms);
}

export function vnShortDate(ms: number): string {
  const p = getVnDateParts(ms);
  if (!p) return "";
  return `${String(p.day).padStart(2, "0")}/${String(p.month).padStart(2, "0")}`;
}

export function formatSlotWindowLabel(
  slot: {
    status: "live" | "upcoming" | "ended";
    startTime: string;
    endTime: string;
    startsAt?: string;
    endsAt?: string;
  },
  nowMs: number
): string {
  const startMs = slot.startsAt ? Date.parse(slot.startsAt) : Number.NaN;
  const endMs = slot.endsAt ? Date.parse(slot.endsAt) : Number.NaN;
  const hasStart = Number.isFinite(startMs);
  const hasEnd = Number.isFinite(endMs);
  const crossDay = hasStart && hasEnd && vnDayKey(startMs) !== vnDayKey(endMs);

  if (slot.status === "live") {
    if (hasEnd && (vnDayKey(endMs) !== vnDayKey(nowMs) || crossDay)) {
      return `đến ${slot.endTime}, ${vnShortDate(endMs)}`;
    }
    return `${slot.startTime} đến ${slot.endTime}`;
  }
  if (slot.status === "upcoming") {
    if (hasStart && vnDayKey(startMs) !== vnDayKey(nowMs)) {
      return `mở lúc ${slot.startTime}, ${vnShortDate(startMs)}`;
    }
    if (hasEnd && crossDay) {
      return `${slot.startTime} đến ${slot.endTime}, ${vnShortDate(endMs)}`;
    }
    return `${slot.startTime} đến ${slot.endTime}`;
  }
  if (hasEnd && (vnDayKey(endMs) !== vnDayKey(nowMs) || crossDay)) {
    return `kết thúc ${slot.endTime}, ${vnShortDate(endMs)}`;
  }
  return `${slot.startTime} đến ${slot.endTime}`;
}

/**
 * Formats an honest opening-time label for an upcoming Flash Sale slot
 * (replaces the removed local-only "Nhắc tôi" button).
 */
export function formatUpcomingFlashOpenLabel(
  slot: { startTime: string; startsAt?: string },
  nowMs: number
): string {
  const startTime = slot.startTime.trim();
  const startMs = slot.startsAt ? Date.parse(slot.startsAt) : Number.NaN;
  if (Number.isFinite(startMs)) {
    if (vnDayKey(startMs) === vnDayKey(nowMs)) {
      return `Mở bán lúc ${startTime} hôm nay`;
    }
    return `Mở bán lúc ${startTime}, ${vnShortDate(startMs)}`;
  }
  return startTime ? `Mở bán lúc ${startTime}` : "Sắp mở bán";
}

export interface FlashBuyGuardInput {
  hasOption: boolean;
  flashCountInCart: number;
  maxItemsPerOrder: number;
  limitPerBuyer: number;
  alreadyClaimed: number;
  liveRemaining: number;
  skuStock: number;
  optionLabel: string;
}

export type FlashBuyGuardResult = { ok: true } | { ok: false; message: string };

/**
 * Validates Flash Sale cart limit, per-buyer quota, remaining slot quota, and SKU stock
 * before adding to cart and proceeding to `/checkout`.
 */
export function validateFlashBuyAttempt(input: FlashBuyGuardInput): FlashBuyGuardResult {
  if (!input.hasOption) {
    return { ok: false, message: "Phân loại này không nằm trong suất Flash Sale." };
  }
  if (input.flashCountInCart >= input.maxItemsPerOrder) {
    return {
      ok: false,
      message: `Mỗi đơn Flash Sale chỉ chọn tối đa ${input.maxItemsPerOrder} sản phẩm ưu đãi.`,
    };
  }
  if (input.limitPerBuyer > 0 && input.alreadyClaimed >= input.limitPerBuyer) {
    return {
      ok: false,
      message: `Bạn đã chọn tối đa ${input.limitPerBuyer} suất cho phân loại này.`,
    };
  }
  if (input.liveRemaining <= 0) {
    return { ok: false, message: "Suất ưu đãi của phân loại này đã hết." };
  }
  if (input.skuStock <= 0) {
    return { ok: false, message: `Phân loại ${input.optionLabel} hiện đã hết hàng.` };
  }
  return { ok: true };
}

export type FlashBuyNextStep =
  { kind: "checkout"; href: "/checkout" } | { kind: "login"; href: string } | { kind: "stay" };

/**
 * Determines navigation right after `addToCart` completes for a "Mua ưu đãi" click.
 */
export function resolveFlashBuyNextStep(res: {
  ok: boolean;
  unauthenticated?: boolean;
}): FlashBuyNextStep {
  if (res.unauthenticated) {
    return { kind: "login", href: `/login?next=${encodeURIComponent("/flash-sale")}` };
  }
  if (res.ok) {
    return { kind: "checkout", href: "/checkout" };
  }
  return { kind: "stay" };
}
