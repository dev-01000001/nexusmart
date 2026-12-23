import type { NextRequest } from "next/server";
import { GATEWAY_URL } from "@/lib/server/config";
import { logServer } from "@/lib/server/errors";
import { resolveForwardedClientIp } from "@/lib/server/http";
import { readBoundedBody } from "@/lib/server/proxy-security";
import { resolveTraceContext } from "@/lib/server/trace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 64 * 1024;
/** SePay waits 30 seconds, then sends the transfer again. */
const TIMEOUT_MS = 20_000;

function refuse(status: number): Response {
  return Response.json({ success: false }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Bank transfers reported by SePay. This app is the only public host, so the request is passed to
 * the gateway as it came; payment-service checks the key. SePay reads the answer: anything but
 * `"success": true` makes it retry, so the upstream body goes back unchanged.
 * `apiRoute` does not fit: its CSRF check needs an `Origin` header, which SePay does not send.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const authorization = req.headers.get("authorization");
  if (!authorization) return refuse(401);
  const body = await readBoundedBody(req, MAX_BODY_BYTES);
  if (!body.ok) return refuse(413);

  const trace = resolveTraceContext(req.headers);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: authorization,
    traceparent: trace.traceparent,
  };
  const clientIp = resolveForwardedClientIp(req.headers);
  if (clientIp) headers["X-Forwarded-For"] = clientIp;
  try {
    const upstream = await fetch(`${GATEWAY_URL}/webhooks/vietqr`, {
      method: "POST",
      headers,
      body: new TextDecoder().decode(body.body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    logServer("warn", "bff_vietqr_webhook_gateway_unavailable", { trace_id: trace.traceId });
    return refuse(503);
  }
}
