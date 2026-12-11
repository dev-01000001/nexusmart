import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { loadSellerSitePagesServer } from "@/lib/server/sitePages";
import { requireSellerPage } from "@/features/seller/sellerServer";
import { SellerSitePageEditorClient } from "@/features/seller/site/pages/SellerSitePageEditorClient";
import { isSystemPageSlug, type SystemPageSlug } from "@/features/seller/site/pages/pageBlockUtils";
import { loadSellerSiteServer } from "@/features/seller/site/siteServer";
import { buildPublicSiteUrl } from "@/features/seller/site/siteSummary";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tạo trang nội dung",
};

interface NewSitePageProps {
  searchParams?: Promise<{ system?: string | string[] }>;
}

export default async function SellerSiteNewPage({ searchParams }: NewSitePageProps) {
  await requireSellerPage();

  const [siteRes, sp, h] = await Promise.all([
    loadSellerSiteServer(),
    searchParams ?? Promise.resolve<{ system?: string | string[] }>({}),
    headers(),
  ]);

  const rawSystem = Array.isArray(sp.system) ? sp.system[0] : sp.system;
  const normalizedSystem = (rawSystem ?? "").trim().toLowerCase();
  const systemSlug: SystemPageSlug | null = isSystemPageSlug(normalizedSystem)
    ? normalizedSystem
    : null;

  if (systemSlug) {
    const existingPages = await loadSellerSitePagesServer();
    const existing = existingPages.find((p) => p.slug === systemSlug);
    if (existing) {
      redirect(`/seller/site/pages/${existing.id}`);
    }
  }

  const requestHost = resolveRequestHost(h, "");
  const requestProto = resolveRequestProto(h, `http://${requestHost || "localhost"}`);
  const publicSiteOrigin = siteRes.site?.primary_host
    ? buildPublicSiteUrl(siteRes.site.primary_host, requestHost, requestProto)
    : "";

  return (
    <SellerSitePageEditorClient
      mode="create"
      initialPage={null}
      systemSlug={systemSlug}
      site={siteRes.site}
      publicSiteOrigin={publicSiteOrigin}
      loadError={siteRes.error}
    />
  );
}
