import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  ESCROW_RELEASE_CONFLICT_MESSAGE,
  ESCROW_RELEASE_NOT_FOUND_MESSAGE,
  validateEscrowReleaseOrderId,
  type AdminEscrowReleaseResponse,
} from "@/features/admin/AdminReconciliationHelpers";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertCapability("escrow.release");
    const { id } = await ctx.params;
    const validated = validateEscrowReleaseOrderId(id);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, "", "", {
        safeMessage: validated.message,
      });
    }

    const data = await gw<AdminEscrowReleaseResponse>(
      `/api/v1/admin/orders/${encodeURIComponent(validated.value)}/escrow/release`,
      {
        method: "POST",
      }
    );
    if (!data.released && !data.already_released) {
      throw new GatewayError("not_found", "NOT_FOUND");
    }
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_ORDER_ID: "Mã đơn hàng không hợp lệ.",
      NOT_FOUND: ESCROW_RELEASE_NOT_FOUND_MESSAGE,
      not_found: ESCROW_RELEASE_NOT_FOUND_MESSAGE,
      FAILED_PRECONDITION: ESCROW_RELEASE_CONFLICT_MESSAGE,
      ALREADY_EXISTS: ESCROW_RELEASE_CONFLICT_MESSAGE,
      conflict: ESCROW_RELEASE_CONFLICT_MESSAGE,
    },
  }
);
