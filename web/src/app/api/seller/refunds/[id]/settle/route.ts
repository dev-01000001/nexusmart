import { GatewayError } from "@/lib/server/errors";
import { apiRoute, readJson } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import {
  validateIdempotencyKeyHeader,
  validateSettleRefundInput,
} from "@/features/admin/AdminReconciliationHelpers";
import type { GatewaySettleRefundResponse } from "@/lib/gateway-types";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const refundId = assertValidId(id, "INVALID_ID");
    const idempotencyKey = validateIdempotencyKeyHeader(req.headers.get("idempotency-key"));
    if (!idempotencyKey) {
      throw new GatewayError("invalid", "MISSING_IDEMPOTENCY_KEY");
    }
    const validated = validateSettleRefundInput(await readJson<unknown>(req));
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, "", "", {
        safeMessage: validated.message,
      });
    }
    const data = await gw<GatewaySettleRefundResponse>(
      `/api/v1/seller/refunds/${encodeURIComponent(refundId)}/settle`,
      { method: "POST", idempotencyKey, body: validated.value }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_ID: "Mã lệnh hoàn tiền không hợp lệ.",
      MISSING_IDEMPOTENCY_KEY:
        "Không thể xác thực yêu cầu hoàn tiền. Vui lòng tải lại trang và thử lại.",
    },
  }
);
