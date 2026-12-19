// Pure preview of the address a shop name would get. Client-safe and unit tested.
// The real subdomain is chosen and validated by the backend when the seller builds the site.
import { isReservedSubdomain, SUBDOMAIN_PATTERN } from "../../lib/site/host.ts";

const MAX_LABEL = 40;

/** Turn a Vietnamese shop name into a subdomain label: "Xưởng Dệt Bạch Đằng" -> "xuong-det-bach-dang". */
export function suggestSubdomain(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_LABEL)
    .replace(/-+$/g, "");
}

export type SubdomainCheck = "empty" | "short" | "reserved" | "ok";

export function checkSubdomain(label: string): SubdomainCheck {
  if (!label) return "empty";
  if (!SUBDOMAIN_PATTERN.test(label)) return "short";
  if (isReservedSubdomain(label)) return "reserved";
  return "ok";
}

/** Validate raw shop-name input; non-blank strings that sanitize to empty (e.g. "---") report "short". */
export function checkSubdomainInput(rawName: string): {
  suggested: string;
  status: SubdomainCheck;
} {
  const trimmed = rawName.trim();
  const suggested = suggestSubdomain(rawName);
  if (!suggested) {
    return { suggested, status: trimmed ? "short" : "empty" };
  }
  if (trimmed.toLowerCase().startsWith("xn--")) {
    return { suggested, status: "reserved" };
  }
  return { suggested, status: checkSubdomain(suggested) };
}

export type PlatformRegisterRole = "seller" | "buyer";

/**
 * Returns the post-registration destination on the root host after sign-up + OTP + auto-login:
 * - Seller intent (`/register?role=seller`) goes straight into `/seller` (inline shop onboarding form).
 * - Buyer intent uses RegisterForm's default platform `buyerHref` (`/#shop-directory`).
 */
export function resolveAfterRegisterHref(
  role: PlatformRegisterRole,
  suggestedShopName?: string | null
): string | undefined {
  if (role !== "seller") return undefined;
  const cleanName =
    typeof suggestedShopName === "string" ? suggestedShopName.trim().slice(0, 64) : "";
  return cleanName ? `/seller?name=${encodeURIComponent(cleanName)}` : "/seller";
}
