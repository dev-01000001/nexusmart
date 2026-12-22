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
    export async function headers() { return new Headers(); }
    export async function cookies() { return { get() { return undefined; } }; }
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

const { POLICIES_NAV_ITEM, SITE_NAV_ITEMS, withoutFlashSaleLinks, withPoliciesLink } =
  await import("./siteNav.ts");
const { loadShopHasFlashSale } = await import("./siteFlashNav.server.ts");

const SHOP_ID = "shop-da-nang-w1";
const OTHER_SHOP_ID = "shop-bach-dang-w1";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("W1 withoutFlashSaleLinks strips internal /flash-sale variants while preserving other and external links", () => {
  const input = [
    { id: "a", href: "/flash-sale" },
    { id: "b", href: "/flash-sale/" },
    { id: "c", href: "/flash-sale?x=1" },
    { id: "d", href: "/flash-sale#a" },
    { id: "e", href: "/flash-sale-x" },
    { id: "f", href: "/products" },
    { id: "g", href: "https://x.vn/flash-sale", external: true },
  ];

  const filtered = withoutFlashSaleLinks(input);
  assert.deepEqual(
    filtered.map((item) => item.id),
    ["e", "f", "g"]
  );

  // Default SITE_NAV_ITEMS loses only Flash Sale
  const filteredDefaults = withoutFlashSaleLinks(SITE_NAV_ITEMS);
  assert.deepEqual(
    filteredDefaults.map((item) => item.href),
    ["/products", "/vouchers", "/about"]
  );
});

test("H2 withPoliciesLink appends Policies item when custom list has no internal /policies link", () => {
  const custom = [
    { id: "c1", label: "Sản phẩm", href: "/products" },
    { id: "c2", label: "Chính sách mở rộng", href: "/policies-extra" },
    { id: "c3", label: "Liên kết ngoài", href: "https://example.com/policies", external: true },
  ];

  const result = withPoliciesLink(custom);
  assert.equal(result.length, 4);
  assert.deepEqual(result.slice(0, 3), custom);
  assert.deepEqual(result[3], POLICIES_NAV_ITEM);
  assert.equal(result[3].href, "/policies");
  assert.equal(result[3].label, "Chính sách");
});

test("H2 withPoliciesLink returns original list when internal /policies link already exists", () => {
  const variants = [
    "/policies",
    "/policies/",
    "/policies?x=1",
    "/policies#shipping",
    "/policies/?x=1#a",
  ];

  for (const href of variants) {
    const custom = [
      { id: "c1", label: "Sản phẩm", href: "/products" },
      { id: "c2", label: "Chính sách cửa hàng", href },
    ];
    const result = withPoliciesLink(custom);
    assert.equal(result, custom, `should preserve list unchanged for ${href}`);
    assert.equal(result.length, 2);
  }
});

test("H2 withPoliciesLink returns a single Policies item for an empty list", () => {
  const result = withPoliciesLink([]);
  assert.deepEqual(result, [POLICIES_NAV_ITEM]);
});

test("W1 loadShopHasFlashSale returns false when there are no flash sales", async (t) => {
  let requestedIncludeUpcoming = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/flash-sales") {
      requestedIncludeUpcoming = url.searchParams.get("include_upcoming");
      return jsonRes({ flash_sales: [] });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const hasFlash = await loadShopHasFlashSale(SHOP_ID);
  assert.equal(requestedIncludeUpcoming, "true");
  assert.equal(hasFlash, false);
});

test("W1 loadShopHasFlashSale returns false when only another shop has flash sales, and true when this shop does", async (t) => {
  const now = Date.now();
  const flashSales = [
    {
      id: "fs-other",
      name: "Khung shop khác",
      starts_at: new Date(now + 3_600_000).toISOString(),
      ends_at: new Date(now + 7_200_000).toISOString(),
      status: "UPCOMING",
      items: [
        {
          id: "fsi-other",
          shop_id: OTHER_SHOP_ID,
          sku_id: "sku-other-1",
          original_price_vnd: 200000,
          flash_price_vnd: 150000,
          quota: 10,
          remaining_slots: 10,
          per_user_limit: 2,
          status: "APPROVED",
        },
      ],
    },
  ];

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes({ flash_sales: flashSales });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  assert.equal(await loadShopHasFlashSale(SHOP_ID), false);
  assert.equal(await loadShopHasFlashSale(OTHER_SHOP_ID), true);
});

test("W1 loadShopHasFlashSale fails open (returns true) when gateway errors", async (t) => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonRes({ error: { code: "INTERNAL" } }, 500);
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const hasFlash = await loadShopHasFlashSale(SHOP_ID);
  assert.equal(hasFlash, true);
});
