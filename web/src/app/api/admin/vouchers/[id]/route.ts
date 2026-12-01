import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { isValidAdminPathId } from "@/features/admin/AdminReturnsHelpers";
import {
  validateAdminVoucherUpdateInput,
  type AdminVoucher,
} from "@/features/admin/adminComplaintsTypes";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const PUT = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("vouchers.write");
    const { id } = await ctx.params;
    if (!isValidAdminPathId(id)) {
      throw new GatewayError("invalid", "INVALID_VOUCHER_ID");
    }

    const raw = await readJson<unknown>(req);
    const parsed = validateAdminVoucherUpdateInput(raw);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", { safeMessage: parsed.message });
    }

    const data = await gw<{ voucher: AdminVoucher }>(
      `/api/v1/admin/vouchers/${encodeURIComponent(id.trim())}`,
      {
        method: "PUT",
        body: parsed.value,
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_VOUCHER_ID: "Mã định danh mã giảm giá không hợp lệ.",
    },
  }
);
