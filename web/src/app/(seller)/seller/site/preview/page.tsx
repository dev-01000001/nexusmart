import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { LayoutTemplate } from "lucide-react";
import { EmptyState, ErrorState, PageHeader } from "@/components/app";
import { Button } from "@/components/ui/button";
import { APP_ORIGINS } from "@/lib/server/config";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { loadShopSiteRenderData } from "@/lib/server/sites";
import { deriveMarketplaceOrigin } from "@/lib/site/host";
import type { SitePublicShopDTO } from "@/lib/site/types";
import type { TemplatePageKey } from "@/features/site/templateTypes";
import { loadShopHasFlashSale } from "@/features/site/siteFlashNav.server";
import { requireSellerPage } from "@/features/seller/sellerServer";
import { loadSellerSiteServer } from "@/features/seller/site/siteServer";
import {
  createDefaultTemplateConfig,
  getSiteStatusMeta,
} from "@/features/seller/site/siteEditorUtils";
import { SiteDraftPreviewClient } from "@/features/seller/site/SiteDraftPreviewClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Xem trước",
  robots: {
    index: false,
    follow: false,
  },
};

const VALID_VIEWS = new Set<TemplatePageKey>(["home", "catalog", "pdp", "cart", "info"]);

interface SellerSiteDraftPreviewPageProps {
  searchParams?: Promise<{ view?: string | string[] }>;
}

export default async function SellerSiteDraftPreviewPage({
  searchParams,
}: SellerSiteDraftPreviewPageProps) {
  // Strictly server-protected: only the authenticated shop owner can view their own shop's draft.
  // Never reads or accepts any `shop_id` query parameter.
  const session = await requireSellerPage();
  const [siteRes, sp] = await Promise.all([
    loadSellerSiteServer(),
    searchParams ?? Promise.resolve<{ view?: string | string[] }>({}),
  ]);

  const rawView = Array.isArray(sp.view) ? sp.view[0] : sp.view;
  const activeView: TemplatePageKey =
    rawView && VALID_VIEWS.has(rawView as TemplatePageKey) ? (rawView as TemplatePageKey) : "home";

  if (siteRes.error) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Xem trước bản nháp"
          backHref="/seller/site"
          subtitle="Chế độ xem trước bản nháp, chưa hiển thị công khai."
          primaryAction={
            <Button variant="outline" size="sm" asChild>
              <Link href="/seller/site">Quay lại Thiết kế website</Link>
            </Button>
          }
        />
        <ErrorState
          title="Không thể tải bản nháp website"
          description={siteRes.error}
          retryHref="/seller/site"
        />
      </div>
    );
  }

  const { site, shop, rootDomain } = siteRes;

  // Defense in depth: ensure returned site strictly matches authenticated seller's shop_id.
  if (!site || !session.user.shopId || site.shop_id !== session.user.shopId) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Xem trước bản nháp"
          backHref="/seller/site"
          subtitle="Chế độ xem trước bản nháp, chưa hiển thị công khai."
          primaryAction={
            <Button variant="outline" size="sm" asChild>
              <Link href="/seller/site">Quay lại Thiết kế website</Link>
            </Button>
          }
        />
        <EmptyState
          icon={LayoutTemplate}
          title="Chưa có bản nháp website"
          description="Thiết lập mẫu giao diện, tên miền phụ, bảng màu và chọn Lưu nháp trong mục Thiết kế website trước khi xem trước."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/site">Mở trình chỉnh sửa giao diện</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const shopName = shop?.name || site.shop_name || "Tên cửa hàng";
  const publicShop: SitePublicShopDTO = {
    id: site.shop_id,
    name: shopName,
    description: shop?.description || "",
    status: shop?.status || "ACTIVE",
  };

  const draftConfig = site.draft_config ?? createDefaultTemplateConfig(shopName, shop?.description);
  const [renderData, hasFlashSale] = await Promise.all([
    loadShopSiteRenderData(publicShop, { uncached: true }),
    loadShopHasFlashSale(session.user.shopId),
  ]);

  const hdrs = await headers();
  const rawHost = resolveRequestHost(hdrs, `${rootDomain}`);
  const proto = resolveRequestProto(hdrs, `http://${rawHost}`);
  const platformOrigin = deriveMarketplaceOrigin({
    rawHost,
    proto,
    rootDomain,
    appOrigin: APP_ORIGINS[0] || "",
  });

  const statusMeta = getSiteStatusMeta(site.status);
  const hostDisplay = site.primary_host || `${site.subdomain}.${rootDomain}`;

  return (
    <SiteDraftPreviewClient
      status={site.status}
      statusLabel={statusMeta.label}
      hostDisplay={hostDisplay}
      activeView={activeView}
      draftConfig={draftConfig}
      shop={publicShop}
      products={renderData.products}
      categories={renderData.categories}
      vouchers={renderData.vouchers}
      platformOrigin={platformOrigin}
      hasFlashSale={hasFlashSale}
    />
  );
}
