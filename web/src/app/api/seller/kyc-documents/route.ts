import { cookies, headers } from "next/headers";
import {
  createBoundedMediaStream,
  isMediaStreamTooLargeError,
  validateContentLengthHeader,
} from "@/components/app/mediaUploadUtils";
import {
  KYC_MAX_BYTES,
  mapKycUploadError,
  normalizeKycContentType,
} from "@/features/seller/sellerKycHelpers";
import { ACCESS_COOKIE, GATEWAY_URL } from "@/lib/server/config";
import { GatewayError, logServer } from "@/lib/server/errors";
import { apiRoute, resolveForwardedClientIp } from "@/lib/server/http";
import { assertRole } from "@/lib/server/session";
import { resolveTraceContext } from "@/lib/server/trace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UPLOAD_TIMEOUT_MS = 30_000;

function kycErrorJson(status: number, code: string, message?: string): Response {
  return Response.json(
    {
      error: {
        code,
        message: message ?? mapKycUploadError(status, code),
      },
    },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    }
  );
}

/**
 * Shop onboarding KYC document upload BFF (`POST /api/seller/kyc-documents`).
 * Enforces CSRF (`apiRoute`), authenticated onboarding role (`buyer`, `seller`, `admin`,
 * `super_admin` — matching `/api/shops/register`), Content-Type allowlist (`image/jpeg`,
 * `image/png`, `application/pdf`), and <= 5 MiB byte-bounded streaming to gateway.
 */
export const POST = apiRoute(async (req) => {
  await assertRole("buyer", "seller", "admin", "super_admin");

  const contentType = normalizeKycContentType(req.headers.get("content-type"));
  if (!contentType) {
    await req.body?.cancel().catch(() => {});
    return kycErrorJson(415, "UNSUPPORTED_MEDIA_TYPE");
  }

  const lenCheck = validateContentLengthHeader(req.headers.get("content-length"), KYC_MAX_BYTES);
  if (!lenCheck.ok) {
    await req.body?.cancel().catch(() => {});
    if (lenCheck.status === 413) {
      return kycErrorJson(413, "PAYLOAD_TOO_LARGE");
    }
    return kycErrorJson(400, "INVALID_ARGUMENT");
  }

  if (!req.body) {
    return kycErrorJson(400, "INVALID_ARGUMENT", "Tệp giấy tờ bị trống. Vui lòng chọn tệp khác.");
  }

  const store = await cookies();
  const accessToken = store.get(ACCESS_COOKIE)?.value;
  if (!accessToken) {
    await req.body.cancel().catch(() => {});
    throw new GatewayError("unauthenticated");
  }

  const h = await headers();
  const trace = resolveTraceContext(h);
  const clientIp = resolveForwardedClientIp(h);
  const upstreamHeaders: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": contentType,
    traceparent: trace.traceparent,
  };
  if (trace.tracestate) upstreamHeaders["tracestate"] = trace.tracestate;
  if (clientIp) upstreamHeaders["X-Forwarded-For"] = clientIp;
  if (lenCheck.length !== null) {
    upstreamHeaders["Content-Length"] = String(lenCheck.length);
  }

  const bounded = createBoundedMediaStream(req.body, KYC_MAX_BYTES);

  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: upstreamHeaders,
    body: bounded.stream,
    duplex: "half",
    cache: "no-store",
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  };

  let upstream: Response;
  try {
    upstream = await fetch(`${GATEWAY_URL}/api/v1/shops/kyc-documents`, init);
  } catch (err) {
    if (bounded.isExceeded() || isMediaStreamTooLargeError(err)) {
      return kycErrorJson(413, "PAYLOAD_TOO_LARGE");
    }
    logServer("warn", "bff_kyc_upload_gateway_unavailable", { trace_id: trace.traceId });
    return kycErrorJson(503, "UNAVAILABLE");
  }

  if (bounded.isExceeded()) {
    await upstream.body?.cancel().catch(() => {});
    return kycErrorJson(413, "PAYLOAD_TOO_LARGE");
  }

  if (upstream.ok) {
    try {
      const data = (await upstream.json()) as unknown;
      return Response.json(data, {
        status: upstream.status,
        headers: { "Cache-Control": "no-store" },
      });
    } catch {
      return kycErrorJson(503, "UNAVAILABLE");
    }
  }

  let upstreamCode = "";
  try {
    const body = (await upstream.json()) as { error?: { code?: string } } | null;
    upstreamCode = body?.error?.code ?? "";
  } catch {
    // Non-JSON error body from gateway/proxy.
  }

  const status = [400, 401, 403, 409, 413, 415, 429].includes(upstream.status)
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
              : status === 409
                ? "CONFLICT"
                : "INVALID_ARGUMENT");

  const resHeaders: Record<string, string> = { "Cache-Control": "no-store" };
  const retryAfter = upstream.headers.get("retry-after")?.trim();
  if (retryAfter && (status === 429 || status === 503)) {
    resHeaders["Retry-After"] = retryAfter;
  }

  return Response.json(
    {
      error: {
        code,
        message: mapKycUploadError(status, code),
      },
    },
    { status, headers: resHeaders }
  );
});
