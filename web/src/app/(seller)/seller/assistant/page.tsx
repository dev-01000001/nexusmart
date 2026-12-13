import React from "react";
import type { Metadata } from "next";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { loadSellerShop, requireSellerPage } from "@/features/seller/sellerServer";
import { loadSellerSiteSummaryServer } from "@/features/seller/site/siteServer";
import {
  SellerAssistantClient,
  type SellerAssistantTab,
} from "@/features/seller/assistant/SellerAssistantClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Trợ lý AI",
};

function resolveTabQuery(rawTab: string | undefined): SellerAssistantTab {
  switch ((rawTab ?? "").trim().toLowerCase()) {
    case "conversations":
      return "conversations";
    case "reports":
      return "reports";
    case "settings":
    default:
      return "settings";
  }
}

interface SellerAssistantPageProps {
  searchParams?: Promise<{ tab?: string | string[] }>;
}

export default async function SellerAssistantPage({ searchParams }: SellerAssistantPageProps) {
  const [session, shopRes, site, sp] = await Promise.all([
    requireSellerPage(),
    loadSellerShop(),
    loadSellerSiteSummaryServer(),
    searchParams ?? Promise.resolve<{ tab?: string | string[] }>({}),
  ]);

  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const initialTab = resolveTabQuery(rawTab);

  return (
    <SellerSuspense>
      <SellerAssistantClient
        initialTab={initialTab}
        shopId={session.user.shopId}
        shopName={shopRes.data?.name || "Cửa hàng"}
        previewSiteUrl={site.url}
      />
    </SellerSuspense>
  );
}
