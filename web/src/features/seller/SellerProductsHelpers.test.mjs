// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/SellerProductsHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SELLER_PRODUCT_SORT_OPTIONS,
  applyStockUpdateToProducts,
  buildSellerProductsListContextKey,
  buildSellerProductsRequestQuery,
  buildSellerProductsUrlSearch,
  formatBulkVisibilityResultToast,
  formatCsvImportRowErrorDetail,
  formatStockHistoryReason,
  getImportRowStatusMeta,
  getStockHistoryChangeMeta,
  normalizeSellerProductFilterParam,
  normalizeSellerProductsSortBy,
  parseSellerProductsSortParam,
  partitionProductsForBulkVisibility,
  shouldApplyStockUpdateToList,
  shouldHideStaleProducts,
  updateStockDraftForSavedSku,
  validateProductImportMode,
} from "./SellerProductsHelpers.ts";
import { canConfirmImportJob, getImportJobStatusMeta } from "../../lib/a8-types.ts";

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

test("UC-S13: formatCsvImportRowErrorDetail formats row number, column label, and Vietnamese reason without English parentheticals", () => {
  const priceErr = formatCsvImportRowErrorDetail({
    row_number: 4,
    error_code: "INVALID_PRICE",
    error_message: "price_vnd must be > 0",
  });
  assert.equal(priceErr.rowLabel, "Dòng 4");
  assert.equal(priceErr.columnLabel, "Giá bán");
  assert.ok(priceErr.reason.includes("Giá bán không hợp lệ"));
  assert.ok(priceErr.summary.startsWith("Dòng 4 · Cột Giá bán: "));

  const skuDup = formatCsvImportRowErrorDetail({
    row_number: 12,
    error_code: "DUPLICATE_SKU_IN_FILE",
    error_message: 'duplicate sku_code "AO-01" in CSV file',
  });
  assert.equal(skuDup.rowLabel, "Dòng 12");
  assert.equal(skuDup.columnLabel, "Mã SKU");
  assert.ok(skuDup.reason.includes("trùng lặp"));

  const stockErr = formatCsvImportRowErrorDetail({
    row_number: 5,
    error_code: "INVALID_STOCK",
    error_message: "stock must be >= 0",
  });
  assert.equal(stockErr.columnLabel, "Tồn kho");
  assert.equal(stockErr.columnLabel.includes("(stock)"), false);

  const slugErr = formatCsvImportRowErrorDetail({
    row_number: 6,
    error_code: "INVALID_SLUG",
    error_message: "invalid slug",
  });
  assert.equal(slugErr.columnLabel, "Đường dẫn");
  assert.equal(slugErr.columnLabel.includes("(slug)"), false);

  const attrErr = formatCsvImportRowErrorDetail({
    row_number: 8,
    error_code: "INVALID_ATTRIBUTES",
    error_message: "invalid attributes json",
  });
  assert.equal(attrErr.columnLabel, "Thuộc tính");
  assert.equal(attrErr.columnLabel.includes("(attributes)"), false);

  const inferredCol = formatCsvImportRowErrorDetail({
    row_number: 7,
    error_code: "",
    error_message: "weight_grams must be an integer >= 0",
  });
  assert.equal(inferredCol.columnLabel, "Khối lượng");
  assert.equal(inferredCol.reason.includes("weight_grams"), false);

  const badMode = validateProductImportMode("INVALID");
  assert.equal(badMode.ok, false);
  if (!badMode.ok) {
    assert.equal(badMode.error.includes("(CREATE)"), false);
    assert.equal(badMode.error.includes("(UPSERT)"), false);
  }

  assert.equal(getImportRowStatusMeta("INVALID").label, "Dữ liệu lỗi");
  assert.equal(getImportRowStatusMeta("UNKNOWN_ROW_STATE").label, "Không xác định");
});

test("C5 & C6: sort allowlist, filter=low_stock normalization, request query, and URL search sync", () => {
  // Only backend-supported sort_by values pass allowlist; unknown/fake values are rejected
  assert.equal(parseSellerProductsSortParam("newest"), "newest");
  assert.equal(parseSellerProductsSortParam("price_asc"), "price_asc");
  assert.equal(parseSellerProductsSortParam("price-asc"), "price_asc");
  assert.equal(parseSellerProductsSortParam("PRICE_DESC"), "price_desc");
  assert.equal(parseSellerProductsSortParam("name-asc"), "name_asc");
  assert.equal(parseSellerProductsSortParam("rating-desc"), "rating_desc");
  assert.equal(parseSellerProductsSortParam("oldest"), "oldest");
  assert.equal(parseSellerProductsSortParam("stock_asc"), undefined);
  assert.equal(parseSellerProductsSortParam("DROP TABLE"), undefined);
  assert.equal(parseSellerProductsSortParam(""), undefined);

  assert.equal(normalizeSellerProductsSortBy("stock_asc"), "newest");
  assert.equal(normalizeSellerProductsSortBy("price_asc"), "price_asc");
  assert.ok(SELLER_PRODUCT_SORT_OPTIONS.every((opt) => parseSellerProductsSortParam(opt.value)));

  // Filter normalization handles low_stock per contract §3
  assert.equal(normalizeSellerProductFilterParam("low_stock"), "LOW_OOS");
  assert.equal(normalizeSellerProductFilterParam("low"), "LOW_OOS");
  assert.equal(normalizeSellerProductFilterParam("LOW_OOS"), "LOW_OOS");
  assert.equal(normalizeSellerProductFilterParam("OUT_OF_STOCK"), "LOW_OOS");
  assert.equal(normalizeSellerProductFilterParam("active"), "APPROVED");
  assert.equal(normalizeSellerProductFilterParam("HIDDEN"), "HIDDEN");
  assert.equal(normalizeSellerProductFilterParam("unknown"), "all");

  // Request query includes sort_by only when valid and non-default
  const qsDefault = new URLSearchParams(
    buildSellerProductsRequestQuery({
      page: 1,
      filter: "all",
      keyword: "NM-7340",
      sortBy: "newest",
    })
  );
  assert.equal(qsDefault.get("keyword"), "NM-7340");
  assert.equal(qsDefault.get("sort_by"), null);

  const qsSorted = new URLSearchParams(
    buildSellerProductsRequestQuery({
      page: 2,
      filter: "LOW_OOS",
      keyword: "áo thun",
      sortBy: "price_asc",
    })
  );
  assert.equal(qsSorted.get("low_stock"), "true");
  assert.equal(qsSorted.get("keyword"), "áo thun");
  assert.equal(qsSorted.get("sort_by"), "price_asc");

  // URL sync sets q & sort, preserves unrelated params, and strips defaults
  const synced = buildSellerProductsUrlSearch("state=empty", {
    q: "NM-7340",
    sort: "price_desc",
    filter: "LOW_OOS",
  });
  const sp = new URLSearchParams(synced);
  assert.equal(sp.get("state"), "empty");
  assert.equal(sp.get("q"), "NM-7340");
  assert.equal(sp.get("sort"), "price_desc");
  assert.equal(sp.get("filter"), "low_stock");

  const cleared = buildSellerProductsUrlSearch("q=NM-7340&sort=price_desc&filter=low_stock", {
    q: "",
    sort: "newest",
    filter: "all",
  });
  assert.equal(cleared, "");
});

test("C9: partitionProductsForBulkVisibility filters eligible APPROVED/OUT_OF_STOCK for Hide and HIDDEN for Show", () => {
  const list = [
    makeProduct({ id: "p-approved", status: "APPROVED" }),
    makeProduct({ id: "p-oos", status: "OUT_OF_STOCK" }),
    makeProduct({ id: "p-hidden", status: "HIDDEN" }),
    makeProduct({ id: "p-pending", status: "PENDING" }),
    makeProduct({ id: "p-rejected", status: "REJECTED" }),
  ];

  // Hide: only APPROVED & OUT_OF_STOCK are eligible -> HIDDEN
  const hideRes = partitionProductsForBulkVisibility(
    list,
    ["p-approved", "p-oos", "p-hidden", "p-pending", "p-rejected", "p-approved"],
    "hide"
  );
  assert.equal(hideRes.targetStatus, "HIDDEN");
  assert.deepEqual(
    hideRes.eligible.map((p) => p.id),
    ["p-approved", "p-oos"]
  );
  assert.deepEqual(
    hideRes.ineligible.map((p) => p.id),
    ["p-hidden", "p-pending", "p-rejected"]
  );

  // Show: only HIDDEN is eligible -> APPROVED
  const showRes = partitionProductsForBulkVisibility(
    list,
    ["p-approved", "p-oos", "p-hidden", "p-pending"],
    "show"
  );
  assert.equal(showRes.targetStatus, "APPROVED");
  assert.deepEqual(
    showRes.eligible.map((p) => p.id),
    ["p-hidden"]
  );
  assert.deepEqual(
    showRes.ineligible.map((p) => p.id),
    ["p-approved", "p-oos", "p-pending"]
  );

  // Toast messages follow giong-van.md §7
  assert.equal(formatBulkVisibilityResultToast("hide", 3, 0), "Đã ẩn 3 sản phẩm.");
  assert.equal(
    formatBulkVisibilityResultToast("show", 2, 1),
    "Đã hiện 2 sản phẩm, 1 sản phẩm lỗi."
  );
  assert.equal(
    formatBulkVisibilityResultToast("hide", 0, 2),
    "Không thể ẩn 2 sản phẩm. Vui lòng thử lại."
  );
});

test("Review 3: SellerProductsClient reflects filters via window.history.replaceState (no RSC typing race) and IndexTable enforces required rows + unified count label", () => {
  const webSrc = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  const clientSrc = readFileSync(
    resolve(webSrc, "features/seller/SellerProductsClient.tsx"),
    "utf8"
  );
  assert.ok(clientSrc.includes('window.history.replaceState(null, "", nextUrl)'));
  assert.equal(clientSrc.includes("router.replace("), false);

  const loadProductsStart = clientSrc.indexOf("const loadProducts = useCallback(");
  const loadProductsCatch = clientSrc.indexOf("} catch (err) {", loadProductsStart);
  const loadProductsFinally = clientSrc.indexOf("} finally {", loadProductsCatch);
  const loadProductsEnd = clientSrc.indexOf("  useEffect(() => {", loadProductsFinally);
  assert.ok(loadProductsStart > 0 && loadProductsCatch > loadProductsStart);
  assert.ok(loadProductsFinally > loadProductsCatch && loadProductsEnd > loadProductsFinally);
  const loadProductsTryBody = clientSrc.slice(loadProductsStart, loadProductsCatch);
  const loadProductsFinallyBody = clientSrc.slice(loadProductsFinally, loadProductsEnd);
  assert.equal(
    loadProductsFinallyBody.includes("setShownViewKey("),
    false,
    "loadProducts finally block must not call setShownViewKey"
  );
  const setProductsIdx = loadProductsTryBody.indexOf("setProducts(items);");
  const setShownIdx = loadProductsTryBody.indexOf("setShownViewKey(qs);");
  assert.ok(
    setProductsIdx >= 0 && setShownIdx > setProductsIdx,
    "loadProducts must call setShownViewKey right after setProducts(items) in the success branch"
  );

  const indexTableSrc = readFileSync(resolve(webSrc, "components/app/IndexTable.tsx"), "utf8");
  assert.ok(indexTableSrc.includes("rows: readonly T[];"));
  assert.equal(indexTableSrc.includes("rows?: readonly T[];"), false);
  assert.ok(indexTableSrc.includes("Đã chọn {selectionCount} mục"));
  assert.equal(indexTableSrc.includes("useMemo"), false);
});

test("Security round 7: prototype keys and non-strings never pass sort allowlist or crash lookup helpers", () => {
  const protoKeys = [
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
    "valueOf",
    "prototype",
  ];
  for (const key of protoKeys) {
    assert.equal(parseSellerProductsSortParam(key), undefined, `sort param must reject ${key}`);
    assert.equal(
      normalizeSellerProductsSortBy(key),
      "newest",
      `normalizeSellerProductsSortBy must fall back to newest for ${key}`
    );
  }

  // Non-string inputs must safely return undefined / default without throwing
  for (const bad of [null, undefined, 123, {}, [], Object, Object.prototype]) {
    assert.equal(parseSellerProductsSortParam(bad), undefined);
    assert.equal(normalizeSellerProductsSortBy(bad), "newest");
    assert.equal(normalizeSellerProductFilterParam(bad), "all");
  }

  // buildSellerProductsUrlSearch must never write prototype/invalid sort onto URL and strips existing invalid sort
  assert.equal(
    buildSellerProductsUrlSearch("", {
      q: "",
      sort: "constructor",
      filter: "all",
    }),
    ""
  );
  assert.equal(
    buildSellerProductsUrlSearch("sort=constructor&q=ao", {
      q: "ao",
      sort: "constructor",
      filter: "all",
    }),
    "q=ao"
  );
  assert.equal(
    buildSellerProductsUrlSearch("sort=price_asc", {
      q: "",
      sort: "__proto__",
      filter: "all",
    }),
    ""
  );

  // buildSellerProductsRequestQuery must never forward prototype sort_by to BFF/gateway
  const reqProto = new URLSearchParams(
    buildSellerProductsRequestQuery({
      page: 1,
      filter: "all",
      sortBy: "constructor",
    })
  );
  assert.equal(reqProto.get("sort_by"), null);

  // buildSellerProductsListContextKey must not call .trim on non-string sortBy
  assert.equal(
    buildSellerProductsListContextKey({
      page: 1,
      filter: "all",
      categoryId: "all",
      keyword: "",
      sortBy: Object,
    }),
    "1|all|all|"
  );
  assert.equal(
    buildSellerProductsListContextKey({
      page: 1,
      filter: "all",
      categoryId: "all",
      keyword: "",
      sortBy: 42,
    }),
    "1|all|all|"
  );

  // Other lookup helpers in SellerProductsHelpers.ts must reject prototype keys safely
  for (const key of protoKeys) {
    assert.deepEqual(getStockHistoryChangeMeta(key), { label: "Biến động khác", tone: "neutral" });
    assert.equal(typeof formatStockHistoryReason("MANUAL_UPDATE", key), "string");
    assert.equal(formatStockHistoryReason("MANUAL_UPDATE", key), "Cập nhật tồn kho thủ công");
    assert.equal(formatStockHistoryReason(key, key), "Cập nhật tồn kho hệ thống");
    assert.deepEqual(getImportRowStatusMeta(key), { label: "Không xác định", tone: "neutral" });
    const errDetail = formatCsvImportRowErrorDetail({
      row_number: 2,
      error_code: key,
      error_message: key,
    });
    assert.equal(errDetail.columnLabel, "Dữ liệu dòng");
    assert.equal(typeof errDetail.reason, "string");
  }
});

test("shouldHideStaleProducts hides stale rows on view change while loading, keeps rows on same-view reload or idle", () => {
  const approvedKey = buildSellerProductsRequestQuery({
    page: 1,
    pageSize: 20,
    filter: "APPROVED",
    categoryId: "all",
    keyword: "",
    sortBy: "newest",
  });
  const hiddenKey = buildSellerProductsRequestQuery({
    page: 1,
    pageSize: 20,
    filter: "HIDDEN",
    categoryId: "all",
    keyword: "",
    sortBy: "newest",
  });
  const page2Key = buildSellerProductsRequestQuery({
    page: 2,
    pageSize: 20,
    filter: "APPROVED",
    categoryId: "all",
    keyword: "",
    sortBy: "newest",
  });
  const sortedKey = buildSellerProductsRequestQuery({
    page: 1,
    pageSize: 20,
    filter: "APPROVED",
    categoryId: "all",
    keyword: "",
    sortBy: "price_asc",
  });
  const searchedKey = buildSellerProductsRequestQuery({
    page: 1,
    pageSize: 20,
    filter: "APPROVED",
    categoryId: "all",
    keyword: "áo thun",
    sortBy: "newest",
  });
  const categoryKey = buildSellerProductsRequestQuery({
    page: 1,
    pageSize: 20,
    filter: "APPROVED",
    categoryId: "cat-1",
    keyword: "",
    sortBy: "newest",
  });

  // 1. Changing view key while loading -> hide stale rows
  for (const nextKey of [hiddenKey, page2Key, sortedKey, searchedKey, categoryKey]) {
    assert.equal(
      shouldHideStaleProducts({
        loading: true,
        shownViewKey: approvedKey,
        currentViewKey: nextKey,
      }),
      true
    );
  }

  // 2. Same view key while loading (e.g. clicking Refresh) -> keep current rows
  assert.equal(
    shouldHideStaleProducts({
      loading: true,
      shownViewKey: approvedKey,
      currentViewKey: approvedKey,
    }),
    false
  );

  // 3. Not loading (idle or silent load) -> keep current rows regardless of key
  assert.equal(
    shouldHideStaleProducts({
      loading: false,
      shownViewKey: approvedKey,
      currentViewKey: approvedKey,
    }),
    false
  );
  assert.equal(
    shouldHideStaleProducts({
      loading: false,
      shownViewKey: approvedKey,
      currentViewKey: hiddenKey,
    }),
    false
  );
});
