// Unit tests for Vòng 6 (UC-B21 shop trust signals + unified storefront price presets):
// - "Tham gia từ tháng MM/YYYY" formatting (VN timezone, RFC3339, invalid/empty safe null)
// - "★ 4,6 · 128 đánh giá" / "Chưa có đánh giá" / null-on-error rating summary formatting
// - Safe loader wrapper hiding block on 404/timeout/5xx
// - Single shared price preset list across /products and /search
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchShopRatingSummaryWith,
  formatShopJoinedMonthYear,
  formatShopRatingDisplay,
  normalizeShopRatingSummary,
  resolveShopTrustSignals,
} from "./shopTrustSignals.ts";
import { STOREFRONT_PRICE_PRESETS } from "../../lib/site/pricePresets.ts";
import { CATALOG_PRICE_PRESETS } from "./catalog/catalogHelpers.ts";
import { SEARCH_PRICE_PRESETS } from "../search/searchTypes.ts";

test("UC-B21: formatShopJoinedMonthYear formats RFC3339 into Vietnamese MM/YYYY and returns null on missing/invalid", () => {
  assert.equal(formatShopJoinedMonthYear("2025-04-10T08:30:00Z"), "Tham gia từ tháng 04/2025");
  assert.equal(formatShopJoinedMonthYear("2024-12-01T00:00:00+07:00"), "Tham gia từ tháng 12/2024");
  // UTC 2025-04-30T18:00:00Z is 2025-05-01 01:00 in Asia/Ho_Chi_Minh
  assert.equal(formatShopJoinedMonthYear("2025-04-30T18:00:00Z"), "Tham gia từ tháng 05/2025");
  assert.equal(formatShopJoinedMonthYear(""), null);
  assert.equal(formatShopJoinedMonthYear(undefined), null);
  assert.equal(formatShopJoinedMonthYear("not-a-date"), null);
});

test("UC-B21: formatShopRatingDisplay formats Vietnamese decimal score, thousands count, zero-review label, and hides on null", () => {
  assert.deepEqual(formatShopRatingDisplay({ rating_avg_x100: 463, rating_count: 128 }), {
    hasRatings: true,
    scoreText: "4,6",
    countText: "128",
    label: "★ 4,6 · 128 đánh giá",
  });

  assert.deepEqual(formatShopRatingDisplay({ rating_avg_x100: 465, rating_count: 1250 }), {
    hasRatings: true,
    scoreText: "4,7",
    countText: "1.250",
    label: "★ 4,7 · 1.250 đánh giá",
  });

  assert.deepEqual(formatShopRatingDisplay({ rating_avg_x100: 0, rating_count: 0 }), {
    hasRatings: false,
    scoreText: null,
    countText: "0",
    label: "Chưa có đánh giá",
  });

  assert.equal(formatShopRatingDisplay(null), null);
  assert.equal(formatShopRatingDisplay(undefined), null);
});

test("UC-B21: normalizeShopRatingSummary and fetchShopRatingSummaryWith fail safely to null on error/404", async () => {
  assert.deepEqual(normalizeShopRatingSummary({ rating_avg_x100: 463, rating_count: 128 }), {
    rating_avg_x100: 463,
    rating_count: 128,
  });
  assert.deepEqual(normalizeShopRatingSummary({ rating_avg_x100: 0, rating_count: 0 }), {
    rating_avg_x100: 0,
    rating_count: 0,
  });
  assert.equal(normalizeShopRatingSummary({ rating_avg_x100: 600, rating_count: 5 }), null);
  assert.equal(normalizeShopRatingSummary({ rating_avg_x100: -1, rating_count: 5 }), null);
  assert.equal(normalizeShopRatingSummary({ rating_avg_x100: 450, rating_count: -2 }), null);
  assert.equal(normalizeShopRatingSummary(null), null);

  const okRes = await fetchShopRatingSummaryWith("shop-1", async () => ({
    rating_avg_x100: 480,
    rating_count: 42,
  }));
  assert.deepEqual(okRes, { rating_avg_x100: 480, rating_count: 42 });

  const failedRes = await fetchShopRatingSummaryWith("shop-1", async () => {
    throw new Error("timeout");
  });
  assert.equal(failedRes, null);

  assert.equal(
    await fetchShopRatingSummaryWith("   ", async () => ({
      rating_avg_x100: 500,
      rating_count: 1,
    })),
    null
  );

  // resolveShopTrustSignals hides the entire block when neither join date nor rating is available
  assert.equal(resolveShopTrustSignals({ createdAt: "", ratingSummary: null }), null);
  const partial = resolveShopTrustSignals({
    createdAt: "2025-04-01T00:00:00Z",
    ratingSummary: null,
  });
  assert.ok(partial);
  assert.equal(partial.joinedLabel, "Tham gia từ tháng 04/2025");
  assert.equal(partial.rating, null);
});

test("Vòng 6: /search and /products share the exact same price preset ranges", () => {
  assert.deepEqual(
    STOREFRONT_PRICE_PRESETS.map((p) => ({ id: p.id, min: p.minPrice, max: p.maxPrice })),
    [
      { id: "under-200k", min: undefined, max: 200_000 },
      { id: "200k-500k", min: 200_000, max: 500_000 },
      { id: "500k-1m", min: 500_000, max: 1_000_000 },
      { id: "over-1m", min: 1_000_000, max: undefined },
    ]
  );

  // /products presets match STOREFRONT_PRICE_PRESETS 1:1
  assert.deepEqual(
    CATALOG_PRICE_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      minPrice: p.min,
      maxPrice: p.max,
    })),
    STOREFRONT_PRICE_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      minPrice: p.minPrice,
      maxPrice: p.maxPrice,
    }))
  );

  // /search presets prepend "all" + exact same STOREFRONT_PRICE_PRESETS
  assert.equal(SEARCH_PRICE_PRESETS[0].id, "all");
  assert.deepEqual(SEARCH_PRICE_PRESETS.slice(1), STOREFRONT_PRICE_PRESETS);
});
