// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminShopsHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADMIN_SHOPS_MAX_KEYWORD_LEN,
  ADMIN_SHOPS_PAGE_SIZE,
  buildAdminShopsQuery,
  buildAdminShopTabCountsQuery,
  clampShopsPage,
  createEmptyShopTabCounts,
  normalizeShopTabCounts,
  resolveShopStepAction,
} from "./AdminShopsHelpers.ts";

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
