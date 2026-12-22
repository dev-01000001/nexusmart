import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { guardAdminSitesPage } from "@/features/admin/sites/AdminSitesGuard";
import { loadPendingSiteReviewCount } from "@/features/admin/sites/adminSiteReviewsServer";
import { loadAdminSitesServer } from "@/features/admin/sites/adminSitesServer";
import { AdminSitesClient } from "@/features/admin/sites/AdminSitesClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Website cửa hàng",
};

export default async function AdminSitesPage() {
  const guard = await guardAdminSitesPage("Website cửa hàng", "/admin/sites");
  if (guard.denied) return guard.denied;

  const [res, h, pendingReviewCount] = await Promise.all([
    loadAdminSitesServer(undefined, undefined, 100),
    headers(),
    loadPendingSiteReviewCount(guard.session.user.role),
  ]);
  const requestHost = resolveRequestHost(h, "");
  const requestProto = resolveRequestProto(h, `http://${requestHost || "localhost"}`);

  return (
    <AdminSitesClient
      initialSites={res.items}
      rootDomain={res.rootDomain}
      requestHost={requestHost}
      requestProto={requestProto}
      shopNameById={res.shopNameById}
      loadError={res.error}
      pendingReviewCount={pendingReviewCount}
    />
  );
}
