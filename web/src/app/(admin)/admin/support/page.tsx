import React from "react";
import type { Metadata } from "next";
import { gw } from "@/lib/server/gateway";
import { requireCapability } from "@/lib/server/session";
import type { GatewaySupportTicket, GatewaySupportTicketsResponse } from "@/lib/gateway-types";
import { AdminSupportTicketsClient } from "@/features/admin/AdminSupportTicketsClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Hỗ trợ CSKH",
};

export default async function AdminSupportTicketsPage() {
  await requireCapability("support_tickets.read");

  let initialItems: GatewaySupportTicket[] = [];
  let initialTotal = 0;
  let waitingCount = 0;
  let inProgressCount = 0;
  let loadError: string | null = null;

  try {
    const [listRes, waitingRes, inProgressRes] = await Promise.all([
      gw<GatewaySupportTicketsResponse>("/api/v1/admin/support-tickets", {
        query: { page: 1, page_size: 20 },
      }),
      gw<GatewaySupportTicketsResponse>("/api/v1/admin/support-tickets", {
        query: { status: "active", page: 1, page_size: 1 },
      }).catch(() => null),
      gw<GatewaySupportTicketsResponse>("/api/v1/admin/support-tickets", {
        query: { status: "in_progress", page: 1, page_size: 1 },
      }).catch(() => null),
    ]);

    initialItems = listRes.items ?? [];
    initialTotal = listRes.total ?? initialItems.length;
    waitingCount = waitingRes?.total ?? 0;
    inProgressCount = inProgressRes?.total ?? 0;
  } catch {
    loadError = "Không thể tải danh sách phiếu hỗ trợ CSKH. Vui lòng thử lại.";
  }

  return (
    <AdminSupportTicketsClient
      initialItems={initialItems}
      initialTotal={initialTotal}
      initialWaitingCount={waitingCount}
      initialInProgressCount={inProgressCount}
      loadError={loadError}
    />
  );
}
