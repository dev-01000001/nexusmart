import { randomUUID } from "node:crypto";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  parseSupportTicketId,
  validateSupportMessageInput,
  type AdminSupportChatMessage,
  type AdminSupportMessagesResponse,
} from "@/features/admin/adminSupportHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const SUPPORT_CHAT_MESSAGES: Record<string, string> = {
  INVALID_TICKET_ID: "Mã phiếu hỗ trợ không hợp lệ.",
  SUPPORT_TICKET_CLOSED: "Phiếu hỗ trợ đã đóng, không thể tiếp tục nhắn tin.",
  SUPPORT_TICKET_NOT_ASSIGNED:
    "Chỉ nhân viên được phân công xử lý phiếu hỗ trợ mới có quyền truy cập hội thoại này.",
  SUPPORT_TICKET_NO_CONVERSATION: "Phiếu hỗ trợ này chưa có hội thoại tin nhắn liên kết.",
};

function parseLimitParam(raw: string | null): number | undefined {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    throw new GatewayError("invalid", "INVALID_ARGUMENT");
  }
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new GatewayError("invalid", "INVALID_ARGUMENT");
  }
  return Math.min(100, n);
}

function parseCursorParam(raw: string | null): string | undefined {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 128) {
    throw new GatewayError("invalid", "INVALID_ARGUMENT");
  }
  return trimmed;
}

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("support_tickets.read");
    const { id } = await ctx.params;
    const ticketId = parseSupportTicketId(id);
    if (!ticketId) {
      throw new GatewayError("invalid", "INVALID_TICKET_ID");
    }

    const q = req.nextUrl.searchParams;
    const data = await gw<AdminSupportMessagesResponse>(
      `/api/v1/admin/support/tickets/${encodeURIComponent(ticketId)}/messages`,
      {
        query: {
          before: parseCursorParam(q.get("before")),
          after: parseCursorParam(q.get("after")),
          limit: parseLimitParam(q.get("limit")),
        },
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: SUPPORT_CHAT_MESSAGES }
);

export const POST = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("support_tickets.write");
    const { id } = await ctx.params;
    const ticketId = parseSupportTicketId(id);
    if (!ticketId) {
      throw new GatewayError("invalid", "INVALID_TICKET_ID");
    }

    const raw = await readJson<unknown>(req);
    const parsed = validateSupportMessageInput(raw);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", { safeMessage: parsed.message });
    }

    const data = await gw<{ message: AdminSupportChatMessage }>(
      `/api/v1/admin/support/tickets/${encodeURIComponent(ticketId)}/messages`,
      {
        method: "POST",
        body: {
          ...parsed.value,
          client_msg_id: parsed.value.client_msg_id || randomUUID(),
        },
      }
    );
    return Response.json(data, { status: 201, headers: { "Cache-Control": "no-store" } });
  },
  { messages: SUPPORT_CHAT_MESSAGES }
);
