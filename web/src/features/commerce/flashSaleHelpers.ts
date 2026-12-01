// Pure helpers for storefront /flash-sale (UC-B16).
// Kept React/Next-free so Node unit tests execute directly.

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function twoDigit(n: number): string {
  const safe = Math.max(0, Math.trunc(n));
  return safe < 10 ? `0${safe}` : `${safe}`;
}

export function vnDayKey(ms: number): string {
  const d = new Date(ms + VN_OFFSET_MS);
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
}

export function vnShortDate(ms: number): string {
  const d = new Date(ms + VN_OFFSET_MS);
  return `${twoDigit(d.getUTCDate())}/${twoDigit(d.getUTCMonth() + 1)}`;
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
