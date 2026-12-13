import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const { loadShopCatalogPage, loadShopSiteRenderData } = await import("./sites.ts");

const SHOP_ID = "shop-s18-1";
const OTHER_SHOP_ID = "shop-other-99";
const CAT_ID = "cat-s18-1";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeGatewayFixture() {
  const now = Date.now();
  return {
    categories: [{ id: CAT_ID, name: "Áo sơ mi", slug: "ao-so-mi" }],
    products: [
      {
        id: "prod-single-disc",
        shop_id: SHOP_ID,
        category_id: CAT_ID,
        name: "Áo sơ mi linen trắng",
        slug: "ao-so-mi-linen-trang",
        status: "APPROVED",
        images: ["/products/p1.png"],
        skus: [
          {
            id: "sku-single-1",
            sku_code: "SKU-S1",
            name: "M",
            price_vnd: 200000,
            stock: 15,
            available_stock: 15,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-multi-disc",
        shop_id: SHOP_ID,
        category_id: CAT_ID,
        name: "Quần tây công sở",
        slug: "quan-tay-cong-so",
        status: "APPROVED",
        images: ["/products/p2.png"],
        skus: [
          {
            id: "sku-multi-1",
            sku_code: "SKU-M1",
            name: "S",
            price_vnd: 200000,
            stock: 10,
            available_stock: 10,
            is_active: true,
          },
          {
            id: "sku-multi-2",
            sku_code: "SKU-M2",
            name: "L",
            price_vnd: 260000,
            stock: 8,
            available_stock: 8,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-flash-overlap",
        shop_id: SHOP_ID,
        category_id: CAT_ID,
        name: "Áo khoác gió Flash Sale",
        slug: "ao-khoac-gio-flash",
        status: "APPROVED",
        images: ["/products/p3.png"],
        skus: [
          {
            id: "sku-flash-1",
            sku_code: "SKU-F1",
            name: "M",
            price_vnd: 300000,
            stock: 10,
            available_stock: 10,
            is_active: true,
          },
        ],
      },
    ],
    flashSales: [
      {
        id: "fs-live-s18",
        name: "Flash Sale S18",
        starts_at: new Date(now - 60_000).toISOString(),
        ends_at: new Date(now + 3_600_000).toISOString(),
        items: [
          {
            id: "fsi-1",
            shop_id: SHOP_ID,
            sku_id: "sku-flash-1",
            original_price_vnd: 300000,
            flash_price_vnd: 180000,
            quota: 20,
            remaining_slots: 12,
            per_user_limit: 2,
            status: "APPROVED",
          },
        ],
      },
    ],
    discounts: [
      {
        program_id: "prog-1",
        program_name: "Ưu đãi cuối tuần",
        item_id: "item-1",
        shop_id: SHOP_ID,
        product_id: "prod-single-disc",
        sku_id: "sku-single-1",
        original_price_vnd: 200000,
        discounted_price_vnd: 150000,
        discount_percent: 25,
        per_user_limit: 0,
      },
      {
        program_id: "prog-1",
        program_name: "Ưu đãi cuối tuần",
        item_id: "item-2",
        shop_id: SHOP_ID,
        product_id: "prod-multi-disc",
        sku_id: "sku-multi-1",
        original_price_vnd: 200000,
        discounted_price_vnd: 160000,
        discount_percent: 20,
        per_user_limit: 0,
      },
      // Overlapping Flash Sale SKU must NOT overwrite Flash Sale
      {
        program_id: "prog-1",
        program_name: "Ưu đãi cuối tuần",
        item_id: "item-3",
        shop_id: SHOP_ID,
        product_id: "prod-flash-overlap",
        sku_id: "sku-flash-1",
        original_price_vnd: 300000,
        discounted_price_vnd: 250000,
        discount_percent: 17,
        per_user_limit: 0,
      },
      // Foreign shop discount must be ignored
      {
        program_id: "prog-foreign",
        program_name: "Shop khác",
        item_id: "item-foreign",
        shop_id: OTHER_SHOP_ID,
        product_id: "prod-single-disc",
        sku_id: "sku-single-1",
        original_price_vnd: 200000,
        discounted_price_vnd: 99000,
        discount_percent: 50,
        per_user_limit: 0,
      },
    ],
  };
}

test("S18 loadShopSiteRenderData and loadShopCatalogPage fetch /api/v1/shop-discounts/active once per page and overlay discounts when not overlapping Flash Sale", async (t) => {
  const fixture = makeGatewayFixture();
  let discountFetchCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: fixture.categories });
    if (url.pathname === "/api/v1/products") {
      return jsonRes({ items: fixture.products, total: fixture.products.length });
    }
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: fixture.flashSales });
    if (url.pathname === "/api/v1/shop-discounts/active") {
      discountFetchCount += 1;
      assert.equal(url.searchParams.get("shop_id"), SHOP_ID);
      return jsonRes({ discounts: fixture.discounts });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const shopDto = { id: SHOP_ID, name: "Xưởng S18", slug: "xuong-s18", status: "ACTIVE" };

  // 1. loadShopSiteRenderData (homepage / bundle)
  discountFetchCount = 0;
  const renderData = await loadShopSiteRenderData(shopDto, { uncached: true });
  assert.equal(
    discountFetchCount,
    1,
    "loadShopSiteRenderData must call /api/v1/shop-discounts/active once"
  );

  const singleHome = renderData.products.find((p) => p.slug === "ao-so-mi-linen-trang");
  assert.equal(singleHome?.price, 150000);
  assert.equal(singleHome?.originalPrice, 200000);
  assert.equal(singleHome?.maxPrice, 150000);

  const multiHome = renderData.products.find((p) => p.slug === "quan-tay-cong-so");
  assert.equal(multiHome?.price, 160000);
  assert.equal(multiHome?.originalPrice, 200000);
  assert.equal(multiHome?.shopDiscountPreview?.isRange, true);
  assert.equal(multiHome?.shopDiscountPreview?.discountedPrice, 160000);
  assert.equal(multiHome?.shopDiscountPreview?.originalPrice, 200000);

  const flashHome = renderData.products.find((p) => p.slug === "ao-khoac-gio-flash");
  assert.equal(flashHome?.isFlashSale, true);
  assert.equal(
    flashHome?.price,
    300000,
    "Flash Sale product must not be overwritten by shop discount"
  );
  assert.equal(flashHome?.shopDiscountPreview, undefined);

  // 2. loadShopCatalogPage (/products listing)
  discountFetchCount = 0;
  const catalogPage = await loadShopCatalogPage(shopDto, {
    sort: "newest",
    page: 1,
    pageSize: 12,
  });
  assert.equal(
    discountFetchCount,
    1,
    "loadShopCatalogPage must call /api/v1/shop-discounts/active once"
  );

  const singleCat = catalogPage.items.find((p) => p.slug === "ao-so-mi-linen-trang");
  assert.equal(singleCat?.price, 150000);
  assert.equal(singleCat?.originalPrice, 200000);

  const multiCat = catalogPage.items.find((p) => p.slug === "quan-tay-cong-so");
  assert.equal(multiCat?.price, 160000);
  assert.equal(multiCat?.originalPrice, 200000);
  assert.equal(multiCat?.shopDiscountPreview?.isRange, true);

  const flashCat = catalogPage.items.find((p) => p.slug === "ao-khoac-gio-flash");
  assert.equal(flashCat?.isFlashSale, true);
  assert.equal(
    flashCat?.price,
    300000,
    "Catalog Flash Sale product must not be overwritten by shop discount"
  );
  assert.equal(flashCat?.shopDiscountPreview, undefined);
});

test("loadShopSiteRenderData returns productTotal from gateway total or null when missing/error", async (t) => {
  const fixture = makeGatewayFixture();
  const origFetch = globalThis.fetch;
  let mode = "with-total";
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: fixture.categories });
    if (url.pathname === "/api/v1/products") {
      if (mode === "with-total") {
        return jsonRes({ items: fixture.products, total: 19878 });
      }
      if (mode === "no-total") {
        return jsonRes({ items: fixture.products });
      }
      return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
    }
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const shopDto = { id: SHOP_ID, name: "Xưởng S18", slug: "xuong-s18", status: "ACTIVE" };

  mode = "with-total";
  const withTotal = await loadShopSiteRenderData(shopDto, { uncached: true });
  assert.equal(withTotal.productTotal, 19878);

  mode = "no-total";
  const noTotal = await loadShopSiteRenderData(shopDto, { uncached: true });
  assert.equal(noTotal.productTotal, null);

  mode = "error";
  const onError = await loadShopSiteRenderData(shopDto, { uncached: true });
  assert.equal(onError.productTotal, null);
});
