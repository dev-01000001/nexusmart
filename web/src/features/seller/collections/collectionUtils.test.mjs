import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_COLLECTION_CATEGORY_IDS,
  MAX_COLLECTION_MANUAL_PRODUCTS,
  buildCategoryTree,
  buildCreateCollectionPayload,
  buildUpdateCollectionPayload,
  clampPositiveIntParam,
  getCollectionSortOptions,
  isValidCollectionSlug,
  moveItemInList,
  normalizeCollectionSortByQuery,
  parseCollectionPriceVndInput,
  parseCreateCollectionBffBody,
  parseManualProductIdsBff,
  parseUpdateCollectionBffBody,
  safeDecodeSlugParam,
  slugifyCollectionTitle,
  validateCollectionCoverImageUrl,
  validateCollectionForm,
} from "./collectionUtils.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_SRC = path.resolve(__dirname, "../../..");

const VALID_SHOP_UUID = "11111111-2222-4333-8444-555555555555";
const VALID_SHA256 = "a".repeat(64);

test("slugifyCollectionTitle and isValidCollectionSlug normalize Vietnamese titles accurately", () => {
  assert.equal(slugifyCollectionTitle("Gốm tuyển chọn"), "gom-tuyen-chon");
  assert.equal(slugifyCollectionTitle("Sản phẩm sẵn hàng"), "san-pham-san-hang");
  assert.equal(slugifyCollectionTitle("  Đồ gốm Bát Tràng — 2026!  "), "do-gom-bat-trang-2026");
  assert.ok(slugifyCollectionTitle("a".repeat(120)).length <= 80);

  assert.equal(isValidCollectionSlug("gom-tuyen-chon"), true);
  assert.equal(isValidCollectionSlug("a1"), true);
  assert.equal(isValidCollectionSlug(""), false);
  assert.equal(isValidCollectionSlug("Gom-Tuyen-Chon"), false);
  assert.equal(isValidCollectionSlug("gom_tuyen_chon"), false);
  assert.equal(isValidCollectionSlug("-gom"), false);
  assert.equal(isValidCollectionSlug("gom--chon"), false);
  assert.equal(isValidCollectionSlug("a".repeat(81)), false);
});

test("safeDecodeSlugParam decodes valid slugs and safely rejects malformed percent-encoding", () => {
  assert.equal(safeDecodeSlugParam("Gom-Tuyen-Chon"), "gom-tuyen-chon");
  assert.equal(safeDecodeSlugParam("  san-pham-san-hang  "), "san-pham-san-hang");
  assert.equal(safeDecodeSlugParam("%E0%A4%A"), "");
  assert.equal(safeDecodeSlugParam(undefined), "");
});

test("validateCollectionCoverImageUrl enforces contract §3.2 & §9.1 (no external URLs or traversal)", () => {
  assert.equal(validateCollectionCoverImageUrl(""), null);
  assert.equal(
    validateCollectionCoverImageUrl(`/media/shops/${VALID_SHOP_UUID}/${VALID_SHA256}.webp`),
    null
  );
  assert.equal(validateCollectionCoverImageUrl("/banners/campaign-everyday.jpg"), null);
  assert.equal(validateCollectionCoverImageUrl("/products/item-1.png"), null);
  assert.equal(validateCollectionCoverImageUrl("/models/look-01.webp"), null);

  assert.notEqual(validateCollectionCoverImageUrl("https://cdn.example.com/a.jpg"), null);
  assert.notEqual(validateCollectionCoverImageUrl("http://example.com/a.jpg"), null);
  assert.notEqual(validateCollectionCoverImageUrl("javascript:alert(1)"), null);
  assert.notEqual(validateCollectionCoverImageUrl("/banners/icon.svg"), null);
  assert.notEqual(validateCollectionCoverImageUrl("/products/../media/shops/x.jpg"), null);
  assert.notEqual(validateCollectionCoverImageUrl("/products/%2e%2e%2fsecret.jpg"), null);
  assert.notEqual(validateCollectionCoverImageUrl("/products/nested/a.jpg"), null);
  assert.notEqual(
    validateCollectionCoverImageUrl(`/media/shops/not-a-uuid/${VALID_SHA256}.jpg`),
    null
  );
});

test("parseCollectionPriceVndInput accepts integer VND only and rejects decimals/negatives", () => {
  assert.deepEqual(parseCollectionPriceVndInput(""), { ok: true, value: 0 });
  assert.deepEqual(parseCollectionPriceVndInput("250000"), { ok: true, value: 250000 });
  assert.deepEqual(parseCollectionPriceVndInput("1.250.000"), { ok: true, value: 1250000 });
  assert.equal(parseCollectionPriceVndInput("-1000").ok, false);
  assert.equal(parseCollectionPriceVndInput("100,5").ok, false);
  assert.equal(parseCollectionPriceVndInput("abc").ok, false);
});

test("moveItemInList reorders immutably within bounds", () => {
  const src = ["p1", "p2", "p3"];
  assert.deepEqual(moveItemInList(src, 1, -1), ["p2", "p1", "p3"]);
  assert.deepEqual(moveItemInList(src, 1, 1), ["p1", "p3", "p2"]);
  assert.deepEqual(moveItemInList(src, 0, -1), ["p1", "p2", "p3"]);
  assert.deepEqual(moveItemInList(src, 2, 1), ["p1", "p2", "p3"]);
  assert.deepEqual(src, ["p1", "p2", "p3"]);
});

test("buildCategoryTree produces depth-annotated hierarchy and handles cycles safely", () => {
  const tree = buildCategoryTree([
    { id: "c-child", name: "Ấm chén", slug: "am-chen", parent_id: "c-root", sort_order: 2 },
    { id: "c-grand", name: "Ấm tử sa", slug: "am-tu-sa", parent_id: "c-child", sort_order: 1 },
    { id: "c-root", name: "Gốm sứ", slug: "gom-su", parent_id: "", sort_order: 1 },
    { id: "c-cyc-a", name: "Vòng A", slug: "vong-a", parent_id: "c-cyc-b", sort_order: 3 },
    { id: "c-cyc-b", name: "Vòng B", slug: "vong-b", parent_id: "c-cyc-a", sort_order: 4 },
  ]);

  assert.equal(tree.length, 5);
  assert.equal(tree[0].id, "c-root");
  assert.equal(tree[0].depth, 0);
  assert.equal(tree[1].id, "c-child");
  assert.equal(tree[1].depth, 1);
  assert.equal(tree[2].id, "c-grand");
  assert.equal(tree[2].depth, 2);
  assert.equal(tree[2].pathLabel, "Gốm sứ / Ấm chén / Ấm tử sa");
});

test("validateCollectionForm & payload builders enforce SMART rules, MANUAL limits, and §9.5 PUT fields", () => {
  // SMART with 0 conditions fails
  const emptySmart = validateCollectionForm({
    title: "Sản phẩm sẵn hàng",
    slug: "san-pham-san-hang",
    description: "",
    coverImageUrl: "",
    type: "SMART",
    sortOrder: "NEWEST",
    isVisible: true,
    position: "0",
    manualProductIds: [],
    smartMatch: "ALL",
    smartCategoryIds: [],
    smartMinPriceInput: "",
    smartMaxPriceInput: "",
    smartInStockOnly: false,
  });
  assert.equal(emptySmart.valid, false);
  assert.ok(emptySmart.errors.smartRules);

  // SMART with min > max fails
  const badPriceRange = validateCollectionForm({
    title: "Giá tốt",
    slug: "gia-tot",
    description: "",
    coverImageUrl: "",
    type: "SMART",
    sortOrder: "NEWEST",
    isVisible: true,
    position: "0",
    manualProductIds: [],
    smartMatch: "ALL",
    smartCategoryIds: [],
    smartMinPriceInput: "500000",
    smartMaxPriceInput: "200000",
    smartInStockOnly: false,
  });
  assert.equal(badPriceRange.valid, false);
  assert.ok(badPriceRange.errors.smartMaxPrice);

  // Valid SMART with in_stock_only only
  const validSmartValues = {
    title: "Sản phẩm sẵn hàng",
    slug: "san-pham-san-hang",
    description: "",
    coverImageUrl: "",
    type: "SMART",
    sortOrder: "MANUAL",
    isVisible: true,
    position: "2",
    manualProductIds: [],
    smartMatch: "ANY",
    smartCategoryIds: [],
    smartMinPriceInput: "",
    smartMaxPriceInput: "",
    smartInStockOnly: true,
  };
  const validSmartCheck = validateCollectionForm(validSmartValues);
  assert.equal(validSmartCheck.valid, true);
  const createdSmart = buildCreateCollectionPayload(validSmartValues, validSmartCheck);
  assert.equal(createdSmart.sort_order, "NEWEST");
  assert.equal(createdSmart.smart_rules?.in_stock_only, true);
  assert.equal(createdSmart.smart_rules?.match, "ANY");
  assert.equal("manual_product_ids" in createdSmart, false);

  // PUT payload always sends text fields (§9.5) so empty description/cover clears them
  const putManualValues = {
    title: "Gốm tuyển chọn",
    slug: "gom-tuyen-chon",
    description: "",
    coverImageUrl: "",
    type: "MANUAL",
    sortOrder: "MANUAL",
    isVisible: false,
    position: "1",
    manualProductIds: ["prod-1"],
    smartMatch: "ALL",
    smartCategoryIds: [],
    smartMinPriceInput: "",
    smartMaxPriceInput: "",
    smartInStockOnly: false,
  };
  const putManualCheck = validateCollectionForm(putManualValues);
  assert.equal(putManualCheck.valid, true);
  const putBody = buildUpdateCollectionPayload(putManualValues, putManualCheck);
  assert.equal(putBody.title, "Gốm tuyển chọn");
  assert.equal(putBody.slug, "gom-tuyen-chon");
  assert.equal(putBody.description, "");
  assert.equal(putBody.cover_image_url, "");
  assert.equal(putBody.is_visible, false);
  assert.equal(putBody.position, 1);
  assert.equal("smart_rules" in putBody, false);
});

test("BFF request parsers enforce §9.5 defaults, presence flags, and caps", () => {
  // POST defaults is_visible = true when omitted (§9.5)
  const postRes = parseCreateCollectionBffBody({
    title: "Gốm tuyển chọn",
    slug: "gom-tuyen-chon",
    type: "MANUAL",
    manual_product_ids: ["prod-1", "prod-2"],
  });
  assert.equal(postRes.ok, true);
  if (postRes.ok) {
    assert.equal(postRes.data.is_visible, true);
    assert.deepEqual(postRes.data.manual_product_ids, ["prod-1", "prod-2"]);
  }

  // PUT forwards text fields always, omits is_visible/position/smart_rules when absent (§9.5)
  const putMinimal = parseUpdateCollectionBffBody({
    title: "Tên mới",
    slug: "ten-moi",
    description: "",
    cover_image_url: "",
  });
  assert.equal(putMinimal.ok, true);
  if (putMinimal.ok) {
    assert.equal(putMinimal.data.description, "");
    assert.equal(putMinimal.data.cover_image_url, "");
    assert.equal("is_visible" in putMinimal.data, false);
    assert.equal("position" in putMinimal.data, false);
    assert.equal("smart_rules" in putMinimal.data, false);
  }

  // Manual product IDs reject duplicates & >200 cap
  assert.equal(parseManualProductIdsBff(["p1", "p1"]).ok, false);
  const tooMany = Array.from({ length: MAX_COLLECTION_MANUAL_PRODUCTS + 1 }, (_, i) => `prod-${i}`);
  assert.equal(parseManualProductIdsBff(tooMany).ok, false);
  assert.equal(parseManualProductIdsBff([]).ok, true);

  // SMART categories cap 20
  const tooManyCats = Array.from({ length: MAX_COLLECTION_CATEGORY_IDS + 1 }, (_, i) => `cat-${i}`);
  const badCats = parseCreateCollectionBffBody({
    title: "Tự động",
    type: "SMART",
    smart_rules: { match: "ALL", category_ids: tooManyCats, in_stock_only: false },
  });
  assert.equal(badCats.ok, false);

  // Sort & pagination clamping
  assert.equal(normalizeCollectionSortByQuery("manual", "SMART"), "newest");
  assert.equal(normalizeCollectionSortByQuery("manual", "MANUAL"), "manual");
  assert.equal(normalizeCollectionSortByQuery("invalid_key"), "");
  assert.equal(normalizeCollectionSortByQuery("constructor"), "");
  assert.equal(normalizeCollectionSortByQuery("__proto__"), "");
  assert.equal(normalizeCollectionSortByQuery("toString"), "");
  assert.equal(normalizeCollectionSortByQuery(Object), "");
  assert.equal(safeDecodeSlugParam(Object), "");
  assert.equal(clampPositiveIntParam(Object, 20, 100), 20);
  assert.equal(
    getCollectionSortOptions("SMART").some((o) => o.value === "MANUAL"),
    false
  );
  assert.equal(clampPositiveIntParam("999", 20, 100), 100);
  assert.equal(clampPositiveIntParam("-5", 20, 100), 20);
});

test("W2-B static contract checks: sample slugs removed, storefront imports direct, BFF routes isolated", () => {
  const sectionEditor = fs.readFileSync(
    path.join(WEB_SRC, "features/seller/site/SectionEditorPanel.tsx"),
    "utf8"
  );
  assert.equal(sectionEditor.includes("COLLECTION_SUGGESTIONS"), false);
  assert.equal(sectionEditor.includes("co-ban-hang-ngay"), false);
  assert.ok(sectionEditor.includes("/seller/products/collections/new"));

  const previewData = fs.readFileSync(
    path.join(WEB_SRC, "features/seller/site/previewData.ts"),
    "utf8"
  );
  assert.equal(previewData.includes("co-ban-hang-ngay"), false);

  const siteRenderer = fs.readFileSync(
    path.join(WEB_SRC, "features/site/SiteRenderer.tsx"),
    "utf8"
  );
  assert.ok(siteRenderer.includes("collectionProductsBySlug"));
  assert.ok(siteRenderer.includes("resolveCollectionSectionHref("));
  assert.equal(/dangerouslySetInnerHTML\s*=/.test(siteRenderer), false);
  assert.equal(/from\s+["']@\/components\/app["']/.test(siteRenderer), false);
  assert.equal(/from\s+["']@\/features\/site["']/.test(siteRenderer), false);

  const templateValidator = fs.readFileSync(
    path.join(WEB_SRC, "features/site/templateValidator.ts"),
    "utf8"
  );
  const resolveCollectionHrefMatch = templateValidator.match(
    /export function resolveCollectionSectionHref\([\s\S]*?\r?\n\}/
  );
  assert.ok(
    resolveCollectionHrefMatch,
    "templateValidator.ts must export resolveCollectionSectionHref"
  );
  assert.ok(
    resolveCollectionHrefMatch[0].includes("/collections/${encodeURIComponent("),
    "resolveCollectionSectionHref must build encoded /collections/ href"
  );

  const siteCollectionView = fs.readFileSync(
    path.join(WEB_SRC, "features/site/SiteCollectionView.tsx"),
    "utf8"
  );
  assert.equal(/dangerouslySetInnerHTML\s*=/.test(siteCollectionView), false);
  assert.equal(/from\s+["']@\/components\/app["']/.test(siteCollectionView), false);
  assert.equal(/from\s+["']@\/features\/site["']/.test(siteCollectionView), false);

  const siteCollectionPage = fs.readFileSync(
    path.join(WEB_SRC, "app/(site)/s/[host]/collections/[slug]/page.tsx"),
    "utf8"
  );
  assert.equal(/from\s+["']@\/components\/app["']/.test(siteCollectionPage), false);
  assert.equal(/from\s+["']@\/features\/site["']/.test(siteCollectionPage), false);
  assert.ok(siteCollectionPage.includes("generateMetadata"));
  // buildSiteMetadata derives the canonical URL from this path.
  assert.ok(siteCollectionPage.includes("pathname: `/collections/${"));

  // Public/shared storefront & server modules must NEVER import @/features/seller/**
  for (const rel of [
    "lib/server/collections.ts",
    "lib/server/sitemapCollections.ts",
    "app/(site)/s/[host]/collections/[slug]/page.tsx",
    "features/site/SiteCollectionView.tsx",
    "features/site/SiteRenderer.tsx",
    "app/api/collections/route.ts",
    "app/api/collections/[slug]/route.ts",
  ]) {
    const src = fs.readFileSync(path.join(WEB_SRC, rel), "utf8");
    assert.equal(
      /from\s+["']@\/features\/(?:admin|seller)(?:\/[^"']*)?["']/.test(src),
      false,
      `${rel} must not import @/features/seller or @/features/admin`
    );
  }

  // Public BFF routes enforce Host tenant isolation (requireRequestSite + auth: "none")
  for (const rel of ["app/api/collections/route.ts", "app/api/collections/[slug]/route.ts"]) {
    const src = fs.readFileSync(path.join(WEB_SRC, rel), "utf8");
    assert.ok(src.includes("requireRequestSite(req)"), `${rel} must call requireRequestSite(req)`);
    assert.ok(src.includes('auth: "none"'), `${rel} must use auth: "none"`);
    assert.ok(src.includes('"Cache-Control": "no-store"'), `${rel} must return no-store`);
  }

  // Seller BFF routes enforce assertSellerSession + no-store
  for (const rel of [
    "app/api/seller/collections/route.ts",
    "app/api/seller/collections/[id]/route.ts",
    "app/api/seller/collections/[id]/products/route.ts",
  ]) {
    const src = fs.readFileSync(path.join(WEB_SRC, rel), "utf8");
    assert.ok(src.includes("assertSellerSession()"), `${rel} must call assertSellerSession()`);
    assert.ok(src.includes('"Cache-Control": "no-store"'), `${rel} must return no-store`);
  }
});
