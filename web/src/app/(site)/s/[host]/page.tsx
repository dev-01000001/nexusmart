import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PRODUCTS } from "@/data/products";
import { loadPublicCollectionProductsBySlug } from "@/lib/server/collections";
import { buildShopFlashSlots, loadShopLiveFlashSales } from "@/lib/server/sites";
import { buildSiteMetadata } from "@/lib/site/seo";
import { JsonLd } from "@/features/site/JsonLd";
import { SiteRenderer } from "@/features/site/SiteRenderer";
import { storeJsonLd } from "@/features/site/structuredData";
import {
  loadShopRatingSummary,
  loadShopResponseStats,
  loadSiteContext,
  loadSiteTemplateBundle,
} from "@/features/site/siteContext.server";

interface PageProps {
  params: Promise<{ host: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { host } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) {
    return {
      title: "Không tìm thấy cửa hàng",
      robots: { index: false, follow: false },
    };
  }
  return buildSiteMetadata({
    config: ctx.templateConfig,
    siteOrigin: ctx.siteOrigin,
    pathname: "/",
  });
}

export default async function SubdomainSiteHomePage({ params }: PageProps) {
  const { host } = await params;
  const [bundle, ctx] = await Promise.all([loadSiteTemplateBundle(host), loadSiteContext(host)]);
  if (!bundle || !ctx) notFound();

  const { payload, templateConfig, products, vouchers, categories, flashSlots, flashProducts } =
    bundle;
  const collectionSlugs = templateConfig.sections
    .filter((sec) => sec.visible !== false && sec.type === "collection")
    .map((sec) => (sec.type === "collection" ? (sec.props.collection_slug ?? "").trim() : ""))
    .filter((slug) => slug.length > 0);
  const nowMs = Date.now();
  const [collectionProductsBySlug, liveFlash, shopRatingSummary, shopResponseStats] =
    await Promise.all([
      loadPublicCollectionProductsBySlug(payload.site.shop_id, collectionSlugs),
      loadShopLiveFlashSales(payload.site.shop_id),
      loadShopRatingSummary(payload.site.shop_id),
      loadShopResponseStats(payload.site.shop_id),
    ]);
  const shopIdByBackend = new Map<string, string>();
  if (bundle.shopProfile) {
    shopIdByBackend.set(payload.site.shop_id, bundle.shopProfile.id);
  }
  const { slots, extraProducts } = liveFlash.ok
    ? await buildShopFlashSlots({
        sales: liveFlash.sales,
        products,
        shopId: payload.site.shop_id,
        mergeCtx: { content: PRODUCTS, shopIdByBackend },
        nowMs,
      })
    : { slots: flashSlots, extraProducts: flashProducts };

  return (
    <>
      <JsonLd
        data={storeJsonLd({
          name: ctx.brandName,
          description: templateConfig.seo?.meta_description || templateConfig.theme.tagline,
          logoUrl: templateConfig.theme.logo_url,
          siteOrigin: ctx.siteOrigin,
        })}
      />
      <SiteRenderer
        config={templateConfig}
        shop={payload.shop}
        shopRatingSummary={shopRatingSummary}
        shopResponseStats={shopResponseStats}
        followerCount={bundle.followerCount}
        shopOnVacation={bundle.vacation.isOnVacation}
        products={products}
        productTotal={bundle.productTotal}
        vouchers={vouchers}
        categories={categories}
        collectionProductsBySlug={collectionProductsBySlug}
        liveFlashSlots={slots}
        flashProducts={extraProducts}
        showTodayRecommendations
        nowMs={nowMs}
        seo={templateConfig.seo ?? payload.config.seo}
      />
    </>
  );
}
