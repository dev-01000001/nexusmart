// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/SellerProductsHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyStockUpdateToProducts,
  buildSellerProductsListContextKey,
  formatCsvImportRowErrorDetail,
  formatStockHistoryReason,
  getImportRowStatusMeta,
  getStockHistoryChangeMeta,
  shouldApplyStockUpdateToList,
  updateStockDraftForSavedSku,
} from "./SellerProductsHelpers.ts";
import { canConfirmImportJob, getImportJobStatusMeta } from "../../lib/a8-types.ts";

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
  assert.ok(
    /setProducts\(\s*\(prev\)\s*=>/.test(body),
    "handleUpdateSkuStock must use functional setProducts updater to avoid stale closure overwrites"
  );
  assert.ok(
    body.includes("shouldApplyStockUpdateToList"),
    "handleUpdateSkuStock must skip list overwrites when tab/page/filter/keyword or loadSeq changed during await"
  );
  assert.ok(
    body.includes("updateStockDraftForSavedSku"),
    "handleUpdateSkuStock must update stockDrafts only for the saved SKU"
  );
  assert.equal(
    body.includes("for (const item of refreshedProduct.skus"),
    false,
    "handleUpdateSkuStock must not overwrite unsaved drafts of sibling SKUs"
  );
});

test("shouldApplyStockUpdateToList rejects stale list context or newer loadSeq", () => {
  const ctxA = buildSellerProductsListContextKey({
    page: 1,
    filter: "all",
    categoryId: "all",
    keyword: "",
  });
  const ctxB = buildSellerProductsListContextKey({
    page: 2,
    filter: "all",
    categoryId: "all",
    keyword: "",
  });
  const ctxTab = buildSellerProductsListContextKey({
    page: 1,
    filter: "APPROVED",
    categoryId: "all",
    keyword: "",
  });

  assert.equal(
    shouldApplyStockUpdateToList({
      capturedContextKey: ctxA,
      currentContextKey: ctxA,
      capturedLoadSeq: 3,
      currentLoadSeq: 3,
    }),
    true
  );
  assert.equal(
    shouldApplyStockUpdateToList({
      capturedContextKey: ctxA,
      currentContextKey: ctxB,
      capturedLoadSeq: 3,
      currentLoadSeq: 3,
    }),
    false
  );
  assert.equal(
    shouldApplyStockUpdateToList({
      capturedContextKey: ctxA,
      currentContextKey: ctxTab,
      capturedLoadSeq: 3,
      currentLoadSeq: 4,
    }),
    false
  );
  assert.equal(
    shouldApplyStockUpdateToList({
      capturedContextKey: ctxA,
      currentContextKey: ctxA,
      capturedLoadSeq: 3,
      currentLoadSeq: 4,
    }),
    false
  );
});

test("updateStockDraftForSavedSku updates only the saved SKU and preserves unsaved sibling drafts", () => {
  const prevDrafts = {
    "sku-1": "0",
    "sku-2": "99", // unsaved draft edited by seller on sibling SKU
    "sku-other": "42",
  };
  const nextDrafts = updateStockDraftForSavedSku(prevDrafts, { id: "sku-1", stock: 0 });
  assert.deepEqual(nextDrafts, {
    "sku-1": "0",
    "sku-2": "99",
    "sku-other": "42",
  });
  // Does not mutate previous object
  assert.notEqual(nextDrafts, prevDrafts);
});

test("qa-ops-16: CSV import READY with 0 valid rows shows error status, disables confirm, and hides job UUID", () => {
  assert.deepEqual(getImportJobStatusMeta({ status: "READY", valid_rows: 0 }), {
    label: "Cần sửa lỗi",
    tone: "neg",
  });
  assert.deepEqual(getImportJobStatusMeta({ status: "READY", valid_rows: 3 }), {
    label: "Sẵn sàng xác nhận",
    tone: "pos",
  });
  assert.deepEqual(getImportJobStatusMeta({ status: "FAILED", valid_rows: 0 }), {
    label: "Thất bại",
    tone: "neg",
  });
  assert.equal(canConfirmImportJob({ status: "READY", valid_rows: 0 }), false);
  assert.equal(canConfirmImportJob({ status: "READY", valid_rows: 2 }), true);
  assert.equal(canConfirmImportJob({ status: "VALIDATING", valid_rows: 2 }), false);
  assert.equal(canConfirmImportJob(null), false);

  const src = readFileSync(resolve(__dirname, "SellerProductsClient.tsx"), "utf8");
  assert.ok(src.includes("getImportJobStatusMeta(importJob)"));
  assert.ok(src.includes("canConfirmImportJob(importJob)"));
  assert.equal(src.includes("Mã đợt nhập: {importJob.id}"), false);
});

test("UC-S03: getStockHistoryChangeMeta and formatStockHistoryReason localize all codes and never leak raw enums", () => {
  assert.equal(getStockHistoryChangeMeta("RESERVE").label, "Giữ tồn đặt hàng");
  assert.equal(getStockHistoryChangeMeta("ORDER_RESERVE").label, "Giữ tồn đặt hàng");
  assert.equal(getStockHistoryChangeMeta("order_release").label, "Hoàn tồn hủy đơn");
  assert.equal(getStockHistoryChangeMeta("ORDER_CONFIRM").label, "Xuất kho xác nhận");
  assert.equal(getStockHistoryChangeMeta("RETURN_RESTOCK").label, "Nhập lại kho");
  assert.equal(getStockHistoryChangeMeta("MANUAL_ADJUST").label, "Cập nhật thủ công");
  assert.equal(getStockHistoryChangeMeta("IMPORT_CREATE").label, "Nhập từ tệp CSV");
  assert.equal(getStockHistoryChangeMeta("UNKNOWN_FUTURE_CODE").label, "Biến động khác");
  assert.equal(getStockHistoryChangeMeta("UNKNOWN_FUTURE_CODE").label.includes("UNKNOWN"), false);

  assert.equal(
    formatStockHistoryReason("ORDER_RESERVE", "ORDER_RESERVE"),
    "Giữ tồn kho cho đơn hàng"
  );
  assert.equal(
    formatStockHistoryReason("ORDER_RELEASE", "order stock release"),
    "Hoàn tồn kho khi hủy đơn hàng"
  );
  assert.equal(formatStockHistoryReason("RETURN_RESTOCK", ""), "Nhập lại kho từ đơn trả hàng");
  assert.equal(
    formatStockHistoryReason("MANUAL_UPDATE", "Nhập thêm 50 áo từ xưởng"),
    "Nhập thêm 50 áo từ xưởng"
  );
});

test("UC-S13: formatCsvImportRowErrorDetail formats row number, column label, and Vietnamese reason; UI wired", () => {
  const priceErr = formatCsvImportRowErrorDetail({
    row_number: 4,
    error_code: "INVALID_PRICE",
    error_message: "price_vnd must be > 0",
  });
  assert.equal(priceErr.rowLabel, "Dòng 4");
  assert.equal(priceErr.columnLabel, "Giá bán (price_vnd)");
  assert.ok(priceErr.reason.includes("Giá bán không hợp lệ"));
  assert.ok(priceErr.summary.startsWith("Dòng 4 · Cột Giá bán (price_vnd): "));

  const skuDup = formatCsvImportRowErrorDetail({
    row_number: 12,
    error_code: "DUPLICATE_SKU_IN_FILE",
    error_message: 'duplicate sku_code "AO-01" in CSV file',
  });
  assert.equal(skuDup.rowLabel, "Dòng 12");
  assert.equal(skuDup.columnLabel, "Mã SKU (sku_code)");
  assert.ok(skuDup.reason.includes("trùng lặp"));

  const inferredCol = formatCsvImportRowErrorDetail({
    row_number: 7,
    error_code: "",
    error_message: "weight_grams must be an integer >= 0",
  });
  assert.equal(inferredCol.columnLabel, "Khối lượng (weight_grams)");
  assert.equal(inferredCol.reason.includes("weight_grams"), false);

  assert.equal(getImportRowStatusMeta("INVALID").label, "Dữ liệu lỗi");
  assert.equal(getImportRowStatusMeta("UNKNOWN_ROW_STATE").label, "Không xác định");

  const src = readFileSync(resolve(__dirname, "SellerProductsClient.tsx"), "utf8");
  assert.ok(src.includes("getStockHistoryChangeMeta("));
  assert.ok(src.includes("formatStockHistoryReason("));
  assert.ok(src.includes("formatCsvImportRowErrorDetail("));
  assert.ok(src.includes("translateProductImportRowError("));
  assert.ok(src.includes("getImportRowStatusMeta("));
  assert.equal(src.includes("label: item.change_type"), false);
  assert.equal(src.includes("label: row.status"), false);
});
