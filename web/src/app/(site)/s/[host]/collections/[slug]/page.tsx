import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ErrorState } from "@/components/app/ErrorState";
import {
  clampPositiveIntParam,
  loadPublicCollectionMeta,
  loadPublicCollectionPage,
  normalizeCollectionSortByQuery,
  safeDecodeSlugParam,
} from "@/lib/server/collections";
import { buildSiteMetadata } from "@/lib/site/seo";
import { cn } from "@/lib/utils";
import { SiteCollectionView } from "@/features/site/SiteCollectionView";
import {
  archetypeTitleTone,
  containerWidthClass,
  SITE_PX,
} from "@/features/site/shell/siteStyleVars";
import { loadSiteContext, loadSiteTemplateBundle } from "@/features/site/siteContext.server";
import { sanitizeSafeImageUrl } from "@/features/site/templateValidator";

const COLLECTION_PAGE_SIZE = 20;

interface PageProps {
  params: Promise<{ host: string; slug: string }>;
  searchParams: Promise<{ sort?: string; page?: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { host, slug } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) {
    return {
      title: "Không tìm thấy cửa hàng",
      robots: { index: false, follow: false },
    };
  }

  const decodedSlug = safeDecodeSlugParam(slug);
  const collection = await loadPublicCollectionMeta(ctx.payload.site.shop_id, decodedSlug);
  if (!collection) {
    return {
      title: "Không tìm thấy bộ sưu tập",
      robots: { index: false, follow: false },
    };
  }

  const pathname = `/collections/${encodeURIComponent(collection.slug)}`;
  const cleanOrigin = ctx.siteOrigin.trim().replace(/\/+$/, "");
  const canonicalUrl = cleanOrigin ? `${cleanOrigin}${pathname}` : pathname;
  const baseMeta = buildSiteMetadata({
    config: ctx.payload.config,
    pageTitle: collection.title,
    description:
      collection.description?.trim() ||
      `Khám phá bộ sưu tập ${collection.title} tại ${ctx.brandName}.`,
    canonicalUrl,
    siteOrigin: cleanOrigin || undefined,
    pathname,
  });

  const safeCover = sanitizeSafeImageUrl(collection.cover_image_url);
  if (safeCover && cleanOrigin) {
    const absImage = safeCover.startsWith("/") ? `${cleanOrigin}${safeCover}` : safeCover;
    return {
      ...baseMeta,
      openGraph: {
        ...baseMeta.openGraph,
        images: [{ url: absImage, alt: collection.title }],
      },
    };
  }

  return baseMeta;
}

export default async function SubdomainSiteCollectionPage({ params, searchParams }: PageProps) {
  const [{ host, slug }, sp] = await Promise.all([params, searchParams]);
  const bundle = await loadSiteTemplateBundle(host);
  if (!bundle) notFound();

  const decodedSlug = safeDecodeSlugParam(slug);
  const page = clampPositiveIntParam(sp.page, 1, 1000);
  const sortBy = normalizeCollectionSortByQuery(sp.sort);

  const result = await loadPublicCollectionPage({
    shopId: bundle.payload.site.shop_id,
    slug: decodedSlug,
    sortBy: sortBy || undefined,
    page,
    pageSize: COLLECTION_PAGE_SIZE,
    shopProfileId: bundle.shopProfile?.id,
    flashSlots: bundle.flashSlots,
  });

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "error") {
    const containerCls = containerWidthClass(bundle.templateConfig.layout.container_width);
    const titleTone = archetypeTitleTone(bundle.templateConfig.layout.archetype);
    return (
      <div className={cn("w-full py-[clamp(24px,3.2vw,44px)]", SITE_PX)}>
        <div className={cn(containerCls, "space-y-6")}>
          <h1 className={cn("text-[clamp(26px,3.2vw,40px)] text-foreground", titleTone)}>
            Bộ sưu tập
          </h1>
          <ErrorState
            title="Không thể tải bộ sưu tập"
            description={result.message}
            retryHref={`/collections/${encodeURIComponent(decodedSlug)}`}
            className="border border-border shadow-none"
          />
        </div>
      </div>
    );
  }

  const effectiveSort = normalizeCollectionSortByQuery(sp.sort, result.data.collection.type);

  return (
    <SiteCollectionView
      collection={result.data.collection}
      products={result.data.products}
      total={result.data.total}
      page={result.data.page}
      pageSize={result.data.pageSize}
      activeSort={effectiveSort}
      templateConfig={bundle.templateConfig}
    />
  );
}
