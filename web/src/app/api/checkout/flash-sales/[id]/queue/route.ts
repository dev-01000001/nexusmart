import {
  FLASH_SALE_NOT_ACTIVE_MESSAGE,
  normalizeFlashSaleQueueResponse,
} from "@/features/checkout/flashSaleQueue";
import { resolveFlashSaleQueueRouteError } from "@/features/commerce/checkoutErrors";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

function handleQueueError(err: unknown): Response | null {
  if (!(err instanceof GatewayError)) return null;
  const decision = resolveFlashSaleQueueRouteError(err);
  if (decision.action !== "respond") return null;

  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (decision.retryAfter && decision.status === 429) {
    headers["Retry-After"] = decision.retryAfter;
  }
  return Response.json(
    {
      error: {
        code: decision.code,
        message: decision.message,
      },
    },
    { status: decision.status, headers }
  );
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
