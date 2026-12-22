// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/gwFetchCache.test.mjs
// Verifies L-14b: gw() only opts into Next.js fetch cache for long-lived reference data
// (`revalidate === false` or `revalidate >= 3600`); shorter TTLs fall back to `cache: "no-store"`
// and are shared between visitors in this process for at most 5 seconds.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

const headerCounters = { headers: 0, cookies: 0 };
globalThis.__NM_L14B_HEADER_COUNTERS__ = headerCounters;

const VIRTUAL_MODULES = {
  "virtual:next-headers": `
    export async function headers() {
      globalThis.__NM_L14B_HEADER_COUNTERS__.headers += 1;
      return new Headers();
    }
    export async function cookies() {
      globalThis.__NM_L14B_HEADER_COUNTERS__.cookies += 1;
      return { get() { return undefined; } };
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

const { gw } = await import("./gateway.ts");
const { createSharedReadCache } = await import("./sharedReadCache.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function resetCounters() {
  headerCounters.headers = 0;
  headerCounters.cookies = 0;
}

function withMockFetch(fn) {
  return async () => {
    const origFetch = globalThis.fetch;
    const calls = [];
    resetCounters();
    globalThis.fetch = async (rawUrl, init) => {
      calls.push({ url: new URL(String(rawUrl)), init });
      return jsonRes({ ok: true });
    };
    try {
      await fn(calls);
    } finally {
      globalThis.fetch = origFetch;
    }
  };
}

test(
  "L-14b: gw() with revalidate: 30 forces cache: no-store and omits next.revalidate/tags",
  withMockFetch(async (calls) => {
    await gw("/api/v1/products", {
      auth: "none",
      query: { shop_id: "shop-1" },
      revalidate: 30,
      tags: ["site:1", "site-host:demo.nexusmart.localhost"],
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].init?.cache, "no-store");
    assert.equal(
      calls[0].init?.next,
      undefined,
      `expected no next fetch cache config for revalidate: 30, got ${JSON.stringify(calls[0].init?.next)}`
    );
    assert.equal(headerCounters.cookies, 0, "auth: none must not read session cookies");
  })
);

test(
  "L-14b: gw() with revalidate below 3600 (0, 3599, -1, NaN) forces cache: no-store",
  withMockFetch(async (calls) => {
    for (const revalidate of [0, 3599, -1, Number.NaN]) {
      await gw("/api/v1/vouchers", { auth: "none", revalidate });
    }

    assert.equal(calls.length, 4);
    for (const [idx, call] of calls.entries()) {
      assert.equal(call.init?.cache, "no-store", `call ${idx}: expected cache: "no-store"`);
      assert.equal(call.init?.next, undefined, `call ${idx}: expected next to be omitted`);
    }
  })
);

test(
  "L-14b: gw() with revalidate >= 3600 keeps Next fetch cache and skips headers/cookies",
  withMockFetch(async (calls) => {
    await gw("/api/v1/shipping/provinces", {
      auth: "none",
      revalidate: 3600,
    });
    await gw("/api/v1/shipping/provinces/79/wards", {
      auth: "none",
      revalidate: 86400,
      tags: ["shipping-wards"],
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0].init?.cache, undefined);
    assert.deepEqual(calls[0].init?.next, { revalidate: 3600, tags: undefined });

    assert.equal(calls[1].init?.cache, undefined);
    assert.deepEqual(calls[1].init?.next, { revalidate: 86400, tags: ["shipping-wards"] });

    assert.equal(headerCounters.headers, 0, "cacheable calls must not read request headers");
    assert.equal(headerCounters.cookies, 0, "cacheable calls must not read session cookies");
  })
);

test(
  "L-14b: gw() with revalidate: false keeps Next fetch cache forever until revalidateTag",
  withMockFetch(async (calls) => {
    await gw("/api/v1/shipping/provinces", {
      auth: "none",
      revalidate: false,
      tags: ["provinces-ref"],
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].init?.cache, undefined);
    assert.deepEqual(calls[0].init?.next, { revalidate: false, tags: ["provinces-ref"] });
    assert.equal(headerCounters.headers, 0);
    assert.equal(headerCounters.cookies, 0);
  })
);

test(
  "L-14b: gw() with explicit cache: no-store overrides revalidate >= 3600 and revalidate: false",
  withMockFetch(async (calls) => {
    await gw("/api/v1/shipping/provinces", {
      auth: "none",
      revalidate: 3600,
      cache: "no-store",
    });
    await gw("/api/v1/shipping/provinces", {
      auth: "none",
      revalidate: false,
      cache: "no-store",
    });

    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.init?.cache, "no-store");
      assert.equal(call.init?.next, undefined);
    }
  })
);

test(
  "L-14b: gw() without revalidate defaults to cache: no-store",
  withMockFetch(async (calls) => {
    await gw("/api/v1/products/p-1", { auth: "none" });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].init?.cache, "no-store");
    assert.equal(calls[0].init?.next, undefined);
  })
);

test(
  "gw() shares short-revalidate anonymous reads, and only those",
  withMockFetch(async (calls) => {
    const read = (path, opts) => gw(path, { auth: "none", revalidate: 30, ...opts });

    const [a, b] = await Promise.all([read("/api/v1/shared"), read("/api/v1/shared")]);
    a.ok = "changed by one page";
    assert.deepEqual(b, { ok: true });
    assert.deepEqual(await read("/api/v1/shared"), { ok: true });
    assert.equal(calls.length, 1, "same URL must reach the gateway once");

    await read("/api/v1/shared", { query: { shop_id: "other" } });
    assert.equal(calls.length, 2, "another query is another entry");

    for (const opts of [
      { auth: "user" },
      { cache: "no-store" },
      { revalidate: undefined },
      { headers: { "X-Test": "1" } },
      { method: "POST", body: {} },
    ]) {
      calls.length = 0;
      await read("/api/v1/shared", opts);
      await read("/api/v1/shared", opts);
      assert.equal(calls.length, 2, `must not be shared: ${JSON.stringify(opts)}`);
    }
  })
);

test("shared read cache expires after 5 s at most and survives a clock set back", async () => {
  let t = 1_000_000;
  let loads = 0;
  const cache = createSharedReadCache(() => t);
  const read = () => cache.read("k", 30_000, async () => ++loads);

  assert.equal(await read(), 1);
  t += 4_999;
  assert.equal(await read(), 1);
  t += 1;
  assert.equal(await read(), 2);
  t -= 3_600_000;
  assert.equal(await read(), 3);
});

test("shared read cache never stores a failure and shares all but a rate limit", async () => {
  for (const [kind, joinerGetsOwnAnswer] of [
    ["rate_limited", true],
    ["unavailable", false],
  ]) {
    const cache = createSharedReadCache();
    let reject;
    const first = cache.read("k", 5_000, () => new Promise((_, r) => (reject = r)));
    const second = cache.read("k", 5_000, async () => "own answer");
    reject(Object.assign(new Error(kind), { kind }));

    await assert.rejects(first, { kind });
    if (joinerGetsOwnAnswer) assert.equal(await second, "own answer");
    else await assert.rejects(second, { kind });
    assert.equal(await cache.read("k", 5_000, async () => "next answer"), "next answer");
  }
});
