// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/SellerProductsHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyStockUpdateToProducts } from "./SellerProductsHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

function makeSku(overrides = {}) {
  return {
    id: "sku-1",
    product_id: "prod-1",
    shop_id: "shop-1",
    sku_code: "SKU-001",
    name: "Mặc định",
    attributes: {},
    price_vnd: 120000,
    stock: 10,
    reserved_stock: 0,
    available_stock: 10,
    version: 1,
    weight_grams: 200,
    image_url: "",
    is_active: true,
    ...overrides,
  };
}

function makeProduct(overrides = {}) {
  return {
    id: "prod-1",
    shop_id: "shop-1",
    category_id: "cat-1",
    name: "Áo thun cotton",
    description: "",
    images: [],
    status: "APPROVED",
    rejection_reason: "",
    min_price_vnd: 120000,
    max_price_vnd: 120000,
    skus: [makeSku()],
    ...overrides,
  };
}

test("applyStockUpdateToProducts updates status to OUT_OF_STOCK and tab counts when last SKU reaches 0", () => {
  const prod1 = makeProduct({
    id: "prod-1",
    status: "APPROVED",
    skus: [makeSku({ id: "sku-1", product_id: "prod-1", stock: 3, available_stock: 3 })],
  });
  const prod2 = makeProduct({
    id: "prod-2",
    status: "APPROVED",
    skus: [makeSku({ id: "sku-2", product_id: "prod-2", stock: 20, available_stock: 20 })],
  });

  const zeroSku = makeSku({
    id: "sku-1",
    product_id: "prod-1",
    stock: 0,
    available_stock: 0,
    version: 2,
  });
  const refreshedProd1 = {
    ...prod1,
    status: "OUT_OF_STOCK",
    skus: [zeroSku],
  };

  const { nextProducts, nextTabCounts } = applyStockUpdateToProducts({
    products: [prod1, prod2],
    updatedSku: zeroSku,
    refreshedProduct: refreshedProd1,
    totalProducts: 2,
    canDeriveTabCounts: true,
  });

  assert.equal(nextProducts[0].status, "OUT_OF_STOCK");
  assert.equal(nextProducts[0].skus[0].stock, 0);
  assert.equal(nextProducts[1].status, "APPROVED");
  assert.deepEqual(nextTabCounts, {
    all: 2,
    APPROVED: 1,
    PENDING: 0,
    REJECTED: 0,
    HIDDEN: 0,
    LOW_OOS: 1,
  });
});

test("applyStockUpdateToProducts restores status to APPROVED and updates tab counts when restocked", () => {
  const prod1 = makeProduct({
    id: "prod-1",
    status: "OUT_OF_STOCK",
    skus: [makeSku({ id: "sku-1", product_id: "prod-1", stock: 0, available_stock: 0 })],
  });
  const prod2 = makeProduct({
    id: "prod-2",
    status: "APPROVED",
    skus: [makeSku({ id: "sku-2", product_id: "prod-2", stock: 20, available_stock: 20 })],
  });

  const restockedSku = makeSku({
    id: "sku-1",
    product_id: "prod-1",
    stock: 15,
    available_stock: 15,
    version: 3,
  });
  const refreshedProd1 = {
    ...prod1,
    status: "APPROVED",
    skus: [restockedSku],
  };

  const { nextProducts, nextTabCounts } = applyStockUpdateToProducts({
    products: [prod1, prod2],
    updatedSku: restockedSku,
    refreshedProduct: refreshedProd1,
    totalProducts: 2,
    canDeriveTabCounts: true,
  });

  assert.equal(nextProducts[0].status, "APPROVED");
  assert.equal(nextProducts[0].skus[0].available_stock, 15);
  assert.deepEqual(nextTabCounts, {
    all: 2,
    APPROVED: 2,
    PENDING: 0,
    REJECTED: 0,
    HIDDEN: 0,
    LOW_OOS: 0,
  });
});

test("applyStockUpdateToProducts keeps status synced and returns null tabCounts when catalog is filtered or multi-page", () => {
  const prod1 = makeProduct({
    id: "prod-1",
    status: "APPROVED",
    skus: [makeSku({ id: "sku-1", product_id: "prod-1", stock: 2, available_stock: 2 })],
  });
  const zeroSku = makeSku({ id: "sku-1", product_id: "prod-1", stock: 0, available_stock: 0 });
  const refreshedProd1 = { ...prod1, status: "OUT_OF_STOCK", skus: [zeroSku] };

  const filtered = applyStockUpdateToProducts({
    products: [prod1],
    updatedSku: zeroSku,
    refreshedProduct: refreshedProd1,
    totalProducts: 1,
    canDeriveTabCounts: false,
  });
  assert.equal(filtered.nextProducts[0].status, "OUT_OF_STOCK");
  assert.equal(filtered.nextTabCounts, null);

  const multiPage = applyStockUpdateToProducts({
    products: [prod1],
    updatedSku: zeroSku,
    refreshedProduct: refreshedProd1,
    totalProducts: 25,
    canDeriveTabCounts: true,
  });
  assert.equal(multiPage.nextProducts[0].status, "OUT_OF_STOCK");
  assert.equal(multiPage.nextTabCounts, null);
});

test("SellerProductsClient reloads product detail after PATCH stock and applies it via applyStockUpdateToProducts", () => {
  const src = readFileSync(resolve(__dirname, "SellerProductsClient.tsx"), "utf8");
  const start = src.indexOf("const handleUpdateSkuStock");
  const end = src.indexOf("const handleDeleteProduct");
  assert.ok(start >= 0 && end > start, "handleUpdateSkuStock block must exist");
  const body = src.slice(start, end);
  assert.ok(
    body.includes("/api/seller/products/${encodeURIComponent("),
    "handleUpdateSkuStock must refetch the updated product via GET /api/seller/products/{id}"
  );
  assert.ok(
    body.includes("applyStockUpdateToProducts"),
    "handleUpdateSkuStock must update products and tabCounts via applyStockUpdateToProducts"
  );
});
