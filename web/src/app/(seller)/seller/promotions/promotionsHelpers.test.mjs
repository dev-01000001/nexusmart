// Unit tests for Seller Promotions helpers (L4 Flash Sale & C7 Voucher filters).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/app/(seller)/seller/promotions/promotionsHelpers.test.mjs"
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ENDED_FLASH_WINDOW_FALLBACK_NAME,
  UNLOADED_ENDED_WINDOW_TAB_ID,
  buildFlashWindowTabs,
  buildSellerFlashRows,
  buildVoucherFilterSearchParams,
  computeFlashSlotStats,
  countSellerVouchersByStatus,
  filterSellerFlashRows,
  filterSellerVouchers,
  formatFlashSlotSummary,
  mergeFlashSaleWindows,
  normalizeVietnameseSearchText,
  parseVoucherFilterStatus,
  resolveFlashWindowStatus,
  resolveVoucherDisplayBadge,
  resolveVoucherLifecycleStatus,
} from "./promotionsHelpers.ts";

const NOW_MS = Date.parse("2026-12-12T15:00:00Z");

describe("L4: Flash Sale window status, slot stats, row pairing, and tab filtering", () => {
  test("resolveFlashWindowStatus classifies missing, ENDED (including early-ended), expired, live, and upcoming windows", () => {
    // Unloaded / missing window must NEVER default to upcoming
    assert.equal(resolveFlashWindowStatus(undefined, NOW_MS), "ended");
    assert.equal(resolveFlashWindowStatus(null, NOW_MS), "ended");

    // Early-ended window: status=ENDED even though ends_at is still in the future
    assert.equal(
      resolveFlashWindowStatus(
        {
          status: "ENDED",
          starts_at: "2026-12-12T14:00:00Z",
          ends_at: "2026-12-12T18:00:00Z",
        },
        NOW_MS
      ),
      "ended"
    );

    // Time-expired window even if status string was still ACTIVE
    assert.equal(
      resolveFlashWindowStatus(
        {
          status: "ACTIVE",
          starts_at: "2026-12-02T00:00:00Z",
          ends_at: "2026-12-02T23:59:59Z",
        },
        NOW_MS
      ),
      "ended"
    );

    // Active window right now
    assert.equal(
      resolveFlashWindowStatus(
        {
          status: "ACTIVE",
          starts_at: "2026-12-12T14:00:00Z",
          ends_at: "2026-12-12T16:00:00Z",
        },
        NOW_MS
      ),
      "live"
    );

    // Upcoming window
    assert.equal(
      resolveFlashWindowStatus(
        {
          status: "UPCOMING",
          starts_at: "2026-12-13T00:00:00Z",
          ends_at: "2026-12-13T04:00:00Z",
        },
        NOW_MS
      ),
      "upcoming"
    );
  });

  test("computeFlashSlotStats and formatFlashSlotSummary show 'Đã bán x/y' for ended windows and 'Còn n suất' for open windows", () => {
    // R2 early-ended scenario: total 3, remaining 2 -> sold 1 -> "Đã bán 1/3"
    const stats = computeFlashSlotStats({ total_slots: 3, remaining_slots: 2 });
    assert.deepEqual(stats, { totalSlots: 3, remainingSlots: 2, soldSlots: 1 });
    assert.equal(formatFlashSlotSummary({ total_slots: 3, remaining_slots: 2 }, "ended"), "Đã bán 1/3");
    assert.equal(formatFlashSlotSummary({ total_slots: 3, remaining_slots: 2 }, "live"), "Còn 2 suất");
    assert.equal(
      formatFlashSlotSummary({ total_slots: 3, remaining_slots: 2 }, "upcoming"),
      "Còn 2 suất"
    );

    // Clamping out-of-range values
    assert.deepEqual(computeFlashSlotStats({ total_slots: 5, remaining_slots: 9 }), {
      totalSlots: 5,
      remainingSlots: 5,
      soldSlots: 0,
    });
    assert.deepEqual(computeFlashSlotStats({ total_slots: 5, remaining_slots: -2 }), {
      totalSlots: 5,
      remainingSlots: 0,
      soldSlots: 5,
    });
  });

  test("buildSellerFlashRows reproduces L4: unloaded window becomes 'ended' + 'Khung giờ đã kết thúc' (never '#id' or 'upcoming')", () => {
    const skuById = new Map([
      [
        "sku-1",
        {
          product: { name: "Áo thun Basic", images: ["/img/tee.jpg"] },
          sku: { id: "sku-1", sku_code: "NM-7340-DEN-M", price_vnd: 199000, image_url: "" },
        },
      ],
    ]);

    const flashSales = [
      {
        id: "fs-r2-ended-early",
        name: "R2 kiểm thử Flash Sale 22h",
        status: "ENDED",
        starts_at: "2026-12-12T14:00:00Z",
        ends_at: "2026-12-12T17:00:00Z",
        min_discount_percent: 20,
        items: [],
      },
      {
        id: "fs-live",
        name: "Flash Sale Tối 21h",
        status: "ACTIVE",
        starts_at: "2026-12-12T14:00:00Z",
        ends_at: "2026-12-12T16:00:00Z",
        min_discount_percent: 15,
        items: [],
      },
    ];

    const items = [
      {
        id: "item-old-0212",
        flash_sale_id: "7abd4395-0000-4000-8000-000000000000",
        shop_id: "shop-sg",
        sku_id: "sku-1",
        original_price_vnd: 199000,
        flash_price_vnd: 149000,
        total_slots: 30,
        remaining_slots: 24,
        per_user_limit: 2,
        status: "APPROVED",
      },
      {
        id: "item-r2",
        flash_sale_id: "fs-r2-ended-early",
        shop_id: "shop-sg",
        sku_id: "sku-1",
        original_price_vnd: 199000,
        flash_price_vnd: 149000,
        total_slots: 3,
        remaining_slots: 2,
        per_user_limit: 1,
        status: "APPROVED",
      },
      {
        id: "item-live",
        flash_sale_id: "fs-live",
        shop_id: "shop-sg",
        sku_id: "sku-1",
        original_price_vnd: 199000,
        flash_price_vnd: 159000,
        total_slots: 10,
        remaining_slots: 7,
        per_user_limit: 2,
        status: "APPROVED",
      },
    ];

    const rows = buildSellerFlashRows({ items, flashSales, skuById, nowMs: NOW_MS });
    assert.equal(rows.length, 3);

    // 1) Old 02/12 window not in loaded list -> ended, fallback name, never '#7abd4395', never 'upcoming'
    const oldRow = rows[0];
    assert.equal(oldRow.windowStatus, "ended");
    assert.equal(oldRow.windowStatusLabel, "Đã kết thúc");
    assert.equal(oldRow.windowName, ENDED_FLASH_WINDOW_FALLBACK_NAME);
    assert.equal(oldRow.windowName.includes("#"), false);
    assert.equal(oldRow.isUnloadedWindow, true);
    assert.equal(oldRow.slotSummaryLabel, "Đã bán 6/30");

    // 2) R2 early-ended window -> keeps name from ENDED page 1, status ended, 'Đã bán 1/3'
    const r2Row = rows[1];
    assert.equal(r2Row.windowName, "R2 kiểm thử Flash Sale 22h");
    assert.equal(r2Row.windowStatus, "ended");
    assert.equal(r2Row.windowStatusLabel, "Đã kết thúc");
    assert.equal(r2Row.isUnloadedWindow, false);
    assert.equal(r2Row.slotSummaryLabel, "Đã bán 1/3");

    // 3) ACTIVE window -> live ('Đang diễn ra'), 'Còn 7 suất'
    const liveRow = rows[2];
    assert.equal(liveRow.windowName, "Flash Sale Tối 21h");
    assert.equal(liveRow.windowStatus, "live");
    assert.equal(liveRow.windowStatusLabel, "Đang diễn ra");
    assert.equal(liveRow.slotSummaryLabel, "Còn 7 suất");
  });

  test("buildFlashWindowTabs drops ENDED e2e windows without shop SKUs and keeps open windows + participated ended windows", () => {
    const flashSales = [
      {
        id: "fs-e2e-empty-1",
        name: "E2E Flash Sale 001",
        status: "ENDED",
        starts_at: "2026-12-10T01:00:00Z",
        ends_at: "2026-12-10T02:00:00Z",
        items: [],
      },
      {
        id: "fs-upcoming-empty",
        name: "Flash Sale Ngày Mai",
        status: "UPCOMING",
        starts_at: "2026-12-13T01:00:00Z",
        ends_at: "2026-12-13T05:00:00Z",
        min_discount_percent: 20,
        items: [],
      },
      {
        id: "fs-r2-ended",
        name: "R2 kiểm thử Flash Sale 22h",
        status: "ENDED",
        starts_at: "2026-12-12T14:00:00Z",
        ends_at: "2026-12-12T17:00:00Z",
        items: [],
      },
      {
        id: "fs-active-empty",
        name: "Flash Sale Đang Mở",
        status: "ACTIVE",
        starts_at: "2026-12-12T14:00:00Z",
        ends_at: "2026-12-12T16:00:00Z",
        min_discount_percent: 10,
        items: [],
      },
    ];

    const sellerItems = [
      { flash_sale_id: "fs-r2-ended" },
      { flash_sale_id: "7abd4395-old-unloaded" },
      { flash_sale_id: "99999999-old-unloaded-2" },
    ];

    const tabs = buildFlashWindowTabs(flashSales, sellerItems, NOW_MS);
    assert.deepEqual(
      tabs.map((t) => ({ id: t.id, status: t.status, itemCount: t.itemCount })),
      [
        { id: "fs-active-empty", status: "live", itemCount: 0 },
        { id: "fs-upcoming-empty", status: "upcoming", itemCount: 0 },
        { id: "fs-r2-ended", status: "ended", itemCount: 1 },
        { id: UNLOADED_ENDED_WINDOW_TAB_ID, status: "ended", itemCount: 2 },
      ]
    );
    assert.equal(
      tabs.some((t) => t.id === "fs-e2e-empty-1"),
      false,
      "ENDED window with 0 shop SKUs must be excluded"
    );

    // Filtering rows by unloaded fallback tab selects only unloaded ended rows
    const rows = buildSellerFlashRows({
      items: [
        {
          id: "i1",
          flash_sale_id: "fs-r2-ended",
          shop_id: "s",
          sku_id: "sku",
          flash_price_vnd: 100000,
          total_slots: 3,
          remaining_slots: 2,
          per_user_limit: 1,
          status: "APPROVED",
        },
        {
          id: "i2",
          flash_sale_id: "7abd4395-old-unloaded",
          shop_id: "s",
          sku_id: "sku",
          flash_price_vnd: 100000,
          total_slots: 10,
          remaining_slots: 8,
          per_user_limit: 1,
          status: "PENDING",
        },
      ],
      flashSales,
      skuById: new Map(),
      nowMs: NOW_MS,
    });
    assert.deepEqual(
      filterSellerFlashRows(rows, UNLOADED_ENDED_WINDOW_TAB_ID, "ALL").map((r) => r.item.id),
      ["i2"]
    );
    assert.deepEqual(
      filterSellerFlashRows(rows, "fs-r2-ended", "APPROVED").map((r) => r.item.id),
      ["i1"]
    );
  });

  test("mergeFlashSaleWindows deduplicates by ID preserving order", () => {
    const merged = mergeFlashSaleWindows([
      { id: "a" },
      { id: "b" },
      { id: "a" },
      { id: "" },
      { id: "c" },
    ]);
    assert.deepEqual(
      merged.map((w) => w.id),
      ["a", "b", "c"]
    );
  });
});

describe("C7: Voucher lifecycle status classification, search, and URL params", () => {
  const sampleVouchers = [
    {
      id: "v-active",
      code: "R2TEST20",
      name: "Giảm 20.000₫ đơn đầu tiên",
      status: "ACTIVE",
      is_active: true,
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: "2026-12-31T23:59:59Z",
    },
    {
      id: "v-scheduled",
      code: "TET2027",
      name: "Ưu đãi đón Tết nguyên đán",
      status: "ACTIVE",
      is_active: true,
      starts_at: "2026-12-20T00:00:00Z",
      ends_at: "2027-01-15T23:59:59Z",
    },
    {
      id: "v-expired",
      code: "BLACKFRI",
      name: "Giảm giá cuối tháng 11",
      status: "ACTIVE",
      is_active: true,
      starts_at: "2026-11-01T00:00:00Z",
      ends_at: "2026-11-30T23:59:59Z",
    },
    {
      id: "v-paused",
      code: "PAUSE10",
      name: "Mã đang tạm dừng",
      status: "PAUSED",
      is_active: false,
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: "2026-12-31T23:59:59Z",
    },
    {
      id: "v-deleted",
      code: "OLDDELETE",
      name: "Mã đã xóa",
      status: "DELETED",
      is_active: false,
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: "2026-12-31T23:59:59Z",
    },
    {
      id: "v-inactive-flag",
      code: "FLAGOFF",
      name: "Mã tắt bằng cờ is_active",
      status: "ACTIVE",
      is_active: false,
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: "2026-12-31T23:59:59Z",
    },
  ];

  test("resolveVoucherLifecycleStatus and resolveVoucherDisplayBadge classify every status accurately", () => {
    assert.equal(resolveVoucherLifecycleStatus(sampleVouchers[0], NOW_MS), "active");
    assert.deepEqual(resolveVoucherDisplayBadge(sampleVouchers[0], NOW_MS), {
      label: "Đang chạy",
      tone: "success",
    });

    assert.equal(resolveVoucherLifecycleStatus(sampleVouchers[1], NOW_MS), "scheduled");
    assert.deepEqual(resolveVoucherDisplayBadge(sampleVouchers[1], NOW_MS), {
      label: "Sắp chạy",
      tone: "info",
    });

    assert.equal(resolveVoucherLifecycleStatus(sampleVouchers[2], NOW_MS), "expired");
    assert.deepEqual(resolveVoucherDisplayBadge(sampleVouchers[2], NOW_MS), {
      label: "Đã hết hạn",
      tone: "neutral",
    });

    assert.equal(resolveVoucherLifecycleStatus(sampleVouchers[3], NOW_MS), "disabled");
    assert.deepEqual(resolveVoucherDisplayBadge(sampleVouchers[3], NOW_MS), {
      label: "Tạm dừng",
      tone: "attention",
    });

    assert.equal(resolveVoucherLifecycleStatus(sampleVouchers[4], NOW_MS), "disabled");
    assert.deepEqual(resolveVoucherDisplayBadge(sampleVouchers[4], NOW_MS), {
      label: "Đã xóa",
      tone: "critical",
    });

    assert.equal(resolveVoucherLifecycleStatus(sampleVouchers[5], NOW_MS), "disabled");
  });

  test("countSellerVouchersByStatus tallies all tabs accurately", () => {
    assert.deepEqual(countSellerVouchersByStatus(sampleVouchers, NOW_MS), {
      all: 6,
      active: 1,
      scheduled: 1,
      expired: 1,
      disabled: 3,
    });
  });

  test("filterSellerVouchers filters by each status tab and guarantees expired tab has no active vouchers", () => {
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, { status: "active", query: "", nowMs: NOW_MS }).map(
        (v) => v.code
      ),
      ["R2TEST20"]
    );
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, { status: "scheduled", query: "", nowMs: NOW_MS }).map(
        (v) => v.code
      ),
      ["TET2027"]
    );
    const expired = filterSellerVouchers(sampleVouchers, {
      status: "expired",
      query: "",
      nowMs: NOW_MS,
    });
    assert.deepEqual(
      expired.map((v) => v.code),
      ["BLACKFRI"]
    );
    assert.equal(
      expired.some((v) => v.code === "R2TEST20"),
      false,
      "Expired tab must never contain active vouchers"
    );
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, { status: "disabled", query: "", nowMs: NOW_MS }).map(
        (v) => v.code
      ),
      ["PAUSE10", "OLDDELETE", "FLAGOFF"]
    );
  });

  test("filterSellerVouchers searches case-insensitively and accent-insensitively across code and name (including đ/Đ)", () => {
    assert.equal(normalizeVietnameseSearchText("Ưu đãi đón Tết nguyên đán"), "uu dai don tet nguyen dan");
    assert.equal(normalizeVietnameseSearchText("ĐƠN ĐẦU TIÊN"), "don dau tien");

    // Exact criterion: typing "R2TEST" returns exactly 1 voucher
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, { status: "all", query: "R2TEST", nowMs: NOW_MS }).map(
        (v) => v.code
      ),
      ["R2TEST20"]
    );
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, { status: "all", query: "r2test", nowMs: NOW_MS }).map(
        (v) => v.code
      ),
      ["R2TEST20"]
    );

    // Search without accents matches Vietnamese accented name with đ
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, {
        status: "all",
        query: "don dau tien",
        nowMs: NOW_MS,
      }).map((v) => v.code),
      ["R2TEST20"]
    );

    // Search WITH accents matches Vietnamese accented name
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, {
        status: "all",
        query: "đón Tết",
        nowMs: NOW_MS,
      }).map((v) => v.code),
      ["TET2027"]
    );

    // Search without accents matches "đón Tết nguyên đán"
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, {
        status: "all",
        query: "don tet nguyen dan",
        nowMs: NOW_MS,
      }).map((v) => v.code),
      ["TET2027"]
    );

    // Combined status + query yields empty when status doesn't match
    assert.deepEqual(
      filterSellerVouchers(sampleVouchers, {
        status: "expired",
        query: "R2TEST",
        nowMs: NOW_MS,
      }),
      []
    );
  });

  test("parseVoucherFilterStatus and buildVoucherFilterSearchParams sync URL cleanly without clobbering other params", () => {
    assert.equal(parseVoucherFilterStatus(null), "all");
    assert.equal(parseVoucherFilterStatus("bogus"), "all");
    assert.equal(parseVoucherFilterStatus("EXPIRED"), "expired");
    assert.equal(parseVoucherFilterStatus("scheduled"), "scheduled");

    assert.equal(
      buildVoucherFilterSearchParams("tab=vouchers", { status: "expired", query: "R2TEST" }),
      "tab=vouchers&voucher_status=expired&voucher_q=R2TEST"
    );
    assert.equal(
      buildVoucherFilterSearchParams("tab=vouchers&voucher_status=expired&voucher_q=R2TEST", {
        status: "all",
        query: "  ",
      }),
      "tab=vouchers"
    );
  });
});
