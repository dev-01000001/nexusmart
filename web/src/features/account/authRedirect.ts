// Pure post-login destination rules shared by the site and platform auth forms.
// Safe for client, server and `node --test`.
import { isAdminStaffRole } from "../../lib/admin-rbac.ts";
import { ROOT_DYNAMIC_LEGACY_PREFIXES } from "../../lib/legacyPaths.ts";
import { safeNextPath } from "./accountTypes.ts";

export type AuthVariant = "site" | "platform";

type AuthRole =
  | "buyer"
  | "seller"
  | "admin"
  | "super_admin"
  | "moderator"
  | "cskh"
  | "accountant"
  | "ops"
  | string;

function pathOf(target: string): string {
  return target.split(/[?#]/)[0] ?? "";
}

function within(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export interface ResolvePostLoginOptions {
  /** True when the account owns a shop or has an in-progress shop onboarding application. */
  hasShop?: boolean;
}

const BUYER_PLATFORM_EXACT_PATHS = new Set(["/", "/shops", "/about", "/help", "/seller"]);
const BUYER_PLATFORM_PREFIXES = ROOT_DYNAMIC_LEGACY_PREFIXES;

function isAllowedBuyerPlatformNext(pathname: string): boolean {
  if (BUYER_PLATFORM_EXACT_PATHS.has(pathname)) return true;
  return BUYER_PLATFORM_PREFIXES.some((prefix) => within(pathname, prefix));
}

/**
 * Where to send a user right after a successful login, OTP verification, or when visiting
 * `/login` while already authenticated.
 *
 * - `site` (a shop's own host): the safe `next` path, else the buyer account page.
 * - `platform` (root host):
 *   - Admin staff roles -> safe `/admin/*` next, else `/admin`.
 *   - Sellers (or buyers with an active/pending/rejected shop onboarding) -> safe `/seller/*` next,
 *     else `/seller`.
 *   - Plain buyers -> safe same-host root-platform `next` (excluding `/admin*`, deep `/seller/*`,
 *     and site-only paths like `/account`), else `buyerHref` (default `/`).
 */
export interface ShouldProbeMyShopInput {
  variant: AuthVariant;
  role: AuthRole;
  shopId?: string | null;
  next?: string | null;
}

/**
 * Returns true only when we need to probe `/api/shops/me` after platform login to
 * detect an onboarding buyer with a pending/rejected shop application.
 * Skips the probe on site hosts, for roles/sessions that already know their area,
 * and when `next` already routes to `/seller`.
 */
export function shouldProbeMyShopAfterLogin(input: ShouldProbeMyShopInput): boolean {
  if (input.variant !== "platform") return false;
  if (input.role !== "buyer") return false;
  if (input.shopId && input.shopId.trim().length > 0) return false;
  const safe = safeNextPath(input.next, "", "root");
  if (safe && pathOf(safe) === "/seller") return false;
  return true;
}

export interface ResolvePostRegisterInput {
  afterRegisterHref?: string | null;
  fallbackDest: string;
  suggestedShopName?: string | null;
}

/**
 * Resolves the post-OTP redirect path while preserving an optional `?name=` shop name
 * carried into `/register?role=seller&name=...` so seller onboarding can prefill it.
 */
export function resolvePostRegisterPath(input: ResolvePostRegisterInput): string {
  const dest = safeNextPath(input.afterRegisterHref, input.fallbackDest);
  const cleanName =
    typeof input.suggestedShopName === "string" ? input.suggestedShopName.trim().slice(0, 64) : "";
  if (!cleanName || pathOf(dest) !== "/seller") return dest;
  const parsed = new URL(dest, "http://local.invalid");
  if (!parsed.searchParams.has("name")) {
    parsed.searchParams.set("name", cleanName);
  }
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export interface ResolvePostVerifyLoginInput {
  loginHref: string;
  email: string;
  nextParam?: string | null;
  afterRegisterHref?: string | null;
  suggestedShopName?: string | null;
}

/**
 * Builds the `/login?verified=1&email=...&next=...` URL used when OTP verification succeeds
 * but automatic login fails (or password is no longer in memory). Gives `afterRegisterHref`
 * the same precedence as the auto-login success branch so `?name=` is preserved.
 */
export function resolvePostVerifyLoginHref(input: ResolvePostVerifyLoginInput): string {
  const params = new URLSearchParams({ verified: "1", email: input.email });
  const fallbackNext = safeNextPath(input.nextParam, "");
  const postVerifyNext = resolvePostRegisterPath({
    afterRegisterHref: input.afterRegisterHref,
    fallbackDest: fallbackNext,
    suggestedShopName: input.suggestedShopName,
  });
  if (postVerifyNext) params.set("next", postVerifyNext);
  return `${input.loginHref}?${params.toString()}`;
}

export function resolvePostLoginPath(
  variant: AuthVariant,
  role: AuthRole,
  next: string | null | undefined,
  buyerHref = "/",
  opts?: ResolvePostLoginOptions
): string {
  if (variant === "site") {
    return safeNextPath(next, "/account", "site");
  }

  const safe = safeNextPath(next, "", "root");
  const pathname = pathOf(safe);
  if (isAdminStaffRole(role)) {
    return safe && within(pathname, "/admin") ? safe : "/admin";
  }
  if (role === "seller" || Boolean(opts?.hasShop)) {
    return safe && within(pathname, "/seller") ? safe : "/seller";
  }
  if (safe && isAllowedBuyerPlatformNext(pathname)) {
    return safe;
  }
  return buyerHref;
}
