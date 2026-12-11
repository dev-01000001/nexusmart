import React from "react";
import type { Metadata } from "next";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { SellerCustomerDetailClient } from "@/features/seller/customers/SellerCustomerDetailClient";
import { loadSellerCustomerById } from "@/features/seller/customers/customerServer";
import {
  SELLER_CUSTOMER_ORDERS_PAGE_SIZE,
  parsePageQuery,
} from "@/features/seller/customers/customerUtils";
import { requireSellerPage } from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Hồ sơ khách hàng",
};

function firstParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val[0] ?? "";
  return val ?? "";
}

export default async function SellerCustomerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ buyerId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSellerPage();
  const { buyerId } = await params;
  const sp = (await searchParams) ?? {};

  const ordersPageRes = parsePageQuery(firstParam(sp.orders_page), 1);
  const ordersPage = ordersPageRes.ok ? ordersPageRes.value : 1;

  const res = await loadSellerCustomerById(
    buyerId,
    session.user.shopId,
    ordersPage,
    SELLER_CUSTOMER_ORDERS_PAGE_SIZE
  );

  return (
    <SellerSuspense>
      <SellerCustomerDetailClient
        buyerId={buyerId}
        initialCustomer={res.data?.customer ?? null}
        initialOrders={res.data?.orders ?? []}
        initialOrdersPage={res.data?.orders_page ?? ordersPage}
        initialOrdersTotal={res.data?.orders_total ?? 0}
        loadError={res.error}
      />
    </SellerSuspense>
  );
}
