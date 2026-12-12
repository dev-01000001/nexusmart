// Runtime-agnostic (Edge middleware + Node route handlers) lookup of a PUBLISHED site by host.
// Uses only `fetch`, so middleware and the BFF share one definition of "this host is a live site".
import { GATEWAY_URL, getSiteHostCacheTtls } from "./config.ts";
import { generateTraceparent, type TraceContext } from "./trace.ts";
import {
  createSiteHostCache,
  type SiteHostCache,
  type SiteHostLookupResult,
} from "../site/cache.ts";

const SITE_LOOKUP_TIMEOUT_MS = 4000;
const MIN_SITE_HOST_CACHE_TTL_MS = 250;
export const MAX_SITE_HOST_CACHE_TTL_MS = 5000;

interface RawByHostResponse {
  site?: { id?: string; shop_id?: string; status?: string; primary_host?: string };
  shop?: { status?: string };
}

/** Pure check of a `/sites/by-host` body: only a PUBLISHED site of an ACTIVE shop counts. */
export function parsePublishedSiteHost(
  data: RawByHostResponse | null | undefined,
  hostname: string
): SiteHostLookupResult {
  const site = data?.site;
  const shopStatus = data?.shop?.status ? String(data.shop.status).toUpperCase() : "ACTIVE";
  if (
    !site?.id ||
    !site?.shop_id ||
    String(site.status ?? "").toUpperCase() !== "PUBLISHED" ||
    shopStatus !== "ACTIVE"
  ) {
    return { status: "not_found" };
  }
  return {
    status: "found",
    siteId: site.id,
    shopId: site.shop_id,
    primaryHost: (site.primary_host || hostname).toLowerCase(),
  };
}

/** Uncached gateway lookup. Never throws: upstream failures resolve to `{ status: "error" }`. */
export async function lookupPublishedSiteHost(
  hostname: string,
  trace?: Pick<TraceContext, "traceparent" | "tracestate">,
  clientIp?: string | null
): Promise<SiteHostLookupResult> {
  const traceparent = trace?.traceparent || generateTraceparent();
  try {
    const res = await fetch(
      `${GATEWAY_URL}/api/v1/sites/by-host?host=${encodeURIComponent(hostname)}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          traceparent,
          ...(trace?.tracestate ? { tracestate: trace.tracestate } : {}),
          ...(clientIp ? { "X-Forwarded-For": clientIp } : {}),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(SITE_LOOKUP_TIMEOUT_MS),
      }
    );
    if (res.status === 404) return { status: "not_found" };
    if (!res.ok) return { status: "error" };
    return parsePublishedSiteHost((await res.json()) as RawByHostResponse, hostname);
  } catch {
    return { status: "error" };
  }
}

export function createPublishedSiteHostCache(
  opts: { positiveTtlMs?: number; negativeTtlMs?: number; now?: () => number } = {}
): SiteHostCache {
  const defaults = getSiteHostCacheTtls();
  const rawPositive =
    typeof opts.positiveTtlMs === "number" && Number.isFinite(opts.positiveTtlMs)
      ? opts.positiveTtlMs
      : defaults.positiveTtlMs;
  const rawNegative =
    typeof opts.negativeTtlMs === "number" && Number.isFinite(opts.negativeTtlMs)
      ? opts.negativeTtlMs
      : defaults.negativeTtlMs;
  const positiveTtlMs = Math.min(
    MAX_SITE_HOST_CACHE_TTL_MS,
    Math.max(MIN_SITE_HOST_CACHE_TTL_MS, rawPositive)
  );
  const negativeTtlMs = Math.min(
    MAX_SITE_HOST_CACHE_TTL_MS,
    Math.max(MIN_SITE_HOST_CACHE_TTL_MS, rawNegative)
  );
  return createSiteHostCache({
    positiveTtlMs,
    negativeTtlMs,
    maxEntries: 2000,
    maxNegativeEntries: 1000,
    now: opts.now,
  });
}

declare global {
  var __NM_PUBLISHED_SITE_HOST_CACHE__: SiteHostCache | undefined;
}

/**
 * Short-TTL (<= 5s) process-wide host cache anchored on `globalThis` so Node.js middleware and
 * App Router route handlers share one instance and evictions take effect immediately.
 */
export const publishedSiteHostCache: SiteHostCache =
  globalThis.__NM_PUBLISHED_SITE_HOST_CACHE__ ??
  (globalThis.__NM_PUBLISHED_SITE_HOST_CACHE__ = createPublishedSiteHostCache());
