// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/previewData.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(__dirname, "../../..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const tsPath = resolve(WEB_SRC, `${rel}.ts`);
      if (existsSync(tsPath)) return nextResolve(pathToFileURL(tsPath).href, context);
      const indexTsPath = resolve(WEB_SRC, rel, "index.ts");
      if (existsSync(indexTsPath)) return nextResolve(pathToFileURL(indexTsPath).href, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const tsPath = resolve(parentDir, `${specifier}.ts`);
      if (existsSync(tsPath)) return nextResolve(pathToFileURL(tsPath).href, context);
      const indexTsPath = resolve(parentDir, specifier, "index.ts");
      if (existsSync(indexTsPath)) return nextResolve(pathToFileURL(indexTsPath).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { buildPreviewStorefrontDataset } = await import("./previewData.ts");

function makeSellerProduct(overrides = {}) {
  return {
    id: "prod-1",
    shop_id: "shop-1",
    category_id: "cat-1",
    name: "Áo thun cotton",
    description: "Áo thun cơ bản",
    images: ["/products/ao-thun-cotton-trang.png"],
    status: "APPROVED",
    rejection_reason: "",
    min_price_vnd: 150000,
    max_price_vnd: 250000,
    skus: [
      {
        id: "sku-1",
        product_id: "prod-1",
        shop_id: "shop-1",
        sku_code: "AT-S",
        name: "Size S",
        attributes: { size: "S" },
        price_vnd: 150000,
        stock: 10,
        reserved_stock: 0,
        available_stock: 10,
        version: 1,
        weight_grams: 200,
        image_url: "",
        is_active: true,
      },
      {
        id: "sku-2",
        product_id: "prod-1",
        shop_id: "shop-1",
        sku_code: "AT-XL",
        name: "Size XL",
        attributes: { size: "XL" },
        price_vnd: 250000,
        stock: 5,
        reserved_stock: 0,
        available_stock: 5,
        version: 1,
        weight_grams: 240,
        image_url: "",
        is_active: true,
      },
    ],
    ...overrides,
  };
}

test("buildPreviewStorefrontDataset maps multi-variant price range to maxPrice instead of originalPrice", () => {
  const dataset = buildPreviewStorefrontDataset({
    shopId: "shop-1",
    shopName: "Cửa hàng thử nghiệm",
    sellerProducts: [
      makeSellerProduct({ id: "prod-range", min_price_vnd: 150000, max_price_vnd: 250000 }),
      makeSellerProduct({
        id: "prod-single",
        min_price_vnd: 199000,
        max_price_vnd: 199000,
        skus: [
          {
            ...makeSellerProduct().skus[0],
            id: "sku-single",
            price_vnd: 199000,
          },
        ],
      }),
      makeSellerProduct({
        id: "prod-sku-fallback",
        min_price_vnd: 0,
        max_price_vnd: 0,
      }),
    ],
    sellerCategories: [
      { id: "cat-1", name: "Áo thun", slug: "ao-thun", parent_id: "", sort_order: 1 },
    ],
  });

  const rangeProd = dataset.products.find((p) => p.id === "prod-range");
  assert.ok(rangeProd);
  assert.equal(rangeProd.price, 150000);
  assert.equal(rangeProd.maxPrice, 250000);
  assert.equal(rangeProd.originalPrice, undefined);

  const singleProd = dataset.products.find((p) => p.id === "prod-single");
  assert.ok(singleProd);
  assert.equal(singleProd.price, 199000);
  assert.equal(singleProd.maxPrice, undefined);
  assert.equal(singleProd.originalPrice, undefined);

  const fallbackProd = dataset.products.find((p) => p.id === "prod-sku-fallback");
  assert.ok(fallbackProd);
  assert.equal(fallbackProd.price, 150000);
  assert.equal(fallbackProd.maxPrice, 250000);
  assert.equal(fallbackProd.originalPrice, undefined);
});

test("SitePreviewContent passes categories into SitePdpView so parent category sections match child-category products", () => {
  const src = readFileSync(resolve(__dirname, "SitePreviewContent.tsx"), "utf8");
  const start = src.indexOf("<SitePdpView");
  const end = src.indexOf("/>", start);
  assert.ok(start > 0 && end > start, "locate <SitePdpView /> in SitePreviewContent.tsx");
  const block = src.slice(start, end);
  assert.ok(
    block.includes("categories={categories}"),
    "SitePdpView in SitePreviewContent.tsx must pass categories={categories}"
  );
});
