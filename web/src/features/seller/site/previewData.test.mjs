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

function makeVoucher(code, title) {
  return {
    id: `voucher-${code}`,
    code,
    title,
    description: title,
    scope: "shop",
    shopId: "shop-1",
    type: "fixed",
    value: 30000,
    minOrder: 200000,
    maxDiscount: 30000,
    expiresAt: "2027-01-01T00:00:00Z",
    remaining: 100,
    total: 100,
  };
}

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
        attributes: { size: "S", color_name: "Trắng" },
        price_vnd: 150000,
        stock: 10,
        reserved_stock: 0,
        available_stock: 10,
        version: 1,
        weight_grams: 200,
        image_url: "",
        is_active: true,
      },
    ],
    ...overrides,
  };
}

test("B4: 0 vouchers returns empty voucher list without sample SHOP30K/SHOP10 fallbacks", () => {
  const dataset = buildPreviewStorefrontDataset({
    shopId: "shop-1",
    shopName: "Cửa hàng thử nghiệm",
    products: [],
    categories: [],
    vouchers: [],
    sellerProducts: [],
    sellerCategories: [],
  });

  assert.deepEqual(dataset.vouchers, []);
});

test("B4: passing 2 real vouchers returns exactly those 2 vouchers", () => {
  const v1 = makeVoucher("GOM50K", "Giảm 50.000₫ đơn từ 300.000₫");
  const v2 = makeVoucher("GOM15", "Giảm 15% đơn từ 500.000₫");
  const dataset = buildPreviewStorefrontDataset({
    shopId: "shop-1",
    shopName: "Gốm Bát Tràng",
    products: [],
    categories: [],
    vouchers: [v1, v2],
    sellerProducts: [],
    sellerCategories: [],
  });

  assert.equal(dataset.vouchers.length, 2);
  assert.deepEqual(
    dataset.vouchers.map((v) => v.code),
    ["GOM50K", "GOM15"]
  );
});

test("B4: 0 products returns empty product list without sample fallback products", () => {
  const dataset = buildPreviewStorefrontDataset({
    shopId: "shop-1",
    shopName: "Cửa hàng mới mở",
    products: [],
    categories: [],
    vouchers: [],
    sellerProducts: [],
    sellerCategories: [],
  });

  assert.deepEqual(dataset.products, []);
  assert.deepEqual(dataset.categories, []);
});

test("B4: preserves skuAttributesById mapping from seller products for PDP & cart preview", () => {
  const dataset = buildPreviewStorefrontDataset({
    shopId: "shop-1",
    shopName: "Cửa hàng thử nghiệm",
    products: [],
    categories: [],
    vouchers: [],
    sellerProducts: [makeSellerProduct()],
    sellerCategories: [],
  });

  assert.deepEqual(dataset.skuAttributesById["sku-1"], { size: "S", color_name: "Trắng" });
  assert.deepEqual(dataset.skuAttributesById["AT-S"], { size: "S", color_name: "Trắng" });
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

test("R3: SitePreviewContent hides cart voucher row when no real voucher exists and has no SHOP30K/SHOP10 fallback", () => {
  const src = readFileSync(resolve(__dirname, "SitePreviewContent.tsx"), "utf8");
  assert.equal(
    src.includes("SHOP30K"),
    false,
    "SitePreviewContent must not contain sample SHOP30K"
  );
  assert.equal(src.includes("SHOP10"), false, "SitePreviewContent must not contain sample SHOP10");
  assert.ok(
    src.includes("cartCfg.show_vouchers && vouchers[0]?.code"),
    "Cart voucher row must only render when a real voucher code exists"
  );
});
