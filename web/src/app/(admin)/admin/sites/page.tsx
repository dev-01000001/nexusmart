import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { ErrorState, PageHeader } from "@/components/app";
import { GatewayError } from "@/lib/server/errors";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { requireCapability } from "@/lib/server/session";
import { resolveAdminSessionError } from "@/features/admin/adminSessionError";
import { loadAdminSitesServer } from "@/features/admin/sites/adminSitesServer";
import { AdminSitesClient } from "@/features/admin/sites/AdminSitesClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Website cửa hàng",
};

export default async function AdminSitesPage() {
  try {
    await requireCapability("sites.read");
  } catch (err) {
    if (err instanceof GatewayError) {
      const errorCopy = resolveAdminSessionError(err);
      return (
        <div className="space-y-5">
          <PageHeader title="Website cửa hàng" />
          <ErrorState
            title={errorCopy.title}
            description={errorCopy.description}
            retryHref="/admin/sites"
          />
        </div>
      );
    }
    throw err;
  }
  const [res, h] = await Promise.all([loadAdminSitesServer(undefined, undefined, 100), headers()]);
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
    />
  );
}
