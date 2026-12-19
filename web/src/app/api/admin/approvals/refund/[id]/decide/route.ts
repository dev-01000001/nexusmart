import type { GatewayRefund } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { parseEntityId } from "@/features/admin/AdminConfigValidators";
import { validateRefundApprovalDecisionInput } from "@/features/admin/AdminReconciliationHelpers";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("refunds.approve");
    const { id } = await ctx.params;
    const cleanId = parseEntityId(id);
    if (!cleanId) {
      throw new GatewayError("invalid", "INVALID_REFUND_ID");
    }

    const raw = await readJson<unknown>(req);
    const validated = validateRefundApprovalDecisionInput(raw);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, "", "", {
        safeMessage: validated.message,
      });
    }

    const data = await gw<{ refund: GatewayRefund }>(
      `/api/v1/admin/approvals/refund/${encodeURIComponent(cleanId)}/decide`,
      {
        method: "POST",
        body: validated.value,
      }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_REFUND_ID: "Mã lệnh hoàn tiền không hợp lệ.",
    },
  }
);
