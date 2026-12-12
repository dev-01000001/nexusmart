// Unit tests for L4 loadFlashSales() pagination, merge, and ENDED error logging in sellerServer.ts.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/loadFlashSales.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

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

const VIRTUAL_MODULES = {
  "virtual:react": `export const cache = (fn) => fn; export default { cache };`,
  "virtual:next-headers": `
    export async function headers() { return new Headers({ host: "nexusmart.localhost:3300" }); }
    export async function cookies() {
      return {
        get(name) {
          if (name === "nm_at") return { value: "seller-token" };
          return undefined;
        },
        set() {},
      };
    }
  `,
  "virtual:next-navigation": `
    export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
    export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
  `,
};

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

const { loadFlashSales } = await import("./sellerServer.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeWindows(prefix, count, status, offset = 0) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `${prefix}-${offset + idx + 1}`,
    name: `${prefix} #${offset + idx + 1}`,
    status,
    items: [],
  }));
}

test("L4: loadFlashSales paginates all ACTIVE and UPCOMING pages (capped at 10) and only page 1 of ENDED", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (rawUrl) => {
      const url = new URL(String(rawUrl));
      const status = url.searchParams.get("status");
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("page_size") ?? "50");
      calls.push({ pathname: url.pathname, status, page, pageSize });

      if (status === "ACTIVE") {
        // 1 page with 2 items
        return jsonRes({
          items: makeWindows("active", 2, "ACTIVE"),
          total: 2,
          page,
          page_size: pageSize,
        });
      }
      if (status === "UPCOMING") {
        // 2 pages: page 1 has 50 items, page 2 has 12 items (total 62)
        const count = page === 1 ? 50 : page === 2 ? 12 : 0;
        return jsonRes({
          items: makeWindows("upcoming", count, "UPCOMING", (page - 1) * 50),
          total: 62,
          page,
          page_size: pageSize,
        });
      }
      if (status === "ENDED") {
        // 500 total ended windows, but loader MUST only fetch page 1
        return jsonRes({
          items: makeWindows("ended", 50, "ENDED", (page - 1) * 50),
          total: 500,
          page,
          page_size: pageSize,
        });
      }
      return jsonRes({ items: [] });
    };

    const res = await loadFlashSales();
    assert.equal(res.error, null);
    assert.ok(res.data);
    assert.equal(res.data.length, 2 + 62 + 50);

    assert.deepEqual(
      calls.filter((c) => c.status === "ACTIVE").map((c) => c.page),
      [1]
    );
    assert.deepEqual(
      calls.filter((c) => c.status === "UPCOMING").map((c) => c.page),
      [1, 2]
    );
    assert.deepEqual(
      calls.filter((c) => c.status === "ENDED").map((c) => c.page),
      [1],
      "ENDED must only read page 1"
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("L4: loadFlashSales enforces 10-page safety cap, survives ENDED failure, and logs ENDED error via logServer", async () => {
  const origFetch = globalThis.fetch;
  const origLog = console.log;
  const calls = [];
  const loggedLines = [];
  try {
    console.log = (...args) => {
      loggedLines.push(args.map((a) => String(a)).join(" "));
    };
    globalThis.fetch = async (rawUrl) => {
      const url = new URL(String(rawUrl));
      const status = url.searchParams.get("status");
      const page = Number(url.searchParams.get("page") ?? "1");
      calls.push({ status, page });

      if (status === "ACTIVE") {
        return jsonRes({
          items: makeWindows("active", 50, "ACTIVE", (page - 1) * 50),
          total: 9999,
          page,
          page_size: 50,
        });
      }
      if (status === "UPCOMING") {
        return jsonRes({ items: [], total: 0, page, page_size: 50 });
      }
      if (status === "ENDED") {
        return jsonRes({ error: { code: "UNAVAILABLE", message: "boom" } }, 503);
      }
      return jsonRes({ items: [] });
    };

    const res = await loadFlashSales();
    assert.equal(res.error, null);
    assert.equal(res.data?.length, 500, "ACTIVE must stop after 10 pages (500 items)");
    assert.equal(
      calls.filter((c) => c.status === "ACTIVE").length,
      10,
      "must not exceed 10 pages safety cap"
    );

    const parsedLogs = loggedLines
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const endedWarn = parsedLogs.find(
      (entry) => entry.msg === "seller_flash_sales_ended_load_failed"
    );
    assert.ok(endedWarn, "ENDED failure must be logged via logServer");
    assert.equal(endedWarn.level, "warn");
    assert.equal(endedWarn.kind, "unavailable");
  } finally {
    globalThis.fetch = origFetch;
    console.log = origLog;
  }
});
