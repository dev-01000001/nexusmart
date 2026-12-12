// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/catalog-map.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCategoryProductCounts,
  buildCategoryTreeFromFacetCounts,
  markFlashProducts,
  mergeProducts,
} from "./catalog-map.ts";

/**
 * 3-level category tree (parent -> child -> grandchild):
 *   thoi-trang
 *     ├── ao-thun
 *     │     └── ao-thun-co-tron
 *     └── do-lot
 *           └── do-lot-nam
 *   phu-kien (unused sibling branch)
 */
const THREE_LEVEL_TREE = [
  { slug: "thoi-trang", name: "Thời trang", description: "", featuredImage: "" },
  {
    slug: "ao-thun",
    name: "Áo thun",
    parentSlug: "thoi-trang",
    description: "",
    featuredImage: "",
  },
  {
    slug: "ao-thun-co-tron",
    name: "Áo thun cổ tròn",
    parentSlug: "ao-thun",
    description: "",
    featuredImage: "",
  },
  {
    slug: "do-lot",
    name: "Đồ lót",
    parentSlug: "thoi-trang",
    description: "",
    featuredImage: "",
  },
  {
    slug: "do-lot-nam",
    name: "Đồ lót nam",
    parentSlug: "do-lot",
    description: "",
    featuredImage: "",
  },
  { slug: "phu-kien", name: "Phụ kiện", description: "", featuredImage: "" },
];

test("buildCategoryTreeFromFacetCounts does not double-count branch facets across a 3-level tree", () => {
  // Mirrors services/search category_ancestor_ids facets for Bạch Đằng (3 tees + 1 underwear = 4 total).
  const branchFacets = new Map([
    ["thoi-trang", 4],
    ["ao-thun", 3],
    ["ao-thun-co-tron", 3],
    ["do-lot", 1],
    ["do-lot-nam", 1],
  ]);

  const result = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, branchFacets, {
    facetMode: "branch",
  });

  assert.deepEqual(result.counts, {
    "thoi-trang": 4,
    "ao-thun": 3,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });
  assert.deepEqual(
    result.categories.map((c) => c.slug),
    ["thoi-trang", "ao-thun", "ao-thun-co-tron", "do-lot", "do-lot-nam"]
  );

  // Matches buildCategoryProductCounts on the equivalent product list
  const fallback = buildCategoryProductCounts(result.categories, [
    { categorySlug: "ao-thun-co-tron" },
    { categorySlug: "ao-thun-co-tron" },
    { categorySlug: "ao-thun-co-tron" },
    { categorySlug: "do-lot-nam" },
  ]);
  for (const [slug, count] of fallback.entries()) {
    assert.equal(result.counts[slug], count, `mismatch for ${slug}`);
  }
});

test("buildCategoryTreeFromFacetCounts preserves direct products on parent/child in branch mode and backfills missing ancestors", () => {
  // 2 direct in thoi-trang + 1 direct in ao-thun + 3 in ao-thun-co-tron + 1 in do-lot-nam = 7 total
  const branchWithDirectAtParent = new Map([
    ["thoi-trang", 7],
    ["ao-thun", 4],
    ["ao-thun-co-tron", 3],
    ["do-lot", 1],
    ["do-lot-nam", 1],
  ]);
  const resFull = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, branchWithDirectAtParent, {
    facetMode: "branch",
  });
  assert.deepEqual(resFull.counts, {
    "thoi-trang": 7,
    "ao-thun": 4,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });

  // Partial facet payload missing intermediate ancestor `ao-thun` and root `thoi-trang`
  const missingAncestors = new Map([
    ["ao-thun-co-tron", 3],
    ["do-lot-nam", 1],
  ]);
  const resBackfilled = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, missingAncestors, {
    facetMode: "branch",
  });
  assert.deepEqual(resBackfilled.counts, {
    "thoi-trang": 4,
    "ao-thun": 3,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });
});

test("buildCategoryTreeFromFacetCounts rolls up 3-level direct facets accurately in direct and auto modes", () => {
  // Leaf-only direct facets
  const leafDirect = new Map([
    ["ao-thun-co-tron", 3],
    ["do-lot-nam", 1],
  ]);
  const resLeaf = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, leafDirect, {
    facetMode: "direct",
  });
  assert.deepEqual(resLeaf.counts, {
    "thoi-trang": 4,
    "ao-thun": 3,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });

  // Direct facets with products assigned at all 3 levels (1 on root, 1 on child, 3+1 on grandchildren = 6 total)
  const multiLevelDirect = new Map([
    ["thoi-trang", 1],
    ["ao-thun", 1],
    ["ao-thun-co-tron", 3],
    ["do-lot-nam", 1],
  ]);
  const expectedMulti = {
    "thoi-trang": 6,
    "ao-thun": 4,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  };
  assert.deepEqual(
    buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, multiLevelDirect, { facetMode: "direct" })
      .counts,
    expectedMulti
  );
  assert.deepEqual(
    buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, multiLevelDirect, { facetMode: "auto" })
      .counts,
    expectedMulti
  );
});

test("buildCategoryTreeFromFacetCounts retains activeSlug chain and strips dangling parentSlug", () => {
  const res = buildCategoryTreeFromFacetCounts(
    THREE_LEVEL_TREE,
    new Map([["ao-thun-co-tron", 2]]),
    { activeSlug: "phu-kien", facetMode: "branch" }
  );
  assert.deepEqual(
    res.categories.map((c) => c.slug),
    ["thoi-trang", "ao-thun", "ao-thun-co-tron", "phu-kien"]
  );
  assert.equal(res.counts["phu-kien"], undefined);
  assert.equal(res.counts["thoi-trang"], 2);
});

test("mergeProducts resets static isFlashSale and markFlashProducts derives it from live slots", () => {
  const staticContentProduct = {
    id: "prod-static-flash",
    slug: "ao-thun-co-tron-static",
    name: "Áo thun cổ tròn",
    shortName: "Áo thun",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-content",
    gender: "unisex",
    price: 199000,
    image: "/banners/fabric-closeup.jpg",
    gallery: ["/banners/fabric-closeup.jpg"],
    colors: [
      { code: "trang", name: "Trắng", hex: "#ffffff", image: "/banners/fabric-closeup.jpg" },
    ],
    sizes: ["M"],
    skus: [{ skuCode: "SKU-FLASH-01", colorCode: "trang", size: "M", stock: 10, price: 199000 }],
    fabric: "Cotton",
    gsm: 220,
    fit: "Regular",
    origin: "Việt Nam",
    careGuide: [],
    highlights: [],
    description: "Sản phẩm mẫu có cờ flash sale tĩnh.",
    sizeChart: [],
    isFlashSale: true,
  };

  const gwProduct = {
    id: "gw-prod-1",
    shop_id: "gw-shop-1",
    category_id: "gw-cat-1",
    name: "Áo thun cổ tròn",
    slug: "ao-thun-co-tron-static",
    status: "APPROVED",
    skus: [
      {
        id: "gw-sku-1",
        sku_code: "SKU-FLASH-01",
        price_vnd: 199000,
        available_stock: 15,
        is_active: true,
      },
    ],
  };

  const ctx = {
    content: [staticContentProduct],
    categories: {
      slugById: new Map([["gw-cat-1", "ao-thun"]]),
      categories: [{ slug: "ao-thun", name: "Áo thun", description: "", featuredImage: "" }],
    },
    shopIdByBackend: new Map([["gw-shop-1", "shop-content"]]),
  };

  const merged = mergeProducts([gwProduct], ctx);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, staticContentProduct.id);
  assert.equal(merged[0].isFlashSale, false);

  const makeSlot = (status) => ({
    id: `slot-${status}`,
    label: "20:00",
    startTime: "20:00",
    endTime: "23:59",
    status,
    statusLabel: status === "live" ? "Đang diễn ra" : "Đã kết thúc",
    items: [
      {
        id: "fs-item-1",
        productId: merged[0].id,
        flashPrice: 149000,
        originalPrice: 199000,
        totalQuota: 50,
        remainingQuota: 20,
        limitPerBuyer: 2,
      },
    ],
  });

  const withLive = markFlashProducts(merged, [makeSlot("live")]);
  assert.equal(withLive[0].isFlashSale, true);

  const withEnded = markFlashProducts(merged, [makeSlot("ended")]);
  assert.equal(withEnded[0].isFlashSale, false);

  const withEmpty = markFlashProducts(merged, []);
  assert.equal(withEmpty[0].isFlashSale, false);
});
