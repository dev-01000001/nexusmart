// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminShopsHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADMIN_SHOPS_MAX_KEYWORD_LEN,
  ADMIN_SHOPS_PAGE_SIZE,
  DEFAULT_ADMIN_SHOPS_SORT,
  buildAdminShopLookupQuery,
  buildAdminShopsQuery,
  buildAdminShopTabCountsQuery,
  clampShopsPage,
  countUnicodeRunes,
  createEmptyShopTabCounts,
  normalizeShopTabCounts,
  parseAdminShopSort,
  resolveEmptyPageReset,
  resolveShopStepAction,
  truncateAdminShopsKeyword,
} from "./AdminShopsHelpers.ts";
import { getAdminShopStatusMeta as getAdminApiShopStatusMeta } from "./adminApiTypes.ts";
import { adminShopStatusTone } from "./ops/adminTones.ts";
import { getAdminShopStatusMeta } from "./types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("buildAdminShopsQuery builds server-side status, bank_review_pending, and page params", () => {
  assert.equal(
    buildAdminShopsQuery({ tab: "all", page: 1 }),
    `page=1&page_size=${ADMIN_SHOPS_PAGE_SIZE}`
  );
  // Page 8 reaches shops 106..120 (beyond the old 100-item hard cap)
  assert.equal(
    buildAdminShopsQuery({ tab: "all", page: 8 }),
    `page=8&page_size=${ADMIN_SHOPS_PAGE_SIZE}`
  );
  assert.equal(
    buildAdminShopsQuery({ tab: "PENDING", page: 3, pageSize: 20 }),
    "page=3&page_size=20&status=PENDING"
  );
  assert.equal(
    buildAdminShopsQuery({ tab: "BANK_REVIEW_PENDING", page: 2 }),
    `page=2&page_size=${ADMIN_SHOPS_PAGE_SIZE}&bank_review_pending=true`
  );
  // Clamps invalid page and pageSize safely
  assert.equal(
    buildAdminShopsQuery({ tab: "SUSPENDED", page: -5, pageSize: 999 }),
    "page=1&page_size=100&status=SUSPENDED"
  );
  // Trims and forwards keyword, clamping to 100 chars to match gateway validation
  assert.equal(
    buildAdminShopsQuery({ tab: "PENDING", keyword: "  gốm sứ  ", page: 2, pageSize: 15 }),
    "page=2&page_size=15&status=PENDING&keyword=g%E1%BB%91m+s%E1%BB%A9"
  );
  const longParams = new URLSearchParams(
    buildAdminShopsQuery({ tab: "all", keyword: "x".repeat(150), page: 1 })
  );
  assert.equal(longParams.get("keyword")?.length, ADMIN_SHOPS_MAX_KEYWORD_LEN);
  assert.equal(
    new URLSearchParams(buildAdminShopsQuery({ tab: "all", keyword: "   ", page: 1 })).has(
      "keyword"
    ),
    false
  );
});

test("buildAdminShopTabCountsQuery includes trimmed keyword capped at 100 chars", () => {
  assert.equal(buildAdminShopTabCountsQuery(""), "tab_counts_only=true");
  assert.equal(buildAdminShopTabCountsQuery("   "), "tab_counts_only=true");
  assert.equal(
    buildAdminShopTabCountsQuery("  bat-trang  "),
    "tab_counts_only=true&keyword=bat-trang"
  );
  const longSp = new URLSearchParams(buildAdminShopTabCountsQuery("k".repeat(140)));
  assert.equal(longSp.get("tab_counts_only"), "true");
  assert.equal(longSp.get("keyword")?.length, ADMIN_SHOPS_MAX_KEYWORD_LEN);
});

test("clampShopsPage handles totals beyond 100 shops accurately", () => {
  assert.deepEqual(clampShopsPage(1, 245, 15), { page: 1, totalPages: 17 });
  assert.deepEqual(clampShopsPage(8, 245, 15), { page: 8, totalPages: 17 });
  assert.deepEqual(clampShopsPage(99, 245, 15), { page: 17, totalPages: 17 });
  assert.deepEqual(clampShopsPage(0, 0, 15), { page: 1, totalPages: 1 });
});

test("normalizeShopTabCounts preserves server totals and ignores negative/invalid numbers", () => {
  const counts = normalizeShopTabCounts(
    { all: 185, PENDING: 42, BANK_REVIEW_PENDING: 12, ACTIVE: 120, REJECTED: -1 },
    { ...createEmptyShopTabCounts(), REJECTED: 8, SUSPENDED: 15 }
  );
  assert.deepEqual(counts, {
    all: 185,
    PENDING: 42,
    BANK_REVIEW_PENDING: 12,
    ACTIVE: 120,
    REJECTED: 8,
    SUSPENDED: 15,
  });
});

test("resolveShopStepAction steps within page and across server page boundaries", () => {
  assert.deepEqual(
    resolveShopStepAction({ activeIndex: 0, pageLength: 15, page: 1, totalPages: 8, delta: 1 }),
    { kind: "select", index: 1 }
  );
  assert.deepEqual(
    resolveShopStepAction({ activeIndex: 14, pageLength: 15, page: 1, totalPages: 8, delta: 1 }),
    { kind: "page", page: 2, edge: "first" }
  );
  assert.deepEqual(
    resolveShopStepAction({ activeIndex: 0, pageLength: 15, page: 2, totalPages: 8, delta: -1 }),
    { kind: "page", page: 1, edge: "last" }
  );
  assert.deepEqual(
    resolveShopStepAction({ activeIndex: 0, pageLength: 15, page: 1, totalPages: 8, delta: -1 }),
    { kind: "none" }
  );
  assert.deepEqual(
    resolveShopStepAction({ activeIndex: 4, pageLength: 5, page: 8, totalPages: 8, delta: 1 }),
    { kind: "none" }
  );
});

test("AdminShopsClient and /admin/shops page paginate via server instead of hard-capping at page_size=100", () => {
  const clientSrc = readFileSync(resolve(__dirname, "AdminShopsClient.tsx"), "utf8");
  assert.equal(
    clientSrc.includes("page=1&page_size=100"),
    false,
    "AdminShopsClient must not hard-cap shop loading at page=1&page_size=100"
  );
  assert.ok(
    clientSrc.includes("buildAdminShopsQuery"),
    "AdminShopsClient must fetch paginated shops via buildAdminShopsQuery"
  );
  assert.ok(
    clientSrc.includes("debouncedQuery") && clientSrc.includes("buildAdminShopTabCountsQuery"),
    "AdminShopsClient must debounce keyword search on server and refresh keyword-filtered tab counts"
  );
  assert.equal(
    clientSrc.includes("s.business_license_doc.toLowerCase().includes(q)"),
    false,
    "AdminShopsClient must delegate keyword search to server instead of filtering current page in memory"
  );
  // Mục 10: off-page ?selected=<id> lookup without changing active filters
  assert.ok(
    clientSrc.includes("buildAdminShopLookupQuery"),
    "AdminShopsClient must look up off-page ?selected=<id> via buildAdminShopLookupQuery"
  );
  // Mục 11: server-side sort (no client-side array sort)
  assert.equal(
    clientSrc.includes('a.name.localeCompare(b.name, "vi")'),
    false,
    "AdminShopsClient must delegate sorting to server instead of sorting only current page in memory"
  );
  // Mục 14(a): empty page>1 resets page even when total=0
  assert.ok(
    clientSrc.includes("resolveEmptyPageReset"),
    "AdminShopsClient must reset page > 1 via resolveEmptyPageReset when page becomes empty"
  );
  // Mục 14(b): pendingEdgeSelectRef cleared on tab/keyword/sort/sheet-close
  assert.ok(
    (clientSrc.match(/pendingEdgeSelectRef\.current\s*=\s*null/g) ?? []).length >= 5,
    "AdminShopsClient must clear pendingEdgeSelectRef on tab, keyword, sort, page click, and Sheet close"
  );
  // Mục 15: dead props/helpers removed
  assert.equal(
    clientSrc.includes("initialBankPendingShops") ||
      clientSrc.includes("initialBankPendingTotal") ||
      clientSrc.includes("buildFallbackTabCounts"),
    false,
    "AdminShopsClient must remove dead initialBankPendingShops, initialBankPendingTotal, and buildFallbackTabCounts"
  );

  const pageSrc = readFileSync(
    resolve(__dirname, "../../app/(admin)/admin/shops/page.tsx"),
    "utf8"
  );
  assert.equal(
    pageSrc.includes("page_size: 100"),
    false,
    "/admin/shops SSR page must not hard-cap initial fetch at page_size: 100"
  );
  assert.ok(
    pageSrc.includes("initialTotal") && pageSrc.includes("initialTabCounts"),
    "/admin/shops SSR page must pass real server initialTotal and initialTabCounts"
  );
});

test("parseAdminShopSort, buildAdminShopsQuery(sort), and buildAdminShopLookupQuery enforce backend contract", () => {
  assert.deepEqual(parseAdminShopSort(null), { ok: true, value: undefined });
  assert.deepEqual(parseAdminShopSort("   "), { ok: true, value: undefined });
  assert.deepEqual(parseAdminShopSort("newest"), { ok: true, value: "newest" });
  assert.deepEqual(parseAdminShopSort("PENDING_FIRST"), { ok: true, value: "pending_first" });
  assert.deepEqual(parseAdminShopSort("name"), { ok: true, value: "name" });
  assert.deepEqual(parseAdminShopSort("invalid_sort"), { ok: false });

  assert.equal(
    buildAdminShopsQuery({ tab: "PENDING", sort: DEFAULT_ADMIN_SHOPS_SORT, page: 2 }),
    `page=2&page_size=${ADMIN_SHOPS_PAGE_SIZE}&status=PENDING&sort=pending_first`
  );
  assert.equal(
    buildAdminShopLookupQuery("  550e8400-e29b-41d4-a716-446655440000  "),
    "page=1&page_size=1&keyword=550e8400-e29b-41d4-a716-446655440000"
  );
  assert.equal(buildAdminShopLookupQuery("   "), null);
});

test("resolveEmptyPageReset resets page > 1 to page 1 when total drops to 0 or clamps to last page", () => {
  assert.equal(resolveEmptyPageReset(2, 0, 0, 15), 1);
  assert.equal(resolveEmptyPageReset(5, 0, 0, 15), 1);
  assert.equal(resolveEmptyPageReset(3, 0, 15, 15), 1);
  assert.equal(resolveEmptyPageReset(4, 0, 31, 15), 3);
  assert.equal(resolveEmptyPageReset(1, 0, 0, 15), null);
  assert.equal(resolveEmptyPageReset(2, 5, 20, 15), null);
});

test("countUnicodeRunes and truncateAdminShopsKeyword count runes instead of UTF-16 code units", () => {
  const sixtyEmojis = "🔥".repeat(60);
  assert.equal(sixtyEmojis.length, 120);
  assert.equal(countUnicodeRunes(sixtyEmojis), 60);
  assert.equal(truncateAdminShopsKeyword(`  ${sixtyEmojis}  `), sixtyEmojis);

  const manyEmojis = "🔥".repeat(105);
  const truncated = truncateAdminShopsKeyword(manyEmojis);
  assert.equal(countUnicodeRunes(truncated), ADMIN_SHOPS_MAX_KEYWORD_LEN);
  assert.equal(truncated, "🔥".repeat(100));
});

test("getAdminShopStatusMeta and adminShopStatusTone distinguish REQUEST_INFO (PENDING + rejection_reason) from fresh PENDING", () => {
  assert.equal(getAdminShopStatusMeta("PENDING", "").label, "Chờ duyệt");
  assert.equal(getAdminShopStatusMeta("PENDING", "   ").label, "Chờ duyệt");
  assert.equal(
    getAdminShopStatusMeta("PENDING", "Vui lòng bổ sung bản chụp GPKD rõ nét.").label,
    "Yêu cầu bổ sung"
  );
  assert.equal(getAdminApiShopStatusMeta("PENDING", "").label, "Chờ duyệt");
  assert.equal(getAdminApiShopStatusMeta("PENDING", "Cần bổ sung hồ sơ").label, "Yêu cầu bổ sung");
  assert.equal(getAdminShopStatusMeta("REJECTED", "Không đạt").label, "Đã từ chối");
  assert.equal(getAdminShopStatusMeta("ACTIVE", "Ghi chú cũ").label, "Đang hoạt động");

  assert.equal(adminShopStatusTone("PENDING", ""), "attention");
  assert.equal(adminShopStatusTone("PENDING", "Cần bổ sung hồ sơ"), "warning");
  assert.equal(adminShopStatusTone("REJECTED", "Sai thông tin"), "critical");

  const clientSrc = readFileSync(resolve(__dirname, "AdminShopsClient.tsx"), "utf8");
  assert.ok(
    clientSrc.includes("getAdminShopStatusMeta(shop.status, shop.rejection_reason)") &&
      clientSrc.includes("getAdminShopStatusMeta(activeShop.status, activeShop.rejection_reason)"),
    "AdminShopsClient must pass rejection_reason to getAdminShopStatusMeta in table, mobile cards, and Sheet header"
  );
  assert.ok(
    clientSrc.includes("adminShopStatusTone(shop.status, shop.rejection_reason)") &&
      clientSrc.includes("adminShopStatusTone(activeShop.status, activeShop.rejection_reason)"),
    "AdminShopsClient must pass rejection_reason to adminShopStatusTone in table, mobile cards, and Sheet header"
  );
});
