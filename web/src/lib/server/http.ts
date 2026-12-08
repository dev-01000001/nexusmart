// Route-handler plumbing: CSRF origin check, proxy-header trust gating, bounded body parsing,
// and uniform error handling.
import type { NextRequest } from "next/server";
import { sanitizeNextPath } from "../redirect.ts";
import { isTrustedProxyHeadersEnabled } from "./config.ts";
import { GatewayError, errorResponse } from "./errors.ts";
import { MAX_BFF_BODY_BYTES, readBoundedBody, readBoundedJson } from "./proxy-security.ts";
import { extractTraceId } from "./trace.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const MAX_FORWARDED_FOR_HOPS = 10;
const HEADER_NEWLINE_RE = /[\r\n]/;

export interface ProxyTrustOptions {
  /** Override `TRUST_PROXY_HEADERS` env check (mainly for unit tests). */
  trustProxyHeaders?: boolean;
}

function firstForwardedValue(raw: string | null): string {
  if (!raw) return "";
  return raw.split(",")[0]?.trim() ?? "";
}

export function isPrefetchRequest(
  input: Pick<Headers, "get"> | { headers: Pick<Headers, "get"> }
): boolean {
  const headers = "get" in input ? input : input.headers;
  if (
    headers.get("next-router-prefetch") !== null ||
    headers.get("next-router-segment-prefetch") !== null ||
    headers.get("x-middleware-prefetch") !== null ||
    headers.get("x-nextjs-data") !== null
  ) {
    return true;
  }
  for (const name of ["purpose", "sec-purpose", "x-purpose"]) {
    const val = headers.get(name)?.toLowerCase();
    if (val && val.includes("prefetch")) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve the effective request host strictly from the HTTP `Host` header (then `fallbackHost`).
 * Always ignores `x-forwarded-host`, even when `TRUST_PROXY_HEADERS=true` (ingress-nginx preserves
 * `Host` by default; trusting `x-forwarded-host` allows tenant switching, login redirect hijacking,
 * and cache-key skew on direct pod access).
 */
export function resolveRequestHost(headers: Pick<Headers, "get">, fallbackHost = ""): string {
  return headers.get("host")?.trim() || fallbackHost;
}

/**
 * Resolve the effective request protocol (`http` or `https`). Ignores `x-forwarded-proto` unless
 * `TRUST_PROXY_HEADERS=true`, falling back to the incoming request URL protocol.
 * When `TRUST_PROXY_HEADERS=true`, the front reverse proxy MUST overwrite (never append to)
 * `X-Forwarded-Proto` so untrusted clients cannot spoof the leftmost protocol entry.
 */
export function resolveRequestProto(
  headers: Pick<Headers, "get">,
  rawUrl: string,
  opts: ProxyTrustOptions = {}
): string {
  const trustProxy = opts.trustProxyHeaders ?? isTrustedProxyHeadersEnabled();
  if (trustProxy) {
    const forwarded = firstForwardedValue(headers.get("x-forwarded-proto")).toLowerCase();
    if (forwarded === "http" || forwarded === "https") return forwarded;
  }
  return safeUrlProtocol(rawUrl);
}

/**
 * Resolve the forwarded visitor IP header value to pass to the gateway. Returns `null` when
 * `TRUST_PROXY_HEADERS` is disabled so untrusted clients cannot smuggle spoofed
 * `X-Forwarded-For` / `X-Real-IP` headers through the BFF.
 *
 * When `TRUST_PROXY_HEADERS=true`, forwards the sanitized `X-Forwarded-For` chain (dropping empty
 * entries, keeping at most the last 10 hops, and rejecting CR/LF characters) rather than selecting
 * the leftmost hop, so the gateway scans right-to-left against `TRUSTED_PROXIES`.
 */
export function resolveForwardedClientIp(
  headers: Pick<Headers, "get">,
  opts: ProxyTrustOptions = {}
): string | null {
  const trustProxy = opts.trustProxyHeaders ?? isTrustedProxyHeadersEnabled();
  if (!trustProxy) return null;

  const rawXff = headers.get("x-forwarded-for");
  if (rawXff !== null) {
    if (HEADER_NEWLINE_RE.test(rawXff)) return null;
    const hops = rawXff
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      return hops.slice(-MAX_FORWARDED_FOR_HOPS).join(", ");
    }
  }

  const rawRealIp = headers.get("x-real-ip");
  if (rawRealIp !== null) {
    if (HEADER_NEWLINE_RE.test(rawRealIp)) return null;
    const realIp = rawRealIp.trim();
    if (realIp) return realIp;
  }

  return null;
}

/**
 * Build the login redirect URL used by middleware for unauthenticated protected routes,
 * always deriving host from `Host` (never `x-forwarded-host`), honoring `x-forwarded-proto`
 * ONLY when `TRUST_PROXY_HEADERS=true`, and neutralizing open-redirect dot-segment vectors
 * via `sanitizeNextPath`.
 */
export function buildLoginRedirectUrl(
  req: {
    url: string;
    headers: Pick<Headers, "get">;
    nextUrl?: { pathname: string; search: string; protocol: string; host: string };
  },
  opts: ProxyTrustOptions = {}
): URL {
  const urlObj = req.nextUrl ?? new URL(req.url);
  const nextTarget = sanitizeNextPath(`${urlObj.pathname}${urlObj.search}`, "");
  const proto =
    resolveRequestProto(req.headers, req.url, opts) ||
    urlObj.protocol.replace(/:$/, "").toLowerCase() ||
    "http";
  const host = resolveRequestHost(req.headers, urlObj.host);

  let target: URL;
  try {
    target = new URL("/login", `${proto}://${host}`);
  } catch {
    target = new URL("/login", req.url);
  }
  if (nextTarget) {
    target.searchParams.set("next", nextTarget);
  }
  return target;
}

/**
 * CSRF guard for write requests. Checks Fetch-Metadata (`Sec-Fetch-Site`), then requires the
 * `Origin` header (or `Referer` fallback ONLY when `Origin` is absent) to be EXACTLY the `Host`
 * serving this request (always ignoring `x-forwarded-host`, and ignoring `x-forwarded-proto`
 * unless `TRUST_PROXY_HEADERS=true`). Every site and the root host are separate origins: a write
 * from another site or from the root host is rejected. Also rejects `Origin: null`,
 * cross-site/same-site Fetch-Metadata, and requests carrying neither `Origin` nor `Referer`
 * with 403 `BAD_ORIGIN`. Server actions are already origin-checked by Next; route handlers must
 * call this (`apiRoute` does it automatically for non-GET/HEAD/OPTIONS methods).
 */
export function assertSameOrigin(req: Request, opts: ProxyTrustOptions = {}): void {
  const bad = () => new GatewayError("forbidden", "BAD_ORIGIN");
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site" || fetchSite === "same-site") throw bad();

  const rawOrigin = req.headers.get("origin");
  let candidate: string | null = null;
  if (rawOrigin !== null) {
    if (!rawOrigin || rawOrigin === "null") throw bad();
    candidate = rawOrigin;
  } else {
    const referer = req.headers.get("referer");
    if (!referer) throw bad();
    candidate = referer;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw bad();
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw bad();

  const rawHost = resolveRequestHost(req.headers, "").toLowerCase();
  const expectedProto = resolveRequestProto(req.headers, req.url, opts);
  if (!rawHost) throw bad();
  let expectedHost: string;
  try {
    expectedHost = new URL(`${expectedProto === "https" ? "https" : "http"}://${rawHost}`).host;
  } catch {
    throw bad();
  }
  if (!expectedHost || parsed.host !== expectedHost) throw bad();

  if (
    (expectedProto === "http" || expectedProto === "https") &&
    parsed.protocol !== `${expectedProto}:`
  ) {
    throw bad();
  }
}

function safeUrlProtocol(rawUrl: string): string {
  try {
    return new URL(rawUrl).protocol.replace(/:$/, "").toLowerCase();
  } catch {
    return "";
  }
}

type Handler<C> = (req: NextRequest, ctx: C) => Promise<Response>;

/**
 * Wrap a route handler: CSRF check for non-GET methods, and any thrown error (GatewayError or
 * unexpected) becomes `{ error: { code, message } }` with a safe status. `messages` overrides the
 * Vietnamese text per code/kind.
 *
 *   export const POST = apiRoute(async (req) => { ... return Response.json(data); });
 */
export function apiRoute<C = unknown>(
  fn: Handler<C>,
  opts: { messages?: Record<string, string> } = {}
): Handler<C> {
  return async (req, ctx) => {
    try {
      if (!SAFE_METHODS.has(req.method)) assertSameOrigin(req);
      return await fn(req, ctx);
    } catch (err) {
      // Let Next handle its own control-flow errors (redirect()/notFound()).
      if (isNextControlFlow(err)) throw err;
      return errorResponse(err, opts.messages, extractTraceId(req.headers.get("traceparent")));
    }
  };
}

/** Parse a bounded JSON body (max 2 MiB by default), throwing 413 or 400 GatewayError. */
export async function readJson<T>(req: Request, maxBytes = MAX_BFF_BODY_BYTES): Promise<T> {
  const parsed = await readBoundedJson<T>(req, maxBytes);
  if (!parsed.ok) {
    if (parsed.status === 413) {
      throw new GatewayError("payload_too_large", "PAYLOAD_TOO_LARGE");
    }
    throw new GatewayError("invalid", "INVALID_JSON");
  }
  return parsed.data;
}

/**
 * Parse an optional bounded JSON body (max 2 MiB by default).
 * Returns `null` when the body is empty/whitespace; throws 413 on oversized bodies
 * or 400 `INVALID_JSON` when non-empty malformed JSON is provided (L1).
 */
export async function readOptionalJson<T>(
  req: Request,
  maxBytes = MAX_BFF_BODY_BYTES
): Promise<T | null> {
  const res = await readBoundedBody(req, maxBytes);
  if (!res.ok) {
    throw new GatewayError("payload_too_large", "PAYLOAD_TOO_LARGE");
  }
  const text = new TextDecoder().decode(res.body).trim();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GatewayError("invalid", "INVALID_JSON");
  }
}

function isNextControlFlow(err: unknown): boolean {
  const digest = (err as { digest?: unknown } | null)?.digest;
  return (
    typeof digest === "string" && /^(NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR)/.test(digest)
  );
}
