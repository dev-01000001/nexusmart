import React from "react";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { loadPublicSitePageByHostServer } from "@/lib/server/sitePages";
import { buildSiteNotFoundMetadata, buildSitePageMetadata } from "@/lib/site/seo";
import { SiteContentBlocks } from "@/features/site/SiteContentBlocks";
import { loadSiteContext } from "@/features/site/siteContext.server";

interface PageProps {
  params: Promise<{ host: string; slug: string }>;
}

function normalizeRouteSlug(raw: string): string {
  try {
    return decodeURIComponent(raw).trim().toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { host, slug: rawSlug } = await params;
  const slug = normalizeRouteSlug(rawSlug);
  const ctx = await loadSiteContext(host);
  if (!ctx) {
    return buildSiteNotFoundMetadata({ heading: "Không tìm thấy trang" });
  }
  const page = await loadPublicSitePageByHostServer(ctx.siteHost, slug);
  if (!page) {
    return buildSiteNotFoundMetadata({
      heading: "Không tìm thấy trang",
      brandName: ctx.brandName,
    });
  }
  const canonicalPath =
    page.slug === "about"
      ? "/about"
      : page.slug === "policies"
        ? "/policies"
        : `/pages/${encodeURIComponent(page.slug)}`;
  return buildSitePageMetadata({
    config: ctx.payload.config,
    page,
    siteOrigin: ctx.siteOrigin,
    pathname: canonicalPath,
  });
}

export default async function SubdomainSiteCustomPage({ params }: PageProps) {
  const { host, slug: rawSlug } = await params;
  const slug = normalizeRouteSlug(rawSlug);

  if (slug === "about") {
    permanentRedirect("/about");
  }
  if (slug === "policies") {
    permanentRedirect("/policies");
  }

  const ctx = await loadSiteContext(host);
  if (!ctx) notFound();

  const page = await loadPublicSitePageByHostServer(ctx.siteHost, slug);
  if (!page) notFound();

  return (
    <SiteContentBlocks
      title={page.title}
      blocks={page.blocks}
      templateConfig={ctx.templateConfig}
      publishedAt={page.published_at}
      updatedAt={page.updated_at}
    />
  );
}
