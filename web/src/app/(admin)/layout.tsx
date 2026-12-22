import React from "react";
import type { Metadata } from "next";
import { ErrorState } from "@/components/app";
import { Toaster } from "@/components/ui/sonner";
import { UiScope } from "@/components/ui/ui-scope";
import { ADMIN_STAFF_ROLES, roleHasCapability } from "@/lib/admin-rbac";
import type { GatewayAdminApprovalsResponse, GatewayLedgerSummary } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { requireRole, resolveProtectedLayoutMetadata, type Session } from "@/lib/server/session";
import { resolveAdminSessionError } from "@/features/admin/adminSessionError";
import { AdminShell } from "@/features/admin/AdminShell";
import { loadPendingSiteReviewCount } from "@/features/admin/sites/adminSiteReviewsServer";

export const dynamic = "force-dynamic";

const ADMIN_LAYOUT_METADATA: Metadata = {
  title: {
    default: "Quản trị",
    template: "%s · Quản trị · NexusMart",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return resolveProtectedLayoutMetadata(ADMIN_STAFF_ROLES, ADMIN_LAYOUT_METADATA);
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  let session: Session;
  try {
    session = await requireRole(...ADMIN_STAFF_ROLES);
  } catch (err) {
    if (err instanceof GatewayError) {
      const errorCopy = resolveAdminSessionError(err);
      return (
        <UiScope className="flex min-h-svh items-center justify-center bg-background p-6 text-sm text-foreground">
          <main className="w-full max-w-md space-y-4">
            <h1 className="text-center text-xl font-semibold text-foreground">
              Trang quản trị NexusMart
            </h1>
            <ErrorState
              title={errorCopy.title}
              description={errorCopy.description}
              retryHref="/admin"
            />
          </main>
        </UiScope>
      );
    }
    throw err;
  }

  const role = session.user.role;
  const canReadShops = roleHasCapability(role, "shops.read");
  const canReadProducts = roleHasCapability(role, "products.read");
  const canReadReturns = roleHasCapability(role, "returns.read");
  const canReadSupportTickets = roleHasCapability(role, "support_tickets.read");
  const canReadLedger = roleHasCapability(role, "ledger.read");
  const canReadApprovals = roleHasCapability(role, "approvals.read");

  // Zero-403: only query badge counts for capabilities held by the verified staff role.
  const [
    pendingShopsRes,
    pendingProductsRes,
    escalatedReturnsRes,
    activeSupportTicketsRes,
    ledgerRes,
    approvalsRes,
    pendingSiteReviews,
  ] = await Promise.all([
    canReadShops
      ? gw<{ total?: number; items?: unknown[] }>("/api/v1/admin/shops", {
          query: { status: "PENDING", page: 1, page_size: 1 },
        }).catch(() => null)
      : Promise.resolve(null),
    canReadProducts
      ? gw<{ total?: number; items?: unknown[] }>("/api/v1/admin/products", {
          query: { status: "PENDING", page: 1, page_size: 1 },
        }).catch(() => null)
      : Promise.resolve(null),
    canReadReturns
      ? gw<{ total?: number; items?: unknown[] }>("/api/v1/admin/returns", {
          query: { status: "ESCALATED", page: 1, page_size: 1 },
        }).catch(() => null)
      : Promise.resolve(null),
    canReadSupportTickets
      ? gw<{ total?: number; items?: unknown[] }>("/api/v1/admin/support-tickets", {
          query: { status: "active", page: 1, page_size: 1 },
        }).catch(() => null)
      : Promise.resolve(null),
    canReadLedger
      ? gw<GatewayLedgerSummary>("/api/v1/admin/ledger/summary").catch(() => null)
      : Promise.resolve(null),
    canReadApprovals
      ? gw<GatewayAdminApprovalsResponse>("/api/v1/admin/approvals", {
          query: { status: "PENDING", page: 1, page_size: 1 },
        }).catch(() => null)
      : Promise.resolve(null),
    loadPendingSiteReviewCount(role),
  ]);

  const pendingShopApprovals = pendingShopsRes
    ? (pendingShopsRes.total ?? pendingShopsRes.items?.length ?? 0)
    : 0;
  const pendingProductReviews = pendingProductsRes
    ? (pendingProductsRes.total ?? pendingProductsRes.items?.length ?? 0)
    : 0;
  const openComplaintsCount = escalatedReturnsRes
    ? (escalatedReturnsRes.total ?? escalatedReturnsRes.items?.length ?? 0)
    : 0;
  const openSupportTicketsCount = activeSupportTicketsRes
    ? (activeSupportTicketsRes.total ?? activeSupportTicketsRes.items?.length ?? 0)
    : 0;
  const ledgerUnbalanced = Boolean(ledgerRes && !ledgerRes.is_balanced);
  const pendingApprovalsCount = approvalsRes
    ? (approvalsRes.shop_total ?? approvalsRes.shop_approvals?.length ?? 0) +
      (approvalsRes.refund_total ?? approvalsRes.refund_approvals?.length ?? 0)
    : 0;

  return (
    <UiScope className="min-h-svh bg-background text-sm text-foreground">
      <AdminShell
        user={session.user}
        pendingShopApprovals={pendingShopApprovals}
        pendingProductReviews={pendingProductReviews}
        openComplaintsCount={openComplaintsCount}
        openSupportTicketsCount={openSupportTicketsCount}
        ledgerUnbalanced={ledgerUnbalanced}
        pendingApprovalsCount={pendingApprovalsCount}
        pendingSiteReviews={pendingSiteReviews}
      >
        {children}
      </AdminShell>
      <Toaster />
    </UiScope>
  );
}
