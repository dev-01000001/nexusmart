import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PackageX } from "lucide-react";
import { EmptyState } from "@/components/app/EmptyState";
import { Button } from "@/components/ui/button";
import { buildFlashSlots } from "@/lib/catalog-map";
import { loadPublicSiteProduct, loadShopLiveFlashSales } from "@/lib/server/sites";
import { DEFAULT_PRODUCT_FALLBACK_IMAGE } from "@/lib/product-image";
import { buildSiteNotFoundMetadata, buildSiteProductMetadata } from "@/lib/site/seo";
import { enrichProductsWithLiveFlashSale } from "@/features/site/homeDiscovery";
import { JsonLd } from "@/features/site/JsonLd";
import { SitePdpView } from "@/features/site/SitePdpView";
import { SiteProductCard } from "@/features/site/SiteProductCard";
import { loadProductSkuAttributes, loadSiteContext } from "@/features/site/siteContext.server";
import { productJsonLd } from "@/features/site/structuredData";

interface PageProps {
  params: Promise<{ host: string; slug: string }>;
  searchParams: Promise<{ sku?: string; color?: string; size?: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { host, slug } = await params;
  const decodedHost = decodeURIComponent(host);
  const decodedSlug = decodeURIComponent(slug);
  const [ctx, data] = await Promise.all([
    loadSiteContext(host),
    loadPublicSiteProduct(decodedHost, decodedSlug),
  ]);
  if (!ctx || !data) {
    return buildSiteNotFoundMetadata({
      heading: ctx ? "Không tìm thấy sản phẩm" : "Không tìm thấy trang",
      brandName: ctx?.brandName,
    });
  }
  if (data.discontinued) {
    return {
      title: `${data.discontinuedName} · Ngừng kinh doanh`,
      description: `Sản phẩm ${data.discontinuedName} hiện đã ngừng kinh doanh tại ${ctx.brandName}.`,
      robots: { index: false, follow: true },
    };
  }

  return buildSiteProductMetadata({
    config: ctx.templateConfig,
    productName: data.product.name,
    productSlug: data.product.slug,
    productDescription: data.product.description,
    productImage:
      data.product.image === DEFAULT_PRODUCT_FALLBACK_IMAGE ? undefined : data.product.image,
    siteOrigin: ctx.siteOrigin,
  });
}

export default async function SubdomainSiteProductDetailPage({ params, searchParams }: PageProps) {
  const [{ host, slug }, sp] = await Promise.all([params, searchParams]);
  const decodedHost = decodeURIComponent(host);
  const decodedSlug = decodeURIComponent(slug);
  const [ctx, data] = await Promise.all([
    loadSiteContext(host),
    loadPublicSiteProduct(decodedHost, decodedSlug),
  ]);
  if (!ctx || !data) notFound();

  const brandName = ctx.templateConfig.theme.brand_name?.trim() || data.bundle.payload.shop.name;

  if (data.discontinued) {
    const cardStyle = ctx.templateConfig.layout.card_style ?? "minimal";
    const nowMs = Date.now();
    const enrichedRelated = enrichProductsWithLiveFlashSale(
      data.relatedProducts,
      data.bundle.flashSlots,
      nowMs
    );
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 pt-6 pb-12 text-foreground md:px-6 md:pt-10 md:pb-16 lg:px-8">
        <section className="flex flex-col gap-1.5" aria-labelledby="discontinued-product-heading">
          <h1
            id="discontinued-product-heading"
            className="text-2xl leading-tight font-semibold tracking-tight text-foreground md:text-3xl"
          >
            {data.discontinuedName}
          </h1>
          <p className="text-base text-muted-foreground">{brandName}</p>
        </section>

        <section>
          <EmptyState
            icon={PackageX}
            title="Sản phẩm này đã ngừng kinh doanh"
            description="Bạn có thể xem các sản phẩm đang mở bán khác của cửa hàng bên dưới."
            className="border border-border"
            action={
              <Button className="min-h-10" asChild>
                <Link href="/products">Xem tất cả sản phẩm</Link>
              </Button>
            }
          />
        </section>

        {enrichedRelated.length > 0 && (
          <section className="flex flex-col gap-5" aria-labelledby="discontinued-related-heading">
            <h2
              id="discontinued-related-heading"
              className="text-xl font-semibold tracking-tight text-foreground"
            >
              Sản phẩm khác tại {brandName}
            </h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-6">
              {enrichedRelated.slice(0, 4).map((rel, idx) => (
                <SiteProductCard key={rel.id} product={rel} index={idx} cardStyle={cardStyle} />
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  const {
    bundle,
    product,
    relatedProducts,
    liveFlashItem,
    initialReviews,
    activeShopDiscountBySkuId,
    giftPrograms,
    provinces,
  } = data;
  const { payload, vouchers } = bundle;
  const nowMs = Date.now();
  const [skuAttributesById, liveFlash] = await Promise.all([
    loadProductSkuAttributes(product.backendId || product.id),
    relatedProducts.length > 0
      ? loadShopLiveFlashSales(payload.site.shop_id)
      : Promise.resolve({ ok: false as const, sales: [] as [] }),
  ]);
  const liveFlashSlots = liveFlash.ok
    ? buildFlashSlots(liveFlash.sales, relatedProducts, nowMs)
    : bundle.flashSlots;
  const enrichedRelatedProducts = enrichProductsWithLiveFlashSale(
    relatedProducts,
    liveFlashSlots,
    nowMs
  );

  return (
    <>
      <JsonLd
        data={productJsonLd({
          product,
          siteOrigin: ctx.siteOrigin,
          storeName: brandName,
          liveFlashItem,
          activeShopDiscountBySkuId,
          reviews: initialReviews,
          open: !ctx.vacation.isOnVacation,
        })}
      />
      <SitePdpView
        brandName={brandName}
        product={product}
        skuAttributesById={skuAttributesById}
        shopVouchers={vouchers}
        relatedProducts={enrichedRelatedProducts}
        categories={bundle.categories}
        liveFlashItem={liveFlashItem}
        initialReviews={initialReviews}
        activeShopDiscountBySkuId={activeShopDiscountBySkuId}
        giftPrograms={giftPrograms}
        provinces={provinces}
        pageConfig={ctx.templateConfig.pages.pdp}
        templateConfig={ctx.templateConfig}
        shop={payload.shop}
        shopVacation={ctx.vacation}
        initialSkuId={typeof sp.sku === "string" ? sp.sku : undefined}
        initialColor={typeof sp.color === "string" ? sp.color : undefined}
        initialSize={typeof sp.size === "string" ? sp.size : undefined}
      />
    </>
  );
}
