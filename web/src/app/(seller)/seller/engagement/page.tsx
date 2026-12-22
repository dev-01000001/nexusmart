import React from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { NOTIFICATION_PAGE_SIZE, loadNextNotifications } from "@/features/seller/sellerReturns";
import { loadSellerProducts, requireSellerPage } from "@/features/seller/sellerServer";
import { resolveLegacyInteractionTab } from "@/features/seller/sellerValidation";
import SellerInteractionClient, { type SellerNotificationList } from "./SellerInteractionClient";
import { getInteractionPageTitle, resolveInteractionTabParam } from "./reviewTabHelpers";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const sp = await searchParams;
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab = resolveInteractionTabParam(rawTab);
  return {
    title: getInteractionPageTitle(tab),
  };
}

async function loadInitialNotifications(): Promise<{
  list: SellerNotificationList;
  error: string | null;
}> {
  try {
    const list = await loadNextNotifications([], (page) =>
      gw<unknown>("/api/v1/notifications", { query: { page, page_size: NOTIFICATION_PAGE_SIZE } })
    );
    return { list, error: null };
  } catch (err) {
    const message =
      err instanceof GatewayError ? SAFE_MESSAGES[err.kind] : SAFE_MESSAGES.unavailable;
    return { list: { items: [], unreadCount: 0, total: 0, hasMore: false }, error: message };
  }
}

export default async function SellerInteractionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSellerPage();

  const sp = await searchParams;
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const rawSelected = Array.isArray(sp.selected) ? sp.selected[0] : sp.selected;
  const rawStatus = Array.isArray(sp.status) ? sp.status[0] : sp.status;

  const resolution = resolveLegacyInteractionTab(rawTab, {
    selected: rawSelected,
    status: rawStatus,
  });
  if (resolution.kind === "redirect") {
    redirect(resolution.href);
  }

  const [productsRes, notifRes] = await Promise.all([
    loadSellerProducts(100),
    loadInitialNotifications(),
  ]);

  return (
    <SellerInteractionClient
      initialTab={resolution.tab}
      products={productsRes.data?.items ?? []}
      productsError={productsRes.error}
      initialNotifications={notifRes.list}
      notificationsError={notifRes.error}
    />
  );
}
