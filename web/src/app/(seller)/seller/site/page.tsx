import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { CategoryInfo, Product } from "@/data/products";
import type { Voucher } from "@/data/vouchers";
import { loadSellerCollectionsServer } from "@/lib/server/collections";
import { loadSellerSiteDomainsServer } from "@/lib/server/domains";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { loadSellerSitePagesServer } from "@/lib/server/sitePages";
import { loadShopSiteRenderData } from "@/lib/server/sites";
import type { SitePublicShopDTO } from "@/lib/site/types";
import { loadShopHasFlashSale } from "@/features/site/siteFlashNav.server";
import {
  loadCategories,
  loadSellerProducts,
  requireSellerPage,
} from "@/features/seller/sellerServer";
import {
  loadPlatformTemplatesServer,
  loadSellerSiteServer,
  loadSellerSiteVersionsServer,
} from "@/features/seller/site/siteServer";
import { SellerSiteEditorClient } from "@/features/seller/site/SellerSiteEditorClient";
import { resolveTabQuery } from "@/features/seller/site/siteEditorState";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Thiết kế website",
};

interface SellerSitePageProps {
  searchParams?: Promise<{ tab?: string | string[]; add_page?: string | string[] }>;
}

export default async function SellerSitePage({ searchParams }: SellerSitePageProps) {
  const session = await requireSellerPage();

  const [
    siteRes,
    versionsRes,
    domainsRes,
    templatesRes,
    productsRes,
    categoriesRes,
    collections,
    sitePages,
    h,
    sp,
  ] = await Promise.all([
    loadSellerSiteServer(),
    loadSellerSiteVersionsServer(50),
    loadSellerSiteDomainsServer(),
    loadPlatformTemplatesServer(),
    loadSellerProducts(100),
    loadCategories(),
    loadSellerCollectionsServer(),
    loadSellerSitePagesServer(),
    headers(),
    searchParams ?? Promise.resolve<{ tab?: string | string[]; add_page?: string | string[] }>({}),
  ]);

  const verifiedShopId = session.user.shopId || "";
  const shopName = siteRes.shop?.name || siteRes.site?.shop_name || "Cửa hàng";
  let previewProducts: Product[] = [];
  let previewCategories: CategoryInfo[] = [];
  let previewVouchers: Voucher[] = [];
  let previewHasFlashSale = true;

  if (verifiedShopId && !siteRes.error) {
    const publicShop: SitePublicShopDTO = {
      id: verifiedShopId,
      name: shopName,
      description: siteRes.shop?.description || "",
      status: siteRes.shop?.status || "ACTIVE",
    };
    try {
      const [renderData, hasFlashSale] = await Promise.all([
        loadShopSiteRenderData(publicShop, { uncached: true }),
        loadShopHasFlashSale(verifiedShopId),
      ]);
      previewProducts = renderData?.products ?? [];
      previewCategories = renderData?.categories ?? [];
      previewVouchers = renderData?.vouchers ?? [];
      previewHasFlashSale = hasFlashSale;
    } catch {
      // Non-blocking: fall back to empty lists and default flash-sale visibility
    }
  }

  const requestHost = resolveRequestHost(h, "");
  const requestProto = resolveRequestProto(h, `http://${requestHost || "localhost"}`);
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const rawAddPage = Array.isArray(sp.add_page) ? sp.add_page[0] : sp.add_page;
  const initialAddPageSlug = rawAddPage?.trim() || undefined;
  const { tab: initialTab, customizeSection } = resolveTabQuery(rawTab, Boolean(siteRes.site));

  return (
    <SellerSiteEditorClient
      initialSite={siteRes.site}
      initialShop={siteRes.shop}
      initialReview={siteRes.latestReview}
      initialVersions={versionsRes.versions}
      initialDomains={domainsRes.domains}
      initialTemplates={templatesRes.templates}
      domainsLoadError={domainsRes.error}
      initialTab={initialTab}
      initialCustomizeSection={customizeSection}
      initialAddPageSlug={initialAddPageSlug}
      products={productsRes.data?.items ?? []}
      categories={categoriesRes.data ?? []}
      previewProducts={previewProducts}
      previewCategories={previewCategories}
      previewVouchers={previewVouchers}
      previewHasFlashSale={previewHasFlashSale}
      collections={collections}
      sitePages={sitePages}
      rootDomain={siteRes.rootDomain}
      requestHost={requestHost}
      requestProto={requestProto}
      loadError={siteRes.error}
    />
  );
}
