// Pure helpers for persisting and resuming a guest's PDP purchase intent ("Thêm vào giỏ" / "Mua ngay")
// across the login and registration + OTP flow (L4).
// Zero React or DOM imports so Node runs unit tests directly.
import { sanitizeNextPath } from "../../lib/redirect.ts";

export type PdpPurchaseIntentMode = "add" | "buy";

/** Matches BFF `/api/cart/items` upper quantity limit (`quantity <= 999`). */
export const MAX_PDP_PURCHASE_INTENT_QTY = 999;

export const PDP_PURCHASE_INTENT_PARAM_KEYS = ["intent", "sku", "qty", "fsi"] as const;

const AUTH_PATHS = new Set(["/login", "/register", "/forgot-password", "/reset-password"]);

export interface BuildPdpPurchaseIntentPathInput {
  pathname: string | null | undefined;
  intent: PdpPurchaseIntentMode;
  skuId: string;
  qty: number;
}

export interface PdpIntentSkuLike {
  skuId?: string;
  stock: number;
}

export interface ParsePdpPurchaseIntentInput {
  searchParams: URLSearchParams | { get(name: string): string | null } | string | null | undefined;
  skus: readonly PdpIntentSkuLike[];
  /** Upper bound per add/buy request; defaults to `MAX_PDP_PURCHASE_INTENT_QTY` (999). */
  maxPerAdd?: number;
}

export interface ParsedPdpPurchaseIntent {
  intent: PdpPurchaseIntentMode;
  skuId: string;
  /** Positive integer clamped to `min(sku.stock, maxPerAdd)` (matching PDP `clampedQty`). */
  qty: number;
}

function sanitizePdpBasePathname(rawPathname: string | null | undefined): string {
  const safe = sanitizeNextPath(rawPathname, "/products");
  const base = safe.split(/[?#]/)[0] || "/products";
  if (AUTH_PATHS.has(base)) {
    return "/products";
  }
  return base;
}

function toSearchParams(
  raw: ParsePdpPurchaseIntentInput["searchParams"]
): URLSearchParams | { get(name: string): string | null } {
  if (!raw) return new URLSearchParams();
  if (typeof raw === "string") {
    return new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw);
  }
  return raw;
}

/**
 * Build the safe internal PDP return path carrying the guest's chosen purchase intent:
 * `<pathname>?intent=add|buy&sku=<skuId>&qty=<n>`.
 */
export function buildPdpPurchaseIntentPath(input: BuildPdpPurchaseIntentPathInput): string {
  const basePath = sanitizePdpBasePathname(input.pathname);
  const cleanSku = (input.skuId ?? "").trim();
  if (!cleanSku || (input.intent !== "add" && input.intent !== "buy")) {
    return basePath;
  }
  const safeQty =
    Number.isFinite(input.qty) && input.qty >= 1
      ? Math.min(MAX_PDP_PURCHASE_INTENT_QTY, Math.trunc(input.qty))
      : 1;
  const params = new URLSearchParams();
  params.set("intent", input.intent);
  params.set("sku", cleanSku);
  params.set("qty", String(safeQty));

  return `${basePath}?${params.toString()}`;
}

/**
 * Build `/login?next=<encodeURIComponent(path)>` for an unauthenticated PDP purchase click.
 */
export function buildPdpPurchaseIntentLoginHref(input: BuildPdpPurchaseIntentPathInput): string {
  const nextPath = buildPdpPurchaseIntentPath(input);
  return `/login?next=${encodeURIComponent(nextPath)}`;
}

/**
 * True only when the URL carries an `intent` query parameter (so normal `?sku=` variant deep links
 * are left untouched).
 */
export function hasPdpPurchaseIntentParam(
  searchParams: ParsePdpPurchaseIntentInput["searchParams"]
): boolean {
  const params = toSearchParams(searchParams);
  return params.get("intent") !== null;
}

/**
 * Parse and validate `?intent=add|buy&sku=<skuId>&qty=<n>` against this product's SKUs.
 * - Rejects unknown intents, SKUs not belonging to the product, out-of-stock SKUs, and non-positive
 *   or non-integer quantities (`null`, silently ignored by caller).
 * - Clamps valid positive integers exceeding `min(sku.stock, maxPerAdd)` down to that limit,
 *   matching `SitePdpView`'s `clampedQty` and backend cart clamping behavior.
 * - Never trusts Flash Sale params from the URL; PDP resolves live Flash Sale state fresh on load.
 */
export function parsePdpPurchaseIntent(
  input: ParsePdpPurchaseIntentInput
): ParsedPdpPurchaseIntent | null {
  const params = toSearchParams(input.searchParams);
  const rawIntent = (params.get("intent") ?? "").trim();
  if (rawIntent !== "add" && rawIntent !== "buy") {
    return null;
  }

  const rawSku = (params.get("sku") ?? "").trim();
  if (!rawSku) {
    return null;
  }

  const matchedSku = input.skus.find((sku) => (sku.skuId ?? "").trim() === rawSku);
  if (!matchedSku) {
    return null;
  }
  const stock = Number.isFinite(matchedSku.stock) ? Math.trunc(matchedSku.stock) : 0;
  if (stock <= 0) {
    return null;
  }

  const rawQty = (params.get("qty") ?? "").trim();
  if (!/^[1-9]\d*$/.test(rawQty)) {
    return null;
  }
  const parsedQty = Number(rawQty);
  if (!Number.isSafeInteger(parsedQty) || parsedQty < 1) {
    return null;
  }

  const perAddCap =
    typeof input.maxPerAdd === "number" && Number.isFinite(input.maxPerAdd) && input.maxPerAdd >= 1
      ? Math.trunc(input.maxPerAdd)
      : MAX_PDP_PURCHASE_INTENT_QTY;
  const qty = Math.min(parsedQty, stock, perAddCap);

  return { intent: rawIntent, skuId: rawSku, qty };
}

/**
 * Remove `intent`, `sku`, `qty`, and legacy `fsi` from the current PDP URL while preserving any
 * unrelated query params (e.g., UTM parameters).
 */
export function stripPdpPurchaseIntentFromUrl(
  pathname: string | null | undefined,
  search: string | URLSearchParams | null | undefined
): string {
  const basePath = sanitizePdpBasePathname(pathname);
  const params =
    search instanceof URLSearchParams
      ? new URLSearchParams(search.toString())
      : new URLSearchParams(typeof search === "string" ? search.replace(/^\?/, "") : "");
  for (const key of PDP_PURCHASE_INTENT_PARAM_KEYS) {
    params.delete(key);
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}
