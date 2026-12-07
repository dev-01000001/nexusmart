import { GatewayError } from "@/lib/server/errors";
import { apiRoute } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertCapability } from "@/lib/server/session";
import type { GatewaySupportTicketsResponse } from "@/lib/gateway-types";
import { ALLOWED_SUPPORT_STATUS_FILTERS } from "@/features/admin/adminSupportHelpers";

function parsePositiveIntParam(raw: string | null, max: number): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < 1) return undefined;
  return Math.min(max, n);
}

export const GET = apiRoute(
  async (req) => {
    await assertCapability("support_tickets.read");
    const q = req.nextUrl.searchParams;
    const rawStatus = (q.get("status") ?? "").trim().toLowerCase();
    if (rawStatus && !ALLOWED_SUPPORT_STATUS_FILTERS.has(rawStatus)) {
      throw new GatewayError("invalid", "INVALID_STATUS");
    }

    const shopId = (q.get("shop_id") ?? "").trim();
    const assignedTo = (q.get("assigned_to") ?? "").trim();

    const data = await gw<GatewaySupportTicketsResponse>("/api/v1/admin/support-tickets", {
      query: {
        status: rawStatus || undefined,
        shop_id: shopId || undefined,
        assigned_to: assignedTo || undefined,
        page: parsePositiveIntParam(q.get("page"), 1000),
        page_size: parsePositiveIntParam(q.get("page_size"), 100),
      },
    });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_STATUS: "Trạng thái lọc phiếu hỗ trợ không hợp lệ.",
    },
  }
);
