import {
  FLASH_SALE_NOT_ACTIVE_MESSAGE,
  formatQueueRateLimitMessage,
  normalizeFlashSaleQueueResponse,
  parseRetryAfterSeconds,
} from "@/features/checkout/flashSaleQueue";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

function handleQueueError(err: unknown): Response | null {
  if (!(err instanceof GatewayError)) return null;
  const code = (err.code ?? "").trim().toUpperCase();
  const detailUpper = (err.detail ?? "").toUpperCase();

  if (err.kind === "rate_limited" || err.status === 429 || code === "RATE_LIMITED") {
    const retrySeconds = parseRetryAfterSeconds(err.retryAfter);
    const headers: Record<string, string> = { "Cache-Control": "no-store" };
    if (err.retryAfter) {
      headers["Retry-After"] = err.retryAfter;
    }
    return Response.json(
      {
        error: {
          code: "RATE_LIMITED",
          message: formatQueueRateLimitMessage(retrySeconds),
        },
      },
      { status: 429, headers }
    );
  }

  if (code === "FLASH_SALE_NOT_ACTIVE" || detailUpper.includes("FLASH_SALE_NOT_ACTIVE")) {
    return Response.json(
      {
        error: {
          code: "FLASH_SALE_NOT_ACTIVE",
          message: FLASH_SALE_NOT_ACTIVE_MESSAGE,
        },
      },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }

  return null;
}

export const POST = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await requireRequestSite(req, { fresh: true });
    await assertSessionCookie();
    const { id } = await ctx.params;
    const cleanId = id.trim();
    if (!cleanId) throw new GatewayError("not_found");

    try {
      const raw = await gw<Record<string, unknown>>(
        `/api/v1/flash-sales/${encodeURIComponent(cleanId)}/queue`,
        { method: "POST" }
      );
      return Response.json(normalizeFlashSaleQueueResponse(raw, cleanId), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (err) {
      const handled = handleQueueError(err);
      if (handled) return handled;
      throw err;
    }
  },
  {
    messages: {
      not_found: "Không tìm thấy chương trình Flash Sale này.",
      FLASH_SALE_NOT_ACTIVE: FLASH_SALE_NOT_ACTIVE_MESSAGE,
    },
  }
);

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await requireRequestSite(req);
    await assertSessionCookie();
    const { id } = await ctx.params;
    const cleanId = id.trim();
    if (!cleanId) throw new GatewayError("not_found");

    try {
      const raw = await gw<Record<string, unknown>>(
        `/api/v1/flash-sales/${encodeURIComponent(cleanId)}/queue`
      );
      return Response.json(normalizeFlashSaleQueueResponse(raw, cleanId), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (err) {
      const handled = handleQueueError(err);
      if (handled) return handled;
      throw err;
    }
  },
  {
    messages: {
      not_found: "Không tìm thấy chương trình Flash Sale này.",
      FLASH_SALE_NOT_ACTIVE: FLASH_SALE_NOT_ACTIVE_MESSAGE,
    },
  }
);
