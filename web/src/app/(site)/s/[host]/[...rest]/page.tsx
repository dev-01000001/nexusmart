import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildSiteNotFoundMetadata } from "@/lib/site/seo";
import { loadSiteContext } from "@/features/site/siteContext.server";

interface PageProps {
  params: Promise<{ host: string; rest: string[] }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { host } = await params;
  const ctx = await loadSiteContext(host);
  return buildSiteNotFoundMetadata({
    heading: "Không tìm thấy trang",
    brandName: ctx?.brandName,
  });
}

/**
 * Catch-all route for unmatched paths on a published storefront host (e.g. `/khong-ton-tai`,
 * `/a/b/c`). Triggers `(site)/s/[host]/not-found.tsx` inside `SiteShell` with HTTP 404 so buyers
 * stay in the storefront's theme, header, and footer instead of falling back to the platform 404.
 */
export default function SiteCatchAllNotFoundPage(): never {
  notFound();
}
