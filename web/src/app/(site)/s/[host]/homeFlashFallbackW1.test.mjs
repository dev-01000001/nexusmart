import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

// These tests change the gateway's answers between calls, so reads must not be shared.
globalThis.__NM_SHARED_READ_CACHE__ = { read: (_key, _ttlMs, load) => load() };

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../../..");

const VIRTUAL_MODULES = {
  "virtual:react": `
    import React from "react";
    export function cache(fn) { return fn; }
    export * from "react";
    export default { ...React, cache };
  `,
  "virtual:next-headers": `
    export async function headers() { return new Headers(); }
    export async function cookies() { return { get() { return undefined; } }; }
  `,
  "virtual:next-navigation": `
    export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
    export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
  `,
  "virtual:site-renderer": `
    export function SiteRenderer(props) { return props; }
  `,
  "virtual:collections": `
    export async function loadPublicCollectionProductsBySlug() { return {}; }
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
    if (context.parentURL?.startsWith("virtual:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier === "react") {
      return { shortCircuit: true, url: "virtual:react" };
    }
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier === "next/navigation") {
      return { shortCircuit: true, url: "virtual:next-navigation" };
    }
    if (specifier === "@/features/site/SiteRenderer") {
      return { shortCircuit: true, url: "virtual:site-renderer" };
    }
    if (specifier === "@/lib/server/collections") {
      return { shortCircuit: true, url: "virtual:collections" };
    }
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return { shortCircuit: true, url: resolved };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return { shortCircuit: true, url: resolved };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const src = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(src, {
        compilerOptions: {
          jsx: ts.JsxEmit.React,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ESNext,
        },
        fileName: fileURLToPath(url),
      });
      return { shortCircuit: true, format: "module", source: out.outputText };
    }
    return nextLoad(url, context);
  },
});

const { default: SubdomainSiteHomePage } = await import("./page.tsx");
const { loadSiteTemplateBundle } = await import("../../../../features/site/siteContext.server.ts");
const { selectHomeLiveFlashSale } = await import("../../../../features/site/homeDiscovery.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("R5-bff-05: homepage fallback passes bundle.flashProducts to SiteRenderer when loadShopLiveFlashSales fails without mixing them into bundle.products", async (t) => {
  const host = "shop-w1-fallback.nexusmart.localhost";
  const shopId = "shop-w1-fallback";
  const siteId = "site-w1-fallback";
  const nowMs = Date.now();
  const startIso = new Date(nowMs - 60_000).toISOString();
  const endIso = new Date(nowMs + 3_600_000).toISOString();
  let flashCallCount = 0;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes({
        site: {
          id: siteId,
          shop_id: shopId,
          status: "PUBLISHED",
          primary_host: host,
          subdomain: "shop-w1-fallback",
          config: {
            schema_version: 2,
            template_id: "classic",
            theme: { brand_name: "Kho Lớn W1", accent_color: "#0D7480", mode: "light" },
            layout: { archetype: "classic", container_width: "standard", card_style: "minimal" },
            sections: [],
          },
        },
        shop: { id: shopId, name: "Kho Lớn W1", description: "", status: "ACTIVE" },
      });
    }
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-1", name: "Áo", slug: "ao" }] });
    }
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname.endsWith("/rating-summary") || url.pathname.endsWith("/response-stats")) {
      return jsonRes({}, 404);
    }
    if (url.pathname === "/api/v1/flash-sales") {
      flashCallCount += 1;
      // Call 1 (loadSiteTemplateBundle -> loadShopSiteRenderData) succeeds.
      // Call 2 (loadShopLiveFlashSales in page.tsx) fails transiently -> triggers fallback branch.
      if (flashCallCount === 1) {
        return jsonRes({
          flash_sales: [
            {
              id: "fs-fallback-550",
              name: "Flash Ngoài 500",
              starts_at: startIso,
              ends_at: endIso,
              status: "ACTIVE",
              items: [
                {
                  id: "fsi-550",
                  shop_id: shopId,
                  sku_id: "sku-550",
                  original_price_vnd: 250000,
                  flash_price_vnd: 120000,
                  total_slots: 10,
                  remaining_slots: 6,
                  per_user_limit: 2,
                  status: "APPROVED",
                },
              ],
            },
          ],
        });
      }
      return jsonRes({ error: { code: "UNAVAILABLE", message: "transient error" } }, 503);
    }
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids") === "sku-550") {
      return jsonRes({
        items: [
          {
            id: "prod-550",
            shop_id: shopId,
            category_id: "cat-1",
            name: "Sản phẩm Flash 550",
            slug: "san-pham-flash-550",
            status: "APPROVED",
            images: ["/media/p550.png"],
            skus: [
              {
                id: "sku-550",
                sku_code: "SKU-550",
                name: "M",
                price_vnd: 250000,
                available_stock: 6,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    if (url.pathname === "/api/v1/products") {
      return jsonRes({
        items: [
          {
            id: "prod-1",
            shop_id: shopId,
            category_id: "cat-1",
            name: "Sản phẩm Top 1",
            slug: "san-pham-top-1",
            status: "APPROVED",
            images: ["/media/p1.png"],
            skus: [
              {
                id: "sku-1",
                sku_code: "SKU-1",
                name: "M",
                price_vnd: 200000,
                available_stock: 10,
                is_active: true,
              },
            ],
          },
        ],
        total: 600,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  // Verify SiteTemplateBundle itself carries flashProducts
  const bundle = await loadSiteTemplateBundle(host);
  assert.ok(bundle);
  assert.ok(Array.isArray(bundle.flashProducts), "SiteTemplateBundle must carry flashProducts");
  assert.deepEqual(
    bundle.flashProducts.map((p) => p.id),
    ["prod-550"]
  );
  assert.deepEqual(
    bundle.products.map((p) => p.id),
    ["prod-1"]
  );

  // Reset call counter so call 1 (bundle) succeeds and call 2 (liveFlash) fails with 503
  flashCallCount = 0;
  const rendered = await SubdomainSiteHomePage({
    params: Promise.resolve({ host }),
  });

  assert.ok(flashCallCount >= 2, "expected bundle flash fetch + failed liveFlash fetch");
  const { props } = rendered.props.children.find((element) => element.props.products);
  assert.deepEqual(
    props.products.map((p) => p.id),
    ["prod-1"],
    "general product grid must NOT contain off-top-500 flash products"
  );
  assert.deepEqual(
    props.flashProducts.map((p) => p.id),
    ["prod-550"],
    "fallback branch must pass bundle.flashProducts to SiteRenderer"
  );

  const homeFlash = selectHomeLiveFlashSale(
    props.liveFlashSlots,
    props.products,
    props.nowMs,
    4,
    props.flashProducts
  );
  assert.ok(homeFlash, "homepage Flash Sale block must stay visible on fallback");
  assert.equal(homeFlash.items[0].product.id, "prod-550");
  assert.equal(homeFlash.items[0].flashPrice, 120000);
});
