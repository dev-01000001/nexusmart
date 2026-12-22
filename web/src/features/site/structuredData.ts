// schema.org data for search engines. It states only what the page itself shows.
// Pure, so `node --test` runs it directly.
import type { Product } from "../../data/products.ts";
import { getFlashSaleSkuDetail, type SiteFlashSaleItem } from "../../lib/catalog-map.ts";
import type { GatewayActiveShopDiscount } from "../../lib/gateway-types.ts";
import { DEFAULT_PRODUCT_FALLBACK_IMAGE } from "../../lib/product-image.ts";
import { absoluteShareImageUrl } from "../../lib/site/seo.ts";
import { resolvePdpSkuPromotion } from "../product/pdpFlashHelpers.ts";

const CONTEXT = "https://schema.org";

export function storeJsonLd(input: {
  name: string;
  description?: string;
  logoUrl?: string;
  siteOrigin: string;
}): object[] {
  const url = `${input.siteOrigin}/`;
  const logo = absoluteShareImageUrl(input.logoUrl, input.siteOrigin);
  return [
    { "@context": CONTEXT, "@type": "WebSite", name: input.name, url, inLanguage: "vi" },
    {
      "@context": CONTEXT,
      "@type": "OnlineStore",
      name: input.name,
      url,
      ...(input.description ? { description: input.description } : {}),
      ...(logo ? { logo } : {}),
    },
  ];
}

export function productJsonLd(input: {
  product: Pick<
    Product,
    "name" | "slug" | "description" | "image" | "gallery" | "skus" | "price" | "categoryName"
  >;
  siteOrigin: string;
  storeName: string;
  liveFlashItem: SiteFlashSaleItem | null;
  activeShopDiscountBySkuId: Record<string, GatewayActiveShopDiscount>;
  reviews: { rating_avg_x100: number; review_count: number } | null;
  /** False while the shop takes no orders. */
  open: boolean;
}): object[] {
  const { product, siteOrigin, reviews } = input;
  const url = `${siteOrigin}/products/${encodeURIComponent(product.slug)}`;
  const images = [...new Set([product.image, ...product.gallery])]
    .filter((image) => image !== DEFAULT_PRODUCT_FALLBACK_IMAGE)
    .map((image) => absoluteShareImageUrl(image, siteOrigin))
    .filter(Boolean);

  // Same rule as the price on the page: Flash Sale, then the shop's discount, then the list price.
  const skuPrices = product.skus.map(
    (sku) =>
      resolvePdpSkuPromotion({
        regularPriceVnd: sku.price,
        skuStock: sku.stock,
        flashDetail: getFlashSaleSkuDetail(input.liveFlashItem, sku.skuId),
        activeShopDiscount: input.activeShopDiscountBySkuId[sku.skuId ?? ""],
      }).promo.effectiveUnitPriceVnd
  );
  const prices = skuPrices.length > 0 ? skuPrices : [product.price];
  const lowPrice = Math.min(...prices);
  const highPrice = Math.max(...prices);
  const inStock = input.open && product.skus.some((sku) => sku.stock > 0);

  return [
    {
      "@context": CONTEXT,
      "@type": "Product",
      name: product.name,
      url,
      category: product.categoryName,
      ...(product.description ? { description: product.description } : {}),
      ...(images.length > 0 ? { image: images } : {}),
      offers: {
        ...(lowPrice === highPrice
          ? { "@type": "Offer", price: lowPrice }
          : { "@type": "AggregateOffer", lowPrice, highPrice, offerCount: prices.length }),
        priceCurrency: "VND",
        availability: `${CONTEXT}/${inStock ? "InStock" : "OutOfStock"}`,
        url,
        seller: { "@type": "OnlineStore", name: input.storeName },
      },
      ...(reviews && reviews.review_count > 0
        ? {
            aggregateRating: {
              "@type": "AggregateRating",
              ratingValue: reviews.rating_avg_x100 / 100,
              reviewCount: reviews.review_count,
            },
          }
        : {}),
    },
    {
      "@context": CONTEXT,
      "@type": "BreadcrumbList",
      itemListElement: [
        ["Trang chủ", `${siteOrigin}/`],
        ["Sản phẩm", `${siteOrigin}/products`],
        [product.name, url],
      ].map(([name, item], index) => ({
        "@type": "ListItem",
        position: index + 1,
        name,
        item,
      })),
    },
  ];
}
