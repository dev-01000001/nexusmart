import React from "react";
import type { Metadata } from "next";
import { ErrorState, PageHeader } from "@/components/app";
import { formatVnDateOffset } from "@/lib/format";
import { loadSellerSiteDomainsServer } from "@/lib/server/domains";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { SellerOverviewClient } from "@/features/seller/SellerOverviewClient";
import { SellerShopOnboarding } from "@/features/seller/SellerShopOnboarding";
import {
  DEFAULT_SHOP_LOOKUP_ERROR,
  resolveSellerShopState,
} from "@/features/seller/shell/sellerShopState";
import {
  loadMyShop,
  loadSellerAddresses,
  loadSellerBalance,
  loadSellerBankAccount,
  loadSellerOrders,
  loadSellerPendingReturnsCount,
  loadSellerProducts,
  loadSellerReport,
  requireSellerPortalSession,
} from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tổng quan",
};

function firstParam(raw: string | string[] | undefined): string {
  return (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
}

export default async function SellerOverviewPage({
  searchParams,
}: {
  searchParams?: Promise<{
    approved?: string | string[];
    name?: string | string[];
    ten?: string | string[];
  }>;
}) {
  const sp = await (searchParams ??
    Promise.resolve<{
      approved?: string | string[];
      name?: string | string[];
      ten?: string | string[];
    }>({}));
  const suggestedShopName = (firstParam(sp.name) || firstParam(sp.ten)).slice(0, 64);
  const returnPath = suggestedShopName
    ? `/seller?name=${encodeURIComponent(suggestedShopName)}`
    : "/seller";

  const session = await requireSellerPortalSession(returnPath);

  const myShopRes = await loadMyShop();
  const shop = myShopRes.data;
  const shopState = resolveSellerShopState({
    userRole: session.user.role,
    sessionShopId: session.user.shopId,
    shop,
    loadError: myShopRes.error,
  });

  if (shopState.state === "transient_error") {
    return (
      <div className="space-y-4">
        <PageHeader title="Tổng quan" />
        <ErrorState
          title="Không thể tải thông tin cửa hàng"
          description={shopState.errorMessage ?? DEFAULT_SHOP_LOOKUP_ERROR}
          retryHref={returnPath}
        />
      </div>
    );
  }

  const justApproved = firstParam(sp.approved) === "1" && shop?.status === "ACTIVE";
  const needsOnboarding = justApproved || shopState.showOnboarding;

  if (needsOnboarding) {
    const addressesRes = justApproved
      ? { data: [] as Awaited<ReturnType<typeof loadSellerAddresses>>["data"] }
      : await loadSellerAddresses();
    return (
      <SellerSuspense>
        <SellerShopOnboarding
          user={session.user}
          initialShop={shop}
          initialAddresses={addressesRes.data ?? []}
          initialShopName={suggestedShopName}
        />
      </SellerSuspense>
    );
  }

  const defaultFrom = formatVnDateOffset(-29);
  const defaultTo = formatVnDateOffset(0);

  const [
    ordersRes,
    productsRes,
    balanceRes,
    reportRes,
    pendingReturnsCount,
    bankAccountRes,
    domainsRes,
  ] = await Promise.all([
    loadSellerOrders(100, 1, true),
    loadSellerProducts(100),
    loadSellerBalance(),
    loadSellerReport(defaultFrom, defaultTo, 10),
    loadSellerPendingReturnsCount(),
    loadSellerBankAccount(),
    loadSellerSiteDomainsServer(),
  ]);

  const loadError = ordersRes.error ?? productsRes.error;
  const productsTotal = productsRes.data?.total ?? productsRes.data?.items?.length ?? 0;

  return (
    <SellerSuspense>
      <SellerOverviewClient
        initialOrders={ordersRes.data?.items ?? []}
        initialOrderStatusCounts={ordersRes.data?.status_counts ?? null}
        ordersTotal={ordersRes.data?.total}
        initialProducts={productsRes.data?.items ?? []}
        productsTotal={productsTotal}
        productsError={productsRes.error}
        initialBalance={balanceRes.data}
        balanceError={balanceRes.error}
        initialBankAccount={bankAccountRes.data}
        bankAccountError={bankAccountRes.error}
        initialDomains={domainsRes.domains}
        domainsError={domainsRes.error}
        initialReport={reportRes.data}
        initialReportError={reportRes.error}
        initialFromDate={defaultFrom}
        initialToDate={defaultTo}
        pendingReturnsCount={pendingReturnsCount}
        loadError={loadError}
      />
    </SellerSuspense>
  );
}
