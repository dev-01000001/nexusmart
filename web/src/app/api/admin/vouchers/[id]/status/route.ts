import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { isValidAdminPathId } from "@/features/admin/AdminReturnsHelpers";
import type { AdminVoucher } from "@/features/admin/adminComplaintsTypes";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

interface UpdateVoucherStatusBody {
  status?: unknown;
}

export const PATCH = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("vouchers.write");
    const { id } = await ctx.params;
    if (!isValidAdminPathId(id)) {
      throw new GatewayError("invalid", "INVALID_VOUCHER_ID");
    }

    const raw = await readJson<UpdateVoucherStatusBody>(req);
    const status = typeof raw?.status === "string" ? raw.status.trim().toUpperCase() : "";
    if (status !== "ACTIVE" && status !== "PAUSED") {
      throw new GatewayError("invalid", "INVALID_VOUCHER_STATUS");
    }

    const data = await gw<{ voucher: AdminVoucher }>(
      `/api/v1/admin/vouchers/${encodeURIComponent(id.trim())}/status`,
      {
        method: "PATCH",
        body: { status },
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_VOUCHER_ID: "Mã định danh mã giảm giá không hợp lệ.",
      INVALID_VOUCHER_STATUS: "Trạng thái mã giảm giá chỉ hỗ trợ Đang hoạt động hoặc Tạm dừng.",
    },
  }
);
