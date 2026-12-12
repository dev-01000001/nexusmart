// Pure SEO helpers for multi-tenant subdomain sites (noindex thin-content rule,
// site-own canonical URL on site PDPs/pages, homepage & page SEO overrides, OpenGraph + Twitter).
import type { Metadata } from "next";
import { sanitizeSafeUrl } from "./theme.ts";
import type { SiteConfig, SiteSection } from "./types.ts";

function sectionHasSubstantiveContent(section: SiteSection): boolean {
  if (!section.visible) return false;
  switch (section.type) {
    case "hero":
      return section.props.title.trim().length > 0;
    case "featured_products":
      return section.props.title.trim().length > 0;
    case "collection":
      return section.props.title.trim().length > 0;
    case "text":
      return section.props.title.trim().length > 0 || section.props.body.trim().length > 0;
    case "banner":
      return section.props.title.trim().length > 0;
    case "voucher_strip":
      return section.props.title.trim().length > 0;
    case "policies":
      return (
        section.props.items.some(
          (item) => item.heading.trim().length > 0 || item.detail.trim().length > 0
        ) || section.props.title.trim().length > 0
      );
  }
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

function sanitizeOgImageUrl(raw: string | undefined | null, cleanOrigin: string): string {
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
export function hasSubstantiveSiteContent(config: SiteConfig | null | undefined): boolean {
  if (!config || !Array.isArray(config.sections)) return false;
  return config.sections.some(sectionHasSubstantiveContent);
}

export function buildSiteRobotsMeta(config: SiteConfig | null | undefined): {
  index: boolean;
  follow: boolean;
} {
  return hasSubstantiveSiteContent(config)
    ? { index: true, follow: true }
    : { index: false, follow: true };
}

export function buildSiteMetadata(opts: {
  config: SiteConfig;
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

  const description =
    opts.description?.trim() ||
    siteSeo?.meta_description?.trim() ||
    opts.config.theme.tagline?.trim() ||
    `${brandName} — Cửa hàng chính hãng vận hành trên NexusMart.`;

  const robots = buildSiteRobotsMeta(opts.config);
  const cleanOrigin = opts.siteOrigin?.trim().replace(/\/+$/, "") || "";
  const ogUrl =
    cleanOrigin && opts.pathname ? `${cleanOrigin}${opts.pathname}` : cleanOrigin || undefined;
  const canonicalUrl = opts.canonicalUrl?.trim() || ogUrl;

  const resolvedOgImage = sanitizeOgImageUrl(
    opts.ogImageUrl?.trim() || siteSeo?.og_image_url?.trim() || "",
    cleanOrigin
  );

  const metadata: Metadata = {
    title: fullTitle,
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
 * Prefers page-level SEO fields (`meta_title`, `meta_description`, `og_image_url`) and falls back
 * to the page title and site-level SEO/brand metadata.
 */
export function buildSitePageMetadata(opts: {
  config: SiteConfig;
  page: {
    title: string;
    meta_title?: string;
    meta_description?: string;
    og_image_url?: string;
  };
  siteOrigin?: string;
  pathname: string;
}): Metadata {
  return buildSiteMetadata({
    config: opts.config,
    pageTitle: opts.page.title.trim() || undefined,
    metaTitle: opts.page.meta_title?.trim() || undefined,
    description: opts.page.meta_description?.trim() || undefined,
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
  config: SiteConfig;
  productName: string;
  productSlug: string;
  productDescription?: string;
  siteOrigin: string;
}): Metadata {
  const pathname = `/products/${encodeURIComponent(opts.productSlug)}`;
  const cleanOrigin = opts.siteOrigin.trim().replace(/\/+$/, "");
  const canonicalUrl = cleanOrigin ? `${cleanOrigin}${pathname}` : pathname;

  return buildSiteMetadata({
    config: opts.config,
    pageTitle: opts.productName,
    description: opts.productDescription,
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
