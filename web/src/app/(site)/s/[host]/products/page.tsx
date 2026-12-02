import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildFlashSlots } from "@/lib/catalog-map";
import { loadShopLiveFlashSales } from "@/lib/server/sites";
import { buildSiteMetadata } from "@/lib/site/seo";
import { enrichProductsWithLiveFlashSale } from "@/features/site/homeDiscovery";
import { SiteCatalogView } from "@/features/site/SiteCatalogView";
import { loadSiteContext, loadSiteTemplateBundle } from "@/features/site/siteContext.server";

interface PageProps {
  params: Promise<{ host: string }>;
  searchParams: Promise<{ cat?: string; q?: string; sort?: string; page?: string }>;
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
    config: ctx.payload.config,
    pageTitle: "Sản phẩm",
    description: `Danh sách sản phẩm của ${ctx.brandName}.`,
    siteOrigin: ctx.siteOrigin,
    pathname: "/products",
  });
}

export default async function SubdomainSiteProductsPage({ params, searchParams }: PageProps) {
  const [{ host }, sp] = await Promise.all([params, searchParams]);
  const bundle = await loadSiteTemplateBundle(host);
  if (!bundle) notFound();

  const { payload, templateConfig, products, categories, vouchers, flashSlots } = bundle;
  const brandName = templateConfig.theme.brand_name?.trim() || payload.shop.name;
  const parsedPage = Number.parseInt(sp.page || "1", 10);
  const nowMs = Date.now();
  const liveFlash = await loadShopLiveFlashSales(payload.site.shop_id);
  const liveFlashSlots = liveFlash.ok
    ? buildFlashSlots(liveFlash.sales, products, nowMs)
    : flashSlots;
  const enrichedProducts = enrichProductsWithLiveFlashSale(products, liveFlashSlots, nowMs);

  return (
    <SiteCatalogView
      brandName={brandName}
      products={enrichedProducts}
      categories={categories}
      initialCategory={sp.cat || ""}
      initialQuery={sp.q || ""}
      initialSort={sp.sort || "newest"}
      initialPage={Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1}
      pageConfig={templateConfig.pages.catalog}
      templateConfig={templateConfig}
      shop={payload.shop}
      vouchers={vouchers}
    />
  );
}
