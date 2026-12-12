import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ErrorState, PageHeader } from "@/components/app";
import { ADMIN_STAFF_ROLES, canAccessAdminPath, roleHasCapability } from "@/lib/admin-rbac";
import type { GatewayShop, PaginatedResponse } from "@/lib/gateway-types";
import { GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { requireRole, type Session } from "@/lib/server/session";
import { AdminShopsClient } from "@/features/admin/AdminShopsClient";
import { resolveAdminSessionError } from "@/features/admin/adminSessionError";
import { ALLOWED_SHOP_STATUSES } from "@/features/admin/AdminConfigValidators";
import {
  ADMIN_SHOPS_PAGE_SIZE,
  DEFAULT_ADMIN_SHOPS_SORT,
  createEmptyShopTabCounts,
  type ShopTabCounts,
} from "@/features/admin/AdminShopsHelpers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Duyệt cửa hàng",
};

function safeLoadError(err: unknown): string {
  if (err instanceof GatewayError) {
    return SAFE_MESSAGES[err.kind];
  }
  return SAFE_MESSAGES.unavailable;
}

export default async function AdminShopApprovalsPage() {
  let session: Session;
  try {
    session = await requireRole(...ADMIN_STAFF_ROLES);
  } catch (err) {
    if (err instanceof GatewayError) {
      const errorCopy = resolveAdminSessionError(err);
      return (
        <div className="space-y-5">
          <PageHeader title="Duyệt cửa hàng" />
          <ErrorState
            title={errorCopy.title}
            description={errorCopy.description}
            retryHref="/admin/shops"
          />
        </div>
      );
    }
    throw err;
  }
  if (!canAccessAdminPath(session.user.role, "/admin/shops")) {
    notFound();
  }

  const canReadBank = roleHasCapability(session.user.role, "shops.bank.read");
  const initialTabCounts: ShopTabCounts = createEmptyShopTabCounts();

  const [allRes, statusCountsOutcomes, bankCountRes] = await Promise.all([
    gw<PaginatedResponse<GatewayShop>>("/api/v1/admin/shops", {
      query: { page: 1, page_size: ADMIN_SHOPS_PAGE_SIZE, sort: DEFAULT_ADMIN_SHOPS_SORT },
    })
      .then((res) => ({
        items: res.items ?? [],
        total:
          typeof res.total === "number"
            ? Math.max(0, Math.trunc(res.total))
            : (res.items ?? []).length,
        error: null as string | null,
      }))
      .catch((err) => ({ items: [] as GatewayShop[], total: 0, error: safeLoadError(err) })),
    Promise.allSettled(
      ALLOWED_SHOP_STATUSES.map((status) =>
        gw<PaginatedResponse<GatewayShop>>("/api/v1/admin/shops", {
          query: { status, page: 1, page_size: 1 },
        })
      )
    ),
    canReadBank
      ? gw<PaginatedResponse<GatewayShop>>("/api/v1/admin/shops", {
          query: { bank_review_pending: "true", page: 1, page_size: 1 },
        })
          .then((res) => (typeof res.total === "number" ? Math.max(0, Math.trunc(res.total)) : 0))
          .catch(() => 0)
      : Promise.resolve(0),
  ]);

  initialTabCounts.all = allRes.total;
  initialTabCounts.BANK_REVIEW_PENDING = bankCountRes;
  statusCountsOutcomes.forEach((outcome, idx) => {
    const statusKey = ALLOWED_SHOP_STATUSES[idx];
    if (outcome.status === "fulfilled" && typeof outcome.value?.total === "number") {
      initialTabCounts[statusKey] = Math.max(0, Math.trunc(outcome.value.total));
    }
  });

  return (
    <AdminShopsClient
      initialShops={allRes.items}
      initialTotal={allRes.total}
      initialTabCounts={initialTabCounts}
      loadError={allRes.error}
    />
  );
}
