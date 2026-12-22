// Pure helpers for "Mua lại" and the UC-PAY06 payment-timeout reorder links (?action=reorder).
// Zero I/O, zero DOM — safe for Server Components, Client Components, and Node tests.

import type { OrderView } from "./orderView";

const BASE_ORIGIN = "http://nexusmart.local";
const ORDER_DETAIL_PATH_RE = /^\/(?:orders|don-hang)\/[^/?#]+$/i;

function firstParamValue(raw: string | string[] | null | undefined): string {
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && item.trim()) return item.trim();
    }
    return "";
  }
  return typeof raw === "string" ? raw.trim() : "";
}

/** Returns true when a URL/route `action` query param requests a one-click reorder prompt. */
export function isReorderActionParam(raw: string | string[] | null | undefined): boolean {
  return firstParamValue(raw).toLowerCase() === "reorder";
}

function parseSafeNotificationOrderUrl(
  raw: string | null | undefined
): { url: URL; isRelative: boolean } | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\\")) return null;

  const isRelative = trimmed.startsWith("/") && !trimmed.startsWith("//");
  if (!isRelative && !/^https?:\/\//i.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = isRelative ? new URL(trimmed, BASE_ORIGIN) : new URL(trimmed);
  } catch {
    return null;
  }

  if (isRelative) {
    if (parsed.origin !== BASE_ORIGIN) return null;
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  return { url: parsed, isRelative };
}

/**
 * Returns true when a sanitized notification link points to an order detail route
 * with `action=reorder` (relative `/orders/<id>?action=reorder` or absolute cross-shop URL).
 */
export function isReorderNotificationLink(link: string | null | undefined): boolean {
  const parsed = parseSafeNotificationOrderUrl(link);
  if (!parsed) return false;
  if (!ORDER_DETAIL_PATH_RE.test(parsed.url.pathname)) return false;
  return isReorderActionParam(parsed.url.searchParams.get("action"));
}

/**
 * Removes `action=reorder` from a notification link so the sibling "Xem chi tiết" button
 * opens the order detail page without popping the reorder confirmation dialog, while
 * preserving the origin (for cross-shop links), other query params, and hash.
 */
export function stripReorderActionFromLink(link: string): string {
  const parsed = parseSafeNotificationOrderUrl(link);
  if (!parsed) return link;
  if (!isReorderActionParam(parsed.url.searchParams.get("action"))) return link;
  parsed.url.searchParams.delete("action");
  const suffix = `${parsed.url.pathname}${parsed.url.search}${parsed.url.hash}`;
  return parsed.isRelative ? suffix : `${parsed.url.origin}${suffix}`;
}

/** Builds the order detail path (and post-login `next` path), preserving `?action=reorder` when set. */
export function buildOrderDetailNextPath(orderId: string, autoReorder: boolean): string {
  const base = `/orders/${encodeURIComponent(orderId)}`;
  return autoReorder ? `${base}?action=reorder` : base;
}

/**
 * Guard for opening the one-click "Mua lại" confirmation dialog on order detail:
 * only cancelled orders opened with `autoReorder=true` should open the prompt.
 */
export function shouldPromptAutoReorder(
  order: { backendStatus?: string | null } | null | undefined,
  autoReorder: boolean
): boolean {
  if (!autoReorder || !order) return false;
  return (order.backendStatus ?? "").trim().toUpperCase() === "CANCELLED";
}

/** Bought lines to put back in the cart. Gifts are left out: running programs decide them again. */
export function reorderLines(order: Pick<OrderView, "items" | "itemSkuIds">) {
  return order.items.flatMap((item) => {
    const skuId = item.isGift ? "" : order.itemSkuIds[item.skuCode];
    if (!skuId) return [];
    return [
      {
        skuId,
        quantity: item.quantity,
        productName: item.productName,
        size: item.size || undefined,
      },
    ];
  });
}
