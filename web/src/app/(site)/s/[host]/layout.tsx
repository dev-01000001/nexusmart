import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildSiteNotFoundMetadata } from "@/lib/site/seo";
import { SiteShell } from "@/features/site/SiteShell";
import { SiteToaster } from "@/features/site/shell/SiteToaster";
import { loadSiteContext } from "@/features/site/siteContext.server";
import { loadShopHasFlashSale } from "@/features/site/siteFlashNav.server";
import "@/styles/ui.css";

interface SiteHostLayoutProps {
  children: React.ReactNode;
  params: Promise<{ host: string }>;
}

export async function generateMetadata({
  params,
}: Pick<SiteHostLayoutProps, "params">): Promise<Metadata> {
  const { host } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) {
    return buildSiteNotFoundMetadata({ heading: "Không tìm thấy trang" });
  }
  return {
    title: {
      default: ctx.brandName,
      template: "%s · NexusMart",
    },
  };
}

/** Every page of a shop's site (catalog, cart, checkout, account…) renders inside its themed shell. */
export default async function SiteHostLayout({ children, params }: SiteHostLayoutProps) {
  const { host } = await params;
  const ctx = await loadSiteContext(host);
  if (!ctx) notFound();

  const hasFlashSale = await loadShopHasFlashSale(ctx.payload.site.shop_id);

  return (
    <SiteShell
      config={ctx.templateConfig}
      shopName={ctx.payload.shop.name}
      shopId={ctx.payload.site.shop_id}
      platformOrigin={ctx.platformOrigin}
      vacation={ctx.vacation}
      hasFlashSale={hasFlashSale}
      toaster={<SiteToaster />}
    >
      {children}
    </SiteShell>
  );
}
