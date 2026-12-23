// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/metrics/route.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../..");

const VIRTUAL_MODULES = {
  "virtual:next-headers": `
    export async function headers() { return new Headers(globalThis.__NM_TEST_HEADERS__); }
    export async function cookies() {
      return {
        get() { return undefined; },
        set() { throw new Error("read-only cookies"); },
      };
    }
  `,
};

function resolveTsFile(basePath) {
  for (const candidate of [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return nextResolve(resolved, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    return nextLoad(url, context);
  },
});

const {
  GATEWAY_DURATION_BUCKETS,
  classifyGatewayStatus,
  isInternalIp,
  isMetricsRequestAuthorized,
  normalizeMetricRoute,
  recordGatewayCall,
  recordShopGatewayCall,
  recordShopRequest,
  renderPrometheusMetrics,
  resetMetricsForTest,
} = await import("../../../lib/server/metrics.ts");
const { gw, gwRaw } = await import("../../../lib/server/gateway.ts");
const { GET } = await import("./route.ts");

const SHOP_A = "aaaaaaaa-0000-4000-8000-000000000001";

/** The per-shop sample lines without their HELP/TYPE comments. */
function shopLines() {
  return renderPrometheusMetrics()
    .split("\n")
    .filter((line) => line.startsWith("nexusmart_web_shop_"));
}

function makeReq(headers = {}, ip = undefined) {
  const req = new Request("http://web:3300/api/metrics", { method: "GET", headers });
  if (ip !== undefined) {
    Object.defineProperty(req, "ip", { value: ip });
  }
  return req;
}

test("normalizeMetricRoute collapses UUIDs, numeric IDs, hex IDs, prefixed IDs, and dynamic lookup segments", () => {
  assert.equal(
    normalizeMetricRoute("/api/v1/products/550e8400-e29b-41d4-a716-446655440000?shop_id=abc"),
    "/api/v1/products/:id"
  );
  assert.equal(normalizeMetricRoute("/api/v1/orders/123456/cancel"), "/api/v1/orders/:id/cancel");
  assert.equal(normalizeMetricRoute("/api/v1/orders/NM-20261209-AB12CD"), "/api/v1/orders/:id");
  assert.equal(
    normalizeMetricRoute("/api/v1/seller/products/65f1a2b3c4d5e6f708192a3b/skus"),
    "/api/v1/seller/products/:id/skus"
  );
  assert.equal(
    normalizeMetricRoute("/api/v1/sites/by-host/bach-dang.nexusmart.localhost"),
    "/api/v1/sites/by-host/:id"
  );
  assert.equal(
    normalizeMetricRoute("/api/v1/seller/kyc-documents/owner-1/front-id.png"),
    "/api/v1/seller/kyc-documents/:id/:id"
  );
  assert.equal(normalizeMetricRoute("/api/v1/products"), "/api/v1/products");
});

test("classifyGatewayStatus groups 2xx/4xx/5xx/error", () => {
  assert.equal(classifyGatewayStatus(200), "2xx");
  assert.equal(classifyGatewayStatus(204), "2xx");
  assert.equal(classifyGatewayStatus(404), "4xx");
  assert.equal(classifyGatewayStatus(429), "4xx");
  assert.equal(classifyGatewayStatus(500), "5xx");
  assert.equal(classifyGatewayStatus(503), "5xx");
  assert.equal(classifyGatewayStatus("error"), "error");
});

test("isInternalIp enforces RFC1918 + loopback CIDRs strictly", () => {
  for (const ok of [
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "10.255.0.42",
    "172.16.0.1",
    "172.18.0.12",
    "172.31.255.254",
    "192.168.0.1",
    "192.168.255.254",
    "::1",
    "[::1]:3300",
    "::ffff:127.0.0.1",
    "::ffff:172.18.0.5",
    "10.1.2.3:54321",
  ]) {
    assert.equal(isInternalIp(ok), true, `expected ${ok} to be internal`);
  }

  for (const bad of [
    "",
    "0.0.0.0",
    "8.8.8.8",
    "11.0.0.1",
    "172.15.255.255",
    "172.32.0.1",
    "192.167.1.1",
    "192.169.0.1",
    "203.0.113.5",
    "::ffff:203.0.113.5",
    "2001:db8::1",
    "127.0.0.1\r\nEvil: 1",
    "0127.0.0.1",
  ]) {
    assert.equal(isInternalIp(bad), false, `expected ${bad} to be rejected as non-internal`);
  }
});

test("recordGatewayCall and renderPrometheusMetrics emit valid Prometheus text with histogram and process gauges", () => {
  resetMetricsForTest();
  recordGatewayCall("GET", "/api/v1/products/550e8400-e29b-41d4-a716-446655440000", 200, 0.042);
  recordGatewayCall("GET", "/api/v1/products/11111111-2222-3333-4444-555555555555", 503, 0.61);
  recordGatewayCall("POST", "/api/v1/orders/98765/cancel", 400, 0.015);
  recordGatewayCall("POST", "/api/v1/checkout", "error", 1.2);

  const text = renderPrometheusMetrics();
  assert.match(text, /# TYPE http_requests_total counter/);
  assert.match(
    text,
    /http_requests_total\{service="web",method="GET",route="\/api\/v1\/products\/:id",status="2xx"\} 1/
  );
  assert.match(
    text,
    /http_requests_total\{service="web",method="GET",route="\/api\/v1\/products\/:id",status="5xx"\} 1/
  );
  assert.match(
    text,
    /http_requests_total\{service="web",method="POST",route="\/api\/v1\/orders\/:id\/cancel",status="4xx"\} 1/
  );
  assert.match(
    text,
    /http_requests_total\{service="web",method="POST",route="\/api\/v1\/checkout",status="error"\} 1/
  );

  // Verify cumulative histogram buckets for GET /api/v1/products/:id (0.042s & 0.61s)
  assert.match(text, /# TYPE http_request_duration_seconds histogram/);
  assert.match(
    text,
    /http_request_duration_seconds_bucket\{service="web",method="GET",route="\/api\/v1\/products\/:id",le="0.025"\} 0/
  );
  assert.match(
    text,
    /http_request_duration_seconds_bucket\{service="web",method="GET",route="\/api\/v1\/products\/:id",le="0.05"\} 1/
  );
  assert.match(
    text,
    /http_request_duration_seconds_bucket\{service="web",method="GET",route="\/api\/v1\/products\/:id",le="1"\} 2/
  );
  assert.match(
    text,
    /http_request_duration_seconds_bucket\{service="web",method="GET",route="\/api\/v1\/products\/:id",le="\+Inf"\} 2/
  );
  assert.match(
    text,
    /http_request_duration_seconds_count\{service="web",method="GET",route="\/api\/v1\/products\/:id"\} 2/
  );
  assert.ok(GATEWAY_DURATION_BUCKETS.length >= 10);

  // Process gauges
  assert.match(text, /process_resident_memory_bytes\{service="web"\} \d+/);
  assert.match(text, /process_uptime_seconds\{service="web"\} \d+(?:\.\d+)?/);
});

test("GET /api/metrics enforces internal-only network guard and optional METRICS_TOKEN", async () => {
  resetMetricsForTest();
  const prevToken = process.env.METRICS_TOKEN;
  delete process.env.METRICS_TOKEN;

  try {
    // Internal Docker/loopback scrape -> 200
    for (const xff of ["127.0.0.1", "::1", "::ffff:172.18.0.12", "10.0.0.5", "192.168.1.10"]) {
      const res = await GET(makeReq({ "x-forwarded-for": xff }));
      assert.equal(res.status, 200, `expected 200 for internal xff=${xff}`);
      assert.match(res.headers.get("content-type") ?? "", /^text\/plain/);
      const body = await res.text();
      assert.match(body, /process_resident_memory_bytes\{service="web"\}/);
    }

    // External Cloudflare request (even with spoofed internal xff) -> 404
    const cfRes = await GET(
      makeReq({
        "cf-connecting-ip": "203.0.113.42",
        "x-forwarded-for": "127.0.0.1",
      })
    );
    assert.equal(cfRes.status, 404);

    // External X-Forwarded-For or mixed spoofed chain -> 404
    for (const badXff of ["203.0.113.9", "127.0.0.1, 203.0.113.9", "8.8.8.8, 10.0.0.2"]) {
      const res = await GET(makeReq({ "x-forwarded-for": badXff }));
      assert.equal(res.status, 404, `expected 404 for external xff=${badXff}`);
    }

    // Missing source address (fail closed) -> 404
    const noIpRes = await GET(makeReq({}));
    assert.equal(noIpRes.status, 404);

    // Bearer token ignored when METRICS_TOKEN env is unset -> 404 for external caller
    const unsetTokRes = await GET(
      makeReq({
        "x-forwarded-for": "203.0.113.5",
        authorization: "Bearer some-token",
      })
    );
    assert.equal(unsetTokRes.status, 404);

    // With METRICS_TOKEN set: valid Bearer succeeds even from external/proxied request, wrong token -> 404
    process.env.METRICS_TOKEN = "metrics-scrape-secret-token-01";
    const okTokRes = await GET(
      makeReq({
        "cf-connecting-ip": "203.0.113.5",
        "x-forwarded-for": "203.0.113.5",
        authorization: "Bearer metrics-scrape-secret-token-01",
      })
    );
    assert.equal(okTokRes.status, 200);

    const wrongTokRes = await GET(
      makeReq({
        "x-forwarded-for": "203.0.113.5",
        authorization: "Bearer wrong-secret",
      })
    );
    assert.equal(wrongTokRes.status, 404);

    // Direct helper check with remoteAddress
    assert.equal(
      isMetricsRequestAuthorized(makeReq({}), {}, { remoteAddress: "172.20.0.4" }),
      true
    );
    assert.equal(
      isMetricsRequestAuthorized(makeReq({}), {}, { remoteAddress: "198.51.100.2" }),
      false
    );
  } finally {
    if (prevToken === undefined) {
      delete process.env.METRICS_TOKEN;
    } else {
      process.env.METRICS_TOKEN = prevToken;
    }
  }
});

test("isMetricsRequestAuthorized does not fall back to internal IP when METRICS_TOKEN is set", async () => {
  const tokenEnv = { METRICS_TOKEN: "metrics-scrape-secret-token-01" };

  // Token configured + internal XFF + wrong bearer -> false
  assert.equal(
    isMetricsRequestAuthorized(
      makeReq({
        "x-forwarded-for": "127.0.0.1",
        authorization: "Bearer wrong-secret",
      }),
      tokenEnv
    ),
    false
  );

  // Token configured + internal XFF + missing bearer -> false
  assert.equal(
    isMetricsRequestAuthorized(makeReq({ "x-forwarded-for": "127.0.0.1" }), tokenEnv),
    false
  );

  // Token configured + internal remoteAddress + missing bearer -> false
  assert.equal(
    isMetricsRequestAuthorized(makeReq({}), tokenEnv, { remoteAddress: "127.0.0.1" }),
    false
  );

  // Token configured + internal XFF + matching bearer -> true
  assert.equal(
    isMetricsRequestAuthorized(
      makeReq({
        "x-forwarded-for": "127.0.0.1",
        authorization: "Bearer metrics-scrape-secret-token-01",
      }),
      tokenEnv
    ),
    true
  );

  // Empty token + internal XFF -> true (preserves existing internal-IP behavior)
  assert.equal(
    isMetricsRequestAuthorized(makeReq({ "x-forwarded-for": "127.0.0.1" }), {
      METRICS_TOKEN: "",
    }),
    true
  );
  assert.equal(isMetricsRequestAuthorized(makeReq({ "x-forwarded-for": "127.0.0.1" }), {}), true);

  // Route-level check with process.env.METRICS_TOKEN set and internal XFF
  const prevToken = process.env.METRICS_TOKEN;
  process.env.METRICS_TOKEN = "metrics-scrape-secret-token-01";
  try {
    const badRes = await GET(
      makeReq({
        "x-forwarded-for": "127.0.0.1",
        authorization: "Bearer wrong-secret",
      })
    );
    assert.equal(badRes.status, 404);

    const missingRes = await GET(makeReq({ "x-forwarded-for": "127.0.0.1" }));
    assert.equal(missingRes.status, 404);

    const okRes = await GET(
      makeReq({
        "x-forwarded-for": "127.0.0.1",
        authorization: "Bearer metrics-scrape-secret-token-01",
      })
    );
    assert.equal(okRes.status, 200);
  } finally {
    if (prevToken === undefined) {
      delete process.env.METRICS_TOKEN;
    } else {
      process.env.METRICS_TOKEN = prevToken;
    }
  }
});

test("gw() records normalized route, status class, and latency without changing response/error behavior", async () => {
  resetMetricsForTest();
  const origFetch = globalThis.fetch;
  let callIndex = 0;

  globalThis.fetch = async () => {
    callIndex += 1;
    if (callIndex === 1) {
      return new Response(JSON.stringify({ ok: true, id: "p1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (callIndex === 2) {
      return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "missing" } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new TypeError("fetch failed");
  };

  try {
    const ok = await gw("/api/v1/products/550e8400-e29b-41d4-a716-446655440000", {
      auth: "none",
      revalidate: 60,
    });
    assert.deepEqual(ok, { ok: true, id: "p1" });

    await assert.rejects(
      () => gw("/api/v1/products/99999", { auth: "none", revalidate: 60 }),
      (err) => err?.kind === "not_found"
    );

    await assert.rejects(
      () => gw("/api/v1/orders", { method: "POST", auth: "none", body: { a: 1 } }),
      (err) => err?.kind === "unavailable"
    );

    const metricsRes = await GET(makeReq({ "x-forwarded-for": "127.0.0.1" }));
    assert.equal(metricsRes.status, 200);
    const body = await metricsRes.text();
    assert.match(
      body,
      /http_requests_total\{service="web",method="GET",route="\/api\/v1\/products\/:id",status="2xx"\} 1/
    );
    assert.match(
      body,
      /http_requests_total\{service="web",method="GET",route="\/api\/v1\/products\/:id",status="4xx"\} 1/
    );
    assert.match(
      body,
      /http_requests_total\{service="web",method="POST",route="\/api\/v1\/orders",status="error"\} 1/
    );
    assert.match(
      body,
      /http_request_duration_seconds_count\{service="web",method="GET",route="\/api\/v1\/products\/:id"\} 2/
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("per-shop metrics render every series of a shop from 0 with its own buckets", () => {
  resetMetricsForTest();
  recordShopRequest(SHOP_A, "page");
  recordShopRequest(SHOP_A.toUpperCase(), "page");
  recordShopRequest(SHOP_A, "media");
  recordShopGatewayCall(SHOP_A, 200, 0.25);
  recordShopGatewayCall(SHOP_A, 502, 0.75);
  recordShopGatewayCall(SHOP_A, "error", 8);

  const l = `service="web",shop_id="${SHOP_A}"`;
  const h = "nexusmart_web_shop_gateway_request_duration_seconds";
  assert.deepEqual(shopLines(), [
    `nexusmart_web_shop_requests_total{${l},kind="page"} 2`,
    `nexusmart_web_shop_requests_total{${l},kind="api"} 0`,
    `nexusmart_web_shop_requests_total{${l},kind="media"} 1`,
    `nexusmart_web_shop_gateway_requests_total{${l},status="2xx"} 1`,
    `nexusmart_web_shop_gateway_requests_total{${l},status="3xx"} 0`,
    `nexusmart_web_shop_gateway_requests_total{${l},status="4xx"} 0`,
    `nexusmart_web_shop_gateway_requests_total{${l},status="5xx"} 1`,
    `nexusmart_web_shop_gateway_requests_total{${l},status="error"} 1`,
    `${h}_bucket{${l},le="0.1"} 0`,
    `${h}_bucket{${l},le="0.25"} 1`,
    `${h}_bucket{${l},le="0.5"} 1`,
    `${h}_bucket{${l},le="1"} 2`,
    `${h}_bucket{${l},le="2.5"} 2`,
    `${h}_bucket{${l},le="5"} 2`,
    `${h}_bucket{${l},le="+Inf"} 3`,
    `${h}_sum{${l}} 9`,
    `${h}_count{${l}} 3`,
  ]);
});

test("per-shop metrics accept only uuids and at most 500 shops, then __other__", () => {
  resetMetricsForTest();
  for (const bad of ["", "shop-bd", "__other__", `${SHOP_A}"} 1\nevil 1`, `${SHOP_A}\n`]) {
    recordShopRequest(bad, "page");
    recordShopGatewayCall(bad, 200, 0.1);
  }
  assert.deepEqual(shopLines(), []);

  for (let i = 0; i < 502; i += 1) {
    recordShopRequest(`bbbbbbbb-0000-4000-8000-${String(i).padStart(12, "0")}`, "page");
  }
  recordShopRequest("bbbbbbbb-0000-4000-8000-000000000000", "page");
  const pages = shopLines().filter((line) => line.includes('kind="page"'));
  assert.equal(pages.length, 501);
  assert.ok(pages.some((line) => line.endsWith('shop_id="__other__",kind="page"} 2')));
  assert.ok(pages.some((line) => line.endsWith('-000000000000",kind="page"} 2')));
});

test("gw() and gwRaw() count for the shop of x-site-shop-id, never cacheable reads or a visitor who left", async () => {
  resetMetricsForTest();
  const origFetch = globalThis.fetch;
  const shopCalls = (status) =>
    shopLines().find((line) => line.includes(`gateway_requests_total`) && line.includes(status));
  let respond = () => new Response("{}", { status: 200 });
  globalThis.fetch = async () => respond();

  try {
    await gw("/api/v1/no-shop", { auth: "none" });
    assert.deepEqual(shopLines(), [], "a call without a shop has no per-shop series");

    globalThis.__NM_TEST_HEADERS__ = { "x-site-shop-id": SHOP_A };
    await gw("/api/v1/cart");
    await gwRaw("/api/v1/assistant/chat", { method: "POST", body: {} });
    await gw("/api/v1/shipping/provinces", { auth: "none", revalidate: 3600 });
    assert.ok(shopCalls('"2xx"').endsWith(" 2"));

    respond = () => new Response("{}", { status: 500 });
    await assert.rejects(() => gw("/api/v1/checkout", { method: "POST", body: {} }));
    assert.ok(shopCalls('"5xx"').endsWith(" 1"));

    respond = () => {
      throw new TypeError("fetch failed");
    };
    await assert.rejects(() => gwRaw("/api/v1/assistant/chat", { signal: AbortSignal.abort() }));
    assert.ok(shopCalls('"error"').endsWith(" 0"), "the visitor left");
    await assert.rejects(() =>
      gwRaw("/api/v1/assistant/chat", { signal: new AbortController().signal })
    );
    assert.ok(shopCalls('"error"').endsWith(" 1"));

    const existing = renderPrometheusMetrics()
      .split("\n")
      .filter((line) => line.startsWith("http_"));
    assert.ok(existing.some((line) => line.includes('route="/api/v1/shipping/provinces"')));
    assert.ok(existing.every((line) => !line.includes("shop_id")));
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__NM_TEST_HEADERS__;
  }
});
