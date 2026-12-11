// Unit tests for UC-A06 (long-range report validation + product_stats) & UC-A07 (backend flash sale report).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReportsA06A07.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_ADMIN_REPORT_RANGE_DAYS,
  normalizePlatformProductStats,
  validateAdminReportDateRange,
} from "./AdminOverviewHelpers.ts";
import { normalizeFlashSaleCampaignReport } from "./AdminFlashSaleHelpers.ts";

test("UC-A06: validateAdminReportDateRange accepts spans up to 1825 days and rejects > 1825 days or inverted dates", () => {
  assert.equal(MAX_ADMIN_REPORT_RANGE_DAYS, 1825);

  // 730 days (~2 years) -> valid (previously rejected by 366-day cap)
  const twoYears = validateAdminReportDateRange("2024-12-11", "2026-12-10");
  assert.equal(twoYears.ok, true);
  if (twoYears.ok) assert.equal(twoYears.days, 730);

  // Exact ceiling 1825 days (2021-12-12 to 2026-12-10 inclusive = 1825 days)
  const exactMax = validateAdminReportDateRange("2021-12-12", "2026-12-10");
  assert.equal(exactMax.ok, true);
  if (exactMax.ok) assert.equal(exactMax.days, 1825);

  // 1826 days -> rejected
  const overMax = validateAdminReportDateRange("2021-12-11", "2026-12-10");
  assert.equal(overMax.ok, false);
  if (!overMax.ok) assert.match(overMax.message, /1\.825/);

  // Inverted -> rejected
  assert.equal(validateAdminReportDateRange("2026-12-10", "2026-12-01").ok, false);
  // Invalid calendar date -> rejected
  assert.equal(validateAdminReportDateRange("2026-02-30", "2026-03-01").ok, false);
});

test("UC-A06: normalizePlatformProductStats extracts safe integer product metrics", () => {
  assert.equal(normalizePlatformProductStats(null), null);
  assert.deepEqual(
    normalizePlatformProductStats({
      active_products: 1250,
      new_products_in_range: 42,
      pending_moderation: 7,
      total_products: 1400,
    }),
    {
      activeProducts: 1250,
      newProductsInRange: 42,
      pendingModeration: 7,
      totalProducts: 1400,
    }
  );
});

test("UC-A07: normalizeFlashSaleCampaignReport merges campaign slots and backend order stats without client estimates", () => {
  const view = normalizeFlashSaleCampaignReport({
    campaign: {
      total_items: 3,
      approved_items: 2,
      total_slots: 100,
      sold_slots: 40,
      remaining_slots: 60,
      items: [
        {
          item_id: "fsi-1",
          shop_id: "shop-1",
          sku_id: "sku-1",
          original_price_vnd: 200_000,
          flash_price_vnd: 120_000,
          total_slots: 50,
          remaining_slots: 20,
          sold_slots: 30,
          per_user_limit: 2,
          status: "APPROVED",
        },
      ],
    },
    orders: {
      orders_count: 25,
      units_sold: 28,
      gross_vnd: 3_600_000,
      net_vnd: 3_360_000,
      unique_buyers: 21,
      subsidy_vnd: 240_000,
      items: [
        {
          flash_sale_item_id: "fsi-1",
          sku_id: "sku-1",
          orders_count: 20,
          units_sold: 22,
          gross_vnd: 2_640_000,
          net_vnd: 2_400_000,
          subsidy_vnd: 200_000,
        },
      ],
    },
  });

  assert.equal(view.sellThroughPercent, 40);
  assert.equal(view.ordersCount, 25);
  assert.equal(view.unitsSold, 28);
  assert.equal(view.grossVnd, 3_600_000);
  assert.equal(view.netVnd, 3_360_000);
  assert.equal(view.uniqueBuyers, 21);
  assert.equal(view.subsidyVnd, 240_000);
  assert.equal(view.items.length, 1);
  assert.equal(view.items[0].netVnd, 2_400_000);
  assert.equal(view.items[0].ordersCount, 20);
  assert.equal(view.items[0].soldSlots, 30);
});
