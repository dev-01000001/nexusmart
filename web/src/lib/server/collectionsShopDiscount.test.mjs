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

const { loadPublicCollectionPage, loadPublicCollectionProductsBySlug } =
  await import("./collections.ts");
const { cardPrimaryPriceVnd } = await import("../../features/site/cardPricing.ts");

const SHOP_ID = "ae7eecec-b19a-434b-9ed5-f1fef697fcfa";
const OTHER_SHOP_ID = "shop-other-w2";
const CAT_ID = "cat-w2-ao-thun";
const COLLECTION_SLUG = "ao-thun-co-ban";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeFixture() {
  return {
    categories: [{ id: CAT_ID, name: "Áo thun", slug: "ao-thun" }],
    collection: {
      id: "col-w2-1",
      shop_id: SHOP_ID,
      slug: COLLECTION_SLUG,
      title: "Áo thun cơ bản",
      type: "MANUAL",
      is_visible: true,
    },
    products: [
      {
        id: "prod-w2-cotton",
        shop_id: SHOP_ID,
        category_id: CAT_ID,
        name: "Áo thun Cotton Compact 220gsm Xám đá",
        slug: "ao-thun-cotton-compact-220gsm-xam-da",
        status: "APPROVED",
        images: ["/products/cotton.png"],
        min_price_vnd: 189000,
        max_price_vnd: 189000,
        skus: [
          {
            id: "sku-w2-m",
            product_id: "prod-w2-cotton",
            shop_id: SHOP_ID,
            sku_code: "CC220-XD-M",
            name: "Xám đá / M",
            price_vnd: 189000,
            stock: 20,
            available_stock: 20,
            is_active: true,
          },
          {
            id: "sku-w2-l",
            product_id: "prod-w2-cotton",
            shop_id: SHOP_ID,
            sku_code: "CC220-XD-L",
            name: "Xám đá / L",
            price_vnd: 189000,
            stock: 15,
            available_stock: 15,
            is_active: true,
          },
        ],
      },
    ],
    discounts: [
      {
        program_id: "prog-w2-1",
        program_name: "Giảm 12% tuần lễ cotton",
        item_id: "disc-item-1",
        shop_id: SHOP_ID,
        product_id: "prod-w2-cotton",
        sku_id: "sku-w2-m",
        original_price_vnd: 189000,
        discounted_price_vnd: 166320,
        discount_percent: 12,
        per_user_limit: 0,
      },
      // Foreign shop discount must be ignored
      {
        program_id: "prog-w2-foreign",
        program_name: "Shop khác",
        item_id: "disc-item-foreign",
        shop_id: OTHER_SHOP_ID,
        product_id: "prod-w2-cotton",
        sku_id: "sku-w2-m",
        original_price_vnd: 189000,
        discounted_price_vnd: 99000,
        discount_percent: 48,
        per_user_limit: 0,
      },
    ],
  };
}

test("W2 collection section and collection page apply active shop discounts to products", async (t) => {
  const fixture = makeFixture();
  let discountFetchCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: fixture.categories });
    if (url.pathname === `/api/v1/collections/slug/${COLLECTION_SLUG}`) {
      assert.equal(url.searchParams.get("shop_id"), SHOP_ID);
      return jsonRes({
        collection: fixture.collection,
        products: fixture.products,
        page: 1,
        page_size: 24,
        total: fixture.products.length,
      });
    }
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

  // 1. Homepage collection section loader
  discountFetchCount = 0;
  const bySlug = await loadPublicCollectionProductsBySlug(SHOP_ID, [COLLECTION_SLUG]);
  assert.equal(discountFetchCount, 1);
  const sectionProduct = bySlug[COLLECTION_SLUG]?.[0];
  assert.ok(sectionProduct, "Expected collection section product");
  assert.equal(cardPrimaryPriceVnd(sectionProduct), 166320);
  assert.equal(sectionProduct.originalPrice, 189000);
  assert.equal(sectionProduct.shopDiscountPreview?.discountedPrice, 166320);
  assert.equal(sectionProduct.shopDiscountPreview?.originalPrice, 189000);

  // 2. Standalone /collections/[slug] page loader
  discountFetchCount = 0;
  const pageResult = await loadPublicCollectionPage({
    shopId: SHOP_ID,
    slug: COLLECTION_SLUG,
  });
  assert.equal(discountFetchCount, 1);
  assert.equal(pageResult.status, "ok");
  const pageProduct = pageResult.data.products[0];
  assert.ok(pageProduct, "Expected collection page product");
  assert.equal(cardPrimaryPriceVnd(pageProduct), 166320);
  assert.equal(pageProduct.originalPrice, 189000);
  assert.equal(pageProduct.shopDiscountPreview?.discountedPrice, 166320);
});

test("W2 collection loaders keep regular price when shop-discounts gateway fails", async (t) => {
  const fixture = makeFixture();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: fixture.categories });
    if (url.pathname === `/api/v1/collections/slug/${COLLECTION_SLUG}`) {
      return jsonRes({
        collection: fixture.collection,
        products: fixture.products,
        page: 1,
        page_size: 24,
        total: fixture.products.length,
      });
    }
    if (url.pathname === "/api/v1/shop-discounts/active") {
      return jsonRes({ error: { code: "INTERNAL" } }, 500);
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const bySlug = await loadPublicCollectionProductsBySlug(SHOP_ID, [COLLECTION_SLUG]);
  const sectionProduct = bySlug[COLLECTION_SLUG]?.[0];
  assert.ok(sectionProduct, "Expected collection section product despite discount gateway error");
  assert.equal(cardPrimaryPriceVnd(sectionProduct), 189000);
  assert.equal(sectionProduct.shopDiscountPreview, undefined);

  const pageResult = await loadPublicCollectionPage({
    shopId: SHOP_ID,
    slug: COLLECTION_SLUG,
  });
  assert.equal(pageResult.status, "ok");
  const pageProduct = pageResult.data.products[0];
  assert.ok(pageProduct, "Expected collection page product despite discount gateway error");
  assert.equal(cardPrimaryPriceVnd(pageProduct), 189000);
  assert.equal(pageProduct.shopDiscountPreview, undefined);
});
