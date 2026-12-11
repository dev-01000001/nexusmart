import React from "react";
import type { Metadata } from "next";
import { gw } from "@/lib/server/gateway";
import { requireCapability } from "@/lib/server/session";
import type { PaginatedResponse } from "@/lib/gateway-types";
import type { GwAuditLog } from "@/features/admin/adminApiTypes";
import {
  normalizeAuditTimeParam,
  parseAuditLogUrlFilters,
} from "@/features/admin/AdminAuditHelpers";
import { AdminAuditLogClient } from "@/features/admin/AdminAuditLogClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Nhật ký hoạt động",
};

export default async function AdminAuditLogPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireCapability("audit_logs.read");

  const resolvedParams = searchParams ? await searchParams : {};
  const initialFilters = parseAuditLogUrlFilters(resolvedParams);
  const fromTime = normalizeAuditTimeParam(initialFilters.fromDate, "start") || undefined;
  const toTime = normalizeAuditTimeParam(initialFilters.toDate, "end") || undefined;

  let initialLogs: GwAuditLog[] = [];
  let initialTotal = 0;
  let loadError: string | null = null;

  try {
    const res = await gw<PaginatedResponse<GwAuditLog>>("/api/v1/admin/audit-logs", {
      query: {
        actor_id: initialFilters.actorId || undefined,
        target_type: initialFilters.targetType || undefined,
        target_id: initialFilters.targetId || undefined,
        action: initialFilters.action || undefined,
        actor_role: initialFilters.actorRole || undefined,
        from_time: fromTime,
        to_time: toTime,
        page: initialFilters.page,
        page_size: 20,
      },
    });
    initialLogs = res.items ?? [];
    initialTotal = res.total ?? initialLogs.length;
  } catch {
    loadError = "Không thể tải nhật ký hoạt động. Vui lòng thử lại.";
  }

  return (
    <AdminAuditLogClient
      initialLogs={initialLogs}
      initialTotal={initialTotal}
      initialFilters={initialFilters}
      loadError={loadError}
    />
  );
}
