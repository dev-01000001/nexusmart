import type { NextRequest } from "next/server";
import { GATEWAY_URL } from "@/lib/server/config";
import { logServer } from "@/lib/server/errors";
import { resolveForwardedClientIp } from "@/lib/server/http";
import { readBoundedBody } from "@/lib/server/proxy-security";
import { resolveTraceContext } from "@/lib/server/trace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TOKEN_HEADER = "x-ghn-webhook-token";
const MAX_BODY_BYTES = 64 * 1024;
/** GHN waits 5 seconds; answering before that lets it know that it has to send the update again. */
const TIMEOUT_MS = 4_800;

function answer(status: number): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Updates that Giao Hàng Nhanh sends by itself. This app is the only public host, so the request is
 * passed to the gateway as it came; shipping-service checks the token and reads the order from GHN.
 * `apiRoute` does not fit: its CSRF check needs an `Origin` header, which GHN does not send.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const token = req.headers.get(TOKEN_HEADER);
  if (!token) return answer(401);
  const body = await readBoundedBody(req, MAX_BODY_BYTES);
  if (!body.ok) return answer(413);

  const trace = resolveTraceContext(req.headers);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [TOKEN_HEADER]: token,
    traceparent: trace.traceparent,
  };
  const clientIp = resolveForwardedClientIp(req.headers);
  if (clientIp) headers["X-Forwarded-For"] = clientIp;
  try {
    const upstream = await fetch(`${GATEWAY_URL}/webhooks/shipping/ghn`, {
      method: "POST",
      headers,
      body: new TextDecoder().decode(body.body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await upstream.body?.cancel();
    return answer(upstream.status);
  } catch {
    logServer("warn", "bff_ghn_webhook_gateway_unavailable", { trace_id: trace.traceId });
    return answer(503);
  }
}
