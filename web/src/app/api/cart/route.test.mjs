// Run: node --test src/app/api/cart/route.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../..");

const cookieJar = new Map();
const mockState = {
  headers: new Headers(),
  cookieJar,
};
globalThis.__NM_CART_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_CART_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_CART_ROUTE_TEST__.cookieJar;
      return {
        get(name) {
          const val = jar.get(name);
          return val !== undefined ? { value: val } : undefined;
        },
        set(name, value, opts = {}) {
          if (opts?.maxAge === 0 || value === "") {
            jar.delete(name);
          } else {
            jar.set(name, String(value));
          }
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

const { GET } = await import("./route.ts");
const { ACCESS_COOKIE, REFRESH_COOKIE } = await import("../../../lib/server/config.ts");
const { resolveSiteFromRequest } = await import("../../../lib/server/sites.ts");

const SITE_A_HOST = "shop-a.nexusmart.localhost";
const ROOT_HOST = "nexusmart.localhost";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCartPayload() {
  return {
    cart: {
      user_id: "buyer-1",
      shop_groups: [
        {
          shop_id: "shop-a",
          shop_name: "Shop A",
          subtotal_vnd: 150000,
          total_weight_grams: 250,
          items: [
            {
              sku_id: "sku-a-1",
              shop_id: "shop-a",
              price_vnd: 150000,
              quantity: 1,
              weight_grams: 250,
            },
          ],
        },
        {
          shop_id: "shop-b",
          shop_name: "Shop B",
          subtotal_vnd: 500000,
          total_weight_grams: 300,
          items: [
            {
              sku_id: "sku-b-1",
              shop_id: "shop-b",
              price_vnd: 500000,
              quantity: 1,
              weight_grams: 300,
            },
          ],
        },
      ],
      total_items: 2,
      total_vnd: 650000,
    },
  };
}

function makeGetCartReq(host = SITE_A_HOST) {
  return new Request(`http://${host}/api/cart`, {
    method: "GET",
    headers: { host },
  });
}

function readAuthHeader(init) {
  if (!init?.headers) return "";
  if (init.headers instanceof Headers) return init.headers.get("authorization") ?? "";
  return init.headers.Authorization ?? init.headers.authorization ?? "";
}

async function warmSiteHostCache() {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes({
        site: {
          id: "site-a",
          shop_id: "shop-a",
          status: "PUBLISHED",
          primary_host: SITE_A_HOST,
        },
        shop: { status: "ACTIVE" },
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: `unmocked ${url.pathname}` } }, 404);
  };
  try {
    const site = await resolveSiteFromRequest(makeGetCartReq(SITE_A_HOST));
    assert.equal(site?.shopId, "shop-a");
  } finally {
    globalThis.fetch = origFetch;
  }
}

test("GET /api/cart with access cookie makes exactly 1 gateway call (/api/v1/cart) and 0 /api/v1/users/me calls", async () => {
  await warmSiteHostCache();
  cookieJar.clear();
  cookieJar.set(ACCESS_COOKIE, "valid-access-token");

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = readAuthHeader(init);
    calls.push({ method, pathname: url.pathname, auth });

    if (url.pathname === "/api/v1/cart" && method === "GET") {
      assert.equal(auth, "Bearer valid-access-token");
      return jsonRes(makeCartPayload());
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: `unexpected ${url.pathname}` } }, 404);
  };

  try {
    const res = await GET(makeGetCartReq(), {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.cart.shop_groups.length, 1);
    assert.equal(data.cart.shop_groups[0].shop_id, "shop-a");

    assert.equal(calls.length, 1, `expected exactly 1 gateway call, got ${JSON.stringify(calls)}`);
    assert.equal(calls[0].pathname, "/api/v1/cart");
    assert.equal(
      calls.filter((c) => c.pathname === "/api/v1/users/me").length,
      0,
      "must not call /api/v1/users/me"
    );
  } finally {
    globalThis.fetch = origFetch;
    cookieJar.clear();
  }
});

test("GET /api/cart without auth cookies returns 401 with 0 gateway calls", async () => {
  await warmSiteHostCache();
  cookieJar.clear();

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    calls.push({ method: (init?.method ?? "GET").toUpperCase(), pathname: url.pathname });
    return jsonRes({ error: { code: "UNEXPECTED", message: `unexpected ${url.pathname}` } }, 500);
  };

  try {
    const res = await GET(makeGetCartReq(), {});
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, "UNAUTHENTICATED");
    assert.equal(calls.length, 0, `expected 0 gateway calls, got ${JSON.stringify(calls)}`);
  } finally {
    globalThis.fetch = origFetch;
    cookieJar.clear();
  }
});

test("GET /api/cart returns 401 and clears cookies when gateway returns 401 and refresh fails", async () => {
  await warmSiteHostCache();
  cookieJar.clear();
  cookieJar.set(ACCESS_COOKIE, "expired-access-token");
  cookieJar.set(REFRESH_COOKIE, "broken-refresh-token-case-1");

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = readAuthHeader(init);
    calls.push({ method, pathname: url.pathname, auth });

    if (url.pathname === "/api/v1/cart" && method === "GET") {
      return jsonRes(
        { error: { code: "UNAUTHENTICATED", message: "invalid or expired access token" } },
        401
      );
    }
    if (url.pathname === "/api/v1/auth/refresh" && method === "POST") {
      return jsonRes({ error: { code: "UNAUTHENTICATED", message: "invalid refresh token" } }, 401);
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: `unexpected ${url.pathname}` } }, 404);
  };

  try {
    const res = await GET(makeGetCartReq(), {});
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, "UNAUTHENTICATED");
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.pathname}`),
      ["GET /api/v1/cart", "POST /api/v1/auth/refresh"]
    );
    assert.equal(calls.filter((c) => c.pathname === "/api/v1/users/me").length, 0);
    assert.equal(cookieJar.get(ACCESS_COOKIE), undefined);
    assert.equal(cookieJar.get(REFRESH_COOKIE), undefined);
  } finally {
    globalThis.fetch = origFetch;
    cookieJar.clear();
  }
});

test("GET /api/cart with missing access cookie and valid refresh cookie sends no token -> 401 -> rotates -> retries successfully", async () => {
  await warmSiteHostCache();
  cookieJar.clear();
  cookieJar.set(REFRESH_COOKIE, "valid-refresh-only-token-case-1");

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = readAuthHeader(init);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, pathname: url.pathname, auth, body });

    if (url.pathname === "/api/v1/cart" && method === "GET") {
      if (auth === "Bearer rotated-access-token") {
        return jsonRes(makeCartPayload());
      }
      return jsonRes(
        { error: { code: "UNAUTHENTICATED", message: "missing authorization header" } },
        401
      );
    }
    if (url.pathname === "/api/v1/auth/refresh" && method === "POST") {
      assert.equal(body?.refresh_token, "valid-refresh-only-token-case-1");
      return jsonRes({
        access_token: "rotated-access-token",
        refresh_token: "rotated-refresh-token",
        expires_in_seconds: 900,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: `unexpected ${url.pathname}` } }, 404);
  };

  try {
    const res = await GET(makeGetCartReq(), {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.cart.shop_groups.length, 1);
    assert.equal(data.cart.shop_groups[0].shop_id, "shop-a");

    assert.deepEqual(
      calls.map((c) => ({ path: `${c.method} ${c.pathname}`, auth: c.auth })),
      [
        { path: "GET /api/v1/cart", auth: "" },
        { path: "POST /api/v1/auth/refresh", auth: "" },
        { path: "GET /api/v1/cart", auth: "Bearer rotated-access-token" },
      ]
    );
    assert.equal(cookieJar.get(ACCESS_COOKIE), "rotated-access-token");
    assert.equal(cookieJar.get(REFRESH_COOKIE), "rotated-refresh-token");
  } finally {
    globalThis.fetch = origFetch;
    cookieJar.clear();
  }
});

test("GET /api/cart with missing access cookie and dead refresh cookie sends no token -> 401 -> failed refresh -> clears cookies -> 401", async () => {
  await warmSiteHostCache();
  cookieJar.clear();
  cookieJar.set(REFRESH_COOKIE, "dead-refresh-only-token-case-2");

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = readAuthHeader(init);
    calls.push({ method, pathname: url.pathname, auth });

    if (url.pathname === "/api/v1/cart" && method === "GET") {
      return jsonRes(
        { error: { code: "UNAUTHENTICATED", message: "missing authorization header" } },
        401
      );
    }
    if (url.pathname === "/api/v1/auth/refresh" && method === "POST") {
      return jsonRes({ error: { code: "UNAUTHENTICATED", message: "refresh token expired" } }, 401);
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: `unexpected ${url.pathname}` } }, 404);
  };

  try {
    const res = await GET(makeGetCartReq(), {});
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, "UNAUTHENTICATED");
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.pathname}`),
      ["GET /api/v1/cart", "POST /api/v1/auth/refresh"]
    );
    assert.equal(cookieJar.get(ACCESS_COOKIE), undefined);
    assert.equal(cookieJar.get(REFRESH_COOKIE), undefined);
  } finally {
    globalThis.fetch = origFetch;
    cookieJar.clear();
  }
});

test("GET /api/cart on root host without cookies still returns 404 (host isolation unchanged)", async () => {
  cookieJar.clear();
  const res = await GET(makeGetCartReq(ROOT_HOST), {});
  assert.equal(res.status, 404);
});
