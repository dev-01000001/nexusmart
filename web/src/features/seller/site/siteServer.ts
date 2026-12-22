// Server-only helpers for Seller Site Editor, Draft Preview, and BFF Site routes.
import { cache } from "react";
import { revalidateTag } from "next/cache";
import { headers } from "next/headers";
import { getSiteRootDomain as readConfiguredRootDomain } from "@/lib/server/config";
import { revalidateDomainCaches } from "@/lib/server/domains";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { PLATFORM_TEMPLATES } from "@/features/site/templateCatalog";
import type { PlatformTemplateDTO } from "@/features/site/templateTypes";
import { normalizeSiteTemplateConfig } from "@/features/site/templateValidator";
import type { GwSellerShop } from "@/features/seller/sellerApiTypes";
import { loadSellerShop } from "@/features/seller/sellerServer";
import type { SiteReview } from "@/lib/site/review";
import type { GwSite, GwSiteVersion } from "./siteEditorTypes";
import { summarizeSellerSite, type SellerSiteSummary } from "./siteSummary";

export function getSiteRootDomain(): string {
  return readConfiguredRootDomain();
}

export interface RawGwSite {
  id?: string;
  shop_id?: string;
  shop_name?: string;
  subdomain?: string;
  primary_host?: string;
  host?: string;
  status?: string;
  draft_config?: unknown;
  draft_config_json?: string;
  published_config?: unknown;
  published_config_json?: string;
  config?: unknown;
  config_json?: string;
  published_version_id?: string | null;
  published_version_number?: number;
  published_at?: string | null;
  suspended_reason?: string;
  created_at?: string;
  updated_at?: string;
}

export interface RawGwSiteVersion {
  id?: string;
  site_id?: string;
  version_number?: number;
  config?: unknown;
  config_json?: string;
  published_by?: string;
  note?: string;
  created_at?: string;
}

interface RawPlatformTemplate {
  id?: string;
  slug?: string;
  name?: string;
  category?: string;
  archetype?: string;
  description?: string;
  preview_image_url?: string;
  tags?: string[];
  config?: unknown;
  config_json?: string;
}

export function normalizeGwSite(raw: RawGwSite | null | undefined): GwSite | null {
  if (!raw || !raw.id) return null;
  const rootDomain = getSiteRootDomain();
  const subdomain = (raw.subdomain ?? "").trim().toLowerCase();
  const primaryHost = (
    raw.primary_host ||
    raw.host ||
    (subdomain ? `${subdomain}.${rootDomain}` : "")
  )
    .trim()
    .toLowerCase();

  const draftConfig = normalizeSiteTemplateConfig(
    raw.draft_config ?? raw.draft_config_json ?? raw.config ?? raw.config_json,
    raw.shop_name ?? ""
  );

  return {
    id: raw.id,
    shop_id: raw.shop_id ?? "",
    shop_name: raw.shop_name,
    subdomain,
    primary_host: primaryHost,
    status: raw.status || "DRAFT",
    config: draftConfig,
    draft_config: draftConfig,
    published_config: normalizeSiteTemplateConfig(
      raw.published_config ?? raw.published_config_json,
      raw.shop_name ?? ""
    ),
    published_version_id: raw.published_version_id ?? "",
    published_version_number: raw.published_version_number,
    published_at: raw.published_at ?? undefined,
    suspended_reason: raw.suspended_reason ?? "",
    created_at: raw.created_at,
    updated_at: raw.updated_at,
  };
}

export function normalizeGwSiteVersion(raw: RawGwSiteVersion): GwSiteVersion {
  return {
    id: raw.id ?? "",
    site_id: raw.site_id ?? "",
    version_number: Number(raw.version_number) || 0,
    config: normalizeSiteTemplateConfig(raw.config ?? raw.config_json),
    published_by: raw.published_by ?? "",
    note: raw.note ?? "",
    created_at: raw.created_at,
  };
}

/**
 * Revalidate all Next.js cache tags, layouts, and in-memory host cache entries for a site after
 * publish, rollback, apply-template, or suspend/unsuspend.
 */
export function revalidateSiteCache(
  site:
    (Pick<GwSite, "id" | "shop_id" | "primary_host"> & { subdomain?: string }) | null | undefined
): void {
  if (!site) return;
  const hosts: string[] = [];
  const primaryHost = site.primary_host?.trim().toLowerCase();
  if (primaryHost) hosts.push(primaryHost);
  const subdomain = site.subdomain?.trim().toLowerCase();
  if (subdomain) {
    hosts.push(`${subdomain}.${getSiteRootDomain()}`);
  }
  revalidateDomainCaches({ shopId: site.shop_id, hosts });
  try {
    if (site.id) {
      revalidateTag(`site:${site.id}`);
    }
  } catch {
    // Revalidation is best-effort outside static-cache contexts.
  }
}

/**
 * Best-effort cache invalidation after Seller Site Page publish / unpublish / delete mutations.
 * Looks up the seller's active site hosts so `site-host:<host>`, `/s/[host]` layouts, and
 * `sitemap.xml` reflect changes immediately.
 */
export async function revalidateSellerSitePagesCache(
  shopId: string,
  siteId?: string
): Promise<void> {
  try {
    const res = await gw<{ site?: RawGwSite | null }>("/api/v1/seller/site");
    const site = normalizeGwSite(res.site);
    if (site) {
      revalidateSiteCache(site.shop_id ? site : { ...site, shop_id: shopId });
      return;
    }
  } catch {
    // Fall through to shop/site-level tag invalidation.
  }
  revalidateDomainCaches({ shopId });
  try {
    if (siteId) {
      revalidateTag(`site:${siteId}`);
    }
  } catch {
    // Revalidation is best-effort outside static-cache contexts.
  }
}

export { resolveSiteErrorMessage } from "./siteError";

export async function loadPlatformTemplatesServer(): Promise<{
  templates: PlatformTemplateDTO[];
  source: "gateway" | "fallback";
}> {
  try {
    const res = await gw<{
      templates?: RawPlatformTemplate[];
      items?: RawPlatformTemplate[];
    }>("/api/v1/site-templates", { auth: "none" });
    const rawList = res.templates ?? res.items ?? [];
    const normalized: PlatformTemplateDTO[] = [];
    for (const raw of rawList) {
      const id = (raw.id || raw.slug || "").trim().toLowerCase();
      if (!id) continue;
      const cfg = normalizeSiteTemplateConfig(raw.config ?? raw.config_json, raw.name || "");
      if (!cfg) continue;
      normalized.push({
        id,
        slug: (raw.slug || id).trim().toLowerCase(),
        name: (raw.name || id).trim(),
        category: (raw.category || "Tổng hợp").trim(),
        archetype: cfg.layout.archetype,
        description: (raw.description || "").trim(),
        preview_image_url: (raw.preview_image_url || cfg.theme.banner_url || "").trim(),
        tags: Array.isArray(raw.tags)
          ? raw.tags.filter((t): t is string => typeof t === "string" && Boolean(t.trim()))
          : [],
        config: cfg,
      });
    }
    if (normalized.length > 0) {
      return { templates: normalized, source: "gateway" };
    }
  } catch {
    // Gracefully fall back to the built-in catalog when gateway is restarting or not yet migrated.
  }
  return { templates: [...PLATFORM_TEMPLATES], source: "fallback" };
}

const loadSellerSiteRaw = cache(
  async (): Promise<{
    data: {
      site?: RawGwSite | null;
      shop?: GwSellerShop | null;
      root_domain?: string;
      latest_review?: SiteReview | null;
    } | null;
    error: string | null;
  }> => {
    const rootDomain = getSiteRootDomain();
    try {
      const res = await gw<{
        site?: RawGwSite | null;
        shop?: GwSellerShop | null;
        root_domain?: string;
        latest_review?: SiteReview | null;
      }>("/api/v1/seller/site");
      return { data: res, error: null };
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "not_found") {
        return { data: { site: null, shop: null, root_domain: rootDomain }, error: null };
      }
      return {
        data: null,
        error: err instanceof GatewayError ? SAFE_MESSAGES[err.kind] : SAFE_MESSAGES.unavailable,
      };
    }
  }
);

export async function loadSellerSiteServer(): Promise<{
  site: GwSite | null;
  shop: GwSellerShop | null;
  latestReview: SiteReview | null;
  rootDomain: string;
  error: string | null;
}> {
  const rootDomain = getSiteRootDomain();
  const [siteResult, shopRes] = await Promise.all([loadSellerSiteRaw(), loadSellerShop()]);
  const shopResult = shopRes.data;

  if (siteResult.error) {
    return {
      site: null,
      shop: shopResult,
      latestReview: null,
      rootDomain,
      error: siteResult.error,
    };
  }

  const resolvedRoot = siteResult.data?.root_domain?.trim().toLowerCase() || rootDomain;
  return {
    site: normalizeGwSite(siteResult.data?.site),
    shop: siteResult.data?.shop ?? shopResult,
    latestReview: siteResult.data?.latest_review ?? null,
    rootDomain: resolvedRoot,
    error: null,
  };
}

export async function loadSellerSiteVersionsServer(
  pageSize = 50
): Promise<{ versions: GwSiteVersion[]; total: number; error: string | null }> {
  try {
    const res = await gw<{
      versions?: RawGwSiteVersion[];
      items?: RawGwSiteVersion[];
      total?: number;
    }>("/api/v1/seller/site/versions", {
      query: { page: 1, page_size: pageSize },
    });
    const list = (res.versions ?? res.items ?? []).map(normalizeGwSiteVersion);
    return { versions: list, total: res.total ?? list.length, error: null };
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "not_found") {
      return { versions: [], total: 0, error: null };
    }
    return {
      versions: [],
      total: 0,
      error: err instanceof GatewayError ? SAFE_MESSAGES[err.kind] : SAFE_MESSAGES.unavailable,
    };
  }
}

/**
 * Site status for Seller Center chrome (shell + overview). Never throws: a gateway failure is
 * reported as "none" so the shell still renders; the site editor shows the real error.
 */
export async function loadSellerSiteSummaryServer(): Promise<SellerSiteSummary> {
  const siteRes = await loadSellerSiteRaw();
  const site = siteRes.error ? null : normalizeGwSite(siteRes.data?.site);
  const h = await headers();
  const rawHost = resolveRequestHost(h, "");
  const proto = resolveRequestProto(h, `http://${rawHost || "localhost"}`);
  return summarizeSellerSite(site, rawHost, proto);
}
