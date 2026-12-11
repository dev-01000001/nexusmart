import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { loadSellerSitePagesWithErrorServer } from "@/lib/server/sitePages";
import { requireSellerPage } from "@/features/seller/sellerServer";
import { SellerSitePagesListClient } from "@/features/seller/site/pages/SellerSitePagesListClient";
import { loadSellerSiteServer } from "@/features/seller/site/siteServer";
import { buildPublicSiteUrl } from "@/features/seller/site/siteSummary";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Trang nội dung",
};

export default async function SellerSitePagesListPage() {
  await requireSellerPage();

  const [siteRes, pagesRes, h] = await Promise.all([
    loadSellerSiteServer(),
    loadSellerSitePagesWithErrorServer(50),
    headers(),
  ]);

  const requestHost = resolveRequestHost(h, "");
  const requestProto = resolveRequestProto(h, `http://${requestHost || "localhost"}`);
  const publicSiteOrigin = siteRes.site?.primary_host
    ? buildPublicSiteUrl(siteRes.site.primary_host, requestHost, requestProto)
    : "";

  return (
    <SellerSitePagesListClient
      initialPages={pagesRes.pages}
      site={siteRes.site}
      publicSiteOrigin={publicSiteOrigin}
      loadError={siteRes.error || pagesRes.error}
    />
  );
}
