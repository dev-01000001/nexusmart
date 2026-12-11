import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { isValidAdminPathId } from "@/features/admin/AdminReturnsHelpers";
import type { AdminFlashSaleReportResponse } from "@/features/admin/AdminFlashSaleHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertCapability("flash_sales.read");
    const { id } = await ctx.params;
    if (!isValidAdminPathId(id)) {
      throw new GatewayError("invalid", "INVALID_ID");
    }

    const data = await gw<AdminFlashSaleReportResponse>(
      `/api/v1/admin/flash-sales/${encodeURIComponent(id.trim())}/report`
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_ID: "Mã khung giờ Flash Sale không hợp lệ.",
      not_found: "Không tìm thấy khung giờ Flash Sale.",
    },
  }
);
