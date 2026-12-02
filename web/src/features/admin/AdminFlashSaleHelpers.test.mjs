// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminFlashSaleHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FLASH_SALE_AUTO_REFRESH_INTERVAL_MS,
  buildAdminVoucherCreatePayload,
  buildAdminVoucherUpdatePayload,
  buildFlashSaleWindowSummary,
  buildPlatformVouchersSummary,
  canEndFlashSaleEarly,
  collectPaginatedFlashSaleItems,
  computeFlashDiscountPercent,
  createLatestRequestGuard,
  enrichFlashSaleItemsWithSkuCatalog,
  formatFlashSaleItemsNotice,
  getFlashSaleWindowMeta,
  hasLivePromotionCampaign,
  loadAdminFlashSaleItems,
  loadAdminFlashSaleWindows,
  mergeFlashSaleItems,
  resolveVoucherSubmitTimestamp,
  validateApproveFlashSaleItemInput,
  validateCreateFlashSaleInput,
  validateFlashSaleItemStatusFilter,
} from "./AdminFlashSaleHelpers.ts";
import {
  MAX_VOUCHER_INT32,
  validateAdminVoucherInput,
  validateAdminVoucherUpdateInput,
} from "./adminComplaintsTypes.ts";
import { isoToVnLocalInput, localVnInputToIso } from "./adminMeta.ts";

const WEB_SRC = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("validateCreateFlashSaleInput validates min_discount_percent, category_ids, and window bounds", () => {
  const ok = validateCreateFlashSaleInput({
    name: "Flash sale trưa 12h",
    starts_at: "2026-11-26T05:00:00Z",
    ends_at: "2026-11-26T07:00:00Z",
    min_discount_percent: 15,
    category_ids: ["cat-1", "cat-2", "cat-1"],
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.min_discount_percent, 15);
    assert.deepEqual(ok.value.category_ids, ["cat-1", "cat-2"]);
  }

  const tooHighDiscount = validateCreateFlashSaleInput({
    name: "Giảm quá trần",
    starts_at: "2026-11-26T05:00:00Z",
    ends_at: "2026-11-26T07:00:00Z",
    min_discount_percent: 95,
  });
  assert.equal(tooHighDiscount.ok, false);
  if (!tooHighDiscount.ok) assert.equal(tooHighDiscount.code, "INVALID_MIN_DISCOUNT");

  const floatDiscount = validateCreateFlashSaleInput({
    name: "Giảm số lẻ",
    starts_at: "2026-11-26T05:00:00Z",
    ends_at: "2026-11-26T07:00:00Z",
    min_discount_percent: 12.5,
  });
  assert.equal(floatDiscount.ok, false);

  const badCatId = validateCreateFlashSaleInput({
    name: "Danh mục độc hại",
    starts_at: "2026-11-26T05:00:00Z",
    ends_at: "2026-11-26T07:00:00Z",
    category_ids: ["../etc/passwd"],
  });
  assert.equal(badCatId.ok, false);
  if (!badCatId.ok) assert.equal(badCatId.code, "INVALID_CATEGORY_IDS");

  const invertedWindow = validateCreateFlashSaleInput({
    name: "Sai khung giờ",
    starts_at: "2026-11-26T08:00:00Z",
    ends_at: "2026-11-26T07:00:00Z",
  });
  assert.equal(invertedWindow.ok, false);
});

test("getFlashSaleWindowMeta and canEndFlashSaleEarly respect explicit ENDED status over timestamps", () => {
  const now = Date.parse("2026-11-26T06:00:00Z");

  const endedEarly = {
    status: "ENDED",
    starts_at: "2026-11-26T05:00:00Z",
    ends_at: "2026-11-26T09:00:00Z",
  };
  assert.equal(getFlashSaleWindowMeta(endedEarly, now).state, "ENDED");
  assert.equal(canEndFlashSaleEarly(endedEarly, now), false);

  const activeWindow = {
    status: "ACTIVE",
    starts_at: "2026-11-26T05:00:00Z",
    ends_at: "2026-11-26T09:00:00Z",
  };
  assert.equal(getFlashSaleWindowMeta(activeWindow, now).state, "ACTIVE");
  assert.equal(canEndFlashSaleEarly(activeWindow, now), true);

  const upcomingWindow = {
    starts_at: "2026-11-26T08:00:00Z",
    ends_at: "2026-11-26T10:00:00Z",
  };
  assert.equal(getFlashSaleWindowMeta(upcomingWindow, now).state, "UPCOMING");
  assert.equal(canEndFlashSaleEarly(upcomingWindow, now), true);

  assert.equal(computeFlashDiscountPercent(200000, 150000), 25);
  assert.equal(computeFlashDiscountPercent(100000, 100000), null);
  assert.equal(computeFlashDiscountPercent(undefined, 90000), null);
});

test("validateApproveFlashSaleItemInput requires a real boolean approve and route does not coerce Boolean(raw.approve)", () => {
  const approved = validateApproveFlashSaleItemInput({ approve: true });
  assert.deepEqual(approved, { ok: true, value: { approve: true, reason: "" } });

  const rejected = validateApproveFlashSaleItemInput({
    approve: false,
    reason: "  Chưa đạt mức giảm  ",
  });
  assert.deepEqual(rejected, {
    ok: true,
    value: { approve: false, reason: "Chưa đạt mức giảm" },
  });

  for (const bad of [
    {},
    { approve: undefined },
    { approve: null },
    { approve: "true" },
    { approve: "false" },
    { approve: 1 },
    { approve: 0 },
    null,
    [],
  ]) {
    const res = validateApproveFlashSaleItemInput(bad);
    assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(bad)}`);
    if (!res.ok) assert.equal(res.code, "INVALID_ARGUMENT");
  }

  const routeSrc = readFileSync(
    resolve(WEB_SRC, "app/api/admin/flash-sale-items/[id]/approve/route.ts"),
    "utf8"
  );
  assert.equal(
    routeSrc.includes("Boolean(raw.approve)"),
    false,
    "approve route must not coerce raw.approve with Boolean()"
  );
  const validatePos = routeSrc.indexOf("validateApproveFlashSaleItemInput");
  const gwPos = routeSrc.indexOf("await gw<");
  assert.ok(
    validatePos > 0 && gwPos > validatePos,
    "approve route must validate input before calling gateway"
  );
});

test("mergeFlashSaleItems attaches PENDING and REJECTED items from ListFlashSaleItems alongside APPROVED items without duplicates", () => {
  // Real gateway JSON shape from GET /api/v1/admin/flash-sales (attachApprovedFlashItems -> APPROVED only)
  const flashSales = [
    {
      id: "fs-1",
      name: "Flash sale 12h",
      starts_at: "2026-11-26T05:00:00Z",
      ends_at: "2026-11-26T07:00:00Z",
      status: "UPCOMING",
      min_discount_percent: 15,
      category_ids: [],
      items: [
        {
          id: "fsi-approved",
          flash_sale_id: "fs-1",
          shop_id: "shop-1",
          sku_id: "sku-1",
          flash_price_vnd: 149000,
          original_price_vnd: 200000,
          total_slots: 20,
          remaining_slots: 20,
          per_user_limit: 2,
          status: "APPROVED",
          rejection_reason: "",
          created_at: "2026-11-25T10:00:00Z",
        },
      ],
    },
    {
      id: "fs-2",
      name: "Flash sale 20h",
      starts_at: "2026-11-26T13:00:00Z",
      ends_at: "2026-11-26T15:00:00Z",
      status: "UPCOMING",
      min_discount_percent: 10,
      category_ids: [],
      items: [],
    },
  ];

  // Real gateway JSON shape from GET /api/v1/admin/flash-sale-items (all statuses)
  const allItems = [
    {
      id: "fsi-pending",
      flash_sale_id: "fs-1",
      shop_id: "shop-2",
      sku_id: "sku-2",
      flash_price_vnd: 99000,
      original_price_vnd: 150000,
      total_slots: 10,
      remaining_slots: 10,
      per_user_limit: 1,
      status: "PENDING",
      rejection_reason: "",
      created_at: "2026-11-25T12:00:00Z",
    },
    {
      id: "fsi-rejected",
      flash_sale_id: "fs-2",
      shop_id: "shop-3",
      sku_id: "sku-3",
      flash_price_vnd: 180000,
      original_price_vnd: 190000,
      total_slots: 5,
      remaining_slots: 5,
      per_user_limit: 1,
      status: "REJECTED",
      rejection_reason: "Chưa đạt mức giảm tối thiểu",
      created_at: "2026-11-25T11:00:00Z",
    },
    {
      id: "fsi-approved",
      flash_sale_id: "fs-1",
      shop_id: "shop-1",
      sku_id: "sku-1",
      flash_price_vnd: 149000,
      original_price_vnd: 200000,
      total_slots: 20,
      remaining_slots: 18,
      per_user_limit: 2,
      status: "APPROVED",
      rejection_reason: "",
      created_at: "2026-11-25T10:00:00Z",
    },
    {
      id: "fsi-other-window",
      flash_sale_id: "fs-999",
      shop_id: "shop-9",
      sku_id: "sku-9",
      flash_price_vnd: 50000,
      total_slots: 5,
      remaining_slots: 5,
      per_user_limit: 1,
      status: "PENDING",
      rejection_reason: "",
    },
  ];

  const merged = mergeFlashSaleItems(flashSales, allItems);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].items.length, 2);
  assert.deepEqual(
    merged[0].items.map((it) => it.id),
    ["fsi-pending", "fsi-approved"]
  );
  assert.equal(merged[0].items.find((it) => it.id === "fsi-approved")?.remaining_slots, 18);
  assert.equal(merged[1].items.length, 1);
  assert.equal(merged[1].items[0].status, "REJECTED");
  assert.equal(merged[1].items[0].rejection_reason, "Chưa đạt mức giảm tối thiểu");
});

test("collectPaginatedFlashSaleItems loads multiple pages and validateFlashSaleItemStatusFilter guards query values", async () => {
  const seenPages = [];
  const collected = await collectPaginatedFlashSaleItems(
    async (page, pageSize) => {
      seenPages.push([page, pageSize]);
      if (page === 1) {
        return { items: [{ id: "a" }, { id: "b" }], page: 1, page_size: 2, total: 3 };
      }
      return { items: [{ id: "c" }], page: 2, page_size: 2, total: 3 };
    },
    { pageSize: 2, maxPages: 5 }
  );

  assert.deepEqual(seenPages, [
    [1, 2],
    [2, 2],
  ]);
  assert.deepEqual(
    collected.map((x) => x.id),
    ["a", "b", "c"]
  );

  assert.equal(validateFlashSaleItemStatusFilter(""), "");
  assert.equal(validateFlashSaleItemStatusFilter("pending"), "PENDING");
  assert.equal(validateFlashSaleItemStatusFilter("APPROVED"), "APPROVED");
  assert.equal(validateFlashSaleItemStatusFilter("rejected"), "REJECTED");
  assert.equal(validateFlashSaleItemStatusFilter("UNKNOWN"), null);
});

test("admin flash-sale BFF, SSR page, and client wire GET /flash-sale-items and mergeFlashSaleItems", () => {
  const bffSrc = readFileSync(resolve(WEB_SRC, "app/api/admin/flash-sale-items/route.ts"), "utf8");
  assert.ok(bffSrc.includes('assertCapability("flash_sales.read")'));
  assert.ok(bffSrc.includes('"/api/v1/admin/flash-sale-items"'));

  const pageSrc = readFileSync(resolve(WEB_SRC, "app/(admin)/admin/flash-sale/page.tsx"), "utf8");
  assert.ok(pageSrc.includes("/api/v1/admin/flash-sale-items"));
  assert.ok(pageSrc.includes("mergeFlashSaleItems"));
  assert.ok(pageSrc.includes("loadAdminFlashSaleItems"));
  assert.equal(
    pageSrc.includes("loadError={flashSalesRes.error ?? flashItemsRes.error}"),
    false,
    "page.tsx must not merge flash-sale-items sub-fetch error into full-page loadError"
  );
  assert.ok(pageSrc.includes("initialItemsError={flashItemsRes.error}"));

  const clientSrc = readFileSync(
    resolve(WEB_SRC, "app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx"),
    "utf8"
  );
  assert.ok(clientSrc.includes("/api/admin/flash-sale-items"));
  assert.ok(clientSrc.includes("mergeFlashSaleItems"));
  assert.ok(clientSrc.includes("loadAdminFlashSaleItems"));
  assert.ok(clientSrc.includes("Promise.allSettled"));
});

test("loadAdminFlashSaleItems fetches all status=PENDING pages separately, reports unloaded count, and isolates sub-fetch errors", async () => {
  // Real gateway JSON response shape from GET /api/v1/admin/flash-sale-items:
  // { items: FlashSaleItemDTO[], page, page_size, total } ordered created_at DESC.
  const makeItem = (id, status, flashSaleId = "fs-1") => ({
    id,
    flash_sale_id: flashSaleId,
    shop_id: "shop-1",
    sku_id: `sku-${id}`,
    flash_price_vnd: 99000,
    original_price_vnd: 150000,
    total_slots: 10,
    remaining_slots: 10,
    per_user_limit: 1,
    status,
    rejection_reason: "",
    created_at: "2026-11-25T10:00:00Z",
  });

  // 12 total items: 4 APPROVED (recent) + 5 PENDING across 3 pages (pageSize=2) + 3 REJECTED (older).
  // With allMaxPages=2 (4 items max), older PENDING items are pushed past page 2 of global list,
  // but separate status=PENDING query must load ALL 5 PENDING items.
  const allDb = [
    makeItem("a-1", "APPROVED"),
    makeItem("a-2", "APPROVED"),
    makeItem("a-3", "APPROVED"),
    makeItem("p-1", "PENDING"),
    makeItem("r-1", "REJECTED"),
    makeItem("r-2", "REJECTED"),
    makeItem("r-3", "REJECTED"),
    makeItem("p-2", "PENDING"),
    makeItem("p-3", "PENDING"),
    makeItem("p-4", "PENDING"),
    makeItem("p-5", "PENDING"),
    makeItem("a-4", "APPROVED"),
  ];
  const pendingDb = allDb.filter((it) => it.status === "PENDING");
  const queries = [];

  const loaded = await loadAdminFlashSaleItems(
    async ({ status, page, pageSize }) => {
      queries.push({ status: status ?? "", page, pageSize });
      const src = status === "PENDING" ? pendingDb : allDb;
      const start = (page - 1) * pageSize;
      return {
        items: src.slice(start, start + pageSize),
        page,
        page_size: pageSize,
        total: src.length,
      };
    },
    { pageSize: 2, allMaxPages: 2, pendingMaxPages: 10 }
  );

  assert.equal(loaded.error, null);
  assert.ok(queries.some((q) => q.status === "PENDING" && q.page === 3));
  for (const id of ["p-1", "p-2", "p-3", "p-4", "p-5"]) {
    assert.ok(
      loaded.items.some((it) => it.id === id),
      `expected older PENDING item ${id} to be loaded`
    );
  }
  // 5 unique PENDING + 3 recent APPROVED = 8 unique items out of 12 total -> 4 unloaded
  assert.equal(loaded.items.length, 8);
  assert.equal(loaded.meta.totalCount, 12);
  assert.equal(loaded.meta.loadedCount, 8);
  assert.equal(loaded.meta.unloadedCount, 4);
  assert.equal(loaded.meta.pendingUnloadedCount, 0);
  const notice = formatFlashSaleItemsNotice(loaded.meta);
  assert.ok(notice && notice.includes("4"));
  assert.equal(
    formatFlashSaleItemsNotice({
      loadedCount: 5,
      totalCount: 5,
      unloadedCount: 0,
      pendingUnloadedCount: 0,
    }),
    null
  );

  // Partial failure: global list fails while status=PENDING succeeds -> keep PENDING items + local warning
  const partial = await loadAdminFlashSaleItems(
    async ({ status, page, pageSize }) => {
      if (!status) throw new Error("promotion temporarily unavailable");
      const start = (page - 1) * pageSize;
      return {
        items: pendingDb.slice(start, start + pageSize),
        page,
        page_size: pageSize,
        total: pendingDb.length,
      };
    },
    { pageSize: 2, allMaxPages: 2, pendingMaxPages: 10 }
  );
  assert.equal(partial.items.length, 5);
  assert.ok(partial.error && partial.error.length > 0);

  // Full failure: both fail -> empty list + local error (never throws)
  const failed = await loadAdminFlashSaleItems(async () => {
    throw new Error("503");
  });
  assert.deepEqual(failed.items, []);
  assert.ok(failed.error && failed.error.length > 0);
});

test("UC-A07: admin platform voucher create/update validation, VN datetime round-trip, and UI wiring", () => {
  // Valid FIXED platform voucher
  const okCreate = validateAdminVoucherInput({
    code: "san20k",
    name: "Giảm 20k toàn nền tảng",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 20_000,
    min_order_vnd: 100_000,
    quota: 500,
    per_user_limit: 2,
    budget_vnd: 10_000_000,
    starts_at: "2026-12-03T05:00:00.000Z",
    ends_at: "2026-12-10T16:59:00.000Z",
  });
  assert.equal(okCreate.ok, true);
  if (okCreate.ok) {
    assert.equal(okCreate.value.code, "SAN20K");
    assert.equal(okCreate.value.value_vnd, 20_000);
  }

  // Rejects float VND, zero quota, inverted window, and per_user_limit > quota
  assert.equal(
    validateAdminVoucherInput({
      code: "BADFLOAT",
      name: "Sai số thực",
      scope: "PLATFORM",
      discount_type: "FIXED",
      value_vnd: 19999.5,
      quota: 10,
      starts_at: "2026-12-03T05:00:00Z",
      ends_at: "2026-12-05T05:00:00Z",
    }).ok,
    false
  );
  assert.equal(
    validateAdminVoucherInput({
      code: "ZEROQUOTA",
      name: "Quota bằng 0",
      scope: "FREESHIP",
      discount_type: "FIXED",
      value_vnd: 15_000,
      quota: 0,
      starts_at: "2026-12-03T05:00:00Z",
      ends_at: "2026-12-05T05:00:00Z",
    }).ok,
    false
  );
  assert.equal(
    validateAdminVoucherInput({
      code: "BADWIN",
      name: "Sai khung giờ",
      scope: "PLATFORM",
      discount_type: "PERCENT",
      discount_percent: 10,
      max_discount_vnd: 50_000,
      quota: 20,
      starts_at: "2026-12-10T05:00:00Z",
      ends_at: "2026-12-03T05:00:00Z",
    }).ok,
    false
  );

  // Update validator: full edit on unused voucher + restricted edit on used voucher
  const okUpdateFull = validateAdminVoucherUpdateInput({
    name: "Cập nhật tên mới",
    discount_type: "PERCENT",
    discount_percent: 15,
    max_discount_vnd: 40_000,
    min_order_vnd: 150_000,
    quota: 200,
    per_user_limit: 1,
    budget_vnd: 8_000_000,
    starts_at: "2026-12-03T05:00:00Z",
    ends_at: "2026-12-15T05:00:00Z",
  });
  assert.equal(okUpdateFull.ok, true);

  const okUpdateUsed = validateAdminVoucherUpdateInput(
    {
      name: "Gia hạn đợt cuối năm",
      quota: 600,
      budget_vnd: 12_000_000,
      ends_at: "2026-12-20T05:00:00Z",
    },
    { existingStartsAt: "2026-12-03T05:00:00Z", minQuota: 500, minBudgetVnd: 10_000_000 }
  );
  assert.equal(okUpdateUsed.ok, true);

  const badQuotaShrink = validateAdminVoucherUpdateInput(
    {
      name: "Giảm quota trái phép",
      quota: 400,
      budget_vnd: 10_000_000,
      ends_at: "2026-12-20T05:00:00Z",
    },
    { existingStartsAt: "2026-12-03T05:00:00Z", minQuota: 500 }
  );
  assert.equal(badQuotaShrink.ok, false);

  // VN datetime-local round-trip
  const localStr = "2026-12-05T14:30";
  const iso = localVnInputToIso(localStr);
  assert.equal(iso, "2026-12-05T07:30:00.000Z");
  assert.equal(isoToVnLocalInput(iso), localStr);
});

test("UC-A07 B5: live campaign detection, >=30s auto-refresh interval, and post-campaign summaries", () => {
  assert.ok(FLASH_SALE_AUTO_REFRESH_INTERVAL_MS >= 30_000);

  const nowMs = Date.parse("2026-12-02T05:00:00Z");
  const liveWindow = {
    id: "fs-live",
    status: "ACTIVE",
    starts_at: "2026-12-02T04:00:00Z",
    ends_at: "2026-12-02T06:00:00Z",
  };
  const endedWindow = {
    id: "fs-ended",
    status: "ENDED",
    starts_at: "2026-12-01T04:00:00Z",
    ends_at: "2026-12-01T06:00:00Z",
  };
  const liveVoucher = {
    scope: "PLATFORM",
    status: "ACTIVE",
    is_active: true,
    starts_at: "2026-12-01T00:00:00Z",
    ends_at: "2026-12-10T00:00:00Z",
    used_count: 15,
    quota: 100,
    used_budget_vnd: 450_000,
    budget_vnd: 5_000_000,
  };
  const pausedVoucher = {
    ...liveVoucher,
    status: "PAUSED",
    is_active: false,
  };
  const endedVoucher = {
    scope: "FREESHIP",
    status: "ACTIVE",
    is_active: true,
    starts_at: "2026-11-01T00:00:00Z",
    ends_at: "2026-11-30T00:00:00Z",
    used_count: 40,
    quota: 50,
    used_budget_vnd: 1_200_000,
    budget_vnd: 0,
  };

  assert.equal(hasLivePromotionCampaign([liveWindow], [], nowMs), true);
  assert.equal(hasLivePromotionCampaign([endedWindow], [liveVoucher], nowMs), true);
  assert.equal(
    hasLivePromotionCampaign([endedWindow], [pausedVoucher, endedVoucher], nowMs),
    false
  );
  assert.equal(hasLivePromotionCampaign([], [], nowMs), false);

  const winSummary = buildFlashSaleWindowSummary({
    items: [
      {
        shop_id: "shop-1",
        status: "APPROVED",
        total_slots: 20,
        remaining_slots: 5,
        flash_price_vnd: 100_000,
      },
      {
        shop_id: "shop-2",
        status: "APPROVED",
        total_slots: 30,
        remaining_slots: 20,
        flash_price_vnd: 200_000,
      },
      {
        shop_id: "shop-1",
        status: "PENDING",
        total_slots: 10,
        remaining_slots: 10,
        flash_price_vnd: 50_000,
      },
      {
        shop_id: "shop-3",
        status: "REJECTED",
        total_slots: 5,
        remaining_slots: 5,
        flash_price_vnd: 50_000,
      },
    ],
  });
  assert.deepEqual(winSummary, {
    approvedItemCount: 2,
    pendingItemCount: 1,
    rejectedItemCount: 1,
    participatingShopCount: 2,
    totalApprovedSlots: 50,
    soldSlots: 25,
    remainingSlots: 25,
    sellThroughPercent: 50,
    estimatedSalesVnd: 15 * 100_000 + 10 * 200_000,
  });

  const voucherSummary = buildPlatformVouchersSummary([liveVoucher, endedVoucher], nowMs);
  assert.deepEqual(voucherSummary, {
    totalCount: 2,
    liveCount: 1,
    endedCount: 1,
    totalUsedCount: 55,
    totalQuota: 150,
    totalUsedBudgetVnd: 1_650_000,
    totalCappedBudgetVnd: 5_000_000,
    hasUnlimitedBudgetVoucher: true,
  });
});

test("Review #2/#7/#11: used voucher edit rules, FIXED max_discount_vnd=0, and int32 quota/per_user_limit caps", () => {
  // #2 (c): used voucher with finite budget cap (> 0) must reject lowering budget_vnd to 0
  const dropBudgetToZero = validateAdminVoucherUpdateInput(
    {
      name: "Hạ ngân sách về 0",
      quota: 500,
      budget_vnd: 0,
      ends_at: "2026-12-20T05:00:00Z",
    },
    {
      existingStartsAt: "2026-12-03T05:00:00Z",
      isUsed: true,
      minQuota: 500,
      minBudgetVnd: 10_000_000,
      minEndsAt: "2026-12-10T16:59:59.999Z",
    }
  );
  assert.equal(dropBudgetToZero.ok, false);
  if (!dropBudgetToZero.ok) assert.equal(dropBudgetToZero.code, "INVALID_BUDGET_VND");

  // #2 (b): used voucher with unlimited budget (budget_vnd === 0) must reject adding a finite cap (> 0)
  const addCapToUnlimited = validateAdminVoucherUpdateInput(
    {
      name: "Thêm trần cho mã không giới hạn",
      quota: 500,
      budget_vnd: 5_000_000,
      ends_at: "2026-12-20T05:00:00Z",
    },
    {
      existingStartsAt: "2026-12-03T05:00:00Z",
      isUsed: true,
      minQuota: 500,
      minBudgetVnd: 0,
      minEndsAt: "2026-12-10T16:59:59.999Z",
    }
  );
  assert.equal(addCapToUnlimited.ok, false);
  if (!addCapToUnlimited.ok) assert.equal(addCapToUnlimited.code, "INVALID_BUDGET_VND");

  // #2 (b) allowed: used voucher with unlimited budget keeping budget_vnd === 0 succeeds
  const keepUnlimited = validateAdminVoucherUpdateInput(
    {
      name: "Giữ không giới hạn",
      quota: 600,
      budget_vnd: 0,
      ends_at: "2026-12-10T16:59:59.123456Z",
    },
    {
      existingStartsAt: "2026-12-03T05:00:00Z",
      isUsed: true,
      minQuota: 500,
      minBudgetVnd: 0,
      minEndsAt: "2026-12-10T16:59:59.123456Z",
    }
  );
  assert.equal(keepUnlimited.ok, true);
  if (keepUnlimited.ok) {
    // Must preserve exact RFC3339Nano ends_at verbatim so backend does not see truncation
    assert.equal(keepUnlimited.value.ends_at, "2026-12-10T16:59:59.123456Z");
  }

  // #2 (a): shortening ends_at (including minute-truncating :59.999Z -> :00.000Z) must be rejected
  const shortenEndsAt = validateAdminVoucherUpdateInput(
    {
      name: "Rút ngắn do cắt giây",
      quota: 500,
      budget_vnd: 10_000_000,
      ends_at: "2026-12-10T16:59:00.000Z",
    },
    {
      existingStartsAt: "2026-12-03T05:00:00Z",
      isUsed: true,
      minQuota: 500,
      minBudgetVnd: 10_000_000,
      minEndsAt: "2026-12-10T16:59:59.999Z",
    }
  );
  assert.equal(shortenEndsAt.ok, false);
  if (!shortenEndsAt.ok) assert.equal(shortenEndsAt.code, "INVALID_VOUCHER_WINDOW");

  // #7: FIXED create/update always normalizes max_discount_vnd to 0 and ignores hidden field values
  const fixedCreateWithStaleMax = validateAdminVoucherInput({
    code: "FIXEDZERO",
    name: "Giảm thẳng 20k",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 20_000,
    max_discount_vnd: 50_000,
    quota: 100,
    per_user_limit: 1,
    budget_vnd: 0,
    starts_at: "2026-12-03T05:00:00Z",
    ends_at: "2026-12-10T05:00:00Z",
  });
  assert.equal(fixedCreateWithStaleMax.ok, true);
  if (fixedCreateWithStaleMax.ok) {
    assert.equal(fixedCreateWithStaleMax.value.max_discount_vnd, 0);
  }

  const fixedCreateWithNaNMax = validateAdminVoucherInput({
    code: "FIXEDNAN",
    name: "Giảm thẳng ẩn max",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 20_000,
    max_discount_vnd: Number.NaN,
    quota: 100,
    per_user_limit: 1,
    budget_vnd: 0,
    starts_at: "2026-12-03T05:00:00Z",
    ends_at: "2026-12-10T05:00:00Z",
  });
  assert.equal(fixedCreateWithNaNMax.ok, true);
  if (fixedCreateWithNaNMax.ok) {
    assert.equal(fixedCreateWithNaNMax.value.max_discount_vnd, 0);
  }

  const fixedUpdateWithStaleMax = validateAdminVoucherUpdateInput({
    name: "Sửa giảm thẳng",
    discount_type: "FIXED",
    value_vnd: 25_000,
    max_discount_vnd: 50_000,
    min_order_vnd: 0,
    quota: 100,
    per_user_limit: 1,
    budget_vnd: 0,
    starts_at: "2026-12-03T05:00:00Z",
    ends_at: "2026-12-10T05:00:00Z",
  });
  assert.equal(fixedUpdateWithStaleMax.ok, true);
  if (fixedUpdateWithStaleMax.ok) {
    assert.equal(fixedUpdateWithStaleMax.value.max_discount_vnd, 0);
  }

  // #11: quota and per_user_limit must not exceed int32 max (2_147_483_647)
  const maxInt32 = 2_147_483_647;
  const okMaxInt32Create = validateAdminVoucherInput({
    code: "MAXINT32",
    name: "Giới hạn int32 hợp lệ",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 10_000,
    quota: maxInt32,
    per_user_limit: maxInt32,
    starts_at: "2026-12-03T05:00:00Z",
    ends_at: "2026-12-10T05:00:00Z",
  });
  assert.equal(okMaxInt32Create.ok, true);

  const overflowQuotaCreate = validateAdminVoucherInput({
    code: "OVERQUOTA",
    name: "Quota tràn int32",
    scope: "PLATFORM",
    discount_type: "FIXED",
    value_vnd: 10_000,
    quota: maxInt32 + 1,
    per_user_limit: 1,
    starts_at: "2026-12-03T05:00:00Z",
    ends_at: "2026-12-10T05:00:00Z",
  });
  assert.equal(overflowQuotaCreate.ok, false);
  if (!overflowQuotaCreate.ok) assert.equal(overflowQuotaCreate.code, "INVALID_QUOTA");

  const overflowQuotaUpdate = validateAdminVoucherUpdateInput({
    name: "Quota tràn int32 khi sửa",
    quota: maxInt32 + 1,
    budget_vnd: 0,
    ends_at: "2026-12-10T05:00:00Z",
  });
  assert.equal(overflowQuotaUpdate.ok, false);
  if (!overflowQuotaUpdate.ok) assert.equal(overflowQuotaUpdate.code, "INVALID_QUOTA");

  const overflowPerUserUpdate = validateAdminVoucherUpdateInput({
    name: "Per-user tràn int32 khi sửa",
    quota: 100,
    per_user_limit: maxInt32 + 1,
    budget_vnd: 0,
    ends_at: "2026-12-10T05:00:00Z",
  });
  assert.equal(overflowPerUserUpdate.ok, false);
  if (!overflowPerUserUpdate.ok) {
    assert.equal(overflowPerUserUpdate.code, "INVALID_PER_USER_LIMIT");
  }

  assert.equal(MAX_VOUCHER_INT32, 2_147_483_647);

  // #2 (a) + Review3 #1 form helper: unchanged endLocal omits ends_at (returns undefined)
  const originalEnds = "2026-12-31T16:59:59Z";
  assert.equal(
    resolveVoucherSubmitTimestamp(isoToVnLocalInput(originalEnds), originalEnds),
    undefined
  );
  // Changed endLocal converts via localVnInputToIso
  assert.equal(
    resolveVoucherSubmitTimestamp("2027-01-01T23:59", originalEnds),
    "2027-01-01T16:59:00.000Z"
  );

  // #7 form helper: FIXED create & unused update ALWAYS send max_discount_vnd: 0 even if hidden field has dirty text
  const createFixedPayload = buildAdminVoucherCreatePayload({
    code: "fix20k",
    name: "Giảm 20k",
    scope: "PLATFORM",
    discountType: "FIXED",
    valueVnd: "20000",
    discountPercent: "10",
    maxDiscountVnd: "abc-dirty-hidden",
    minOrderVnd: "0",
    quota: "100",
    perUserLimit: "1",
    budgetVnd: "0",
    startLocal: "2026-12-03T12:00",
    endLocal: "2026-12-10T23:59",
  });
  assert.equal(createFixedPayload.max_discount_vnd, 0);
  assert.equal(validateAdminVoucherInput(createFixedPayload).ok, true);

  const unusedEditFixedPayload = buildAdminVoucherUpdatePayload(
    {
      code: "FIX20K",
      name: "Sửa giảm 20k",
      scope: "PLATFORM",
      discountType: "FIXED",
      valueVnd: "25000",
      discountPercent: "10",
      maxDiscountVnd: "-999",
      minOrderVnd: "0",
      quota: "150",
      perUserLimit: "1",
      budgetVnd: "0",
      startLocal: isoToVnLocalInput("2026-12-03T05:00:45Z"),
      endLocal: isoToVnLocalInput(originalEnds),
    },
    {
      used_count: 0,
      budget_vnd: 0,
      starts_at: "2026-12-03T05:00:45Z",
      ends_at: originalEnds,
    }
  );
  assert.equal(unusedEditFixedPayload.max_discount_vnd, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(unusedEditFixedPayload, "starts_at"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(unusedEditFixedPayload, "ends_at"), false);
  assert.equal(validateAdminVoucherUpdateInput(unusedEditFixedPayload).ok, true);

  // #2 (a)+(b) form helper: used unlimited voucher locks budget_vnd to 0 and omits unchanged ends_at
  const usedUnlimitedPayload = buildAdminVoucherUpdatePayload(
    {
      code: "USEDUNLIM",
      name: "Đổi tên mã đã dùng",
      scope: "PLATFORM",
      discountType: "FIXED",
      valueVnd: "20000",
      discountPercent: "0",
      maxDiscountVnd: "50000",
      minOrderVnd: "0",
      quota: "200",
      perUserLimit: "1",
      budgetVnd: "9999999",
      startLocal: isoToVnLocalInput("2026-12-03T05:00:00Z"),
      endLocal: isoToVnLocalInput(originalEnds),
    },
    {
      used_count: 5,
      budget_vnd: 0,
      starts_at: "2026-12-03T05:00:00Z",
      ends_at: originalEnds,
    }
  );
  assert.equal(usedUnlimitedPayload.budget_vnd, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(usedUnlimitedPayload, "ends_at"), false);
  const usedCheck = validateAdminVoucherUpdateInput(usedUnlimitedPayload, {
    existingStartsAt: "2026-12-03T05:00:00Z",
    existingEndsAt: originalEnds,
    isUsed: true,
    minQuota: 100,
    minBudgetVnd: 0,
    minEndsAt: originalEnds,
  });
  assert.equal(usedCheck.ok, true);
});

test("Review3 #1 & #8: omit unchanged starts_at/ends_at on voucher update and guard reloadFlashSales against stale responses", async () => {
  // #1: gateway formats timestamps as RFC3339 (no sub-seconds), so editing a used voucher
  // without changing endLocal MUST omit ends_at and starts_at completely from payload + validated output.
  const gatewayTruncatedEnds = "2027-01-01T10:15:30Z";
  const usedUnchangedTimePayload = buildAdminVoucherUpdatePayload(
    {
      code: "SEED20K",
      name: "Đổi tên và tăng lượt",
      scope: "PLATFORM",
      discountType: "FIXED",
      valueVnd: "20000",
      discountPercent: "0",
      maxDiscountVnd: "0",
      minOrderVnd: "0",
      quota: "300",
      perUserLimit: "1",
      budgetVnd: "10000000",
      startLocal: isoToVnLocalInput("2026-12-01T00:00:00Z"),
      endLocal: isoToVnLocalInput(gatewayTruncatedEnds),
    },
    {
      used_count: 3,
      budget_vnd: 10_000_000,
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: gatewayTruncatedEnds,
    }
  );
  assert.equal(Object.prototype.hasOwnProperty.call(usedUnchangedTimePayload, "ends_at"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(usedUnchangedTimePayload, "starts_at"), false);

  const bffChecked = validateAdminVoucherUpdateInput(usedUnchangedTimePayload);
  assert.equal(bffChecked.ok, true);
  if (bffChecked.ok) {
    assert.equal(Object.prototype.hasOwnProperty.call(bffChecked.value, "ends_at"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(bffChecked.value, "starts_at"), false);
    const serialized = JSON.parse(JSON.stringify(bffChecked.value));
    assert.equal("ends_at" in serialized, false);
    assert.equal("starts_at" in serialized, false);
  }

  // #1: explicitly changing endLocal includes converted ends_at
  const usedExtendedPayload = buildAdminVoucherUpdatePayload(
    {
      code: "SEED20K",
      name: "Gia hạn kết thúc",
      scope: "PLATFORM",
      discountType: "FIXED",
      valueVnd: "20000",
      discountPercent: "0",
      maxDiscountVnd: "0",
      minOrderVnd: "0",
      quota: "300",
      perUserLimit: "1",
      budgetVnd: "10000000",
      startLocal: isoToVnLocalInput("2026-12-01T00:00:00Z"),
      endLocal: "2027-01-05T23:59",
    },
    {
      used_count: 3,
      budget_vnd: 10_000_000,
      starts_at: "2026-12-01T00:00:00Z",
      ends_at: gatewayTruncatedEnds,
    }
  );
  assert.equal(usedExtendedPayload.ends_at, "2027-01-05T16:59:00.000Z");
  const extendedCheck = validateAdminVoucherUpdateInput(usedExtendedPayload, {
    existingStartsAt: "2026-12-01T00:00:00Z",
    existingEndsAt: gatewayTruncatedEnds,
    isUsed: true,
    minQuota: 100,
    minBudgetVnd: 10_000_000,
    minEndsAt: gatewayTruncatedEnds,
  });
  assert.equal(extendedCheck.ok, true);
  if (extendedCheck.ok) {
    assert.equal(extendedCheck.value.ends_at, "2027-01-05T16:59:00.000Z");
  }

  // #1: moving starts_at past unchanged existingEndsAt on unused edit is rejected
  const startPastExistingEnd = validateAdminVoucherUpdateInput(
    {
      name: "Sai ngày bắt đầu",
      quota: 100,
      budget_vnd: 0,
      starts_at: "2027-01-02T00:00:00.000Z",
    },
    {
      existingStartsAt: "2026-12-01T00:00:00Z",
      existingEndsAt: gatewayTruncatedEnds,
    }
  );
  assert.equal(startPastExistingEnd.ok, false);
  if (!startPastExistingEnd.ok) assert.equal(startPastExistingEnd.code, "INVALID_VOUCHER_WINDOW");

  // #1: explicitly passing empty ends_at:"" or starts_at:"" is still rejected (never forwarded as "")
  for (const bad of [
    { name: "Xóa trắng giờ kết thúc", quota: 100, budget_vnd: 0, ends_at: "" },
    { name: "Xóa trắng giờ bắt đầu", quota: 100, budget_vnd: 0, starts_at: "" },
  ]) {
    const res = validateAdminVoucherUpdateInput(bad);
    assert.equal(res.ok, false);
  }

  // #8: createLatestRequestGuard drops stale out-of-order responses (30s auto-refresh vs newer filter)
  const guard = createLatestRequestGuard();
  let appliedSales = "initial";
  let loading = false;
  let resolveSlowSilent;
  let resolveFastEnded;
  const slowSilentP = new Promise((r) => {
    resolveSlowSilent = r;
  });
  const fastEndedP = new Promise((r) => {
    resolveFastEnded = r;
  });

  const runReload = async (label, promise, silent) => {
    const seq = guard.next();
    if (!silent) loading = true;
    try {
      const value = await promise;
      if (!guard.isLatest(seq)) return;
      appliedSales = value;
    } finally {
      if (guard.isLatest(seq)) loading = false;
    }
  };

  const p1 = runReload("silent-all", slowSilentP, true);
  const p2 = runReload("filter-ended", fastEndedP, false);
  assert.equal(loading, true);

  resolveFastEnded("ENDED_ONLY");
  await p2;
  assert.equal(appliedSales, "ENDED_ONLY");
  assert.equal(loading, false);

  resolveSlowSilent("STALE_ALL");
  await p1;
  assert.equal(appliedSales, "ENDED_ONLY", "stale silent refresh must not overwrite newer filter");
  assert.equal(loading, false);
});

test("manager-15: enrichFlashSaleItemsWithSkuCatalog batches unique sku_ids, attaches product/variant/sku_code, and falls back safely", async () => {
  const batches = [];
  const items = [
    { id: "i-1", sku_id: "a212f633-0000-4000-8000-000000000001", shop_id: "s-1" },
    { id: "i-2", sku_id: "a212f633-0000-4000-8000-000000000001", shop_id: "s-1" },
    { id: "i-3", sku_id: "missing-sku-id", shop_id: "s-2" },
  ];

  const enriched = await enrichFlashSaleItemsWithSkuCatalog(items, async (skuIds) => {
    batches.push(skuIds);
    return [
      {
        id: "prod-1",
        name: "Bộ ấm chén men lam bàn trà",
        images: ["https://cdn.example.com/tea.jpg"],
        skus: [
          {
            id: "a212f633-0000-4000-8000-000000000001",
            sku_code: "GML-AT02-B4",
            name: "Bộ 1 ấm 320 ml & 4 chén",
          },
        ],
      },
    ];
  });

  assert.deepEqual(batches, [["a212f633-0000-4000-8000-000000000001", "missing-sku-id"]]);
  assert.equal(enriched[0].product_id, "prod-1");
  assert.equal(enriched[0].product_name, "Bộ ấm chén men lam bàn trà");
  assert.equal(enriched[0].sku_name, "Bộ 1 ấm 320 ml & 4 chén");
  assert.equal(enriched[0].sku_code, "GML-AT02-B4");
  assert.equal(enriched[0].product_image, "https://cdn.example.com/tea.jpg");
  assert.equal(enriched[1].sku_code, "GML-AT02-B4");
  assert.equal(enriched[2].product_name, undefined);

  // Silent fallback when product lookup fails
  const fallback = await enrichFlashSaleItemsWithSkuCatalog(items, async () => {
    throw new Error("gateway unavailable");
  });
  assert.equal(fallback.length, 3);
  assert.equal(fallback[0].product_name, undefined);
});

test("qa-ops4-05: loadAdminFlashSaleWindows paginates past 50 windows, deduplicates shifted pages, respects maxPages, and keeps APPROVED KPIs intact", async () => {
  // Simulate 51 windows where window #51 pushes window #50 onto page 2 (pageSize=25 -> 3 pages)
  const allWindows = Array.from({ length: 51 }, (_, idx) => ({
    id: `fs-${idx + 1}`,
    name: `Khung ${idx + 1}`,
    items: [],
  }));
  const allItems = [
    ...Array.from({ length: 50 }, (_, idx) => ({
      id: `item-approved-${idx + 1}`,
      flash_sale_id: `fs-${idx + 2}`,
      status: "APPROVED",
    })),
    {
      id: "item-pending-1",
      flash_sale_id: "fs-1",
      status: "PENDING",
    },
  ];

  const requestedPages = [];
  const loaded = await loadAdminFlashSaleWindows(
    async (page, pageSize) => {
      requestedPages.push({ page, pageSize });
      const start = (page - 1) * pageSize;
      // Inject a duplicate on page 2 to simulate a concurrent insert shifting page boundaries
      const slice = allWindows.slice(start, start + pageSize);
      const items = page === 2 ? [allWindows[start - 1], ...slice] : slice;
      return { items, total: allWindows.length };
    },
    { pageSize: 25, maxPages: 10 }
  );

  assert.deepEqual(requestedPages, [
    { page: 1, pageSize: 25 },
    { page: 2, pageSize: 25 },
    { page: 3, pageSize: 25 },
  ]);
  assert.equal(loaded.items.length, 51);
  assert.equal(loaded.total, 51);
  assert.equal(loaded.truncated, false);
  assert.equal(loaded.unloadedCount, 0);

  // Merging all 51 windows preserves all 50 APPROVED slots + 1 PENDING slot (no drop to 49)
  const merged = mergeFlashSaleItems(loaded.items, allItems);
  const flatItems = merged.flatMap((fs) => fs.items ?? []);
  assert.equal(flatItems.filter((i) => i.status === "APPROVED").length, 50);
  assert.equal(flatItems.filter((i) => i.status === "PENDING").length, 1);

  // Safety cap (maxPages=2) stops fetching while preserving server total for KPI display
  let cappedCalls = 0;
  const capped = await loadAdminFlashSaleWindows(
    async (page, pageSize) => {
      cappedCalls += 1;
      const start = (page - 1) * pageSize;
      return { items: allWindows.slice(start, start + pageSize), total: 120 };
    },
    { pageSize: 20, maxPages: 2 }
  );
  assert.equal(cappedCalls, 2);
  assert.equal(capped.items.length, 40);
  assert.equal(capped.total, 120);
  assert.equal(capped.truncated, true);
  assert.equal(capped.unloadedCount, 80);
});
