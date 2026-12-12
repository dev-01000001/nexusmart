// Pure helpers for SiteNavigationEditor header navigation defaults and target error visibility.
// No React/Next.js imports so this module runs in client components and `node --test`.

import type { SiteNavigationLink } from "../../../lib/site/types.ts";
import {
  MAX_NAV_HEADER_LINKS,
  createDefaultHeaderNavigation,
  createDefaultNavigationLink,
} from "./siteEditorUtils.ts";

/**
 * Returns true when the site has no customized header links yet (so the storefront displays the
 * default 4-item menu: Sản phẩm, Flash Sale, Mã giảm giá, Giới thiệu).
 */
export function navIsUsingDefaultHeader(
  header: readonly SiteNavigationLink[] | undefined
): boolean {
  return !header || header.length === 0;
}

/**
 * Returns the editable header link list to render in the editor without mutating or persisting
 * config: when `header` is empty, surfaces the default 4-item navigation so the seller's first
 * edit starts from it instead of wiping it out.
 */
export function navEditableHeader(
  header: readonly SiteNavigationLink[] | undefined
): SiteNavigationLink[] {
  if (header && header.length > 0) {
    return [...header];
  }
  return createDefaultHeaderNavigation();
}

/**
 * Appends a new link to the editable header list (seeding from defaults when `header` is empty).
 * Does not exceed `MAX_NAV_HEADER_LINKS`.
 */
export function navAddHeaderLink(
  header: readonly SiteNavigationLink[] | undefined,
  link?: SiteNavigationLink
): SiteNavigationLink[] {
  const base = navEditableHeader(header);
  if (base.length >= MAX_NAV_HEADER_LINKS) {
    return base;
  }
  const ids = new Set(base.map((item) => item.id));
  const nextLink = link ?? createDefaultNavigationLink(ids, "builtin");
  return [...base, nextLink];
}

/**
 * Updates one header link at `index`, materializing defaults first when `header` was empty.
 */
export function navUpdateHeaderLink(
  header: readonly SiteNavigationLink[] | undefined,
  index: number,
  updated: SiteNavigationLink
): SiteNavigationLink[] {
  const base = navEditableHeader(header);
  if (index < 0 || index >= base.length) return base;
  return base.map((item, idx) => (idx === index ? updated : item));
}

/**
 * Moves a header link up (-1) or down (+1), materializing defaults first when `header` was empty.
 * Returns `null` when the move is out of bounds.
 */
export function navMoveHeaderLink(
  header: readonly SiteNavigationLink[] | undefined,
  index: number,
  delta: -1 | 1
): SiteNavigationLink[] | null {
  const base = navEditableHeader(header);
  const target = index + delta;
  if (index < 0 || index >= base.length || target < 0 || target >= base.length) {
    return null;
  }
  const copy = [...base];
  const [moved] = copy.splice(index, 1);
  copy.splice(target, 0, moved);
  return copy;
}

/**
 * Removes a header link at `index`, materializing defaults first when `header` was empty.
 */
export function navDeleteHeaderLink(
  header: readonly SiteNavigationLink[] | undefined,
  index: number
): SiteNavigationLink[] {
  const base = navEditableHeader(header);
  if (index < 0 || index >= base.length) return base;
  return base.filter((_, idx) => idx !== index);
}

/**
 * Hides the empty-target error until the seller has interacted with the target field (blur) or
 * changed link kind without picking a target. Non-empty format errors (invalid URL/slug) always show.
 */
export function navVisibleTargetError(
  rawError: string | null,
  target: string,
  showEmptyTargetError: boolean
): string | null {
  if (!rawError) return null;
  if (!target.trim() && !showEmptyTargetError) return null;
  return rawError;
}
