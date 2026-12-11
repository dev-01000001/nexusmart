import { cookies, headers } from "next/headers";
import { assertBuyerOrderOwnership } from "@/features/account/orders.server";
import {
  isValidEvidenceFilename,
  normalizeEvidenceMimeType,
} from "@/features/account/orderReturnExchangeB09";
import type { GwOrder } from "@/features/account/orderView";
import { ACCESS_COOKIE, GATEWAY_TIMEOUT_MS, GATEWAY_URL } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, resolveForwardedClientIp } from "@/lib/server/http";
import { assertSession } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { assertInStorefront } from "@/lib/server/storefront";
import { resolveTraceContext } from "@/lib/server/trace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; name: string }> };

export const GET = apiRoute<Params>(async (req, ctx) => {
  const site = await requireRequestSite(req);
  const session = await assertSession();
  const { id, name } = await ctx.params;
  const cleanId = id.trim();
  const cleanName = name.trim();
  if (!cleanId || !isValidEvidenceFilename(cleanName)) {
    throw new GatewayError("not_found");
  }

  const existing = await gw<{ order?: GwOrder | null }>(
    `/api/v1/orders/${encodeURIComponent(cleanId)}`
  );
  const scoped = assertInStorefront(existing.order, site.shopId);
  assertBuyerOrderOwnership(scoped, session);

  const store = await cookies();
  const accessToken = store.get(ACCESS_COOKIE)?.value;
  if (!accessToken) {
    throw new GatewayError("unauthenticated");
  }

  const h = await headers();
  const trace = resolveTraceContext(h);
  const clientIp = resolveForwardedClientIp(h);
  const upstreamHeaders: Record<string, string> = {
    Accept: "image/jpeg, image/png, image/webp",
    Authorization: `Bearer ${accessToken}`,
    traceparent: trace.traceparent,
  };
  if (trace.tracestate) upstreamHeaders["tracestate"] = trace.tracestate;
  if (clientIp) upstreamHeaders["X-Forwarded-For"] = clientIp;

  let upstream: Response;
  try {
    upstream = await fetch(
      `${GATEWAY_URL}/api/v1/orders/${encodeURIComponent(cleanId)}/evidence/${encodeURIComponent(cleanName)}`,
      {
        method: "GET",
        headers: upstreamHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(Math.max(GATEWAY_TIMEOUT_MS, 15_000)),
      }
    );
  } catch {
    throw new GatewayError("unavailable");
  }

  if (upstream.status === 404) throw new GatewayError("not_found");
  if (upstream.status === 403) throw new GatewayError("forbidden");
  if (upstream.status === 401) throw new GatewayError("unauthenticated");
  if (!upstream.ok) throw new GatewayError("unavailable");

  const mime = normalizeEvidenceMimeType(upstream.headers.get("content-type"));
  if (!mime) {
    throw new GatewayError("unavailable");
  }

  const bytes = await upstream.arrayBuffer();
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });
});
