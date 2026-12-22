// Server-only loaders for the storefront review queue, one request, and the publish rules.
import { cache } from "react";
import { roleHasCapability } from "@/lib/admin-rbac";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import type {
  SitePublishRule,
  SiteReview,
  SiteReviewDecision,
  SiteReviewStatus,
} from "@/lib/site/review";
import { normalizeGwSite, type RawGwSite } from "@/features/seller/site/siteServer";
import type { GwSite } from "@/features/seller/site/siteEditorTypes";

export const SITE_REVIEWS_PAGE_SIZE = 20;

export type Loaded<T> = { data: T; error: null } | { data: null; error: string };

async function load<T>(request: Promise<T>): Promise<Loaded<T>> {
  try {
    return { data: await request, error: null };
  } catch (err) {
    return {
      data: null,
      error: err instanceof GatewayError ? SAFE_MESSAGES[err.kind] : SAFE_MESSAGES.unavailable,
    };
  }
}

export interface SiteReviewsPage {
  reviews: SiteReview[];
  total: number;
}

export function loadSiteReviews(
  status: SiteReviewStatus | "ALL",
  page: number,
  pageSize = SITE_REVIEWS_PAGE_SIZE
): Promise<Loaded<SiteReviewsPage>> {
  return load(
    gw<SiteReviewsPage>("/api/v1/admin/site-publish-reviews", {
      query: { status, page, page_size: pageSize },
    })
  );
}

/** Waiting requests, for the menu badge and the tab. Shared by layout and page in one render. */
export const loadPendingSiteReviewCount = cache(async (role: string): Promise<number> => {
  if (!roleHasCapability(role, "sites.read")) return 0;
  const res = await loadSiteReviews("PENDING", 1, 1);
  return res.data?.total ?? 0;
});

export interface SiteReviewDetail {
  review: SiteReview;
  snapshot: unknown;
  live: unknown;
  decisions: SiteReviewDecision[];
}

/** Returns null when the request does not exist. */
export async function loadSiteReviewDetail(id: string): Promise<Loaded<SiteReviewDetail> | null> {
  try {
    const data = await gw<SiteReviewDetail>(
      `/api/v1/admin/site-publish-reviews/${encodeURIComponent(id)}`
    );
    return { data, error: null };
  } catch (err) {
    if (err instanceof GatewayError && err.status === 404) return null;
    return load<SiteReviewDetail>(Promise.reject(err));
  }
}

export async function loadAdminSiteByShop(shopId: string): Promise<GwSite | null> {
  const data = await gw<{ site?: RawGwSite | null }>(
    `/api/v1/admin/sites/${encodeURIComponent(shopId)}`
  );
  return normalizeGwSite(data.site);
}

export interface SitePublishRules {
  rules: SitePublishRule[];
  reviewer_count: number;
}

export function loadSitePublishRules(): Promise<Loaded<SitePublishRules>> {
  return load(gw<SitePublishRules>("/api/v1/admin/site-publish-rules"));
}
