// Error model shared by every BFF route. Gateway internals (raw messages, trace ids) stay on the
// server; the browser only ever sees { error: { code, message } } with a safe Vietnamese message.
import { extractSafeAddressFeeQuote, type AddressFeeChangedQuote } from "../a8-types.ts";
import { sanitizeGatewayError } from "./error-map.ts";
import { getActiveOtelTraceId, redactLogFields, scrubLogString } from "./trace.ts";

export type GatewayErrorKind =
  | "unauthenticated" // 401 – no session / session expired
  | "forbidden" // 403 – logged in but not allowed (also bad Origin)
  | "not_found" // 404
  | "conflict" // 409 – business rule (out of stock, wrong state, already exists…)
  | "invalid" // 400 – input rejected
  | "payload_too_large" // 413 – request body exceeds allowed size limit
  | "unsupported_media" // 415 – unsupported media type / file format
  | "rate_limited" // 429
  | "unavailable"; // 503 – gateway down, timeout, 5xx, unexpected payload

const STATUS: Record<GatewayErrorKind, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  invalid: 400,
  payload_too_large: 413,
  unsupported_media: 415,
  rate_limited: 429,
  unavailable: 503,
};

export const SAFE_MESSAGES: Record<GatewayErrorKind, string> = {
  unauthenticated: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  forbidden: "Bạn không có quyền thực hiện thao tác này.",
  not_found: "Không tìm thấy nội dung bạn yêu cầu.",
  conflict: "Không thể thực hiện thao tác. Vui lòng tải lại trang và thử lại.",
  invalid: "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.",
  payload_too_large: "Tệp vượt quá dung lượng cho phép. Vui lòng chọn tệp nhỏ hơn.",
  unsupported_media: "Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh JPG, PNG hoặc WebP.",
  rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  unavailable: "Hệ thống đang bận. Vui lòng thử lại sau.",
};

export type SafeAddressFeeQuote = AddressFeeChangedQuote;

export type GatewayUnavailableReason =
  "timeout" | "network" | "http_5xx" | "invalid_json" | "invalid_payload";

/** Safe server-only diagnostic fields attached to `unavailable` errors for structured logs. */
export interface GatewayErrorDiagnostics {
  method?: string;
  path?: string;
  upstreamStatus?: number;
  reason?: GatewayUnavailableReason;
}

export interface GatewayErrorExtras {
  retryAfter?: string;
  safeMessage?: string;
  /** True when `safeMessage` came from a specific domain rule in `error-map.ts`, not a generic HTTP/code fallback. */
  safeMessageSpecific?: boolean;
  quote?: SafeAddressFeeQuote;
  /** SERVER-ONLY sibling fields outside `error` in the gateway error envelope. */
  details?: Record<string, unknown>;
  diagnostics?: GatewayErrorDiagnostics;
}

const GENERIC_GATEWAY_ERROR_CODES = new Set<string>([
  "INVALID_ARGUMENT",
  "INVALID_JSON",
  "UNAUTHENTICATED",
  "PERMISSION_DENIED",
  "NOT_FOUND",
  "CONFLICT",
  "ALREADY_EXISTS",
  "FAILED_PRECONDITION",
  "ABORTED",
  "CANCELED",
  "CANCELLED",
  "RESOURCE_EXHAUSTED",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "UNAVAILABLE",
  "DEADLINE_EXCEEDED",
  "BAD_REQUEST",
]);

export class GatewayError extends Error {
  readonly kind: GatewayErrorKind;
  /** HTTP status the BFF returns to the browser. */
  readonly status: number;
  /** Canonical code, safe for the client (e.g. FAILED_PRECONDITION, COD_PHONE_NOT_VERIFIED). */
  readonly code: string;
  /** Raw gateway message. SERVER-ONLY: use it to pick a friendly message, never send it. */
  readonly detail: string;
  readonly traceId: string;
  readonly retryAfter?: string;
  /** Sanitized Vietnamese message derived from domain error map (safe for client). */
  readonly safeMessage?: string;
  /** True when `safeMessage` matched a specific domain rule (takes priority over generic route kind/status messages). */
  readonly safeMessageSpecific: boolean;
  /** Strictly whitelisted integer quote forwarded only on 409 ADDRESS_FEE_CHANGED. */
  readonly quote?: SafeAddressFeeQuote;
  /** SERVER-ONLY sibling fields outside `error` in the gateway error envelope; never forwarded raw to the browser. */
  readonly details?: Record<string, unknown>;
  /** SERVER-ONLY diagnostic metadata for structured logs; never sent to the browser. */
  readonly diagnostics?: GatewayErrorDiagnostics;

  constructor(
    kind: GatewayErrorKind,
    code?: string,
    detail = "",
    traceId = "",
    extras?: GatewayErrorExtras
  ) {
    super(`${kind}:${code ?? kind}`);
    this.name = "GatewayError";
    this.kind = kind;
    this.status = STATUS[kind];
    this.code = code || kind.toUpperCase();
    this.detail = detail;
    this.traceId = traceId;
    if (extras?.retryAfter) this.retryAfter = extras.retryAfter;
    if (extras?.safeMessage) this.safeMessage = extras.safeMessage;
    this.safeMessageSpecific = Boolean(extras?.safeMessageSpecific);
    if (extras?.quote) this.quote = extras.quote;
    if (extras?.details) this.details = extras.details;
    if (extras?.diagnostics) this.diagnostics = extras.diagnostics;
  }
}

export function kindFromStatus(status: number): GatewayErrorKind {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409 || status === 412 || status === 422) return "conflict";
  if (status === 413) return "payload_too_large";
  if (status === 415) return "unsupported_media";
  if (status === 400) return "invalid";
  if (status === 429) return "rate_limited";
  return "unavailable";
}

const BLOCKED_ENVELOPE_DETAIL_KEYS = new Set(["error", "__proto__", "constructor", "prototype"]);

function extractEnvelopeDetails(parsedBody: unknown): Record<string, unknown> | undefined {
  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return undefined;
  }
  let details: Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(parsedBody as Record<string, unknown>)) {
    if (BLOCKED_ENVELOPE_DETAIL_KEYS.has(key)) continue;
    if (!details) details = {};
    details[key] = value;
  }
  return details;
}

/** Build a GatewayError from a non-2xx gateway response (reads the standard error envelope). */
export async function errorFromResponse(
  res: Response,
  fallbackTraceId = "",
  diagnostics?: Pick<GatewayErrorDiagnostics, "method" | "path">
): Promise<GatewayError> {
  const kind = kindFromStatus(res.status);
  let rawCode = "";
  let detail = "";
  let traceId = "";
  let parsedBody: unknown = null;
  try {
    parsedBody = await res.json();
    const body = parsedBody as {
      error?: { code?: string; message?: string; trace_id?: string };
    } | null;
    rawCode = body?.error?.code ?? "";
    detail = body?.error?.message ?? "";
    traceId = body?.error?.trace_id ?? "";
  } catch {
    // non-JSON body (proxy error page etc.)
  }
  if (!traceId) {
    traceId = res.headers.get("x-trace-id")?.trim() || fallbackTraceId;
  }
  const retryAfter = res.headers.get("retry-after")?.trim() || undefined;

  // Internal failures (5xx / network) never expose the backend code or detail,
  // except explicitly whitelisted 503 codes that carry a curated safe copy.
  if (kind === "unavailable") {
    if (res.status === 503 && rawCode.trim() === "PROVIDER_CIRCUIT_OPEN") {
      const sanitized = sanitizeGatewayError(res.status, parsedBody);
      return new GatewayError("unavailable", sanitized.code, detail, traceId, {
        retryAfter,
        safeMessage: sanitized.message,
        safeMessageSpecific: sanitized.specific,
        diagnostics: {
          method: diagnostics?.method,
          path: diagnostics?.path,
          upstreamStatus: res.status,
          reason: "http_5xx",
        },
      });
    }
    const serverDetail =
      rawCode === "MODERATION_UNAVAILABLE" &&
      !detail.toUpperCase().includes("MODERATION_UNAVAILABLE")
        ? `MODERATION_UNAVAILABLE: ${detail}`
        : detail;
    return new GatewayError("unavailable", "UNAVAILABLE", serverDetail, traceId, {
      retryAfter,
      diagnostics: {
        method: diagnostics?.method,
        path: diagnostics?.path,
        upstreamStatus: res.status,
        reason: "http_5xx",
      },
    });
  }

  const sanitized = sanitizeGatewayError(res.status, parsedBody);
  const code = sanitized.code || rawCode || undefined;
  const quote =
    res.status === 409 && sanitized.code === "ADDRESS_FEE_CHANGED"
      ? (extractSafeAddressFeeQuote(parsedBody) ?? undefined)
      : undefined;
  const details = extractEnvelopeDetails(parsedBody);

  return new GatewayError(kind, code, detail, traceId, {
    retryAfter,
    safeMessage: sanitized.message,
    safeMessageSpecific: sanitized.specific,
    quote,
    details,
  });
}

/**
 * True ONLY when the gateway specifically reports that a shop has not declared a bank account yet
 * (`404 NOT_FOUND` with bank-account detail), so `/api/admin/shops/[id]/bank-account` can return
 * `200 { bank_account: null }` without masking other 404/auth/upstream errors.
 */
export function isShopBankAccountNotFoundError(err: unknown): boolean {
  return (
    err instanceof GatewayError &&
    err.kind === "not_found" &&
    err.code === "NOT_FOUND" &&
    err.detail.toLowerCase().includes("bank account")
  );
}

/** Structured JSON log line with RFC3339 timestamp, trace_id, and PII/secret redaction. */
export function logServer(level: "info" | "warn" | "error", msg: string, fields: object = {}) {
  const safeFields = redactLogFields(fields as Record<string, unknown>);
  const explicitTraceId = typeof safeFields.trace_id === "string" ? safeFields.trace_id.trim() : "";
  const traceId = explicitTraceId || getActiveOtelTraceId();
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    msg: scrubLogString(msg),
    service: "web-bff",
    ...safeFields,
    trace_id: traceId,
  });
  if (level === "error") console.error(line);
  else console.log(line);
}

/**
 * Convert any thrown value into a safe JSON error response.
 * `messages` overrides the Vietnamese text per `code` (or per kind), e.g.
 * `{ FAILED_PRECONDITION: "Sản phẩm vừa hết hàng." }`.
 */
export function errorResponse(
  err: unknown,
  messages: Record<string, string> = {},
  fallbackTraceId = ""
): Response {
  const e =
    err instanceof GatewayError
      ? err
      : new GatewayError("unavailable", "UNAVAILABLE", String(err), fallbackTraceId);
  const traceId = e.traceId || fallbackTraceId || getActiveOtelTraceId();
  if (!(err instanceof GatewayError)) {
    logServer("error", "bff_unhandled_error", {
      trace_id: traceId,
      error: err instanceof Error ? err.name : typeof err,
    });
  } else if (e.kind === "unavailable") {
    const diag: Record<string, unknown> = { trace_id: traceId };
    if (e.diagnostics?.method) diag.method = e.diagnostics.method;
    if (e.diagnostics?.path) diag.path = e.diagnostics.path;
    if (e.diagnostics?.upstreamStatus !== undefined) {
      diag.upstream_status = e.diagnostics.upstreamStatus;
    }
    if (e.diagnostics?.reason) diag.reason = e.diagnostics.reason;
    logServer("warn", "bff_gateway_unavailable", diag);
  }
  const specificCodeOverride =
    !GENERIC_GATEWAY_ERROR_CODES.has(e.code) && messages[e.code] !== undefined
      ? messages[e.code]
      : undefined;
  const preferKindMessage = e.kind === "payload_too_large" || e.kind === "unsupported_media";
  const message =
    specificCodeOverride ??
    (e.safeMessageSpecific ? e.safeMessage : undefined) ??
    messages[e.code] ??
    messages[e.kind] ??
    (preferKindMessage ? SAFE_MESSAGES[e.kind] : (e.safeMessage ?? SAFE_MESSAGES[e.kind]));
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (e.retryAfter && (e.status === 429 || e.status === 503)) {
    headers["Retry-After"] = e.retryAfter;
  }
  const payload: Record<string, unknown> = { error: { code: e.code, message } };
  if (e.status === 409 && e.code === "ADDRESS_FEE_CHANGED" && e.quote) {
    payload.quote = e.quote;
  }
  return Response.json(payload, { status: e.status, headers });
}
