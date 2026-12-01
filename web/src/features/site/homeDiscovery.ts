import type { Product } from "../../data/products.ts";
import type { SiteFlashSaleItem, SiteFlashSaleSlot } from "../../lib/catalog-map.ts";

export interface HomeLiveFlashCardItem {
  item: SiteFlashSaleItem;
  product: Product;
}

export interface HomeLiveFlashSaleSectionData {
  slot: SiteFlashSaleSlot;
  items: HomeLiveFlashCardItem[];
}

function getProductTotalStock(product: Product): number {
  return (product.skus ?? []).reduce((sum, sku) => sum + Math.max(0, Number(sku.stock) || 0), 0);
}

/**
 * Picks the currently live Flash Sale of this shop for the site homepage.
 * Returns `null` when the shop has no active live flash sale or 0 available flash items,
 * so the homepage never renders an empty Flash Sale frame.
 */
export function selectHomeLiveFlashSale(
  slots: readonly SiteFlashSaleSlot[] | null | undefined,
  products: readonly Product[],
  nowMs = Date.now(),
  limit = 4
): HomeLiveFlashSaleSectionData | null {
  if (!slots || slots.length === 0 || products.length === 0) return null;
  const productById = new Map<string, Product>();
  for (const p of products) {
    productById.set(p.id, p);
    if (p.backendId) productById.set(p.backendId, p);
  }

  for (const slot of slots) {
    if (slot.status !== "live") continue;
    if (slot.endsAt) {
      const endMs = Date.parse(slot.endsAt);
      if (Number.isFinite(endMs) && endMs <= nowMs) continue;
    }
    const items: HomeLiveFlashCardItem[] = [];
    const seenProducts = new Set<string>();
    for (const item of slot.items ?? []) {
      if (item.remainingQuota <= 0 || item.flashPrice <= 0) continue;
      const product = productById.get(item.productId);
      if (!product || seenProducts.has(product.id)) continue;
      seenProducts.add(product.id);
      items.push({ item, product });
      if (items.length >= Math.max(1, limit)) break;
    }
    if (items.length > 0) {
      return { slot, items };
    }
  }

  return null;
}

/**
 * Selects real products of this shop for the homepage "Gợi ý hôm nay" block without adding
 * any new backend route: in-stock items first, then top-rated / bestselling / newest.
 * Returns `[]` when the shop has no products so no empty frame is rendered.
 */
export function selectHomeTodayRecommendations(
  products: readonly Product[],
  opts: { excludeProductIds?: ReadonlySet<string>; limit?: number } = {}
): Product[] {
  if (products.length === 0) return [];
  const cap = Math.max(1, Math.min(12, opts.limit ?? 8));
  const exclude = opts.excludeProductIds;

  const scoreProduct = (p: Product): number => {
    const inStock = getProductTotalStock(p) > 0 ? 1 : 0;
    const rating =
      typeof p.ratingAvgX100 === "number" && p.ratingAvgX100 > 0
        ? Math.min(500, p.ratingAvgX100)
        : 0;
    const badgeBoost = p.badges?.includes("ban-chay") ? 20 : p.isNew ? 10 : 0;
    const rankBoost = p.salesRank && p.salesRank > 0 ? Math.max(0, 50 - p.salesRank) : 0;
    return inStock * 10000 + rating + badgeBoost + rankBoost;
  };

  const sorted = [...products].sort((a, b) => {
    const diff = scoreProduct(b) - scoreProduct(a);
    if (diff !== 0) return diff;
    const dateA = a.createdAt ? Date.parse(a.createdAt) : 0;
    const dateB = b.createdAt ? Date.parse(b.createdAt) : 0;
    if (Number.isFinite(dateB - dateA) && dateB !== dateA) return dateB - dateA;
    return a.name.localeCompare(b.name, "vi");
  });

  if (!exclude || exclude.size === 0) {
    return sorted.slice(0, cap);
  }

  const distinct = sorted.filter((p) => !exclude.has(p.id));
  if (distinct.length >= Math.min(cap, 4)) {
    return distinct.slice(0, cap);
  }
  const pickedIds = new Set(distinct.map((p) => p.id));
  const remainder = sorted.filter((p) => !pickedIds.has(p.id));
  return [...distinct, ...remainder].slice(0, cap);
}
