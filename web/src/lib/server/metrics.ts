// In-process Prometheus metrics for the Next.js BFF (no third-party dependencies).
// Tracks gateway calls (method, normalized route, status class), latency histogram, load per
// shop site, process RSS memory, and process uptime, plus access guards for GET /api/metrics.
import { createHash, timingSafeEqual } from "node:crypto";

export const GATEWAY_DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;

export const SHOP_GATEWAY_DURATION_BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5] as const;

const GATEWAY_STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx", "error"] as const;
export type GatewayStatusClass = (typeof GATEWAY_STATUS_CLASSES)[number];

const SHOP_REQUEST_KINDS = ["page", "api", "media"] as const;
export type ShopRequestKind = (typeof SHOP_REQUEST_KINDS)[number];

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const MAX_ROUTE_SERIES = 256;
const MAX_SHOPS = 500;
const OVERFLOW_LABEL = "__other__";
const HEADER_NEWLINE_RE = /[\r\n]/;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS_RE = /^\d+$/;
const LONG_HEX_RE = /^[0-9a-f]{16,}$/i;
const PREFIXED_ID_RE =
  /^(?:(?:NM|TRK|SHP|INV|RET|REF|ORD|PAY|SKU)-[A-Z0-9-]+|(?:ord|pay|usr|shp|prd|sku|cat|ret|ref|job|conv|msg|tkt)_[A-Za-z0-9_-]{4,})$/i;
const DYNAMIC_PARENT_SEGMENTS = new Set([
  "by-host",
  "by-slug",
  "slug",
  "labels",
  "code",
  "kyc-documents",
]);

interface HistogramEntry {
  method: string;
  route: string;
  buckets: number[];
  count: number;
  sum: number;
}

interface CounterEntry {
  method: string;
  route: string;
  status: GatewayStatusClass;
  value: number;
}

interface ShopEntry {
  requests: Record<ShopRequestKind, number>;
  gatewayCalls: Record<GatewayStatusClass, number>;
  buckets: number[];
  count: number;
  sum: number;
}

interface MetricsRegistry {
  counters: Map<string, CounterEntry>;
  histograms: Map<string, HistogramEntry>;
  knownRoutes: Set<string>;
  shops: Map<string, ShopEntry>;
}

declare global {
  var __NM_WEB_METRICS__: MetricsRegistry | undefined;
}

function getRegistry(): MetricsRegistry {
  if (!globalThis.__NM_WEB_METRICS__) {
    globalThis.__NM_WEB_METRICS__ = {
      counters: new Map(),
      histograms: new Map(),
      knownRoutes: new Set(),
      shops: new Map(),
    };
  }
  return globalThis.__NM_WEB_METRICS__;
}

export function resetMetricsForTest(): void {
  const reg = getRegistry();
  reg.counters.clear();
  reg.histograms.clear();
  reg.knownRoutes.clear();
  reg.shops.clear();
}

export function normalizeMetricMethod(method: string): string {
  const upper = (method || "").trim().toUpperCase();
  return ALLOWED_METHODS.has(upper) ? upper : "OTHER";
}

export function classifyGatewayStatus(status: number | "error"): GatewayStatusClass {
  if (status === "error" || typeof status !== "number" || !Number.isFinite(status)) {
    return "error";
  }
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500 && status < 600) return "5xx";
  return "error";
}

/**
 * Normalizes a gateway request path by stripping query/hash and collapsing dynamic
 * IDs (UUIDs, numeric IDs, long hex strings, prefixed IDs, and dynamic lookup segments) to `:id`.
 */
export function normalizeMetricRoute(rawPath: string): string {
  const trimmed = (rawPath || "").trim();
  if (!trimmed) return "/";
  const withoutQuery = trimmed.split("?")[0]?.split("#")[0] || "/";
  const prefixed = withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
  const rawSegments = prefixed.split("/").filter(Boolean);
  if (rawSegments.length === 0) return "/";

  const out: string[] = [];
  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i]!;
    const prev = i > 0 ? rawSegments[i - 1]!.toLowerCase() : "";
    const prevPrev = i > 1 ? rawSegments[i - 2]!.toLowerCase() : "";

    if (
      DYNAMIC_PARENT_SEGMENTS.has(prev) ||
      prevPrev === "kyc-documents" ||
      UUID_RE.test(seg) ||
      DIGITS_RE.test(seg) ||
      LONG_HEX_RE.test(seg) ||
      PREFIXED_ID_RE.test(seg)
    ) {
      out.push(":id");
    } else {
      out.push(seg);
    }
  }
  return `/${out.join("/")}`;
}

function boundedRouteKey(reg: MetricsRegistry, method: string, route: string): string {
  const pairKey = `${method} ${route}`;
  if (reg.knownRoutes.has(pairKey)) return route;
  if (reg.knownRoutes.size < MAX_ROUTE_SERIES) {
    reg.knownRoutes.add(pairKey);
    return route;
  }
  return OVERFLOW_LABEL;
}

export function recordGatewayCall(
  method: string,
  path: string,
  status: number | "error",
  durationSeconds: number
): void {
  const reg = getRegistry();
  const normMethod = normalizeMetricMethod(method);
  const normRoute = boundedRouteKey(reg, normMethod, normalizeMetricRoute(path));
  const statusClass = classifyGatewayStatus(status);
  const safeDuration =
    Number.isFinite(durationSeconds) && durationSeconds >= 0 ? durationSeconds : 0;

  const counterKey = `${normMethod}\0${normRoute}\0${statusClass}`;
  let counter = reg.counters.get(counterKey);
  if (!counter) {
    counter = { method: normMethod, route: normRoute, status: statusClass, value: 0 };
    reg.counters.set(counterKey, counter);
  }
  counter.value += 1;

  const histKey = `${normMethod}\0${normRoute}`;
  let hist = reg.histograms.get(histKey);
  if (!hist) {
    hist = {
      method: normMethod,
      route: normRoute,
      buckets: new Array<number>(GATEWAY_DURATION_BUCKETS.length).fill(0),
      count: 0,
      sum: 0,
    };
    reg.histograms.set(histKey, hist);
  }
  hist.count += 1;
  hist.sum += safeDuration;
  for (let i = 0; i < GATEWAY_DURATION_BUCKETS.length; i += 1) {
    if (safeDuration <= GATEWAY_DURATION_BUCKETS[i]!) {
      hist.buckets[i] = (hist.buckets[i] ?? 0) + 1;
    }
  }
}

/** Null for anything but a uuid. All series of a shop start at 0, so rate() sees its first error. */
function shopEntry(shopId: string): ShopEntry | null {
  if (!UUID_RE.test(shopId)) return null;
  const { shops } = getRegistry();
  let key = shopId.toLowerCase();
  if (!shops.has(key) && shops.size >= MAX_SHOPS) key = OVERFLOW_LABEL;
  let entry = shops.get(key);
  if (!entry) {
    entry = {
      requests: { page: 0, api: 0, media: 0 },
      gatewayCalls: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, error: 0 },
      buckets: new Array<number>(SHOP_GATEWAY_DURATION_BUCKETS.length).fill(0),
      count: 0,
      sum: 0,
    };
    shops.set(key, entry);
  }
  return entry;
}

/** Counts one visitor request to a published shop site. */
export function recordShopRequest(shopId: string, kind: ShopRequestKind): void {
  const entry = shopEntry(shopId);
  if (entry) entry.requests[kind] += 1;
}

export function recordShopGatewayCall(
  shopId: string,
  status: number | "error",
  durationSeconds: number
): void {
  const entry = shopEntry(shopId);
  if (!entry) return;
  entry.gatewayCalls[classifyGatewayStatus(status)] += 1;
  entry.count += 1;
  entry.sum += durationSeconds;
  SHOP_GATEWAY_DURATION_BUCKETS.forEach((le, i) => {
    if (durationSeconds <= le) entry.buckets[i]! += 1;
  });
}

/**
 * Wraps a gateway fetch call, recording its status class and latency without changing behavior.
 * `shopId` is the middleware's `x-site-shop-id` header: with it the call also counts for that shop.
 */
export async function observeGatewayCall<T extends { status: number }>(
  method: string,
  path: string,
  fn: () => Promise<T>,
  shopId?: string | null,
  visitorSignal?: AbortSignal
): Promise<T> {
  const startedAt = performance.now();
  const record = (status: number | "error") => {
    const seconds = (performance.now() - startedAt) / 1000;
    recordGatewayCall(method, path, status, seconds);
    // A visitor who leaves before the answer is not an error of the shop's backend.
    if (shopId && !(status === "error" && visitorSignal?.aborted)) {
      recordShopGatewayCall(shopId, status, seconds);
    }
  };
  try {
    const res = await fn();
    record(res.status);
    return res;
  } catch (err) {
    record("error");
    throw err;
  }
}

function escapeLabelValue(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function formatFloat(val: number): string {
  if (!Number.isFinite(val)) return "0";
  return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6)));
}

export function renderPrometheusMetrics(): string {
  const reg = getRegistry();
  const lines: string[] = [];

  lines.push("# HELP http_requests_total Total BFF gateway HTTP calls processed by web");
  lines.push("# TYPE http_requests_total counter");
  const sortedCounters = Array.from(reg.counters.values()).sort((a, b) =>
    `${a.method}|${a.route}|${a.status}`.localeCompare(`${b.method}|${b.route}|${b.status}`)
  );
  for (const c of sortedCounters) {
    lines.push(
      `http_requests_total{service="web",method="${escapeLabelValue(c.method)}",route="${escapeLabelValue(c.route)}",status="${escapeLabelValue(c.status)}"} ${c.value}`
    );
  }

  lines.push("# HELP http_request_duration_seconds BFF gateway HTTP call duration in seconds");
  lines.push("# TYPE http_request_duration_seconds histogram");
  const sortedHists = Array.from(reg.histograms.values()).sort((a, b) =>
    `${a.method}|${a.route}`.localeCompare(`${b.method}|${b.route}`)
  );
  for (const h of sortedHists) {
    const baseLabels = `service="web",method="${escapeLabelValue(h.method)}",route="${escapeLabelValue(h.route)}"`;
    for (let i = 0; i < GATEWAY_DURATION_BUCKETS.length; i += 1) {
      lines.push(
        `http_request_duration_seconds_bucket{${baseLabels},le="${GATEWAY_DURATION_BUCKETS[i]}"} ${h.buckets[i] ?? 0}`
      );
    }
    lines.push(`http_request_duration_seconds_bucket{${baseLabels},le="+Inf"} ${h.count}`);
    lines.push(`http_request_duration_seconds_sum{${baseLabels}} ${formatFloat(h.sum)}`);
    lines.push(`http_request_duration_seconds_count{${baseLabels}} ${h.count}`);
  }

  const shops = Array.from(reg.shops, ([id, entry]) => ({
    labels: `service="web",shop_id="${escapeLabelValue(id)}"`,
    entry,
  })).sort((a, b) => a.labels.localeCompare(b.labels));

  lines.push("# HELP nexusmart_web_shop_requests_total Visitor requests to published shop sites");
  lines.push("# TYPE nexusmart_web_shop_requests_total counter");
  for (const { labels, entry } of shops) {
    for (const kind of SHOP_REQUEST_KINDS) {
      lines.push(
        `nexusmart_web_shop_requests_total{${labels},kind="${kind}"} ${entry.requests[kind]}`
      );
    }
  }

  lines.push("# HELP nexusmart_web_shop_gateway_requests_total Gateway calls made for a shop site");
  lines.push("# TYPE nexusmart_web_shop_gateway_requests_total counter");
  for (const { labels, entry } of shops) {
    for (const status of GATEWAY_STATUS_CLASSES) {
      lines.push(
        `nexusmart_web_shop_gateway_requests_total{${labels},status="${status}"} ${entry.gatewayCalls[status]}`
      );
    }
  }

  const shopDuration = "nexusmart_web_shop_gateway_request_duration_seconds";
  lines.push(`# HELP ${shopDuration} Duration of gateway calls made for a shop site in seconds`);
  lines.push(`# TYPE ${shopDuration} histogram`);
  for (const { labels, entry } of shops) {
    SHOP_GATEWAY_DURATION_BUCKETS.forEach((le, i) => {
      lines.push(`${shopDuration}_bucket{${labels},le="${le}"} ${entry.buckets[i]}`);
    });
    lines.push(`${shopDuration}_bucket{${labels},le="+Inf"} ${entry.count}`);
    lines.push(`${shopDuration}_sum{${labels}} ${formatFloat(entry.sum)}`);
    lines.push(`${shopDuration}_count{${labels}} ${entry.count}`);
  }

  const rssBytes =
    typeof process !== "undefined" && typeof process.memoryUsage === "function"
      ? process.memoryUsage().rss
      : 0;
  const uptimeSeconds =
    typeof process !== "undefined" && typeof process.uptime === "function" ? process.uptime() : 0;

  lines.push("# HELP process_resident_memory_bytes Resident memory size in bytes");
  lines.push("# TYPE process_resident_memory_bytes gauge");
  lines.push(`process_resident_memory_bytes{service="web"} ${rssBytes}`);

  lines.push("# HELP process_uptime_seconds Process uptime in seconds");
  lines.push("# TYPE process_uptime_seconds gauge");
  lines.push(`process_uptime_seconds{service="web"} ${formatFloat(uptimeSeconds)}`);

  return `${lines.join("\n")}\n`;
}

function constantTimeTokenEq(provided: string, expected: string): boolean {
  const hProvided = createHash("sha256").update(provided, "utf8").digest();
  const hExpected = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(hProvided, hExpected);
}

function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader || HEADER_NEWLINE_RE.test(authHeader)) return null;
  const trimmed = authHeader.trim();
  const spaceIdx = trimmed.search(/\s/);
  if (spaceIdx <= 0) return null;
  const scheme = trimmed.slice(0, spaceIdx);
  if (scheme.toLowerCase() !== "bearer") return null;
  const token = trimmed.slice(spaceIdx + 1).trim();
  return token || null;
}

function parseStrictIpv4(raw: string): [number, number, number, number] | null {
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function stripIpFormatting(raw: string): string {
  let cleaned = raw.trim().toLowerCase();
  if (!cleaned || HEADER_NEWLINE_RE.test(cleaned)) return "";

  if (cleaned.startsWith("[")) {
    const closeIdx = cleaned.indexOf("]");
    if (closeIdx <= 1) return "";
    const after = cleaned.slice(closeIdx + 1);
    if (after && !/^:\d{1,5}$/.test(after)) return "";
    cleaned = cleaned.slice(1, closeIdx);
  } else {
    const firstColon = cleaned.indexOf(":");
    const lastColon = cleaned.lastIndexOf(":");
    if (firstColon !== -1 && firstColon === lastColon) {
      const port = cleaned.slice(firstColon + 1);
      if (!/^\d{1,5}$/.test(port)) return "";
      cleaned = cleaned.slice(0, firstColon);
    }
  }

  if (cleaned.startsWith("::ffff:")) {
    cleaned = cleaned.slice("::ffff:".length);
  }
  return cleaned;
}

/**
 * Returns true ONLY for internal/loopback source addresses:
 * 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, IPv4-mapped IPv6 variants, and ::1.
 */
export function isInternalIp(rawIp: string | null | undefined): boolean {
  if (!rawIp) return false;
  const ip = stripIpFormatting(rawIp);
  if (!ip) return false;
  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return true;

  const v4 = parseStrictIpv4(ip);
  if (!v4) return false;
  const [a, b] = v4;
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  return false;
}

export interface MetricsAuthRequest {
  headers: Pick<Headers, "get">;
  ip?: string | null;
}

/**
 * Authorizes GET /api/metrics requests.
 * - When `METRICS_TOKEN` env is configured, ONLY a matching `Authorization: Bearer <METRICS_TOKEN>`
 *   is authorized (never falls back to IP checks).
 * - When `METRICS_TOKEN` is empty/unset, allowed ONLY when the request has NO `cf-connecting-ip`
 *   header, NO external IP in `x-forwarded-for`/`x-real-ip`, AND a verified internal source IP
 *   (127.0.0.0/8, 10/8, 172.16/12, 192.168/16, ::1).
 * Fails closed (returns false -> 404) whenever authentication fails or source address is missing/external.
 */
export function isMetricsRequestAuthorized(
  req: MetricsAuthRequest,
  env: Record<string, string | undefined> = process.env,
  opts: { remoteAddress?: string | null } = {}
): boolean {
  const configuredToken = (env.METRICS_TOKEN ?? "").trim();
  if (configuredToken) {
    const provided = extractBearerToken(req.headers.get("authorization"));
    return Boolean(provided && constantTimeTokenEq(provided, configuredToken));
  }

  // Cloudflare CDN header always indicates external proxied traffic.
  const cfIp = req.headers.get("cf-connecting-ip");
  if (cfIp !== null && cfIp.trim() !== "") {
    return false;
  }

  const rawRealIp = req.headers.get("x-real-ip");
  if (rawRealIp !== null && rawRealIp.trim() !== "") {
    if (HEADER_NEWLINE_RE.test(rawRealIp) || !isInternalIp(rawRealIp)) {
      return false;
    }
  }

  const rawXff = req.headers.get("x-forwarded-for");
  if (rawXff !== null && rawXff.trim() !== "") {
    if (HEADER_NEWLINE_RE.test(rawXff)) return false;
    const hops = rawXff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (hops.length === 0) return false;
    // Next.js standalone sets x-forwarded-for ??= socket.remoteAddress on direct connections,
    // while reverse proxies append the external client IP. Requiring EVERY hop to be internal
    // allows direct internal scrapes and rejects external/spoofed proxy chains.
    return hops.every((hop) => isInternalIp(hop));
  }

  const directIp = opts.remoteAddress ?? req.ip ?? rawRealIp;
  return isInternalIp(directIp);
}
