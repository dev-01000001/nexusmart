import type { FlashSaleItem } from "../../data/flash-sale.ts";
import type { Product } from "../../data/products.ts";
import {
  getFlashSaleSkuDetail,
  type FlashSaleSkuDetail,
  type SiteFlashSaleItem,
  type SiteFlashSaleSlot,
} from "../../lib/catalog-map.ts";

const DEFAULT_SIZE_LABEL = "Mặc định";

export interface ProductFlashSalePreview {
  /** Lowest active flash sale price (integer VND) across purchasable flash SKUs. */
  flashPrice: number;
  /** Regular price (integer VND) of that primary flash SKU (for compare-at strikethrough). */
  originalPrice: number;
  /** Backend SKU ID of the primary flash SKU (empty string if fixture has no skuId). */
  skuId: string;
  /** True when only a subset of sellable SKUs has `flashPrice` (display "từ <price>"). */
  isPartial: boolean;
  /** Remaining flash quota of the primary SKU. */
  remainingQuota: number;
  /** Total remaining flash quota across all purchasable flash SKUs of this product. */
  totalRemainingQuota: number;
  /** Compact variant label for the primary flash SKU (e.g. "Trắng tinh · M" or "M"). */
  variantLabel: string;
  /** Count of purchasable flash SKUs on this product. */
  flashSkuCount: number;
}

export type ProductWithFlashPreview = Product & {
  flashSalePreview?: ProductFlashSalePreview;
};

export interface HomeLiveFlashCardItem {
  item: SiteFlashSaleItem;
  product: Product;
  primarySkuId: string;
  flashPrice: number;
  originalPrice: number;
  remainingQuota: number;
  isPartial: boolean;
  variantLabel: string;
}

export interface HomeLiveFlashSaleSectionData {
  slot: SiteFlashSaleSlot;
  items: HomeLiveFlashCardItem[];
}

function getProductTotalStock(product: Product): number {
  return (product.skus ?? []).reduce((sum, sku) => sum + Math.max(0, Number(sku.stock) || 0), 0);
}

/** Builds a PDP href, optionally targeting a specific SKU via `?sku=<id>`. */
export function buildProductHref(slug: string, skuId?: string | null): string {
  const base = `/products/${encodeURIComponent(slug)}`;
  const cleanSku = (skuId ?? "").trim();
  return cleanSku ? `${base}?sku=${encodeURIComponent(cleanSku)}` : base;
}

function formatFlashSkuVariantLabel(
  product: Product,
  sku: { colorCode: string; size: string }
): string {
  const realColors = (product.colors ?? []).filter(
    (c) => c.code !== "mac-dinh" && c.name !== DEFAULT_SIZE_LABEL
  );
  const color = realColors.find((c) => c.code === sku.colorCode);
  const rawSize = String(sku.size ?? "").trim();
  const hasRealSize = Boolean(
    rawSize && rawSize !== DEFAULT_SIZE_LABEL && !/^default$/i.test(rawSize)
  );

  if (realColors.length > 1 && color) {
    return hasRealSize ? `${color.name} · ${rawSize}` : color.name;
  }
  if (hasRealSize) return rawSize;
  return color?.name ?? "";
}

/**
 * Resolves the primary purchasable Flash Sale SKU for a product from a live `SiteFlashSaleItem`.
 * Never fabricates prices: returns `null` when no flash SKU has active quota and stock.
 */
export function resolvePrimaryFlashSaleSku(
  product: Product,
  item: FlashSaleItem | SiteFlashSaleItem | null | undefined
): ProductFlashSalePreview | null {
  if (!item) return null;

  const skus = product.skus ?? [];
  const hasPerSkuMapping =
    Boolean(
      (item as SiteFlashSaleItem).skuDetailsBySku &&
      Object.keys((item as SiteFlashSaleItem).skuDetailsBySku!).length > 0
    ) || Boolean(item.itemIdBySku && Object.keys(item.itemIdBySku).length > 0);

  if (hasPerSkuMapping) {
    const matched: Array<{
      sku: Product["skus"][number];
      skuId: string;
      detail: FlashSaleSkuDetail;
    }> = [];
    for (const sku of skus) {
      const skuId = (sku.skuId ?? "").trim();
      if (!skuId) continue;
      const detail = getFlashSaleSkuDetail(item, skuId);
      if (!detail || detail.flashPrice <= 0) continue;
      matched.push({ sku, skuId, detail });
    }

    const purchasable = matched.filter(
      (entry) => entry.sku.stock > 0 && entry.detail.remainingQuota > 0
    );
    if (purchasable.length === 0) return null;

    let primary = purchasable[0];
    for (let i = 1; i < purchasable.length; i += 1) {
      if (purchasable[i].detail.flashPrice < primary.detail.flashPrice) {
        primary = purchasable[i];
      }
    }

    const totalRemainingQuota = purchasable.reduce(
      (sum, entry) => sum + Math.max(0, entry.detail.remainingQuota),
      0
    );
    const purchasableById = new Map(purchasable.map((entry) => [entry.skuId, entry]));
    const sellableSkus = skus.filter((s) => s.stock > 0);
    const referenceSkus = sellableSkus.length > 0 ? sellableSkus : skus;
    const allAtSameFlashPrice =
      referenceSkus.length > 0 &&
      referenceSkus.every((s) => {
        const sid = (s.skuId ?? "").trim();
        const found = sid ? purchasableById.get(sid) : undefined;
        return Boolean(found && found.detail.flashPrice === primary.detail.flashPrice);
      });

    const originalPrice =
      primary.detail.originalPrice > 0
        ? primary.detail.originalPrice
        : primary.sku.price > 0
          ? primary.sku.price
          : product.price;

    return {
      flashPrice: primary.detail.flashPrice,
      originalPrice,
      skuId: primary.skuId,
      isPartial: !allAtSameFlashPrice,
      remainingQuota: primary.detail.remainingQuota,
      totalRemainingQuota,
      variantLabel: formatFlashSkuVariantLabel(product, primary.sku),
      flashSkuCount: purchasable.length,
    };
  }

  // Fallback when item has only aggregate fields (e.g. minimal fixture without per-SKU map).
  if (item.remainingQuota <= 0 || item.flashPrice <= 0) return null;
  if (skus.length > 0 && getProductTotalStock(product) <= 0) return null;
  const sellableSkus = skus.filter((s) => s.stock > 0);
  const firstSku = sellableSkus[0] ?? skus[0];
  return {
    flashPrice: item.flashPrice,
    originalPrice: item.originalPrice > 0 ? item.originalPrice : product.price,
    skuId: (firstSku?.skuId ?? "").trim(),
    isPartial: sellableSkus.length > 1,
    remainingQuota: item.remainingQuota,
    totalRemainingQuota: item.remainingQuota,
    variantLabel:
      firstSku && sellableSkus.length === 1 ? formatFlashSkuVariantLabel(product, firstSku) : "",
    flashSkuCount: 1,
  };
}

function isSlotLiveAt(slot: SiteFlashSaleSlot, nowMs: number): boolean {
  if (slot.status !== "live") return false;
  if (slot.endsAt) {
    const endMs = Date.parse(slot.endsAt);
    if (Number.isFinite(endMs) && endMs <= nowMs) return false;
  }
  return true;
}

/**
 * Builds a map (`product.id` / `product.backendId` -> `ProductFlashSalePreview`) from currently
 * live Flash Sale slots so product cards display authentic flash prices without inventing data.
 */
export function buildLiveFlashPreviewMap(
  slots: readonly SiteFlashSaleSlot[] | null | undefined,
  products: readonly Product[],
  nowMs = Date.now()
): Map<string, ProductFlashSalePreview> {
  const out = new Map<string, ProductFlashSalePreview>();
  if (!slots || slots.length === 0 || products.length === 0) return out;

  const productById = new Map<string, Product>();
  for (const p of products) {
    productById.set(p.id, p);
    if (p.backendId) productById.set(p.backendId, p);
  }

  for (const slot of slots) {
    if (!isSlotLiveAt(slot, nowMs)) continue;
    for (const item of slot.items ?? []) {
      const product = productById.get(item.productId);
      if (!product) continue;
      const preview = resolvePrimaryFlashSaleSku(product, item);
      if (!preview) continue;
      const existing = out.get(product.id);
      if (!existing || preview.flashPrice < existing.flashPrice) {
        out.set(product.id, preview);
        if (product.backendId) {
          out.set(product.backendId, preview);
        }
      }
    }
  }

  return out;
}

/**
 * Enriches products with live Flash Sale pricing previews when `slots` is supplied.
 * Products with no active live flash SKU (ended, upcoming, or sold-out) have `isFlashSale`
 * cleared so cards never attach a "Flash Sale" badge to a regular-only price.
 */
export function enrichProductsWithLiveFlashSale(
  products: readonly Product[],
  slots: readonly SiteFlashSaleSlot[] | null | undefined,
  nowMs = Date.now()
): ProductWithFlashPreview[] {
  if (!Array.isArray(slots)) {
    return products.map((p) => p);
  }
  const previewMap = buildLiveFlashPreviewMap(slots, products, nowMs);
  return products.map((p) => {
    const preview = previewMap.get(p.id) ?? (p.backendId ? previewMap.get(p.backendId) : undefined);
    if (preview) {
      return {
        ...p,
        isFlashSale: true,
        flashSalePreview: preview,
      };
    }
    if (!p.isFlashSale && !(p as ProductWithFlashPreview).flashSalePreview) {
      return p;
    }
    const copy: ProductWithFlashPreview = { ...p, isFlashSale: false };
    delete copy.flashSalePreview;
    return copy;
  });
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
    if (!isSlotLiveAt(slot, nowMs)) continue;
    const items: HomeLiveFlashCardItem[] = [];
    const seenProducts = new Set<string>();
    for (const item of slot.items ?? []) {
      if (item.remainingQuota <= 0 || item.flashPrice <= 0) continue;
      const product = productById.get(item.productId);
      if (!product || seenProducts.has(product.id)) continue;
      const preview = resolvePrimaryFlashSaleSku(product, item);
      if (!preview) continue;
      seenProducts.add(product.id);
      items.push({
        item,
        product,
        primarySkuId: preview.skuId,
        flashPrice: preview.flashPrice,
        originalPrice: preview.originalPrice,
        remainingQuota: preview.totalRemainingQuota,
        isPartial: preview.isPartial,
        variantLabel: preview.variantLabel,
      });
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
