// Run: node --test src/lib/server/sites.test.mjs
// Real gateway JSON tests for live flash sale filtering and PDP non-resurrection (Mục 4).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// These tests change the gateway's answers between calls, so reads must not be shared.
globalThis.__NM_SHARED_READ_CACHE__ = { read: (_key, _ttlMs, load) => load() };

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() { return globalThis.__testNextHeaders ?? new Headers(); }
    export async function cookies() {
      return {
        get(name) {
          const val = globalThis.__testNextCookies?.[name];
          return val ? { value: val } : undefined;
        },
      };
    }
  `,
  "virtual:next-navigation": `
    export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
    export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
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
    if (specifier === "react") return { shortCircuit: true, url: "virtual:react" };
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier === "next/navigation")
      return { shortCircuit: true, url: "virtual:next-navigation" };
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
  buildShopFlashSlots,
  fetchPublishedSiteByHost,
  filterShopLiveFlashSales,
  loadPublicSiteProduct,
  loadShopLiveFlashSales,
  loadShopSiteRenderData,
  resolvePdpLiveFlashItem,
  resolveSiteFromRequest,
} = await import("./sites.ts");
const { fetchPublishedSiteTemplateByHost } =
  await import("../../features/site/siteContext.server.ts");
const { GatewayError } = await import("./errors.ts");
const { publishedSiteHostCache } = await import("./siteLookup.ts");
const { default: robots } = await import("../../app/robots.ts");
const { default: sitemap } = await import("../../app/sitemap.ts");

const SHOP_A = "shop-a";
const SITE_HOST = "shop-a.nexusmart.localhost";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("Mục 4: loadShopLiveFlashSales filters shop_id fail-closed and distinguishes live failure from empty list", async () => {
  // Real GET /api/v1/flash-sales?include_upcoming=false payload (handlers_promotion.go:45-69)
  const mixedGatewayPayload = {
    flash_sales: [
      {
        id: "fs-live-1",
        name: "Flash 12h",
        starts_at: "2026-11-26T05:00:00Z",
        ends_at: "2026-11-26T08:00:00Z",
        status: "ACTIVE",
        min_discount_percent: 10,
        category_ids: [],
        items: [
          {
            id: "fsi-shop-a",
            flash_sale_id: "fs-live-1",
            shop_id: SHOP_A,
            sku_id: "sku-a-1",
            flash_price_vnd: 149000,
            original_price_vnd: 219000,
            total_slots: 10,
            remaining_slots: 4,
            per_user_limit: 1,
            status: "APPROVED",
            rejection_reason: "",
          },
          {
            id: "fsi-missing-shop",
            flash_sale_id: "fs-live-1",
            shop_id: "",
            sku_id: "sku-leak",
            flash_price_vnd: 99000,
            original_price_vnd: 199000,
            total_slots: 10,
            remaining_slots: 4,
            per_user_limit: 1,
            status: "APPROVED",
            rejection_reason: "",
          },
          {
            id: "fsi-other-shop",
            flash_sale_id: "fs-live-1",
            shop_id: "shop-b",
            sku_id: "sku-b-1",
            flash_price_vnd: 120000,
            original_price_vnd: 200000,
            total_slots: 10,
            remaining_slots: 4,
            per_user_limit: 1,
            status: "APPROVED",
            rejection_reason: "",
          },
        ],
      },
      {
        id: "fs-ended-early",
        name: "Flash đã kết thúc sớm",
        starts_at: "2026-11-26T05:00:00Z",
        ends_at: "2026-11-26T08:00:00Z",
        status: "ENDED",
        min_discount_percent: 10,
        category_ids: [],
        items: [
          {
            id: "fsi-ended",
            flash_sale_id: "fs-ended-early",
            shop_id: SHOP_A,
            sku_id: "sku-a-2",
            flash_price_vnd: 139000,
            original_price_vnd: 219000,
            total_slots: 10,
            remaining_slots: 2,
            per_user_limit: 1,
            status: "APPROVED",
            rejection_reason: "",
          },
        ],
      },
    ],
  };

  // Pure fail-closed check: items with empty/missing/other shop_id or ENDED windows are dropped
  const filtered = filterShopLiveFlashSales(mixedGatewayPayload.flash_sales, SHOP_A);
  assert.equal(filtered.length, 1);
  assert.deepEqual(
    filtered[0].items.map((it) => it.id),
    ["fsi-shop-a"]
  );

  const origFetch = globalThis.fetch;
  try {
    // 1. Gateway returns mixed items -> ok: true with strictly filtered shop-a items
    globalThis.fetch = async () => jsonRes(mixedGatewayPayload);
    const okRes = await loadShopLiveFlashSales(SHOP_A);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.sales.length, 1);
    assert.deepEqual(
      okRes.sales[0].items.map((it) => it.id),
      ["fsi-shop-a"]
    );

    // 2. Gateway succeeds with empty list [] -> ok: true, sales: []
    globalThis.fetch = async () => jsonRes({ flash_sales: [] });
    const emptyRes = await loadShopLiveFlashSales(SHOP_A);
    assert.equal(emptyRes.ok, true);
    assert.deepEqual(emptyRes.sales, []);

    // 3. Gateway returns 503 error -> ok: false, sales: [] (distinct from valid empty!)
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "UNAVAILABLE", message: "down" } }, 503);
    const failRes = await loadShopLiveFlashSales(SHOP_A);
    assert.equal(failRes.ok, false);
    assert.deepEqual(failRes.sales, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("L-27 (Vòng 3): loadShopLiveFlashSales supports auth:'user' with fallback to auth:'none' on unauthenticated and keeps 'none' default", async () => {
  const origFetch = globalThis.fetch;
  const origCookies = globalThis.__testNextCookies;
  const authHeaders = [];
  const sampleItem = {
    id: "fsi-shop-a",
    flash_sale_id: "fs-live-1",
    shop_id: SHOP_A,
    sku_id: "sku-a-1",
    flash_price_vnd: 149000,
    original_price_vnd: 219000,
    total_slots: 10,
    remaining_slots: 4,
    per_user_limit: 1,
    status: "APPROVED",
    rejection_reason: "",
  };
  const makePayload = (withUsage) => ({
    flash_sales: [
      {
        id: "fs-live-1",
        name: "Flash 12h",
        starts_at: "2026-11-26T05:00:00Z",
        ends_at: "2026-11-26T08:00:00Z",
        status: "ACTIVE",
        items: [withUsage ? { ...sampleItem, user_used_count: 1, user_remaining: 0 } : sampleItem],
      },
    ],
  });

  const readAuth = (init) =>
    init?.headers instanceof Headers
      ? init.headers.get("authorization")
      : (init?.headers?.Authorization ?? init?.headers?.authorization ?? null);

  try {
    globalThis.__testNextCookies = { nm_at: "buyer-jwt" };

    // 1. Default call keeps auth:'none' even when session cookie is present
    authHeaders.length = 0;
    globalThis.fetch = async (_url, init) => {
      authHeaders.push(readAuth(init));
      return jsonRes(makePayload(false));
    };
    const defaultRes = await loadShopLiveFlashSales(SHOP_A);
    assert.equal(defaultRes.ok, true);
    assert.deepEqual(authHeaders, [null]);

    // 2. Explicit auth:'user' forwards buyer JWT and preserves user_remaining
    authHeaders.length = 0;
    globalThis.fetch = async (_url, init) => {
      const auth = readAuth(init);
      authHeaders.push(auth);
      return jsonRes(makePayload(Boolean(auth)));
    };
    const authedRes = await loadShopLiveFlashSales(SHOP_A, { auth: "user" });
    assert.equal(authedRes.ok, true);
    assert.deepEqual(authHeaders, ["Bearer buyer-jwt"]);
    assert.equal(authedRes.sales[0]?.items[0]?.user_remaining, 0);

    // 3. auth:'user' retries once with auth:'none' when gateway responds 401 UNAUTHENTICATED
    authHeaders.length = 0;
    globalThis.fetch = async (_url, init) => {
      const auth = readAuth(init);
      authHeaders.push(auth);
      if (auth) {
        return jsonRes(
          { error: { code: "UNAUTHENTICATED", message: "invalid or expired access token" } },
          401
        );
      }
      return jsonRes(makePayload(false));
    };
    const fallbackRes = await loadShopLiveFlashSales(SHOP_A, { auth: "user" });
    assert.equal(fallbackRes.ok, true);
    assert.deepEqual(authHeaders, ["Bearer buyer-jwt", null]);
    assert.equal(fallbackRes.sales.length, 1);
    assert.equal(fallbackRes.sales[0]?.items[0]?.user_remaining, undefined);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.__testNextCookies = origCookies;
  }
});

test("Mục 4: PDP does not resurrect ended flash sale from 30s cached bundle when live call returns [] and only falls back when live call fails", async () => {
  const nowMs = Date.parse("2026-11-26T06:00:00Z");
  const product = {
    id: "prod-1",
    backendId: "prod-1",
    slug: "ao-thun-a",
    name: "Áo thun A",
    shortName: "Áo thun A",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: SHOP_A,
    gender: "unisex",
    price: 219000,
    image: "/products/ao.png",
    gallery: ["/products/ao.png"],
    colors: [],
    sizes: ["M"],
    skus: [
      { skuId: "sku-a-1", skuCode: "A-M", colorCode: "den", size: "M", stock: 10, price: 219000 },
    ],
    fabric: "",
    gsm: 200,
    fit: "",
    origin: "",
    careGuide: [],
    highlights: [],
    description: "",
    sizeChart: [],
  };

  const cachedLiveItem = {
    id: "fsi-stale",
    productId: "prod-1",
    flashPrice: 149000,
    originalPrice: 219000,
    totalQuota: 10,
    remainingQuota: 4,
    limitPerBuyer: 1,
    itemIdBySku: { "sku-a-1": "fsi-stale" },
  };
  const cachedSlotsActive = [
    {
      id: "fs-cached",
      label: "12:00",
      startTime: "12:00",
      endTime: "15:00",
      startsAt: "2026-11-26T05:00:00Z",
      endsAt: "2026-11-26T08:00:00Z",
      status: "live",
      statusLabel: "Đang diễn ra",
      items: [cachedLiveItem],
    },
  ];
  const cachedSlotsAlreadyExpired = [
    {
      ...cachedSlotsActive[0],
      endsAt: "2026-11-26T05:59:59Z", // ended 1s before nowMs even though cached status says "live"
    },
  ];

  // Live succeeded with [] -> MUST return null (do NOT resurrect cachedLiveItem!)
  assert.equal(
    resolvePdpLiveFlashItem({
      liveFlash: { ok: true, sales: [] },
      product,
      cachedFlashSlots: cachedSlotsActive,
      nowMs,
    }),
    null
  );

  // Live failed (ok: false) + cached slot still within window -> falls back to cached item
  const fallback = resolvePdpLiveFlashItem({
    liveFlash: { ok: false, sales: [] },
    product,
    cachedFlashSlots: cachedSlotsActive,
    nowMs,
  });
  assert.equal(fallback?.id, "fsi-stale");

  // Live failed (ok: false) + cached slot endsAt already passed -> MUST NOT resurrect expired slot
  assert.equal(
    resolvePdpLiveFlashItem({
      liveFlash: { ok: false, sales: [] },
      product,
      cachedFlashSlots: cachedSlotsAlreadyExpired,
      nowMs,
    }),
    null
  );

  // End-to-end loadPublicSiteProduct with real gateway JSON:
  // 1st /api/v1/flash-sales (for bundle) returns active flash; 2nd /api/v1/flash-sales (uncached live) returns []
  const origFetch = globalThis.fetch;
  let flashCallCount = 0;
  const futureStart = new Date(Date.now() - 60_000).toISOString();
  const futureEnd = new Date(Date.now() + 3_600_000).toISOString();
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes({
        site: {
          id: "site-a",
          shop_id: SHOP_A,
          shop_name: "Shop A",
          subdomain: "shop-a",
          primary_host: SITE_HOST,
          status: "PUBLISHED",
          config: { schema_version: 2, template_id: "atelier", theme: { brand_name: "Shop A" } },
        },
        shop: { id: SHOP_A, name: "Shop A", description: "", status: "ACTIVE" },
      });
    }
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-1", name: "Áo thun", slug: "ao-thun" }] });
    }
    if (url.pathname === "/api/v1/products") {
      return jsonRes({
        items: [
          {
            id: "prod-1",
            shop_id: SHOP_A,
            category_id: "cat-1",
            name: "Áo thun A",
            slug: "ao-thun-a",
            description: "Mô tả",
            images: ["/products/ao.png"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-a-1",
                sku_code: "A-M",
                name: "Đen / M",
                price_vnd: 219000,
                available_stock: 10,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    if (url.pathname === "/api/v1/products/prod-1") {
      return jsonRes({
        product: {
          id: "prod-1",
          shop_id: SHOP_A,
          category_id: "cat-1",
          name: "Áo thun A",
          slug: "ao-thun-a",
          description: "Mô tả",
          images: ["/products/ao.png"],
          status: "APPROVED",
          skus: [
            {
              id: "sku-a-1",
              sku_code: "A-M",
              name: "Đen / M",
              price_vnd: 219000,
              available_stock: 10,
              is_active: true,
            },
          ],
        },
      });
    }
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/flash-sales") {
      flashCallCount += 1;
      if (flashCallCount === 1) {
        // Cached bundle saw live flash sale
        return jsonRes({
          flash_sales: [
            {
              id: "fs-1",
              name: "Flash 12h",
              starts_at: futureStart,
              ends_at: futureEnd,
              status: "ACTIVE",
              min_discount_percent: 10,
              category_ids: [],
              items: [
                {
                  id: "fsi-stale-1",
                  flash_sale_id: "fs-1",
                  shop_id: SHOP_A,
                  sku_id: "sku-a-1",
                  flash_price_vnd: 149000,
                  original_price_vnd: 219000,
                  total_slots: 10,
                  remaining_slots: 3,
                  per_user_limit: 1,
                  status: "APPROVED",
                  rejection_reason: "",
                },
              ],
            },
          ],
        });
      }
      // Uncached live call sees flash sale ended!
      return jsonRes({ flash_sales: [] });
    }
    if (url.pathname.endsWith("/reviews")) return jsonRes({ items: [], total: 0 });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/shipping/provinces") return jsonRes({ provinces: [] });
    return jsonRes({ error: { code: "NOT_FOUND", message: `unmocked ${url.pathname}` } }, 404);
  };

  try {
    const res = await loadPublicSiteProduct(SITE_HOST, "ao-thun-a");
    assert.ok(res && !res.discontinued);
    assert.equal(flashCallCount, 2);
    // Bundle still had cached slot, yet PDP liveFlashItem MUST be null because live call returned []
    assert.equal(res.bundle.flashSlots.length, 1);
    assert.equal(res.liveFlashItem, null);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("fetchPublishedSiteByHost and fetchPublishedSiteTemplateByHost return null only on not_found and rethrow transient errors", async () => {
  const origFetch = globalThis.fetch;
  const origLog = console.log;
  const origErr = console.error;
  console.log = () => {};
  console.error = () => {};

  try {
    // 1. 404 not_found -> returns null
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "NOT_FOUND", message: "site not found" } }, 404);
    assert.equal(await fetchPublishedSiteByHost("missing-a.nexusmart.localhost"), null);
    assert.equal(await fetchPublishedSiteTemplateByHost("missing-a.nexusmart.localhost"), null);

    // 2. 429 rate_limited -> throws GatewayError (MUST NOT return null -> false 404)
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "RATE_LIMITED", message: "too many requests" } }, 429);
    await assert.rejects(
      () => fetchPublishedSiteByHost("busy-a.nexusmart.localhost"),
      (err) => err instanceof GatewayError && err.kind === "rate_limited"
    );
    await assert.rejects(
      () => fetchPublishedSiteTemplateByHost("busy-a.nexusmart.localhost"),
      (err) => err instanceof GatewayError && err.kind === "rate_limited"
    );

    // 3. 503 unavailable -> throws GatewayError (MUST NOT return null)
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "UNAVAILABLE", message: "upstream down" } }, 503);
    await assert.rejects(
      () => fetchPublishedSiteByHost("down-a.nexusmart.localhost"),
      (err) => err instanceof GatewayError && err.kind === "unavailable"
    );
    await assert.rejects(
      () => fetchPublishedSiteTemplateByHost("down-a.nexusmart.localhost"),
      (err) => err instanceof GatewayError && err.kind === "unavailable"
    );

    // 4. Network error -> throws GatewayError("unavailable")
    globalThis.fetch = async () => {
      throw new TypeError("fetch failed");
    };
    await assert.rejects(
      () => fetchPublishedSiteByHost("net-a.nexusmart.localhost"),
      (err) => err instanceof GatewayError && err.kind === "unavailable"
    );
    await assert.rejects(
      () => fetchPublishedSiteTemplateByHost("net-a.nexusmart.localhost"),
      (err) => err instanceof GatewayError && err.kind === "unavailable"
    );
  } finally {
    globalThis.fetch = origFetch;
    console.log = origLog;
    console.error = origErr;
  }
});

test("loadPublicSiteProduct never takes a busy gateway for a missing product", async () => {
  const origFetch = globalThis.fetch;
  const answer = (status) => jsonRes({ error: { code: `HTTP_${status}`, message: "" } }, status);
  // The product list fails too, as it did on production, so the page has to look the product up.
  const asked = [];
  const lookup = (slugStatus, idStatus, address = "ao-thun-a") => {
    globalThis.fetch = async (rawUrl) => {
      const { pathname } = new URL(String(rawUrl));
      asked.push(pathname);
      if (pathname === "/api/v1/sites/by-host") {
        return jsonRes({
          site: {
            id: "site-a",
            shop_id: SHOP_A,
            primary_host: SITE_HOST,
            status: "PUBLISHED",
            config: { schema_version: 2, template_id: "atelier", theme: { brand_name: "Shop A" } },
          },
          shop: { id: SHOP_A, name: "Shop A", description: "", status: "ACTIVE" },
        });
      }
      if (pathname.startsWith("/api/v1/products/slug/")) return answer(slugStatus);
      if (pathname.startsWith("/api/v1/products/")) return answer(idStatus);
      return answer(429);
    };
    return loadPublicSiteProduct(SITE_HOST, address);
  };

  try {
    assert.equal(await lookup(404, 404), null);
    assert.ok(asked.includes("/api/v1/products/slug/ao-thun-a"));
    assert.ok(asked.includes("/api/v1/products/ao-thun-a"));
    // An address no product can have is a miss too, not a busy server.
    assert.equal(await lookup(400, 400), null);
    assert.equal(await lookup(429, 429, "../a"), null);
    for (const [slugStatus, idStatus, kind] of [
      [429, 429, "rate_limited"],
      [503, 404, "unavailable"],
      [404, 429, "rate_limited"],
    ]) {
      await assert.rejects(
        () => lookup(slugStatus, idStatus),
        (err) => err instanceof GatewayError && err.kind === kind,
        `slug ${slugStatus}, id ${idStatus}`
      );
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("resolveSiteFromRequest with fresh: true never uses cached or stale entries (checkout safety)", async () => {
  const origFetch = globalThis.fetch;
  const host = "checkout-fresh.nexusmart.localhost";
  publishedSiteHostCache.clear();

  try {
    // Seed both positive and stale cache with a found entry.
    publishedSiteHostCache.setFound(host, {
      siteId: "site-fresh",
      shopId: "shop-fresh",
      primaryHost: host,
    });

    const req = new Request(`http://${host}/api/checkout`, { headers: { host } });

    // Upstream 429 on fresh lookup -> throws GatewayError("unavailable"), NEVER falls back to stale.
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "RATE_LIMITED", message: "rate" } }, 429);
    await assert.rejects(
      () => resolveSiteFromRequest(req, { fresh: true }),
      (err) => err instanceof GatewayError && err.kind === "unavailable"
    );

    // Upstream 404 on fresh lookup (site just suspended) -> returns null, NEVER returns cached/stale.
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "NOT_FOUND", message: "suspended" } }, 404);
    assert.equal(await resolveSiteFromRequest(req, { fresh: true }), null);
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("resolveSiteFromRequest forwards X-Forwarded-For to /sites/by-host ONLY when TRUST_PROXY_HEADERS=true", async () => {
  const origFetch = globalThis.fetch;
  const prevTrust = process.env.TRUST_PROXY_HEADERS;
  const seenHeaders = [];
  const host = "xff-check.nexusmart.localhost";
  publishedSiteHostCache.clear();

  globalThis.fetch = async (_url, init) => {
    seenHeaders.push(new Headers(init?.headers));
    return jsonRes({
      site: {
        id: "site-xff",
        shop_id: "shop-xff",
        status: "PUBLISHED",
        primary_host: host,
      },
      shop: { status: "ACTIVE" },
    });
  };

  try {
    const req = new Request(`http://${host}/api/checkout`, {
      headers: {
        host,
        "x-forwarded-for": "203.0.113.9, 10.0.0.1",
      },
    });

    // 1. TRUST_PROXY_HEADERS=true -> fresh & cached-miss lookups forward X-Forwarded-For.
    process.env.TRUST_PROXY_HEADERS = "true";
    const freshHit = await resolveSiteFromRequest(req, { fresh: true });
    assert.equal(freshHit?.shopId, "shop-xff");
    assert.equal(seenHeaders[0].get("x-forwarded-for"), "203.0.113.9, 10.0.0.1");

    const cachedMissHit = await resolveSiteFromRequest(req);
    assert.equal(cachedMissHit?.shopId, "shop-xff");
    assert.equal(seenHeaders[1].get("x-forwarded-for"), "203.0.113.9, 10.0.0.1");

    // Cache hit avoids a duplicate upstream lookup.
    const cachedHit = await resolveSiteFromRequest(req);
    assert.equal(cachedHit?.shopId, "shop-xff");
    assert.equal(seenHeaders.length, 2);

    // 2. TRUST_PROXY_HEADERS=false -> X-Forwarded-For is NOT forwarded.
    process.env.TRUST_PROXY_HEADERS = "false";
    publishedSiteHostCache.clear();
    const untrustedFresh = await resolveSiteFromRequest(req, { fresh: true });
    assert.equal(untrustedFresh?.shopId, "shop-xff");
    assert.equal(seenHeaders[2].get("x-forwarded-for"), null);

    const untrustedCached = await resolveSiteFromRequest(req);
    assert.equal(untrustedCached?.shopId, "shop-xff");
    assert.equal(seenHeaders[3].get("x-forwarded-for"), null);
  } finally {
    if (prevTrust === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevTrust;
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
});

test("robots.ts and sitemap.ts return safe content on transient error and never Disallow: / for the whole site", async () => {
  const origFetch = globalThis.fetch;
  const origLog = console.log;
  const origErr = console.error;
  console.log = () => {};
  console.error = () => {};

  try {
    globalThis.__testNextHeaders = new Headers({ host: "bach-dang.nexusmart.localhost" });

    // 1. Transient 429 error -> robots allows "/" (NEVER Disallow: "/") and sitemap keeps core URLs.
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "RATE_LIMITED", message: "rate" } }, 429);
    const robotsOnErr = await robots();
    const rulesOnErr = Array.isArray(robotsOnErr.rules) ? robotsOnErr.rules : [robotsOnErr.rules];
    assert.equal(rulesOnErr[0].allow, "/");
    assert.notEqual(rulesOnErr[0].disallow, "/");
    assert.equal(robotsOnErr.sitemap, "http://bach-dang.nexusmart.localhost/sitemap.xml");

    const sitemapOnErr = await sitemap();
    assert.ok(sitemapOnErr.length >= 4);
    assert.equal(sitemapOnErr[0].url, "http://bach-dang.nexusmart.localhost/");

    // The root host keeps its own pages when the shop directory cannot be read.
    globalThis.__testNextHeaders = new Headers({ host: "nexusmart.localhost" });
    assert.ok((await sitemap()).some((entry) => entry.url.endsWith("/about")));
    globalThis.__testNextHeaders = new Headers({ host: "bach-dang.nexusmart.localhost" });

    // 2. Confirmed 404 not_found -> robots returns Disallow: "/" and sitemap returns [].
    globalThis.fetch = async () =>
      jsonRes({ error: { code: "NOT_FOUND", message: "not found" } }, 404);
    const robotsOn404 = await robots();
    const rulesOn404 = Array.isArray(robotsOn404.rules) ? robotsOn404.rules : [robotsOn404.rules];
    assert.equal(rulesOn404[0].disallow, "/");

    const sitemapOn404 = await sitemap();
    assert.deepEqual(sitemapOn404, []);
  } finally {
    delete globalThis.__testNextHeaders;
    globalThis.fetch = origFetch;
    console.log = origLog;
    console.error = origErr;
  }
});

test("loadShopSiteRenderData includes off-top-500 flash product in flashSlots without adding it to bundle.products", async () => {
  const origFetch = globalThis.fetch;
  const shopId = "shop-flash-501";
  const futureStart = new Date(Date.now() - 60_000).toISOString();
  const futureEnd = new Date(Date.now() + 3_600_000).toISOString();

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({
        categories: [
          { id: "cat-1", name: "Áo thun", slug: "ao-thun" },
          { id: "cat-custom", name: "Gia dụng", slug: "gia-dung" },
        ],
      });
    }
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
      assert.equal(url.searchParams.get("shop_id"), shopId);
      assert.equal(url.searchParams.get("sku_ids"), "sku-flash-501");
      return jsonRes({
        items: [
          {
            id: "prod-flash-501",
            shop_id: shopId,
            category_id: "cat-custom",
            name: "Nồi áp suất ngoài 500",
            slug: "noi-ap-suat-ngoai-500",
            images: ["/media/noi-501.webp"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-flash-501",
                sku_code: "F-501",
                price_vnd: 890000,
                available_stock: 9,
                is_active: true,
              },
            ],
          },
          {
            id: "prod-foreign-999",
            shop_id: "shop-other",
            category_id: "cat-custom",
            name: "Sản phẩm shop khác",
            slug: "san-pham-shop-khac",
            images: ["/media/other.webp"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-flash-501",
                sku_code: "OTHER-1",
                price_vnd: 100000,
                available_stock: 5,
                is_active: true,
              },
            ],
          },
        ],
        total: 2,
      });
    }
    if (url.pathname === "/api/v1/products") {
      // Initial bundle fetch returns only top-500 products (does NOT include prod-flash-501)
      return jsonRes({
        items: [
          {
            id: "prod-top-1",
            shop_id: shopId,
            category_id: "cat-1",
            name: "Áo thun trong 500",
            slug: "ao-thun-trong-500",
            images: ["/media/top-1.webp"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-top-1",
                sku_code: "TOP-1",
                price_vnd: 199000,
                available_stock: 10,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes({
        flash_sales: [
          {
            id: "fs-501",
            name: "Flash 501",
            starts_at: futureStart,
            ends_at: futureEnd,
            status: "ACTIVE",
            items: [
              {
                id: "fsi-501",
                shop_id: shopId,
                sku_id: "sku-flash-501",
                flash_price_vnd: 690000,
                original_price_vnd: 890000,
                total_slots: 20,
                remaining_slots: 7,
                per_user_limit: 2,
                status: "APPROVED",
              },
            ],
          },
        ],
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  try {
    const data = await loadShopSiteRenderData(
      { id: shopId, name: "Kho Đại Lý", description: "", status: "ACTIVE" },
      { siteId: "site-501", siteHost: "kho.nexusmart.localhost" }
    );
    assert.equal(data.flashSlots.length, 1);
    assert.equal(data.flashSlots[0].items.length, 1);
    assert.equal(data.flashSlots[0].items[0].productId, "prod-flash-501");
    assert.equal(data.flashSlots[0].items[0].flashPrice, 690000);
    assert.equal(
      data.products.some((p) => p.id === "prod-flash-501" || p.backendId === "prod-flash-501"),
      false,
      "off-top-500 flash product must NOT enter bundle.products"
    );
    assert.deepEqual(
      data.products.map((p) => p.id),
      ["prod-top-1"]
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

function makeTestProduct(id, skuId, shopId, price = 199000) {
  return {
    id,
    backendId: id,
    slug: id,
    name: id,
    shortName: id,
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId,
    gender: "unisex",
    price,
    image: "/media/top-1.webp",
    gallery: ["/media/top-1.webp"],
    colors: [],
    sizes: ["M"],
    skus: [{ skuId, skuCode: skuId, colorCode: "den", size: "M", stock: 10, price }],
    fabric: "",
    gsm: 0,
    fit: "",
    origin: "",
    careGuide: [],
    highlights: [],
    description: "",
    sizeChart: [],
  };
}

test("buildShopFlashSlots supplements off-top-500 flash product, caches within 15s TTL, and refetches after TTL", async () => {
  const origFetch = globalThis.fetch;
  const shopId = "shop-home-flash";
  const nowMs = Date.parse("2026-11-26T07:59:55Z");
  const skuLookupUrls = [];
  const products = [makeTestProduct("prod-in-500", "sku-in-500", shopId)];
  const sales = [
    {
      id: "fs-home-1",
      name: "Flash 12h",
      starts_at: "2026-11-26T05:00:00Z",
      ends_at: "2026-11-26T08:00:00Z",
      status: "ACTIVE",
      items: [
        {
          id: "fsi-in",
          shop_id: shopId,
          sku_id: "sku-in-500",
          flash_price_vnd: 150000,
          original_price_vnd: 199000,
          total_slots: 10,
          remaining_slots: 4,
          per_user_limit: 2,
          status: "APPROVED",
        },
        {
          id: "fsi-off",
          shop_id: shopId,
          sku_id: "sku-off-500",
          flash_price_vnd: 690000,
          original_price_vnd: 890000,
          total_slots: 20,
          remaining_slots: 7,
          per_user_limit: 2,
          status: "APPROVED",
        },
      ],
    },
  ];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({
        categories: [{ id: "cat-home-flash", name: "Gia dụng", slug: "gia-dung" }],
      });
    }
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
      skuLookupUrls.push(url);
      assert.equal(url.searchParams.get("shop_id"), shopId);
      assert.equal(url.searchParams.get("sku_ids"), "sku-off-500");
      return jsonRes({
        items: [
          {
            id: "prod-off-500",
            shop_id: shopId,
            category_id: "cat-home-flash",
            name: "Nồi áp suất ngoài 500",
            slug: "noi-ap-suat-ngoai-500",
            images: ["/media/noi-501.webp"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-off-500",
                sku_code: "OFF-500",
                price_vnd: 890000,
                available_stock: 9,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  try {
    const mergeCtx = { content: [], shopIdByBackend: new Map([[shopId, shopId]]) };
    const first = await buildShopFlashSlots({ sales, products, shopId, mergeCtx, nowMs });
    assert.equal(skuLookupUrls.length, 1);
    assert.equal(first.slots.length, 1);
    assert.equal(first.slots[0].status, "live");
    assert.deepEqual(
      first.slots[0].items.map((it) => it.productId),
      ["prod-in-500", "prod-off-500"]
    );
    assert.equal(first.slots[0].items[1].flashPrice, 690000);
    assert.deepEqual(
      first.extraProducts.map((p) => p.id),
      ["prod-off-500"]
    );
    assert.equal(products.length, 1, "input products array must not be mutated");

    // (a) Second call within 15s TTL reuses cached extra products (1 call total) while rebuilding slot for nowMs
    const cached = await buildShopFlashSlots({
      sales,
      products,
      shopId,
      mergeCtx,
      nowMs: nowMs + 6_000,
    });
    assert.equal(skuLookupUrls.length, 1);
    assert.equal(cached.slots[0].status, "ended");
    assert.deepEqual(
      cached.slots[0].items.map((it) => it.productId),
      ["prod-in-500", "prod-off-500"]
    );
    assert.deepEqual(
      cached.extraProducts.map((p) => p.id),
      ["prod-off-500"]
    );

    // (b) Call after TTL (nowMs + 15_001) refetches from gateway
    const refetched = await buildShopFlashSlots({
      sales,
      products,
      shopId,
      mergeCtx,
      nowMs: nowMs + 15_001,
    });
    assert.equal(skuLookupUrls.length, 2);
    assert.deepEqual(
      refetched.slots[0].items.map((it) => it.productId),
      ["prod-in-500", "prod-off-500"]
    );
    assert.deepEqual(
      refetched.extraProducts.map((p) => p.id),
      ["prod-off-500"]
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("buildShopFlashSlots makes zero sku_ids calls when all flash items already exist in products", async () => {
  const origFetch = globalThis.fetch;
  const shopId = "shop-home-flash-hit";
  const nowMs = Date.parse("2026-11-26T06:00:00Z");
  const fetchUrls = [];
  const products = [makeTestProduct("prod-in-500", "sku-in-500", shopId)];
  const sales = [
    {
      id: "fs-home-hit",
      name: "Flash 12h",
      starts_at: "2026-11-26T05:00:00Z",
      ends_at: "2026-11-26T08:00:00Z",
      status: "ACTIVE",
      items: [
        {
          id: "fsi-in",
          shop_id: shopId,
          sku_id: "sku-in-500",
          flash_price_vnd: 150000,
          original_price_vnd: 199000,
          total_slots: 10,
          remaining_slots: 4,
          per_user_limit: 2,
          status: "APPROVED",
        },
      ],
    },
  ];

  globalThis.fetch = async (rawUrl) => {
    fetchUrls.push(String(rawUrl));
    return jsonRes({ error: { code: "UNEXPECTED" } }, 500);
  };

  try {
    const { slots, extraProducts } = await buildShopFlashSlots({
      sales,
      products,
      shopId,
      mergeCtx: { content: [], shopIdByBackend: new Map([[shopId, shopId]]) },
      nowMs,
    });
    assert.equal(fetchUrls.length, 0);
    assert.equal(slots.length, 1);
    assert.equal(slots[0].items.length, 1);
    assert.equal(slots[0].items[0].productId, "prod-in-500");
    assert.equal(slots[0].items[0].flashPrice, 150000);
    assert.deepEqual(extraProducts, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("buildShopFlashSlots retries within TTL when a sku_ids batch fails", async () => {
  const origFetch = globalThis.fetch;
  const shopId = "shop-home-flash-err";
  const nowMs = Date.parse("2026-11-26T06:00:00Z");
  let skuCalls = 0;
  let shouldFail = true;
  const sales = [
    {
      id: "fs-home-err",
      name: "Flash lỗi",
      starts_at: "2026-11-26T05:00:00Z",
      ends_at: "2026-11-26T08:00:00Z",
      status: "ACTIVE",
      items: [
        {
          id: "fsi-err",
          shop_id: shopId,
          sku_id: "sku-err-500",
          flash_price_vnd: 450000,
          original_price_vnd: 590000,
          total_slots: 10,
          remaining_slots: 5,
          per_user_limit: 1,
          status: "APPROVED",
        },
      ],
    },
  ];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({
        categories: [{ id: "cat-home-flash", name: "Gia dụng", slug: "gia-dung" }],
      });
    }
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
      skuCalls += 1;
      if (shouldFail) {
        return jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500);
      }
      return jsonRes({
        items: [
          {
            id: "prod-err-500",
            shop_id: shopId,
            category_id: "cat-home-flash",
            name: "Sản phẩm hồi phục",
            slug: "san-pham-hoi-phuc",
            images: ["/media/ok.webp"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-err-500",
                sku_code: "ERR-500",
                price_vnd: 590000,
                available_stock: 5,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  try {
    const mergeCtx = { content: [], shopIdByBackend: new Map([[shopId, shopId]]) };
    const first = await buildShopFlashSlots({ sales, products: [], shopId, mergeCtx, nowMs });
    assert.equal(skuCalls, 1);
    assert.deepEqual(first.slots, []);
    assert.deepEqual(first.extraProducts, []);

    // Still within 15s TTL: must retry because first attempt was incomplete
    shouldFail = false;
    const second = await buildShopFlashSlots({
      sales,
      products: [],
      shopId,
      mergeCtx,
      nowMs: nowMs + 1_000,
    });
    assert.equal(skuCalls, 2);
    assert.equal(second.slots.length, 1);
    assert.equal(second.slots[0].items[0].productId, "prod-err-500");
    assert.deepEqual(
      second.extraProducts.map((p) => p.id),
      ["prod-err-500"]
    );

    // Now cached after complete lookup
    await buildShopFlashSlots({
      sales,
      products: [],
      shopId,
      mergeCtx,
      nowMs: nowMs + 2_000,
    });
    assert.equal(skuCalls, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("buildShopFlashSlots isolates cached flash products across different shops", async () => {
  const origFetch = globalThis.fetch;
  const shopA = "shop-flash-iso-a";
  const shopB = "shop-flash-iso-b";
  const nowMs = Date.parse("2026-11-26T06:00:00Z");
  let skuCalls = 0;
  const makeSales = (shopId) => [
    {
      id: `fs-${shopId}`,
      name: "Flash 12h",
      starts_at: "2026-11-26T05:00:00Z",
      ends_at: "2026-11-26T08:00:00Z",
      status: "ACTIVE",
      items: [
        {
          id: `fsi-${shopId}`,
          shop_id: shopId,
          sku_id: "sku-iso-500",
          flash_price_vnd: 250000,
          original_price_vnd: 350000,
          total_slots: 10,
          remaining_slots: 6,
          per_user_limit: 2,
          status: "APPROVED",
        },
      ],
    },
  ];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({
        categories: [{ id: "cat-home-flash", name: "Gia dụng", slug: "gia-dung" }],
      });
    }
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
      skuCalls += 1;
      const reqShop = url.searchParams.get("shop_id");
      return jsonRes({
        items: [
          {
            id: `prod-${reqShop}`,
            shop_id: reqShop,
            category_id: "cat-home-flash",
            name: `SP ${reqShop}`,
            slug: `sp-${reqShop}`,
            images: ["/media/iso.webp"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-iso-500",
                sku_code: `ISO-${reqShop}`,
                price_vnd: 350000,
                available_stock: 8,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  try {
    const { slots: slotsA } = await buildShopFlashSlots({
      sales: makeSales(shopA),
      products: [],
      shopId: shopA,
      mergeCtx: { content: [], shopIdByBackend: new Map([[shopA, shopA]]) },
      nowMs,
    });
    assert.equal(skuCalls, 1);
    assert.equal(slotsA[0].items[0].productId, `prod-${shopA}`);

    // Different shop with identical sku_id key must NOT reuse shopA's cached result
    const { slots: slotsB } = await buildShopFlashSlots({
      sales: makeSales(shopB),
      products: [],
      shopId: shopB,
      mergeCtx: { content: [], shopIdByBackend: new Map([[shopB, shopB]]) },
      nowMs,
    });
    assert.equal(skuCalls, 2);
    assert.equal(slotsB[0].items[0].productId, `prod-${shopB}`);

    // shopA's cache entry remains intact and isolated
    const { slots: slotsA2 } = await buildShopFlashSlots({
      sales: makeSales(shopA),
      products: [],
      shopId: shopA,
      mergeCtx: { content: [], shopIdByBackend: new Map([[shopA, shopA]]) },
      nowMs: nowMs + 1_000,
    });
    assert.equal(skuCalls, 2);
    assert.equal(slotsA2[0].items[0].productId, `prod-${shopA}`);
  } finally {
    globalThis.fetch = origFetch;
  }
});
