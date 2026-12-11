import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { loadSellerSitePageByIdServer } from "@/lib/server/sitePages";
import { requireSellerPage } from "@/features/seller/sellerServer";
import { SellerSitePageEditorClient } from "@/features/seller/site/pages/SellerSitePageEditorClient";
import { loadSellerSiteServer } from "@/features/seller/site/siteServer";
import { buildPublicSiteUrl } from "@/features/seller/site/siteSummary";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Chỉnh sửa trang nội dung",
};

interface EditSitePageProps {
  params: Promise<{ id: string }>;
}

export default async function SellerSiteEditPage({ params }: EditSitePageProps) {
  await requireSellerPage();
  const { id } = await params;

  const [siteRes, pageRes, h] = await Promise.all([
    loadSellerSiteServer(),
    loadSellerSitePageByIdServer(id),
    headers(),
  ]);

  if (!pageRes.error && !pageRes.page) {
    notFound();
  }

  const requestHost = resolveRequestHost(h, "");
  const requestProto = resolveRequestProto(h, `http://${requestHost || "localhost"}`);
  const publicSiteOrigin = siteRes.site?.primary_host
    ? buildPublicSiteUrl(siteRes.site.primary_host, requestHost, requestProto)
    : "";

  return (
    <SellerSitePageEditorClient
      mode="edit"
      initialPage={pageRes.page}
      site={siteRes.site}
      publicSiteOrigin={publicSiteOrigin}
      loadError={siteRes.error || pageRes.error}
    />
  );
}
