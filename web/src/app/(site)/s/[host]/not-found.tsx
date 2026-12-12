import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { buildSiteNotFoundMetadata } from "@/lib/site/seo";
import { SiteDeletedContentView } from "@/features/site/SiteDeletedContentView";
import { loadSiteContext } from "@/features/site/siteContext.server";

interface NotFoundProps {
  params?: Promise<{ host?: string }>;
}

export async function generateMetadata(props?: NotFoundProps): Promise<Metadata> {
  const resolved = props?.params ? await props.params : undefined;
  const host = resolved?.host || (await headers()).get("x-site-host") || "";
  const ctx = host ? await loadSiteContext(host) : null;
  return buildSiteNotFoundMetadata({
    heading: "Không tìm thấy trang",
    brandName: ctx?.brandName,
  });
}

/**
 * Storefront-scoped 404 rendered inside SiteShell's `<main>` (avoids nesting root NotFoundView's
 * `<header>` and `<main>` when a storefront page calls `notFound()`).
 */
export default function SiteNotFound() {
  return <SiteDeletedContentView kind="generic" />;
}
