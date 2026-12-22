import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildSiteMetadata } from "@/lib/site/seo";
import { loadShopLiveFlashSales } from "@/lib/server/sites";
import {
  loadShopSkuAttributesMap,
  loadSiteContext,
  loadSiteTemplateBundle,
  loadSiteVouchers,
} from "@/features/site/siteContext.server";
import { CartClient } from "./CartClient";

export const dynamic = "force-dynamic";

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
    pageTitle: "Giỏ hàng",
    description: `Giỏ hàng trực tuyến tại ${ctx.brandName}.`,
    siteOrigin: ctx.siteOrigin,
    pathname: "/cart",
  });
}

export default async function SiteCartPage({ params }: PageProps) {
  const { host } = await params;
  const [bundle, voucherData] = await Promise.all([
    loadSiteTemplateBundle(host),
    loadSiteVouchers(host),
  ]);
  if (!bundle) notFound();

  const brandName = bundle.templateConfig.theme.brand_name?.trim() || bundle.payload.shop.name;
  const catalogShops = bundle.shopProfile ? [bundle.shopProfile] : [];
  const [liveFlashRes, skuAttributesById] = await Promise.all([
    loadShopLiveFlashSales(bundle.payload.site.shop_id, { auth: "user" }),
    loadShopSkuAttributesMap(bundle.payload.site.shop_id),
  ]);
  const initialFlashSales = liveFlashRes.sales;

  return (
    <CartClient
      brandName={brandName}
      catalogProducts={bundle.products}
      catalogShops={catalogShops}
      categories={bundle.categories}
      skuAttributesById={skuAttributesById}
      initialVouchers={voucherData?.rawVouchers ?? []}
      initialFlashSales={initialFlashSales}
      cartConfig={bundle.templateConfig.pages.cart}
      templateConfig={bundle.templateConfig}
      shop={bundle.payload.shop}
      shopVacation={bundle.vacation}
      vouchers={bundle.vouchers}
      serverNowMs={Date.now()}
    />
  );
}
