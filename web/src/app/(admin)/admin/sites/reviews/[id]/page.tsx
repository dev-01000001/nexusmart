import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ErrorState, PageHeader } from "@/components/app";
import { roleHasCapability } from "@/lib/admin-rbac";
import { APP_ORIGINS } from "@/lib/server/config";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { loadShopSiteRenderData } from "@/lib/server/sites";
import { deriveMarketplaceOrigin } from "@/lib/site/host";
import type { SitePublicShopDTO } from "@/lib/site/types";
import { parseEntityId } from "@/features/admin/AdminConfigValidators";
import {
  AdminSiteReviewDetail,
  type SiteReviewContent,
} from "@/features/admin/sites/AdminSiteReviewDetail";
import { guardAdminSitesPage } from "@/features/admin/sites/AdminSitesGuard";
import {
  loadAdminSiteByShop,
  loadSiteReviewDetail,
} from "@/features/admin/sites/adminSiteReviewsServer";
import { createDefaultTemplateConfig } from "@/features/seller/site/siteEditorUtils";
import { getSiteRootDomain } from "@/features/seller/site/siteServer";
import { loadShopHasFlashSale } from "@/features/site/siteFlashNav.server";
import type { SiteTemplateConfig } from "@/features/site/templateTypes";
import { normalizeSiteTemplateConfig } from "@/features/site/templateValidator";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Yêu cầu duyệt website",
  robots: { index: false, follow: false },
};

export default async function AdminSiteReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseEntityId((await params).id);
  if (!id) notFound();
  const path = `/admin/sites/reviews/${id}`;
  const guard = await guardAdminSitesPage("Yêu cầu duyệt website", path);
  if (guard.denied) return guard.denied;

  const res = await loadSiteReviewDetail(id);
  if (!res) notFound();
  if (res.error !== null) {
    return (
      <div className="space-y-5">
        <PageHeader title="Yêu cầu duyệt website" backHref="/admin/sites/reviews" />
        <ErrorState title="Không thể tải yêu cầu duyệt" description={res.error} retryHref={path} />
      </div>
    );
  }

  const { review, snapshot, live, decisions } = res.data;
  const shop: SitePublicShopDTO = {
    id: review.shop_id,
    name: review.shop_name || review.subdomain || "Cửa hàng",
    description: "",
    status: "ACTIVE",
  };
  const [site, renderData, hasFlashSale, h] = await Promise.all([
    loadAdminSiteByShop(review.shop_id).catch(() => null),
    loadShopSiteRenderData(shop, { uncached: true }),
    loadShopHasFlashSale(review.shop_id),
    headers(),
  ]);
  const rootDomain = getSiteRootDomain();
  const rawHost = resolveRequestHost(h, rootDomain);
  const platformOrigin = deriveMarketplaceOrigin({
    rawHost,
    proto: resolveRequestProto(h, `http://${rawHost}`),
    rootDomain,
    appOrigin: APP_ORIGINS[0] || "",
  });

  // A content page has no theme of its own: it is shown inside the site as visitors see it today.
  const siteConfig: SiteTemplateConfig =
    site?.published_config ?? site?.draft_config ?? createDefaultTemplateConfig(shop.name);

  const toContent = (raw: unknown): SiteReviewContent | null => {
    if (!raw || typeof raw !== "object") return null;
    if (review.kind === "PAGE") {
      const page = raw as Record<string, unknown>;
      const text = (key: string) => (typeof page[key] === "string" ? (page[key] as string) : "");
      return {
        config: siteConfig,
        page: {
          title: text("title"),
          blocks: Array.isArray(page.blocks) ? page.blocks : [],
        },
        metaTitle: text("meta_title"),
        metaDescription: text("meta_description"),
      };
    }
    const config = normalizeSiteTemplateConfig(raw, shop.name);
    return (
      config && {
        config,
        page: null,
        metaTitle: config.seo?.meta_title ?? "",
        metaDescription: config.seo?.meta_description ?? "",
      }
    );
  };

  return (
    <AdminSiteReviewDetail
      review={review}
      decisions={decisions}
      pending={toContent(snapshot)}
      live={toContent(live)}
      currentUserId={guard.session.user.id}
      canDecide={roleHasCapability(guard.session.user.role, "sites.review")}
      siteSuspended={site?.status === "SUSPENDED"}
      shop={shop}
      products={renderData.products}
      categories={renderData.categories}
      vouchers={renderData.vouchers}
      hasFlashSale={hasFlashSale}
      platformOrigin={platformOrigin}
    />
  );
}
