// Run: node --test src/middleware.test.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = __dirname;
const WEB_ROOT = resolve(__dirname, "..");
const WEB_PUBLIC = resolve(WEB_ROOT, "public");

const require = createRequire(import.meta.url);
const { getMiddlewareMatchers } = require(
  resolve(WEB_ROOT, "node_modules/next/dist/build/analysis/get-page-static-info.js")
);
const { getMiddlewareRouteMatcher } = require(
  resolve(WEB_ROOT, "node_modules/next/dist/shared/lib/router/utils/middleware-route-matcher.js")
);

const VIRTUAL_MODULES = {
  "virtual:next-server": `
    class MockCookieJar {
      constructor(initial = []) {
        this._map = new Map(initial);
        this.mutations = [];
      }
      get(name) {
        const value = this._map.get(name);
        return value === undefined ? undefined : { name, value };
      }
      set(name, value, options = {}) {
        this._map.set(name, value);
        this.mutations.push({ name, value, options });
      }
    }
    export class NextResponse extends Response {
      constructor(body, init = {}) {
        super(body, init);
        this.cookies = new MockCookieJar();
      }
      static next(init = {}) {
        const res = new NextResponse(null, { status: 200 });
        res._action = "next";
        res._requestHeaders = init?.request?.headers ?? null;
        return res;
      }
      static rewrite(url, init = {}) {
        const res = new NextResponse(null, { status: 200 });
        res._action = "rewrite";
        res._rewriteUrl = String(url);
        res._requestHeaders = init?.request?.headers ?? null;
        return res;
      }
      static redirect(url, init = 307) {
        const status = typeof init === "number" ? init : (init?.status ?? 307);
        const headers = new Headers(typeof init === "object" ? init?.headers : undefined);
        headers.set("location", String(url));
        const res = new NextResponse(null, { status, headers });
        res._action = "redirect";
        return res;
      }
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
    if (specifier === "next/server") return { shortCircuit: true, url: "virtual:next-server" };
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

const { config, middleware } = await import("./middleware.ts");

function walkPublicFiles(dir, prefix = "") {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...walkPublicFiles(join(dir, entry.name), rel));
    } else {
      files.push(`/${rel}`);
    }
  }
  return files.sort();
}

function makeNextRequest(urlStr, host, method = "GET", cookieMap = {}, extraHeaders = {}) {
  const url = new URL(urlStr);
  const nextUrl = Object.assign(new URL(urlStr), {
    clone() {
      return new URL(this.href);
    },
  });
  const headers = new Headers({ host, ...extraHeaders });
  const cookieHeader = Object.entries(cookieMap)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  if (cookieHeader) headers.set("cookie", cookieHeader);
  return {
    method,
    url: url.href,
    nextUrl,
    headers,
    cookies: {
      get(name) {
        const value = cookieMap[name];
        return value === undefined ? undefined : { name, value };
      },
    },
  };
}

test("config.matcher matches all app/API/internal routes including static-suffix, %2e, uppercase & traversal attacks, while skipping only _next and real web/public files", () => {
  const compiled = getMiddlewareMatchers(config.matcher, {});
  assert.ok(compiled.length > 0, "config.matcher must compile cleanly via Next.js");
  const matches = getMiddlewareRouteMatcher(compiled);

  // 1. Every real static file currently in web/public MUST be skipped by middleware.
  const publicFiles = walkPublicFiles(WEB_PUBLIC);
  assert.ok(publicFiles.length > 0, "web/public must contain static assets");
  for (const pubPath of publicFiles) {
    assert.equal(matches(pubPath), false, `real web/public file must skip middleware: ${pubPath}`);
  }

  // 2. Next.js internals and app static icons MUST be skipped.
  const allowedStaticSkips = [
    "/_next/static/chunks/main-app.js",
    "/_next/static/css/app-1234abcd.css",
    "/_next/static/media/archivo-latin.woff2",
    "/_next/static/chunks/app/(site)/s/%5Bhost%5D/products/%5Bslug%5D/page-abc.js",
    "/_next/static/chunks/app/%28site%29/s/%5Bhost%5D/page-abc.js",
    "/_next/image",
    "/favicon.ico",
    "/icon.svg",
  ];
  for (const staticPath of allowedStaticSkips) {
    assert.equal(
      matches(staticPath),
      false,
      `static internal path must skip middleware: ${staticPath}`
    );
  }

  // 3. Real application, API, and host-aware metadata routes MUST run through middleware.
  const realRoutes = [
    "/",
    "/about",
    "/help",
    "/login",
    "/register",
    "/products",
    "/products/ao-thun-cotton-compact-trang",
    "/gian-hang/bach-dang",
    "/search",
    "/flash-sale",
    "/vouchers",
    "/cart",
    "/checkout",
    "/checkout/pending/pay-1",
    "/orders",
    "/orders/ord-1",
    "/account",
    "/seller",
    "/seller/site",
    "/seller/orders/ord-1",
    "/admin",
    "/admin/sites",
    "/admin/flash-sale",
    "/api/auth/me",
    "/api/auth/logout",
    "/api/cart",
    "/api/checkout",
    "/api/orders",
    "/api/seller/orders",
    "/api/admin/sites",
    "/robots.txt",
    "/sitemap.xml",
  ];
  for (const route of realRoutes) {
    assert.equal(matches(route), true, `real route must pass through middleware: ${route}`);
  }

  // 4. Attack URLs with static extensions (.json, .js, .css, .png, ...), %2e encoding,
  //    uppercase letters, and path traversal under excluded prefixes MUST pass through middleware.
  const attackUrls = [
    // Direct internal /s/* bypass attempts
    "/s",
    "/s/bach-dang.nexusmart.vn",
    "/s/bach-dang.nexusmart.vn/products/x.json",
    "/s/bach-dang.nexusmart.vn/products/x.js",
    "/s/bach-dang.nexusmart.vn/products/x.css",
    "/s/bach-dang.nexusmart.vn/products/x.png",
    "/s/bach-dang.nexusmart.vn/products/x.svg",
    "/s/bach-dang.nexusmart.vn/products/x.ico",
    "/s/bach-dang.nexusmart.vn/products/x.woff2",
    "/s/bach-dang.nexusmart.vn/products/x.map",
    "/s/bach-dang.nexusmart.vn/products/x%2ejson",
    "/s/bach-dang.nexusmart.vn/products/x%2Ejs",
    "/s/bach-dang.nexusmart.vn/products/X.JSON",
    "/s/bach-dang.nexusmart.vn/products/X.JS",
    "/S/bach-dang.nexusmart.vn/products/x.json",
    // Tenant-blocked /api/seller/* and /api/admin/* bypass attempts
    "/api/seller/orders/x.json",
    "/api/seller/orders/x.js",
    "/api/seller/site/x.css",
    "/api/seller/orders/x%2ejson",
    "/api/seller/orders/X.JSON",
    "/api/admin/sites/x.json",
    "/api/admin/users/x.js",
    "/api/admin/users/x.png",
    "/api/admin/audit-logs/x%2ejson",
    "/api/admin/audit-logs/x%2Ejs",
    "/api/admin/sites/X.JS",
    "/api/cart/items/sku.json",
    "/api/orders/ord-1.js",
    "/API/seller/orders/x.json",
    "/API/admin/sites/x.js",
    // Seller, admin, and storefront page routes with static suffixes / encoding / uppercase
    "/seller/orders/x.json",
    "/seller/site/x.js",
    "/seller/products/x%2ejson",
    "/seller/products/X.PNG",
    "/SELLER/orders/x.json",
    "/admin/sites/x.json",
    "/admin/flash-sale/x.js",
    "/admin/reconciliation/x%2ejson",
    "/admin/reconciliation/X.CSS",
    "/ADMIN/sites/x.js",
    "/products/ao-x.json",
    "/products/ao-x.js",
    "/products/ao-x.css",
    "/orders/ord.png",
    "/products/ao-x%2ejson",
    "/products/ao-x%2Ejs",
    "/products/ao-X.JSON",
    "/PRODUCTS/ao-x.json",
    "/orders/ord.json",
    "/account/profile.js",
    // Arbitrary root paths with static suffixes not in web/public
    "/x.json",
    "/x.js",
    "/x.css",
    "/x.png",
    // Traversal / smuggling / case / suffix bypasses under excluded static prefixes
    "/products/../s/bach-dang.nexusmart.vn",
    "/products/%2e%2e/s/bach-dang.nexusmart.vn",
    "/products/%2E%2E/api/seller/orders",
    "/products/x.json",
    "/products/x.js",
    "/products/sub/ao-thun.png",
    "/products/ao-thun-cotton-trang.PNG",
    "/PRODUCTS/ao-thun-cotton-trang.png",
    "/products/ao-thun%2epng",
    "/models/%2e%2e/admin",
    "/models/x.json",
    "/banners/../api/admin/sites",
    "/banners/x.js",
    "/atmosphere/x.json",
    "/atmosphere/%2e%2e/s/bach-dang.nexusmart.vn",
    "/_next/static/../s/bach-dang.nexusmart.vn",
    "/_next/static/%2e%2e/api/seller/orders",
    "/_next/static/%2E%2E/admin",
    "/_next/image/../../s/bach-dang.nexusmart.vn",
    "/_next/image.json",
    "/favicon.ico/foo",
    "/favicon.ico.json",
    "/favicon.ico.js",
    "/FAVICON.ICO",
    "/icon.svg/foo",
    "/icon.svg.json",
    "/ICON.SVG",
    "/media-manifest.json/foo",
    "/media-manifest.json.js",
    "/MEDIA-MANIFEST.JSON",
  ];
  for (const attack of attackUrls) {
    assert.equal(matches(attack), true, `attack URL must NOT bypass middleware: ${attack}`);
  }
});

test("middleware blocks /s/.../x.json, blocks /api/seller/.../x.json on tenant host, and rewrites /products/x.json on tenant host", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: {
            id: "site-bd",
            shop_id: "shop-bd",
            status: "PUBLISHED",
            primary_host: "bach-dang.nexusmart.localhost",
          },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "not found" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    // 1. Direct internal /s/.../x.json on root host -> 404
    const directRes = await middleware(
      makeNextRequest(
        "http://nexusmart.localhost/s/bach-dang.nexusmart.localhost/products/x.json",
        "nexusmart.localhost"
      )
    );
    assert.equal(directRes.status, 404);

    // 2. Tenant host /api/seller/orders/x.json -> 404
    const blockedApiRes = await middleware(
      makeNextRequest(
        "http://bach-dang.nexusmart.localhost/api/seller/orders/x.json",
        "bach-dang.nexusmart.localhost"
      )
    );
    assert.equal(blockedApiRes.status, 404);

    // 3. Tenant host /products/ao-x.json -> rewritten to /s/bach-dang.nexusmart.localhost/products/ao-x.json
    const rewriteRes = await middleware(
      makeNextRequest(
        "http://bach-dang.nexusmart.localhost/products/ao-x.json",
        "bach-dang.nexusmart.localhost"
      )
    );
    assert.equal(rewriteRes._action, "rewrite");
    assert.equal(
      new URL(rewriteRes._rewriteUrl).pathname,
      "/s/bach-dang.nexusmart.localhost/products/ao-x.json"
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("middleware does NOT redirect or clear cookies when /api/v1/auth/refresh fails with 429/503/network on protected page", async () => {
  const { ACCESS_COOKIE, REFRESH_COOKIE } = await import("./lib/server/config.ts");
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const expiredPayload = Buffer.from(
    JSON.stringify({ sub: "u1", exp: Math.floor(Date.now() / 1000) - 60 })
  ).toString("base64url");
  const expiredAt = `${header}.${expiredPayload}.sig`;

  const origFetch = globalThis.fetch;
  try {
    // 1. 429 from /api/v1/auth/refresh -> returns 429 + Retry-After, no redirect, no cookie clear
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { code: "RESOURCE_EXHAUSTED", message: "rate" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "25" },
      });
    const res429 = await middleware(
      makeNextRequest("http://nexusmart.localhost/seller", "nexusmart.localhost", "GET", {
        [ACCESS_COOKIE]: expiredAt,
        [REFRESH_COOKIE]: `rt-mw-429-${Date.now()}`,
      })
    );
    assert.equal(res429.status, 429);
    assert.equal(res429.headers.get("retry-after"), "25");
    assert.equal(res429.cookies.mutations.length, 0);

    // 2. 503 from /api/v1/auth/refresh -> returns 503, no redirect, no cookie clear
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { code: "UNAVAILABLE", message: "down" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    const res503 = await middleware(
      makeNextRequest("http://nexusmart.localhost/seller", "nexusmart.localhost", "GET", {
        [ACCESS_COOKIE]: expiredAt,
        [REFRESH_COOKIE]: `rt-mw-503-${Date.now()}`,
      })
    );
    assert.equal(res503.status, 503);
    assert.equal(res503.cookies.mutations.length, 0);

    // 3. Network error -> returns 503, no redirect, no cookie clear
    globalThis.fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const resNet = await middleware(
      makeNextRequest("http://nexusmart.localhost/seller", "nexusmart.localhost", "GET", {
        [ACCESS_COOKIE]: expiredAt,
        [REFRESH_COOKIE]: `rt-mw-net-${Date.now()}`,
      })
    );
    assert.equal(resNet.status, 503);
    assert.equal(resNet.cookies.mutations.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("middleware returns 503 + Retry-After: 5 + no-store on site lookup error and 404 on not_found", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  publishedSiteHostCache.clear();
  const origFetch = globalThis.fetch;

  try {
    // 1. Upstream 429 on /api/v1/sites/by-host -> 503 with Retry-After: 5 + no-store
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "rate" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "10" },
      });
    const res429 = await middleware(
      makeNextRequest(
        "http://busy-429.nexusmart.localhost/products",
        "busy-429.nexusmart.localhost"
      )
    );
    assert.equal(res429.status, 503);
    assert.equal(res429.headers.get("retry-after"), "5");
    assert.equal(res429.headers.get("cache-control"), "no-store");
    assert.match(res429.headers.get("content-type") ?? "", /^text\/plain/i);
    assert.equal(await res429.text(), "Hệ thống đang tạm bận. Vui lòng thử lại sau ít phút.");

    // 2. Upstream 503 / network error -> 503 with Retry-After: 5 + no-store
    globalThis.fetch = async () => {
      throw new TypeError("connect ECONNREFUSED");
    };
    const resNet = await middleware(
      makeNextRequest("http://busy-net.nexusmart.localhost/", "busy-net.nexusmart.localhost")
    );
    assert.equal(resNet.status, 503);
    assert.equal(resNet.headers.get("retry-after"), "5");
    assert.equal(resNet.headers.get("cache-control"), "no-store");
    assert.equal(await resNet.text(), "Hệ thống đang tạm bận. Vui lòng thử lại sau ít phút.");

    // 3. Upstream 404 (not_found) -> 404 Vietnamese unavailable page with link to root /shops
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "not found" } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    const res404 = await middleware(
      makeNextRequest(
        "http://missing-shop.nexusmart.localhost:3401/",
        "missing-shop.nexusmart.localhost:3401"
      )
    );
    assert.equal(res404.status, 404);
    assert.equal(res404.headers.get("cache-control"), "no-store");
    assert.match(res404.headers.get("content-type") ?? "", /^text\/html;\s*charset=utf-8/i);
    assert.ok(res404.headers.get("content-security-policy"), "HTML 404 page must include CSP");
    const missingHtml = await res404.text();
    assert.ok(missingHtml.includes("Cửa hàng tạm ngưng hoạt động"));
    assert.ok(missingHtml.includes('href="http://nexusmart.localhost:3401/shops"'));
    assert.ok(!missingHtml.includes("Not Found"));

    // 4. Upstream 200 with SUSPENDED site -> identical 404 Vietnamese page (not 503, no reason leaked)
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          site: {
            id: "s1",
            shop_id: "sh1",
            status: "SUSPENDED",
            suspend_reason: "Vi phạm bí mật nội bộ",
          },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    const resSuspended = await middleware(
      makeNextRequest(
        "http://suspended-shop.nexusmart.localhost/",
        "suspended-shop.nexusmart.localhost"
      )
    );
    assert.equal(resSuspended.status, 404);
    assert.equal(resSuspended.headers.get("cache-control"), "no-store");
    assert.match(resSuspended.headers.get("content-type") ?? "", /^text\/html;\s*charset=utf-8/i);
    const suspendedHtml = await resSuspended.text();
    assert.ok(suspendedHtml.includes("Cửa hàng tạm ngưng hoạt động"));
    assert.ok(suspendedHtml.includes('href="http://nexusmart.localhost/shops"'));
    assert.ok(!suspendedHtml.includes("Vi phạm bí mật nội bộ"));

    // 5. API path on suspended/missing site stays plain 404 (not HTML)
    const resSuspendedApi = await middleware(
      makeNextRequest(
        "http://suspended-shop.nexusmart.localhost/api/cart",
        "suspended-shop.nexusmart.localhost"
      )
    );
    assert.equal(resSuspendedApi.status, 404);
    assert.match(resSuspendedApi.headers.get("content-type") ?? "", /^text\/plain/i);
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("middleware forwards X-Forwarded-For on /sites/by-host lookup only when TRUST_PROXY_HEADERS=true and always ignores X-Forwarded-Host", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  publishedSiteHostCache.clear();
  const origFetch = globalThis.fetch;
  const prevTrust = process.env.TRUST_PROXY_HEADERS;
  const seen = [];

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    seen.push({ url, headers: new Headers(init?.headers) });
    return new Response(
      JSON.stringify({
        site: {
          id: "site-mw-xff",
          shop_id: "shop-mw-xff",
          status: "PUBLISHED",
          primary_host: url.searchParams.get("host"),
        },
        shop: { status: "ACTIVE" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    // 1. TRUST_PROXY_HEADERS=true -> forwards XFF on cache miss, ignores spoofed X-Forwarded-Host.
    process.env.TRUST_PROXY_HEADERS = "true";
    const resTrusted = await middleware(
      makeNextRequest(
        "http://alpha.nexusmart.localhost/products",
        "alpha.nexusmart.localhost",
        "GET",
        {},
        {
          "x-forwarded-for": "203.0.113.44, 10.0.0.5",
          "x-forwarded-host": "evil.nexusmart.localhost",
        }
      )
    );
    assert.equal(resTrusted._action, "rewrite");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url.searchParams.get("host"), "alpha.nexusmart.localhost");
    assert.equal(seen[0].headers.get("x-forwarded-for"), "203.0.113.44, 10.0.0.5");

    // 2. TRUST_PROXY_HEADERS=false -> omits XFF on cache miss.
    process.env.TRUST_PROXY_HEADERS = "false";
    publishedSiteHostCache.clear();
    const resUntrusted = await middleware(
      makeNextRequest(
        "http://beta.nexusmart.localhost/products",
        "beta.nexusmart.localhost",
        "GET",
        {},
        {
          "x-forwarded-for": "203.0.113.44",
          "x-forwarded-host": "evil.nexusmart.localhost",
        }
      )
    );
    assert.equal(resUntrusted._action, "rewrite");
    assert.equal(seen.length, 2);
    assert.equal(seen[1].url.searchParams.get("host"), "beta.nexusmart.localhost");
    assert.equal(seen[1].headers.get("x-forwarded-for"), null);
  } finally {
    if (prevTrust === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevTrust;
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("middleware redirects www.<SITE_ROOT_DOMAIN> with 308 preserving pathname, query, and method, using APP_ORIGIN or request protocol fallback", async () => {
  const prevRoot = process.env.SITE_ROOT_DOMAIN;
  const prevAppOrigin = process.env.APP_ORIGIN;
  const prevTrust = process.env.TRUST_PROXY_HEADERS;
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error("www redirect must not call backend");
  };

  try {
    process.env.SITE_ROOT_DOMAIN = "nexusmartai.store";
    process.env.APP_ORIGIN = "https://nexusmartai.store";
    delete process.env.TRUST_PROXY_HEADERS;

    // 1. Root path on www -> 308 to APP_ORIGIN
    const resRoot = await middleware(
      makeNextRequest("https://www.nexusmartai.store/", "www.nexusmartai.store")
    );
    assert.equal(resRoot.status, 308);
    assert.equal(resRoot.headers.get("location"), "https://nexusmartai.store/");

    // 2. Path + query string + uppercase Host + port + ignored X-Forwarded-Host -> 308
    const resPathQuery = await middleware(
      makeNextRequest(
        "https://www.nexusmartai.store/about?ref=ig&tab=2",
        "WWW.NEXUSMARTAI.STORE:443",
        "GET",
        {},
        { "x-forwarded-host": "evil.com" }
      )
    );
    assert.equal(resPathQuery.status, 308);
    assert.equal(
      resPathQuery.headers.get("location"),
      "https://nexusmartai.store/about?ref=ig&tab=2"
    );

    // 3. /api/* with POST -> 308 (preserves HTTP method & body)
    const resApiPost = await middleware(
      makeNextRequest(
        "https://www.nexusmartai.store/api/auth/login?mode=otp",
        "www.nexusmartai.store",
        "POST"
      )
    );
    assert.equal(resApiPost.status, 308);
    assert.equal(
      resApiPost.headers.get("location"),
      "https://nexusmartai.store/api/auth/login?mode=otp"
    );

    // 4. Trailing slash and comma-separated APP_ORIGIN are normalized
    process.env.APP_ORIGIN = " https://nexusmartai.store/ , https://backup.nexusmartai.store ";
    const resNormalizedOrigin = await middleware(
      makeNextRequest("http://www.nexusmartai.store/help?a=1", "www.nexusmartai.store")
    );
    assert.equal(resNormalizedOrigin.status, 308);
    assert.equal(resNormalizedOrigin.headers.get("location"), "https://nexusmartai.store/help?a=1");

    // 5. Protocol-relative pathname stays anchored to apex origin (no open redirect)
    const resDoubleSlash = await middleware(
      makeNextRequest("https://www.nexusmartai.store//evil.com/phish?x=1", "www.nexusmartai.store")
    );
    assert.equal(resDoubleSlash.status, 308);
    assert.equal(
      resDoubleSlash.headers.get("location"),
      "https://nexusmartai.store//evil.com/phish?x=1"
    );

    // 6. Without APP_ORIGIN -> falls back to request protocol + SITE_ROOT_DOMAIN
    delete process.env.APP_ORIGIN;
    const resFallbackHttps = await middleware(
      makeNextRequest("https://www.nexusmartai.store/login?next=%2Fseller", "www.nexusmartai.store")
    );
    assert.equal(resFallbackHttps.status, 308);
    assert.equal(
      resFallbackHttps.headers.get("location"),
      "https://nexusmartai.store/login?next=%2Fseller"
    );

    const resFallbackHttp = await middleware(
      makeNextRequest("http://www.nexusmartai.store:3300/about", "www.nexusmartai.store:3300")
    );
    assert.equal(resFallbackHttp.status, 308);
    assert.equal(resFallbackHttp.headers.get("location"), "http://nexusmartai.store/about");

    // 7. Behind trusted proxy without APP_ORIGIN -> honors X-Forwarded-Proto
    process.env.TRUST_PROXY_HEADERS = "true";
    const resFallbackProxy = await middleware(
      makeNextRequest(
        "http://web:3000/about?src=cf",
        "www.nexusmartai.store",
        "GET",
        {},
        { "x-forwarded-proto": "https" }
      )
    );
    assert.equal(resFallbackProxy.status, 308);
    assert.equal(
      resFallbackProxy.headers.get("location"),
      "https://nexusmartai.store/about?src=cf"
    );

    assert.equal(fetchCalls, 0);
  } finally {
    if (prevRoot === undefined) delete process.env.SITE_ROOT_DOMAIN;
    else process.env.SITE_ROOT_DOMAIN = prevRoot;
    if (prevAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevAppOrigin;
    if (prevTrust === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevTrust;
    globalThis.fetch = origFetch;
  }
});

test("middleware sends visitors on plain HTTP to HTTPS and leaves probes and in-cluster calls alone", async () => {
  const names = ["SITE_ROOT_DOMAIN", "APP_ORIGIN", "TRUST_PROXY_HEADERS"];
  const saved = names.map((name) => process.env[name]);
  const origFetch = globalThis.fetch;
  const site = { id: "site-bd", shop_id: "shop-bd", status: "PUBLISHED" };
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ site, shop: { status: "ACTIVE" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  process.env.SITE_ROOT_DOMAIN = "nexusmartai.store";
  process.env.APP_ORIGIN = "https://nexusmartai.store";
  process.env.TRUST_PROXY_HEADERS = "true";

  const visit = (host, path, headers, method = "GET") =>
    middleware(makeNextRequest(`http://web:3000${path}`, host, method, {}, headers));
  const visitor = (proto) => ({ "x-forwarded-proto": proto, "cf-connecting-ip": "203.0.113.7" });

  try {
    // 1. Root, shop and custom hosts, pages and APIs: same URL on HTTPS, never cached by the browser.
    for (const [host, path, method, want] of [
      [
        "nexusmartai.store",
        "/login?next=%2Fseller",
        "GET",
        "https://nexusmartai.store/login?next=%2Fseller",
      ],
      ["nexusmartai.store:80", "/", "GET", "https://nexusmartai.store/"],
      ["nexusmartai.store", "/api/auth/login", "POST", "https://nexusmartai.store/api/auth/login"],
      ["bach-dang.nexusmartai.store", "/cart", "GET", "https://bach-dang.nexusmartai.store/cart"],
      ["shop.example.vn", "/products?page=2", "GET", "https://shop.example.vn/products?page=2"],
      ["nexusmartai.store", "//evil.com/x", "GET", "https://nexusmartai.store//evil.com/x"],
    ]) {
      const res = await visit(host, path, visitor("http"), method);
      assert.equal(res.status, 308, `${host}${path}`);
      assert.equal(res.headers.get("location"), want);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }

    // 2. Already on HTTPS: served, no redirect loop.
    assert.equal((await visit("nexusmartai.store", "/login", visitor("https"))).status, 200);

    // 3. Kubernetes probes and verify.sh come without Cloudflare's header; Next fills in proto "http" for them.
    for (const headers of [{}, { "x-forwarded-proto": "http" }]) {
      assert.equal((await visit("nexusmartai.store", "/", headers)).status, 200);
      assert.equal((await visit("bach-dang.nexusmartai.store", "/", headers)).status, 200);
    }

    // 4. Unknown hosts stay 404, so the redirect never echoes an arbitrary Host.
    assert.equal((await visit("a.b.nexusmartai.store", "/", visitor("http"))).status, 404);

    // 5. Without a trusted proxy the header proves nothing: redirecting could loop.
    process.env.TRUST_PROXY_HEADERS = "false";
    assert.equal((await visit("nexusmartai.store", "/login", visitor("http"))).status, 200);
  } finally {
    names.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
    globalThis.fetch = origFetch;
  }
});

test("middleware does NOT www-redirect root host, shop subdomain, wwww., www.evil.com, or spoofed X-Forwarded-Host", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  publishedSiteHostCache.clear();
  const prevRoot = process.env.SITE_ROOT_DOMAIN;
  const prevAppOrigin = process.env.APP_ORIGIN;
  const prevTrust = process.env.TRUST_PROXY_HEADERS;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (
      url.pathname === "/api/v1/sites/by-host" &&
      url.searchParams.get("host") === "bach-dang.nexusmartai.store"
    ) {
      return new Response(
        JSON.stringify({
          site: {
            id: "site-bd",
            shop_id: "shop-bd",
            status: "PUBLISHED",
            primary_host: "bach-dang.nexusmartai.store",
          },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "not found" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    process.env.SITE_ROOT_DOMAIN = "nexusmartai.store";
    process.env.APP_ORIGIN = "https://nexusmartai.store";
    process.env.TRUST_PROXY_HEADERS = "true";

    // 1. Root host (even with spoofed X-Forwarded-Host: www.<root>) -> NOT redirected
    const resRoot = await middleware(
      makeNextRequest(
        "https://nexusmartai.store/about",
        "nexusmartai.store",
        "GET",
        {},
        { "x-forwarded-host": "www.nexusmartai.store" }
      )
    );
    assert.equal(resRoot._action, "next");
    assert.equal(resRoot.status, 200);

    // 2. Shop subdomain -> rewritten to /s/<host>, NOT redirected
    const resShop = await middleware(
      makeNextRequest("https://bach-dang.nexusmartai.store/products", "bach-dang.nexusmartai.store")
    );
    assert.equal(resShop._action, "rewrite");
    assert.equal(new URL(resShop._rewriteUrl).pathname, "/s/bach-dang.nexusmartai.store/products");

    // 3. wwww.<root> -> NOT redirected (unknown site -> 404)
    const resWwww = await middleware(
      makeNextRequest("https://wwww.nexusmartai.store/", "wwww.nexusmartai.store")
    );
    assert.notEqual(resWwww.status, 308);
    assert.equal(resWwww.status, 404);

    // 4. www.evil.com -> NOT redirected (unknown custom domain -> 404)
    const resEvil = await middleware(makeNextRequest("https://www.evil.com/", "www.evil.com"));
    assert.notEqual(resEvil.status, 308);
    assert.equal(resEvil.status, 404);

    // 5. Multi-level www.bach-dang.<root> and suffix spoof www.<root>.evil.com -> NOT redirected
    const resNested = await middleware(
      makeNextRequest("https://www.bach-dang.nexusmartai.store/", "www.bach-dang.nexusmartai.store")
    );
    assert.notEqual(resNested.status, 308);
    assert.equal(resNested.status, 404);

    const resSuffix = await middleware(
      makeNextRequest("https://www.nexusmartai.store.evil.com/", "www.nexusmartai.store.evil.com")
    );
    assert.notEqual(resSuffix.status, 308);
    assert.equal(resSuffix.status, 404);
  } finally {
    if (prevRoot === undefined) delete process.env.SITE_ROOT_DOMAIN;
    else process.env.SITE_ROOT_DOMAIN = prevRoot;
    if (prevAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevAppOrigin;
    if (prevTrust === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevTrust;
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("middleware passes /media/* straight through on root host and published tenant hosts without rewriting to /s/[host]", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  publishedSiteHostCache.clear();
  const origFetch = globalThis.fetch;
  const mediaPath = `/media/shops/shop-bd/${"a".repeat(64)}.webp`;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (
      url.pathname === "/api/v1/sites/by-host" &&
      url.searchParams.get("host") === "bach-dang.nexusmart.localhost"
    ) {
      return new Response(
        JSON.stringify({
          site: {
            id: "site-bd",
            shop_id: "shop-bd",
            status: "PUBLISHED",
            primary_host: "shop.bachdang.vn",
          },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "not found" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    // 1. Root host /media/* -> NextResponse.next (not rewritten, no redirect)
    const rootRes = await middleware(
      makeNextRequest(`http://nexusmart.localhost${mediaPath}`, "nexusmart.localhost")
    );
    assert.equal(rootRes._action, "next");
    assert.equal(rootRes.status, 200);

    // 2. Published tenant site host /media/* -> NextResponse.next (not rewritten to /s/[host] and not 308 redirected to primary_host)
    const siteRes = await middleware(
      makeNextRequest(
        `http://bach-dang.nexusmart.localhost${mediaPath}`,
        "bach-dang.nexusmart.localhost"
      )
    );
    assert.equal(siteRes._action, "next");
    assert.equal(siteRes.status, 200);

    // 3. Unknown tenant site host /media/* -> 404
    const missingRes = await middleware(
      makeNextRequest(
        `http://unknown-shop.nexusmart.localhost${mediaPath}`,
        "unknown-shop.nexusmart.localhost"
      )
    );
    assert.equal(missingRes.status, 404);
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("middleware 308-redirects legacy Vietnamese paths BEFORE session/rewrite, keeps host + query, and preserves dynamic root legacy handlers", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  const { ROOT_DYNAMIC_LEGACY_PREFIXES, ROOT_LEGACY_PATH_RULES, SITE_LEGACY_PATH_RULES } =
    await import("./lib/legacyPaths.ts");
  publishedSiteHostCache.clear();
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (
      url.pathname === "/api/v1/sites/by-host" &&
      url.searchParams.get("host") === "bach-dang.nexusmart.localhost"
    ) {
      return new Response(
        JSON.stringify({
          site: {
            id: "site-bd",
            shop_id: "shop-bd",
            status: "PUBLISHED",
            primary_host: "bach-dang.nexusmart.localhost",
          },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "not found" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    // 1. Site host: legacy protected path redirects 308 -> canonical BEFORE auth check (307 /login?next=/account)
    const legacyAccountRule = SITE_LEGACY_PATH_RULES.find((r) => r.to === "/account");
    assert.ok(legacyAccountRule);
    const siteLegacyAcct = await middleware(
      makeNextRequest(
        `http://web:3000${legacyAccountRule.from}?tab=vouchers`,
        "bach-dang.nexusmart.localhost:3300"
      )
    );
    assert.equal(siteLegacyAcct.status, 308);
    assert.equal(
      siteLegacyAcct.headers.get("location"),
      "http://bach-dang.nexusmart.localhost:3300/account?tab=vouchers"
    );

    // Follow-up unauthenticated request to /account redirects 307 to /login?next=/account
    const canonAcctUnauth = await middleware(
      makeNextRequest("http://web:3000/account", "bach-dang.nexusmart.localhost:3300")
    );
    assert.equal(canonAcctUnauth.status, 307);
    assert.equal(
      canonAcctUnauth.headers.get("location"),
      "http://bach-dang.nexusmart.localhost:3300/login?next=%2Faccount"
    );

    // 2. Site host: legacy product subpath & pending checkout keep subpath, query, and host
    const legacyProductRule = SITE_LEGACY_PATH_RULES.find((r) => r.to === "/products");
    const legacyPendingRule = SITE_LEGACY_PATH_RULES.find((r) => r.to === "/checkout/pending");
    assert.ok(legacyProductRule && legacyPendingRule);
    const siteLegacyPdp = await middleware(
      makeNextRequest(
        `http://bach-dang.nexusmart.localhost:3300${legacyProductRule.from}/ao-x?y=1`,
        "bach-dang.nexusmart.localhost:3300"
      )
    );
    assert.equal(siteLegacyPdp.status, 308);
    assert.equal(
      siteLegacyPdp.headers.get("location"),
      "http://bach-dang.nexusmart.localhost:3300/products/ao-x?y=1"
    );

    const siteLegacyPending = await middleware(
      makeNextRequest(
        `http://bach-dang.nexusmart.localhost:3300${legacyPendingRule.from}/pay-42?order=ord-1`,
        "bach-dang.nexusmart.localhost:3300"
      )
    );
    assert.equal(siteLegacyPending.status, 308);
    assert.equal(
      siteLegacyPending.headers.get("location"),
      "http://bach-dang.nexusmart.localhost:3300/checkout/pending/pay-42?order=ord-1"
    );

    // 3. Unknown site host with legacy path still returns 404 (never 308)
    const unknownSiteRes = await middleware(
      makeNextRequest(
        `http://missing.nexusmart.localhost:3300${legacyProductRule.from}/ao-x`,
        "missing.nexusmart.localhost:3300"
      )
    );
    assert.equal(unknownSiteRes.status, 404);

    // 4. Root host: legacy seller/admin/public paths 308 BEFORE auth check, preserving host & query
    const legacySellerNew = ROOT_LEGACY_PATH_RULES.find((r) => r.to === "/seller/products/new");
    const legacyAdminRecon = ROOT_LEGACY_PATH_RULES.find((r) => r.to === "/admin/reconciliation");
    const legacyRootLogin = ROOT_LEGACY_PATH_RULES.find((r) => r.to === "/login");
    assert.ok(legacySellerNew && legacyAdminRecon && legacyRootLogin);

    const rootSellerRes = await middleware(
      makeNextRequest(`http://web:3000${legacySellerNew.from}`, "nexusmart.localhost:3300")
    );
    assert.equal(rootSellerRes.status, 308);
    assert.equal(
      rootSellerRes.headers.get("location"),
      "http://nexusmart.localhost:3300/seller/products/new"
    );

    const rootAdminRes = await middleware(
      makeNextRequest(
        `http://nexusmart.localhost:3300${legacyAdminRecon.from}?tab=refunds`,
        "nexusmart.localhost:3300"
      )
    );
    assert.equal(rootAdminRes.status, 308);
    assert.equal(
      rootAdminRes.headers.get("location"),
      "http://nexusmart.localhost:3300/admin/reconciliation?tab=refunds"
    );

    const rootLoginRes = await middleware(
      makeNextRequest(
        `http://nexusmart.localhost:3300${legacyRootLogin.from}?next=%2Fseller`,
        "nexusmart.localhost:3300"
      )
    );
    assert.equal(rootLoginRes.status, 308);
    assert.equal(
      rootLoginRes.headers.get("location"),
      "http://nexusmart.localhost:3300/login?next=%2Fseller"
    );

    // 5. Root host dynamic legacy handlers (/gian-hang/[slug], /san-pham/[slug]) MUST NOT be redirected by middleware
    for (const prefix of ROOT_DYNAMIC_LEGACY_PREFIXES) {
      const dynRes = await middleware(
        makeNextRequest(
          `http://nexusmart.localhost:3300${prefix}/bach-dang`,
          "nexusmart.localhost:3300"
        )
      );
      assert.equal(
        dynRes._action,
        "next",
        `root ${prefix}/bach-dang must pass to dynamic route handler`
      );
      assert.equal(dynRes.status, 200);
    }
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("middleware allows only POST /api/assistant/chat and GET /api/assistant/profile on root host, 404s all other /api/assistant/* variants, and keeps site-host behavior unchanged", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  publishedSiteHostCache.clear();
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async (rawUrl) => {
    fetchCalls += 1;
    const url = new URL(String(rawUrl));
    if (
      url.pathname === "/api/v1/sites/by-host" &&
      url.searchParams.get("host") === "bach-dang.nexusmart.localhost"
    ) {
      return new Response(
        JSON.stringify({
          site: {
            id: "site-bd",
            shop_id: "shop-bd",
            status: "PUBLISHED",
            primary_host: "bach-dang.nexusmart.localhost",
          },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "not found" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    // 1. Root host: exact POST /api/assistant/chat and GET /api/assistant/profile pass through (not 404)
    const rootAllowed = [
      ["POST", "http://nexusmart.localhost/api/assistant/chat"],
      ["GET", "http://nexusmart.localhost/api/assistant/profile?shop_id=x"],
    ];
    for (const [method, url] of rootAllowed) {
      const res = await middleware(
        makeNextRequest(
          url,
          "nexusmart.localhost",
          method,
          {},
          {
            "x-site-host": "spoof.nexusmart.localhost",
            "x-site-id": "spoof-site",
            "x-site-shop-id": "spoof-shop",
          }
        )
      );
      assert.notEqual(res.status, 404, `root ${method} ${url} must not 404 in middleware`);
      assert.equal(
        res._action,
        "next",
        `root ${method} ${url} must pass through via NextResponse.next`
      );
      assert.equal(res.status, 200);
      assert.equal(res._requestHeaders.get("x-site-host"), null);
      assert.equal(res._requestHeaders.get("x-site-id"), null);
      assert.equal(res._requestHeaders.get("x-site-shop-id"), null);
      assert.ok(res._requestHeaders.get("traceparent"), "traceparent header must be attached");
    }

    // 2. Root host: wrong method, trailing slash, subpath, prefix sibling, or other assistant endpoints -> 404
    const rootBlocked = [
      ["GET", "http://nexusmart.localhost/api/assistant/chat"],
      ["HEAD", "http://nexusmart.localhost/api/assistant/chat"],
      ["OPTIONS", "http://nexusmart.localhost/api/assistant/chat"],
      ["POST", "http://nexusmart.localhost/api/assistant/profile"],
      ["HEAD", "http://nexusmart.localhost/api/assistant/profile?shop_id=x"],
      ["OPTIONS", "http://nexusmart.localhost/api/assistant/profile?shop_id=x"],
      ["GET", "http://nexusmart.localhost/api/assistant/profile/?shop_id=x"],
      ["POST", "http://nexusmart.localhost/api/assistant/handoff"],
      ["POST", "http://nexusmart.localhost/api/assistant/feedback"],
      ["GET", "http://nexusmart.localhost/api/assistant/khac"],
      ["POST", "http://nexusmart.localhost/api/assistant/chat/"],
      ["POST", "http://nexusmart.localhost/api/assistant/chat/x"],
      ["POST", "http://nexusmart.localhost/api/assistant/chatx"],
      ["GET", "http://nexusmart.localhost/api/assistant"],
    ];
    for (const [method, url] of rootBlocked) {
      const res = await middleware(makeNextRequest(url, "nexusmart.localhost", method));
      assert.equal(res.status, 404, `root ${method} ${url} must return 404`);
    }
    assert.equal(fetchCalls, 0, "root host assistant checks must not query /sites/by-host");

    // 3. Published site host: /api/assistant/chat (and sibling assistant APIs) keep exact site-host behavior
    const siteChatRes = await middleware(
      makeNextRequest(
        "http://bach-dang.nexusmart.localhost/api/assistant/chat",
        "bach-dang.nexusmart.localhost",
        "POST"
      )
    );
    assert.equal(siteChatRes._action, "next");
    assert.equal(siteChatRes.status, 200);
    assert.equal(siteChatRes._requestHeaders.get("x-site-host"), "bach-dang.nexusmart.localhost");
    assert.equal(siteChatRes._requestHeaders.get("x-site-id"), "site-bd");
    assert.equal(siteChatRes._requestHeaders.get("x-site-shop-id"), "shop-bd");

    const siteHandoffRes = await middleware(
      makeNextRequest(
        "http://bach-dang.nexusmart.localhost/api/assistant/handoff",
        "bach-dang.nexusmart.localhost",
        "POST"
      )
    );
    assert.equal(siteHandoffRes._action, "next");
    assert.equal(siteHandoffRes.status, 200);
    assert.equal(siteHandoffRes._requestHeaders.get("x-site-shop-id"), "shop-bd");

    // Unknown site host stays 404 for /api/assistant/chat
    const missingSiteRes = await middleware(
      makeNextRequest(
        "http://missing.nexusmart.localhost/api/assistant/chat",
        "missing.nexusmart.localhost",
        "POST"
      )
    );
    assert.equal(missingSiteRes.status, 404);
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("middleware counts each request to a published shop site once, redirects included, and nothing else", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  const { renderPrometheusMetrics, resetMetricsForTest } = await import("./lib/server/metrics.ts");
  const { SITE_LEGACY_PATH_RULES } = await import("./lib/legacyPaths.ts");
  publishedSiteHostCache.clear();
  resetMetricsForTest();
  const shopId = "aaaaaaaa-0000-4000-8000-000000000001";
  const host = "bach-dang.nexusmart.localhost";
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const known = new URL(String(rawUrl)).searchParams.get("host") === host;
    return new Response(
      JSON.stringify({
        site: { id: "site-bd", shop_id: shopId, status: "PUBLISHED", primary_host: host },
      }),
      { status: known ? 200 : 404, headers: { "Content-Type": "application/json" } }
    );
  };
  const visit = (h, path, method = "GET") =>
    middleware(
      makeNextRequest(`http://${h}${path}`, h, method, {}, { "x-site-shop-id": "spoof-shop" })
    );

  try {
    assert.equal((await visit(host, "/"))._action, "rewrite");
    assert.equal((await visit(host, "/account"))._action, "redirect"); // to /login
    assert.equal((await visit(host, SITE_LEGACY_PATH_RULES[0].from)).status, 308);
    assert.equal((await visit(host, "/robots.txt"))._action, "next");
    assert.equal((await visit(host, "/api/cart"))._action, "next");
    assert.equal((await visit(host, "/api/checkout", "POST"))._action, "next");
    assert.equal((await visit(host, "/media/shops/x.webp"))._action, "next");

    await visit("nexusmart.localhost", "/");
    await visit("unknown-shop.nexusmart.localhost", "/");
    await visit("unknown-shop.nexusmart.localhost", "/api/cart");

    assert.deepEqual(
      renderPrometheusMetrics()
        .split("\n")
        .filter((line) => line.startsWith("nexusmart_web_shop_requests_total")),
      [
        ["page", 4],
        ["api", 2],
        ["media", 1],
      ].map(
        ([kind, n]) =>
          `nexusmart_web_shop_requests_total{service="web",shop_id="${shopId}",kind="${kind}"} ${n}`
      )
    );
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("middleware 308-redirects renamed shop subdomains only when no live site owns the old name", async () => {
  const { publishedSiteHostCache } = await import("./lib/server/siteLookup.ts");
  const { RENAMED_SITE_SUBDOMAINS } = await import("./lib/legacyPaths.ts");
  const origFetch = globalThis.fetch;
  const live = new Set();
  let upstreamDown = false;
  globalThis.fetch = async (rawUrl) => {
    if (upstreamDown) throw new TypeError("connect ECONNREFUSED");
    const host = new URL(String(rawUrl)).searchParams.get("host");
    if (!live.has(host)) return new Response("{}", { status: 404 });
    return new Response(
      JSON.stringify({
        site: { id: "s1", shop_id: "sh1", status: "PUBLISHED", primary_host: host },
        shop: { status: "ACTIVE" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };
  const call = (host, path, method) => {
    publishedSiteHostCache.clear();
    return middleware(makeNextRequest(`http://${host}${path}`, host, method));
  };

  try {
    assert.equal(RENAMED_SITE_SUBDOMAINS.size, 14);
    for (const [from, to] of RENAMED_SITE_SUBDOMAINS) {
      const res = await call(`${from}.nexusmart.localhost:3300`, "/products/ao?color=den");
      assert.equal(res.status, 308, from);
      assert.equal(
        res.headers.get("location"),
        `http://${to}.nexusmart.localhost:3300/products/ao?color=den`
      );
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.ok(!RENAMED_SITE_SUBDOMAINS.has(to), `redirect chain: ${from} -> ${to}`);
    }

    // APIs, metadata and media on the old host stay 404.
    for (const path of ["/api/cart", "/robots.txt", "/media/shops/a/b.webp"]) {
      assert.equal((await call("bach-dang.nexusmart.localhost", path)).status, 404, path);
    }
    assert.equal((await call("bach-dang.nexusmart.localhost", "/cart", "POST")).status, 404);
    // Seller/admin pages stay blocked; unknown names keep the unavailable page.
    assert.equal((await call("bach-dang.nexusmart.localhost", "/seller")).status, 404);
    assert.equal((await call("constructor.nexusmart.localhost", "/")).status, 404);

    // A gateway outage is still 503, not a permanent redirect.
    upstreamDown = true;
    assert.equal((await call("bach-dang.nexusmart.localhost", "/about")).status, 503);
    upstreamDown = false;

    // A shop that registers the old name later wins over the redirect.
    live.add("bach-dang.nexusmart.localhost");
    const owned = await call("bach-dang.nexusmart.localhost", "/about");
    assert.equal(owned.status, 200);
    assert.equal(owned.headers.get("location"), null);
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});
