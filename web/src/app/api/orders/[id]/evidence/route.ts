import { cookies, headers } from "next/headers";
import { assertBuyerOrderOwnership } from "@/features/account/orders.server";
import {
  EVIDENCE_MAX_BYTES,
  buildEvidenceDownloadPath,
  mapEvidenceUploadError,
  normalizeEvidenceMimeType,
} from "@/features/account/orderReturnExchangeB09";
import type { GwOrder } from "@/features/account/orderView";
import { ACCESS_COOKIE, GATEWAY_URL } from "@/lib/server/config";
import { GatewayError, logServer } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, resolveForwardedClientIp } from "@/lib/server/http";
import { assertSession } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { assertInStorefront } from "@/lib/server/storefront";
import { resolveTraceContext } from "@/lib/server/trace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const UPLOAD_TIMEOUT_MS = 30_000;
// Allow modest multipart envelope overhead above the 5 MiB image limit.
const MAX_MULTIPART_BYTES = EVIDENCE_MAX_BYTES + 256 * 1024;

function evidenceErrorJson(
  status: number,
  code: string,
  extraHeaders: Record<string, string> = {}
): Response {
  return Response.json(
    {
      error: {
        code,
        message: mapEvidenceUploadError(status, code),
      },
    },
    {
      status,
      headers: { "Cache-Control": "no-store", ...extraHeaders },
    }
  );
}

export const POST = apiRoute<Params>(async (req, ctx) => {
  const site = await requireRequestSite(req, { fresh: true });
  const session = await assertSession();
  const { id } = await ctx.params;
  const cleanId = id.trim();
  if (!cleanId) throw new GatewayError("not_found");

  const rawLen = req.headers.get("content-length")?.trim();
  if (rawLen) {
    const parsedLen = Number(rawLen);
    if (!Number.isFinite(parsedLen) || parsedLen < 0) {
      return evidenceErrorJson(400, "INVALID_ARGUMENT");
    }
    if (parsedLen > MAX_MULTIPART_BYTES) {
      return evidenceErrorJson(413, "PAYLOAD_TOO_LARGE");
    }
  }

  // Verify the order belongs to this storefront and buyer BEFORE accepting/forwarding media.
  const existing = await gw<{ order?: GwOrder | null }>(
    `/api/v1/orders/${encodeURIComponent(cleanId)}`
  );
  const scoped = assertInStorefront(existing.order, site.shopId);
  assertBuyerOrderOwnership(scoped, session);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return evidenceErrorJson(400, "INVALID_ARGUMENT");
  }

  const fileEntry = form.get("file");
  if (!(fileEntry instanceof File) || fileEntry.size <= 0) {
    return evidenceErrorJson(400, "INVALID_ARGUMENT");
  }
  if (fileEntry.size > EVIDENCE_MAX_BYTES) {
    return evidenceErrorJson(413, "PAYLOAD_TOO_LARGE");
  }
  const normalizedMime = normalizeEvidenceMimeType(fileEntry.type);
  if (!normalizedMime) {
    return evidenceErrorJson(415, "UNSUPPORTED_MEDIA_TYPE");
  }

  const store = await cookies();
  const accessToken = store.get(ACCESS_COOKIE)?.value;
  if (!accessToken) {
    throw new GatewayError("unauthenticated");
  }

  const h = await headers();
  const trace = resolveTraceContext(h);
  const clientIp = resolveForwardedClientIp(h);
  const upstreamForm = new FormData();
  const fileBytes = await fileEntry.arrayBuffer();
  upstreamForm.append(
    "file",
    new File([fileBytes], fileEntry.name || "evidence", { type: normalizedMime })
  );

  const upstreamHeaders: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${accessToken}`,
    traceparent: trace.traceparent,
  };
  if (trace.tracestate) upstreamHeaders["tracestate"] = trace.tracestate;
  if (clientIp) upstreamHeaders["X-Forwarded-For"] = clientIp;

  let upstream: Response;
  try {
    upstream = await fetch(`${GATEWAY_URL}/api/v1/orders/${encodeURIComponent(cleanId)}/evidence`, {
      method: "POST",
      headers: upstreamHeaders,
      body: upstreamForm,
      cache: "no-store",
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    logServer("warn", "bff_order_evidence_upload_gateway_unavailable", { trace_id: trace.traceId });
    return evidenceErrorJson(503, "UNAVAILABLE");
  }

  if (upstream.ok) {
    try {
      const data = (await upstream.json()) as {
        key?: string;
        content_type?: string;
        bytes?: number;
        download_path?: string;
      };
      const key = typeof data.key === "string" ? data.key.trim() : "";
      const bffDownloadPath = buildEvidenceDownloadPath(cleanId, key);
      if (!key || !bffDownloadPath) {
        return evidenceErrorJson(503, "UNAVAILABLE");
      }
      return Response.json(
        {
          key,
          content_type: data.content_type || normalizedMime,
          bytes: typeof data.bytes === "number" ? data.bytes : fileEntry.size,
          download_path: bffDownloadPath,
        },
        { status: 201, headers: { "Cache-Control": "no-store" } }
      );
    } catch {
      return evidenceErrorJson(503, "UNAVAILABLE");
    }
  }

  let upstreamCode = "";
  try {
    const body = (await upstream.json()) as { error?: { code?: string } } | null;
    upstreamCode = body?.error?.code ?? "";
  } catch {
    // Non-JSON upstream error body
  }

  const status = [400, 401, 403, 404, 413, 415, 429].includes(upstream.status)
    ? upstream.status
    : 503;
  const code =
    status === 503
      ? "UNAVAILABLE"
      : upstreamCode ||
        (status === 413
          ? "PAYLOAD_TOO_LARGE"
          : status === 415
            ? "UNSUPPORTED_MEDIA_TYPE"
            : status === 429
              ? "RATE_LIMITED"
              : "INVALID_ARGUMENT");

  const extraHeaders: Record<string, string> = {};
  const retryAfter = upstream.headers.get("retry-after")?.trim();
  if (retryAfter && (status === 429 || status === 503)) {
    extraHeaders["Retry-After"] = retryAfter;
  }
  return evidenceErrorJson(status, code, extraHeaders);
});
