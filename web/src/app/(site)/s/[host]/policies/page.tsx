import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPublicSitePageByHostServer } from "@/lib/server/sitePages";
import { buildSiteMetadata, buildSitePageMetadata } from "@/lib/site/seo";
import { SiteContentBlocks } from "@/features/site/SiteContentBlocks";
import { SiteInfoView } from "@/features/site/SiteInfoView";
import { loadSiteContext, loadSiteTemplateBundle } from "@/features/site/siteContext.server";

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

  const customPage = await loadPublicSitePageByHostServer(ctx.siteHost, "policies");
  if (customPage) {
    return buildSitePageMetadata({
      config: ctx.payload.config,
      page: customPage,
      siteOrigin: ctx.siteOrigin,
      pathname: "/policies",
    });
  }

  return buildSiteMetadata({
    config: ctx.payload.config,
    pageTitle: "Chính sách bán hàng",
    description: `Chính sách giao hàng, đổi trả và bảo hành của ${ctx.brandName}.`,
    siteOrigin: ctx.siteOrigin,
    pathname: "/policies",
  });
}

export default async function SubdomainSitePoliciesPage({ params }: PageProps) {
  const { host } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) notFound();

  const customPage = await loadPublicSitePageByHostServer(ctx.siteHost, "policies");
  if (customPage) {
    return (
      <SiteContentBlocks
        title={customPage.title}
        blocks={customPage.blocks}
        templateConfig={ctx.templateConfig}
        publishedAt={customPage.published_at}
        updatedAt={customPage.updated_at}
      />
    );
  }

  const bundle = await loadSiteTemplateBundle(host);
  if (!bundle) notFound();

  return (
    <SiteInfoView
      mode="policies"
      templateConfig={bundle.templateConfig}
      shop={bundle.payload.shop}
      shopProfile={bundle.shopProfile}
      products={bundle.products}
      categories={bundle.categories}
      vouchers={bundle.vouchers}
    />
  );
}
