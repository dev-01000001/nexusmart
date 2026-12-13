import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { ErrorState } from "@/components/app";
import { UiScope } from "@/components/ui/ui-scope";
import { getSiteRootDomain } from "@/lib/server/config";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import {
  isCurrentAccessTokenStale,
  resolveProtectedLayoutMetadata,
  SELLER_PORTAL_ROLES,
  type Session,
} from "@/lib/server/session";
import { SellerShell } from "@/features/seller/SellerShell";
import { SellerSessionSync } from "@/features/seller/shell/SellerSessionSync";
import {
  loadMyShop,
  loadSellerShell,
  requireSellerPortalSession,
} from "@/features/seller/sellerServer";
import { mapSellerShellResponse } from "@/features/seller/sellerShellData";
import { summarizeSellerSite } from "@/features/seller/site/siteSummary";

export const dynamic = "force-dynamic";

const SELLER_LAYOUT_METADATA: Metadata = {
  title: {
    default: "Kênh Người Bán",
    template: "%s · Kênh Người Bán · NexusMart",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return resolveProtectedLayoutMetadata(SELLER_PORTAL_ROLES, SELLER_LAYOUT_METADATA);
}

export default async function SellerLayout({ children }: { children: React.ReactNode }) {
  let session: Session;
  try {
    session = await requireSellerPortalSession("/seller");
  } catch (err) {
    if (err instanceof GatewayError) {
      return (
        <UiScope className="flex min-h-svh items-center justify-center bg-background p-6 text-sm text-foreground">
          <main className="w-full max-w-md">
            <ErrorState
              headingAs="h1"
              title="Không thể xác minh phiên người bán"
              description={SAFE_MESSAGES[err.kind]}
              retryHref="/seller"
            />
          </main>
        </UiScope>
      );
    }
    throw err;
  }
  const hasActiveSellerShop = session.user.role === "seller" && Boolean(session.user.shopId);

  if (!hasActiveSellerShop) {
    const myShopRes = await loadMyShop();
    if (await isCurrentAccessTokenStale(session.user, myShopRes.data?.status)) {
      return (
        <UiScope className="min-h-svh bg-background text-sm text-foreground">
          <SellerSessionSync userId={session.user.id} shopName={myShopRes.data?.name} />
        </UiScope>
      );
    }
    const fallbackSite = summarizeSellerSite(null, null, null);
    return (
      <SellerShell
        user={session.user}
        shop={myShopRes.data}
        shopLoadError={myShopRes.error}
        pendingOrdersCount={0}
        pendingReturnsCount={0}
        unreadChatCount={0}
        unreadNotificationsCount={0}
        site={fallbackSite}
      >
        {children}
      </SellerShell>
    );
  }

  if (await isCurrentAccessTokenStale(session.user, "ACTIVE")) {
    const myShopRes = await loadMyShop();
    return (
      <UiScope className="min-h-svh bg-background text-sm text-foreground">
        <SellerSessionSync userId={session.user.id} shopName={myShopRes.data?.name} />
      </UiScope>
    );
  }

  const [shellRes, h] = await Promise.all([loadSellerShell(), headers()]);
  const rawHost = resolveRequestHost(h, "");
  const proto = resolveRequestProto(h, `http://${rawHost || "localhost"}`);
  const shellData = mapSellerShellResponse(shellRes.data, {
    rootDomain: getSiteRootDomain(),
    requestHost: rawHost,
    proto,
  });

  return (
    <SellerShell
      user={session.user}
      shop={shellData.shop}
      shopLoadError={shellRes.error}
      shellDegraded={shellRes.data?.degraded}
      pendingOrdersCount={shellData.pendingOrdersCount}
      pendingReturnsCount={shellData.pendingReturnsCount}
      unreadChatCount={shellData.unreadChatCount}
      unreadNotificationsCount={shellData.unreadNotificationsCount}
      site={shellData.site}
    >
      {children}
    </SellerShell>
  );
}
