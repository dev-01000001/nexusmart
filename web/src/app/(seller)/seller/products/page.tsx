import React from "react";
import type { Metadata } from "next";
import {
  SELLER_PRODUCTS_PAGE_SIZE,
  deriveSellerProductTabCountsFromCompleteList,
  type SellerProductTabCounts,
} from "@/lib/a8-types";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { SellerProductsClient } from "@/features/seller/SellerProductsClient";
import {
  normalizeSellerProductFilterParam,
  normalizeSellerProductsSortBy,
} from "@/features/seller/SellerProductsHelpers";
import type { GwSellerProduct } from "@/features/seller/sellerApiTypes";
import {
  loadSellerCategories,
  loadSellerProductTabCounts,
  loadSellerProducts,
  requireSellerPage,
} from "@/features/seller/sellerServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sản phẩm",
};

function firstQueryValue(raw: string | string[] | undefined): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw) && typeof raw[0] === "string") return raw[0];
  return "";
}

async function loadFilteredInitialSellerProducts(input: {
  keyword: string;
  filter: ReturnType<typeof normalizeSellerProductFilterParam>;
  sortBy: ReturnType<typeof normalizeSellerProductsSortBy>;
}): Promise<{ data: { items: GwSellerProduct[]; total: number } | null; error: string | null }> {
  try {
    const res = await gw<{ items: GwSellerProduct[]; total: number }>("/api/v1/seller/products", {
      query: {
        page: 1,
        page_size: SELLER_PRODUCTS_PAGE_SIZE,
        keyword: input.keyword || undefined,
        low_stock: input.filter === "LOW_OOS" ? "true" : undefined,
        status: input.filter !== "all" && input.filter !== "LOW_OOS" ? input.filter : undefined,
        sort_by: input.sortBy !== "newest" ? input.sortBy : undefined,
      },
    });
    return {
      data: { items: res.items ?? [], total: res.total ?? 0 },
      error: null,
    };
  } catch (err) {
    const message =
      err instanceof GatewayError
        ? err.safeMessage || SAFE_MESSAGES[err.kind]
        : SAFE_MESSAGES.unavailable;
    return { data: null, error: message };
  }
}

export default async function SellerProductsPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSellerPage();

  const resolvedParams = props?.searchParams ? await props.searchParams : {};
  const initialQuery = firstQueryValue(resolvedParams.q).trim();
  const initialFilter = normalizeSellerProductFilterParam(firstQueryValue(resolvedParams.filter));
  const initialSort = normalizeSellerProductsSortBy(firstQueryValue(resolvedParams.sort));
  const isDefaultView = initialFilter === "all" && !initialQuery && initialSort === "newest";

  const [productsRes, categoriesRes, preloadedTabCounts] = await Promise.all([
    isDefaultView
      ? loadSellerProducts(SELLER_PRODUCTS_PAGE_SIZE, 1)
      : loadFilteredInitialSellerProducts({
          keyword: initialQuery,
          filter: initialFilter,
          sortBy: initialSort,
        }),
    loadSellerCategories(),
    isDefaultView ? Promise.resolve(undefined) : loadSellerProductTabCounts(),
  ]);

  const initialProducts = productsRes.data?.items ?? [];
  const initialTotal = productsRes.data?.total ?? 0;
  let initialTabCounts: SellerProductTabCounts | undefined = preloadedTabCounts;
  if (isDefaultView && !productsRes.error) {
    initialTabCounts =
      deriveSellerProductTabCountsFromCompleteList(initialProducts, initialTotal) ??
      (await loadSellerProductTabCounts(initialTotal));
  }

  return (
    <SellerSuspense>
      <SellerProductsClient
        initialProducts={initialProducts}
        initialTotal={initialTotal}
        initialTabCounts={initialTabCounts}
        initialFilter={initialFilter}
        initialQuery={initialQuery}
        initialSort={initialSort}
        categories={categoriesRes.data ?? []}
        loadError={productsRes.error}
      />
    </SellerSuspense>
  );
}
