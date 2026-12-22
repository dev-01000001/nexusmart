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
  /** Lowest active valid flash sale price (integer VND) across purchasable flash SKUs. */
  flashPrice: number;
  /** Current regular selling price (integer VND) of that exact primary flash SKU. */
  originalPrice: number;
  /** Backend SKU ID of the primary flash SKU (empty string if fixture has no skuId). */
  skuId: string;
  /** True when only a subset of sellable SKUs is offered at `flashPrice`. */
  isPartial: boolean;
  /** Lowest effective selling price across all sellable SKUs (never exceeds `flashPrice`). */
  minCatalogPrice: number;
  /** True when another sellable SKU sells cheaper than `flashPrice` (forbids "từ <flashPrice>"). */
  hasCheaperNonFlashSku: boolean;
  /** True when `!isPartial` and every sellable SKU shares `originalPrice` as its regular price. */
  compareAtAppliesToAll: boolean;
  /** Remaining flash quota of the primary displayed/linked SKU. */
  remainingQuota: number;
  /** Total remaining flash quota across all purchasable flash SKUs of this product. */
  totalRemainingQuota: number;
  /** Compact variant label for the primary flash SKU (e.g. "Trắng tinh · M", "M", or SKU code). */
  variantLabel: string;
  /** Count of purchasable valid flash SKUs on this product. */
  flashSkuCount: number;
}

export interface ProductCardFlashDisplay {
  /** Primary price line amount (integer VND). */
  primaryPriceVnd: number;
  /** `"từ "` only when `primaryPriceVnd` is the true minimum across all sellable SKUs of a range. */
  primaryPrefix: "" | "từ ";
  /** Strikethrough on primary line ONLY when it strictly matches the quoted SKU/product price. */
  primaryCompareAtVnd?: number;
  /** Explicit SKU annotation so strikethrough & flash price always tie back to the exact SKU. */
  flashNote?: {
    kind: "variant-label" | "flash-variant-price";
    label: string;
    flashPriceVnd?: number;
    compareAtVnd?: number;
  };
}

export interface ProductShopDiscountPreview {
  /** Lowest discounted SKU selling price (integer VND). */
  discountedPrice: number;
  /** Pre-discount price (integer VND) of that exact SKU, strictly > `discountedPrice`. */
  originalPrice: number;
  /** True when the product spans multiple effective prices across SKUs (`"từ "` display). */
  isRange: boolean;
  /** Lowest effective selling price across all sellable SKUs (never exceeds `discountedPrice`). */
  minCatalogPrice: number;
  /** True when another non-discounted sellable SKU is cheaper than `discountedPrice`. */
  hasCheaperNonDiscountedSku: boolean;
}

export interface ProductCardShopDiscountDisplay {
  primaryPriceVnd: number;
  primaryPrefix: "" | "từ ";
  primaryCompareAtVnd?: number;
  badgeDiscountedVnd: number;
  badgeOriginalVnd: number;
}

export interface ActiveShopDiscountLike {
  shop_id?: string | null;
  sku_id?: string | null;
  original_price_vnd?: number | null;
  discounted_price_vnd?: number | null;
}

export type ProductWithFlashPreview = Product & {
  flashSalePreview?: ProductFlashSalePreview;
  shopDiscountPreview?: ProductShopDiscountPreview;
  /** "Mua 2 tặng 1" when the product is in a running gift program. */
  giftLabel?: string;
};

export interface HomeLiveFlashCardItem {
  item: SiteFlashSaleItem;
  product: Product;
  primarySkuId: string;
  flashPrice: number;
  originalPrice: number;
  /** Remaining quota of `primarySkuId` (matches the displayed/linked variant). */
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

export interface DisplayFlashQuota {
  /** Remaining flash slots purchasable by buyers: `min(remainingQuota, skuStock)` when stock is known. */
  remainingSlots: number;
  /** Original configured total flash quota (integer >= 0). */
  totalSlots: number;
  /** True when available SKU stock is strictly lower than raw flash remaining quota. */
  cappedByStock: boolean;
  /**
   * True only when `remainingSlots/totalSlots` is coherent (not capped by SKU stock and
   * `totalSlots >= remainingSlots`). When capped by stock, omitting the denominator prevents
   * falsely implying that `totalSlots - remainingSlots` slots were sold.
   */
  showDenominator: boolean;
}

/**
 * Single source of truth for displaying Flash Sale remaining slots to buyers across PDP,
 * homepage Flash Sale cards, and `/flash-sale`.
 */
export function resolveDisplayFlashQuota(input: {
  remainingQuota: number;
  totalQuota?: number | null;
  skuStock?: number | null;
}): DisplayFlashQuota {
  const rawRemaining =
    Number.isFinite(input.remainingQuota) && input.remainingQuota > 0
      ? Math.trunc(input.remainingQuota)
      : 0;
  const totalSlots =
    typeof input.totalQuota === "number" &&
    Number.isFinite(input.totalQuota) &&
    input.totalQuota > 0
      ? Math.trunc(input.totalQuota)
      : 0;
  const hasStockCap = typeof input.skuStock === "number" && Number.isFinite(input.skuStock);
  const safeStock = hasStockCap ? Math.max(0, Math.trunc(input.skuStock!)) : rawRemaining;
  const remainingSlots = Math.min(rawRemaining, safeStock);
  const cappedByStock = hasStockCap && safeStock < rawRemaining;
  const showDenominator = !cappedByStock && totalSlots > 0 && totalSlots >= remainingSlots;

  return {
    remainingSlots,
    totalSlots,
    cappedByStock,
    showDenominator,
  };
}

/**
 * Single source of truth shared by storefront cards and PDP for whether a SKU's Flash Sale entry
 * is currently purchasable and cheaper than the SKU's regular selling price (mirrors checkout
 * `resolveSkuEffectivePromotion`: `stock > 0 && remainingQuota > 0 && 0 < flashPrice < regularPrice`).
 */
export function isValidLiveFlashSkuOffer(input: {
  regularPriceVnd: number;
  stock: number;
  detail: FlashSaleSkuDetail | null | undefined;
}): input is {
  regularPriceVnd: number;
  stock: number;
  detail: FlashSaleSkuDetail;
} {
  const { detail } = input;
  if (!detail) return false;
  if (!Number.isFinite(input.stock) || input.stock <= 0) return false;
  if (!Number.isFinite(detail.remainingQuota) || detail.remainingQuota <= 0) return false;
  const flashPrice = Math.trunc(detail.flashPrice);
  if (!Number.isFinite(flashPrice) || flashPrice <= 0) return false;
  const regularPrice = Math.trunc(input.regularPriceVnd);
  if (!Number.isFinite(regularPrice) || regularPrice <= 0) return false;
  return flashPrice < regularPrice;
}

/** Builds a PDP href, optionally targeting a specific SKU via `?sku=<id>`. */
export function buildProductHref(slug: string, skuId?: string | null): string {
  const base = `/products/${encodeURIComponent(slug)}`;
  const cleanSku = (skuId ?? "").trim();
  return cleanSku ? `${base}?sku=${encodeURIComponent(cleanSku)}` : base;
}

function formatFlashSkuVariantLabel(
  product: Product,
  sku: { skuCode?: string; colorCode: string; size: string }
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
  if (color) return color.name;
  if ((product.skus?.length ?? 0) > 1 && sku.skuCode?.trim()) {
    return sku.skuCode.trim();
  }
  return "";
}

/**
 * Resolves the primary purchasable, price-valid Flash Sale SKU for a product from a live
 * `SiteFlashSaleItem`. Never fabricates prices: returns `null` when no flash SKU qualifies under
 * `isValidLiveFlashSkuOffer`.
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
    const validOffers: Array<{
      sku: Product["skus"][number];
      skuId: string;
      regularPrice: number;
      detail: FlashSaleSkuDetail;
    }> = [];
    for (const sku of skus) {
      const skuId = (sku.skuId ?? "").trim();
      if (!skuId) continue;
      const regularPrice = sku.price > 0 ? sku.price : product.price;
      const detail = getFlashSaleSkuDetail(item, skuId);
      if (
        !detail ||
        !isValidLiveFlashSkuOffer({ regularPriceVnd: regularPrice, stock: sku.stock, detail })
      ) {
        continue;
      }
      validOffers.push({ sku, skuId, regularPrice, detail });
    }

    if (validOffers.length === 0) return null;

    let primary = validOffers[0];
    for (let i = 1; i < validOffers.length; i += 1) {
      if (validOffers[i].detail.flashPrice < primary.detail.flashPrice) {
        primary = validOffers[i];
      }
    }

    const primaryQuota = resolveDisplayFlashQuota({
      remainingQuota: primary.detail.remainingQuota,
      totalQuota: primary.detail.totalQuota,
      skuStock: primary.sku.stock,
    });
    const totalRemainingQuota = validOffers.reduce(
      (sum, entry) =>
        sum +
        resolveDisplayFlashQuota({
          remainingQuota: entry.detail.remainingQuota,
          totalQuota: entry.detail.totalQuota,
          skuStock: entry.sku.stock,
        }).remainingSlots,
      0
    );
    const validById = new Map(validOffers.map((entry) => [entry.skuId, entry]));
    const sellableSkus = skus.filter((s) => s.stock > 0);
    const referenceSkus = sellableSkus.length > 0 ? sellableSkus : skus;
    const primaryFlashPrice = Math.trunc(primary.detail.flashPrice);
    const originalPrice = Math.trunc(primary.regularPrice);

    const allAtSameFlashPrice =
      referenceSkus.length > 0 &&
      referenceSkus.every((s) => {
        const sid = (s.skuId ?? "").trim();
        const found = sid ? validById.get(sid) : undefined;
        return Boolean(found && Math.trunc(found.detail.flashPrice) === primaryFlashPrice);
      });

    const compareAtAppliesToAll =
      allAtSameFlashPrice &&
      referenceSkus.every(
        (s) => Math.trunc(s.price > 0 ? s.price : product.price) === originalPrice
      );

    let minCatalogPrice = primaryFlashPrice;
    for (const s of referenceSkus) {
      const sid = (s.skuId ?? "").trim();
      const found = sid ? validById.get(sid) : undefined;
      const eff = found
        ? Math.trunc(found.detail.flashPrice)
        : Math.trunc(s.price > 0 ? s.price : product.price);
      if (eff > 0 && eff < minCatalogPrice) {
        minCatalogPrice = eff;
      }
    }

    return {
      flashPrice: primaryFlashPrice,
      originalPrice,
      skuId: primary.skuId,
      isPartial: !allAtSameFlashPrice,
      minCatalogPrice,
      hasCheaperNonFlashSku: minCatalogPrice < primaryFlashPrice,
      compareAtAppliesToAll,
      remainingQuota: primaryQuota.remainingSlots,
      totalRemainingQuota,
      variantLabel: formatFlashSkuVariantLabel(product, primary.sku),
      flashSkuCount: validOffers.length,
    };
  }

  // Fallback when item has only aggregate fields (e.g. minimal fixture without per-SKU map).
  if (skus.length > 0 && getProductTotalStock(product) <= 0) return null;
  const sellableSkus = skus.filter((s) => s.stock > 0);
  const firstSku = sellableSkus[0] ?? skus[0];
  const regularPrice = product.price > 0 ? product.price : (firstSku?.price ?? 0);
  const aggregateDetail: FlashSaleSkuDetail = {
    id: item.id,
    skuId: (firstSku?.skuId ?? "").trim(),
    flashPrice: item.flashPrice,
    originalPrice: item.originalPrice > 0 ? item.originalPrice : regularPrice,
    totalQuota: item.totalQuota,
    remainingQuota: item.remainingQuota,
    limitPerBuyer: item.limitPerBuyer,
  };
  if (
    !isValidLiveFlashSkuOffer({
      regularPriceVnd: regularPrice,
      stock: skus.length > 0 ? getProductTotalStock(product) : 1,
      detail: aggregateDetail,
    })
  ) {
    return null;
  }

  const fallbackQuota = resolveDisplayFlashQuota({
    remainingQuota: item.remainingQuota,
    totalQuota: item.totalQuota,
    skuStock: skus.length > 0 ? getProductTotalStock(product) : undefined,
  });
  const flashPrice = Math.trunc(item.flashPrice);
  let minCatalogPrice = flashPrice;
  for (const s of sellableSkus) {
    if (s !== firstSku && s.price > 0 && s.price < minCatalogPrice) {
      minCatalogPrice = Math.trunc(s.price);
    }
  }
  const isPartial = sellableSkus.length > 1;
  return {
    flashPrice,
    originalPrice: Math.trunc(regularPrice > 0 ? regularPrice : item.originalPrice),
    skuId: (firstSku?.skuId ?? "").trim(),
    isPartial,
    minCatalogPrice,
    hasCheaperNonFlashSku: minCatalogPrice < flashPrice,
    compareAtAppliesToAll: !isPartial,
    remainingQuota: fallbackQuota.remainingSlots,
    totalRemainingQuota: fallbackQuota.remainingSlots,
    variantLabel:
      firstSku && sellableSkus.length === 1 ? formatFlashSkuVariantLabel(product, firstSku) : "",
    flashSkuCount: 1,
  };
}

/**
 * Formats product card Flash Sale pricing while enforcing two strict invariants:
 * 1. Never renders `"từ X"` when another sellable SKU is cheaper than `X`.
 * 2. Strikethrough compare-at price is ONLY rendered alongside the exact SKU/scope it belongs to.
 */
export function resolveProductCardFlashDisplay(
  preview: ProductFlashSalePreview | null | undefined
): ProductCardFlashDisplay | null {
  if (!preview || preview.flashPrice <= 0 || preview.remainingQuota <= 0) return null;

  if (!preview.isPartial) {
    return {
      primaryPriceVnd: preview.flashPrice,
      primaryPrefix: "",
      primaryCompareAtVnd:
        preview.compareAtAppliesToAll && preview.originalPrice > preview.flashPrice
          ? preview.originalPrice
          : undefined,
    };
  }

  if (preview.hasCheaperNonFlashSku) {
    return {
      primaryPriceVnd: preview.minCatalogPrice,
      primaryPrefix: "từ ",
      flashNote: {
        kind: "flash-variant-price",
        label: preview.variantLabel,
        flashPriceVnd: preview.flashPrice,
        compareAtVnd:
          preview.variantLabel && preview.originalPrice > preview.flashPrice
            ? preview.originalPrice
            : undefined,
      },
    };
  }

  if (preview.variantLabel) {
    return {
      primaryPriceVnd: preview.flashPrice,
      primaryPrefix: "từ ",
      primaryCompareAtVnd:
        preview.originalPrice > preview.flashPrice ? preview.originalPrice : undefined,
      flashNote: {
        kind: "variant-label",
        label: preview.variantLabel,
      },
    };
  }

  return {
    primaryPriceVnd: preview.flashPrice,
    primaryPrefix: "từ ",
  };
}

/** Returns true only when `slot` is marked `"live"` and `startsAt <= nowMs < endsAt`. */
export function isSlotLiveAt(slot: SiteFlashSaleSlot, nowMs: number): boolean {
  if (slot.status !== "live") return false;
  if (slot.startsAt) {
    const startMs = Date.parse(slot.startsAt);
    if (Number.isFinite(startMs) && startMs > nowMs) return false;
  }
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
 * Formats product card shop discount pricing (when not overlapping a live Flash Sale):
 * - Single/uniform discounted price: `150.000₫` + strikethrough `200.000₫`.
 * - Multi-variant where cheapest SKU is discounted: `từ 160.000₫` + strikethrough `200.000₫`.
 * - Multi-variant with a cheaper regular SKU: `từ <minCatalogPrice>` without mismatched strikethrough.
 */
export function resolveProductCardShopDiscountDisplay(
  preview: ProductShopDiscountPreview | null | undefined
): ProductCardShopDiscountDisplay | null {
  if (
    !preview ||
    preview.discountedPrice <= 0 ||
    preview.originalPrice <= preview.discountedPrice
  ) {
    return null;
  }
  if (!preview.isRange) {
    return {
      primaryPriceVnd: preview.discountedPrice,
      primaryPrefix: "",
      primaryCompareAtVnd: preview.originalPrice,
      badgeDiscountedVnd: preview.discountedPrice,
      badgeOriginalVnd: preview.originalPrice,
    };
  }
  if (preview.hasCheaperNonDiscountedSku) {
    return {
      primaryPriceVnd: preview.minCatalogPrice,
      primaryPrefix: "từ ",
      badgeDiscountedVnd: preview.discountedPrice,
      badgeOriginalVnd: preview.originalPrice,
    };
  }
  return {
    primaryPriceVnd: preview.discountedPrice,
    primaryPrefix: "từ ",
    primaryCompareAtVnd: preview.originalPrice,
    badgeDiscountedVnd: preview.discountedPrice,
    badgeOriginalVnd: preview.originalPrice,
  };
}

/**
 * Overlays active shop discount program pricing onto products that do NOT overlap a live Flash Sale.
 * Does not mutate `product.skus` so PDP/cart SKU base prices remain authentic.
 */
export function applyActiveShopDiscountsToProducts(
  products: readonly Product[],
  activeDiscounts: readonly ActiveShopDiscountLike[] | null | undefined,
  shopId?: string
): ProductWithFlashPreview[] {
  if (!Array.isArray(activeDiscounts) || activeDiscounts.length === 0 || products.length === 0) {
    return products.slice();
  }
  const requiredShop = (shopId ?? "").trim();
  const discountBySkuId = new Map<string, { discountedPrice: number; originalPrice: number }>();
  for (const d of activeDiscounts) {
    const skuId = typeof d?.sku_id === "string" ? d.sku_id.trim() : "";
    if (!skuId) continue;
    const discShop = typeof d?.shop_id === "string" ? d.shop_id.trim() : "";
    if (requiredShop && discShop !== requiredShop) continue;
    const discountedPrice =
      typeof d?.discounted_price_vnd === "number" && Number.isFinite(d.discounted_price_vnd)
        ? Math.trunc(d.discounted_price_vnd)
        : 0;
    if (discountedPrice <= 0) continue;
    const originalPrice =
      typeof d?.original_price_vnd === "number" && Number.isFinite(d.original_price_vnd)
        ? Math.trunc(d.original_price_vnd)
        : 0;
    const existing = discountBySkuId.get(skuId);
    if (!existing || discountedPrice < existing.discountedPrice) {
      discountBySkuId.set(skuId, { discountedPrice, originalPrice });
    }
  }
  if (discountBySkuId.size === 0) {
    return products.slice();
  }

  return products.map((product) => {
    // Flash Sale strictly overrides shop discount programs on product cards.
    if (product.isFlashSale || (product as ProductWithFlashPreview).flashSalePreview) {
      return product;
    }

    const skus = product.skus ?? [];
    if (skus.length === 0) return product;
    const sellableSkus = skus.filter((s) => s.stock > 0);
    const referenceSkus = sellableSkus.length > 0 ? sellableSkus : skus;

    let bestOffer: { discountedPrice: number; originalPrice: number } | null = null;
    let minEffective = Number.POSITIVE_INFINITY;
    let maxEffective = 0;

    for (const sku of referenceSkus) {
      const regularPrice = sku.price > 0 ? Math.trunc(sku.price) : Math.trunc(product.price);
      if (regularPrice <= 0) continue;
      const skuId = (sku.skuId ?? "").trim();
      const rawDisc = skuId ? discountBySkuId.get(skuId) : undefined;
      if (rawDisc && rawDisc.discountedPrice > 0 && rawDisc.discountedPrice < regularPrice) {
        const effPrice = rawDisc.discountedPrice;
        const origPrice = rawDisc.originalPrice > effPrice ? rawDisc.originalPrice : regularPrice;
        if (
          !bestOffer ||
          effPrice < bestOffer.discountedPrice ||
          (effPrice === bestOffer.discountedPrice && origPrice > bestOffer.originalPrice)
        ) {
          bestOffer = { discountedPrice: effPrice, originalPrice: origPrice };
        }
        if (effPrice < minEffective) minEffective = effPrice;
        if (effPrice > maxEffective) maxEffective = effPrice;
      } else {
        if (regularPrice < minEffective) minEffective = regularPrice;
        if (regularPrice > maxEffective) maxEffective = regularPrice;
      }
    }

    if (!bestOffer || !Number.isFinite(minEffective)) {
      return product;
    }

    const isRange = maxEffective > minEffective;
    const hasCheaperNonDiscountedSku = minEffective < bestOffer.discountedPrice;
    const shopDiscountPreview: ProductShopDiscountPreview = {
      discountedPrice: bestOffer.discountedPrice,
      originalPrice: bestOffer.originalPrice,
      isRange,
      minCatalogPrice: minEffective,
      hasCheaperNonDiscountedSku,
    };

    if (!isRange) {
      return {
        ...product,
        price: bestOffer.discountedPrice,
        maxPrice: bestOffer.discountedPrice,
        originalPrice: bestOffer.originalPrice,
        shopDiscountPreview,
      };
    }

    return {
      ...product,
      price: minEffective,
      maxPrice: maxEffective,
      originalPrice: hasCheaperNonDiscountedSku ? undefined : bestOffer.originalPrice,
      shopDiscountPreview,
    };
  });
}

/**
 * Enriches products with live Flash Sale pricing previews when `slots` is supplied.
 * Products with no active valid live flash SKU (ended, upcoming, sold-out, or regular price <= flash)
 * have `isFlashSale` cleared so cards never attach a "Flash Sale" badge to a regular-only price.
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
      const next: ProductWithFlashPreview = {
        ...p,
        isFlashSale: true,
        flashSalePreview: preview,
      };
      delete next.shopDiscountPreview;
      return next;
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
  limit = 4,
  extraProducts: readonly Product[] = []
): HomeLiveFlashSaleSectionData | null {
  if (!slots || slots.length === 0 || (products.length === 0 && extraProducts.length === 0)) {
    return null;
  }
  const productById = new Map<string, Product>();
  for (const p of products) {
    productById.set(p.id, p);
    if (p.backendId) productById.set(p.backendId, p);
  }
  for (const p of extraProducts) {
    if (productById.has(p.id) || (p.backendId && productById.has(p.backendId))) continue;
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
        remainingQuota: preview.remainingQuota,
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

const HOME_ROW = 4;

/**
 * Products for the "Mua hàng nhận quà" block of the home page: in stock and with a running gift
 * program, in one or two full rows. The others lead "Gợi ý hôm nay".
 */
export function selectHomeGiftProducts(
  products: readonly ProductWithFlashPreview[],
  excludeProductIds: ReadonlySet<string>
): Product[] {
  const items = products.filter(
    (p) => p.giftLabel && !excludeProductIds.has(p.id) && getProductTotalStock(p) > 0
  );
  const rows = Math.min(2, Math.floor(items.length / HOME_ROW));
  return items.slice(0, rows * HOME_ROW);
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

  const scoreProduct = (p: ProductWithFlashPreview): number => {
    const inStock = getProductTotalStock(p) > 0 ? 1 : 0;
    const giftBoost = p.giftLabel ? 1000 : 0;
    const rating =
      typeof p.ratingAvgX100 === "number" && p.ratingAvgX100 > 0
        ? Math.min(500, p.ratingAvgX100)
        : 0;
    const badgeBoost = p.badges?.includes("ban-chay") ? 20 : p.isNew ? 10 : 0;
    const rankBoost = p.salesRank && p.salesRank > 0 ? Math.max(0, 50 - p.salesRank) : 0;
    return inStock * 10000 + giftBoost + rating + badgeBoost + rankBoost;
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

export interface RelatedProductCandidate {
  id: string;
  slug: string;
  backendId?: string;
}

/**
 * Selects up to `limit` related products while strictly excluding the currently viewed
 * product (matched case-insensitively by `id`, `backendId`, `slug`, or raw route `slugOrId`),
 * shared by both active and discontinued PDP loaders.
 */
export function selectRelatedSiteProducts<T extends RelatedProductCandidate>(
  candidates: readonly T[],
  exclude: {
    slugOrId?: string | null;
    product?: Pick<RelatedProductCandidate, "id" | "slug" | "backendId"> | null;
  },
  limit = 4
): T[] {
  const excludedKeys = new Set<string>();
  const addKey = (raw: string | null | undefined) => {
    const clean = (raw ?? "").trim().toLowerCase();
    if (clean) excludedKeys.add(clean);
  };
  addKey(exclude.slugOrId);
  if (exclude.product) {
    addKey(exclude.product.id);
    addKey(exclude.product.slug);
    addKey(exclude.product.backendId);
  }
  const out: T[] = [];
  for (const item of candidates) {
    if (out.length >= limit) break;
    const itemId = item.id.trim().toLowerCase();
    const itemSlug = item.slug.trim().toLowerCase();
    const itemBackendId = (item.backendId ?? "").trim().toLowerCase();
    if (
      (itemId && excludedKeys.has(itemId)) ||
      (itemSlug && excludedKeys.has(itemSlug)) ||
      (itemBackendId && excludedKeys.has(itemBackendId))
    ) {
      continue;
    }
    out.push(item);
  }
  return out;
}
