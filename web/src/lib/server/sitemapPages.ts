// Server-only sitemap loader for published storefront content pages.
import { loadPublicSitePagesByHostServer } from "./sitePages";

export interface SitemapSitePageEntry {
  slug: string;
  is_system: boolean;
  status?: string;
  published_at?: string;
  updated_at?: string;
}

export async function loadSitemapSitePages(host: string): Promise<SitemapSitePageEntry[]> {
  const pages = await loadPublicSitePagesByHostServer(host);
  return pages.map((page) => ({
    slug: page.slug,
    is_system: Boolean(page.is_system),
    status: "PUBLISHED",
    published_at: page.published_at,
    updated_at: page.updated_at,
  }));
}
