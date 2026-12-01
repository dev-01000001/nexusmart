import { GatewayError } from "@/lib/server/errors";
import { apiRoute } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertCapability } from "@/lib/server/session";
import type { GwAuditLog } from "@/features/admin/adminApiTypes";
import {
  AUDIT_LOGS_BFF_ERROR_MESSAGES,
  parseAuditLogsBffQuery,
} from "@/features/admin/AdminAuditHelpers";

export const GET = apiRoute(
  async (req) => {
    await assertCapability("audit_logs.read");
    const parsed = parseAuditLogsBffQuery(req.nextUrl.searchParams);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code);
    }

    const data = await gw<{ items: GwAuditLog[]; page: number; page_size: number; total: number }>(
      "/api/v1/admin/audit-logs",
      {
        query: parsed.value,
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: AUDIT_LOGS_BFF_ERROR_MESSAGES,
  }
);
