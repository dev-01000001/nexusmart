import { GatewayError } from "@/lib/server/errors";
import { apiRoute, readJson } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertCapability } from "@/lib/server/session";
import { isValidAdminPathId } from "@/features/admin/AdminReturnsHelpers";
import {
  RECONCILIATION_TOPUP_NOT_APPLICABLE_MESSAGE,
  validateIdempotencyKeyHeader,
  validateReconciliationQueueResolveInput,
  type AdminResolveReconciliationResponse,
} from "@/features/admin/AdminReconciliationHelpers";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("reconciliation.write");
    const { id } = await ctx.params;
    if (!isValidAdminPathId(id)) {
      throw new GatewayError("invalid", "INVALID_ID");
    }

    const idemKey = validateIdempotencyKeyHeader(req.headers.get("idempotency-key"));
    if (!idemKey) {
      throw new GatewayError("invalid", "MISSING_IDEMPOTENCY_KEY");
    }

    const raw = await readJson<unknown>(req);
    const validated = validateReconciliationQueueResolveInput(raw);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, "", "", {
        safeMessage: validated.message,
      });
    }

    try {
      const data = await gw<AdminResolveReconciliationResponse>(
        `/api/v1/admin/reconciliation/queue/${encodeURIComponent(id.trim())}/resolve`,
        {
          method: "POST",
          idempotencyKey: idemKey,
          body: validated.value,
        }
      );
      return Response.json(data, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (
        err instanceof GatewayError &&
        (err.code === "RECONCILIATION_TOPUP_NOT_APPLICABLE" ||
          err.detail.toUpperCase().includes("RECONCILIATION_TOPUP_NOT_APPLICABLE"))
      ) {
        throw new GatewayError(
          "conflict",
          "RECONCILIATION_TOPUP_NOT_APPLICABLE",
          err.detail,
          err.traceId,
          {
            safeMessage: RECONCILIATION_TOPUP_NOT_APPLICABLE_MESSAGE,
            safeMessageSpecific: true,
          }
        );
      }
      throw err;
    }
  },
  {
    messages: {
      INVALID_ID: "Mã mục hàng đợi đối soát không hợp lệ.",
      MISSING_IDEMPOTENCY_KEY:
        "Không thể xác thực yêu cầu xử lý. Vui lòng tải lại trang và thử lại.",
      RECONCILIATION_TOPUP_NOT_APPLICABLE: RECONCILIATION_TOPUP_NOT_APPLICABLE_MESSAGE,
    },
  }
);
