import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPublicCollectionProductsBySlug } from "@/lib/server/collections";
import { buildSiteMetadata } from "@/lib/site/seo";
import { SiteRenderer } from "@/features/site/SiteRenderer";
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
  return buildSiteMetadata({
    config: ctx.payload.config,
    siteOrigin: ctx.siteOrigin,
    pathname: "/",
  });
}

export default async function SubdomainSiteHomePage({ params }: PageProps) {
  const { host } = await params;
  const bundle = await loadSiteTemplateBundle(host);
  if (!bundle) notFound();

  const { payload, templateConfig, products, vouchers, categories } = bundle;
  const collectionSlugs = templateConfig.sections
    .filter((sec) => sec.visible !== false && sec.type === "collection")
    .map((sec) => (sec.type === "collection" ? (sec.props.collection_slug ?? "").trim() : ""))
    .filter((slug) => slug.length > 0);
  const collectionProductsBySlug = await loadPublicCollectionProductsBySlug(
    payload.site.shop_id,
    collectionSlugs
  );

  return (
    <SiteRenderer
      config={templateConfig}
      shop={payload.shop}
      products={products}
      vouchers={vouchers}
      categories={categories}
      collectionProductsBySlug={collectionProductsBySlug}
      seo={templateConfig.seo ?? payload.config.seo}
    />
  );
}
