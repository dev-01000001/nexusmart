// Server-only sitemap loader stub for Wave 2 collections (W2-0b).
// W2-B replaces this stub with real Gateway calls to GET /api/v1/collections?shop_id=...

export interface SitemapCollectionEntry {
  slug: string;
  updated_at?: string;
}

export async function loadSitemapCollections(shopId: string): Promise<SitemapCollectionEntry[]> {
  void shopId;
  return [];
}
