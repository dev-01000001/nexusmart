import React from "react";
import type { Metadata } from "next";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { SellerCustomersClient } from "@/features/seller/customers/SellerCustomersClient";
import { loadSellerCustomers } from "@/features/seller/customers/customerServer";
import {
  SELLER_CUSTOMERS_PAGE_SIZE,
  normalizeCustomerSortBy,
  normalizeCustomerTag,
  parseNonNegativeIntQuery,
  parsePageQuery,
  validateCustomerKeyword,
} from "@/features/seller/customers/customerUtils";
import { requireSellerPage } from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Danh sách khách hàng",
};

function firstParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val[0] ?? "";
  return val ?? "";
}

export default async function SellerCustomersPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSellerPage();
  const sp = (await searchParams) ?? {};

  const rawKeyword = firstParam(sp.keyword);
  const kwRes = validateCustomerKeyword(rawKeyword);
  const keyword = kwRes.ok ? kwRes.value : "";

  const rawTag = firstParam(sp.tag);
  const tagRes = rawTag.trim() ? normalizeCustomerTag(rawTag) : null;
  const tag = tagRes && tagRes.ok ? tagRes.value : "";

  const minSpentRes = parseNonNegativeIntQuery(firstParam(sp.min_spent_vnd));
  const minSpentVnd = minSpentRes.ok ? minSpentRes.value : undefined;

  const minOrdersRes = parseNonNegativeIntQuery(firstParam(sp.min_orders), 2_147_483_647);
  const minOrders = minOrdersRes.ok ? minOrdersRes.value : undefined;

  const sortBy = normalizeCustomerSortBy(firstParam(sp.sort_by));

  const pageRes = parsePageQuery(firstParam(sp.page), 1);
  const page = pageRes.ok ? pageRes.value : 1;

  const res = await loadSellerCustomers({
    keyword,
    tag,
    minSpentVnd,
    minOrders,
    sortBy,
    page,
    pageSize: SELLER_CUSTOMERS_PAGE_SIZE,
  });

  return (
    <SellerSuspense>
      <SellerCustomersClient
        initialItems={res.data?.items ?? []}
        initialTotal={res.data?.total ?? 0}
        initialAvailableTags={res.data?.available_tags ?? []}
        initialPage={res.data?.page ?? page}
        initialKeyword={keyword}
        initialTag={tag}
        initialMinSpent={minSpentVnd !== undefined && minSpentVnd > 0 ? String(minSpentVnd) : ""}
        initialMinOrders={minOrders !== undefined && minOrders > 0 ? String(minOrders) : ""}
        initialSortBy={sortBy}
        loadError={res.error}
      />
    </SellerSuspense>
  );
}
