// Server-only site page loaders for Seller Center and public multi-tenant storefronts.
// Import only from Server Components and Route Handlers.
import { cache } from "react";
import type {
  GatewayListPublicSitePagesResponse,
  GatewayListSellerSitePagesResponse,
  GatewayPublicSitePageSummary,
  GatewaySitePage,
  GatewaySitePageBlock,
  GatewaySitePageResponse,
} from "@/lib/gateway-types";
import { normalizeHostHeader } from "@/lib/site/host";
import { GatewayError, SAFE_MESSAGES, logServer } from "./errors";
import { gw } from "./gateway";

const SITE_PAGES_REVALIDATE_SECONDS = 30;
const PAGE_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const PAGE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeBlocks(raw: unknown): GatewaySitePageBlock[] {
  if (Array.isArray(raw)) return raw as GatewaySitePageBlock[];
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as GatewaySitePageBlock[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function normalizeGatewaySitePage(
  raw: GatewaySitePage | null | undefined
): GatewaySitePage | null {
  if (!raw || !raw.id) return null;
  return {
    ...raw,
    slug: (raw.slug ?? "").trim().toLowerCase(),
    title: raw.title ?? "",
    meta_title: raw.meta_title ?? "",
    meta_description: raw.meta_description ?? "",
    og_image_url: raw.og_image_url ?? "",
    blocks: normalizeBlocks(raw.blocks),
  };
}

export async function loadSellerSitePagesWithErrorServer(pageSize = 50): Promise<{
  pages: GatewaySitePage[];
  total: number;
  error: string | null;
}> {
  try {
    const res = await gw<GatewayListSellerSitePagesResponse>("/api/v1/seller/site/pages", {
      query: { page: 1, page_size: Math.max(1, Math.min(100, Math.trunc(pageSize))) },
    });
    const pages = (res.pages ?? [])
      .map(normalizeGatewaySitePage)
      .filter((p): p is GatewaySitePage => p !== null);
    return {
      pages,
      total: typeof res.total === "number" ? res.total : pages.length,
      error: null,
    };
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "not_found") {
      return { pages: [], total: 0, error: null };
    }
    return {
      pages: [],
      total: 0,
      error:
        err instanceof GatewayError
          ? err.safeMessage || SAFE_MESSAGES[err.kind]
          : SAFE_MESSAGES.unavailable,
    };
  }
}

export async function loadSellerSitePagesServer(): Promise<GatewaySitePage[]> {
  const res = await loadSellerSitePagesWithErrorServer(50);
  return res.pages;
}

export async function loadSellerSitePageByIdServer(id: string): Promise<{
  page: GatewaySitePage | null;
  error: string | null;
}> {
  const cleanId = id.trim();
  if (!PAGE_ID_RE.test(cleanId)) {
    return { page: null, error: null };
  }
  try {
    const res = await gw<GatewaySitePageResponse>(
      `/api/v1/seller/site/pages/${encodeURIComponent(cleanId)}`
    );
    return { page: normalizeGatewaySitePage(res.page), error: null };
  } catch (err) {
    if (err instanceof GatewayError && (err.kind === "not_found" || err.kind === "forbidden")) {
      return { page: null, error: null };
    }
    return {
      page: null,
      error:
        err instanceof GatewayError
          ? err.safeMessage || SAFE_MESSAGES[err.kind]
          : SAFE_MESSAGES.unavailable,
    };
  }
}

export async function loadPublicSitePagesByHostServer(
  host: string
): Promise<GatewayPublicSitePageSummary[]> {
  const { hostname } = normalizeHostHeader(host);
  if (!hostname) return [];
  try {
    const res = await gw<GatewayListPublicSitePagesResponse>("/api/v1/sites/by-host/pages", {
      auth: "none",
      query: { host: hostname },
      revalidate: SITE_PAGES_REVALIDATE_SECONDS,
      tags: [`site-host:${hostname}`],
    });
    return (res.pages ?? []).filter((p): p is GatewayPublicSitePageSummary => Boolean(p && p.slug));
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "not_found") {
      return [];
    }
    logServer("warn", "site_pages_by_host_fetch_failed", {
      host: hostname,
      kind: err instanceof GatewayError ? err.kind : "unknown",
      trace_id: err instanceof GatewayError ? err.traceId : "",
    });
    return [];
  }
}

export const loadPublicSitePageByHostServer = cache(
  async (host: string, slug: string): Promise<GatewaySitePage | null> => {
    const { hostname } = normalizeHostHeader(host);
    const cleanSlug = slug.trim().toLowerCase();
    if (!hostname || !cleanSlug || cleanSlug.length > 80 || !PAGE_SLUG_RE.test(cleanSlug)) {
      return null;
    }
    try {
      const res = await gw<GatewaySitePageResponse>(
        `/api/v1/sites/by-host/pages/${encodeURIComponent(cleanSlug)}`,
        {
          auth: "none",
          query: { host: hostname },
          revalidate: SITE_PAGES_REVALIDATE_SECONDS,
          tags: [`site-host:${hostname}`],
        }
      );
      const page = normalizeGatewaySitePage(res.page);
      if (!page || String(page.status ?? "").toUpperCase() !== "PUBLISHED") {
        return null;
      }
      return page;
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "not_found") {
        return null;
      }
      logServer("warn", "site_page_by_host_fetch_failed", {
        host: hostname,
        slug: cleanSlug,
        kind: err instanceof GatewayError ? err.kind : "unknown",
        trace_id: err instanceof GatewayError ? err.traceId : "",
      });
      return null;
    }
  }
);
