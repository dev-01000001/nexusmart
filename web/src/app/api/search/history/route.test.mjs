// Route tests for GET & DELETE /api/search/history (Item 26 / UC-B12).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/search/history/route.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../../..");

const cookieJar = new Map();
const mockState = {
  headers: new Headers(),
  cookieJar,
};
globalThis.__NM_SEARCH_HISTORY_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_SEARCH_HISTORY_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_SEARCH_HISTORY_ROUTE_TEST__.cookieJar;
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
      if (resolved) return { shortCircuit: true, url: resolved };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://")
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
      if (!existsSync(base)) {
        const resolved = resolveTsFile(base);
        if (resolved) return { shortCircuit: true, url: resolved };
      }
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

const { DELETE, GET } = await import(pathToFileURL(resolve(__dirname, "route.ts")).href);

const SITE_HOST = "shop-gom.nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";

function makeFakeAccessToken() {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function makeReq(method, path = "/api/search/history", { withSession = true } = {}) {
  mockState.cookieJar.clear();
  if (withSession) {
    mockState.cookieJar.set("nm_at", makeFakeAccessToken());
  }
  const reqHeaders = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
  });
  mockState.headers = reqHeaders;
  const req = new Request(`http://${SITE_HOST}${path}`, {
    method,
    headers: reqHeaders,
  });
  Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
  return req;
}

function installFetchMock(onHistoryCall) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/sites/by-host")) {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom", shop_id: SHOP_ID, status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/search/history")) {
      return onHistoryCall(new URL(url), init);
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };
  return () => {
    globalThis.fetch = origFetch;
  };
}

test("GET /api/search/history returns empty list for guests without hitting gateway, and forwards JWT for buyers", async () => {
  const calls = [];
  const restore = installFetchMock((url, init) => {
    calls.push({ url: url.toString(), method: init?.method, auth: init?.headers?.Authorization });
    return new Response(
      JSON.stringify({
        items: [
          { id: "h-1", query: "  bình gốm  ", created_at: "2026-12-01T10:00:00Z" },
          { id: "h-2", query: "   ", created_at: "2026-12-01T09:00:00Z" },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  });

  try {
    const guestRes = await GET(makeReq("GET", "/api/search/history", { withSession: false }));
    assert.equal(guestRes.status, 200);
    assert.deepEqual(await guestRes.json(), { items: [] });
    assert.equal(calls.length, 0);

    const buyerRes = await GET(
      makeReq("GET", "/api/search/history?limit=6", { withSession: true })
    );
    assert.equal(buyerRes.status, 200);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes("limit=6"));
    assert.ok(String(calls[0].auth).startsWith("Bearer "));
    assert.deepEqual(await buyerRes.json(), {
      items: [{ id: "h-1", query: "bình gốm", created_at: "2026-12-01T10:00:00Z" }],
    });
  } finally {
    restore();
  }
});

test("DELETE /api/search/history enforces session and forwards clear-all to gateway", async () => {
  const calls = [];
  const restore = installFetchMock((url, init) => {
    calls.push({ method: init?.method, url: url.pathname });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  try {
    const unauth = await DELETE(makeReq("DELETE", "/api/search/history", { withSession: false }));
    assert.equal(unauth.status, 401);
    assert.equal(calls.length, 0);

    const okRes = await DELETE(makeReq("DELETE", "/api/search/history", { withSession: true }));
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true });
    assert.deepEqual(calls, [{ method: "DELETE", url: "/api/v1/search/history" }]);
  } finally {
    restore();
  }
});
