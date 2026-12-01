// Unit tests for GET /api/shops/me BFF route (qa-buyer-02).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/shops/me/route.test.mjs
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
  cookieJar,
  fetchImpl: async () => new Response("{}", { status: 200 }),
};
globalThis.__NM_SHOPS_ME_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return new Headers();
    }
    export async function cookies() {
      const jar = globalThis.__NM_SHOPS_ME_ROUTE_TEST__.cookieJar;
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
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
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

const { GET } = await import("./route.ts");

test("GET /api/shops/me returns 200 { shop: null } instead of 404 when buyer has no shop", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "test-access-token");

  globalThis.fetch = async (url) => {
    const pathname = new URL(String(url)).pathname;
    assert.equal(pathname, "/api/v1/shops/me");
    return new Response(
      JSON.stringify({ error: { code: "NOT_FOUND", message: "shop not found" } }),
      { status: 404, headers: { "content-type": "application/json" } }
    );
  };

  try {
    const res = await GET(new Request("http://localhost/api/shops/me"));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { shop: null });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("GET /api/shops/me returns 200 { shop } when onboarding buyer has a pending shop", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "test-access-token");

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ shop: { id: "shop-pending-1", status: "PENDING_APPROVAL" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  try {
    const res = await GET(new Request("http://localhost/api/shops/me"));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { shop: { id: "shop-pending-1", status: "PENDING_APPROVAL" } });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("GET /api/shops/me returns 401 when session cookie is absent", async () => {
  cookieJar.clear();
  const res = await GET(new Request("http://localhost/api/shops/me"));
  assert.equal(res.status, 401);
});
