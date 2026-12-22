import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import type { GatewaySupportTicket, GatewayUpdateSupportTicketResponse } from "@/lib/gateway-types";
import {
  parseSupportTicketId,
  validateUpdateSupportTicketInput,
} from "@/features/admin/adminSupportHelpers";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertCapability("support_tickets.read");
    const ticketId = parseSupportTicketId((await ctx.params).id);
    if (!ticketId) {
      throw new GatewayError("invalid", "INVALID_TICKET_ID");
    }
    const data = await gw<{ ticket: GatewaySupportTicket }>(
      `/api/v1/admin/support-tickets/${encodeURIComponent(ticketId)}`
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: { INVALID_TICKET_ID: "Mã phiếu hỗ trợ không hợp lệ." } }
);

export const PATCH = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("support_tickets.write");
    const { id } = await ctx.params;
    const ticketId = parseSupportTicketId(id);
    if (!ticketId) {
      throw new GatewayError("invalid", "INVALID_TICKET_ID");
    }

    const raw = await readJson<unknown>(req);
    const parsed = validateUpdateSupportTicketInput(raw);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", { safeMessage: parsed.message });
    }

    const data = await gw<GatewayUpdateSupportTicketResponse>(
      `/api/v1/admin/support-tickets/${encodeURIComponent(ticketId)}`,
      {
        method: "PATCH",
        body: parsed.value,
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_TICKET_ID: "Mã phiếu hỗ trợ không hợp lệ.",
      TICKET_CLOSED: "Phiếu hỗ trợ đã đóng, không thể cập nhật thêm.",
    },
  }
);
