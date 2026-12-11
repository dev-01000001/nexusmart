import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPublicSitePageByHostServer } from "@/lib/server/sitePages";
import { buildSiteMetadata, buildSitePageMetadata } from "@/lib/site/seo";
import { ShopTrustSignalsStrip } from "@/features/site/ShopTrustSignalsStrip";
import { SiteContentBlocks } from "@/features/site/SiteContentBlocks";
import { SiteInfoView } from "@/features/site/SiteInfoView";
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

  const customPage = await loadPublicSitePageByHostServer(ctx.siteHost, "about");
  if (customPage) {
    return buildSitePageMetadata({
      config: ctx.payload.config,
      page: customPage,
      siteOrigin: ctx.siteOrigin,
      pathname: "/about",
    });
  }

  return buildSiteMetadata({
    config: ctx.payload.config,
    pageTitle: "Giới thiệu",
    description:
      ctx.templateConfig.theme.tagline ||
      ctx.payload.shop.description ||
      `Câu chuyện thương hiệu và quy chuẩn sản phẩm của ${ctx.brandName}.`,
    siteOrigin: ctx.siteOrigin,
    pathname: "/about",
  });
}

export default async function SubdomainSiteAboutPage({ params }: PageProps) {
  const { host } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) notFound();

  const [customPage, shopRatingSummary, shopResponseStats] = await Promise.all([
    loadPublicSitePageByHostServer(ctx.siteHost, "about"),
    loadShopRatingSummary(ctx.payload.site.shop_id),
    loadShopResponseStats(ctx.payload.site.shop_id),
  ]);
  if (customPage) {
    return (
      <SiteContentBlocks
        title={customPage.title}
        blocks={customPage.blocks}
        templateConfig={ctx.templateConfig}
        publishedAt={customPage.published_at}
        updatedAt={customPage.updated_at}
        headerExtra={
          <ShopTrustSignalsStrip
            shopCreatedAt={ctx.payload.shop.created_at}
            ratingSummary={shopRatingSummary}
            responseStats={shopResponseStats}
            followerCount={ctx.followerCount}
            showFollowAction
            className="mt-4"
          />
        }
      />
    );
  }

  const bundle = await loadSiteTemplateBundle(host);
  if (!bundle) notFound();

  return (
    <SiteInfoView
      mode="about"
      templateConfig={bundle.templateConfig}
      shop={bundle.payload.shop}
      shopProfile={bundle.shopProfile}
      shopRatingSummary={shopRatingSummary}
      shopResponseStats={shopResponseStats}
      followerCount={bundle.followerCount}
      products={bundle.products}
      categories={bundle.categories}
      vouchers={bundle.vouchers}
    />
  );
}
