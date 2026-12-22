// Pure preview data mapper: builds the storefront preview dataset directly from the shop's real
// storefront render data (products, categories, SHOP-scoped vouchers) without sample fallbacks,
// while keeping SKU attribute metadata from seller products for PDP & cart previews.

import { slugifyVietnamese } from "../../../lib/text.ts";
import type { CategoryInfo, Product } from "@/data/products";
import type { Voucher } from "@/data/vouchers";
import type { SitePublicShopDTO } from "@/lib/site/types";
import type { GwSellerProduct } from "@/features/seller/sellerApiTypes";

export function buildSkuAttributesById(
  sellerProducts: readonly GwSellerProduct[]
): Record<string, Record<string, string>> {
  const skuAttributesById: Record<string, Record<string, string>> = {};
  for (const prod of sellerProducts) {
    for (let sIdx = 0; sIdx < (prod.skus ?? []).length; sIdx++) {
      const sku = prod.skus[sIdx];
      const attrs = sku.attributes && typeof sku.attributes === "object" ? sku.attributes : {};
      const skuCode = sku.sku_code || `${slugifyVietnamese(prod.name) || "san-pham"}-${sIdx + 1}`;
      if (sku.id) skuAttributesById[sku.id] = attrs;
      skuAttributesById[skuCode] = attrs;
    }
  }
  return skuAttributesById;
}

export interface PreviewStorefrontDataset {
  shop: SitePublicShopDTO;
  products: Product[];
  categories: CategoryInfo[];
  vouchers: Voucher[];
  skuAttributesById: Record<string, Record<string, string>>;
  hasFlashSale: boolean;
}

export function buildPreviewStorefrontDataset(opts: {
  shopId: string;
  shopName: string;
  shopDescription?: string;
  products: readonly Product[];
  categories: readonly CategoryInfo[];
  vouchers: readonly Voucher[];
  sellerProducts?: readonly GwSellerProduct[];
  hasFlashSale?: boolean;
}): PreviewStorefrontDataset {
  const shopId = opts.shopId || "preview-shop";
  const shopName = opts.shopName.trim() || "Tên cửa hàng";
  const shop: SitePublicShopDTO = {
    id: shopId,
    name: shopName,
    description: opts.shopDescription?.trim() || "",
    status: "ACTIVE",
  };

  return {
    shop,
    products: [...opts.products],
    categories: [...opts.categories],
    vouchers: [...opts.vouchers],
    skuAttributesById: buildSkuAttributesById(opts.sellerProducts ?? []),
    hasFlashSale: opts.hasFlashSale ?? true,
  };
}
