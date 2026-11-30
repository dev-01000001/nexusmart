// Server-only sitemap loader stub for Wave 2 site pages (W2-0b).
// W2-C replaces this stub with real Gateway calls to GET /api/v1/sites/by-host/pages?host=...

export interface SitemapSitePageEntry {
  slug: string;
  is_system: boolean;
  status?: string;
  published_at?: string;
  updated_at?: string;
}

export async function loadSitemapSitePages(host: string): Promise<SitemapSitePageEntry[]> {
  void host;
  return [];
}
