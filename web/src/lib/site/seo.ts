// Pure SEO helpers for multi-tenant subdomain sites (which pages search engines may list,
// site-own canonical URL on site PDPs/pages, homepage & page SEO overrides, OpenGraph + Twitter).
import type { Metadata } from "next";
import { clipAtWord } from "../text.ts";
import { sanitizeSafeUrl } from "./theme.ts";
import type { PolicyItem, SiteSeoConfig } from "./types.ts";

/** The parts of a site config that SEO reads; the full `SiteTemplateConfig` fits. */
export interface SeoSiteConfig {
  theme: { brand_name: string; tagline?: string };
  sections: ReadonlyArray<{ visible: boolean; props: object; blocks?: readonly unknown[] }>;
  seo?: SiteSeoConfig;
}

/** Search engines show about this much of a description. */
export const SEO_DESCRIPTION_LENGTH = 160;

/** Forms, private pages and result lists: useful to a visitor, not as a search result. */
const UNLISTED_PATHS = [
  "/search",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/cart",
  "/checkout",
  "/account",
  "/orders",
  "/track-order",
];

function isUnlistedPath(pathname: string): boolean {
  return UNLISTED_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

function sectionHasSubstantiveContent(section: SeoSiteConfig["sections"][number]): boolean {
  const props = section.props as { title?: string; body?: string; items?: PolicyItem[] };
  const texts = [props.title, props.body].concat(
    (props.items ?? []).flatMap((item) => [item.heading, item.detail])
  );
  return section.visible && (texts.some((text) => text?.trim()) || Boolean(section.blocks?.length));
}

function isSvgImageUrl(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (lower.includes("image/svg") || lower.includes("svg+xml")) return true;
  let decoded = lower;
  try {
    decoded = decodeURIComponent(lower);
  } catch {
    // Keep raw lower when malformed percent-encoding
  }
  if (decoded.includes("image/svg") || decoded.includes("svg+xml")) return true;
  const pathOnly = (decoded.split("#")[0] ?? decoded).split("?")[0] ?? decoded;
  return pathOnly.endsWith(".svg") || pathOnly.endsWith(".svgz");
}

/** Absolute https URL of an image that link previews can show, or "". */
export function absoluteShareImageUrl(raw: string | undefined | null, cleanOrigin: string): string {
  const safe = sanitizeSafeUrl(raw);
  if (!safe || isSvgImageUrl(safe)) return "";
  if (safe.startsWith("/")) {
    return cleanOrigin ? `${cleanOrigin}${safe}` : safe;
  }
  try {
    const parsed = new URL(safe);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Thin/empty content rule:
 * A site with zero visible content sections must emit `noindex` so search engines do not
 * index empty/boilerplate storefronts.
 */
export function hasSubstantiveSiteContent(config: SeoSiteConfig | null | undefined): boolean {
  return config?.sections.some(sectionHasSubstantiveContent) ?? false;
}

export function buildSiteRobotsMeta(config: SeoSiteConfig | null | undefined): {
  index: boolean;
  follow: boolean;
} {
  return hasSubstantiveSiteContent(config)
    ? { index: true, follow: true }
    : { index: false, follow: true };
}

const TEXT_KEYS = [
  "title",
  "subtitle",
  "heading",
  "text",
  "body",
  "detail",
  "question",
  "answer",
  "items",
  "props",
  "blocks",
];

/** The words of home sections or page blocks, in reading order. */
export function collectText(node: unknown): string {
  if (typeof node === "string") return node.trim();
  if (!node || typeof node !== "object") return "";
  const parts = Array.isArray(node)
    ? node
    : TEXT_KEYS.map((key) => (node as Record<string, unknown>)[key]);
  return parts.map(collectText).filter(Boolean).join("\n");
}

/** Image for link previews when a page has none of its own: the seller's pick, then the first picture on the home page. */
export function siteShareImage(config: SeoSiteConfig): string {
  const sectionImages = config.sections
    .filter((section) => section.visible)
    .map((section) => (section.props as { image_url?: string }).image_url);
  return [config.seo?.og_image_url, ...sectionImages].find((url) => url?.trim())?.trim() ?? "";
}

/** The title as search results show it: the root layout adds "· NexusMart" to titles the seller did not write. */
export function shownTitle({ title }: Metadata): string {
  return typeof title === "string"
    ? `${title} · NexusMart`
    : (title as { absolute: string }).absolute;
}

export function buildSiteMetadata(opts: {
  config: SeoSiteConfig;
  pageTitle?: string;
  metaTitle?: string;
  description?: string;
  ogImageUrl?: string;
  canonicalUrl?: string;
  siteOrigin?: string;
  pathname?: string;
}): Metadata {
  const brandName = opts.config.theme.brand_name.trim() || "Cửa hàng trên NexusMart";
  const siteSeo = opts.config.seo;
  const explicitMetaTitle = opts.metaTitle?.trim() || "";
  const homeSeoTitle = !opts.pageTitle ? siteSeo?.meta_title?.trim() || "" : "";
  const fullTitle =
    explicitMetaTitle ||
    (opts.pageTitle ? `${opts.pageTitle} · ${brandName}` : homeSeoTitle || brandName);

  const description = clipAtWord(
    opts.description?.trim() ||
      siteSeo?.meta_description?.trim() ||
      opts.config.theme.tagline?.trim() ||
      `${brandName} — Cửa hàng chính hãng vận hành trên NexusMart.`,
    SEO_DESCRIPTION_LENGTH
  );

  const robots = isUnlistedPath(opts.pathname ?? "")
    ? { index: false, follow: true }
    : buildSiteRobotsMeta(opts.config);
  const cleanOrigin = opts.siteOrigin?.trim().replace(/\/+$/, "") || "";
  const ogUrl =
    cleanOrigin && opts.pathname ? `${cleanOrigin}${opts.pathname}` : cleanOrigin || undefined;
  const canonicalUrl = opts.canonicalUrl?.trim() || ogUrl;

  const resolvedOgImage = absoluteShareImageUrl(
    opts.ogImageUrl?.trim() || siteShareImage(opts.config),
    cleanOrigin
  );

  const metadata: Metadata = {
    // A title the seller wrote is shown as written; others get the "· NexusMart" of the root layout.
    title: explicitMetaTitle || homeSeoTitle ? { absolute: fullTitle } : fullTitle,
    description,
    robots,
    openGraph: {
      title: fullTitle,
      description,
      siteName: brandName,
      type: "website",
      ...(ogUrl ? { url: ogUrl } : {}),
      ...(resolvedOgImage ? { images: [{ url: resolvedOgImage }] } : {}),
    },
    twitter: {
      card: resolvedOgImage ? "summary_large_image" : "summary",
      title: fullTitle,
      description,
      ...(resolvedOgImage ? { images: [resolvedOgImage] } : {}),
    },
  };

  if (canonicalUrl) {
    metadata.alternates = { canonical: canonicalUrl };
  }

  return metadata;
}

/**
 * Metadata for published storefront content pages (`/pages/[slug]`, `/about`, `/policies`).
 * Prefers page-level SEO fields (`meta_title`, `meta_description`, `og_image_url`), then the page's
 * own title and text, then site-level SEO/brand metadata.
 */
export function buildSitePageMetadata(opts: {
  config: SeoSiteConfig;
  page: {
    title: string;
    meta_title?: string;
    meta_description?: string;
    og_image_url?: string;
    blocks?: readonly unknown[];
  };
  siteOrigin?: string;
  pathname: string;
}): Metadata {
  return buildSiteMetadata({
    config: opts.config,
    pageTitle: opts.page.title.trim() || undefined,
    metaTitle: opts.page.meta_title?.trim() || undefined,
    description: opts.page.meta_description?.trim() || collectText(opts.page.blocks) || undefined,
    ogImageUrl: opts.page.og_image_url?.trim() || undefined,
    siteOrigin: opts.siteOrigin,
    pathname: opts.pathname,
  });
}

/**
 * Site PDP metadata: `alternates.canonical` is ALWAYS the product's own URL on this site
 * (`<siteOrigin>/products/<slug>`), since there is no marketplace PDP.
 */
export function buildSiteProductMetadata(opts: {
  config: SeoSiteConfig;
  productName: string;
  productSlug: string;
  productDescription?: string;
  productImage?: string;
  siteOrigin: string;
}): Metadata {
  const pathname = `/products/${encodeURIComponent(opts.productSlug)}`;
  const cleanOrigin = opts.siteOrigin.trim().replace(/\/+$/, "");
  const canonicalUrl = cleanOrigin ? `${cleanOrigin}${pathname}` : pathname;

  return buildSiteMetadata({
    config: opts.config,
    pageTitle: opts.productName,
    description: opts.productDescription,
    ogImageUrl: opts.productImage,
    canonicalUrl,
    siteOrigin: cleanOrigin || undefined,
    pathname,
  });
}

/**
 * Shared 404 metadata for storefront pages and segment `not-found.tsx` boundaries so SSR `<head>`
 * and hydrated Flight payloads emit the exact same `<title>` (`<Trang> · <Tên cửa hàng> · NexusMart`,
 * falling back to `<Trang> · NexusMart` when the site context is unavailable).
 */
export function buildSiteNotFoundMetadata(opts: {
  heading: string;
  brandName?: string | null;
}): Metadata {
  const heading = opts.heading.trim() || "Không tìm thấy trang";
  const brandName = opts.brandName?.trim() || "";
  const title = brandName ? `${heading} · ${brandName} · NexusMart` : `${heading} · NexusMart`;
  return {
    title: {
      absolute: title,
    },
    robots: { index: false, follow: false },
  };
}
