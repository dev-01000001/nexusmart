// Pure helpers for SiteNavigationEditor header navigation defaults and target error visibility.
// No React/Next.js imports so this module runs in client components and `node --test`.

import type { SiteNavigationLink } from "../../../lib/site/types.ts";
import type { SiteHeaderStyle } from "../../site/templateTypes.ts";
import { resolveNavigationLinkHref } from "../../site/templateValidator.ts";
import {
  MAX_NAV_HEADER_LINKS,
  MAX_NAV_LABEL_RUNES,
  createDefaultHeaderNavigation,
  createDefaultNavigationLink,
} from "./siteEditorUtils.ts";

export const DEFAULT_HEADER_NAV_NOTE =
  "Website đang dùng menu mặc định. Sửa, thêm hay xóa mục nào thì menu này thành menu riêng của cửa hàng.";

export const ANCHOR_MINIMAL_HEADER_NAV_NOTE =
  "Kiểu đầu trang Điều hướng neo một trang tự tạo liên kết tới các khối trên trang chủ (khi có từ 2 khối hỗ trợ trở lên) lúc xem trên máy tính, còn trên điện thoại hiện 4 mục dưới đây. Sửa, thêm hay xóa mục nào thì cả hai nơi sẽ dùng menu riêng này.";

/**
 * Returns the helper notice shown above the default header links when `navigation.header` is empty.
 * For `anchor-minimal`, reflects `SiteShell.tsx:368-422` (desktop renders section anchors when at
 * least 2 eligible homepage sections exist, while mobile drawer still shows the 4 default items).
 */
export function navDefaultHeaderNote(headerStyle?: SiteHeaderStyle): string {
  if (headerStyle === "anchor-minimal") {
    return ANCHOR_MINIMAL_HEADER_NAV_NOTE;
  }
  return DEFAULT_HEADER_NAV_NOTE;
}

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

function resolveNormalizedLinkHref(
  item: Pick<SiteNavigationLink, "kind" | "target">
): string | null {
  const direct = resolveNavigationLinkHref(item);
  if (direct) return direct.href;
  if (item.kind === "page") {
    const lowered = item.target.trim().toLowerCase();
    if (!lowered) return null;
    return resolveNavigationLinkHref({ kind: "page", target: lowered })?.href ?? null;
  }
  return null;
}

function resolvePageSlugHref(slug: string): string | null {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return null;
  return resolveNavigationLinkHref({ kind: "page", target: cleanSlug })?.href ?? null;
}

/**
 * Returns true when the header already contains a link resolving to the same storefront href
 * as page `slug` (for example builtin `/about` matching system page `about`, or builtin
 * `/policies` matching `policies`).
 */
export function navHasHeaderPageTarget(
  header: readonly SiteNavigationLink[] | undefined,
  slug: string
): boolean {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return false;
  const targetHref = resolvePageSlugHref(cleanSlug);
  return navEditableHeader(header).some((item) => {
    if (targetHref) {
      const itemHref = resolveNormalizedLinkHref(item);
      if (itemHref !== null) {
        return itemHref === targetHref;
      }
    }
    return item.kind === "page" && item.target.trim().toLowerCase() === cleanSlug;
  });
}

/**
 * Filters `sitePages` to those with a non-empty slug whose resolved storefront href is not
 * yet present in the header (checking both `kind: "page"` and equivalent `kind: "builtin"` links).
 */
export function navAvailablePagesForHeader<T extends { slug?: string | null }>(
  sitePages: readonly T[],
  header: readonly SiteNavigationLink[] | undefined
): T[] {
  const editable = navEditableHeader(header);
  const existingHrefs = new Set<string>();
  const existingPageSlugs = new Set<string>();
  for (const item of editable) {
    const href = resolveNormalizedLinkHref(item);
    if (href !== null) {
      existingHrefs.add(href);
    }
    if (item.kind === "page") {
      const slug = item.target.trim().toLowerCase();
      if (slug) existingPageSlugs.add(slug);
    }
  }
  return sitePages.filter((page) => {
    const rawSlug = page.slug?.trim();
    if (!rawSlug) return false;
    const cleanSlug = rawSlug.toLowerCase();
    const pageHref = resolvePageSlugHref(cleanSlug);
    if (pageHref !== null) {
      return !existingHrefs.has(pageHref);
    }
    return !existingPageSlugs.has(cleanSlug);
  });
}

/**
 * Builds a `kind: "page"` header navigation link using `createDefaultNavigationLink` for ID
 * generation and truncating `title` to `MAX_NAV_LABEL_RUNES` Unicode runes.
 */
export function navCreatePageHeaderLink(
  header: readonly SiteNavigationLink[] | undefined,
  page: { slug: string; title: string }
): SiteNavigationLink {
  const base = navEditableHeader(header);
  const ids = new Set(base.map((item) => item.id));
  const draft = createDefaultNavigationLink(ids, "page");
  const slug = page.slug.trim();
  const rawTitle = page.title.trim() || slug || draft.label;
  const label = Array.from(rawTitle).slice(0, MAX_NAV_LABEL_RUNES).join("").trim() || draft.label;
  return {
    ...draft,
    label,
    target: slug,
  };
}

export type NavAddPagePlan =
  | { status: "not_found" }
  | { status: "duplicate"; pageTitle: string }
  | { status: "full"; maxLinks: number }
  | {
      status: "added";
      nextHeader: SiteNavigationLink[];
      link: SiteNavigationLink;
      pageTitle: string;
    };

/**
 * Resolves the outcome of adding a content page by `slug` to the header navigation:
 * preserves the 4 default items when `header` is empty, blocks duplicates and overflow.
 */
export function navPlanAddPageToHeader(
  header: readonly SiteNavigationLink[] | undefined,
  sitePages: ReadonlyArray<{ slug?: string | null; title?: string | null }>,
  slug: string
): NavAddPagePlan {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return { status: "not_found" };

  const validPages = sitePages.filter((p) => Boolean(p.slug?.trim()));
  const matched = validPages.find((p) => p.slug!.trim().toLowerCase() === cleanSlug);
  if (!matched) return { status: "not_found" };

  const matchedSlug = matched.slug!.trim();
  const pageTitle = matched.title?.trim() || matchedSlug;
  const base = navEditableHeader(header);

  if (navHasHeaderPageTarget(base, matchedSlug)) {
    return { status: "duplicate", pageTitle };
  }
  if (base.length >= MAX_NAV_HEADER_LINKS) {
    return { status: "full", maxLinks: MAX_NAV_HEADER_LINKS };
  }

  const link = navCreatePageHeaderLink(base, { slug: matchedSlug, title: pageTitle });
  const nextHeader = navAddHeaderLink(base, link);
  return { status: "added", nextHeader, link, pageTitle };
}

/**
 * Hides the empty-label error until the seller has blurred the label input.
 * Non-empty errors (over-length or unsafe text) always show immediately.
 */
export function navVisibleLabelError(
  rawError: string | null,
  label: string,
  labelTouched: boolean
): string | null {
  if (!rawError) return null;
  if (!label.trim() && !labelTouched) return null;
  return rawError;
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
