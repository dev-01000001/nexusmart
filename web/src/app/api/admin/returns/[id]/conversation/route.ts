import { GatewayError } from "@/lib/server/errors";
import { apiRoute } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertCapability } from "@/lib/server/session";
import {
  isValidAdminPathId,
  type AdminCaseConversationResponse,
} from "@/features/admin/AdminReturnsHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("returns.read");
    const { id } = await ctx.params;
    if (!isValidAdminPathId(id)) {
      throw new GatewayError("invalid", "INVALID_ID");
    }

    const sp = req.nextUrl.searchParams;
    const rawPageToken = (sp.get("page_token") ?? "").trim();
    if (rawPageToken.length > 256) {
      throw new GatewayError("invalid", "INVALID_ARGUMENT");
    }

    const rawPageSize = (sp.get("page_size") ?? "").trim();
    let pageSize: number | undefined;
    if (rawPageSize) {
      if (!/^\d+$/.test(rawPageSize)) {
        throw new GatewayError("invalid", "INVALID_ARGUMENT");
      }
      const parsed = Number.parseInt(rawPageSize, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new GatewayError("invalid", "INVALID_ARGUMENT");
      }
      pageSize = Math.min(100, parsed);
    }

    const data = await gw<AdminCaseConversationResponse>(
      `/api/v1/admin/returns/${encodeURIComponent(id.trim())}/conversation`,
      {
        query: {
          page_token: rawPageToken || undefined,
          page_size: pageSize,
        },
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_ID: "Mã yêu cầu trả hàng/hoàn tiền không hợp lệ.",
      CASE_NOT_OPEN: "Yêu cầu trả hàng/hoàn tiền đã đóng, không thể xem hội thoại.",
    },
  }
);
