import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { roleHasAnyCapability, roleHasCapability } from "@/lib/admin-rbac";
import { gw } from "@/lib/server/gateway";
import { requireSession } from "@/lib/server/session";
import type { GatewayCategory, GatewayVoucher, PaginatedResponse } from "@/lib/gateway-types";
import type {
  GwAdminFlashSaleExtended,
  GwAdminFlashSaleItemExtended,
  GwAdminShop,
} from "@/features/admin/adminApiTypes";
import {
  loadAdminFlashSaleItems,
  loadAdminFlashSaleWindows,
  mergeFlashSaleItems,
} from "@/features/admin/AdminFlashSaleHelpers";
import { enrichAdminFlashSaleItemsServer } from "@/features/admin/adminFlashSaleServer";
import AdminFlashSaleClient from "./AdminFlashSaleClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Flash Sale",
};

export default async function AdminFlashSalePage() {
  const session = await requireSession("/admin/flash-sale");
  const role = session.user.role;
  if (!roleHasAnyCapability(role, ["flash_sales.read", "flash_sales.items.approve"])) {
    notFound();
  }

  const canReadFlashSales = roleHasCapability(role, "flash_sales.read");
  const canReadShops = roleHasCapability(role, "shops.read");
  const canReadVouchers = roleHasCapability(role, "vouchers.read");

  const [flashSalesRes, flashItemsRes, shopsRes, categoriesRes, vouchersRes] = await Promise.all([
    canReadFlashSales
      ? loadAdminFlashSaleWindows((page, pageSize) =>
          gw<PaginatedResponse<GwAdminFlashSaleExtended>>("/api/v1/admin/flash-sales", {
            query: { page, page_size: pageSize },
          })
        )
          .then((d) => ({ items: d.items, total: d.total, error: null as string | null }))
          .catch(() => ({
            items: [] as GwAdminFlashSaleExtended[],
            total: 0,
            error: "Không thể tải danh sách khung giờ Flash Sale. Vui lòng thử lại.",
          }))
      : Promise.resolve({
          items: [] as GwAdminFlashSaleExtended[],
          total: 0,
          error: null as string | null,
        }),
    canReadFlashSales
      ? loadAdminFlashSaleItems(({ status, page, pageSize }) =>
          gw<PaginatedResponse<GwAdminFlashSaleItemExtended>>("/api/v1/admin/flash-sale-items", {
            query: { status, page, page_size: pageSize },
          })
        )
      : Promise.resolve({
          items: [] as GwAdminFlashSaleItemExtended[],
          meta: { loadedCount: 0, totalCount: 0, unloadedCount: 0, pendingUnloadedCount: 0 },
          error: null as string | null,
        }),
    canReadShops
      ? gw<PaginatedResponse<GwAdminShop>>("/api/v1/admin/shops", {
          query: { page: 1, page_size: 100 },
        }).catch(() => null)
      : Promise.resolve(null),
    gw<{ categories?: GatewayCategory[] }>("/api/v1/categories", { auth: "none" }).catch(
      () => null
    ),
    canReadVouchers
      ? gw<{ vouchers?: GatewayVoucher[] }>("/api/v1/admin/vouchers", {
          query: { include_inactive: "true" },
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const mergedFlashSales = mergeFlashSaleItems(flashSalesRes.items, flashItemsRes.items);
  const allMergedItems = mergedFlashSales.flatMap((fs) => fs.items ?? []);
  const enrichedFlashItems =
    allMergedItems.length > 0
      ? await enrichAdminFlashSaleItemsServer(allMergedItems)
      : allMergedItems;
  const initialFlashSales =
    enrichedFlashItems.length > 0
      ? mergeFlashSaleItems(mergedFlashSales, enrichedFlashItems)
      : mergedFlashSales;

  const shopNames: Record<string, string> = {};
  for (const shop of shopsRes?.items ?? []) {
    shopNames[shop.id] = shop.name;
  }

  return (
    <AdminFlashSaleClient
      initialFlashSales={initialFlashSales}
      initialFlashSalesTotal={flashSalesRes.total}
      shopNames={shopNames}
      categories={categoriesRes?.categories ?? []}
      initialVouchers={vouchersRes?.vouchers ?? []}
      loadError={flashSalesRes.error}
      initialItemsError={flashItemsRes.error}
      initialItemsMeta={flashItemsRes.meta}
      serverNowMs={Date.now()}
    />
  );
}
