// Server-side client for the NexusMart REST gateway. Import only from server components,
// route handlers and server actions.
import { SpanKind, SpanStatusCode, trace as otelTrace } from "@opentelemetry/api";
import { cookies, headers } from "next/headers";
import {
  ACCESS_COOKIE,
  GATEWAY_TIMEOUT_MS,
  GATEWAY_URL,
  REFRESH_COOKIE,
  baseCookie,
} from "./config";
import { GatewayError, errorFromResponse } from "./errors";
import { resolveForwardedClientIp } from "./http";
import { normalizeMetricRoute, observeGatewayCall } from "./metrics";
import { buildSafeGatewayUrl } from "./proxy-security";
import { sharedReadCache } from "./sharedReadCache";
import { clearAuthCookies, rotateRefreshToken, setAuthCookies, type TokenPair } from "./tokens";
import { getActiveOtelTraceContext, resolveTraceContext, type TraceContext } from "./trace";

type QueryValue = string | number | boolean | null | undefined;

export interface GwOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Appended as a query string; null/undefined/"" are skipped, arrays repeat the key. */
  query?: Record<string, QueryValue | QueryValue[]>;
  /** JSON-encoded request body. */
  body?: unknown;
  /**
   * "user" (default): attach the access token from the session cookie when present; on 401
   * rotate the refresh token once and retry (only where cookies are writable: route handlers and
   * server actions – in server components the error is thrown instead; middleware refreshes
   * ahead of time so this is rare). "none": anonymous call.
   */
  auth?: "user" | "none";
  /** Sent as the `Idempotency-Key` header (checkout, payments). */
  idempotencyKey?: string;
  /** Additional sanitized server-to-server headers (e.g. X-Refresh-Token). */
  headers?: Record<string, string>;
  /**
   * Forward the caller's live refresh token cookie in `X-Refresh-Token`, automatically updating
   * the header with the newly rotated refresh token on a 401 auto-refresh retry (H-03).
   */
  forwardRefreshTokenHeader?: boolean;
  timeoutMs?: number;
  /**
   * Public, cacheable read for long-lived reference data: only `false` (cache until
   * `revalidateTag`) or values `>= 3600` seconds enable Next.js fetch cache (implying
   * `auth: "none"` and reading no cookies/headers so the page can stay static/ISR). Values
   * `< 3600` never use the Next.js fetch cache; a GET with `auth: "none"` is then shared between
   * visitors for that long, at most `MAX_SHARED_READ_TTL_MS`, and `tags` do not clear it.
   */
  revalidate?: number | false;
  tags?: string[];
  /**
   * Explicit `"no-store"` bypasses Next.js fetch cache regardless of `revalidate` or `tags`.
   */
  cache?: "no-store";
}

/**
 * Call the gateway and return the parsed JSON body (undefined for 204).
 * Throws GatewayError for every failure (HTTP error, timeout, network, bad JSON).
 */
export async function gw<T>(path: string, opts: GwOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  // ponytail: Next 15.5 computes fetch-cache age with monotonic performance.now() against
  // wall-clock Date.now() lastModified, which goes negative and keeps short-TTL storefront
  // entries stale for hours after host/VM sleep. Only keep Next fetch cache for long-lived
  // reference data (`revalidate === false` or `>= 3600`s); upgrade path is a custom Next cache
  // handler that computes age with Date.now().
  const cacheable =
    opts.cache !== "no-store" &&
    (opts.revalidate === false || (typeof opts.revalidate === "number" && opts.revalidate >= 3600));
  const reqHeaders: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) reqHeaders["Content-Type"] = "application/json";
  if (opts.idempotencyKey) reqHeaders["Idempotency-Key"] = opts.idempotencyKey;
  if (opts.headers) {
    for (const [k, v] of Object.entries(opts.headers)) {
      if (!v || k.toLowerCase() === "authorization") continue;
      const clean = v.replace(/[\r\n]/g, "").trim();
      if (clean) reqHeaders[k] = clean;
    }
  }

  let store: Awaited<ReturnType<typeof cookies>> | undefined;
  let access: string | undefined;
  let refresh: string | undefined;
  let clientIp: string | null = null;
  let trace: TraceContext;
  // Stays unset for cacheable reads: headers() would make their page dynamic.
  let shopId: string | null = null;
  if (!cacheable) {
    // Forward the browser IP only when proxy headers are explicitly trusted so untrusted
    // callers cannot smuggle spoofed X-Forwarded-For/X-Real-IP headers through the BFF.
    const h = await headers();
    shopId = h.get("x-site-shop-id");
    clientIp = resolveForwardedClientIp(h);
    if (clientIp) reqHeaders["X-Forwarded-For"] = clientIp;
    const rawUA = h
      .get("user-agent")
      ?.replace(/[\r\n]/g, "")
      .trim();
    if (rawUA) reqHeaders["User-Agent"] = rawUA.slice(0, 256);
    trace = resolveTraceContext(h);
    reqHeaders["traceparent"] = trace.traceparent;
    if (trace.tracestate) reqHeaders["tracestate"] = trace.tracestate;
    if (opts.auth !== "none") {
      store = await cookies();
      access = store.get(ACCESS_COOKIE)?.value || undefined;
      if (opts.forwardRefreshTokenHeader) {
        refresh = store.get(REFRESH_COOKIE)?.value || undefined;
      }
    }
  } else {
    trace = resolveTraceContext(null);
    reqHeaders["traceparent"] = trace.traceparent;
  }

  const url = buildUrl(path, opts.query);
  const logPath = sanitizeLogPath(path);
  const send = (token?: string, refreshToken?: string) => {
    const hdrs: Record<string, string> = token
      ? { ...reqHeaders, Authorization: `Bearer ${token}` }
      : { ...reqHeaders };
    if (opts.forwardRefreshTokenHeader && refreshToken) {
      const cleanRt = refreshToken.replace(/[\r\n]/g, "").trim();
      if (cleanRt) hdrs["X-Refresh-Token"] = cleanRt;
    }
    return doFetch(
      url,
      {
        method,
        logPath,
        headers: hdrs,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        timeoutMs: opts.timeoutMs ?? GATEWAY_TIMEOUT_MS,
        retry: method === "GET",
        cacheable,
        revalidate: opts.revalidate,
        tags: opts.tags,
        traceId: trace.traceId,
        shopId,
      },
      0
    );
  };

  const load = async (): Promise<T> => {
    let res = await send(access, refresh);
    if (res.status === 401 && store) {
      const fresh = await refreshInPlace(store, trace, clientIp);
      if (fresh) res = await send(fresh.accessToken, fresh.refreshToken);
    }
    if (!res.ok) throw await errorFromResponse(res, trace.traceId, { method, path: logPath });
    if (res.status === 204) return undefined as T;
    try {
      return (await res.json()) as T;
    } catch {
      throw new GatewayError("unavailable", undefined, "", trace.traceId, {
        diagnostics: {
          method,
          path: logPath,
          upstreamStatus: res.status,
          reason: "invalid_json",
        },
      });
    }
  };

  // Every storefront page reads the same public lists, several times each. Without sharing them, a
  // visitor opening a few pages exceeds the gateway's per-IP limits.
  const shared =
    method === "GET" &&
    opts.auth === "none" &&
    opts.cache !== "no-store" &&
    !opts.headers &&
    !cacheable &&
    typeof opts.revalidate === "number" &&
    opts.revalidate > 0;
  return shared ? sharedReadCache.read(url, (opts.revalidate as number) * 1000, load) : load();
}

export interface GwRawOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, QueryValue | QueryValue[]>;
  /** JSON-encoded request body (ignored if `rawBody` is provided). */
  body?: unknown;
  /** Raw request body (e.g. Uint8Array / FormData for multipart CSV imports). */
  rawBody?: BodyInit;
  /** Explicit Content-Type header for `rawBody`. */
  contentType?: string;
  auth?: "user" | "none";
  accept?: string;
  idempotencyKey?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Call the gateway and return the raw 2xx `Response` (used by SSE streaming proxies,
 * HTML/PDF shipping labels, CSV exports, and multipart uploads).
 * Attaches the user's session cookie JWT when present, rotates once on 401, and throws
 * `GatewayError` on non-2xx or transport errors so callers never leak upstream internals.
 */
export async function gwRaw(path: string, opts: GwRawOptions = {}): Promise<Response> {
  const method = opts.method ?? "GET";
  const reqHeaders: Record<string, string> = {
    Accept: opts.accept ?? "text/event-stream",
  };
  if (opts.contentType) {
    reqHeaders["Content-Type"] = opts.contentType;
  } else if (opts.rawBody === undefined && opts.body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
  }
  if (opts.idempotencyKey) reqHeaders["Idempotency-Key"] = opts.idempotencyKey;

  const h = await headers();
  const clientIp = resolveForwardedClientIp(h);
  if (clientIp) reqHeaders["X-Forwarded-For"] = clientIp;
  const trace = resolveTraceContext(h);
  reqHeaders["traceparent"] = trace.traceparent;
  if (trace.tracestate) reqHeaders["tracestate"] = trace.tracestate;

  let store: Awaited<ReturnType<typeof cookies>> | undefined;
  let access: string | undefined;
  if (opts.auth !== "none") {
    store = await cookies();
    access = store.get(ACCESS_COOKIE)?.value || undefined;
  }

  const url = buildUrl(path, opts.query);
  const logPath = sanitizeLogPath(path);
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const payload: BodyInit | undefined =
    opts.rawBody !== undefined
      ? opts.rawBody
      : opts.body === undefined
        ? undefined
        : JSON.stringify(opts.body);

  const send = async (token?: string): Promise<Response> => {
    const signals: AbortSignal[] = [AbortSignal.timeout(timeoutMs)];
    if (opts.signal) signals.push(opts.signal);
    const combinedSignal =
      signals.length > 1 && typeof AbortSignal.any === "function"
        ? AbortSignal.any(signals)
        : (opts.signal ?? signals[0]);
    const baseHeaders = token ? { ...reqHeaders, Authorization: `Bearer ${token}` } : reqHeaders;
    try {
      return await observeGatewayCall(
        method,
        logPath,
        () =>
          withGatewayClientSpan(method, logPath, baseHeaders, (tracedHeaders) =>
            fetch(url, {
              method,
              headers: tracedHeaders,
              body: payload,
              cache: "no-store",
              signal: combinedSignal,
            })
          ),
        h.get("x-site-shop-id"),
        opts.signal
      );
    } catch (err) {
      throw new GatewayError("unavailable", undefined, "", trace.traceId, {
        diagnostics: {
          method,
          path: logPath,
          reason: classifyFetchError(err),
        },
      });
    }
  };

  let res = await send(access);
  if (res.status === 401 && store) {
    const fresh = await refreshInPlace(store, trace, clientIp);
    if (fresh) res = await send(fresh.accessToken);
  }
  if (!res.ok) throw await errorFromResponse(res, trace.traceId, { method, path: logPath });
  return res;
}

function sanitizeLogPath(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return normalized.split("?")[0] || "/";
}

function classifyFetchError(err: unknown): "timeout" | "network" {
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return "timeout";
  }
  return "network";
}

function buildUrl(path: string, query?: GwOptions["query"]): string {
  try {
    return buildSafeGatewayUrl(GATEWAY_URL, path, query);
  } catch {
    throw new GatewayError("invalid", "INVALID_ARGUMENT");
  }
}

interface FetchInit {
  method: string;
  logPath: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  retry: boolean;
  cacheable: boolean;
  revalidate?: number | false;
  tags?: string[];
  traceId: string;
  shopId: string | null;
}

async function withGatewayClientSpan<T extends { status: number }>(
  method: string,
  logPath: string,
  baseHeaders: Record<string, string>,
  fn: (headers: Record<string, string>) => Promise<T>
): Promise<T> {
  if (!getActiveOtelTraceContext()) {
    return fn(baseHeaders);
  }
  const route = normalizeMetricRoute(logPath);
  const tracer = otelTrace.getTracer("web");
  return tracer.startActiveSpan(
    `gateway ${method} ${route}`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        "http.request.method": method,
        "url.path": route,
        "peer.service": "gateway",
      },
    },
    async (span) => {
      try {
        const spanTrace = getActiveOtelTraceContext();
        const tracedHeaders = spanTrace
          ? {
              ...baseHeaders,
              traceparent: spanTrace.traceparent,
              ...(spanTrace.tracestate ? { tracestate: spanTrace.tracestate } : {}),
            }
          : baseHeaders;
        const res = await fn(tracedHeaders);
        span.setAttribute("http.response.status_code", res.status);
        if (res.status >= 500) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${res.status}` });
        }
        return res;
      } catch (err) {
        if (err instanceof Error) {
          span.recordException(err);
          span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
        } else {
          span.setStatus({ code: SpanStatusCode.ERROR });
        }
        throw err;
      } finally {
        span.end();
      }
    }
  );
}

async function doFetch(url: string, init: FetchInit, attempt = 0): Promise<Response> {
  try {
    const res = await observeGatewayCall(
      init.method,
      init.logPath,
      () =>
        withGatewayClientSpan(init.method, init.logPath, init.headers, (tracedHeaders) =>
          fetch(url, {
            method: init.method,
            headers: tracedHeaders,
            body: init.body,
            signal: AbortSignal.timeout(init.timeoutMs),
            ...(init.cacheable
              ? { next: { revalidate: init.revalidate, tags: init.tags } }
              : { cache: "no-store" as const }),
          })
        ),
      init.shopId
    );
    // One retry with backoff for idempotent reads on transient upstream failures.
    if (init.retry && attempt === 0 && [502, 503, 504].includes(res.status)) {
      await sleep(200);
      return doFetch(url, init, 1);
    }
    return res;
  } catch (err) {
    if (init.retry && attempt === 0) {
      await sleep(200);
      return doFetch(url, init, 1);
    }
    throw new GatewayError("unavailable", undefined, "", init.traceId, {
      diagnostics: {
        method: init.method,
        path: init.logPath,
        reason: classifyFetchError(err),
      },
    });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Rotate the session after a 401. Returns the new access token, or null if the session is dead
 * or cookies are read-only here (server component render) – rotating without persisting the new
 * refresh token would get the whole token family revoked on the next request.
 */
async function refreshInPlace(
  store: Awaited<ReturnType<typeof cookies>>,
  trace?: Pick<TraceContext, "traceparent" | "tracestate">,
  clientIp?: string | null
): Promise<TokenPair | null> {
  const rt = store.get(REFRESH_COOKIE)?.value;
  if (!rt) return null;
  try {
    store.set(ACCESS_COOKIE, "", { ...baseCookie, maxAge: 0 }); // throws when read-only
  } catch {
    return null;
  }
  const pair = await rotateRefreshToken(rt, trace, { clientIp });
  if (!pair) {
    clearAuthCookies(store);
    return null;
  }
  setAuthCookies(store, pair);
  return pair;
}
