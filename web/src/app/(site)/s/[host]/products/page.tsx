import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SHOPS } from "@/data/shops";
import { VOUCHERS, type Voucher } from "@/data/vouchers";
import { mergeShops, mergeVouchers, type GwShop, type GwVoucher } from "@/lib/catalog-map";
import { gw } from "@/lib/server/gateway";
import { loadShopCatalogPage } from "@/lib/server/sites";
import { STOREFRONT_CHANNEL } from "@/lib/server/storefront";
import { buildSiteMetadata } from "@/lib/site/seo";
import {
  parseCatalogQueryParams,
  resolveCatalogPageSize,
} from "@/features/site/catalog/catalogHelpers";
import { SiteCatalogView } from "@/features/site/SiteCatalogView";
import { annotateVouchersNewUserOnly } from "@/features/site/pdpVoucherHelpers";
import {
  fetchPublishedSiteTemplateByHost,
  loadSiteContext,
} from "@/features/site/siteContext.server";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ host: string }>;
  searchParams: Promise<{
    cat?: string;
    category?: string;
    q?: string;
    sort?: string;
    min_price?: string;
    max_price?: string;
    min_rating_x100?: string;
    page?: string;
  }>;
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
    pageTitle: "Sản phẩm",
    description: `Danh sách sản phẩm của ${ctx.brandName}.`,
    siteOrigin: ctx.siteOrigin,
    pathname: "/products",
  });
}

export default async function SubdomainSiteProductsPage({ params, searchParams }: PageProps) {
  const [{ host }, sp] = await Promise.all([params, searchParams]);
  const decodedHost = decodeURIComponent(host);
  const record = await fetchPublishedSiteTemplateByHost(decodedHost);
  if (!record) notFound();

  const { payload, templateConfig } = record;
  const catalogConfig = templateConfig.pages.catalog;
  const brandName = templateConfig.theme.brand_name?.trim() || payload.shop.name;
  const pageSize = resolveCatalogPageSize(catalogConfig.layout, catalogConfig.columns);

  const parsed = parseCatalogQueryParams({
    cat: sp.cat || sp.category,
    q: sp.q,
    sort: sp.sort,
    min_price: sp.min_price,
    max_price: sp.max_price,
    min_rating_x100: sp.min_rating_x100,
    page: sp.page,
    page_size: String(pageSize),
  });
  const query = parsed.ok
    ? parsed.value
    : {
        cat: (sp.cat || sp.category || "").trim(),
        q: (sp.q || "").trim(),
        sort: "newest" as const,
        page: 1,
        pageSize,
      };

  const hasExtraSections = (catalogConfig.sections?.length ?? 0) > 0;
  const [catalogPage, vouchersRes] = await Promise.all([
    loadShopCatalogPage(payload.shop, {
      cat: query.cat,
      q: query.q,
      minPrice: query.minPrice,
      maxPrice: query.maxPrice,
      minRatingX100: query.minRatingX100,
      sort: query.sort,
      page: query.page,
      pageSize,
      upToPage: true,
      includeMeta: true,
    }),
    hasExtraSections
      ? gw<{ vouchers?: GwVoucher[] | null }>("/api/v1/vouchers", {
          auth: "none",
          query: {
            shop_id: payload.site.shop_id,
            scope: "SHOP",
            sales_channel: STOREFRONT_CHANNEL,
            storefront_shop_id: payload.site.shop_id,
          },
        }).catch(() => ({ vouchers: [] }))
      : Promise.resolve({ vouchers: [] as GwVoucher[] }),
  ]);

  let vouchers: Voucher[] = [];
  if (hasExtraSections && (vouchersRes.vouchers?.length ?? 0) > 0) {
    const gwShop: GwShop = {
      id: payload.shop.id,
      name: payload.shop.name,
      description: payload.shop.description,
      status: payload.shop.status ?? "ACTIVE",
    };
    const shopProfile = mergeShops([gwShop], SHOPS)[0] ?? null;
    const shopIdByBackend = new Map<string, string>();
    const catalogShopKey = shopProfile?.id ?? payload.shop.id;
    shopIdByBackend.set(payload.shop.id, catalogShopKey);
    const rawVouchers = (vouchersRes.vouchers ?? []).filter(
      (v) =>
        String(v.scope ?? "").toUpperCase() === "SHOP" &&
        v.shop_id === payload.shop.id &&
        v.is_active !== false
    );
    vouchers = annotateVouchersNewUserOnly(
      mergeVouchers(rawVouchers, VOUCHERS, shopIdByBackend, new Set([catalogShopKey])).filter(
        (v) => v.scope === "shop" && v.shopId === catalogShopKey
      ),
      rawVouchers
    );
  }

  return (
    <SiteCatalogView
      brandName={brandName}
      products={catalogPage.items}
      categories={catalogPage.categories}
      initialCategory={query.cat}
      initialQuery={query.q}
      initialMinPrice={query.minPrice}
      initialMaxPrice={query.maxPrice}
      initialMinRatingX100={query.minRatingX100}
      initialSort={query.sort}
      initialPage={catalogPage.page}
      initialTotal={catalogPage.total}
      initialHasMore={catalogPage.hasMore}
      initialCategoryCounts={catalogPage.categoryCounts}
      totalShopProducts={catalogPage.totalShopProducts}
      initialRatingFilterUnavailable={catalogPage.ratingFilterUnavailable}
      serverPaged
      pageConfig={catalogConfig}
      templateConfig={templateConfig}
      shop={payload.shop}
      vouchers={vouchers}
    />
  );
}
