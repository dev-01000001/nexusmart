// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/app/(seller)/seller/engagement/reviewTabHelpers.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canShowAiReviewSummaryButton,
  countReviewedProducts,
  filterReviewedProducts,
  getInteractionPageTitle,
  getProductReviewCount,
  resolveInteractionTabParam,
} from "./reviewTabHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(__dirname, "../../../..");

test("L4: getProductReviewCount handles 0/1/2 reviews, missing review_count, and ignores rating_count", () => {
  assert.equal(getProductReviewCount({ review_count: 0 }), 0);
  assert.equal(getProductReviewCount({ review_count: 1 }), 1);
  assert.equal(getProductReviewCount({ review_count: 2 }), 2);
  assert.equal(getProductReviewCount({ review_count: 2.9 }), 2);
  assert.equal(getProductReviewCount({}), 0);
  assert.equal(getProductReviewCount({ review_count: undefined }), 0);
  assert.equal(getProductReviewCount({ review_count: -3 }), 0);
  assert.equal(getProductReviewCount({ review_count: Number.NaN }), 0);
  assert.equal(getProductReviewCount(null), 0);
  assert.equal(getProductReviewCount(undefined), 0);

  // Must never fall back to rating_count when review_count is missing
  assert.equal(getProductReviewCount({ rating_count: 5 }), 0);
});

test("L4: filterReviewedProducts and countReviewedProducts keep only products with review_count > 0", () => {
  const products = [
    { id: "p-xam", name: "Áo thun Xám đá", review_count: 1 },
    { id: "p-trang", name: "Áo thun Trắng", review_count: 2 },
    { id: "p-den", name: "Áo thun Đen", review_count: 0 },
    { id: "p-navy", name: "Áo thun Xanh navy" },
    { id: "p-old", name: "Áo polo Cũ", rating_count: 4 },
  ];

  assert.equal(countReviewedProducts(products), 2);
  assert.deepEqual(
    filterReviewedProducts(products).map((p) => p.id),
    ["p-xam", "p-trang"]
  );

  // Search query filters within reviewed products and never includes 0-review matches
  assert.deepEqual(
    filterReviewedProducts(products, "  trắng ").map((p) => p.id),
    ["p-trang"]
  );
  assert.deepEqual(filterReviewedProducts(products, "Đen"), []);
  assert.deepEqual(filterReviewedProducts(products, "navy"), []);

  // All zero / missing reviews -> empty list and count 0
  const unreviewedOnly = [
    { id: "p-0", name: "Sản phẩm mới", review_count: 0 },
    { id: "p-missing", name: "Sản phẩm thiếu field" },
  ];
  assert.equal(countReviewedProducts(unreviewedOnly), 0);
  assert.deepEqual(filterReviewedProducts(unreviewedOnly), []);
  assert.equal(countReviewedProducts([]), 0);
});

test("L4: GwSellerProduct declares review_count and SellerInteractionClient wires reviewed filtering + EmptyState", () => {
  const apiTypesSrc = readFileSync(resolve(WEB_SRC, "features/seller/sellerApiTypes.ts"), "utf8");
  const ifaceStart = apiTypesSrc.indexOf("export interface GwSellerProduct {");
  const ifaceEnd = apiTypesSrc.indexOf("}", ifaceStart);
  assert.ok(ifaceStart > 0 && ifaceEnd > ifaceStart, "locate GwSellerProduct interface");
  const ifaceBlock = apiTypesSrc.slice(ifaceStart, ifaceEnd);
  assert.ok(
    ifaceBlock.includes("review_count?: number;"),
    "GwSellerProduct must declare review_count?: number"
  );

  const clientSrc = readFileSync(resolve(__dirname, "SellerInteractionClient.tsx"), "utf8");

  // Old L4 bug: tab badge counted products.length instead of reviewed products
  assert.equal(
    clientSrc.includes("{formatInt(products.length)}"),
    false,
    "Đánh giá tab must not count all products via products.length"
  );
  assert.ok(
    clientSrc.includes("countReviewedProducts(products)"),
    "SellerInteractionClient must count reviewed products via countReviewedProducts"
  );
  assert.ok(
    clientSrc.includes("filterReviewedProducts(products, productQuery)"),
    "SellerInteractionClient must filter reviewed products via filterReviewedProducts"
  );
  assert.ok(
    clientSrc.includes("getProductReviewCount(product)"),
    "Each row must read product review_count via getProductReviewCount"
  );
  assert.ok(
    clientSrc.includes("{formatInt(reviewCount)} đánh giá"),
    "Each reviewed product row must display its review count"
  );
  assert.ok(
    clientSrc.includes('title="Chưa có đánh giá nào"'),
    "Empty reviewed list must render EmptyState with 'Chưa có đánh giá nào'"
  );
  // Existing AI review summary error handling must remain intact
  assert.ok(clientSrc.includes("err.status === 404 || err.status === 503 || err.status === 0"));
});

test("C10 & P2b: tab param, dynamic page title, secondary AI summary button, and copy fixes", () => {
  assert.equal(resolveInteractionTabParam(undefined), "reviews");
  assert.equal(resolveInteractionTabParam(""), "reviews");
  assert.equal(resolveInteractionTabParam("reviews"), "reviews");
  assert.equal(resolveInteractionTabParam("notifications"), "notifications");
  assert.equal(resolveInteractionTabParam("NOTIFICATIONS"), "notifications");
  assert.equal(resolveInteractionTabParam("thong-bao"), "notifications");
  assert.equal(resolveInteractionTabParam("unknown"), "reviews");

  assert.equal(getInteractionPageTitle("reviews"), "Đánh giá");
  assert.equal(getInteractionPageTitle("notifications"), "Thông báo");

  assert.equal(canShowAiReviewSummaryButton({ review_count: 0 }), false);
  assert.equal(canShowAiReviewSummaryButton({}), false);
  assert.equal(canShowAiReviewSummaryButton(null), false);
  assert.equal(canShowAiReviewSummaryButton({ review_count: 1 }), true);
  assert.equal(canShowAiReviewSummaryButton({ review_count: 12 }), true);

  const clientSrc = readFileSync(resolve(__dirname, "SellerInteractionClient.tsx"), "utf8");
  assert.ok(
    clientSrc.includes("title={getInteractionPageTitle(tab)}"),
    "PageHeader h1 must reflect active tab (Đánh giá / Thông báo)"
  );
  assert.ok(
    clientSrc.includes("canShowAiReviewSummaryButton(product)"),
    "AI review summary button must be guarded by review_count >= 1"
  );
  assert.equal(
    clientSrc.includes('variant={sumState?.data ? "outline" : "default"}'),
    false,
    "P2b: Tóm tắt AI button must use outline/secondary variant, never primary default"
  );
  assert.ok(
    clientSrc.includes("yêu cầu trả hàng/hoàn tiền"),
    "Notification push description must use standard 'trả hàng/hoàn tiền' term"
  );
});
