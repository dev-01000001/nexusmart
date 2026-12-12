import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_ROOT = resolve(__dirname, "..");
const WEB_SRC = resolve(WEB_ROOT, "src");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const tsPath = resolve(WEB_SRC, `${rel}.ts`);
      if (existsSync(tsPath)) {
        return nextResolve(pathToFileURL(tsPath).href, context);
      }
      const indexTsPath = resolve(WEB_SRC, rel, "index.ts");
      if (existsSync(indexTsPath)) {
        return nextResolve(pathToFileURL(indexTsPath).href, context);
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const tsPath = resolve(parentDir, `${specifier}.ts`);
      if (existsSync(tsPath)) {
        return nextResolve(pathToFileURL(tsPath).href, context);
      }
      const indexTsPath = resolve(parentDir, specifier, "index.ts");
      if (existsSync(indexTsPath)) {
        return nextResolve(pathToFileURL(indexTsPath).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const customerUtils = await import("../src/features/seller/customers/customerUtils.ts");

function readWebFile(relPath) {
  return readFileSync(resolve(WEB_ROOT, relPath), "utf8");
}

describe("Wave 2-A web — Seller Customers pure utilities", () => {
  test("1. Keyword validation: accepts display name & 4 trailing digits, blocks full phone numbers", () => {
    assert.deepEqual(customerUtils.validateCustomerKeyword(""), { ok: true, value: "" });
    assert.deepEqual(customerUtils.validateCustomerKeyword("   "), { ok: true, value: "" });
    assert.deepEqual(customerUtils.validateCustomerKeyword("  Lê Thu Hà  "), {
      ok: true,
      value: "Lê Thu Hà",
    });
    assert.deepEqual(customerUtils.validateCustomerKeyword("5678"), {
      ok: true,
      value: "5678",
    });
    assert.deepEqual(customerUtils.validateCustomerKeyword("Khách 0912345"), {
      ok: true,
      value: "Khách 0912345",
    });

    for (const fullPhone of ["0912345678", "+84 912 345 678", "0912-345-678", "12345"]) {
      const res = customerUtils.validateCustomerKeyword(fullPhone);
      assert.equal(res.ok, false, `must reject full phone keyword: ${fullPhone}`);
      assert.equal(res.code, "INVALID_CUSTOMER_KEYWORD_PHONE");
    }

    const nulRes = customerUtils.validateCustomerKeyword("abc\u0000def");
    assert.equal(nulRes.ok, false);
    assert.equal(nulRes.code, "INVALID_CUSTOMER_KEYWORD");

    const tooLong = customerUtils.validateCustomerKeyword("a".repeat(101));
    assert.equal(tooLong.ok, false);
    assert.equal(tooLong.code, "INVALID_CUSTOMER_KEYWORD");
  });

  test("2. Sort options & pagination clamping (§9.5)", () => {
    assert.equal(customerUtils.CUSTOMER_SORT_OPTIONS.length, 4);
    for (const key of [
      "last_order_desc",
      "total_spent_desc",
      "orders_count_desc",
      "first_order_desc",
    ]) {
      assert.equal(customerUtils.isValidCustomerSortBy(key), true);
      assert.equal(customerUtils.normalizeCustomerSortBy(key), key);
    }
    assert.equal(customerUtils.isValidCustomerSortBy("invalid_sort"), false);
    assert.equal(customerUtils.normalizeCustomerSortBy("invalid_sort"), "last_order_desc");

    // Clamping page_size > 100 and orders_page_size > 50 (never 400)
    assert.equal(customerUtils.parseClampedPageSize("500", 20, 100), 100);
    assert.equal(customerUtils.parseClampedPageSize("200", 10, 50), 50);
    assert.equal(customerUtils.parseClampedPageSize("25", 20, 100), 25);
    assert.equal(customerUtils.parseClampedPageSize("0", 20, 100), 20);
    assert.equal(customerUtils.parseClampedPageSize("abc", 20, 100), 20);
    assert.equal(customerUtils.parseClampedPageSize(null, 20, 100), 20);

    // Page query validation
    assert.deepEqual(customerUtils.parsePageQuery(null, 1), { ok: true, value: 1 });
    assert.deepEqual(customerUtils.parsePageQuery("3", 1), { ok: true, value: 3 });
    assert.deepEqual(customerUtils.parsePageQuery("-2", 1), { ok: true, value: 1 });
    assert.deepEqual(customerUtils.parsePageQuery("999999999999", 1), { ok: false });
  });

  test("3. Integer VND & min_orders filter parsers", () => {
    assert.deepEqual(customerUtils.parseNonNegativeIntQuery(null), { ok: true, value: undefined });
    assert.deepEqual(customerUtils.parseNonNegativeIntQuery("0"), { ok: true, value: 0 });
    assert.deepEqual(customerUtils.parseNonNegativeIntQuery("500000"), {
      ok: true,
      value: 500000,
    });
    assert.deepEqual(customerUtils.parseNonNegativeIntQuery("-10"), { ok: false });
    assert.deepEqual(customerUtils.parseNonNegativeIntQuery("12.5"), { ok: false });
    assert.deepEqual(customerUtils.parseNonNegativeIntQuery("abc"), { ok: false });

    assert.deepEqual(customerUtils.parseVndFilterInput("1.250.000₫"), {
      ok: true,
      value: 1250000,
    });
    assert.equal(customerUtils.parseVndFilterInput("-500").ok, false);

    assert.deepEqual(customerUtils.parseMinOrdersFilterInput("2"), { ok: true, value: 2 });
    assert.equal(customerUtils.parseMinOrdersFilterInput("2.5").ok, false);
  });

  test("4. CRM note & tags normalization, deduplication, and limits (§3.4)", () => {
    // Note validation
    assert.deepEqual(
      customerUtils.validateCustomerNote("  Khách thân thiết, ưu tiên đóng gói chống sốc  "),
      { ok: true, value: "Khách thân thiết, ưu tiên đóng gói chống sốc" }
    );
    assert.deepEqual(customerUtils.validateCustomerNote(""), { ok: true, value: "" });
    assert.equal(customerUtils.validateCustomerNote("a".repeat(2000)).ok, true);
    assert.equal(customerUtils.validateCustomerNote("a".repeat(2001)).ok, false);
    assert.equal(customerUtils.validateCustomerNote("abc\u0000").ok, false);

    // Tag normalization & dedup
    const norm = customerUtils.normalizeCustomerTags(["  VIP ", "vip", "Mua-Sỉ", "mua-sỉ"]);
    assert.deepEqual(norm, { ok: true, value: ["vip", "mua-sỉ"] });

    // Tag length 1..32 runes & embedded control char rejection (matches Go TrimSpace + IsControl)
    assert.equal(customerUtils.normalizeCustomerTag("a".repeat(32)).ok, true);
    assert.equal(customerUtils.normalizeCustomerTag("a".repeat(33)).ok, false);
    assert.equal(customerUtils.normalizeCustomerTag("   ").ok, false);
    assert.equal(customerUtils.normalizeCustomerTag("vip\nbad").ok, false);
    assert.equal(customerUtils.normalizeCustomerTag("vip\u0007").ok, false);

    // Max 20 tags
    const tags20 = Array.from({ length: 20 }, (_, i) => `tag-${i + 1}`);
    assert.equal(customerUtils.normalizeCustomerTags(tags20).ok, true);
    const tags21 = Array.from({ length: 21 }, (_, i) => `tag-${i + 1}`);
    const overRes = customerUtils.normalizeCustomerTags(tags21);
    assert.equal(overRes.ok, false);
    assert.equal(overRes.code, "TOO_MANY_CUSTOMER_TAGS");

    // Merging comma-separated uncommitted tag input (supports typing "vip" then clicking Save)
    const merged = customerUtils.mergePendingTagInput(["mua-si"], " VIP, thân thiết , mua-si ");
    assert.deepEqual(merged, { ok: true, value: ["mua-si", "vip", "thân thiết"] });
    assert.equal(customerUtils.areTagListsEqual(["vip", "a"], ["vip", "a"]), true);
    assert.equal(customerUtils.areTagListsEqual(["vip"], ["vip", "a"]), false);
  });

  test("5. PATCH body validation & query builder & address formatting", () => {
    assert.equal(customerUtils.validateUpdateCustomerCRMBody({}).ok, false);
    assert.equal(customerUtils.validateUpdateCustomerCRMBody(null).ok, false);
    assert.equal(customerUtils.validateUpdateCustomerCRMBody([]).ok, false);

    assert.deepEqual(
      customerUtils.validateUpdateCustomerCRMBody({
        note: "  Ghi chú  ",
        tags: ["VIP", "vip"],
      }),
      {
        ok: true,
        value: { note: "Ghi chú", tags: ["vip"] },
      }
    );
    assert.deepEqual(customerUtils.validateUpdateCustomerCRMBody({ note: "" }), {
      ok: true,
      value: { note: "" },
    });
    assert.deepEqual(customerUtils.validateUpdateCustomerCRMBody({ tags: [] }), {
      ok: true,
      value: { tags: [] },
    });

    const qs = customerUtils.buildSellerCustomersQuery({
      keyword: "  5678 ",
      tag: " VIP ",
      minSpentVnd: 250000,
      minOrders: 2,
      sortBy: "total_spent_desc",
      page: 2,
      pageSize: 250,
    });
    const parsed = new URLSearchParams(qs);
    assert.equal(parsed.get("keyword"), "5678");
    assert.equal(parsed.get("tag"), "vip");
    assert.equal(parsed.get("min_spent_vnd"), "250000");
    assert.equal(parsed.get("min_orders"), "2");
    assert.equal(parsed.get("sort_by"), "total_spent_desc");
    assert.equal(parsed.get("page"), "2");
    assert.equal(parsed.get("page_size"), "100");

    assert.equal(
      customerUtils.formatCustomerAddress({
        recipient_name: "Lê Thu Hà",
        recipient_phone: "091***5678",
        province_code: "01",
        province_name: "Hà Nội",
        ward_code: "00001",
        ward_name: "Phường Phúc Xá",
        street_address: "12 Phố Huế",
      }),
      "12 Phố Huế, Phường Phúc Xá, Hà Nội"
    );
    assert.deepEqual(customerUtils.buildCustomerPaginationWindow(5, 10), [1, 4, 5, 6, 10]);
  });
});

describe("Wave 2-A web — BFF routes, pages & UI contract invariants", () => {
  test("6. BFF routes enforce assertSellerSession, assertValidId, shop_id isolation, no-store, and §9.5 clamping", () => {
    const listRoute = readWebFile("src/app/api/seller/customers/route.ts");
    assert.match(listRoute, /export const GET = apiRoute/);
    assert.match(listRoute, /await assertSellerSession\(\)/);
    assert.match(listRoute, /\/api\/v1\/seller\/customers/);
    assert.match(listRoute, /"Cache-Control":\s*"no-store"/);
    assert.match(listRoute, /parseClampedPageSize/);
    assert.doesNotMatch(listRoute, /shop_id:\s*q\.get/, "must never forward client shop_id");

    const detailRoute = readWebFile("src/app/api/seller/customers/[buyerId]/route.ts");
    assert.match(detailRoute, /export const GET = apiRoute/);
    assert.match(detailRoute, /export const PATCH = apiRoute/);
    assert.match(detailRoute, /assertSellerSession\(\)/);
    assert.match(detailRoute, /assertValidId\(buyerId/);
    assert.match(detailRoute, /data\.customer\.shop_id !== session\.user\.shopId/);
    assert.match(detailRoute, /readJson/);
    assert.match(detailRoute, /validateUpdateCustomerCRMBody/);
    assert.match(detailRoute, /"Cache-Control":\s*"no-store"/);
  });

  test("7. Seller Customers pages, profile SaveBar, Order Detail link & glossary compliance", () => {
    const listPage = readWebFile("src/app/(seller)/seller/customers/page.tsx");
    assert.match(listPage, /export const dynamic = "force-dynamic"/);
    assert.match(listPage, /requireSellerPage\(\)/);

    const detailPage = readWebFile("src/app/(seller)/seller/customers/[buyerId]/page.tsx");
    assert.match(detailPage, /export const dynamic = "force-dynamic"/);
    assert.match(detailPage, /requireSellerPage\(\)/);

    const listClient = readWebFile("src/features/seller/customers/SellerCustomersClient.tsx");
    assert.match(listClient, /IndexTable/);
    assert.match(listClient, /PageHeader/);
    assert.match(listClient, /EmptyState/);
    assert.match(listClient, /ErrorState/);
    assert.match(listClient, /Money/);
    assert.match(listClient, /Lọc theo nhãn/);
    assert.match(listClient, /Chi tiêu tối thiểu/);
    assert.match(listClient, /Số đơn tối thiểu/);
    assert.match(listClient, /Sắp xếp khách hàng/);
    assert.doesNotMatch(listClient, /\bSĐT\b/, "glossary forbids SĐT abbreviation on visible UI");
    assert.doesNotMatch(listClient, /dangerouslySetInnerHTML/);

    const detailClient = readWebFile(
      "src/features/seller/customers/SellerCustomerDetailClient.tsx"
    );
    assert.match(detailClient, /SaveBar/);
    assert.match(detailClient, /DetailLayout/);
    assert.match(detailClient, /MetricStrip/);
    assert.match(detailClient, /phone_masked/);
    assert.match(detailClient, /\/seller\/orders\//);
    assert.match(detailClient, /method:\s*"PATCH"/);
    assert.doesNotMatch(detailClient, /\bSĐT\b/, "glossary forbids SĐT abbreviation on visible UI");
    assert.doesNotMatch(detailClient, /dangerouslySetInnerHTML/);

    const orderDetail = readWebFile("src/features/seller/SellerOrderDetailClient.tsx");
    assert.match(orderDetail, /\/seller\/customers\/\$\{encodeURIComponent\(order\.buyer_id\)\}/);
    assert.match(orderDetail, /Xem hồ sơ khách hàng/);
  });
});
