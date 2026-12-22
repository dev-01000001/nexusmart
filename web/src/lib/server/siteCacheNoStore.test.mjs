// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/siteCacheNoStore.test.mjs
// Verifies L-14 / L-14b / v-33: site/config/page by-host loaders bypass Next Data Cache (`cache: "no-store"`),
// deduplicate within a single render via React `cache()`, bypass short-TTL catalog/voucher/discount fetch cache,
// and share a bounded (<= 5s TTL) `publishedSiteHostCache` singleton across middleware and route bundles.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

const cacheCalls = {
  tags: [],
  paths: [],
};
globalThis.__NM_L14_NEXT_CACHE__ = cacheCalls;

const VIRTUAL_MODULES = {
  "virtual:react": `
    const wrapped = new WeakSet();
    export function __resetReactRequestCache() {
      globalThis.__nmL14ReactCache = new WeakMap();
    }
    export function __isReactCached(fn) {
      return wrapped.has(fn);
    }
    export function cache(fn) {
      const memoized = (...args) => {
        if (!globalThis.__nmL14ReactCache) {
          globalThis.__nmL14ReactCache = new WeakMap();
        }
        let entries = globalThis.__nmL14ReactCache.get(fn);
        if (!entries) {
          entries = [];
          globalThis.__nmL14ReactCache.set(fn, entries);
        }
        for (const entry of entries) {
          if (
            entry.args.length === args.length &&
            entry.args.every((v, i) => Object.is(v, args[i]))
          ) {
            return entry.result;
          }
        }
        const result = fn(...args);
        entries.push({ args, result });
        return result;
      };
      wrapped.add(memoized);
      return memoized;
    }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() { return globalThis.__nmL14TestHeaders ?? new Headers(); }
    export async function cookies() { return { get() { return undefined; } }; }
  `,
  "virtual:next-cache": `
    export function revalidateTag(tag) {
      globalThis.__NM_L14_NEXT_CACHE__.tags.push(tag);
    }
    export function revalidatePath(path, type) {
      globalThis.__NM_L14_NEXT_CACHE__.paths.push({ path, type });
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
    if (specifier === "react") return { shortCircuit: true, url: "virtual:react" };
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier === "next/cache") return { shortCircuit: true, url: "virtual:next-cache" };
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+(?:\?.*)?$/i.test(specifier) &&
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

const reactMock = await import("react");
const { gw } = await import("./gateway.ts");
const {
  fetchPublishedSiteByHost,
  fetchPublishedSiteByShop,
  loadShopSiteRenderData,
} = await import("./sites.ts");
const {
  loadPublicSitePageByHostServer,
  loadPublicSitePagesByHostServer,
} = await import("./sitePages.ts");
const { revalidateDomainCaches } = await import("./domains.ts");
const siteLookupMod = await import("./siteLookup.ts");
const {
  fetchPublishedSiteTemplateByHost,
  loadSiteContext,
  loadSiteTemplateBundle,
} = await import("../../features/site/siteContext.server.ts");

const HOST = "da-nang.nexusmart.localhost";
const SHOP_ID = "shop-da-nang-1";
const SITE_ID = "site-da-nang-1";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeSitePayload(heroTitle, versionNumber = 1) {
  return {
    site: {
      id: SITE_ID,
      shop_id: SHOP_ID,
      shop_name: "Sợi Tự Nhiên Đà Nẵng",
      subdomain: "da-nang",
      primary_host: HOST,
      status: "PUBLISHED",
      published_version_id: `ver-${versionNumber}`,
      published_version_number: versionNumber,
      config: {
        schema_version: 2,
        template_id: "atelier",
        theme: { brand_name: heroTitle },
      },
    },
    shop: {
      id: SHOP_ID,
      name: "Sợi Tự Nhiên Đà Nẵng",
      description: "",
      status: "ACTIVE",
    },
  };
}

function assertNoNextFetchCache(call, label) {
  assert.equal(call.init?.cache, "no-store", `${label}: expected fetch cache: "no-store"`);
  assert.equal(
    call.init?.next,
    undefined,
    `${label}: must NOT pass next.revalidate/next.tags to fetch, got ${JSON.stringify(call.init?.next)}`
  );
}

test("L-14: fetchPublishedSiteByHost uses cache: no-store, omits revalidate/site-host tags, and deduplicates per render via React cache()", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  let version = 1;
  reactMock.__resetReactRequestCache();
  globalThis.__nmL14TestHeaders = new Headers({ host: HOST });

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    calls.push({ url, init });
    return jsonRes(makeSitePayload(`Hero v${version}`, version));
  };

  try {
    assert.equal(
      reactMock.__isReactCached(fetchPublishedSiteByHost),
      true,
      "fetchPublishedSiteByHost must be wrapped in React cache()"
    );

    const first = await fetchPublishedSiteByHost(HOST);
    const second = await fetchPublishedSiteByHost(HOST);
    assert.equal(first?.site.published_version_number, 1);
    assert.equal(second?.site.published_version_number, 1);
    assert.equal(calls.length, 1, "React cache() must dedupe duplicate calls in one request");
    assert.equal(calls[0].url.pathname, "/api/v1/sites/by-host");
    assert.equal(calls[0].url.searchParams.get("host"), HOST);
    assertNoNextFetchCache(calls[0], "fetchPublishedSiteByHost");

    // Next request sees v2 immediately without waiting on Next fetch cache.
    version = 2;
    reactMock.__resetReactRequestCache();
    const afterPublish = await fetchPublishedSiteByHost(HOST);
    assert.equal(afterPublish?.site.published_version_number, 2);
    assert.equal(calls.length, 2);
    assertNoNextFetchCache(calls[1], "fetchPublishedSiteByHost (post-publish)");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__nmL14TestHeaders;
  }
});

test("L-14: fetchPublishedSiteTemplateByHost uses cache: no-store without site-host tags and deduplicates a full / render to 1 by-host call", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  let version = 1;
  reactMock.__resetReactRequestCache();
  globalThis.__nmL14TestHeaders = new Headers({ host: HOST });

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    calls.push({ url, init });
    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes(makeSitePayload(`Template v${version}`, version));
    }
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: [] });
    if (url.pathname === "/api/v1/products") return jsonRes({ items: [], total: 0 });
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  try {
    assert.equal(
      reactMock.__isReactCached(fetchPublishedSiteTemplateByHost),
      true,
      "fetchPublishedSiteTemplateByHost must be wrapped in React cache()"
    );

    // Simulate a single `/` request: layout generateMetadata + layout + page generateMetadata + page bundle.
    const ctx1 = await loadSiteContext(HOST);
    const ctx2 = await loadSiteContext(HOST);
    const ctx3 = await loadSiteContext(HOST);
    const bundle = await loadSiteTemplateBundle(HOST);
    assert.equal(ctx1?.brandName, "Template v1");
    assert.equal(ctx2?.brandName, "Template v1");
    assert.equal(ctx3?.brandName, "Template v1");
    assert.equal(bundle?.payload.site.published_version_number, 1);

    const byHostCalls = calls.filter((c) => c.url.pathname === "/api/v1/sites/by-host");
    assert.equal(
      byHostCalls.length,
      1,
      `Expected exactly 1 /api/v1/sites/by-host call for a full / render, got ${byHostCalls.length}`
    );
    assertNoNextFetchCache(byHostCalls[0], "fetchPublishedSiteTemplateByHost");

    // Next request after publish sees v2 immediately.
    version = 2;
    reactMock.__resetReactRequestCache();
    const afterPublish = await fetchPublishedSiteTemplateByHost(HOST);
    assert.equal(afterPublish?.templateConfig.theme.brand_name, "Template v2");
    const byHostCalls2 = calls.filter((c) => c.url.pathname === "/api/v1/sites/by-host");
    assert.equal(byHostCalls2.length, 2);
    assertNoNextFetchCache(byHostCalls2[1], "fetchPublishedSiteTemplateByHost (post-publish)");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__nmL14TestHeaders;
  }
});

test("L-14: loadPublicSitePagesByHostServer and loadPublicSitePageByHostServer use cache: no-store, omit site-host tags, and use React cache()", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  let deleted = false;
  reactMock.__resetReactRequestCache();
  globalThis.__nmL14TestHeaders = new Headers({ host: HOST });

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    calls.push({ url, init });
    if (url.pathname === "/api/v1/sites/by-host/pages") {
      return jsonRes({
        pages: deleted
          ? []
          : [{ id: "pg-1", slug: "huong-dan-bao-quan", title: "Hướng dẫn bảo quản", status: "PUBLISHED" }],
      });
    }
    if (url.pathname === "/api/v1/sites/by-host/pages/huong-dan-bao-quan") {
      if (deleted) {
        return jsonRes({ error: { code: "NOT_FOUND", message: "not found" } }, 404);
      }
      return jsonRes({
        page: {
          id: "pg-1",
          site_id: SITE_ID,
          shop_id: SHOP_ID,
          slug: "huong-dan-bao-quan",
          title: "Hướng dẫn bảo quản",
          status: "PUBLISHED",
          blocks: [],
        },
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  try {
    assert.equal(
      reactMock.__isReactCached(loadPublicSitePagesByHostServer),
      true,
      "loadPublicSitePagesByHostServer must be wrapped in React cache()"
    );
    assert.equal(
      reactMock.__isReactCached(loadPublicSitePageByHostServer),
      true,
      "loadPublicSitePageByHostServer must be wrapped in React cache()"
    );

    const list1 = await loadPublicSitePagesByHostServer(HOST);
    const list2 = await loadPublicSitePagesByHostServer(HOST);
    assert.equal(list1.length, 1);
    assert.equal(list2.length, 1);

    const page1 = await loadPublicSitePageByHostServer(HOST, "huong-dan-bao-quan");
    const page2 = await loadPublicSitePageByHostServer(HOST, "huong-dan-bao-quan");
    assert.equal(page1?.slug, "huong-dan-bao-quan");
    assert.equal(page2?.slug, "huong-dan-bao-quan");

    const listCalls = calls.filter((c) => c.url.pathname === "/api/v1/sites/by-host/pages");
    const detailCalls = calls.filter(
      (c) => c.url.pathname === "/api/v1/sites/by-host/pages/huong-dan-bao-quan"
    );
    assert.equal(listCalls.length, 1, "loadPublicSitePagesByHostServer must dedupe via React cache()");
    assert.equal(detailCalls.length, 1, "loadPublicSitePageByHostServer must dedupe via React cache()");
    assertNoNextFetchCache(listCalls[0], "loadPublicSitePagesByHostServer");
    assertNoNextFetchCache(detailCalls[0], "loadPublicSitePageByHostServer");

    // After page deletion, next request sees 404 -> null and empty list immediately.
    deleted = true;
    reactMock.__resetReactRequestCache();
    assert.equal(await loadPublicSitePageByHostServer(HOST, "huong-dan-bao-quan"), null);
    assert.deepEqual(await loadPublicSitePagesByHostServer(HOST), []);
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__nmL14TestHeaders;
  }
});

test("L-14: fetchPublishedSiteByShop uses cache: no-store and omits Next fetch cache tags/revalidate", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.__nmL14TestHeaders = new Headers({ host: HOST });

  globalThis.fetch = async (rawUrl, init) => {
    calls.push({ url: new URL(String(rawUrl)), init });
    return jsonRes(makeSitePayload("By Shop", 1));
  };

  try {
    const site = await fetchPublishedSiteByShop(SHOP_ID);
    assert.equal(site?.site.shop_id, SHOP_ID);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url.pathname, `/api/v1/sites/by-shop/${SHOP_ID}`);
    assertNoNextFetchCache(calls[0], "fetchPublishedSiteByShop");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__nmL14TestHeaders;
  }
});

test("L-14b: loadShopSiteRenderData bypasses Next fetch cache (cache: no-store) for products, vouchers, discounts, categories, and flash sales", async (t) => {
  // Past the 5 s in which earlier tests' anonymous reads are shared (see sharedReadCache.ts).
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 10_000 });
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.__nmL14TestHeaders = new Headers({ host: HOST });

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    calls.push({ url, init });
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: [] });
    if (url.pathname === "/api/v1/products") return jsonRes({ items: [], total: 0 });
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    return jsonRes({}, 200);
  };

  try {
    await loadShopSiteRenderData(
      { id: SHOP_ID, name: "Sợi Tự Nhiên Đà Nẵng", description: "", status: "ACTIVE" },
      { siteId: SITE_ID, siteHost: HOST }
    );

    for (const expectedPath of [
      "/api/v1/categories",
      "/api/v1/products",
      "/api/v1/vouchers",
      "/api/v1/flash-sales",
      "/api/v1/shop-discounts/active",
    ]) {
      const call = calls.find((c) => c.url.pathname === expectedPath);
      assert.ok(call, `Expected call to ${expectedPath}`);
      assertNoNextFetchCache(call, `L-14b loadShopSiteRenderData ${expectedPath}`);
    }
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__nmL14TestHeaders;
  }
});

test("L-14: gw() honors explicit cache: no-store even when revalidate/tags are supplied", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.__nmL14TestHeaders = new Headers({ host: HOST });

  globalThis.fetch = async (rawUrl, init) => {
    calls.push({ url: new URL(String(rawUrl)), init });
    return jsonRes({ ok: true });
  };

  try {
    await gw("/api/v1/sites/by-host", {
      auth: "none",
      query: { host: HOST },
      cache: "no-store",
      revalidate: 30,
      tags: [`site-host:${HOST}`],
    });
    assert.equal(calls.length, 1);
    assertNoNextFetchCache(calls[0], "gw explicit cache: no-store");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__nmL14TestHeaders;
  }
});

test("L-14 & v-33: publishedSiteHostCache shares one globalThis singleton across module bundles and clamps TTL <= 5000ms", async () => {
  const middlewareBundle = await import("./siteLookup.ts?bundle=middleware");
  const routeBundle = await import("./siteLookup.ts?bundle=route");

  assert.equal(
    middlewareBundle.publishedSiteHostCache,
    routeBundle.publishedSiteHostCache,
    "Middleware and route-handler bundles in the same Node process must share one publishedSiteHostCache instance"
  );

  middlewareBundle.publishedSiteHostCache.clear();
  middlewareBundle.publishedSiteHostCache.setFound(HOST, {
    siteId: SITE_ID,
    shopId: SHOP_ID,
    primaryHost: HOST,
  });
  assert.equal(middlewareBundle.publishedSiteHostCache.get(HOST)?.status, "found");

  // Eviction triggered from the route-handler bundle (e.g. publish/rollback/suspend) must immediately
  // clear the entry seen by the middleware bundle.
  routeBundle.publishedSiteHostCache.delete(HOST);
  assert.equal(
    middlewareBundle.publishedSiteHostCache.get(HOST),
    null,
    "delete() from route bundle must immediately evict entry seen by middleware bundle"
  );

  // TTL clamping: even if env misconfigures > 5000ms, cache expires within <= 5000ms.
  assert.equal(
    typeof siteLookupMod.createPublishedSiteHostCache,
    "function",
    "siteLookup.ts must export createPublishedSiteHostCache"
  );
  assert.equal(siteLookupMod.MAX_SITE_HOST_CACHE_TTL_MS, 5000);
  let fakeNow = 10_000;
  const clamped = siteLookupMod.createPublishedSiteHostCache({
    positiveTtlMs: 60_000,
    negativeTtlMs: 60_000,
    now: () => fakeNow,
  });
  clamped.setFound(HOST, { siteId: SITE_ID, shopId: SHOP_ID, primaryHost: HOST });
  fakeNow = 14_999;
  assert.equal(clamped.get(HOST)?.status, "found");
  fakeNow = 15_000;
  assert.equal(clamped.get(HOST), null, "positive TTL must be clamped to <= 5000ms");

  clamped.setNotFound("missing.nexusmart.localhost");
  fakeNow = 19_999;
  assert.equal(clamped.get("missing.nexusmart.localhost")?.status, "not_found");
  fakeNow = 20_000;
  assert.equal(
    clamped.get("missing.nexusmart.localhost"),
    null,
    "negative TTL must be clamped to <= 5000ms"
  );

  middlewareBundle.publishedSiteHostCache.clear();
});

test("L-14 & v-33: revalidateDomainCaches normalizes hosts and clears publishedSiteHostCache when only shopId is passed", () => {
  cacheCalls.tags.length = 0;
  cacheCalls.paths.length = 0;
  siteLookupMod.publishedSiteHostCache.clear();

  // 1. Host with uppercase, trailing dot, and port is normalized before evicting cache & revalidating.
  siteLookupMod.publishedSiteHostCache.setFound(HOST, {
    siteId: SITE_ID,
    shopId: SHOP_ID,
    primaryHost: HOST,
  });
  revalidateDomainCaches({
    shopId: SHOP_ID,
    hosts: [`  Da-Nang.NexusMart.Localhost.:3300  `],
  });
  assert.equal(
    siteLookupMod.publishedSiteHostCache.get(HOST),
    null,
    "revalidateDomainCaches must normalize port/trailing dot when deleting from publishedSiteHostCache"
  );
  assert.ok(cacheCalls.tags.includes(`site-host:${HOST}`));
  assert.ok(cacheCalls.paths.some((p) => p.path === `/s/${HOST}` && p.type === "layout"));

  // 2. Calling revalidateDomainCaches({ shopId }) without hosts (e.g. fallback or domain delete)
  // must clear publishedSiteHostCache so suspended/changed hosts are not served stale.
  siteLookupMod.publishedSiteHostCache.setFound(HOST, {
    siteId: SITE_ID,
    shopId: SHOP_ID,
    primaryHost: HOST,
  });
  revalidateDomainCaches({ shopId: SHOP_ID });
  assert.equal(
    siteLookupMod.publishedSiteHostCache.get(HOST),
    null,
    "revalidateDomainCaches({ shopId }) without hosts must clear publishedSiteHostCache"
  );
});
